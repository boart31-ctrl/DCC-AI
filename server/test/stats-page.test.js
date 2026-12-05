import test from 'node:test';
import assert from 'node:assert/strict';
import { weekReport, renderStatsPage, feedbackNotice, headline } from '../stats-page.js';

const NOW = Date.UTC(2026, 11, 13, 18);
const counters = [
  { day: '2026-12-13', metric: 'table', n: 5 }, { day: '2026-12-12', metric: 'tv', n: 4 }, { day: '2026-12-12', metric: 'phone', n: 2 },
  { day: '2026-12-12', metric: 'fight', n: 2 }, { day: '2026-12-12', metric: 'part1', n: 1 },
  { day: '2026-12-03', metric: 'table', n: 2 }, // previous week
];
const evenings = [
  { day: '2026-12-12', minutes: 190, crawlers: 4, phones: 4, tvs: 1, fights: 3, gm: true },
  { day: '2026-12-11', minutes: 40, crawlers: 2, phones: 2, tvs: 1, fights: 0, gm: true },
  { day: '2026-12-02', minutes: 100, crawlers: 3, phones: 3, tvs: 1, fights: 1, gm: true },
];
const feedback = [
  { at: NOW - 3_600_000, adventureId: 'hotel_abyss', part: 'Part 1', scores: { fun: 5, story: 4, ease: 3 }, message: 'Super <script>alert(1)</script> & díky', players: 4, lang: 'cs' },
  { at: NOW - 20 * 86_400_000, adventureId: 'hotel_abyss', part: 'Part 1', scores: { fun: 3, story: 3, ease: 3 }, message: '', players: 2, lang: 'en' },
];

test('week report: windows, trend base, death floor, ratings, records', () => {
  const r = weekReport(counters, evenings, feedback, NOW);
  assert.equal(r.week.from, '2026-12-07');
  assert.equal(r.prev.to, '2026-12-06');
  assert.equal(r.week.tablesCreated, 5);
  assert.equal(r.prev.tablesCreated, 2);
  assert.equal(r.week.playedEvenings, 2);
  assert.equal(r.week.medianMinutes, 115);
  assert.equal(r.prev.playedEvenings, 1);
  assert.deepEqual(r.dies, { step: 'phone', after: 'tv', lost: 2, of: 4 });
  assert.equal(r.ratings.week.count, 1);
  assert.equal(r.ratings.allTime.fun, 4);
  assert.equal(r.messages.length, 1);
  assert.equal(r.records.longest.minutes, 190);
});

test('page escapes rating text and names the floor where tables die', () => {
  const html = renderStatsPage(weekReport(counters, evenings, feedback, NOW));
  assert.ok(!html.includes('<script>alert'), 'user text escaped');
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('TADY UMÍRAJÍ'));
  assert.ok(html.includes('noindex'));
  const empty = renderStatsPage(weekReport([], [], [], NOW));
  assert.ok(empty.includes('Hlášení Systému'));
  assert.match(headline(weekReport([], [], [], NOW)), /\S/);
});

test('rating notice: ntfy gets an ASCII-safe title, Discord gets JSON without mentions', () => {
  const row = feedback[0];
  const n = feedbackNotice(row, 'https://ntfy.sh/crawlontv-secret');
  assert.match(n.init.headers.Title, /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
  assert.ok(Buffer.from(n.init.headers.Title.slice(10, -2), 'base64').toString('utf8').startsWith('Nové hodnocení'));
  assert.ok(n.init.body.includes('díky'));
  const d = feedbackNotice(row, 'https://discord.com/api/webhooks/1/abc');
  const body = JSON.parse(d.init.body);
  assert.deepEqual(body.allowed_mentions, { parse: [] });
  assert.ok(body.content.includes('5/4/3★'));
});
