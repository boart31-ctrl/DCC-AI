// TV without a table (/tv on a public rooms host): type the 4-digit code from the GM desk → /r/<room>/tv.
// Players who open /join or an old link without a table get the same page with a hint to scan the QR instead.
const $ = (s) => document.querySelector(s);
if (!/^\/(tv|stage)\/?$/.test(location.pathname)) {
  $('#tvc-title').textContent = 'Scan the QR on the TV';
  $('#tvc-desc').textContent = 'Your GM\'s TV shows a QR code: scan it with this phone. Or type the TV code if your GM gives it to you.';
}
const input = $('#tvc-code');
input.focus();
$('#tvc-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#tvc-err').textContent = '';
  const code = input.value.trim();
  if (!/^\d{4}$/.test(code)) { $('#tvc-err').textContent = 'Four digits, please.'; return; }
  try {
    const res = await fetch(`/api/tvcode/${code}`, { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (res.status === 429) throw new Error('Too many tries. Wait a few minutes.');
    if (!res.ok || !data.url) throw new Error('No table with that code. Codes last 15 minutes: ask the GM for a fresh one.');
    location.href = /^\/(tv|stage)\/?$/.test(location.pathname) ? `${data.url}?via=${code}` : data.url.replace(/\/tv$/, '/join');
  } catch (err) {
    $('#tvc-err').textContent = err.message;
    input.select();
  }
});
