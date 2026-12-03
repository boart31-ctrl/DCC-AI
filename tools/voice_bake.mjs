#!/usr/bin/env node
// Renders a recording wave with ElevenLabs (e.g. a clone of the GM's own voice) and hands the files to
// tools/voice_ingest.py (single-file mode: trim, levelling, mp3, wiring into quips.json, WAVES.csv status).
//
//   ELEVENLABS_API_KEY=… ELEVENLABS_VOICE_ID=… node tools/voice_bake.mjs --pack packs/dcc --voice voice --wave V05
//       [--only id,id] [--force] [--dry-run] [--model eleven_v4] [--lang en|cs]
//
// --wave ALL = every wave. --lang cs renders the Czech text of each line (rows without Czech text are skipped)
// into <pack>/audio/cs/ and tracks it in WAVES.csv status_cs; English and Czech never overwrite each other.
// Tagged Czech scripts: voice/tts.cs.json.
// Every line is rendered with eleven_v4 (performs [tags]) unless --model / ELEVENLABS_MODEL_ID says otherwise.
// Lines already recorded (status set and file present) are skipped unless --force (or listed in --only).
// --dry-run prints the lines and the character count (what it will cost) and calls nothing.
// Voice settings: ELEVENLABS_STABILITY / _SIMILARITY / _STYLE (0..1) optional.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createElevenLabs, DEFAULT_MODEL } from '../server/tts.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
    return acc;
  }, []),
);
const die = (m) => { console.error(`error: ${m}`); process.exit(2); };
if (!args.pack || !args.voice || !args.wave) die('usage: --pack <dir> --voice <dir> --wave V05 [--only a,b] [--force] [--dry-run]');

function readCsv(file) {
  const text = fs.readFileSync(file, 'utf8');
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

const csvFile = path.join(args.voice, 'WAVES.csv');
if (!fs.existsSync(csvFile)) die(`${csvFile} missing: run voice_ingest.py plan first`);
const lang = args.lang === 'cs' ? 'cs' : 'en';
if (args.lang && args.lang !== true && !['en', 'cs'].includes(args.lang)) die('--lang is en or cs');
// waves.json may limit a wave to some languages ("langs": ["cs"]): the other language never renders it
const spec = fs.existsSync(path.join(args.voice, 'waves.json')) ? JSON.parse(fs.readFileSync(path.join(args.voice, 'waves.json'), 'utf8')) : {};
// --wave takes one wave, a comma list (V02,V05) or a batch name from waves.json "batches" ({ "CZ1": ["V01", ...] })
const all = String(args.wave).toUpperCase() === 'ALL';
// a line written in Czech only is never rendered by the English bake (its Czech take covers it)
const czechText = (t) => /[ěščřžůňťďíýĚŠČŘŽŮŇŤĎÍÝ]/.test(t);
const langsOf = Object.fromEntries((spec.waves || []).filter((w) => Array.isArray(w.langs)).map((w) => [w.wave.toUpperCase(), w.langs]));
const batches = Object.fromEntries(Object.entries(spec.batches || {}).map(([k, v]) => [k.toUpperCase(), v.map((w) => String(w).toUpperCase())]));
// forgiving names: "cz01" = CZ1, "v2" = V02, with "only" filled in the wave does not matter at all
const fix = (t) => { const m = /^([A-Z]+)0*(\d+)$/.exec(t); if (!m) return t; const b = `${m[1]}${Number(m[2])}`; return batches[b] ? b : m[1] === 'V' ? `V${String(Number(m[2])).padStart(2, '0')}` : t; };
const tokens = String(args.wave).toUpperCase().split(/[\s,]+/).filter(Boolean).map(fix);
const wanted = new Set(tokens.flatMap((t) => batches[t] ?? [t]));
const onlyIds = typeof args.only === 'string' && args.only.trim() ? new Set(args.only.split(/[\s,]+/).filter(Boolean)) : null;
const rows = readCsv(csvFile).filter((r) => (all || (onlyIds ? onlyIds.has(r.id) : wanted.has(r.wave.toUpperCase()))) && (lang === 'en' ? !czechText(r.text) : r.cs)
  && (!langsOf[r.wave.toUpperCase()] || langsOf[r.wave.toUpperCase()].includes(lang)));
if (!rows.length && !all && (spec.waves || []).some((w) => wanted.has(w.wave.toUpperCase()) && Array.isArray(w.langs) && !w.langs.includes(lang))) {
  console.log(`${args.wave}: not recorded in ${lang} (waves.json langs), nothing to do`);
  process.exit(0);
}
if (!rows.length) die(all ? 'no lines (Czech: no line has Czech text yet)' : `wave ${args.wave} not in WAVES.csv (or no Czech text in it)`);
const only = typeof args.only === 'string' ? args.only.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean) : null;
if (only) { const known = new Set(rows.map((r) => r.id)); const miss = only.filter((i) => !known.has(i)); if (miss.length) console.warn(`warn: not found${lang === 'cs' ? ' (or no Czech text)' : ''}: ${miss.join(', ')}`); }
const audioDir = path.join(args.pack, 'audio', lang === 'cs' ? 'cs' : '');
const statusOf = (r) => (lang === 'cs' ? r.status_cs : r.status) || '';
const todo = rows.filter((r) => {
  if (only) return only.includes(r.id);
  const done = statusOf(r) && !statusOf(r).startsWith('ZMĚNA') && fs.existsSync(path.join(audioDir, `${r.id}.mp3`));
  return args.force || !done;
});
// Tagged scripts for Eleven v3 (voice/tts.json: { id: "[excited] Twenty! ..." }; Czech: tts.cs.json) are spoken
// instead of the plain text.
const ttsFile = path.join(args.voice, lang === 'cs' ? 'tts.cs.json' : 'tts.json');
const tagged = fs.existsSync(ttsFile) ? JSON.parse(fs.readFileSync(ttsFile, 'utf8')) : {};
for (const r of todo) r.say = tagged[r.id] || (lang === 'cs' ? r.cs : r.text);
// Same text under several ids (a werewolf's three forms) is rendered once: the engine finds it by text.
const key = (t) => String(t || '').replace(/\[[^\]\n]{1,40}\]\s*/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const doneText = new Set(rows.filter((r) => !todo.includes(r)).map((r) => key(lang === 'cs' ? r.cs : r.text)));
for (let i = todo.length - 1; i >= 0; i--) {
  const k = key(lang === 'cs' ? todo[i].cs : todo[i].text);
  if (!only && (doneText.has(k) || todo.findIndex((r) => key(lang === 'cs' ? r.cs : r.text) === k) < i)) todo.splice(i, 1);
}
// Eleven v3 performs [tags]; older models read them out loud, so any tagged line (tts.json or the Czech text itself) → v3
const anyTagged = todo.some((r) => tagged[r.id] || /\[[^\]\n]{1,40}\]/.test(r.say));
const chars = todo.reduce((n, r) => n + r.say.length, 0);
console.log(`${args.wave} ${lang.toUpperCase()}: ${todo.length}/${rows.length} lines to render, ${chars} characters`);
for (const r of todo) console.log(`  ${r.order.padStart(3)}  ${r.id.padEnd(28)} ${r.say.slice(0, 70)}`);
if (args['dry-run'] || !todo.length) process.exit(0);

