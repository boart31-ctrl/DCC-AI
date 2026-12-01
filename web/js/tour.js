// GM desk tour (David 1 Dec): what the app can do and where it is, with a spotlight on each place.
// Starts by itself the first time a desk opens in this browser (switch off in Settings → Tour, or
// "Don't show again" in the tour). Covers: TV on + which address, every desk section, panic buttons,
// how to get back to the table after cleared cookies (the GM link), and where backups go.
import { ext, showView } from './gm.js';
import { h, toast, TABLE } from './client.js';

const $ = (s, r = document) => r.querySelector(s);
const AUTO = 'system.tour.auto'; // '0' = never start by itself
const SEEN = 'system.tour.seen'; // '1' = already started once in this browser
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const autoOn = () => get(AUTO) !== '0';

let view = null;
let idleDays = 90;
if (TABLE) fetch('/api/info', { cache: 'no-store' }).then((r) => r.json()).then((i) => { if (i.idleDays) idleDays = i.idleDays; }).catch(() => {});
let tour = null; // { i, el, card, target, raf }

const visible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
/** First visible element of the selectors (desk column on a computer, bottom bar / More on a phone). */
const pick = (...sels) => sels.map((s) => $(s)).find(visible) || null;
const nav = (v) => () => pick(`#gm-nav [data-view="${v}"]`, `#gm-bnav [data-view="${v}"]`, '#gm-bnav [data-view="more"]');

