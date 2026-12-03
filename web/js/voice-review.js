// GM desk → Sound → "Review recordings": every pack line with its English and Czech recording. Play them,
// tick the bad ones, copy their ids into the recording job (voice bake, field "only") and they are recorded again.
// Ticks are kept in this browser (localStorage) until you clear them.
import { ext } from './gm.js';
import { h, toast } from './client.js';
import { icon, openDrawer } from './ui.js';

const MARKS = 'system.voice.redo';
const loadMarks = () => {
  try { const m = JSON.parse(localStorage.getItem(MARKS) || '{}'); return { en: new Set(m.en || []), cs: new Set(m.cs || []) }; } catch { return { en: new Set(), cs: new Set() }; }
};
const saveMarks = (m) => { try { localStorage.setItem(MARKS, JSON.stringify({ en: [...m.en], cs: [...m.cs] })); } catch { /* private mode */ } };

function headers() {
  const c = ext.credential || {};
  return c.key ? { 'X-GM-Key': c.key } : c.token ? { 'X-GM-Token': c.token } : {};
}

let player = null;
function play(url, btn) {
  if (player) { player.pause(); player.btn?.classList.remove('on'); }
  if (player?.src.endsWith(url) && player.btn === btn) { player = null; return; }
  player = new Audio(url);
  player.btn = btn;
  btn.classList.add('on');
  player.addEventListener('ended', () => btn.classList.remove('on'));
  player.play().catch(() => btn.classList.remove('on'));
}

export async function openVoiceReview() {
  let lines;
  try {
    const res = await fetch('/api/voice', { headers: headers(), cache: 'no-store' });
    if (!res.ok) throw new Error(res.status === 401 ? 'Not allowed (GM key?)' : `Failed (${res.status})`);
    lines = (await res.json()).lines || [];
  } catch (e) { toast(`Voice lines: ${e.message}`, 'error'); return; }

  const marks = loadMarks();
  let filter = 'all';
  const search = h('input.inp', { type: 'search', placeholder: 'Search text or id', 'aria-label': 'Search lines' });
  const list = h('div.vr-list');
  const counts = h('p.hint');
  const enDone = lines.filter((l) => l.audio).length;
  const cs = lines.filter((l) => l.cs);
  const csDone = cs.filter((l) => l.audioCs).length;

  const FILTERS = [['all', 'All'], ['marked', 'Marked'], ['noen', 'No English'], ['nocs', 'No Czech'], ['notext', 'No Czech text']];
  const seg = h('div.seg', { role: 'radiogroup', 'aria-label': 'Show' }, ...FILTERS.map(([v, l]) => h('button', {
    type: 'button', role: 'radio', 'data-v': v, 'aria-checked': String(v === filter),
    onclick: () => { filter = v; seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === v))); render(); },
  }, l)));

  const playBtn = (url, label) => (url
    ? h('button.icon-btn.vr-play', { type: 'button', 'aria-label': `Play ${label}`, onclick: (e) => play(url, e.currentTarget) }, icon('play', { size: 16 }))
    : h('span.vr-none', { title: 'Not recorded yet' }, '—'));
  const markBox = (lang, id) => h('label.vr-mark', { title: 'Record this again' },
    h('input', { type: 'checkbox', checked: marks[lang].has(id), onchange: (e) => { marks[lang][e.target.checked ? 'add' : 'delete'](id); saveMarks(marks); summary(); } }),
    'redo');

  function shown() {
    const q = search.value.trim().toLowerCase();
    return lines.filter((l) => {
      if (filter === 'marked' && !marks.en.has(l.id) && !marks.cs.has(l.id)) return false;
      if (filter === 'noen' && l.audio) return false;
      if (filter === 'nocs' && (!l.cs || l.audioCs)) return false;
      if (filter === 'notext' && l.cs) return false;
      return !q || l.id.includes(q) || l.text.toLowerCase().includes(q) || (l.cs || '').toLowerCase().includes(q);
    });
  }
  function render() {
    const rows = shown();
    list.replaceChildren(...rows.slice(0, 300).map((l) => h('div.vr-row',
      h('div.vr-id', h('code', l.id), h('span.dim', l.category)),
      h('div.vr-line', h('span.vr-lang', 'EN'), playBtn(l.audio, 'English'), h('span.vr-text', l.text), markBox('en', l.id)),
      l.cs ? h('div.vr-line', h('span.vr-lang', 'CZ'), playBtn(l.audioCs, 'Czech'), h('span.vr-text', l.cs), markBox('cs', l.id)) : null,
    )), ...(rows.length > 300 ? [h('p.hint', `${rows.length - 300} more: narrow the search.`)] : []), ...(rows.length ? [] : [h('p.empty', 'Nothing here.')]));
  }
  const copyBtn = (lang, label) => h('button.btn.btn-sm', { type: 'button', onclick: async () => {
    const ids = [...marks[lang]].join(',');
    if (!ids) { toast(`No ${label} line is marked.`); return; }
    try { await navigator.clipboard.writeText(ids); toast(`${marks[lang].size} ${label} ids copied. Paste them into "only" of the recording job, language ${lang}.`); } catch { toast(ids); }
  } }, icon('copy', { size: 14 }), `Copy ${label} ids`);
  const clearBtn = h('button.btn.btn-sm.btn-quiet', { type: 'button', onclick: () => { marks.en.clear(); marks.cs.clear(); saveMarks(marks); render(); summary(); } }, 'Clear marks');
  function summary() {
    counts.textContent = `English recorded ${enDone}/${lines.length} · Czech recorded ${csDone}/${cs.length} (${lines.length - cs.length} lines have no Czech text) · marked: ${marks.en.size} EN, ${marks.cs.size} CZ`;
  }
  search.addEventListener('input', render);
  summary();
  render();
  openDrawer({
    title: 'Review recordings', wide: true,
    sub: 'Play a line, tick "redo" on the bad ones, copy the ids and paste them into the recording job (GitHub → Actions → Voice bake → only, with the language). Everything else stays as it is.',
    body: h('div.vr', counts, h('div.vr-tools', search, seg), list),
    actions: [clearBtn, h('span.grow'), copyBtn('en', 'English'), copyBtn('cs', 'Czech')],
  });
}
