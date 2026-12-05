#!/usr/bin/env node
// C29 usage numbers on a local public-tables worker (`wrangler dev`, real Durable Objects + alarms):
// new table → GM + TV + phone → fight → everyone leaves → the alarm closes the evening → GET /api/stats.
//   node tools/e2e_usage_cloud.mjs      (skips when wrangler is not installed)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { build } from './build_cloud.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRANGLER = path.join(ROOT, 'node_modules', '.bin', 'wrangler');
if (!fs.existsSync(WRANGLER)) { console.log('SKIP: wrangler is not installed'); process.exit(0); }
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-e2e-'));
const dist = path.join(work, 'dist');
const PORT = 8790 + Math.floor(Math.random() * 100);
const base = `http://127.0.0.1:${PORT}`;
const FK = 'fk-' + Math.random().toString(36).slice(2);
let proc;
let output = '';

function client(url) {
  const ws = new WebSocket(url, { headers: { origin: base } });
  const inbox = [];
  const waiters = [];
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    const i = waiters.findIndex((w) => w.pred(m));
    if (i >= 0) waiters.splice(i, 1)[0].resolve(m); else inbox.push(m);
  });
  ws.on('error', () => {});
  const next = (pred, ms = 8000) => {
    const i = inbox.findIndex(pred);
    if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
    return new Promise((resolve, reject) => { waiters.push({ pred, resolve }); setTimeout(() => reject(new Error('timeout')), ms).unref(); });
  };
  let n = 0;
  const call = async (a) => {
    const rid = `u${n++}`;
    ws.send(JSON.stringify({ ...a, rid }));
    const ack = await next((m) => m.t === 'ack' && m.rid === rid);
    assert.equal(ack.ok, true, `${a.t}: ${JSON.stringify(ack)}`);
    return ack.result;
  };
  const opened = new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const closed = new Promise((r) => ws.once('close', r));
  return { ws, next, call, opened, closed, send: (m) => ws.send(JSON.stringify(m)) };
}
async function hello(room, h) {
  const c = client(`${base.replace('http', 'ws')}/ws?table=${room}`);
  await c.opened;
  c.send({ t: 'hello', ...h });
  await c.next((m) => m.t === 'welcome');
  return c;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stats = async () => (await fetch(`${base}/api/stats?key=${FK}`)).json();

try {
  build(path.join(ROOT, 'packs/demo'), dist, { name: 'usage-e2e', rooms: true, log: { log() {}, warn() {} } });
  proc = spawn(WRANGLER, ['dev', '--config', path.join(dist, 'wrangler.jsonc'), '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', path.join(work, 'state'),
    '--var', 'ROOM_SECRET:usage-e2e-secret-0123456789abcdef', '--var', `FEEDBACK_KEY:${FK}`, '--var', 'USAGE_GAP_SEC:3', '--show-interactive-dev-session=false'],
  { cwd: work, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } });
  proc.stdout.on('data', (d) => (output += d));
  proc.stderr.on('data', (d) => (output += d));
  const t0 = Date.now();
  while (!/Ready on/.test(output)) {
    if (proc.exitCode !== null || Date.now() - t0 > 90_000) throw new Error(`wrangler did not start:\n${output}`);
    await sleep(200);
  }

  assert.equal((await fetch(`${base}/api/stats?key=wrong`)).status, 404, 'stats need the key');
  const made = await (await fetch(`${base}/api/rooms`, { method: 'POST', headers: { origin: base } })).json();
  const room = made.room;
  const key = made.gmUrl.split('#k=')[1];
  const gm = await hello(room, { role: 'gm', key });
  const tv = await hello(room, { role: 'stage', key });
  const pid = (await gm.call({ t: 'player.add', name: 'Tester' })).playerId;
  const gv = await gm.next((m) => m.t === 'view' && m.view.gm?.playersFull?.some((p) => p.id === pid && p.joinUrl));
  const token = gv.view.gm.playersFull.find((p) => p.id === pid).joinUrl.split('/p/')[1];
  const phone = await hello(room, { role: 'player', token });
  await gm.call({ t: 'combat.start' });
  assert.equal((await fetch(`${base}/pack/campaigns/index.json`, { headers: { 'x-table': room } })).status !== 500, true);
  await sleep(1500);
  let s = await stats();
  assert.equal(s.totals.tablesCreated, 1, JSON.stringify(s));
  assert.deepEqual(s.funnel.slice(0, 4).map((f) => f.tables), [1, 1, 1, 1], JSON.stringify(s.funnel));
  assert.equal(s.totals.evenings, 0, 'evening still open');
  console.log('  • table, TV, phone, fight counted; evening open');

  for (const c of [phone, tv, gm]) { c.ws.close(); await c.closed; }
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    s = await stats();
    if (s.totals.evenings) break;
  }
  assert.equal(s.totals.evenings, 1, `alarm closed the evening: ${JSON.stringify(s)}`);
  assert.equal(s.days[0].evenings, 1);
  console.log('  • alarm closed the evening:', JSON.stringify(s.totals));
  console.log('PASS usage e2e');
} catch (e) {
  console.error('FAIL', e.message, '\n--- wrangler ---\n', output.slice(-3000));
  process.exitCode = 1;
} finally {
  try { process.kill(-proc.pid, 'SIGKILL'); } catch {}
  if (!process.env.E2E_KEEP) fs.rmSync(work, { recursive: true, force: true });
}
