// Public hosting without registration: "the link is the account".
// A room is one Durable Object (one GM, any number of campaigns). Room ids are signed, so a made-up id is refused
// before any storage is touched; the GM key of a room is derived from the id, so nothing has to be stored for it.
// Pure helpers (WebCrypto only) — used by cloud/worker.js, tested in server/test/rooms.test.js.
//
//   id      10 random base32 chars + 6 signature chars  (e.g. "k3j9x2m4qa7f1zt8")
//   gm key  HMAC(secret, "gm:"+id), 26 base32 chars
//   cookie  room=<id>; the browser carries it to every /ws, /api and /pack request of that room
//   entry   /r/<id>/<page>  → sets the cookie, redirects to /<page> (the URL fragment, e.g. #k=<gm key>, survives)

const B32 = 'abcdefghijkmnpqrstuvwxyz23456789'; // no l, o, 0, 1
const enc = new TextEncoder();
export const ROOM_RE = /^[a-km-np-z2-9]{16}$/;
export const COOKIE = 'room';

const b32 = (bytes, n) => {
  let out = '';
  for (let i = 0; out.length < n; i++) out += B32[bytes[i % bytes.length] & 31];
  return out;
};

async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}

export async function newRoomId(secret) {
  if (!secret) throw new Error('ROOM_SECRET missing');
  const rnd = b32(crypto.getRandomValues(new Uint8Array(10)), 10);
  return rnd + b32(await hmac(secret, `room:${rnd}`), 6);
}

export async function validRoomId(secret, id) {
  if (!secret || typeof id !== 'string' || !ROOM_RE.test(id)) return false;
  const sig = b32(await hmac(secret, `room:${id.slice(0, 10)}`), 6);
  let diff = 0;
  for (let i = 0; i < 6; i++) diff |= sig.charCodeAt(i) ^ id.charCodeAt(10 + i);
  return diff === 0;
}

export async function gmKeyFor(secret, id) {
  return b32(await hmac(secret, `gm:${id}`), 26);
}

export function roomFromCookie(header) {
  for (const part of String(header ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return null;
}

export const roomCookie = (id, { secure = true } = {}) =>
  `${COOKIE}=${id}; Path=/; Max-Age=34560000; SameSite=Lax${secure ? '; Secure' : ''}`;

/** "/r/<id>/<rest>" → { id, rest } (rest always starts with "/"), else null. */
export function parseEntry(pathname) {
  const m = /^\/r\/([^/]{1,64})(\/.*)?$/.exec(pathname);
  return m ? { id: m[1], rest: m[2] && m[2] !== '/' ? m[2] : '/gm' } : null;
}

/** Page to serve on a rooms host when the browser has no (valid) room yet. `/pair` is always this page, even with a
 * table cookie: a TV that showed another table types the new code there (David 2 Dec: two tables, one TV). */
export function roomlessPage(pathname) {
  const p = pathname.replace(/\/+$/, '') || '/';
  if (p === '/' || p === '/gm' || p === '/start') return 'start.html';
  if (p === '/tv' || p === '/stage' || p === '/pair') return 'tvcode.html';
  if (p === '/play' || p === '/join' || p.startsWith('/p/')) return 'tvcode.html';
  return null;
}

// ---- Lobby: the one shared object for rate limits and short TV codes -------------------------------------------
// `kv` is a tiny synchronous store { get(k) -> string|null, set(k, v, until), sweep(now) } (SQLite in the worker,
// a Map in tests). Limits are per caller IP and fixed windows.

export const LIMITS = { feedbackPerDay: 20, roomsPerDay: 5, codeLookupsPer10Min: 30, codesPerHour: 30, codeTtlMs: 15 * 60_000 };

function hit(kv, key, max, windowMs, now) {
  const slot = Math.floor(now / windowMs);
  const k = `${key}:${slot}`;
  const n = Number(kv.get(k) ?? 0);
  if (n >= max) return false;
  kv.set(k, String(n + 1), (slot + 1) * windowMs);
  return true;
}

export function lobby(kv, now = Date.now()) {
  kv.sweep?.(now);
  return {
    allowRoom: (ip) => hit(kv, `room:${ip}`, LIMITS.roomsPerDay, 86_400_000, now),
    allowFeedback: (ip) => hit(kv, `fb:${ip}`, LIMITS.feedbackPerDay, 86_400_000, now),
    /** A 4-digit code for this room's TV, valid 15 min; the same room keeps its live code. */
    tvCode(room, ip, rnd = Math.random) {
      const mine = kv.get(`roomcode:${room}`);
      if (mine && kv.get(`code:${mine}`) === room) return { code: mine, until: Number(kv.get(`roomcode-until:${room}`)) };
      if (!hit(kv, `mkcode:${ip}`, LIMITS.codesPerHour, 3_600_000, now)) return null;
      const until = now + LIMITS.codeTtlMs;
      for (let i = 0; i < 50; i++) {
        const code = String(1000 + Math.floor(rnd() * 9000));
        if (kv.get(`code:${code}`)) continue;
        kv.set(`code:${code}`, room, until);
        kv.set(`roomcode:${room}`, code, until);
        kv.set(`roomcode-until:${room}`, String(until), until);
        return { code, until };
      }
      return null;
    },
    lookup(code, ip) {
      if (!hit(kv, `look:${ip}`, LIMITS.codeLookupsPer10Min, 600_000, now)) return { error: 'rate_limited' };
      if (!/^\d{4}$/.test(String(code))) return { error: 'not_found' };
      const room = kv.get(`code:${code}`);
      return room ? { room } : { error: 'not_found' };
    },
  };
}

/** Map-backed kv for tests and the Node server. */
export function memoryKv() {
  const m = new Map();
  return {
    get: (k) => m.get(k)?.v ?? null,
    set: (k, v, until) => m.set(k, { v, until }),
    sweep: (now) => { for (const [k, e] of m) if (e.until <= now) m.delete(k); },
    size: () => m.size,
  };
}