function gmLink() {
  const key = ext.credential?.key;
  if (!key || !TABLE) return '';
  return `${location.origin}${location.pathname}#k=${key}`;
}
function tvWhere() {
  const code = window.systemTvCode;
  const stage = view?.gm?.stageUrl || '';
  if (TABLE || /\/r\/[a-z0-9]{16}\/tv$/.test(stage)) return { url: `${location.host}/tv`, code };
  return { url: (stage || `${location.origin}/tv`).replace(/^https?:\/\//, ''), code: null };
}
function copy(text, what) {
  navigator.clipboard?.writeText(text).then(() => toast(`${what} copied.`), () => toast(text, { ms: 12000 }));
}
const p = (...c) => h('p', ...c);
const tip = (...c) => h('p.tour-tip', ...c);

const STEPS = [
  {
    title: 'Welcome to The System',
    body: () => [
      p('Three screens, one game night:'),
      h('ul.tour-list',
        h('li', h('b', 'TV'), ' — the show everybody watches: places, fights, boss intros, loot, the System talking.'),
        h('li', h('b', 'This desk'), ' — you run the evening from here. All sound plays from this computer.'),
        h('li', h('b', 'Phones'), ' — every player has their character sheet, rolls, loot and messages.')),
      tip('About 2 minutes. Close it any time; Settings → Tour starts it again.'),
    ],
  },
  {
    title: 'First: turn on the TV',
    target: () => pick('#tv-btn'),
    body: () => {
      const { url, code } = tvWhere();
      return [
        p('Switch the TV on and open its ', h('b', 'web browser'), ' (smart TV browser, Xbox / PlayStation browser, or a laptop plugged into the TV with HDMI).'),
        p('Go to ', h('code.tour-code', url), code ? [' and type the code ', h('code.tour-code', code)] : ' and pair it with the code it shows.'),
        p('The ', h('b', 'TV'), ' button up here shows the code and whether the TV is on air.'),
        tip('Plug this computer into your speakers or soundbar: music, sounds and the System\'s voice come from here.'),
      ];
    },
    action: { label: 'Pair the TV now', run: () => ext.openTv?.() },
  },
  {
    title: 'Party: players and their phones',
    view: 'party',
    target: nav('party'),
    body: () => [
      p('Add a crawler for every player. Each one gets a ', h('b', 'QR code'), ': the player scans it with the phone camera and lands on their own character sheet.'),
      p('They build the character on the phone, or you build it here. Ready adventures bring pre-made crawlers.'),
      tip('Players can add the page to the home screen; next time it opens their crawler straight away.'),
    ],
  },
  {
    title: 'Prep: the evening before it starts',
    view: 'prep',
    target: nav('prep'),
    body: () => [
      p('Ready adventures, scenes, encounters, checks, random tables and your notes.'),
      p(h('b', 'Play as director'), ' walks you through the evening page by page: the System reads the text, you click next.'),
    ],
  },
  {
    title: 'Show: what is on the TV now',
    view: 'show',
    target: nav('show'),
    body: () => [
      p('Explore pictures, fights and boss intros, chases, big rolls, System lines and the sound pads.'),
      p('Everything you run here appears on the TV and the phones at once.'),
    ],
  },
  {
    title: 'Library',
    view: 'library',
    target: nav('library'),
    body: () => [
      p('Monsters, bosses, NPCs, items, spells, sounds and maps. Make your own or import a content pack.'),
      tip('Press / anywhere on the desk to search it.'),
    ],
  },
  {
    title: 'Rewards and messages',
    view: 'rewards',
    target: nav('rewards'),
    body: () => [
      p(h('b', 'Rewards'), ': loot boxes and achievements (🏆 or the H key works from anywhere).'),
      p(h('b', 'Messages'), ': write to one player in private or to the whole group; it lands on their phones.'),
    ],
  },
  {
    title: 'Dice log and the panic buttons',
    target: () => pick('#hold', '#stop'),
    body: () => [
      p(h('b', 'Dice log'), ' lists every roll of the session.'),
      p(h('b', 'Stop'), ' (Esc) silences everything that plays. ', h('b', 'Hold'), ' freezes the TV on a stand-by card when you need a break or a player\'s phone rings.'),
    ],
  },
  {
    title: 'Save your GM link',
    view: 'settings',
    body: () => {
      const link = gmLink();
      if (!link) {
        return [
          p('This desk logs in with your GM key or the GM link from the host. Keep it in a password manager.'),
          p('New browser or cleared cookies: open the same link again and you are back.'),
        ];
      }
      const mail = `mailto:?subject=${encodeURIComponent('My GM link · The System')}&body=${encodeURIComponent(`Open my table:\n${link}\n\nKeep this private: anyone with the link can run the table.`)}`;
      return [
        p('No account and no password: ', h('b', 'this link is the only key to your table.')),
        h('div.tour-link', h('code', link)),
        h('div.row-start',
          h('button.btn.btn-primary.btn-sm', { type: 'button', onclick: () => copy(link, 'GM link') }, 'Copy GM link'),
          h('a.btn.btn-sm', { href: mail }, 'Email it to me')),
        p('Cleared cookies, a new browser or another computer: ', h('b', 'open this link'), ' and you are back at your table. Without it the table cannot be opened again.'),
        tip('Keep it private: anyone with the link can run your table.'),
      ];
    },
  },
  {
    title: 'Back up your campaign',
    view: 'settings',
    target: () => pick('#campaigns'),
    body: () => [
      p(h('b', 'Choose a backup folder'), ' here and the whole campaign is saved into it every 10 minutes while the desk is open. Pick the Google Drive, OneDrive or Dropbox folder on this computer and the backup reaches the cloud by itself (Chrome or Edge).'),
      p('Any browser: ', h('b', 'Export campaign'), ' downloads a file. ', h('b', 'Restore from a file'), ' brings it back, even on a brand-new table.'),
      TABLE ? tip(`Tables nobody opens for ${idleDays} days are deleted. Your backup file stays yours.`) : null,
    ],
  },
  {
    title: 'That is the tour',
    body: () => [
      p('Start with a ready adventure on the Party tab, pair the TV, hand out the phones.'),
      p('Settings → ', h('b', 'Tour'), ' shows this again.'),
      h('label.chk.tour-auto', h('input', { type: 'checkbox', checked: autoOn(), onchange: (e) => { set(AUTO, e.target.checked ? '1' : '0'); syncSettings(); } }),
        h('span', 'Show the tour when a new desk opens in this browser')),
    ],
  },
];

/* ---------- drawing ---------- */

function place() {
  if (!tour) return;
  const { card, hole } = tour;
  const t = tour.target;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (!t || !visible(t)) {
    hole.classList.add('off');
    card.classList.add('center');
    card.style.left = card.style.top = '';
    return;
  }
  const r = t.getBoundingClientRect();
  const pad = 6;
  hole.classList.remove('off');
  Object.assign(hole.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
  card.classList.remove('center');
  const cw = card.offsetWidth;
  const ch = card.offsetHeight;
  const gap = 14;
  let left;
  let top;
  if (r.right + gap + cw < vw - 8) { left = r.right + gap; top = r.top; } // right of a nav column
  else if (r.bottom + gap + ch < vh - 8) { left = r.left; top = r.bottom + gap; } // below a top-bar button
  else if (r.top - gap - ch > 8) { left = r.left; top = r.top - gap - ch; } // above a bottom-bar button
  else { left = (vw - cw) / 2; top = (vh - ch) / 2; }
  card.style.left = `${Math.max(8, Math.min(left, vw - cw - 8))}px`;
  card.style.top = `${Math.max(8, Math.min(top, vh - ch - 8))}px`;
}

function draw() {
  const s = STEPS[tour.i];
  if (s.view) { try { showView(s.view); } catch {} }
  const n = STEPS.length;
  const last = tour.i === n - 1;
  tour.card.replaceChildren(
    h('header.tour-head', h('span.tour-n', `${tour.i + 1} / ${n}`), h('h2', s.title),
      h('button.icon-btn.tour-x', { type: 'button', 'aria-label': 'Close the tour', onclick: () => end() }, '✕')),
    h('div.tour-body', ...[].concat(s.body()).filter(Boolean)),
    h('footer.tour-foot',
      tour.i === 0 ? h('button.btn.btn-quiet.btn-sm', { type: 'button', onclick: () => { set(AUTO, '0'); syncSettings(); end(); } }, 'Don\'t show again')
        : h('button.btn.btn-sm', { type: 'button', onclick: () => go(-1) }, 'Back'),
      h('span.grow'),
      s.action ? h('button.btn.btn-sm', { type: 'button', onclick: () => s.action.run() }, s.action.label) : null,
      h('button.btn.btn-primary.btn-sm', { type: 'button', onclick: () => (last ? end() : go(1)) }, last ? 'Done' : 'Next')),
  );
  // after showView has laid the new view out
  requestAnimationFrame(() => {
    if (!tour) return;
    tour.target = s.target?.() || null;
    tour.target?.scrollIntoView?.({ block: 'nearest' });
    place();
    tour.card.querySelector('.tour-foot .btn-primary')?.focus();
  });
}

function go(d) {
  tour.i = Math.max(0, Math.min(STEPS.length - 1, tour.i + d));
  draw();
}

function onKey(e) {
  if (!tour) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(); }
  else if (e.key === 'ArrowRight' && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) { e.stopPropagation(); if (tour.i < STEPS.length - 1) go(1); }
  else if (e.key === 'ArrowLeft' && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) { e.stopPropagation(); go(-1); }
}

export function startTour(at = 0) {
  if (tour) end();
  set(SEEN, '1');
  const hole = h('div.tour-hole', { 'aria-hidden': 'true' });
  const card = h('section.tour-card', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Tour of the desk' });
  const el = h('div.tour', { onclick: (e) => { if (e.target === el) e.stopPropagation(); } }, hole, card);
  document.body.append(el);
  tour = { i: at, el, card, hole, target: null };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', place);
  document.addEventListener('scroll', place, true);
  draw();
}

function end() {
  if (!tour) return;
  tour.el.remove();
  tour = null;
  window.removeEventListener('keydown', onKey, true);
  window.removeEventListener('resize', place);
  document.removeEventListener('scroll', place, true);
}

/* ---------- Settings → Tour ---------- */

function syncSettings() {
  const box = $('#tour-auto');
  if (box) box.checked = autoOn();
}
$('#tour-start')?.addEventListener('click', () => startTour());
$('#tour-head')?.addEventListener('click', () => startTour());
$('#tour-auto')?.addEventListener('change', (e) => set(AUTO, e.target.checked ? '1' : '0'));
syncSettings();

ext.startTour = startTour;
let started = false;
ext.afterRender.push((v) => {
  view = v;
  if (tour) { tour.target = STEPS[tour.i].target?.() || null; place(); }
  if (started || !v?.gm || !autoOn() || get(SEEN) === '1') return;
  started = true;
  // Let the desk settle (gate gone, first view drawn); never on top of another open dialog.
  setTimeout(() => {
    if ($('#gate') && !$('#gate').hidden) { started = false; return; }
    if (document.querySelector('dialog[open]')) { started = false; return; }
    startTour();
  }, 1500);
});
