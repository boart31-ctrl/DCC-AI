// Anonymous usage numbers for public tables (C29). No IPs, no table ids, no names leave the table object.
//
// Each table object keeps one small record `u` (JSON in its meta table) and feeds it events:
//   { type: 'presence', gm, tvs, players: [playerId…] }   who is connected right now (after any socket change)
//   { type: 'fight' }                                       a fight started (combat became active)
//   { type: 'tick' }                                        the alarm fired (closes an evening nobody returned to)
// usageStep() returns the new record and what to report to the lobby:
//   { kind: 'mark', metric }   first time this table ever reached a step (tv / phone / fight) → funnel
//   { kind: 'evening', row }   one finished evening: day, minutes, crawlers, peak phones, TVs, fights, GM present
// An evening = sockets open with gaps shorter than GAP_MS (phones sleep and reconnect all the time).
// The lobby keeps per-day counters + evening rows; usageSummary() turns them into the /api/stats answer.

export const GAP_MS = 30 * 60_000;
export const MIN_EVENING_MS = 60_000; // shorter = a page opened and closed, not reported
export const PLAYED_MIN = 15; // evenings of at least this many minutes count as "played"
export const FUNNEL = ['table', 'tv', 'phone', 'fight', 'part1'];

const day = (t) => new Date(t).toISOString().slice(0, 10);

export function emptyUsage() {
  return { ev: null, marks: {} };
}

/** Normalizes a stored record (old or broken JSON → empty). */
export function readUsage(raw) {
  try {
    const u = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (u && typeof u === 'object') return { ev: u.ev && typeof u.ev.start === 'number' ? u.ev : null, marks: u.marks && typeof u.marks === 'object' ? u.marks : {} };
  } catch { /* fall through */ }
  return emptyUsage();
}

/** Presence from socket metas (as the host stores them: role, playerId). Waiting/pairing sockets don't count. */
export function presenceOf(metas) {
  let gm = 0;
  let tvs = 0;
  const players = new Set();
  for (const m of metas) {
    if (!m) continue;
    if (m.role === 'gm') gm++;
    else if (m.role === 'stage') tvs++;
    else if (m.role === 'player' && m.playerId) players.add(String(m.playerId));
  }
  return { type: 'presence', gm, tvs, players: [...players] };
}

function finish(ev, minMs) {
  const end = ev.closed ?? ev.last;
  if (end - ev.start < minMs) return null;
  return {
    day: day(ev.start),
    minutes: Math.round((end - ev.start) / 60_000),
    crawlers: ev.players.length,
    phones: ev.peakPlayers,
    tvs: ev.peakTvs,
    fights: ev.fights,
    gm: !!ev.gm,
  };
}

/** One event → { u, out[] }. Pure: never mutates the input record. */
export function usageStep(prev, e, now, { gapMs = GAP_MS, minMs = MIN_EVENING_MS } = {}) {
  const u = { ev: prev.ev ? { ...prev.ev, players: [...prev.ev.players] } : null, marks: { ...prev.marks } };
  const out = [];
  const close = () => {
    const row = finish(u.ev, minMs);
    if (row) out.push({ kind: 'evening', row });
    u.ev = null;
  };
  const mark = (metric) => {
    if (u.marks[metric]) return;
    u.marks[metric] = now;
    out.push({ kind: 'mark', metric });
  };
  // An evening whose last socket closed long ago is over, whatever event arrives now.
  if (u.ev?.closed != null && now - u.ev.closed >= gapMs) close();

  if (e.type === 'presence') {
    const live = e.gm + e.tvs + e.players.length > 0;
    if (live && !u.ev) u.ev = { start: now, last: now, closed: null, peakPlayers: 0, peakTvs: 0, players: [], fights: 0, gm: false };
    if (u.ev) {
      u.ev.last = now;
      u.ev.closed = live ? null : (u.ev.closed ?? now);
      u.ev.peakPlayers = Math.max(u.ev.peakPlayers, e.players.length);
      u.ev.peakTvs = Math.max(u.ev.peakTvs, e.tvs);
      if (e.gm) u.ev.gm = true;
      for (const id of e.players) if (!u.ev.players.includes(id) && u.ev.players.length < 64) u.ev.players.push(id);
    }
    if (e.tvs > 0) mark('tv');
    if (e.players.length > 0) mark('phone');
  } else if (e.type === 'fight') {
    if (u.ev) u.ev.fights++;
    mark('fight');
  }
  return { u, out };
}

/** When the table object should wake up to close the open evening (null = nothing pending). */
export function usageDue(u, { gapMs = GAP_MS } = {}) {
  return u.ev?.closed != null ? u.ev.closed + gapMs : null;
}

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

/**
 * counters: [{ day, metric, n }] (metrics: table, ready, part1, and the funnel marks tv / phone / fight)
 * evenings: [row] from usageStep. Returns totals for the window, the funnel and one row per day (newest first).
 */
export function usageSummary(counters, evenings, { days = 30, now = Date.now() } = {}) {
  const from = day(now - (days - 1) * 86_400_000);
  const c = counters.filter((r) => r.day >= from);
  const ev = evenings.filter((r) => r.day >= from);
  const played = ev.filter((r) => r.minutes >= PLAYED_MIN);
  const sum = (metric, rows = c) => rows.filter((r) => r.metric === metric).reduce((a, r) => a + r.n, 0);
  const perDay = new Map();
  for (const r of c) {
    const d = perDay.get(r.day) ?? {};
    d[r.metric] = (d[r.metric] ?? 0) + r.n;
    perDay.set(r.day, d);
  }
  for (const r of ev) {
    const d = perDay.get(r.day) ?? {};
    d.evenings = (d.evenings ?? 0) + 1;
    if (r.minutes >= PLAYED_MIN) d.played = (d.played ?? 0) + 1;
    d.minutes = (d.minutes ?? 0) + r.minutes;
    perDay.set(r.day, d);
  }
  const funnel = Object.fromEntries(FUNNEL.map((m) => [m, sum(m)]));
  const base = funnel.table || 0;
  return {
    window: { from, to: day(now), days },
    totals: {
      tablesCreated: funnel.table,
      readyLoads: sum('ready'),
      evenings: ev.length,
      playedEvenings: played.length,
      medianMinutes: median(played.map((r) => r.minutes)),
      longestMinutes: played.length ? Math.max(...played.map((r) => r.minutes)) : null,
      medianCrawlers: median(played.map((r) => r.crawlers)),
      phonesJoined: ev.reduce((a, r) => a + r.crawlers, 0),
      eveningsWithTv: ev.filter((r) => r.tvs > 0).length,
      eveningsWithFight: ev.filter((r) => r.fights > 0).length,
    },
    funnel: FUNNEL.map((m) => ({ step: m, tables: funnel[m], pct: base ? Math.round((funnel[m] / base) * 100) : null })),
    days: [...perDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([d, v]) => ({ day: d, ...v })),
    note: `"played" = evenings of ${PLAYED_MIN}+ minutes. Funnel = tables that ever reached the step (counted on the day they reached it).`,
  };
}
