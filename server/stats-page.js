// "Hlášení Systému" — the maintainer's page with usage numbers + ratings in one place (C29b), Czech, in the
// System's voice. Rendered by the cloud worker at GET /stats?key=FEEDBACK_KEY (&format=json for the weekly digest).
// Pure: rows in, HTML / JSON out. Ratings are user text → everything is escaped.
import { usageSummary, PLAYED_MIN } from './usage.js';

const DAY = 86_400_000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const CATS = [['fun', 'Zábava'], ['story', 'Příběh'], ['ease', 'Jednoduchost']];
const STEPS = { table: 'Založený stůl', tv: 'Spárovaná TV', phone: 'Telefony hráčů', fight: 'První krev', part1: 'Konec 1. části' };

function windowRows(rows, from, to) {
  return rows.filter((r) => r.day >= from && r.day <= to);
}
function avg(xs) {
  return xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null;
}
function ratingsOf(feedback) {
  const out = { count: feedback.length, withText: feedback.filter((f) => f.message).length };
  for (const [c] of CATS) out[c] = avg(feedback.map((f) => f.scores?.[c]).filter(Number.isFinite));
  return out;
}
/** The step after which the most tables are lost (null without data). */
function deathFloor(funnel) {
  let worst = null;
  for (let i = 1; i < funnel.length; i++) {
    const lost = funnel[i - 1].tables - funnel[i].tables;
    if (lost > 0 && (!worst || lost > worst.lost)) worst = { step: funnel[i].step, after: funnel[i - 1].step, lost, of: funnel[i - 1].tables };
  }
  return worst;
}

/** Week (last 7 days incl. today) vs the 7 days before, ratings, records, verdict. */
export function weekReport(counters, evenings, feedback, now = Date.now()) {
  const to = iso(now);
  const from = iso(now - 6 * DAY);
  const pTo = iso(now - 7 * DAY);
  const pFrom = iso(now - 13 * DAY);
  const week = usageSummary(windowRows(counters, from, to), windowRows(evenings, from, to), { days: 7, now });
  const prev = usageSummary(windowRows(counters, pFrom, pTo), windowRows(evenings, pFrom, pTo), { days: 7, now: now - 7 * DAY });
  const all = usageSummary(counters, evenings, { days: 400, now });
  const fbWeek = feedback.filter((f) => f.at >= now - 7 * DAY);
  const played = evenings.filter((e) => e.minutes >= PLAYED_MIN);
  const best = (k) => played.reduce((m, e) => (!m || e[k] > m[k] ? e : m), null);
  return {
    generatedAt: new Date(now).toISOString(),
    week: { from, to, ...week.totals, funnel: week.funnel },
    prev: { from: pFrom, to: pTo, ...prev.totals },
    allTime: { ...all.totals, funnel: all.funnel },
    dies: deathFloor(week.funnel) ?? deathFloor(all.funnel),
    ratings: { week: ratingsOf(fbWeek), allTime: ratingsOf(feedback) },
    messages: feedback.filter((f) => f.message).sort((a, b) => b.at - a.at).slice(0, 12)
      .map((f) => ({ at: new Date(f.at).toISOString(), adventure: f.adventureId, part: f.part, scores: f.scores, players: f.players, lang: f.lang, message: f.message })),
    records: {
      longest: best('minutes'), mostFights: best('fights'), biggestParty: best('crawlers'),
    },
    days: all.days.slice(0, 14),
  };
}

// ---- the System's voice -----------------------------------------------------------------------------------------
function pick(list, seed) {
  return list[Math.abs(seed) % list.length];
}
function trend(now, before) {
  if (now == null || before == null) return '';
  if (now > before) return `<span class="up">▲ ${now - before}</span>`;
  if (now < before) return `<span class="down">▼ ${before - now}</span>`;
  return '<span class="flat">＝</span>';
}
export function headline(r) {
  const w = r.week;
  const seed = w.tablesCreated * 7 + w.evenings * 3 + new Date(r.generatedAt).getUTCDate();
  if (!w.tablesCreated && !w.evenings) {
    return pick([
      'Tento týden do dungeonu nevlezl nikdo. Diváci se nudí. Sponzoři volají. Udělej něco.',
      'Nula stolů. Nula crawlerů. Nula krve. Systém zvažuje, že pustí reprízy.',
      'Ticho jako v safe roomu po půlnoci. Chce to reklamu, crawlere.',
    ], seed);
  }
  if (w.playedEvenings === 0) {
    return pick([
      `Založeno ${w.tablesCreated} stolů a nikdo nehrál ani čtvrt hodiny. Turisti. Koukli dovnitř a utekli.`,
      `${w.tablesCreated}× někdo otevřel dveře dungeonu. ${w.tablesCreated}× je zase zavřel. Systém si poznamenal jejich jména. (Nepoznamenal. Je to anonymní.)`,
    ], seed);
  }
  return pick([
    `Tento týden ${w.playedEvenings} skutečných večerů, medián ${w.medianMinutes} minut. Diváci jsou spokojení. Zatím.`,
    `${w.playedEvenings} večerů, ${w.eveningsWithFight} z nich s krví. Systém je hrdý. Neříkej to nikomu.`,
    `Crawleři hráli ${w.playedEvenings}× a nejdelší večer měl ${r.records.longest?.minutes ?? '?'} minut. Někdo zapomněl jít spát.`,
  ], seed);
}
function diesLine(d) {
  if (!d) return 'Zatím nikdo neumřel. Ani na UX. Podezřelé.';
  const where = { tv: 'u párování televize', phone: 'u připojování telefonů', fight: 'před prvním soubojem', part1: 'před koncem 1. části' }[d.step] ?? d.step;
  const why = {
    tv: 'Kód na TV je zjevně těžší než boss. Zkontroluj /pair a nápovědu na desku.',
    phone: 'QR kód na TV nikdo nenaskenoval. Možná hrají bez telefonů, možná je to schované.',
    fight: 'Stůl mají, ale k boji se nedostali. Ready adventure (Hotel Abyss) by je tam dovedl za 5 minut.',
    part1: 'Hrají, ale nedohrají. Buď je 1. část dlouhá, nebo hodnoticí karta nevyskočila.',
  }[d.step] ?? '';
  return `<b>TADY UMÍRAJÍ:</b> ${where}. Ztráta ${d.lost} z ${d.of}. ${why}`;
}