const apiKey = process.env.ELEVENLABS_API_KEY;
const voiceId = process.env.ELEVENLABS_VOICE_ID;
if (!apiKey || !voiceId) die('set ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID');
const num = (v, d) => (v === undefined || v === '' ? d : Math.min(1, Math.max(0, Number(v))));
const voiceSettings = {
  stability: num(process.env.ELEVENLABS_STABILITY, 0.5),
  similarity_boost: num(process.env.ELEVENLABS_SIMILARITY, 0.8),
  style: num(process.env.ELEVENLABS_STYLE, 0.35),
  use_speaker_boost: true,
};
const el = createElevenLabs({ apiKey, timeoutMs: 60_000 });
const modelId = typeof args.model === 'string' ? args.model : process.env.ELEVENLABS_MODEL_ID || DEFAULT_MODEL; // eleven_v4 for everything, tags or not
if (anyTagged && !/v[34]/.test(modelId)) console.warn(`warn: tagged lines but model ${modelId} reads tags out loud (ELEVENLABS_MODEL_ID / --model)`);
console.log(`model ${modelId}`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-bake-'));
const files = [];
for (const r of todo) {
  for (let attempt = 1; ; attempt++) {
    try {
      const bytes = await el.tts({ voiceId, modelId, text: r.say, voiceSettings, format: 'mp3_44100_128' });
      const f = path.join(tmp, `${r.id}.mp3`);
      fs.writeFileSync(f, bytes);
      files.push(f);
      console.log(`  ok ${r.id}`);
      break;
    } catch (e) {
      if (e.code === 'busy' && attempt < 4) { await new Promise((ok) => setTimeout(ok, 3000 * attempt)); continue; }
      console.error(`  FAILED ${r.id}: ${e.message}`);
      if (e.code === 'quota' || e.code === 'bad_key') { if (files.length) break; process.exit(1); }
      break;
    }
  }
}
if (!files.length) die('nothing rendered');
const res = spawnSync('python3', [path.join(HERE, 'voice_ingest.py'), 'ingest', ...files, '--pack', args.pack, '--voice', args.voice, '--who', 'klon', '--lang', lang], { stdio: 'inherit' });
process.exit(res.status ?? 1);
