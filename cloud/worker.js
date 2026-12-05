// Cloudflare edition: Worker entry + one SQLite-backed Durable Object (`Campaign`) per campaign.
// Speaks the same WebSocket protocol as the Node server (docs/PROTOCOL.md); all session logic is
// server/host.js. Built into a deployable folder by tools/build_cloud.mjs (which writes ./pack.json).
//
// Storage (Durable Object SQLite, synchronous, same turn as the action → durable before the ack leaves):
//   state(part, json, at)                  the whole game state as JSON (one row; split into parts only if huge)
//   log(seq, at, by, action)               every accepted mutating action (secrets stripped)
//   snapshots(id, part, at, reason, json)  restore points (session.new, after >30 min idle, every 10 min, manual,
//                                          before a restore); newest 50 kept
import { DurableObject } from 'cloudflare:workers';
import { createHost } from '../server/host.js';
import { createState, normalizeState } from '../server/state.js';
import { deserializePack, voiceReviewLines } from '../server/pack-core.js';
import { createAI } from '../server/ai.js';
import { sqlTtsStore, HASH_RE } from '../server/tts.js';
import { pageFor, isSecretPath, securityHeaders } from '../server/routes.js';
import { contentArtResponse, importContentResponse, importMapImageResponse } from '../server/content-http.js';
import { qrSvg } from '../web/js/qr.js';
import { normalizeFeedback } from '../server/feedback.js';
import { readUsage, presenceOf, usageStep, usageDue, usageSummary } from '../server/usage.js';
import { weekReport, renderStatsPage, feedbackNotice } from '../server/stats-page.js';
import { newRoomId, validRoomId, gmKeyFor, roomFromCookie, roomCookie, parseEntry, roomlessPage, lobby } from '../server/rooms.js';
import packData from './pack.json';

const KEEP_SNAPSHOTS = 50;
const CHUNK = 400_000; // chars per row part (≤ ~1.2 MB UTF-8, under the 2 MB row limit)

let PACK = null;
const getPack = () => (PACK ??= deserializePack(packData));

const ipOf = (request) => request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0].trim() || '?';

function withHeaders(res, url, extra = {}) {
  const out = new Response(res.body, res);
  const ws = url.origin.replace(/^http/, 'ws');
  for (const [k, v] of Object.entries({ ...securityHeaders({ wsOrigin: ws }), ...extra })) out.headers.set(k, v);
  return out;
}
const text = (status, body, url, extra) => withHeaders(new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } }), url, extra);
const json = (status, data, url, extra) => withHeaders(new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } }), url, extra);

function campaignStub(env) {
  const name = (env.CAMPAIGN || 'main').toString().slice(0, 64);
  return env.CAMPAIGNS.get(env.CAMPAIGNS.idFromName(name));
}

// ---- Public rooms (env ROOMS = "1" + secret ROOM_SECRET): no registration, the GM link is the account -------------
// See server/rooms.js. Without ROOMS the worker is the single-GM edition it always was (env GM_KEY, env CAMPAIGN).
const roomsOn = (env) => env.ROOMS === '1' && !!env.ROOM_SECRET;
const IDLE_DAYS = (env) => Math.max(1, Number(env.ROOM_IDLE_DAYS) || 90);
/** The table of a request: the page's own table (X-Table header or ?table= on the socket) wins over the cookie,
 *  so two tables open in one browser never cross. A named but invalid table is refused, never replaced by the cookie. */