// ---- HTML -------------------------------------------------------------------------------------------------------
const stars = (n) => (n == null ? '—' : `${'★'.repeat(Math.round(n))}${'☆'.repeat(5 - Math.round(n))} <small>${n}</small>`);

export function renderStatsPage(r) {
  const w = r.week;
  const p = r.prev;
  const card = (label, val, prev, note = '') => `<div class="card"><div class="lbl">${label}</div><div class="val">${val ?? '—'} ${trend(val, prev)}</div>${note ? `<div class="note">${note}</div>` : ''}</div>`;
  const funnel = (w.funnel.some((f) => f.tables) ? w.funnel : r.allTime.funnel);
  const top = Math.max(1, funnel[0].tables);
  const fRows = funnel.map((f, i) => {
    const dead = r.dies && r.dies.step === f.step;
    return `<div class="floor${dead ? ' dead' : ''}"><span class="fn"><span class="fl">Patro ${i + 1}</span>${STEPS[f.step]}</span><span class="bar"><i style="width:${Math.round((f.tables / top) * 100)}%"></i></span><span class="fv">${f.tables}${f.pct != null ? ` <small>${f.pct} %</small>` : ''}</span>${dead ? '<span class="skull">☠</span>' : ''}</div>`;
  }).join('');
  const rw = r.ratings.week;
  const ra = r.ratings.allTime;
  const ratings = CATS.map(([c, l]) => `<div class="rate"><span>${l}</span><span>${stars(rw[c] ?? ra[c])}</span></div>`).join('');
  const msgs = r.messages.length
    ? r.messages.map((m) => `<div class="msg"><div class="who">${esc(m.adventure)} · ${esc(m.part)} · ${m.players ?? '?'} hráčů · ${esc(m.at.slice(0, 10))} · ${CATS.map(([c]) => m.scores?.[c] ?? '?').join('/')}★</div><div class="txt">${esc(m.message)}</div></div>`).join('')
    : '<div class="msg"><div class="txt">Diváci zatím mlčí. Až někdo napíše, přijde ti notifikace dřív, než to stihne smazat.</div></div>';
  const rec = r.records;
  const recs = [
    rec.longest && `Nejdelší večer: <b>${rec.longest.minutes} min</b> (${esc(rec.longest.day)})`,
    rec.mostFights && rec.mostFights.fights && `Nejvíc soubojů za večer: <b>${rec.mostFights.fights}</b>`,
    rec.biggestParty && rec.biggestParty.crawlers && `Největší parta: <b>${rec.biggestParty.crawlers} crawlerů</b>`,
  ].filter(Boolean);
  const days = r.days.map((d) => `<tr><td>${Number(d.day.slice(8))}. ${Number(d.day.slice(5, 7))}.</td><td>${d.table ?? 0}</td><td>${d.evenings ?? 0}</td><td>${d.played ?? 0}</td><td>${d.minutes ?? 0}</td><td>${d.fight ?? 0}</td><td>${d.part1 ?? 0}</td></tr>`).join('');
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>Hlášení Systému · CrawlOnTV</title><style>
:root{--bg:#120a1f;--panel:#1d1230;--line:#35245a;--cy:#3ee8ff;--ye:#ffd23f;--re:#ff3d6e;--tx:#ece6ff;--mu:#a597c9}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 20% 0,#2a1550,var(--bg) 60%);color:var(--tx);font:16px/1.45 system-ui,sans-serif;padding:16px}
.wrap{max-width:860px;margin:0 auto}h1{font-size:1.5rem;margin:.2em 0;color:var(--ye);letter-spacing:.04em;text-transform:uppercase}
h2{font-size:1rem;text-transform:uppercase;letter-spacing:.08em;color:var(--cy);margin:28px 0 10px}
.sys{background:#000a;border:2px solid var(--cy);border-radius:10px;padding:14px 16px;font-family:ui-monospace,monospace;box-shadow:0 0 18px #3ee8ff44}
.sys:before{content:"SYSTÉM › ";color:var(--cy);font-weight:700}.sub{color:var(--mu);font-size:.85rem}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 12px}
.lbl{color:var(--mu);font-size:.8rem}.val{font-size:1.7rem;font-weight:800}.note{color:var(--mu);font-size:.75rem}.up{color:#5dff9a;font-size:.9rem}.down{color:var(--re);font-size:.9rem}.flat{color:var(--mu);font-size:.9rem}
.floor{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(60px,1fr) 66px 16px;gap:8px;align-items:center;padding:7px 10px;border-left:3px solid var(--line);background:var(--panel);border-radius:6px;margin-bottom:5px}
.floor.dead{border-left-color:var(--re);box-shadow:0 0 14px #ff3d6e55}.fl{display:block;color:var(--mu);font-size:.7rem}.bar{height:10px;background:#0006;border-radius:5px;overflow:hidden}.bar i{display:block;height:100%;background:linear-gradient(90deg,var(--cy),var(--ye))}
.dead .bar i{background:var(--re)}.fv{text-align:right;font-weight:700}.skull{color:var(--re)}small{color:var(--mu);font-weight:400}
.verdict{margin-top:10px;padding:10px 12px;border:1px dashed var(--re);border-radius:8px}.rate{display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--line)}.rate span:last-child{color:var(--ye)}
.msg{background:var(--panel);border-left:3px solid var(--ye);border-radius:6px;padding:8px 12px;margin-bottom:8px}.who{color:var(--mu);font-size:.75rem}.txt{white-space:pre-wrap}
table{width:100%;border-collapse:collapse;font-size:.85rem}th,td{padding:5px;border-bottom:1px solid var(--line);text-align:right}th:first-child,td:first-child{text-align:left}th{color:var(--mu);font-weight:500}
ul{padding-left:18px}footer{color:var(--mu);font-size:.75rem;margin:30px 0 10px}
</style></head><body><div class="wrap">
<h1>Hlášení Systému</h1><div class="sub">Týden ${esc(w.from)} – ${esc(w.to)} · ▲▼ = proti týdnu předtím · vygenerováno ${esc(r.generatedAt.slice(0, 16).replace('T', ' '))} UTC</div>
<p class="sys">${headline(r)}</p>
<h2>Čísla týdne</h2><div class="cards">
${card('Nové stoly', w.tablesCreated, p.tablesCreated)}
${card('Odehrané večery', w.playedEvenings, p.playedEvenings, `${PLAYED_MIN}+ minut`)}
${card('Medián večera', w.medianMinutes != null ? `${w.medianMinutes}′` : null, null, p.medianMinutes != null ? `minule ${p.medianMinutes}′` : '')}
${card('Crawleři na telefonech', w.phonesJoined, p.phonesJoined)}
${card('Večery s krví', w.eveningsWithFight, p.eveningsWithFight)}
${card('Hotel Abyss načten', w.readyLoads, p.readyLoads)}
</div>
<h2>Sestup do dungeonu</h2>${fRows}<div class="verdict">${diesLine(r.dies)}</div>
<h2>Hodnocení diváků</h2><div class="sub">${rw.count ? `${rw.count} hodnocení tento týden` : `tento týden nic · celkem ${ra.count}`}</div>${ratings}
<h2>Chat diváků</h2>${msgs}
${recs.length ? `<h2>Síň slávy</h2><ul>${recs.map((x) => `<li>${x}</li>`).join('')}</ul>` : ''}
<h2>Den po dni</h2><table><tr><th>Den</th><th>Stoly</th><th>Večery</th><th>Odehráno</th><th>Minut</th><th>Krev</th><th>Konec</th></tr>${days || '<tr><td colspan="7">zatím nic</td></tr>'}</table>
<footer>Anonymní čísla: žádné IP, jména ani odkazy na stoly. JSON: přidej &amp;format=json.</footer>
</div></body></html>`;
}

/** Instant notice for a new rating: ntfy.sh topic URL (plain text + headers) or a Discord webhook (JSON). */
export function feedbackNotice(row, notifyUrl) {
  const s = row.scores ?? {};
  const title = `Nové hodnocení · ${row.adventureId} ${row.part} · ${s.fun}/${s.story}/${s.ease}★`;
  const body = `${row.message ? `„${row.message}“` : '(bez textu)'}\nZábava ${s.fun} · Příběh ${s.story} · Jednoduchost ${s.ease} · ${row.players ?? '?'} hráčů · ${row.lang ?? '?'}`;
  if (/discord(app)?\.com\/api\/webhooks\//.test(notifyUrl)) {
    return { url: notifyUrl, init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'The System', content: `**${title}**\n${body}`.slice(0, 1900), allowed_mentions: { parse: [] } }) } };
  }
  return { url: notifyUrl, init: { method: 'POST', headers: { Title: `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(title)))}?=`, Tags: 'star', Priority: row.message ? '4' : '3' }, body } };
}
