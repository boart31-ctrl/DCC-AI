// Start page of a public rooms host (served at / and /gm when the browser has no table yet).
// "Start a new table" → POST /api/rooms → { room, gmUrl } → remembered here → open the GM desk.
const $ = (s) => document.querySelector(s);
const LIST = 'system.tables';
const load = () => { try { return JSON.parse(localStorage.getItem(LIST) || '[]'); } catch { return []; } };
const save = (rows) => { try { localStorage.setItem(LIST, JSON.stringify(rows.slice(0, 20))); } catch {} };

function render() {
  const rows = load();
  $('#start-yours').hidden = !rows.length;
  const list = $('#start-list');
  list.replaceChildren(...rows.map((r) => {
    const div = document.createElement('div');
    const label = document.createElement('span');
    label.textContent = `Table ${r.room.slice(0, 6)} · started ${new Date(r.at).toLocaleDateString()}`;
    const open = document.createElement('a');
    open.className = 'btn btn-cyan';
    open.href = r.gmUrl;
    open.textContent = 'Open';
    const forget = document.createElement('button');
    forget.type = 'button';
    forget.className = 'btn btn-ghost';
    forget.textContent = 'Forget';
    forget.addEventListener('click', () => { save(load().filter((x) => x.room !== r.room)); render(); });
    const right = document.createElement('div');
    right.style.cssText = 'background:none;padding:0;gap:8px';
    right.append(open, forget);
    div.append(label, right);
    return div;
  }));
}

$('#start-new').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  $('#start-err').textContent = '';
  try {
    const res = await fetch('/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.gmUrl) throw new Error(data.msg || 'Could not start a table. Try again in a minute.');
    save([{ room: data.room, gmUrl: data.gmUrl, at: Date.now() }, ...load()]);
    location.href = data.gmUrl;
  } catch (err) {
    $('#start-err').textContent = err.message;
    btn.disabled = false;
  }
});

fetch('/api/info', { cache: 'no-store' }).then((r) => r.json()).then((i) => { if (i.idleDays) $('#start-days').textContent = i.idleDays; }).catch(() => {});
render();