async function roomOf(request, env, url) {
  if (!roomsOn(env)) return null;
  const named = request.headers.get('X-Table') || url.searchParams.get('table');
  if (named) return (await validRoomId(env.ROOM_SECRET, named)) ? named : null;
  const id = roomFromCookie(request.headers.get('Cookie'));
  return id && (await validRoomId(env.ROOM_SECRET, id)) ? id : null;
}
const lobbyStub = (env) => env.CAMPAIGNS.get(env.CAMPAIGNS.idFromName('__lobby__'));
async function lobbyCall(env, op, body) {
  const res = await lobbyStub(env).fetch(new Request(`https://lobby/__lobby/${op}`, { method: 'POST', body: JSON.stringify(body) }));
  return res.json();
}
/** Anonymous usage counters (server/usage.js, C29): public tables only, off with env USAGE = "0". Never blocks a request. */
const usageOn = (env) => roomsOn(env) && env.USAGE !== '0';
/** Test hook only: env USAGE_GAP_SEC shortens the 30-minute gap that ends an evening. */
const usageOpts = (env) => (Number(env.USAGE_GAP_SEC) > 0 ? { gapMs: Number(env.USAGE_GAP_SEC) * 1000, minMs: 0 } : {});
const USAGE_METRICS = new Set(['table', 'ready', 'part1', 'tv', 'phone', 'fight']);
function usageCount(env, ctx, metric) {
  if (!usageOn(env)) return;
  const p = lobbyCall(env, 'count', { metric }).catch(() => null);
  if (ctx?.waitUntil) ctx.waitUntil(p);
}
/** Forward to the campaign object. Client-sent X-Room-* headers are always dropped; only the worker sets them. */
async function forward(request, env, room) {
  const h = new Headers(request.headers);
  h.delete('X-Room-Id');
  h.delete('X-Room-Key');
  h.delete('X-Room-Idle-Days');
  if (!room) return campaignStub(env).fetch(new Request(request, { headers: h }));
  h.set('X-Room-Id', room);
  h.set('X-Room-Key', await gmKeyFor(env.ROOM_SECRET, room));
  h.set('X-Room-Idle-Days', String(IDLE_DAYS(env)));
  return env.CAMPAIGNS.get(env.CAMPAIGNS.idFromName(`room:${room}`)).fetch(new Request(request, { headers: h }));
}

