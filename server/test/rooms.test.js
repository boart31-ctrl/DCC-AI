import test from 'node:test';
import assert from 'node:assert/strict';
import { newRoomId, validRoomId, gmKeyFor, roomFromCookie, roomCookie, parseEntry, roomlessPage, lobby, memoryKv, LIMITS, ROOM_RE } from '../rooms.js';

const S = 'test-secret';

test('room ids are signed: a fresh id validates, a tampered or foreign one does not', async () => {
  const id = await newRoomId(S);
  assert.match(id, ROOM_RE);
  assert.equal(await validRoomId(S, id), true);
  assert.equal(await validRoomId('other-secret', id), false);
  const flip = id.slice(0, 15) + (id[15] === 'a' ? 'b' : 'a');
  assert.equal(await validRoomId(S, flip), false);
  for (const bad of ['', 'short', 'x'.repeat(16), null, `${id}x`, '../../etc/passw']) assert.equal(await validRoomId(S, bad), false);
  assert.equal(await validRoomId('', id), false, 'no secret = no rooms');
  await assert.rejects(newRoomId(''), /ROOM_SECRET/);
});

test('GM key is derived from the room id: stable, different per room', async () => {
  const a = await newRoomId(S), b = await newRoomId(S);
  assert.equal(await gmKeyFor(S, a), await gmKeyFor(S, a));
  assert.notEqual(await gmKeyFor(S, a), await gmKeyFor(S, b));
  assert.equal((await gmKeyFor(S, a)).length, 26);
});

test('cookie, entry path and roomless pages', () => {
  assert.equal(roomFromCookie('foo=1; room=abc; x=2'), 'abc');
  assert.equal(roomFromCookie(''), null);
  assert.match(roomCookie('abc'), /^room=abc; Path=\/; .*SameSite=Lax; Secure$/);
  assert.doesNotMatch(roomCookie('abc', { secure: false }), /Secure/);
  assert.deepEqual(parseEntry('/r/abc/tv'), { id: 'abc', rest: '/tv' });
  assert.deepEqual(parseEntry('/r/abc'), { id: 'abc', rest: '/gm' });
  assert.deepEqual(parseEntry('/r/abc/p/tok_en-123'), { id: 'abc', rest: '/p/tok_en-123' });
  assert.equal(parseEntry('/gm'), null);
  assert.equal(roomlessPage('/'), 'start.html');
  assert.equal(roomlessPage('/gm/'), 'start.html');
  assert.equal(roomlessPage('/pair'), 'tvcode.html');
  assert.equal(roomlessPage('/tv'), 'tvcode.html');
  assert.equal(roomlessPage('/p/abcdefghijklmnop'), 'tvcode.html');
  assert.equal(roomlessPage('/css/base.css'), null);
});

test('lobby: rooms per IP per day, TV codes live 15 min, lookups are rate limited', () => {
  const kv = memoryKv();
  let now = Date.UTC(2026, 10, 30, 10);
  for (let i = 0; i < LIMITS.roomsPerDay; i++) assert.equal(lobby(kv, now).allowRoom('1.1.1.1'), true);
  assert.equal(lobby(kv, now).allowRoom('1.1.1.1'), false, 'sixth room the same day refused');
  for (let i = 0; i < LIMITS.feedbackPerDay; i++) assert.equal(lobby(kv, now).allowFeedback('1.1.1.1'), true);
  assert.equal(lobby(kv, now).allowFeedback('1.1.1.1'), false, 'ratings are rate limited too');
  assert.equal(lobby(kv, now).allowRoom('2.2.2.2'), true, 'other IP unaffected');
  assert.equal(lobby(kv, now + 86_400_000).allowRoom('1.1.1.1'), true, 'next day again');

  const c = lobby(kv, now).tvCode('roomA', '1.1.1.1', () => 0.5);
  assert.match(c.code, /^\d{4}$/);
  assert.equal(lobby(kv, now + 1000).tvCode('roomA', '1.1.1.1').code, c.code, 'same room keeps its live code');
  assert.deepEqual(lobby(kv, now + 2000).lookup(c.code, '9.9.9.9'), { room: 'roomA' });
  assert.deepEqual(lobby(kv, now + 2000).lookup('12a4', '9.9.9.9'), { error: 'not_found' });
  assert.deepEqual(lobby(kv, now + LIMITS.codeTtlMs + 1).lookup(c.code, '9.9.9.9'), { error: 'not_found' }, 'expired');
  now += 3_600_000;
  for (let i = 0; i < LIMITS.codeLookupsPer10Min; i++) lobby(kv, now).lookup('0000', '6.6.6.6');
  assert.deepEqual(lobby(kv, now).lookup('0000', '6.6.6.6'), { error: 'rate_limited' });
});

