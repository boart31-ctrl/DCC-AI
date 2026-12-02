// Boss battle — the big one. States: pre-reveal (silhouette, "threat detected"), intro cinematic,
// fight (segmented HP bar, art, phase), phase change, defeat (shatter → BOSS DEFEATED → loot hint).
// Everything animates with transform/opacity; the only per-frame work is CSS.
import { h, bossArt, partyStrip, threatColor, rgb, replay, typeText, attackPlayback, attackResultText, threatMeter } from './common.js';
import combat from './combat.js';
import { floorLayer } from '../ui-art.js';

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
// The intro cinematic runs at this pace (1 = the old 6.4 s cut, felt rushed on the TV). The CSS reads the
// same factor from --bk on .bi; stage.js holds the System's intro line for INTRO_HOLD_MS.
export const INTRO_PACE = 1.5;
export const INTRO_HOLD_MS = Math.round(3900 * INTRO_PACE);
// Copies of one monster from this many on fight as one pack (one tile, they stay together).
export const PACK_MIN = 4;

/** Revealed non-boss mobs of the running fight → tiles: single mobs, or packs of the same monster. */
export function minionGroups(combat) {
  if (!combat?.active) return [];
  const mobs = (combat.combatants || []).filter((x) => x.type === 'mob' && !x.boss && !x.hidden);
  const byGroup = new Map();
  for (const m of mobs) {
    const k = m.group || m.name.replace(/\s+\d+$/, '');
    if (!byGroup.has(k)) byGroup.set(k, []);
    byGroup.get(k).push(m);
  }
  const out = [];
  for (const [k, list] of byGroup) {
    if (list.length >= PACK_MIN) out.push({ key: k, pack: true, name: list[0].name.replace(/\s+\d+$/, ''), members: list, alive: list.filter((m) => !m.down).length });
    else for (const m of list) out.push({ key: m.uid, pack: false, name: m.name, members: [m], alive: m.down ? 0 : 1 });
  }
  return out;
}

