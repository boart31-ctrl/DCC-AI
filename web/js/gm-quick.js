// GM desk → Roll (C25): a phone-first quick check. Who · what · how hard · send, then the held result with Reveal.
// Uses the same held Big roll as Show (scene.check.start / enter / reveal / cancel), so the TV and phones behave
// exactly as from Show. Seven-degree crawler rulesets only; other rulesets get a link to Show → Big roll.
import { h } from './client.js';
import { icon } from './ui.js';
import { checkDC } from './check-dc.js';

const DC_TYPES = [['stat', 'Stat', '10 + floor'], ['unopposed', 'World', '10 + 2×floor'], ['opposed', 'Opposed', '10 + mod + floor'], ['fixed', 'Fixed', 'your number']];
const DEG = { crit: 'Critical', amazing: 'Amazing', success: 'Success', near: 'Near miss', fail: 'Fail', major: 'Major fail', critfail: 'Critical fail' };
const DRAFT_KEY = 'system.quickCheck';

export function createQuickCheck({ act, getView, openShowRoll }) {
  const el = h('section#quick-check.qc', { 'aria-label': 'Quick check' });
  let d = { who: [], ability: '', dcType: '', mod: 0, fixed: 12, adv: '', dice: 'phone', q: '' };
  try { d = { ...d, ...JSON.parse(sessionStorage.getItem(DRAFT_KEY) || '{}'), who: [] }; } catch {}
  const save = () => { try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...d, who: [] })); } catch {} };
  let sig = '';

  const v = () => getView() || {};
  const seven = () => { const rs = v().pack?.ruleset; return rs?.system?.family === 'crawler' && rs.combat?.degreeScale === 'seven'; };
  const skills = () => (v().library?.skill || []).filter((s) => !['passive', 'evade'].includes(s.checkType?.toLowerCase()) && !s.tags?.includes('legacy'))
    .sort((a, b) => a.name.localeCompare(b.name));
  const stats = () => v().pack?.ruleset?.stats ?? [];
  const floor = () => v().crawlers?.floor || 1;
  const held = () => { const q = v().gm?.showCheck; return q && !q.revealed ? q : null; };
  const done = () => { const q = v().gm?.showCheck; return q?.revealed ? q : null; };

  function pickedAbility() {
    const [kind, id] = d.ability.split(':');
    if (kind === 'stat') { const s = stats().find((x) => x.id === id); return s && d.who.length < 2 ? { kind, id, name: s.label, book: 'stat' } : null; }
    const s = skills().find((x) => x.id === id);
    return s ? { kind: 'skill', id, name: s.name, book: s.checkType?.toLowerCase() === 'opposed' ? 'opposed' : 'unopposed' } : null;
  }

  function draw() {
    const view = v();
    if (!view.pack) { el.replaceChildren(); return; }
    const q = held();
    const r = done();
    const s = JSON.stringify([seven(), d, q, r?.id, r?.results, (view.players || []).map((p) => [p.id, p.name]), floor()]);
    if (s === sig) return;
    sig = s;
    if (!seven()) {
      el.replaceChildren(h('h1.qc-h', 'Roll'),
        h('p.dim', 'Quick checks need a crawler-style ruleset. For this campaign use Show → Big roll.'),
        h('button.btn.btn-primary.qc-send', { type: 'button', onclick: openShowRoll }, 'Open Big roll'));
      return;
    }
    el.replaceChildren(...[h('h1.qc-h', 'Roll', h('span.dim', ` · floor ${floor()}`)), q ? live(q) : null, !q && r ? result(r) : null, q ? null : form()].filter(Boolean));
  }

  /* ---------- form ---------- */
  function form() {
    const players = v().players || [];
    d.who = d.who.filter((id) => players.some((p) => p.id === id));
    const ab = pickedAbility();
    const dcType = ab && d.dcType && DC_TYPES.some((t) => t[0] === d.dcType) ? d.dcType : ab?.book || 'unopposed';
    const dc = checkDC({ dcType, mod: d.mod, dc: d.fixed }, v().pack.ruleset, { floor: floor() });
    const set = (k, val) => { d[k] = val; save(); sig = ''; draw(); };
    const party = d.who.length > 1;

    const who = h('div#qc-who.qc-chips', { role: 'group', 'aria-label': 'Who rolls' },
      players.length ? players.map((p) => h('button.qc-chip', { type: 'button', 'aria-pressed': String(d.who.includes(p.id)),
        onclick: () => set('who', d.who.includes(p.id) ? d.who.filter((x) => x !== p.id) : [...d.who, p.id]) }, p.name))
        : h('p.dim', 'No crawlers yet. Add them in Party.'),
      players.length > 1 ? h('button.qc-chip.qc-all', { type: 'button', onclick: () => set('who', d.who.length === players.length ? [] : players.map((p) => p.id)) },
        d.who.length === players.length ? 'None' : 'Everyone') : null);

    const query = d.q.trim().toLowerCase();
    const sk = skills();
    // A picked skill folds the list to itself; typing opens the search again.
    const matches = query ? sk.filter((s) => s.name.toLowerCase().includes(query)) : ab?.kind === 'skill' ? sk.filter((s) => s.id === ab.id) : sk;
    const list = h('div#qc-skill-list.qc-list', matches.slice(0, query ? 12 : 8).map((s) => h('button.qc-opt', {
      type: 'button', 'aria-pressed': String(d.ability === `skill:${s.id}`), onclick: () => { d.dcType = ''; d.q = ''; set('ability', `skill:${s.id}`); },
    }, h('b', s.name), h('small.dim', ` ${(s.stat || '').toUpperCase()}${s.checkType ? ` · ${s.checkType}` : ''}`))),
    !query && !ab && matches.length > 8 ? h('p.dim.qc-more', `Type to find the other ${matches.length - 8} skills.`) : null,
    query && !matches.length ? h('p.dim', 'No skill matches.') : null);
    const search = h('input#qc-skill.inp', { type: 'search', placeholder: ab ? 'Change the skill…' : 'Find a skill…', value: d.q, autocomplete: 'off', 'aria-label': 'Find a skill',
      oninput: (e) => { d.q = e.target.value; const pos = e.target.selectionStart; sig = ''; draw(); const n = el.querySelector('#qc-skill'); n?.focus(); n?.setSelectionRange(pos, pos); } });
    const statRow = party ? null : h('div.qc-chips.qc-stats', { role: 'group', 'aria-label': 'Raw stat check' }, stats().map((s) => h('button.qc-chip.qc-sm', {
      type: 'button', 'aria-pressed': String(d.ability === `stat:${s.id}`), onclick: () => { d.dcType = ''; set('ability', `stat:${s.id}`); },
    }, (s.abbr || s.id).toUpperCase())));

    const dcSeg = h('div#qc-dc.seg.qc-seg', { role: 'group', 'aria-label': 'Difficulty' }, DC_TYPES.map(([id, label, hint]) => h('button', {
      type: 'button', 'aria-pressed': String(dcType === id), title: hint, onclick: () => set('dcType', id),
    }, label, id === ab?.book ? h('small', ' ★') : null)));
    const step = (k, n, lo, hi) => h('span.qc-step', h('button.icon-btn', { type: 'button', 'aria-label': `${k} −1`, onclick: () => set(k, Math.max(lo, d[k] - 1)) }, icon('minus')),
      h('b', String(d[k])), h('button.icon-btn', { type: 'button', 'aria-label': `${k} +1`, onclick: () => set(k, Math.min(hi, d[k] + 1)) }, icon('plus')));
    const dcExtra = dcType === 'opposed' ? h('div.qc-row', h('span', 'Their mod'), step('mod', 0, -10, 20))
      : dcType === 'fixed' ? h('div.qc-row', h('span', 'DC'), step('fixed', 0, 1, 40)) : null;

    const adv = h('div.seg.seg-sm.qc-seg', { role: 'group', 'aria-label': 'Advantage' }, [['', 'Normal'], ['adv', 'Advantage'], ['dis', 'Disadvantage']].map(([id, l]) =>
      h('button', { type: 'button', 'aria-pressed': String(d.adv === id), onclick: () => set('adv', id) }, l)));
    const dice = h('div.seg.seg-sm.qc-seg', { role: 'group', 'aria-label': 'Who rolls the die' }, [['phone', 'Phones'], ['physical', 'I type'], ['digital', 'App rolls']].map(([id, l]) =>
      h('button', { type: 'button', 'aria-pressed': String(d.dice === id), onclick: () => set('dice', id) }, l)));

    const ready = d.who.length && ab;
    const send = h('button#qc-send.btn.btn-primary.qc-send', { type: 'button', disabled: !ready, onclick: async () => {
      const a = { t: 'scene.check.start', mode: party ? 'party' : 'single', [ab.kind === 'stat' ? 'statId' : 'skillId']: ab.id, dcType,
        playerIds: d.who, dice: d.dice, ...(dcType === 'opposed' ? { mod: d.mod } : {}), ...(dcType === 'fixed' ? { dc: d.fixed } : {}), ...(d.adv ? { adv: d.adv } : {}) };
      if (await act(a, null)) { sig = ''; draw(); }
    } }, ready ? `${party ? 'Party check' : 'Check'} · ${ab.name} · DC ${dc}` : d.who.length ? 'Pick a skill' : 'Pick who rolls');

    return h('div.qc-form',
      h('h2.qc-k', '1 · Who'), who,
      party ? h('p.dim.qc-note', `${d.who.length} crawlers = party check: ${Math.ceil(d.who.length / 2)} must succeed.`) : null,
      h('h2.qc-k', '2 · What', ab ? h('span.qc-picked', ab.name) : null), search, list, statRow,
      h('h2.qc-k', '3 · How hard', h('span.qc-picked', `DC ${dc ?? '?'}`)), dcSeg, dcExtra, adv,
      h('h2.qc-k', '4 · Dice'), dice,
      h('div.qc-bar', send));
  }

  /* ---------- held check ---------- */
  function live(q) {
    const enter = (playerId, value) => act({ t: 'scene.check.enter', playerId, ...(value === undefined ? {} : { entered: value }) }, null);
    const rolled = q.entries.filter((e) => e.die != null).length;
    return h('div.qc-live',
      h('p.qc-line', h('b', q.label), ` · DC ${q.dc}`, h('span.dim', ' · only you see the DC')),
      h('ul.qc-rows', q.entries.map((e) => h('li.qc-entry', { 'data-degree': e.degree || '' },
        h('b.qc-name', e.name),
        e.die == null
          ? h('span.qc-wait', q.dice === 'phone' ? 'phone…' : '—')
          : h('span.qc-res', `${e.die} ${e.modifier < 0 ? '−' : '+'} ${Math.abs(e.modifier)} = `, h('b', String(e.total)), ' ', h('b.qc-deg', DEG[e.degree] || '')),
        h('input.inp.qc-die', { type: 'number', min: 1, max: 20, inputmode: 'numeric', placeholder: 'd20', 'aria-label': `${e.name} d20`,
          onchange: (ev) => { const n = ev.target.valueAsNumber; if (n >= 1 && n <= 20) enter(e.playerId, n); } }),
        e.die == null ? h('button.btn.btn-sm', { type: 'button', onclick: () => enter(e.playerId) }, 'Roll') : null))),
      h('div#qc-live.qc-bar',
        h('button.btn.btn-quiet', { type: 'button', onclick: () => act({ t: 'scene.check.cancel' }, 'Check called off.') }, 'Call off'),
        h('button.btn.btn-primary.qc-send', { type: 'button', disabled: !rolled, onclick: () => act({ t: 'scene.check.reveal' }, null) },
          rolled ? `Reveal ${rolled}/${q.entries.length}` : 'Waiting for dice')));
  }

  function result(r) {
    const name = (id) => (v().players || []).find((p) => p.id === id)?.name ?? '?';
    return h('div.qc-done',
      h('h2.qc-k', `Last: ${r.label} · DC ${r.dc}`),
      h('ul.qc-rows', (r.results || []).map((x) => h('li.qc-entry', { 'data-degree': x.degree || '' }, h('b.qc-name', name(x.playerId)), h('span.qc-res', h('b', String(x.total)), ' ', h('b.qc-deg', DEG[x.degree] || ''))))),
      r.verdict ? h('p.qc-line', h('b', `Party: ${r.verdict.success ? 'success' : 'fail'}`)) : null);
  }

  return { el, update: draw };
}
