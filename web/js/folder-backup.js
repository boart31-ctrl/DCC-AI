// GM desk: automatic backups into a folder the GM picks (File System Access API, Chrome/Edge on a computer).
// The folder can be the Google Drive / OneDrive / Dropbox folder of that computer, so backups reach the cloud
// without any login to us or to Google. Writes the campaign export (/api/export?kind=campaign) every 10 minutes
// while the desk is open, and on "Save now". Keeps the newest 20 files of this table; older ones are removed.
import { ext } from './gm.js';
import { TABLE } from './client.js';
import { gmLink, linkFileHtml, linkFileName } from './gm-link.js';

const $ = (s) => document.querySelector(s);
const room = TABLE || 'main';
const HANDLE = `backupDir.${room}`;
const PREFIX = `system-${room.slice(0, 6)}-`;
const EVERY_MS = 10 * 60_000;
const KEEP = 20;
const supported = typeof window.showDirectoryPicker === 'function';

// --- tiny IndexedDB key/value (directory handles cannot go into localStorage) ---
const idb = () => new Promise((resolve, reject) => {
  const r = indexedDB.open('the-system', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
async function kv(mode, fn) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', mode);
    const req = fn(tx.objectStore('kv'));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
  });
}
const getHandle = () => kv('readonly', (s) => s.get(HANDLE)).catch(() => null);
const setHandle = (h) => kv('readwrite', (s) => (h ? s.put(h, HANDLE) : s.delete(HANDLE)));

let dir = null;
let timer = null;
let last = 0;

function show() {
  const on = !!dir;
  $('#bk-folder-pick').textContent = on ? 'Change folder' : 'Choose a folder';
  $('#bk-folder-now').hidden = !on;
  $('#bk-folder-stop').hidden = !on;
}
const status = (t) => { $('#bk-folder-status').textContent = t; };

async function writeNow() {
  if (!dir) return;
  const key = ext.credential?.key;
  const res = await fetch('/api/export?kind=campaign', { headers: key ? { 'X-GM-Key': key } : {}, cache: 'no-store' });
  if (!res.ok) throw new Error(`export failed (${res.status})`);
  const body = await res.text();
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const file = await dir.getFileHandle(`${PREFIX}${stamp}.json`, { create: true });
  const w = await file.createWritable();
  await w.write(body);
  await w.close();
  last = Date.now();
  // public table: the way back in lives next to the backups (cleared cookies = the desk forgets the table)
  const link = gmLink();
  if (link) {
    const lf = await (await dir.getFileHandle(linkFileName(), { create: true })).createWritable();
    await lf.write(linkFileHtml(link));
    await lf.close();
  }
  // keep the newest KEEP files of this table
  const mine = [];
  for await (const [name, h] of dir.entries()) if (h.kind === 'file' && name.startsWith(PREFIX) && name.endsWith('.json')) mine.push(name);
  mine.sort().reverse();
  for (const old of mine.slice(KEEP)) await dir.removeEntry(old).catch(() => {});
  status(`Saved ${new Date(last).toLocaleTimeString()} into "${dir.name}" (${Math.round(body.length / 1024)} KB). Next in 10 minutes.`);
}

async function safeWrite() {
  try {
    await writeNow();
  } catch (e) {
    status(`Could not save into the folder: ${e.message}. Press Resume auto-save or choose the folder again.`);
    if (e.name === 'NotAllowedError') { stop(false); $('#bk-folder-resume').hidden = false; }
  }
}

function startTimer() {
  clearInterval(timer);
  timer = setInterval(safeWrite, EVERY_MS);
}

function stop(forget = true) {
  clearInterval(timer);
  timer = null;
  if (forget) { dir = null; setHandle(null).catch(() => {}); status('Auto-save is off.'); }
  show();
}

async function use(handle, { writeFirst = true } = {}) {
  dir = handle;
  $('#bk-folder-resume').hidden = true;
  show();
  startTimer();
  if (writeFirst) await safeWrite();
  else status(`Auto-saving into "${dir.name}" every 10 minutes.`);
}

if (!supported) {
  $('#bk-folder-pick').disabled = true;
  $('#bk-folder-desc').textContent += ' This browser cannot write into folders: use Export campaign and keep the file in your cloud folder.';
} else {
  $('#bk-folder-pick').addEventListener('click', async () => {
    try {
      const h = await window.showDirectoryPicker({ id: 'system-backups', mode: 'readwrite' });
      await setHandle(h);
      await use(h);
    } catch (e) {
      if (e.name !== 'AbortError') status(`Folder not set: ${e.message}`);
    }
  });
  $('#bk-folder-now').addEventListener('click', safeWrite);
  $('#bk-folder-stop').addEventListener('click', () => stop(true));
  $('#bk-folder-resume').addEventListener('click', async () => {
    const h = await getHandle();
    if (!h) return;
    if ((await h.requestPermission({ mode: 'readwrite' })) === 'granted') await use(h);
  });
  // A folder chosen earlier: auto-save resumes if the browser still allows it, else one click asks again.
  getHandle().then(async (h) => {
    if (!h) return;
    const perm = await h.queryPermission({ mode: 'readwrite' }).catch(() => 'denied');
    if (perm === 'granted') await use(h, { writeFirst: false });
    else { dir = null; $('#bk-folder-resume').hidden = false; status(`Auto-save into "${h.name}" is paused until you allow it again.`); }
  }).catch(() => {});
  window.addEventListener('pagehide', () => { if (dir && Date.now() - last > 60_000) safeWrite(); });
}
show();