export default function boss(root, sc, env) {
  const { T } = env;
  let d = sc.data;
  let b = d.boss || { name: 'Unknown', hpSlots: 10, phases: [] };
  let artUrl = '';
  let hpShown = d.hp;
  let busy = false; // intro / defeat sequence running

  /* ---------- fight layout ---------- */
  const name = h('h1.bs-name');
  const title = h('p.bs-title');
  const phaseNo = h('span.bs-phase-no');
  const phaseName = h('b.bs-phase-name');
  const phase = h('div.bs-phase', phaseNo, phaseName);
  const segs = h('div.bs-segs');
  const hpNum = h('div.bs-hpnum');
  const hp = h('div.bs-hp', segs, hpNum);
  const phaseText = h('p.bs-ptext');
  const flavor = h('p.bs-flavor');
  const info = h('div.bs-info', h('div.bs-sys', h('span.bs-sys-head'), phaseText), flavor);
  const flash = h('div.bs-flash');
  const dmg = h('div.bs-dmg');
  const stamp = h('div.bs-stamp', h('span', 'Defeated'));
  const loot = h('div.bs-loot');
  // The art on screen follows the fight: the current phase's portrait (bosses.json phases[].image), the
  // defeated pose (imageKo) once it is down, else the splash.
  // The frame is portrait-shaped: the square crop beats a centre-cropped 16:9 splash.
  const fit = (x) => ({ ...x, image: x.imageSquare || x.image });
  // ...and the health: losing it moves to the next phase picture before the GM switches the phase (David 2 Dec).
  const stage = () => {
    const n = b.phases?.length ?? 0;
    return n > 1 && b.hpSlots > 0 ? Math.min(n - 1, Math.max(0, Math.floor((1 - Math.max(0, d.hp) / b.hpSlots) * n))) : 0;
  };
  const shown = () => ({ ...b, image: (d.defeated && b.imageKo) || b.phases?.[Math.max(d.phase ?? 0, stage())]?.image || b.phases?.[d.phase]?.image || b.imageSquare || b.image });
  let artKey = shown().image;
  let art = bossArt(shown(), { onUrl: (u) => { artUrl = u; } });
  const frame = h('div.bs-frame', art, flash, h('i.c1'), h('i.c2'), h('i.c3'), h('i.c4'), stamp);
  const party = partyStrip();
  // Fighting-game layout: name, HP and the System's phase report on the left, a tall portrait
  // on the right, the party under the report.
  const atkBox = h('div.bs-atk', { 'aria-live': 'polite' }); // the boss's attack (combat.mobAct / Mobs act)
  const minions = h('div.bs-minions', { 'aria-label': 'Minions' });
  const threat = threatMeter();
  const fight = h('div.bs-fight',
    h('div.bs-head', h('div.bs-namebox', name, title), phase),
    hp,
    h('div.bs-mid', threat.el, minions, info, loot),
    h('div.bs-party', party.el),
    h('div.bs-framewrap', frame, dmg),
    atkBox,
  );

  /* ---------- pre-reveal ---------- */
  let preArt = bossArt(fit(b), { lit: false });
  const pre = h('div.bs-pre',
    h('div.hz.hz-top'), h('div.hz.hz-bot'),
    h('p.bs-pre-k', b.floor ? `Threat detected // Floor ${b.floor}` : 'Threat detected'),
    h('div.bs-pre-fig', preArt),
    h('p.bs-pre-name', '? ? ? ? ?'),
  );

  const floorBg = floorLayer('boss');
  root.prepend(floorBg.el);
  // The wide 16:9 splash (when the pack also has the square crop): mirrored and dimmed behind the fight
  // (boss on the right behind his frame, the empty side under the text), shown whole at the end of the intro.
  const splashUrl = b.imageSquare && b.image && b.image !== b.imageSquare
    ? (/^(\/|https?:)/.test(b.image) ? b.image : `/pack/images/${b.image}`) : null;
  if (splashUrl) floorBg.el.after(h('div.bs-splash', { 'aria-hidden': 'true' }, h('img', { src: splashUrl, alt: '', decoding: 'async' })));
  floorBg.update(env.view, b.floor);
  root.append(pre, fight);

  function setColors() {
    const c = threatColor(b);
    root.style.setProperty('--th', c);
    root.style.setProperty('--th-rgb', rgb(c));
  }

  // Big HP pools (5e / PF2e bosses): at most 40 segments, each worth max/40 HP.
  const SEG_MAX = 40;
  const segCount = () => Math.min(b.hpSlots, SEG_MAX);
  const segOf = (v) => (b.hpSlots <= SEG_MAX ? v : Math.ceil((Math.max(0, v) / b.hpSlots) * SEG_MAX));
  function drawSegs(n, cur) {
    const max = b.hpSlots;
    const count = segCount();
    segs.style.setProperty('--n', String(count));
    segs.classList.toggle('dense', count > 24);
    if (segs.children.length !== count) segs.replaceChildren(...Array.from({ length: count }, () => h('i')));
    const lit = segOf(cur);
    [...segs.children].forEach((s, i) => {
      const want = i < lit ? 'on' : 'gone';
      // Let a running break / heal animation finish (the view lands ~50 ms after the event).
      if ((s.className === 'break' && want === 'gone') || (s.className === 'heal' && want === 'on')) return;
      s.className = want;
    });
    hpNum.replaceChildren(h('b', String(cur)), h('span', ` / ${max}${b.slotValue ? ' slots' : ''}`));
    root.classList.toggle('low', cur > 0 && cur / max <= 0.25);
  }

  function drawPhase() {
    const n = b.phases.length;
    const ph = b.phases[d.phase] || null;
    phase.hidden = !ph;
    if (ph) {
      phaseNo.textContent = `Phase ${ROMAN[d.phase] || d.phase + 1}${n > 1 ? ` of ${ROMAN[n - 1] || n}` : ''}`;
      phaseName.textContent = ph.name;
    }
    // No phase text: no report box (it only repeated the title under the name).
    phaseText.textContent = ph?.text || '';
    info.querySelector('.bs-sys').hidden = !phaseText.textContent;
    // Pack phase texts can be long: size the report down and drop the flavor line before overflowing.
    const n2 = phaseText.textContent.length;
    phaseText.classList.toggle('long', n2 > 110 && n2 <= 200);
    phaseText.classList.toggle('xlong', n2 > 200);
    root.classList.toggle('wordy', n2 > 110);
    info.querySelector('.bs-sys-head').textContent = `${(env.view.pack?.systemName || 'The System').toUpperCase()} // ${ph ? 'Phase report' : 'Threat report'}`;
  }

  function lootText() {
    const tier = d.lootTierInfo;
    return d.lootHint || (tier ? `${tier.name} incoming` : 'Loot incoming');
  }

  /** Minions: one tile per mob, or one per pack (4+ of the same monster), HP as pips / a bar. */
  let minionSig = '';
  function drawMinions(v) {
    const groups = minionGroups(v?.combat);
    const sig = JSON.stringify(groups.map((g) => [g.key, g.name, g.members.map((m) => [m.hpPct, m.down, m.hp, m.image])]));
    // The minion's own picture (the arena's art); a failed load just leaves the tile text-only.
    const pic = (m) => {
      if (!m?.image) return null;
      const img = h('img.bm-img', { alt: '', decoding: 'async' });
      img.onerror = () => img.remove();
      img.src = m.image;
      return img;
    };
    if (sig === minionSig) return;
    minionSig = sig;
    root.classList.toggle('has-minions', groups.length > 0);
    root.classList.toggle('many-minions', groups.length > 3);
    minions.replaceChildren(...groups.slice(0, 8).map((g) => {
      if (g.pack) {
        return h('div.bm', { class: `bm pack${g.alive ? '' : ' down'}` },
          h('div.bm-body', h('div.bm-n', h('b', g.name), h('span.bm-x', `×${g.alive}`)),
            h('div.bm-portraits', g.members.map((m) => h('span', { title: m.name, 'aria-label': m.name, class: m.down ? 'gone' : '' },
              pic(m) ?? m.name.split(' ').at(-1))))));
      }
      const m = g.members[0];
      const pct = Math.max(0, Math.min(1, m.hpPct ?? (m.hpMax ? m.hp / m.hpMax : 1)));
      return h('div.bm', { class: m.down ? 'bm down' : 'bm' }, pic(m),
        h('div.bm-body', h('div.bm-n', h('b', m.name)),
          h('div.bm-bar', h('i', { style: { width: `${pct * 100}%` } }))));
    }), groups.length > 8 ? h('div.bm.more', `+${groups.length - 8}`) : '');
  }

  function drawStatic() {
    setColors();
    name.textContent = b.name;
    name.classList.toggle('long', b.name.length > 11 && b.name.length <= 20);
    name.classList.toggle('xlong', b.name.length > 20);
    title.textContent = b.title || '';
    title.hidden = !b.title;
    flavor.textContent = b.flavor || '';
    flavor.hidden = !b.flavor;
    drawPhase();
    drawSegs(b.hpSlots, d.hp);
    hpShown = d.hp;
    loot.replaceChildren(h('span.bs-loot-k', 'Loot'), h('span', lootText()));
    root.classList.toggle('pre', !d.revealed);
    root.classList.toggle('dead', !!d.defeated);
  }

  function swapArt() {
    artKey = shown().image;
    const na = bossArt(shown(), { onUrl: (u) => { artUrl = u; } });
    art.replaceWith(na);
    art = na;
    const np = bossArt(fit(b), { lit: false });
    preArt.replaceWith(np);
    preArt = np;
  }

  /* ---------- effects ---------- */

  function popNumber(text, cls) {
    const n = h('b', { class: cls }, text);
    dmg.append(n);
    T.after(1400, () => n.remove());
    while (dmg.children.length > 4) dmg.firstChild.remove();
  }

  function onHit(e) {
    const to = e.hp;
    d = { ...d, hp: to };
    hpShown = to;
    const kids = [...segs.children];
    const from = segOf(Math.min(e.from, b.hpSlots));
    for (let i = segOf(to); i < from && i < kids.length; i++) {
      const s = kids[i];
      s.className = 'break';
      s.style.setProperty('--k', String(i - segOf(to)));
      T.after(700, () => { if (s.className === 'break') s.className = 'gone'; });
    }
    hpNum.replaceChildren(h('b', String(to)), h('span', ` / ${b.hpSlots}${b.slotValue ? ' slots' : ''}`));
    root.classList.toggle('low', to > 0 && to / b.hpSlots <= 0.25);
    if (env.reduced) return;
    replay(flash, 'go');
    replay(frame, 'hit');
    replay(hp, 'hit');
    popNumber(`−${e.amount}`, 'dmg');
  }

  function onHeal(e) {
    const kids = [...segs.children];
    for (let i = segOf(e.from); i < segOf(e.hp) && i < kids.length; i++) { kids[i].className = 'heal'; }
    d = { ...d, hp: e.hp };
    hpShown = e.hp;
    hpNum.replaceChildren(h('b', String(e.hp)), h('span', ` / ${b.hpSlots}${b.slotValue ? ' slots' : ''}`));
    root.classList.toggle('low', e.hp > 0 && e.hp / b.hpSlots <= 0.25);
    root.classList.remove('dead');
    if (!env.reduced) popNumber(`+${e.amount}`, 'heal');
  }

  function onPhase(e) {
    d = { ...d, phase: e.index };
    drawPhase();
    if (shown().image !== artKey) swapArt();
    if (env.reduced) return;
    const fx = h('div.bp',
      h('div.bp-flash'),
      h('div.bp-band', h('span', `Phase ${ROMAN[e.index] || e.index + 1}`)),
      h('p.bp-name', e.name || ''),
      e.text ? h('p.bp-text', e.text) : null,
    );
    root.append(fx);
    replay(phase, 'slam');
    replay(fight, 'quake');
    T.after(3800, () => fx.remove());
  }

  function intro() {
    busy = true;
    root.classList.remove('pre');
    root.classList.add('intro');
    document.body.classList.add('cine');
    const sys = (env.view.pack?.systemName || 'The System').toUpperCase();
    const marq = 'Boss encounter ◆ Boss encounter ◆ Boss encounter ◆ Boss encounter ◆ Boss encounter ◆ Boss encounter ◆ ';
    const typed = h('span');
    const fx = h(`div.bi${splashUrl ? '.has-splash' : ''}`,
      splashUrl ? h('div.bi-splash', h('img', { src: splashUrl, alt: '', decoding: 'async' })) : null,
      h('div.bi-band.top', h('div.bi-marq', h('span', marq), h('span', marq))),
      h('div.bi-band.bot', h('div.bi-marq', h('span', marq), h('span', marq))),
      h('p.bi-warn', 'Warning'),
      h('div.bi-fig', h('div.bi-sil', bossArt(fit(b), { lit: false })), h('div.bi-lit', bossArt(fit(b)))),
      h('div.bi-flash'),
      h('div.bi-card',
        h('p.bi-name', b.name),
        h('p.bi-title', h('span.bi-sys', `${sys} // `), typed)),
    );
    fx.querySelector('.bi-name').classList.toggle('long', b.name.length > 16);
    root.append(fx);
    const P = INTRO_PACE;
    fx.style.setProperty('--bk', String(P));
    T.after(3700 * P, () => typeText(typed, b.title || 'Threat level: yes.', 900 * P, T));
    T.after(6400 * P, () => {
      fx.classList.add('out');
      document.body.classList.remove('cine');
      root.classList.remove('intro');
      busy = false;
      drawStatic();
      replay(fight, 'enter');
    });
    T.after(7000 * P, () => fx.remove());
  }

  /** Triangle fan from an impact point: 12 shards that fly out from the frame. */
  function shatter() {
    const n = 12;
    const cx = 46;
    const cy = 42;
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + 0.2;
      const x = Math.max(0, Math.min(100, cx + Math.cos(a) * 140));
      const y = Math.max(0, Math.min(100, cy + Math.sin(a) * 140));
      pts.push([x, y]);
    }
    const wrap = h('div.bd-shards');
    const url = artUrl ? `url("${artUrl.replace(/"/g, '%22')}")` : 'none';
    for (let i = 0; i < n; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % n];
      const mx = (cx + x1 + x2) / 3 - cx;
      const my = (cy + y1 + y2) / 3 - cy;
      const len = Math.hypot(mx, my) || 1;
      const s = h('i', {
        style: {
          clipPath: `polygon(${cx}% ${cy}%, ${x1}% ${y1}%, ${x2}% ${y2}%)`,
          webkitClipPath: `polygon(${cx}% ${cy}%, ${x1}% ${y1}%, ${x2}% ${y2}%)`,
          backgroundImage: url,
          '--dx': `${(mx / len) * (60 + (i % 3) * 25)}vmin`,
          '--dy': `${(my / len) * (60 + (i % 4) * 18) + 20}vmin`,
          '--r': `${(i % 2 ? 1 : -1) * (40 + i * 23)}deg`,
          animationDelay: `${(i % 4) * 30}ms`,
        },
      });
      wrap.append(s);
    }
    return wrap;
  }

  function defeat(e) {
    busy = true;
    d = { ...d, defeated: true, hp: 0, lootHint: e?.lootHint || d.lootHint };
    drawSegs(b.hpSlots, 0);
    loot.replaceChildren(h('span.bs-loot-k', 'Loot'), h('span', e?.lootHint || lootText()));
    if (env.reduced) { root.classList.add('dead'); busy = false; return; }
    // Shards sit exactly over the frame, then fly.
    const shards = shatter();
    frame.append(shards);
    root.classList.add('dying', 'defeating');
    replay(fight, 'quake');
    const fx = h('div.bd',
      h('div.bd-flash'),
      h('div.bd-ring'),
      h('div.bd-band', h('span', 'Boss defeated')),
      h('p.bd-name', b.name),
      h('div.bd-loot', h('span.bs-loot-k', 'Loot'), h('span', e?.lootHint || lootText())),
    );
    root.append(fx);
    T.after(1300, () => { root.classList.remove('dying'); root.classList.add('dead'); shards.remove(); if (shown().image !== artKey) swapArt(); });
    T.after(7600, () => fx.classList.add('out'));
    T.after(8200, () => { fx.remove(); busy = false; root.classList.remove('defeating'); drawStatic(); });
  }

  /* ---------- wiring ---------- */

  function update(s) {
    const nd = s.data || {};
    const swapped = JSON.stringify(nd.boss) !== JSON.stringify(b);
    d = nd;
    b = nd.boss || b;
    floorBg.update(env.view, b.floor);
    if (swapped || (!busy && shown().image !== artKey)) swapArt();
    if (busy) {
      // A sequence is running: keep text fresh, let the sequence finish the visual state.
      name.textContent = b.name;
      drawPhase();
      return;
    }
    drawStatic();
  }

  /** Show the intermediate health for the target while an attack is being presented. */
  let lastView = env.view;
  function drawParty() {
    if (!playback.active || !lastView?.scene?.party) { party.update(lastView); return; }
    const hp = new Map((lastView.combat?.combatants || []).filter((x) => x.playerId && playback.health.has(x.uid))
      .map((x) => [x.playerId, playback.health.get(x.uid).hp]));
    const partyView = lastView.scene.party.map((p) => hp.has(p.id) && p.tracks?.length
      ? { ...p, tracks: [{ ...p.tracks[0], cur: hp.get(p.id) }, ...p.tracks.slice(1)] }
      : p);
    party.update({ ...lastView, scene: { ...lastView.scene, party: partyView } });
  }
  const playback = attackPlayback(env, {
    start(st) {
      const isBoss = st.boss ?? lastView?.combat?.combatants?.find((x) => x.uid === st.mobUid)?.boss;
      atkBox.className = 'bs-atk';
      atkBox.replaceChildren(h('div.bs-atk-who', `${st.mob}: ${st.attack}`),
        h('div.bs-atk-tgt', `→ ${st.target || '?'}`), h('div.bs-atk-roll', '…'));
      replay(atkBox, 'show');
      if (isBoss && !env.reduced) replay(frame, 'lunge');
    },
    result(st) {
      atkBox.querySelector('.bs-atk-roll').textContent = attackResultText(st);
      atkBox.classList.add(st.hit ? 'hit' : 'miss');
      drawParty();
    },
    finish() { atkBox.classList.remove('show'); },
    refresh: drawParty,
  });

  function event(e) {
    if (e.kind === 'combat.auto' || e.kind === 'rx.hit') { playback.enqueue(e); return; }
    if (['combat.start', 'combat.autoSkip', 'combat.autoUndo', 'rx.undo'].includes(e.kind)) { playback.stop(); return; }
    if (e.kind === 'boss.intro') { if (!env.reduced) intro(); else { root.classList.remove('pre'); } }
    else if (e.kind === 'boss.hit') onHit(e);
    else if (e.kind === 'boss.heal') onHeal(e);
    else if (e.kind === 'boss.phase') onPhase(e);
    else if (e.kind === 'boss.defeat') defeat(e);
  }

  drawStatic();
  drawMinions(env.view);
  party.update(env.view);
  threat.update(env.view?.combat?.threatMeter);
  const arenaRoot = h('div.scene.sc-combat.boss-arena');
  root.append(arenaRoot);
  let arena;
  function syncArena(s, view) {
    const active = view?.combat?.active && s.data.revealed && !s.data.defeated;
    arenaRoot.hidden = !active;
    fight.hidden = !!active;
    if (!active) return;
    const phase = s.data.boss.phases?.[s.data.phase]?.name;
    const arenaScene = { ...s, data: { title: [s.data.boss.name, phase].filter(Boolean).join(' · ') } };
    if (!arena) arena = combat(arenaRoot, arenaScene, { ...env, view });
    arena.update(arenaScene, view);
  }
  syncArena(sc, env.view);
  const baseUpdate = update;
  return {
    update(s, view) { lastView = view; syncArena(s, view); baseUpdate(s, view); drawMinions(view); drawParty(); threat.update(view?.combat?.threatMeter); },
    event(e) { if (!arenaRoot.hidden && !e.kind.startsWith('boss.')) arena?.event(e); else event(e); },
    destroy() { arena?.destroy(); playback.stop(false); document.body.classList.remove('cine'); },
    get hp() { return hpShown; },
  };
}
