import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyUsage, readUsage, presenceOf, usageStep, usageDue, usageSummary, GAP_MS } from '../usage.js';

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 5, 18, 0);

function run(events) {
  let u = emptyUsage();
  const out = [];
  for (const [at, e] of events) {
    const r = usageStep(u, e, T0 + at * MIN);
    u = r.u;
    out.push(...r.out);
  }
  return { u, out };
}
const P = (gm, tvs, players) => ({ type: 'presence', gm, tvs, players });

test('presence counts only authed roles and distinct crawlers', () => {
  const p = presenceOf([{ role: 'gm' }, { role: 'stage' }, { role: 'pairing' }, { role: 'player', playerId: 'a' }, { role: 'player', playerId: 'a' }, { role: 'player', playerId: 'b' }, { role: 'claim' }, null]);
  assert.deepEqual(p, { type: 'presence', gm: 1, tvs: 1, players: ['a', 'b'] });
});

test('an evening survives short reconnects and closes 30 min after the last socket', () => {
  const { u, out } = run([
    [0, P(1, 0, [])],
    [5, P(1, 1, [])],
    [10, P(1, 1, ['a', 'b'])],
    [20, { type: 'fight' }],
    [60, P(1, 1, ['a'])], // phone b asleep
    [70, P(1, 1, ['a', 'b', 'c'])],
    [200, P(0, 0, [])], // everyone gone
    [215, P(1, 0, [])], // GM back within 30 min → same evening
    [220, P(0, 0, [])],
  ]);
  assert.equal(out.filter((o) => o.kind === 'evening').length, 0, 'not closed yet');
  assert.deepEqual(out.filter((o) => o.kind === 'mark').map((o) => o.metric), ['tv', 'phone', 'fight']);
  assert.equal(usageDue(u), T0 + 220 * MIN + GAP_MS);
  const r = usageStep(u, { type: 'tick' }, T0 + 251 * MIN);
  assert.deepEqual(r.out, [{ kind: 'evening', row: { day: '2026-12-05', minutes: 220, crawlers: 3, phones: 3, tvs: 1, fights: 1, gm: true } }]);
  assert.equal(r.u.ev, null);
  assert.equal(usageDue(r.u), null);
});

test('a new connection after the gap closes the old evening and starts a new one; marks only once', () => {
  const { u, out } = run([
    [0, P(1, 1, ['a'])],
    [30, P(0, 0, [])],
    [100, P(1, 1, ['a'])],
  ]);
  const ev = out.filter((o) => o.kind === 'evening');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].row.minutes, 30);
  assert.equal(out.filter((o) => o.kind === 'mark').length, 2);
  assert.equal(u.ev.start, T0 + 100 * MIN);
});

test('a page opened for a few seconds is not an evening; input record is not mutated', () => {
  const before = emptyUsage();
  const a = usageStep(before, P(1, 0, []), T0);
  assert.deepEqual(before, emptyUsage());
  const b = usageStep(a.u, P(0, 0, []), T0 + 10_000);
  const c = usageStep(b.u, { type: 'tick' }, T0 + GAP_MS + 20_000);
  assert.deepEqual(c.out, []);
  assert.equal(c.u.ev, null);
});

test('readUsage tolerates junk', () => {
  assert.deepEqual(readUsage('nope'), emptyUsage());
  assert.deepEqual(readUsage(null), emptyUsage());
  assert.deepEqual(readUsage('{"ev":{"start":"x"},"marks":{"tv":1}}'), { ev: null, marks: { tv: 1 } });
});

test('summary: totals, medians over played evenings, funnel, per-day rows, window', () => {
  const now = Date.UTC(2026, 11, 5, 12);
  const counters = [
    { day: '2026-12-05', metric: 'table', n: 4 },
    { day: '2026-12-05', metric: 'tv', n: 3 },
    { day: '2026-12-05', metric: 'phone', n: 2 },
    { day: '2026-12-05', metric: 'fight', n: 1 },
    { day: '2026-12-04', metric: 'ready', n: 2 },
    { day: '2026-10-01', metric: 'table', n: 99 }, // outside 30 days
  ];
  const evenings = [
    { day: '2026-12-05', minutes: 200, crawlers: 4, phones: 4, tvs: 1, fights: 3, gm: true },
    { day: '2026-12-05', minutes: 5, crawlers: 0, phones: 0, tvs: 0, fights: 0, gm: true },
    { day: '2026-12-04', minutes: 60, crawlers: 2, phones: 2, tvs: 1, fights: 0, gm: true },
  ];
  const s = usageSummary(counters, evenings, { now });
  assert.equal(s.window.from, '2026-11-06');
  assert.equal(s.totals.tablesCreated, 4);
  assert.equal(s.totals.readyLoads, 2);
  assert.equal(s.totals.evenings, 3);
  assert.equal(s.totals.playedEvenings, 2);
  assert.equal(s.totals.medianMinutes, 130);
  assert.equal(s.totals.medianCrawlers, 3);
  assert.equal(s.totals.eveningsWithFight, 1);
  assert.deepEqual(s.funnel.map((f) => f.pct), [100, 75, 50, 25, 0]);
  assert.deepEqual(s.days[0], { day: '2026-12-05', table: 4, tv: 3, phone: 2, fight: 1, evenings: 2, played: 1, minutes: 205 });
  assert.equal(s.days[1].day, '2026-12-04');
  assert.equal(usageSummary([], [], { now }).totals.medianMinutes, null);
});