async function roomsApi(request, env, url, room, ctx) {
  const p = url.pathname;
  const ip = ipOf(request);
  if (p === '/api/rooms' && request.method === 'POST') {
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return json(403, { error: 'forbidden origin' }, url);
    const ok = await lobbyCall(env, 'room', { ip });
    if (!ok.allowed) return json(429, { error: 'rate_limited', msg: 'Too many new tables from this network today. Try again tomorrow.' }, url);
    const id = await newRoomId(env.ROOM_SECRET);
    const key = await gmKeyFor(env.ROOM_SECRET, id);
    usageCount(env, ctx, 'table');
    return json(200, { room: id, gmUrl: `${url.origin}/r/${id}/gm#k=${key}`, idleDays: IDLE_DAYS(env) }, url,
      { 'set-cookie': roomCookie(id, { secure: url.protocol === 'https:' }) });
  }
  if (p === '/api/tvcode' && request.method === 'POST') {
    if (!room) return json(401, { error: 'no_room' }, url);
    if (request.headers.get('X-GM-Key') !== (await gmKeyFor(env.ROOM_SECRET, room))) return json(401, { error: 'bad_key' }, url);
    const r = await lobbyCall(env, 'code', { room, ip });
    return r?.code ? json(200, { ...r, tvUrl: `${url.origin}/pair` }, url) : json(429, { error: 'rate_limited' }, url);
  }
  const m = /^\/api\/tvcode\/(\d{4})$/.exec(p);
  if (m && request.method === 'GET') {
    const r = await lobbyCall(env, 'lookup', { code: m[1], ip });
    if (r.room) return json(200, { url: `/r/${r.room}/tv` }, url);
    return json(r.error === 'rate_limited' ? 429 : 404, { error: r.error }, url);
  }
  return null;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const p = url.pathname;
    const room = await roomOf(request, env, url);

    // End-of-part ratings (web/js/feedback.js): anonymous, stored in the lobby object. Read: GET ?key=FEEDBACK_KEY.
    if (p === '/api/feedback') {
      if (request.method === 'POST') {
        const origin = request.headers.get('Origin');
        if (origin && origin !== url.origin) return json(403, { error: 'forbidden origin' }, url);
        const raw = await request.text();
        if (raw.length > 4096) return json(413, { error: 'too_large' }, url);
        let body = null;
        try { body = JSON.parse(raw); } catch { /* bad json */ }
        const row = normalizeFeedback(body);
        if (!row) return json(400, { error: 'bad_feedback' }, url);
        const r = await lobbyCall(env, 'feedback', { ip: ipOf(request), row });
        if (r?.ok) usageCount(env, ctx, 'part1');
        if (r?.ok && env.NOTIFY_URL) {
          const n = feedbackNotice(row, env.NOTIFY_URL);
          const sent = fetch(n.url, n.init).catch(() => null);
          if (ctx?.waitUntil) ctx.waitUntil(sent);
        }
        return r?.ok ? json(200, { ok: true }, url) : json(429, { error: 'rate_limited' }, url);
      }
      if (request.method === 'GET' && env.FEEDBACK_KEY && url.searchParams.get('key') === env.FEEDBACK_KEY) {
        return withHeaders(new Response(JSON.stringify(await lobbyCall(env, 'feedbackList', {}), null, 1), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }), url);
      }
      return json(404, { error: 'not found' }, url);
    }

    // Usage numbers for the maintainer (same key as the ratings). ?days=1..400, default 30.
    if (p === '/api/stats') {
      if (request.method === 'GET' && usageOn(env) && env.FEEDBACK_KEY && url.searchParams.get('key') === env.FEEDBACK_KEY) {
        const days = Math.min(400, Math.max(1, Number(url.searchParams.get('days')) || 30));
        return withHeaders(new Response(JSON.stringify(await lobbyCall(env, 'stats', { days }), null, 1), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }), url);
      }
      return json(404, { error: 'not found' }, url);
    }

    // "Hlášení Systému": numbers + ratings on one Czech page for the maintainer (server/stats-page.js).
    if (p === '/stats' || p === '/stats/') {
      if (request.method === 'GET' && usageOn(env) && env.FEEDBACK_KEY && url.searchParams.get('key') === env.FEEDBACK_KEY) {
        const raw = await lobbyCall(env, 'statsRaw', {});
        const report = weekReport(raw.counters ?? [], raw.evenings ?? [], raw.feedback ?? [], Date.now());
        if (url.searchParams.get('format') === 'json') return json(200, report, url, { 'x-robots-tag': 'noindex' });
        return withHeaders(new Response(renderStatsPage(report), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } }), url,
          { 'x-robots-tag': 'noindex', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", 'referrer-policy': 'no-referrer' });
      }
      return json(404, { error: 'not found' }, url);
    }

    if (roomsOn(env)) {
      const entry = parseEntry(p);
      if (entry) {
        if (!(await validRoomId(env.ROOM_SECRET, entry.id))) return text(404, 'This table link is not valid. Ask your GM for a new one.', url);
        return withHeaders(new Response(null, { status: 302, headers: { location: entry.rest + url.search, 'set-cookie': roomCookie(entry.id, { secure: url.protocol === 'https:' }), 'cache-control': 'no-store' } }), url);
      }
      if (p.startsWith('/api/rooms') || p.startsWith('/api/tvcode')) {
        const r = await roomsApi(request, env, url, room, ctx);
        if (r) return r;
      }
      if (!room && (p === '/ws' || p === '/api/export' || p === '/api/voice' || p === '/api/import' || p.startsWith('/api/tts/') || p.startsWith('/api/content/') || p.startsWith('/api/maps/') || p.startsWith('/pack/content/'))) {
        return json(401, { error: 'no_room' }, url);
      }
      if (!room && p === '/api/info') return json(200, { edition: 'cloud', legacy: false, keyLogin: true, rooms: true, room: null }, url);
    }

    if (p === '/ws') {
      if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return text(426, 'expected a WebSocket upgrade', url);
      if (request.method !== 'GET') return text(405, 'method not allowed', url);
      // Same origin only: a browser on another site cannot open a socket to this game.
      if (request.headers.get('Origin') !== url.origin) return text(403, 'forbidden origin', url);
      return forward(request, env, room);
    }

    if (p.startsWith('/api/')) {
      // GM-only writes, same origin when a browser sends it.
      if (['/api/import', '/api/content/import', '/api/maps/image'].includes(p) && request.method === 'POST') {
        const origin = request.headers.get('Origin');
        if (origin && origin !== url.origin) return json(403, { error: 'forbidden origin' }, url);
        return withHeaders(await forward(request, env, room), url, { 'cache-control': 'no-store' });
      }
      if (request.method !== 'GET') return json(405, { error: 'method not allowed' }, url);
      if (p === '/api/health') return json(200, { ok: true }, url);
      if (p === '/api/info') return forward(request, env, room);
      if (p.startsWith('/api/tts/')) return withHeaders(await forward(request, env, room), url, { 'cache-control': 'no-store' });
      if (p === '/api/export' || p === '/api/voice') return withHeaders(await forward(request, env, room), url, { 'cache-control': 'no-store' });
      return json(404, { error: 'not found' }, url);
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') return text(405, 'method not allowed', url);

    if (p === '/qr') {
      const t = url.searchParams.get('text') ?? '';
      if (!t || t.length > 1000) return text(400, 'text required (max 1000 chars)', url);
      return withHeaders(new Response(qrSvg(t, { margin: 1 }), { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' } }), url);
    }

    if (p.startsWith('/pack/content/')) {
      const response = await forward(request, env, room);
      return withHeaders(response, url, { 'content-security-policy': "default-src 'none'; sandbox" });
    }

    // Raw pack data is compiled into the worker, never served as a file. Exception: ready adventures
    // (`<pack>/campaigns/*.json`, copied by build_cloud) that the empty GM desk offers to load.
    if (p.startsWith('/pack/') && /\.json$/i.test(p) && !/^\/pack\/campaigns\/[a-z0-9_-]+\.json$/.test(p)) return text(404, 'not found', url);
    if (room && request.method === 'GET' && /^\/pack\/campaigns\/[a-z0-9_-]+\.json$/.test(p) && p !== '/pack/campaigns/index.json') usageCount(env, ctx, 'ready');

    // /start is always the start page (a GM with a table can start or switch to another one); /pair always the TV code page.
    const page = (roomsOn(env) && (!room || ['/start', '/pair'].includes(p.replace(/\/+$/, ''))) && roomlessPage(p)) || pageFor(p);
    const assetUrl = new URL(page ? `/${page}` : p, url);
    const res = await env.ASSETS.fetch(new Request(assetUrl, { method: request.method, headers: request.headers }));
    if (res.status === 404) return text(404, 'not found', url);
    const extra = {};
    if (page) extra['cache-control'] = isSecretPath(p) ? 'no-store' : 'no-cache';
    return withHeaders(res, url, extra);
  },
};

export class Campaign extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
    this.sql = ctx.storage.sql;
    this.migrate();
    const pack = getPack();
    const raw = this.readParts('SELECT json FROM state ORDER BY part');
    const state = raw ? normalizeState(raw, pack, Date.now()) : createState(pack, Date.now());
    let wrote = false;
    this.host = createHost({
      pack,
      state,
      legacy: false,
      edition: 'cloud',
      gmKey: env.GM_KEY || '',
      // System voice: ELEVENLABS_API_KEY is a Worker secret; audio cached in this object's SQLite
      // (tts_meta + tts_chunk, 1 MB chunks, LRU, TTS_CACHE_MB, default 50).
      tts: {
        apiKey: env.ELEVENLABS_API_KEY || '',
        voiceId: env.ELEVENLABS_VOICE_ID || null,
        modelId: env.ELEVENLABS_MODEL_ID || null,
        baseUrl: env.ELEVENLABS_BASE_URL || undefined,
        fetch: (...a) => fetch(...a),
        store: sqlTtsStore(this.sql, (fn) => ctx.storage.transactionSync(fn)),
        capBytes: (Number(env.TTS_CACHE_MB) || 50) * 1024 * 1024,
      },
      ai: createAI({ ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY, AI_MODEL: env.AI_MODEL, AI_MAX_CALLS: env.AI_MAX_CALLS }, (...a) => fetch(...a)),
      log: console,
      send: (ws, msg) => ws.send(msg),
      close: (ws, code, reason) => {
        try {
          ws.close(code, reason);
        } catch {}
      },
      onMeta: (ws, meta) => {
        ws.serializeAttachment(meta);
        this.usageSync();
      },
      persist: (st, entry) => {
        wrote = true;
        this.persist(st, entry);
        this.touch(entry.at ?? Date.now());
        if (entry.prev && !entry.prev.combat?.active && st.combat?.active) this.usageFeed({ type: 'fight' });
      },
      campaigns: {
        list: () => this.sql.exec('SELECT meta FROM campaigns WHERE part = 0 ORDER BY at DESC').toArray().map((r) => JSON.parse(r.meta)),
        load: (id) => this.readParts('SELECT json FROM campaigns WHERE id = ? ORDER BY part', String(id)),
        save: (id, meta, st) => {
          const body = JSON.stringify(st);
          this.ctx.storage.transactionSync(() => {
            this.sql.exec('DELETE FROM campaigns WHERE id = ?', id);
            for (let i = 0, n = 0; i < body.length || i === 0; i += CHUNK, n++) {
              this.sql.exec('INSERT INTO campaigns (id, part, at, meta, json) VALUES (?, ?, ?, ?, ?)', id, n, meta.savedAt ?? Date.now(), JSON.stringify(meta), body.slice(i, i + CHUNK));
            }
          });
        },
        remove: (id) => this.sql.exec('DELETE FROM campaigns WHERE id = ?', String(id)),
      },
      snapshots: {
        create: (reason, st, at) => this.snapshotCreate(reason, st, at),
        list: () => this.snapshotList(),
        load: (id) => this.readParts('SELECT json FROM snapshots WHERE id = ? ORDER BY part', Number(id)),
      },
    });
    if (!raw && !wrote) this.persist(this.host.state, { at: Date.now(), by: 'system', action: null, system: true });
    for (const ws of ctx.getWebSockets()) this.host.restore(ws, ws.deserializeAttachment());
    // Keepalive pings are answered without waking the object from hibernation.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
  }

  // ---- rooms: this object is one public table -------------------------------------------------------------------
  roomEnter(id, key, idleDays) {
    if (key) this.host.setGmKey(key);
    this.idleDays = idleDays;
    if (this.kvGet('room') !== id) this.kvSet('room', id);
    this.touch(Date.now(), true);
  }

  /** Re-arms the idle alarm at most every 6 hours (rooms only). */
  touch(now, force = false) {
    if (!this.kvGet('room')) return;
    const last = Number(this.kvGet('touched') || 0);
    if (!force && now - last < 6 * 3_600_000) return;
    if (now - last < 60_000) return;
    this.kvSet('touched', String(now));
    if (this.idleDays) this.kvSet('idleDays', String(this.idleDays));
    this.scheduleAlarm();
  }

  /** One alarm serves both jobs: idle delete (touched + idle days) and closing a finished evening (usage). */
  scheduleAlarm() {
    const days = this.idleDays || Number(this.kvGet('idleDays')) || 90;
    const idle = Number(this.kvGet('touched') || Date.now()) + days * 86_400_000;
    const due = usageOn(this.env) ? usageDue(readUsage(this.kvGet('usage')), usageOpts(this.env)) : null;
    this.ctx.storage.setAlarm(due != null ? Math.min(idle, due) : idle);
  }

  // ---- usage (server/usage.js): presence + fights → evenings and funnel marks, reported to the lobby ----------------
  usageFeed(e, now = Date.now()) {
    if (!usageOn(this.env) || !this.kvGet('room')) return;
    try {
      const before = readUsage(this.kvGet('usage'));
      const { u, out } = usageStep(before, e, now, usageOpts(this.env));
      this.kvSet('usage', JSON.stringify(u));
      for (const o of out) {
        const p = o.kind === 'evening' ? lobbyCall(this.env, 'evening', { row: o.row }) : lobbyCall(this.env, 'count', { metric: o.metric });
        this.ctx.waitUntil(p.catch(() => null));
      }
      if (usageDue(u, usageOpts(this.env)) !== usageDue(before, usageOpts(this.env))) this.scheduleAlarm();
    } catch (err) {
      console.warn(`[usage] ${err.message}`);
    }
  }

  usageSync(gone = null) {
    if (!usageOn(this.env) || !this.kvGet('room')) return;
    const metas = [];
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === gone) continue;
      try { metas.push(ws.deserializeAttachment()); } catch { /* closed */ }
    }
    this.usageFeed(presenceOf(metas));
  }

  /** Idle room: everything is deleted (the GM was told on the start page and keeps backups in a folder). */
  async alarm() {
    if (!this.kvGet('room')) return;
    this.usageFeed({ type: 'tick' });
    const days = Number(this.kvGet('idleDays')) || 90;
    const last = Number(this.kvGet('touched') || 0);
    if (Date.now() - last >= days * 86_400_000 - 60_000) {
      for (const ws of this.ctx.getWebSockets()) try { ws.close(1001, 'table deleted after inactivity'); } catch {}
      await this.ctx.storage.deleteAll();
    } else {
      this.scheduleAlarm();
    }
  }

  kvGet(k) {
    const row = this.sql.exec('SELECT v FROM meta WHERE k = ?', k).toArray()[0];
    return row ? row.v : null;
  }

  kvSet(k, v) {
    this.sql.exec('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', k, String(v));
  }

  /** The shared lobby object (name "__lobby__"): rate limits and TV codes. Internal only (the worker calls it). */
  async lobbyResponse(request, url) {
    const body = await request.json().catch(() => ({}));
    const sql = this.sql;
    const kv = {
      get: (k) => sql.exec('SELECT v FROM lobby_kv WHERE k = ? AND until > ?', k, Date.now()).toArray()[0]?.v ?? null,
      set: (k, v, until) => sql.exec('INSERT OR REPLACE INTO lobby_kv (k, v, until) VALUES (?, ?, ?)', k, String(v), until),
      sweep: (now) => sql.exec('DELETE FROM lobby_kv WHERE until <= ?', now),
    };
    const L = lobby(kv);
    const op = url.pathname.slice('/__lobby/'.length);
    let out = { error: 'unknown' };
    if (op === 'room') out = { allowed: L.allowRoom(String(body.ip ?? '?')) };
    else if (op === 'code') out = L.tvCode(String(body.room ?? ''), String(body.ip ?? '?')) ?? { error: 'rate_limited' };
    else if (op === 'lookup') out = L.lookup(String(body.code ?? ''), String(body.ip ?? '?'));
    else if (op === 'feedback') {
      if (!L.allowFeedback(String(body.ip ?? '?'))) out = { ok: false };
      else {
        sql.exec('INSERT INTO feedback (at, json) VALUES (?, ?)', Date.now(), JSON.stringify(body.row ?? {}).slice(0, 4096));
        out = { ok: true };
      }
    } else if (op === 'count') {
      const metric = String(body.metric ?? '');
      if (USAGE_METRICS.has(metric)) {
        sql.exec('INSERT INTO usage_day (day, metric, n) VALUES (?, ?, 1) ON CONFLICT(day, metric) DO UPDATE SET n = n + 1', new Date().toISOString().slice(0, 10), metric);
        out = { ok: true };
      }
    } else if (op === 'evening') {
      const r = body.row ?? {};
      const num = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(r.day))) {
        const row = { day: r.day, minutes: num(r.minutes, 7 * 24 * 60), crawlers: num(r.crawlers, 64), phones: num(r.phones, 64), tvs: num(r.tvs, 16), fights: num(r.fights, 9999), gm: !!r.gm };
        sql.exec('INSERT INTO usage_evening (at, day, json) VALUES (?, ?, ?)', Date.now(), row.day, JSON.stringify(row));
        sql.exec('DELETE FROM usage_evening WHERE at < ?', Date.now() - 400 * 86_400_000);
        out = { ok: true };
      }
    } else if (op === 'stats') {
      const days = Math.min(400, Math.max(1, Number(body.days) || 30));
      const from = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
      const counters = sql.exec('SELECT day, metric, n FROM usage_day WHERE day >= ?', from).toArray();
      const evenings = sql.exec('SELECT json FROM usage_evening WHERE day >= ?', from).toArray().map((r) => JSON.parse(r.json));
      out = usageSummary(counters, evenings, { days });
    } else if (op === 'statsRaw') {
      const from = new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10);
      out = {
        counters: sql.exec('SELECT day, metric, n FROM usage_day WHERE day >= ?', from).toArray(),
        evenings: sql.exec('SELECT json FROM usage_evening WHERE day >= ?', from).toArray().map((r) => JSON.parse(r.json)),
        feedback: sql.exec('SELECT json FROM feedback ORDER BY at DESC LIMIT 1000').toArray().map((r) => JSON.parse(r.json)),
      };
    } else if (op === 'feedbackList') out = sql.exec('SELECT json FROM feedback ORDER BY at DESC LIMIT 500').toArray().map((r) => JSON.parse(r.json));
    return new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json' } });
  }

  migrate() {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS lobby_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, until INTEGER NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS feedback (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, json TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS usage_day (day TEXT NOT NULL, metric TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, metric))`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS usage_evening (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, day TEXT NOT NULL, json TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS state (part INTEGER PRIMARY KEY, json TEXT NOT NULL, at INTEGER NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS log (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, by TEXT NOT NULL, action TEXT NOT NULL)`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS log_at ON log (at)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS campaigns (id TEXT NOT NULL, part INTEGER NOT NULL, at INTEGER NOT NULL, meta TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (id, part))`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS snapshots (id INTEGER NOT NULL, part INTEGER NOT NULL, at INTEGER NOT NULL, reason TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (id, part))`);
  }

  readParts(query, ...args) {
    const rows = this.sql.exec(query, ...args).toArray();
    if (!rows.length) return null;
    return JSON.parse(rows.map((r) => r.json).join(''));
  }

  /** State row + log row in one transaction, synchronously (the ack waits on the output gate). */
  persist(st, entry) {
    const body = JSON.stringify(st);
    const parts = [];
    for (let i = 0; i < body.length || i === 0; i += CHUNK) parts.push(body.slice(i, i + CHUNK));
    this.ctx.storage.transactionSync(() => {
      parts.forEach((part, i) => this.sql.exec('INSERT OR REPLACE INTO state (part, json, at) VALUES (?, ?, ?)', i, part, entry.at));
      this.sql.exec('DELETE FROM state WHERE part >= ?', parts.length);
      if (entry.action) this.sql.exec('INSERT INTO log (at, by, action) VALUES (?, ?, ?)', entry.at, String(entry.by ?? '?'), JSON.stringify(entry.action));
    });
  }

  snapshotCreate(reason, st, at) {
    const body = JSON.stringify(st);
    let id;
    this.ctx.storage.transactionSync(() => {
      id = (this.sql.exec('SELECT COALESCE(MAX(id), 0) + 1 AS id FROM snapshots').one().id);
      for (let i = 0, n = 0; i < body.length || i === 0; i += CHUNK, n++) {
        this.sql.exec('INSERT INTO snapshots (id, part, at, reason, json) VALUES (?, ?, ?, ?, ?)', id, n, at, reason, body.slice(i, i + CHUNK));
      }
      this.sql.exec(`DELETE FROM snapshots WHERE id NOT IN (SELECT DISTINCT id FROM snapshots ORDER BY id DESC LIMIT ${KEEP_SNAPSHOTS})`);
    });
    return id;
  }

  snapshotList() {
    return this.sql
      .exec('SELECT id, MIN(at) AS at, MIN(reason) AS reason, SUM(length(json)) AS size FROM snapshots GROUP BY id ORDER BY id DESC')
      .toArray()
      .map((r) => ({ id: r.id, at: r.at, reason: r.reason, size: r.size }));
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/__lobby/')) return this.lobbyResponse(request, url);
    const roomId = request.headers.get('X-Room-Id');
    if (roomId) this.roomEnter(roomId, request.headers.get('X-Room-Key'), Number(request.headers.get('X-Room-Idle-Days')) || 90);
    this.host.setBase(roomId ? `${url.origin}/r/${roomId}` : url.origin);
    if (url.pathname === '/ws') {
      if (!this.host.canAccept()) return new Response('too many connections', { status: 503 });
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      this.host.connect(server, { ip: ipOf(request), base: roomId ? `${url.origin}/r/${roomId}` : url.origin });
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname === '/api/info') return json(200, { edition: 'cloud', legacy: false, keyLogin: true, campaign: this.host.joinCampaign(), ...(roomId ? { rooms: true, room: roomId, idleDays: this.idleDays } : {}) }, url);
    if (url.pathname === '/api/export') return this.exportResponse(request, url);
    if (url.pathname === '/api/voice') {
      const r = this.host.checkGm({ key: request.headers.get('X-GM-Key') ?? '' }, ipOf(request));
      if (r !== 'ok') return json(r === 'rate_limited' ? 429 : 401, { error: r }, url);
      return json(200, { lines: voiceReviewLines(this.host.pack, this.host.state.session.voice) }, url);
    }
    if (url.pathname === '/api/import' && request.method === 'POST') return this.importResponse(request);
    if (['/api/content/import', '/api/maps/image'].includes(url.pathname) && request.method === 'POST') {
      const r = this.host.checkGm({ key: request.headers.get('X-GM-Key') ?? '' }, ipOf(request));
      if (r !== 'ok') return json(r === 'rate_limited' ? 429 : 401, { error: r }, url);
      const importFile = url.pathname === '/api/maps/image' ? importMapImageResponse : importContentResponse;
      return importFile(this.host, {
        body: request.body, campaignId: request.headers.get('X-System-Campaign-Id'),
        contentType: request.headers.get('content-type'), search: url.searchParams,
      });
    }
    if (url.pathname.startsWith('/pack/content/')) return contentArtResponse(this.host.state, url.pathname, request.method === 'HEAD');
    if (url.pathname.startsWith('/api/tts/')) return this.ttsResponse(request, url);
    return new Response('not found', { status: 404 });
  }

  /** GET /api/tts/<hash>.mp3 — cached System voice audio, GM only (X-GM-Key). */
  ttsResponse(request, url) {
    const r = this.host.checkGm({ key: request.headers.get('X-GM-Key') ?? '' }, ipOf(request));
    const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
    if (r !== 'ok') return new Response(JSON.stringify({ error: r }), { status: r === 'rate_limited' ? 429 : 401, headers });
    const m = /^\/api\/tts\/([0-9a-f]{64})\.mp3$/.exec(url.pathname);
    const bytes = m && HASH_RE.test(m[1]) ? this.host.tts.audio(m[1]) : null;
    if (!bytes) return new Response(JSON.stringify({ error: 'not_found' }), { status: 404, headers });
    return new Response(bytes, { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' } });
  }

  /** POST /api/import — restore a campaign from the GM's backup file (X-GM-Key). */
  async importResponse(request) {
    const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
    const r = this.host.checkGm({ key: request.headers.get('X-GM-Key') ?? '' }, ipOf(request));
    if (r !== 'ok') return new Response(JSON.stringify({ error: r }), { status: r === 'rate_limited' ? 429 : 401, headers });
    const text = await request.text();
    if (text.length > 20 * 1024 * 1024) return new Response(JSON.stringify({ error: 'too_big' }), { status: 413, headers });
    try {
      return new Response(JSON.stringify(this.host.importCampaign(JSON.parse(text))), { headers });
    } catch (e) {
      return new Response(JSON.stringify({ error: 'bad_request', msg: e.message }), { status: 400, headers });
    }
  }

  exportResponse(request, url) {
    const r = this.host.checkGm({ key: request.headers.get('X-GM-Key') ?? '' }, ipOf(request));
    const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
    if (r !== 'ok') return new Response(JSON.stringify({ error: r }), { status: r === 'rate_limited' ? 429 : 401, headers });
    const kind = url.searchParams.get('kind') === 'campaign' ? 'campaign' : 'session';
    const st = this.host.state;
    const since = kind === 'session' ? st.session.startedAt : 0;
    const log = this.sql
      .exec('SELECT seq, at, by, action FROM log WHERE at >= ? ORDER BY seq', since)
      .toArray()
      .map((row) => ({ seq: row.seq, at: row.at, by: row.by, action: JSON.parse(row.action) }));
    const pack = this.host.pack;
    const at = Date.now();
    const data = {
      format: 'the-system-export/1', kind, edition: 'cloud', exportedAt: at,
      pack: { id: pack.id, name: pack.name, version: pack.version },
      session: st.session, state: st, log, snapshots: this.snapshotList(),
    };
    headers['content-disposition'] = `attachment; filename="system-${kind}-${new Date(at).toISOString().slice(0, 10)}.json"`;
    return new Response(JSON.stringify(data), { headers });
  }

  webSocketMessage(ws, message) {
    if (!this.host.has(ws)) this.host.restore(ws, ws.deserializeAttachment());
    this.host.message(ws, typeof message === 'string' ? message : null);
  }

  webSocketClose(ws) {
    this.host.disconnect(ws);
    this.usageSync(ws);
    try {
      ws.close(1000, 'bye');
    } catch {}
  }

  webSocketError(ws) {
    this.host.disconnect(ws);
    this.usageSync(ws);
  }
}
