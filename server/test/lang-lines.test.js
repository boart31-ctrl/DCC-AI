// Czech System lines and audience chat (27 Nov): `cs` on a quip / chat line, picked when the TV is in Czech.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeChatLines, createChat } from '../chat.js';
import { lineForLang, looksCzech, fallbackPack } from '../pack-core.js';
import { voiceLines } from '../tts.js';

test('lineForLang: Czech TV speaks the cs line and asks for a Czech voice; English TV keeps the original', () => {
  const pack = { quipsById: new Map([['q1', { id: 'q1', text: 'A one. Ouch.', cs: 'Jednička. Au.' }]]) };
  assert.deepEqual(lineForLang(pack, { quipId: 'q1', text: 'A one. Ouch.' }, 'cs'), { text: 'Jednička. Au.', lang: 'cs-CZ', swapped: true });
  assert.deepEqual(lineForLang(pack, { quipId: 'q1', text: 'A one. Ouch.' }, 'en'), { text: 'A one. Ouch.', lang: null, swapped: false });
  assert.equal(lineForLang(pack, { quipId: null, text: 'Ořízková mluví pomalu.' }, 'en').lang, 'cs-CZ', 'Czech director text gets a Czech voice even on an English TV');
  assert.equal(looksCzech('Hello'), false);
});

test('chat: cs lines when the TV is in Czech, placeholders filled in both', () => {
  const lines = normalizeChatLines([{ user: 'fan_1', text: 'GO {player}', cs: 'JEĎ {player}', tags: ['idle'] }]);
  assert.equal(lines[0].cs, 'JEĎ {player}');
  const chat = createChat({ lines, rng: () => 0.1, recent: 0 });
  const state = (lang) => ({ session: { tvLang: lang }, scene: { kind: 'lobby', data: {} }, players: [{ id: 'p', name: 'Hana' }] });
  assert.equal(chat.pick('idle', state('cs')).text, 'JEĎ Hana');
  assert.equal(chat.pick('idle', state('en')).text, 'GO Hana');
});

test('voice plan: with the TV in Czech the Czech quip is pre-rendered, recorded or not', () => {
  const pack = { ...fallbackPack(), quips: [{ id: 'q1', category: 'nat1', text: 'A one.', cs: 'Jednička.', audio: '/pack/audio/q1.mp3', audioByVoice: {} }] };
  assert.deepEqual(voiceLines(pack, { session: { tvLang: 'cs' } }).filter((l) => l.kind === 'quip').map((l) => l.text), ['Jednička.']);
  assert.deepEqual(voiceLines(pack, { session: { tvLang: 'en' } }).filter((l) => l.kind === 'quip').map((l) => l.text), []);
});

test('Czech recordings (3 Dec): audioCs plays on a Czech TV, never the English file; tags never shown', async () => {
  const { normalizePack, recordedAudio, voiceReviewLines } = await import('../pack-core.js');
  const { pack } = normalizePack({
    pack: { id: 'p', name: 'P', version: '1' },
    quips: [
      { id: 'q1', category: 'nat1', text: 'A one.', cs: '[sad] Jednička.', audio: 'q1.mp3', audioCs: 'cs/q1.mp3' },
      { id: 'rat_intro', category: 'monster_intro', text: 'A rat. Big one.', cs: 'Krysa. Velká.' },
    ],
  });
  const q1 = pack.quipsById.get('q1');
  assert.equal(q1.cs, 'Jednička.');
  assert.equal(recordedAudio(pack, { quipId: 'q1', text: 'A one.' }, null, 'cs'), '/pack/audio/cs/q1.mp3');
  assert.equal(recordedAudio(pack, { quipId: 'q1', text: 'A one.' }, null), '/pack/audio/q1.mp3');
  // a monster intro spoken by text finds its Czech version, and has no Czech recording yet → TTS
  assert.deepEqual(lineForLang(pack, { text: 'A rat. Big one.' }, 'cs'), { text: 'Krysa. Velká.', lang: 'cs-CZ', swapped: true });
  assert.equal(recordedAudio(pack, { text: 'A rat. Big one.' }, null, 'cs'), null);
  const rows = voiceReviewLines(pack);
  assert.deepEqual(rows.find((r) => r.id === 'q1'), { id: 'q1', category: 'nat1', text: 'A one.', cs: 'Jednička.', audio: '/pack/audio/q1.mp3', audioCs: '/pack/audio/cs/q1.mp3' });
  // pre-render with a Czech TV skips the recorded Czech quip, renders the unrecorded Czech intro
  const plan = voiceLines(pack, { session: { tvLang: 'cs' } });
  assert.ok(!plan.some((l) => l.text === 'Jednička.'));
});

test('a line written in Czech only plays its Czech take on any TV', async () => {
  const { normalizePack, recordedAudio } = await import('../pack-core.js');
  const { pack } = normalizePack({ pack: { id: 'p', name: 'P', version: '1' }, quips: [{ id: 'f1', category: 'npc_intro', text: 'Jmenuju se Selina.', cs: 'Jmenuju se Selina.', audioCs: 'cs/f1.mp3' }] });
  assert.equal(recordedAudio(pack, { text: 'Jmenuju se Selina.' }, null), '/pack/audio/cs/f1.mp3');
});
