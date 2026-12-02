// The GM link of a public table (/r/<table>/gm#k=<key>): the only way back in after cleared cookies.
// Shared by the cookie warning (tour.js) and the backup folder (folder-backup.js, which also drops the link
// file next to the backups).
import { ext } from './gm.js';
import { TABLE, esc, toast } from './client.js';

export function gmLink() {
  const key = ext.credential?.key;
  if (!key || !TABLE) return '';
  // /r/<table>/gm sets the table cookie and opens the desk; plain /gm would open whatever table the cookie says.
  return `${location.origin}/r/${TABLE}/gm#k=${key}`;
}

export const linkFileName = () => `Open my table (${TABLE.slice(0, 6)}) - The System.html`;

/** A tiny page that opens the table: double-click it in any folder. */
export function linkFileHtml(link, title = 'My table · The System') {
  return `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title>
<meta http-equiv="refresh" content="0;url=${esc(link)}">
<p style="font:18px sans-serif">Opening your table… <a href="${esc(link)}">${esc(link)}</a></p>
<p style="font:14px sans-serif;color:#666">Keep this file private: anyone with the link can run the table.</p>\n`;
}

/** Save the link file: folder picker where the browser has one (Chrome/Edge), plain download otherwise. */
export async function saveLinkFile(link) {
  const body = linkFileHtml(link);
  const name = linkFileName();
  if (typeof window.showSaveFilePicker === 'function') {
    try {
      const fh = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: 'Web page', accept: { 'text/html': ['.html'] } }] });
      const w = await fh.createWritable();
      await w.write(body);
      await w.close();
      toast('Link file saved. Double-click it to open your table.');
      return;
    } catch (e) {
      if (e?.name === 'AbortError') return;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type: 'text/html' }));
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast('Link file downloaded. Move it somewhere safe (e.g. your Google Drive folder).');
}
