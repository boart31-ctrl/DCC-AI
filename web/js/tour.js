// GM desk tour (David 1 Dec): what the app can do and where it is, with a spotlight on each place.
// Starts by itself the first time a desk opens in this browser (switch off in Settings → Tour, or
// "Don't show again" in the tour). Covers: TV on + which address, every desk section, panic buttons and
// backups. After it (or instead of it, when the tour is off) a separate warning on public tables: cleared
// cookies = this browser forgets the table; the GM link is the only way back (David 2 Dec).
import { ext, showView } from './gm.js';
import { h, toast, TABLE } from './client.js';
import { runTour, runNotice, reaimTour, tourOpen, pick } from './spotlight.js';
import { gmLink, saveLinkFile } from './gm-link.js';

const $ = (s, r = document) => r.querySelector(s);
const AUTO = 'system.tour.auto'; // '0' = never start by itself
const SEEN = 'system.tour.seen'; // '1' = already started once in this browser
const WARNED = 'system.tour.warned.'; // + table key hash: the cookie warning was confirmed for this table
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const autoOn = () => get(AUTO) !== '0';

let view = null;
let idleDays = 90;
if (TABLE) fetch('/api/info', { cache: 'no-store' }).then((r) => r.json()).then((i) => { if (i.idleDays) idleDays = i.idleDays; }).catch(() => {});

const nav = (v) => () => pick(`#gm-nav [data-view="${v}"]`, `#gm-bnav [data-view="${v}"]`, '#gm-bnav [data-view="more"]');
const show = (v) => () => { try { showView(v); } catch {} };

function tvWhere() {
  const code = window.systemTvCode;
  const stage = view?.gm?.stageUrl || '';
  if (TABLE || /\/r\/[a-z0-9]{16}\/tv$/.test(stage)) return { url: `${location.host}/pair`, code };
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
    before: show('party'),
    target: nav('party'),
    body: () => [
      p('Add a crawler for every player. Each one gets a ', h('b', 'QR code'), ': the player scans it with the phone camera and lands on their own character sheet.'),
      p('They build the character on the phone, or you build it here. Ready adventures bring pre-made crawlers.'),
      tip('Players can add the page to the home screen; next time it opens their crawler straight away.'),
    ],
  },
  {
    title: 'Prep: the evening before it starts',
    before: show('prep'),
    target: nav('prep'),
    body: () => [
      p('Ready adventures, scenes, encounters, checks, random tables and your notes.'),
      p(h('b', 'Play as director'), ' walks you through the evening page by page: the System reads the text, you click next.'),
    ],
  },
  {
    title: 'Show: what is on the TV now',
    before: show('show'),
    target: nav('show'),
    body: () => [
      p('Explore pictures, fights and boss intros, chases, big rolls, System lines and the sound pads.'),
      p('Everything you run here appears on the TV and the phones at once.'),
    ],
  },
  {
    title: 'Library',
    before: show('library'),
    target: nav('library'),
    body: () => [
      p('Monsters, bosses, NPCs, items, spells, sounds and maps. Make your own or import a content pack.'),
      tip('Press / anywhere on the desk to search it.'),
    ],
  },
  {
    title: 'Rewards and messages',
    before: show('rewards'),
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
    title: 'Back up your campaign',
    before: show('settings'),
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

/* ---------- the cookie warning (public tables) ---------- */

const keyTag = () => { const k = ext.credential?.key || ''; let x = 0; for (const c of k) x = (x * 31 + c.charCodeAt(0)) >>> 0; return x.toString(36); };
const warned = () => get(WARNED + keyTag()) === '1';

export function showKeyWarning() {
  const link = gmLink();
  if (!link) return false;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  runNotice({
    label: 'Save your GM link',
    title: 'Clear cookies and this table is gone',
    doneLabel: 'I saved my link',
    onDone: () => set(WARNED + keyTag(), '1'), // ✕ / Esc: asked again next time
    body: () => [
      p('There is no account. This browser remembers your table, and the only other way back in is ', h('b', 'this link'), ':'),
      h('div.tour-link', h('code', link)),
      h('div.row-start',
        h('button.btn.btn-primary.btn-sm', { type: 'button', onclick: () => copy(link, 'GM link') }, 'Copy GM link'),
        h('button.btn.btn-sm', { type: 'button', onclick: () => saveLinkFile(link) }, 'Save as a file')),
      h('p.tour-tip', 'Bookmark: drag ', h('a.tour-bm', { href: link, draggable: 'true', title: 'Drag me to your bookmarks bar', onclick: (e) => e.preventDefault() }, '★ My table · The System'),
        ` to your bookmarks bar, or paste the link into a new tab and press ${mac ? '⌘D' : 'Ctrl+D'}. The file opens the table with a double-click; keep it in your backup folder (Google Drive, OneDrive, Dropbox).`),
      h('ul.tour-list.tour-warn',
        h('li', 'Clearing cookies or site data, a private window, another browser or another computer: this desk forgets the table.'),
        h('li', 'With the link you are back in one click. Without the link and without a backup file the campaign cannot be opened again. Nobody can recover it, not even us.')),
      p('Second safety net: ', h('b', 'Settings → Campaign & backup'), '. Pick a backup folder (Google Drive, OneDrive, Dropbox): every 10 minutes the campaign and this link file are saved into it.'),
      h('div.row-start', h('button.btn.btn-sm', { type: 'button', onclick: () => { show('settings')(); requestAnimationFrame(() => $('#campaigns')?.scrollIntoView({ block: 'start' })); } }, 'Open backups')),
    ],
  });
  return true;
}

export function startTour(at = 0) {
  set(SEEN, '1');
  runTour(STEPS, {
    label: 'Tour of the desk',
    onNever: () => { set(AUTO, '0'); syncSettings(); },
    onEnd: () => { if (!warned()) setTimeout(showKeyWarning, 250); },
  }, at);
}

/* ---------- Settings → Tour ---------- */

function syncSettings() {
  const box = $('#tour-auto');
  if (box) box.checked = autoOn();
}
$('#tour-start')?.addEventListener('click', () => startTour());
$('#tour-link')?.addEventListener('click', () => showKeyWarning());
$('#tour-head')?.addEventListener('click', () => startTour());
$('#tour-auto')?.addEventListener('change', (e) => set(AUTO, e.target.checked ? '1' : '0'));
syncSettings();

ext.startTour = startTour;
// onboard.js waits with its TV nudge until the tour and the cookie warning are out of the way.
ext.tourPending = () => tourOpen() || (autoOn() && get(SEEN) !== '1') || (!!gmLink() && !warned());
ext.showKeyWarning = showKeyWarning;
let started = false;
ext.afterRender.push((v) => {
  view = v;
  reaimTour();
  const linkBtn = $('#tour-link');
  if (linkBtn) linkBtn.hidden = !gmLink();
  if (started || !v?.gm) return;
  const wantTour = autoOn() && get(SEEN) !== '1';
  const wantWarn = !!gmLink() && !warned();
  if (!wantTour && !wantWarn) return;
  started = true;
  // Let the desk settle (gate gone, first view drawn); never on top of another open dialog: wait it out.
  let tries = 0;
  const attempt = () => {
    const blocked = ($('#gate') && !$('#gate').hidden) || document.querySelector('dialog[open]') || tourOpen();
    if (blocked) { if (++tries < 150) setTimeout(attempt, 2000); return; }
    if (wantTour && get(SEEN) !== '1') startTour(); else if (gmLink() && !warned()) showKeyWarning();
  };
  setTimeout(attempt, 1500);
});
