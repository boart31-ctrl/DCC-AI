import { createBattleMap } from './gm-battlemap.js';
import { originBadge, originOptions } from './gm-origins.js';
// GM desk → Combat: the synced tracker (server/combat.js + combat-auto.js). Everything here is engine
// state, so the TV, phones and a reloaded desk all see the same fight.
//
// Phone first (360–430 px): one compact card per combatant (name, HP slots, quick −/+), secondary
// stats and tools in a line that opens. Desktop: the same cards spread into one row each.
// Auto mode: "Next mob attack" resolves one attack, pausing before a crawler is in danger.
// The TV plays committed attacks as a cinematic and this desk plays their sounds in step.
// "End ▾" picks the outcome (TV finale); victory / defeat are offered by
// themselves (3 s toast with Cancel) when every revealed mob / every crawler is down.
import { h, toast, ask, portraitSrc, onPortraits, itemArt } from './client.js';
import { rxPanel } from './gm-reaction.js';
import { pickFromLibrary } from './lib-picker.js';
import { sheetModel, libraryOf } from './rules.js';
import { icon, explain, whyContent, avatar, field, select, unverifiedBadge, signed, openDrawer, closeDrawer } from './ui.js';
import { entryArt } from './portrait.js';
import { openArtGallery } from './art-gallery.js';
import { statBlock, hasStatBlock } from './statblock.js';
import { initStrip } from './initiative.js';
import { ratingBadge } from './gm-encounter.js';
import { dangerBar } from './danger-bar.js';

const PREF = 'system.combat.ui'; // UI preferences only (builder tab, roll visibility); no game state
const loadPref = () => { try { return JSON.parse(localStorage.getItem(PREF) || '{}') || {}; } catch { return {}; } };
const savePref = (p) => { try { localStorage.setItem(PREF, JSON.stringify(p)); } catch {} };

export const OUTCOMES = [
  { id: 'victory', label: 'Victory', hint: 'Gold, confetti, the crowd goes wild' },
  { id: 'defeat', label: 'Party wiped', hint: 'Red static: SIGNAL LOST' },
  { id: 'runaway', label: 'They ran', hint: 'The crawlers have left the chat' },
  { id: 'truce', label: 'Truce', hint: 'They made peace. Aww' },
  { id: 'sponsor', label: 'Sponsor steps in', hint: 'A sponsor ends the fight' },
  { id: 'timeout', label: 'Time ran out', hint: 'Floor collapsing, 00:00' },
  { id: 'stalemate', label: 'Stalemate', hint: 'Nobody wins. To be continued?' },
  { id: 'special', label: 'Special…', hint: 'Your own title and text' },
];
const MODES = [['auto', 'Auto'], ['focus', 'Focus'], ['spread', 'Spread']];
const END_DELAY_S = 3;

function asFloor(value) {
  const text = String(value ?? '').trim();
  const floor = Number(/^\d{1,3}$/.test(text) ? text : text.match(/\b(?:(?:floor|patro)\s+|f)(\d{1,3})(?=\D|$)/i)?.[1]);
  return Number.isInteger(floor) && floor > 0 ? floor : null;
}

function plannedEncounterFloors(view) {
  const { docs = [], evenings = [] } = view?.gm?.prep ?? {};
  const byId = new Map(docs.map((d) => [d.id, d]));
  const all = new Map();
  const planned = new Map();
  function remember(floors, id, floor) {
    if (!id || !floor) return;
    if (!floors.has(id)) floors.set(id, new Set());
    floors.get(id).add(floor);
  }
  for (const doc of docs) {
    if (doc.type === 'adventure') {
      const floors = [...new Set(evenings.filter((e) => e.adventureId === doc.template).map((e) => asFloor(e.floor)).filter(Boolean))];
      const floor = floors.length === 1 ? floors[0] : floors.length ? null : asFloor(doc.title);
      for (const id of Object.values(doc.seedRefs?.encounters ?? {})) remember(all, id, floor);
      // Adventures installed before seedRefs used encounter references in their scene sections.
      for (const section of doc.sections ?? []) for (const item of section.items ?? []) {
        for (const ref of [item.ref, ...(item.links ?? [])]) if (ref?.kind === 'encounter') remember(all, ref.id, floor);
      }
    }
    if (!doc.evening?.sourceKey) continue;
    const seed = byId.get(doc.adventureId)?.template;
    const template = evenings.find((e) => e.adventureId === seed && e.key === doc.evening.sourceKey);
    if (template) for (const scene of doc.evening.scenes) remember(planned, scene.encounterId, asFloor(template.floor));
  }
  return new Map([...all, ...planned]);
}

function encounterRows(view) {
  const lib = libraryOf(view);
  const maps = new Map((Array.isArray(view?.maps) ? view.maps : []).map((m) => [m.id, m.name]));
  const planned = plannedEncounterFloors(view);
  return (view?.gm?.prepCards ?? []).filter((c) => c.kind === 'encounter').map((card) => {
    const raw = Array.isArray(card.payload?.mobs) ? card.payload.mobs : [];
    const mobs = raw.filter((m) => m && typeof m.sourceId === 'string').map((m) => {
      const mob = lib[m.kind || 'monster']?.find((e) => e.id === m.sourceId);
      return { name: mob?.name ?? m.sourceId, known: !!mob, floor: asFloor(mob?.floor), count: Number(m.count) || 1, hidden: m.hidden !== false };
    });
    const map = maps.get(card.payload?.mapId);
    const explicit = asFloor(card.payload?.floor);
    const named = asFloor(map) ?? asFloor(card.label);
    const inferred = mobs.map((m) => m.floor).filter(Boolean);
    const floors = explicit ? [explicit] : [...(planned.get(card.id) ?? (named ? [named] : new Set(inferred)))].sort((a, b) => a - b);
    return { card, mobs, map, floors, count: mobs.reduce((n, m) => n + m.count, 0),
      hidden: mobs.reduce((n, m) => m.hidden ? n + m.count : n, 0) };
  }).sort((a, b) => a.card.label.localeCompare(b.card.label));
}

const encounterText = (text) => String(text ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

export function createCombat({ act, send, getView, addPlayer = null, sfx = null, openSound = null, goLive = null, switchMapFight = null, currentMap = () => null }) {
  let view = null;
  let sig = '';
  const pref = { tab: 'monsters', publicRolls: false, q: '', locationId: '', ...loadPref() };
  const ui = {
    counts: {}, damageBy: {}, open: new Set(), editPhases: false, lastRoll: null, adhoc: { name: '', hp: 5, evade: 0, dr: 0, count: 1 },
    endMenu: false, special: null, rules: false, soundPop: false, displayOpen: false, loot: null, log: true, autoBusy: false,
    offered: null, // outcome the auto-end toast already offered (until the suggestion clears)
  };
  const setPref = (k, v) => { pref[k] = v; savePref(pref); };
  const el = h('div.combat.cbt');
  const battleMap = createBattleMap({ act, goLiveFight: goLive });
  const toastEl = h('div.cbt-endtoast', { role: 'status', 'aria-live': 'assertive', hidden: true });
  document.body.append(toastEl);

  const C = () => view?.combat || { active: false, round: 1, phaseIndex: 0, phases: ['Crawlers', 'Mobs'], combatants: [] };
  function startMap() {
    if (C().active) return null;
    const map = view?.maps?.find((m) => m.id === currentMap());
    return map?.tokens.some((t) => t.kind === 'mob' && !t.hidden && !t.down && (t.ref || t.sourceId)) ? map : null;
  }
  const reaction = () => view?.pack?.ruleset?.combat?.flow === 'reaction';
  const rxDraft = {};
  const lib = () => libraryOf(view);
  const libEntry = (m) => (m.sourceKind ? (lib()[m.sourceKind] || []).find((e) => e.id === m.sourceId) : null);
  const onTv = () => ['combat', 'finale'].includes(view?.scene?.kind) || (view?.scene?.kind === 'boss' && C().combatants.some((x) => x.type === 'mob' && x.sourceKind === 'boss' && x.sourceId === view?.scene?.data?.bossId));
  /** Art button: the picture opens the gallery. */
  const artBtn = (art, label, onclick) => h('button.cbt-artbtn', { type: 'button', title: label, 'aria-label': label, onclick }, art, h('span.cbt-artbtn-k', { 'aria-hidden': 'true' }, icon('edit', { size: 11 })));
  /** Library monster / boss: a pack entry gets a GM art pick (lib.art), a homebrew one is saved with the picture. */
  function pickLibArt(kind, e) {
    const isPack = (e.source || 'pack') === 'pack';
    openArtGallery(view, {
      title: `Art for ${e.name}`,
      sub: isPack ? 'Replaces its picture on the GM desk, the TV and every new combatant until you reset it.' : 'Saved with this homebrew entry.',
      current: e.image,
      allowClear: isPack ? !!e.artPick : true,
      clearLabel: isPack ? 'Back to the pack art' : 'No art (silhouette)',
      onPick: (u) => {
        if (isPack) return act({ t: 'lib.art', kind, id: e.id, image: u }, u ? `${e.name}: art set.` : `${e.name}: pack art restored.`);
        const entry = structuredClone(e);
        delete entry.artPick; delete entry.packImage;
        entry.image = u;
        return act({ t: 'lib.upsert', kind, entry }, `${e.name}: art saved.`);
      },
    });
  }
  /** A combatant already in the fight: this one only (combat.update). */
  function pickMobArt(m) {
    openArtGallery(view, {
      title: `Art for ${m.name}`,
      sub: 'This combatant only, for this fight. To change the monster for good, use its art button under Add to the fight.',
      current: m.image,
      group: m.sourceKind || null,
      initialSearch: libEntry(m)?.name || '',
      onPick: (u) => act({ t: 'combat.update', uid: m.uid, image: u }, `${m.name}: art changed.`),
    });
  }
  const redraw = () => { sig = ''; draw(); };
  const serverNow = () => Date.now() + (Number.isFinite(view?.scene?.now) ? view.scene.now - (view._at || Date.now()) : 0);

  /** The TV cinematic of the last auto run is still playing (ms left, 0 when done). */
  function playingLeft() {
    const la = C().lastAuto;
    if (!la?.startAt || la.undone) return 0;
    const n = (la.steps || []).filter((x) => !x.skipped).length;
    const slots = Math.max(0, ...(la.steps || []).map((x) => (Number.isInteger(x.slot) ? x.slot + 1 : 0)), n ? 1 : 0);
    const end = la.startAt + slots * (la.stepMs || 2800) + 300;
    return Math.max(0, end - serverNow());
  }

  /* ---------- header ---------- */

  const DEF = () => C().defenseLabel || 'Evade';
  const hasDr = () => (view?.pack?.ruleset?.combat?.dr ?? 'dr') !== null;
  const fixedRules = () => (C().rules?.family ?? 'crawler') !== 'crawler';

  /** Turn order + undo/redo of the last player roll (5e / PF2e fights, or turn order switched on). */
  function initPanel() {
    const c = C();
    const I = c.init;
    const undoN = (view.rolls || []).some((r) => r.vs && !r.void && r.playerId);
    const strip = initStrip(view, {
      gm: true,
      onOrder: (uids) => act({ t: 'combat.order', uids }),
      onTotal: (uid, total) => act({ t: 'combat.initiative', uid, total }),
      onTurn: (uid) => act({ t: 'combat.turnSet', uid }),
    });
    const rollChips = h('div.cbt-rollchips',
      h('button.btn.btn-sm', { type: 'button', disabled: !undoN, onclick: () => act({ t: 'roll.undoLast' }).then((r) => r?.result?.label && toast(`Undone: ${r.result.label}`)), title: 'Take back the last player roll that hit or damaged something' }, icon('undo', { size: 14 }), 'Undo roll'),
      h('button.btn.btn-sm.btn-quiet', { type: 'button', onclick: () => act({ t: 'roll.redoLast' }).then((r) => r?.result?.label && toast(`Back: ${r.result.label}`)), title: 'Bring back the last undone roll' }, 'Redo'));
    if (!c.active || !I?.on) return c.active ? h('section.panel.cbt-ini', h('div.sec-head', h('h2', 'Player rolls'), h('span.grow'), rollChips)) : null;
    return h('section.panel.cbt-ini',
      h('div.sec-head', h('h2', 'Turn order'), h('span.dim', I.manual ? 'Your order' : 'Highest first · drag to change'), h('span.grow'),
        (I.waiting || []).length ? h('button.btn.btn-sm', { type: 'button', onclick: () => act({ t: 'combat.initRoll' }, 'Rolled for everyone missing.'), title: 'Roll for everyone who has not rolled yet (crawlers use their sheet initiative)' }, icon('dice', { size: 14 }), `Roll missing (${I.waiting.length})`) : null,
        rollChips),
      strip);
  }

  function header() {
    const c = C();
    const map = startMap();
    const ph = c.phases || [];
    const last = c.phaseIndex >= ph.length - 1;
    const mobs = c.combatants.filter((x) => x.type === 'mob');
    const hidden = mobs.filter((m) => m.hidden && !m.down).length;
    const canAct = c.active && mobs.some((m) => !m.down && m.attacks?.length);
    const q = c.autoQueue;
    const left = playingLeft();
    const back = !c.active && view?.gm?.sceneBeforeFight && ['combat', 'finale'].includes(view?.scene?.kind) ? view.gm.sceneBeforeFight : null;
    const rx = !!c.rx; // reaction rounds (gm-reaction.js) replace phases + "Mobs act" (no d20 for mobs)
    const backBtn = back ? h('button.btn.btn-primary', { type: 'button', title: 'The TV goes back to what it showed before the fight', onclick: () => act({ t: 'scene.set', kind: back.kind, data: back.data }, 'TV is back.') }, icon('tv', { size: 14 }), `TV: back to ${back.kind === 'explore' ? (back.data?.location || 'the location') : back.kind}`) : null;
    return h('header.cbt-head', backBtn,
      h('div.cbt-title',
        h('h1', 'Combat'),
        c.rx ? null : c.active ? h('span.cbt-round', h('small', 'Round'), h('b', String(c.round))) : h('span.pill', 'Not started'),
        dangerBar(c.danger),
        h('span.grow'),
        displayControls(c),
        c.active && c.mapId && switchMapFight ? h('button.btn.btn-sm', { type: 'button', onclick: switchMapFight }, 'Map ⇄ Fight (M)') : null,
        soundButton(),
        // A labelled button, not a small icon (playtest 21 Nov): red "Go live on TV" until the fight is on the TV.
        h('button.btn.cbt-tvbtn', {
          type: 'button', class: onTv() ? 'btn cbt-tvbtn is-live' : 'btn btn-primary cbt-tvbtn', 'aria-pressed': String(onTv()),
          title: onTv() ? 'The fight is on the TV' : 'Go live: arena, or the boss screen when a boss is in the fight', 'aria-label': onTv() ? 'The fight is on the TV' : 'Put the fight on the TV',
          onclick: () => (goLive ? goLive() : act({ t: 'scene.set', kind: 'combat', data: {} }, 'On TV: the arena.')),
        }, icon('tv', { size: 18 }), onTv() ? 'Live on TV' : 'Go live on TV')),
      rx ? null : h('div.cbt-turn',
        c.init?.on ? h('span.cbt-now', c.phase ? `Now: ${c.phase}` : 'Waiting for initiative') : h('ol.cbt-phases', { 'aria-label': 'Phases' }, ph.map((p, i) => h('li', h('button', {
          type: 'button', 'aria-current': c.active && i === c.phaseIndex ? 'step' : null, disabled: !c.active,
          title: c.active ? `Jump to ${p}` : null,
          onclick: () => act({ t: 'combat.set', phaseIndex: i }),
        }, p)))),
        c.active && c.init?.on
          ? h('button.btn.btn-primary.cbt-next', { type: 'button', onclick: () => act({ t: 'combat.next' }), title: 'Next turn (N)' },
            c.init.turnUid || c.init.turnHidden ? 'Next turn' : 'Start round 1', icon('chevron', { size: 15 }), h('kbd', 'N'))
          : c.active
          ? h('button.btn.btn-primary.cbt-next', { type: 'button', onclick: () => act({ t: 'combat.next' }), title: 'Next phase (N)' },
            last ? `Round ${c.round + 1}` : `Next: ${ph[c.phaseIndex + 1]}`, icon('chevron', { size: 15 }), h('kbd', 'N'))
          : h('button.btn.cbt-next', { type: 'button', class: view.players?.length ? 'btn btn-primary cbt-next' : 'btn btn-quiet cbt-next', onclick: start }, icon('swords', { size: 15 }), 'Start combat'),
        map ? h('button.btn.btn-sm', { type: 'button', title: `Start combat on ${map.name} with its revealed mobs`,
          onclick: () => act({ t: 'map.toFight', id: map.id }, 'Combat started from the map.'),
        }, icon('map', { size: 14 }), 'Start with revealed map mobs') : null,
        c.init?.on || c.phasesVerified ? null : h('span.verify', unverifiedBadge('Phase names and order are not checked against the rulebook')),
        c.init?.on ? null : h('button.btn.btn-sm.btn-quiet', { type: 'button', 'aria-pressed': String(ui.editPhases), onclick: () => { ui.editPhases = !ui.editPhases; redraw(); } }, 'Phases')),
      c.active ? h('div.cbt-auto-bar',
        rx || c.autoPreview ? null : h('button.btn.btn-primary.cbt-step', { type: 'button', disabled: !canAct || ui.autoBusy, onclick: () => runAuto({ t: 'combat.autoStep' }), title: 'Resolve one mob attack' },
          icon('play', { size: 14 }), q ? `Next mob attack (${q.uids.length - q.done} left)` : 'Next mob attack'),
        rx || c.autoPreview ? null : h('button.btn.btn-quiet.cbt-act', { type: 'button', disabled: !canAct || ui.autoBusy, onclick: runAllAuto, title: 'Confirm before resolving all remaining mob attacks' }, icon('bolt', { size: 14 }), 'Resolve all…'),
        left > 0 ? h('button.btn.cbt-skip', { type: 'button', onclick: () => act({ t: 'combat.autoSkip' }), title: 'Jump the TV to the end of the cinematic' }, icon('skip', { size: 14 }), 'Skip') : null,
        c.lastAutoUndo ? h('button.btn.btn-quiet.cbt-undo', { type: 'button', onclick: undo, title: 'Undo the last automatic attack' }, icon('undo', { size: 14 }), 'Undo attack') : null,
        c.manualUndo ? h('button.btn.btn-sm.btn-quiet.cbt-undo-hand', { type: 'button', onclick: () => act({ t: 'combat.undo' }).then((r) => r?.result?.undone && toast(`Undone: ${r.result.undone}`)), title: `Take back: ${c.manualUndo.label} (Ctrl+Z)` }, icon('undo', { size: 14 }), `Undo: ${c.manualUndo.label}`) : null,
        encounterButton(),
        h('span.grow'),
        hidden ? h('button.btn.btn-sm.btn-quiet', { type: 'button', onclick: () => act({ t: 'combat.reveal', all: true }, `${hidden} revealed.`), title: 'Show every hidden mob on the TV and phones' }, icon('eye', { size: 14 }), `Reveal all (${hidden})`) : null,
        endButton()) : h('div.cbt-auto-bar', encounterButton(), c.combatants.length ? [h('span.grow'), endButton()] : null),
      c.autoPreview ? autoPreview(c.autoPreview) : null, ui.endMenu ? endMenu() : null,
    );
  }

  function displayControls(c) {
    const showThreat = c.settings?.showThreat === true;
    return h('details.cbt-display', { open: ui.displayOpen || null, ontoggle: (e) => { ui.displayOpen = e.currentTarget.open; } },
      h('summary.btn.btn-sm.btn-quiet', 'Display'),
      h('div.cbt-pop',
        h('label.chk', h('input', { type: 'checkbox', checked: showThreat, onchange: async (e) => {
          const input = e.currentTarget;
          if (!(await act({ t: 'combat.set', settings: { showThreat: input.checked } }))) input.checked = showThreat;
        } }), h('span', 'Show threat meter on TV'))));
  }

  /** Players who joined after the fight started (or were left out): one tap brings them in. */
  function lateJoin(c, crawlers) {
    if (!c.active) return null;
    const inFight = new Set(crawlers.map((x) => x.playerId));
    const out = (view.players || []).filter((p) => !inFight.has(p.id));
    if (!out.length) return null;
    return h('div.cbt-late', h('span.mini-l', 'Not in the fight'),
      out.map((p) => h('button.btn.btn-sm', { type: 'button', onclick: () => act({ t: 'combat.addCrawler', playerId: p.id }, `${p.name} joins the fight.`), title: `Add ${p.name} to this fight` }, icon('plus', { size: 13 }), p.name)));
  }

  function soundButton() {
    const on = sfx ? sfx.on : false;
    const btn = h('button.icon-btn.cbt-sound', {
      type: 'button', 'aria-expanded': String(ui.soundPop), 'aria-label': `Combat sounds ${on ? 'on' : 'off'}`, title: 'Combat sounds',
      class: on ? 'icon-btn cbt-sound on' : 'icon-btn cbt-sound',
      onclick: () => { ui.soundPop = !ui.soundPop; redraw(); },
    }, icon(on ? 'speaker' : 'mute', { size: 18 }));
    if (!ui.soundPop) return btn;
    return h('span.cbt-pop-anchor', btn, h('div.cbt-pop', { role: 'dialog', 'aria-label': 'Combat sounds' },
      h('label.chk', h('input', { type: 'checkbox', checked: on, disabled: !sfx, onchange: (e) => { if (sfx) sfx.on = e.target.checked; redraw(); } }), h('span', 'Play combat sounds here automatically')),
      h('p.hint', 'Swing, hit, miss, KO, mob killed, round start and endings, in step with the TV.'),
      openSound ? h('button.btn.btn-sm', { type: 'button', onclick: () => { ui.soundPop = false; openSound(); } }, icon('speaker', { size: 14 }), 'Sound panel') : null));
  }

  function endButton() {
    return h('button.btn.btn-sm.cbt-endbtn', { type: 'button', 'aria-expanded': String(ui.endMenu), onclick: () => { ui.endMenu = !ui.endMenu; ui.special = null; redraw(); } },
      icon('flag', { size: 14 }), 'End', icon('down', { size: 13 }));
  }

  function endMenu() {
    if (ui.special) {
      const t = h('input.inp', { value: ui.special.title, maxlength: 60, placeholder: 'Title, e.g. Dance-off', 'aria-label': 'Ending title', oninput: (e) => { ui.special.title = e.target.value; } });
      const x = h('textarea.inp', { rows: 3, maxlength: 400, placeholder: 'What happened (the TV types it out)', 'aria-label': 'Ending text', oninput: (e) => { ui.special.text = e.target.value; } });
      x.value = ui.special.text;
      setTimeout(() => t.focus(), 0);
      return h('div.panel.cbt-endmenu',
        h('h2', 'Special ending'), t, x,
        h('div.row-end', h('button.btn.btn-sm', { type: 'button', onclick: () => { ui.special = null; redraw(); } }, 'Back'),
          h('button.btn.btn-sm.btn-primary', { type: 'button', onclick: () => endWith('special', ui.special) }, 'End with this')));
    }
    return h('div.panel.cbt-endmenu', { role: 'menu' },
      h('div.cbt-endgrid', OUTCOMES.map((o) => h('button.cbt-endopt', {
        type: 'button', role: 'menuitem', 'data-outcome': o.id,
        onclick: () => (o.id === 'special' ? (ui.special = { title: '', text: '' }, redraw()) : endWith(o.id)),
      }, h('b', o.label), h('span', o.hint)))),
      h('div.row-end', h('button.btn.btn-sm.btn-quiet.danger', { type: 'button', onclick: end }, 'Clear without a finale')));
  }

  async function endWith(outcome, extra = {}) {
    hideToast();
    // A finale that contradicts the board is almost always a misclick: ask first.
    const cbs = C().combatants || [];
    const standing = cbs.filter((x) => x.type === 'mob' && !x.hidden && !x.down).length;
    const up = cbs.filter((x) => x.type === 'crawler' && !x.down).length;
    if (outcome === 'victory' && standing && !(await ask(`${standing} mob${standing === 1 ? ' is' : 's are'} still standing. Show Victory anyway?`, { ok: 'Victory' }))) return;
    if (outcome === 'defeat' && up && !(await ask(`${up} crawler${up === 1 ? ' is' : 's are'} still up. Show Party wiped anyway?`, { ok: 'Party wiped', danger: true }))) return;
    const a = { t: 'combat.end', outcome };
    if (extra.title?.trim()) a.title = extra.title.trim();
    if (extra.text?.trim()) a.text = extra.text.trim();
    const label = OUTCOMES.find((o) => o.id === outcome)?.label || outcome;
    if (await act(a, `${label}. The finale is on the TV.`)) { ui.endMenu = false; ui.special = null; redraw(); }
  }

  function phaseEditor() {
    const c = C();
    const inp = h('input.inp', { value: (c.phases || []).join(', '), 'aria-label': 'Phases in order, comma separated' });
    const ok = h('input', { type: 'checkbox', checked: !!c.phasesVerified });
    const save = async () => {
      const phases = inp.value.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 8);
      if (!phases.length) { inp.focus(); return; }
      if (await act({ t: 'combat.set', phases, phasesVerified: ok.checked }, 'Phases saved.')) { ui.editPhases = false; redraw(); }
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
    return h('div.panel.cbt-phase-edit',
      h('label.lbl', h('span.lbl-t', 'Phases in order, comma separated'), inp,
        h('span.lbl-hint', 'No initiative: each round runs these phases in order. The default is a guess until the rulebook says otherwise.')),
      h('label.chk', ok, h('span', 'Checked against the rulebook')),
      h('div.row-end', h('button.btn.btn-sm', { type: 'button', onclick: () => { ui.editPhases = false; redraw(); } }, 'Cancel'), h('button.btn.btn-sm.btn-primary', { type: 'button', onclick: save }, 'Save phases')));
  }

  function start() { return act({ t: 'combat.start' }, 'Combat started.'); }
  async function end() {
    const n = C().combatants.filter((x) => x.type === 'mob').length;
    if (n && !confirm(`End combat and clear ${n} mob${n === 1 ? '' : 's'} without a finale?`)) return;
    ui.endMenu = false;
    act({ t: 'combat.end' }, 'Combat over.');
  }

  /* ---------- auto mode ---------- */

  function sumUp(seq) {
    const hits = seq.filter((x) => x.hit).length;
    const downs = seq.filter((x) => x.down).map((x) => x.target);
    return `${hits} hit${hits === 1 ? '' : 's'}, ${seq.length - hits} miss${seq.length - hits === 1 ? '' : 'es'}${downs.length ? `. Down: ${downs.join(', ')}` : ''}`;
  }
  async function runAuto(action) {
    if (ui.autoBusy) return;
    ui.autoBusy = true;
    redraw();
    try {
      const { result } = await send(action);
      const seq = result.sequence || [];
      if (seq.length > 1) toast(`Mobs act: ${sumUp(seq.filter((x) => !x.skipped))}`, { ms: 4000 });
      else if (seq.length) {
        const [st] = seq;
        toast(st.skipped ? `${st.mob}: ${st.skipped}` : `${st.mob} → ${st.target}: ${st.hit ? `hit, ${st.damage} damage` : 'miss'}${result.left ? ` · ${result.left} left` : ''}`, { ms: 3500 });
      }
    } catch (err) { toast(err.message, { error: true }); }
    finally { ui.autoBusy = false; redraw(); }
  }

  async function runAllAuto() {
    if (await ask('Resolve all remaining mob attacks? The fight will pause before any dangerous hit.', { ok: 'Resolve all' })) {
      await runAuto({ t: 'combat.auto', confirmAll: true });
    }
  }

  function autoPreview({ id, danger, step }) {
    const risk = danger === 'death' ? 'would die' : danger === 'dying' ? 'would lose a Dying round' : 'would drop to zero health';
    const unit = step.slotValue ? 'slots' : 'HP';
    return h('section.panel.cbt-auto-preview', { 'aria-label': 'Automatic attack preview' },
      h('div.sec-head', h('h2', `${step.mob} · ${step.attack} → ${step.target}`), h('span.pill', `${step.target} ${risk}`)),
      h('p', `${step.crit ? 'Critical hit' : 'Hit'} · ${step.hpBefore} → ${step.hpAfter} ${unit} · ${step.damage} damage${step.slotValue ? ` (${step.damageAfterDr} HP after DR)` : ''}`),
      h('div.row-start',
        h('button.btn.btn-danger', { type: 'button', disabled: ui.autoBusy, onclick: () => runAuto({ t: 'combat.autoConfirm', previewId: id }) }, danger === 'death' ? 'Confirm fatal hit' : 'Confirm hit'),
        h('button.btn.btn-quiet', { type: 'button', disabled: ui.autoBusy, onclick: () => runAuto({ t: 'combat.autoCancel', previewId: id }) }, 'Dismiss attack')));
  }
  async function undo() {
    try {
      const r = await send({ t: 'combat.autoUndo' });
      toast(`Undone: ${r.result.restored.join(', ') || 'nothing changed'}.`);
    } catch (err) { toast(err.message, { error: true }); }
  }

  function stepLine(st) {
    if (st.skipped) return h('li.cbt-log-row.skip', h('b', st.mob), h('span.dim', ` ${st.skipped}`));
    const res = st.hit
      ? h('span.cbt-log-res.hit', st.crit ? 'CRIT ' : 'HIT ', st.damage ? `−${st.damage}` : '', st.down ? h('b.cbt-log-down', ' DOWN') : null)
      : h('span.cbt-log-res.miss', st.nat1 ? 'NAT 1' : 'MISS');
    return h('li.cbt-log-row', { class: `cbt-log-row${st.hit ? ' is-hit' : ''}${st.down ? ' is-down' : ''}` },
      h('span.cbt-log-who', h('b', st.mob), h('span.dim', ' → '), h('b', st.target)),
      h('span.cbt-log-math', { title: `${st.attack}: d20 ${st.d20}${st.toHit ? ` ${signed(st.toHit)}` : ''} = ${st.total} vs ${st.defenseLabel || DEF()} ${st.evade} (${st.rule})${st.hit && st.damageRoll != null ? `; damage ${st.damageRoll}${st.crit && st.damageRaw !== st.damageRoll ? ` ×2 = ${st.damageRaw}` : ''} − DR ${st.drValue}` : ''}` },
        `${st.d20}${st.toHit ? signed(st.toHit) : ''}=${st.total} vs ${st.evade}`),
      st.undone ? h('span.dim', 'Undone') : res,
      st.buffs?.length ? h('span.cbt-log-cond', st.buffs.join(', ')) : null);
  }

  function autoPanel() {
    const c = C();
    const la = c.lastAuto;
    const s = c.settings || {};
    const un = new Set(c.unverified || []);
    const rule = (k, label, ctl) => h('label.cbt-rule', h('span.cbt-rule-l', label, un.has(k) ? unverifiedBadge('Not checked against the rulebook yet') : null), ctl);
    const set = (patch, msg) => act({ t: 'combat.set', settings: patch }, msg);
    const chk = (k, label, hint) => h('label.chk.cbt-rule-chk', { title: hint || null }, h('input', { type: 'checkbox', checked: !!s[k], onchange: (e) => set({ [k]: e.target.checked }) }), h('span', label));
    const iniSel = h('label.cbt-rule', h('span.cbt-rule-l', 'Turn order'), select([{ value: '', label: 'As the rules say' }, { value: 'on', label: 'Initiative (turn order)' }, { value: 'off', label: 'Phases' }], s.initiative === true ? 'on' : s.initiative === false ? 'off' : '', { cls: 'inp-sm', label: 'Turn order', onChange: (v) => set({ initiative: v === 'on' ? true : v === 'off' ? false : null }, 'Applies from the next fight.') }));
    const rules = ui.rules && fixedRules() ? h('div.cbt-rules',
      h('p.hint', `${view.pack?.ruleset?.system?.label || 'These rules'}: hit when the roll meets ${DEF()}${C().rules?.degrees ? '; beat it by 10 for a critical' : '; natural 20 = critical (double dice)'}.`),
      iniSel,
      rule('stepMs', 'TV pace per mob', select([2000, 2800, 3400, 4000].map((ms) => ({ value: String(ms), label: `${(ms / 1000).toFixed(1)} s${ms === 2800 ? ' (default)' : ''}` })), String(s.stepMs ?? 2800), { cls: 'inp-sm', label: 'TV pace', onChange: (v) => set({ stepMs: Number(v) }) })),
      h('div.cbt-rule-chks',
        chk('public', 'Mob rolls on TV (Boss and Fight too)'),
        chk('groupInit', 'Same monsters share one initiative', 'Goblin ×4 rolls once and they sit together in the turn order (from the next fight)'),
        chk('includeHidden', 'Hidden mobs act too', 'The TV shows them as "something unseen"'),
        chk('finishDowned', 'Finish them: downed crawlers can be targeted'),
        chk('autoEnd', 'Offer victory / defeat by itself')))
      : ui.rules ? h('div.cbt-rules',
      iniSel,
      rule('hitRule', 'Hit when d20 + to hit', select([{ value: '>=', label: '≥ Evade (tie hits)' }, { value: '>', label: '> Evade (tie misses)' }], s.hitRule, { cls: 'inp-sm', label: 'Hit rule', onChange: (v) => set({ hitRule: v }) })),
      rule('evadeBase', 'Evade base', field(s.evadeBase ?? 0, { type: 'number', cls: 'inp-sm cbt-num', attrs: { min: 0, max: 30, 'aria-label': 'Added to every Evade' }, onCommit: (v) => set({ evadeBase: Math.max(0, Math.min(30, Math.round(v) || 0)) }) })),
      rule('drMin', 'Damage after DR at least', field(s.drMin ?? 1, { type: 'number', cls: 'inp-sm cbt-num', attrs: { min: 0, max: 5, 'aria-label': 'Minimum damage' }, onCommit: (v) => set({ drMin: Math.max(0, Math.min(5, Math.round(v) || 0)) }) })),
      rule('crit', 'Natural 20', select([{ value: 'double', label: 'Double damage' }, { value: 'none', label: 'Just a hit' }], s.crit, { cls: 'inp-sm', label: 'Natural 20 rule', onChange: (v) => set({ crit: v }) })),
      rule('stepMs', 'TV pace per mob', select([2000, 2800, 3400, 4000].map((ms) => ({ value: String(ms), label: `${(ms / 1000).toFixed(1)} s${ms === 2800 ? ' (default)' : ''}` })), String(s.stepMs ?? 2800), { cls: 'inp-sm', label: 'TV pace', onChange: (v) => set({ stepMs: Number(v) }) })),
      h('div.cbt-rule-chks',
        chk('public', 'Mob rolls on TV (Boss and Fight too)'),
        chk('groupInit', 'Same monsters share one initiative', 'Goblin ×4 rolls once and they sit together in the turn order (from the next fight)'),
        chk('includeHidden', 'Hidden mobs act too', 'The TV shows them as "something unseen"'),
        chk('finishDowned', 'Finish them: downed crawlers can be targeted'),
        chk('autoEnd', 'Offer victory / defeat by itself'))) : null;
    return h('section.panel.cbt-autopanel',
      h('div.sec-head', h('h2', 'Mob phase'),
        h('span.grow'),
        h('button.btn.btn-sm.btn-quiet', { type: 'button', 'aria-expanded': String(ui.rules), onclick: () => { ui.rules = !ui.rules; redraw(); } }, icon('gear', { size: 14 }), 'Rules')),
      rules,
      la ? h('div.cbt-log',
        h('p.cbt-log-head', la.undone ? h('span.pill', 'Undone') : null, `Last run: ${la.steps.length} mob${la.steps.length === 1 ? '' : 's'}`),
        h('ol.cbt-log-list', la.steps.map(stepLine)))
        : h('p.hint', `Next mob attack picks a target, rolls d20 + to hit against ${DEF()} and applies a safe hit to the sheet.`));
  }

  /* ---------- shared bits ---------- */

  function hpSlots(cur, max, onSet, label) {
    if (max > 30) {
      return h('div.cbt-bar', { title: `${label}: ${cur} / ${max}` }, h('div.cbt-bar-fill', { style: { width: `${max ? (cur / max) * 100 : 0}%` } }));
    }
    const low = max > 0 && cur / max <= 0.3;
    return h('div.slots.cbt-slots', { style: { '--n': String(Math.max(1, max)) } },
      Array.from({ length: max }, (_, i) => h('button.slot', {
        type: 'button', class: i < cur ? `slot on${low ? ' low' : ''}` : 'slot',
        'aria-label': `Set ${label} to ${i + 1}`, title: `${i + 1}`,
        onclick: () => onSet(i + 1 === cur ? i : i + 1),
      })));
  }

  /** Quick −1 / +1 always; −2 −3 and a typed amount on wide screens or in the open line. */
  function quick(x, wide) {
    const credit = () => ui.damageBy[x.uid] ? { by: ui.damageBy[x.uid] } : {};
    const dmg = (n) => act({ t: 'combat.damage', uid: x.uid, amount: n, ...credit() });
    const custom = h('input.inp.inp-sm.cbt-amt', { type: 'number', min: 1, max: 999, placeholder: 'HP', title: `Enter rolled HP before DR${x.slotValue ? `. Shift+Enter restores whole slots (${x.slotValue} HP each).` : '. Shift+Enter heals.'}`, 'aria-label': `Damage amount for ${x.name} (Shift+Enter heals)`, inputmode: 'numeric' });
    custom.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const n = Math.round(Number(custom.value));
      // Typed number = the rolled damage: the target's DR comes off on the server (Shift+Enter heals exactly).
      if (n >= 1) {
        custom.value = '';
        custom.blur();
        const ack = await (e.shiftKey
          ? act({ t: 'combat.heal', uid: x.uid, amount: Math.min(999, n) })
          : act({ t: 'combat.damage', uid: x.uid, amount: Math.min(999, n), dr: true, ...credit() }));
        const r = ack?.result;
        if (r?.belowSlot) toast(`${r.rolled} HP after DR. One slot requires ${r.slotValue} HP.`);
      }
    });
    return h('div.cbt-dmg', { class: wide ? 'cbt-dmg wide' : 'cbt-dmg' },
      h('button.btn.btn-sm.cbt-hit', { type: 'button', disabled: x.hp <= 0, onclick: () => dmg(1), 'aria-label': `1 damage to ${x.name}` }, '−1'),
      [2, 3].map((n) => h('button.btn.btn-sm.cbt-hit.cbt-more-dmg', { type: 'button', disabled: x.hp <= 0, onclick: () => dmg(n), 'aria-label': `${n} damage to ${x.name}` }, `−${n}`)),
      h('button.btn.btn-sm.cbt-heal', { type: 'button', disabled: x.hp >= x.hpMax, onclick: () => act({ t: 'combat.heal', uid: x.uid, amount: 1 }), 'aria-label': `Heal ${x.name} 1` }, '+1'),
      custom,
      h('button.btn.btn-sm.cbt-heal', { type: 'button', title: 'Heal the typed amount', 'aria-label': `Heal ${x.name} by the typed amount`, onclick: () => { const n = Math.round(Number(custom.value)); if (n >= 1) { act({ t: 'combat.heal', uid: x.uid, amount: Math.min(999, n) }, `${x.name} +${n}`); custom.value = ''; } else custom.focus(); } }, '+ heal'),
      x.type === 'mob' ? h('button.icon-btn.cbt-rm', { type: 'button', title: 'Remove from the fight', 'aria-label': `Remove ${x.name}`, onclick: () => act({ t: 'combat.remove', uid: x.uid }, `${x.name} removed.`) }, icon('x', { size: 15 })) : null);
  }

  function isInjury(buffId) {
    const injuries = view.pack?.ruleset?.combat?.injuries;
    return !!buffId && !!injuries && [injuries.minor, injuries.major, injuries.minorLong, injuries.majorLong].includes(buffId);
  }

  function injuryRows(x, applied) {
    const pending = x.pendingInjuries ?? [];
    const injuries = applied.filter((b) => isInjury(b.buffId));
    if (!pending.length && !injuries.length) return null;
    const row = (name, description, timing, remove) => h('li.cc-injury',
      h('div', h('b', name), h('small.dim', timing), h('p', description)),
      h('button.icon-btn.cond-x', { type: 'button', title: `Remove ${name.toLowerCase()}`, 'aria-label': `Remove ${name.toLowerCase()} from ${x.name}: ${description}`, onclick: () => act(remove) }, icon('x', { size: 14 })));
    return h('ul.cc-injuries',
      pending.map((i) => row(i.severity === 'major' ? 'Major injury' : 'Minor injury', i.desc || 'No description recorded.', 'After combat',
        { t: 'combat.injury.remove', uid: x.uid, injuryId: i.id })),
      injuries.map((b) => row(b.name, b.desc || 'No description recorded.', 'Active', { t: 'buff.remove', playerId: x.playerId, uid: b.uid })));
  }

  function conditions(x) {
    const buffs = lib().buff || [];
    const have = new Set(x.conditions.map((k) => k.id || k.name.toLowerCase()));
    const chips = x.conditions.filter((k) => x.type !== 'crawler' || !isInjury(k.id)).map((k) => {
      const def = k.id ? buffs.find((b) => b.id === k.id) : null;
      const neg = (def?.tags || []).includes('debuff');
      return h('span.cond', { class: neg ? 'cond neg' : 'cond', title: `${k.desc || def?.desc || k.name}${k.rounds ? `\n${k.rounds} round${k.rounds === 1 ? '' : 's'} left` : ''}` },
        k.name, k.rounds ? h('b.cond-r', { 'aria-label': `${k.rounds} rounds left` }, String(k.rounds)) : null,
        h('button.cond-x', { type: 'button', 'aria-label': `Remove ${k.name} from ${x.name}`, onclick: () => act({ t: 'combat.condition', uid: x.uid, ...(k.id ? { buffId: k.id } : { name: k.name }), on: false }) }, icon('x', { size: 11 })));
    });
    const opts = buffs.filter((b) => !have.has(b.id)).sort((a, b) => a.name.localeCompare(b.name));
    // How long the next condition lasts: empty = until removed; it counts down at each new round.
    const rounds = () => { const n = Math.round(Number(ui.condRounds) || 0); return n >= 1 && n <= 99 ? { rounds: n } : {}; };
    const dur = h('input.inp.inp-sm.cbt-cond-r', { type: 'number', min: 1, max: 99, placeholder: '∞', value: ui.condRounds || '', title: 'Rounds (empty = until removed)', 'aria-label': 'Rounds the condition lasts', oninput: (e) => { ui.condRounds = e.target.value; } });
    const add = select([{ value: '', label: '+ Condition' }, ...opts.map((b) => ({ value: b.id, label: b.name })), { value: '__custom', label: 'Other…' }], '', {
      cls: 'inp-sm cbt-addcond', label: `Add a condition to ${x.name}`,
      onChange: (v) => {
        if (!v) return;
        if (v === '__custom') {
          const name = prompt('Condition name')?.trim();
          if (name) act({ t: 'combat.condition', uid: x.uid, name: name.slice(0, 40), on: true, ...rounds() });
          else redraw();
          return;
        }
        act({ t: 'combat.condition', uid: x.uid, buffId: v, on: true, ...rounds() });
      },
    });
    return h('div.cbt-conds', chips, add, h('label.cbt-cond-rl', dur, h('span.dim', 'rounds')));
  }

  /* ---------- cards ---------- */

  const chev = (open) => h('span.cbt-chev', { class: open ? 'cbt-chev open' : 'cbt-chev', 'aria-hidden': 'true' }, icon('down', { size: 14 }));
  function toggle(uid) { if (ui.open.has(uid)) ui.open.delete(uid); else ui.open.add(uid); redraw(); }

  function aggroDots(x) {
    return h('span.cbt-aggro', { title: `Aggro ${x.aggro}: how often mobs on Auto pick ${x.name}` },
      Array.from({ length: 5 }, (_, i) => h('i', { class: i < Math.ceil((x.aggro ?? 3) / 9 * 5) ? 'on' : '' })));
  }

  function crawlerCard(x) {
    const p = (view.gm?.playersFull || []).find((y) => y.id === x.playerId);
    const open = ui.open.has(x.uid);
    let ev = null; let dr = null; let evDef = null; let drDef = null;
    if (p) {
      const M = sheetModel(view, p);
      const cr = M.rs.combat || {};
      evDef = (cr.defense && M.rs.derived.find((d) => d.id === cr.defense)) || M.rs.derived.find((d) => /evade|defen/i.test(d.id + d.label)) || M.rs.derived.find((d) => d.roll) || M.rs.derived[0];
      drDef = cr.dr === null ? null : (cr.dr && M.rs.derived.find((d) => d.id === cr.dr)) || M.rs.derived.find((d) => d !== evDef && /(^|[^a-z])dr($|[^a-z])|resist|armou?r/i.test(`${d.id} ${d.label}`));
      ev = evDef ? M.computed.derived?.[evDef.id] : null;
      dr = drDef ? M.computed.derived?.[drDef.id] : null;
    }
    const numEl = (b, def, short) => {
      const n = h('b.num', { tabindex: '0' }, `${short} ${b?.value ?? '—'}`);
      if (b) explain(n, () => whyContent(b, { title: def?.label }));
      return n;
    };
    const setHp = (v) => (v < x.hp ? act({ t: 'combat.damage', uid: x.uid, amount: x.hp - v }) : v > x.hp ? act({ t: 'combat.heal', uid: x.uid, amount: v - x.hp }) : null);
    const status = x.dead ? h('span.cbt-dead', icon('skull', { size: 12 }), 'Dead') : x.dying != null ? h('span.cbt-dead', { title: 'Dying: rounds left; −1 each clean up and each hit; heal to save' }, icon('skull', { size: 12 }), `Dying · ${x.dying}`) : x.down ? h('span.cbt-dead', icon('skull', { size: 12 }), 'Down') : x.slotValue ? `${Math.round(100 * x.hp / (x.hpMax || 1))}% · ${x.slotValue} HP/slot` : `${x.hp} / ${x.hpMax} HP`;
    return h('li.cc.cc-crawler', { class: `cc cc-crawler${x.down ? ' down' : ''}${x.noTarget ? ' notarget' : ''}`, 'data-uid': x.uid, style: { '--pc': x.color || 'var(--c-accent)' } },
      h('div.cc-who', avatar(x.name, { color: x.color, size: 36, src: p?.sheet?.portrait || null }),
        h('div.cc-nm', h('b', x.name), h('span.dim', status))),
      h('div.cc-hp', hpSlots(x.hp, x.hpMax, setHp, x.name)),
      quick(x, true),
      h('button.cc-sub', { type: 'button', 'aria-expanded': String(open), onclick: () => toggle(x.uid) },
        h('span.cc-stat', `${DEF() === 'Evade' ? 'Ev' : DEF()} ${ev?.value ?? '—'}`),
        drDef ? h('span.cc-stat', `DR ${dr?.value ?? '—'}`) : null,
        x.noTarget ? h('span.cc-flag', 'Not targeted') : aggroDots(x),
        x.conditions.length ? h('span.cc-conds', { title: x.conditions.map((k) => k.desc || k.name).join('\n') }, x.conditions.map((k) => k.name).join(', ')) : null,
        chev(open)),
      open ? h('div.cc-more',
        h('div.cc-more-dmg', h('span.mini-l', 'Damage / heal'), quick(x, true)),
        x.slotValue ? h('p.dim', `${x.hp} / ${x.hpMax} slots. Each slot represents ${x.slotValue} HP. A hit below that after DR costs no slots. Extra damage below the next slot is discarded.`) : null,
        (view.pack?.ruleset?.combat?.injuries && C().active) ? h('div.cc-more-row',
          ['minor', 'major'].map((severity) => h('button.btn.btn-sm', { type: 'button', onclick: () => act({ t: 'combat.injury', uid: x.uid, severity }) },
            severity === 'minor' ? 'Minor injury' : 'Major injury'))) : null,
        h('div.cc-more-row',
          numEl(ev, evDef, DEF()), drDef ? numEl(dr, drDef, 'DR') : null,
          h('span.grow'),
          h('span.cc-ctl', h('span.mini-l', 'Aggro'),
            h('button.icon-btn', { type: 'button', 'aria-label': `Lower ${x.name}'s aggro`, disabled: x.aggro <= 1, onclick: () => act({ t: 'combat.target', uid: x.uid, aggro: x.aggro - 1 }) }, icon('down', { size: 14 })),
            h('b.cc-aggro-n', String(x.aggro ?? 3)),
            h('button.icon-btn', { type: 'button', 'aria-label': `Raise ${x.name}'s aggro`, disabled: x.aggro >= 9, onclick: () => act({ t: 'combat.target', uid: x.uid, aggro: x.aggro + 1 }) }, icon('up', { size: 14 }))),
          h('label.chk.cbt-target-exclusion', { title: 'Hidden, playing dead, out of reach: mobs never pick this crawler by themselves' }, h('input', { type: 'checkbox', checked: !!x.noTarget, onchange: (e) => act({ t: 'combat.target', uid: x.uid, noTarget: e.target.checked }) }), h('span', "Don't target"))),
        injuryRows(x, p?.sheet?.buffs ?? []),
        conditions(x)) : injuryRows(x, []),
    );
  }

  function chooseAttack(uid, attackIndex) {
    if (C().rx && C().rx.step !== 'declare') return;
    Object.assign(rxDraft, { mob: uid, atk: attackIndex, target: '', round: C().rx?.round ?? 1 });
    redraw();
    el.querySelector('.rx-add select[aria-label="Target"]')?.focus();
  }

  async function mobRoll(m, i) {
    const atk = m.attacks[i];
    try {
      const r = await send({ t: 'combat.mobRoll', uid: m.uid, attackIndex: i, public: C().settings?.public !== false });
      const res = r?.result || {};
      ui.lastRoll = { fightId: C().id, name: m.name, attack: atk, ...res };
      const nat = res.nat20 ? ' (natural 20!)' : res.nat1 ? ' (natural 1)' : '';
      toast(`${m.name}, ${atk.name}: ${res.total} to hit${nat}${res.damage != null ? `, ${res.damage} damage` : ''}${C().settings?.public !== false ? '' : ' (secret)'}`, { ms: 5000 });
      redraw();
    } catch (err) { toast(err.message, { error: true }); }
  }

  function mobCard(m) {
    const e = libEntry(m);
    const open = ui.open.has(m.uid);
    const crawlers = C().combatants.filter((x) => x.type === 'crawler');
    const setHp = (v) => act({ t: 'combat.update', uid: m.uid, hp: v });
    const focusName = m.focus ? crawlers.find((x) => x.uid === m.focus)?.name : null;
    const modeLabel = m.targetMode === 'focus' && focusName ? `→ ${focusName}` : m.targetMode === 'spread' ? 'Spread' : 'Auto';
    const more = open ? h('div.cc-more',
      h('div.cc-more-dmg', h('span.mini-l', 'Damage / heal'), quick(m, true)),
      h('div.cc-block',
        h('span.mini-l', 'Attacks'),
        m.attacks.length ? h('div.cbt-atks', m.attacks.map((a, i) => h('button.btn.btn-sm.cbt-atk', {
          type: 'button', disabled: m.down || (reaction() && C().rx?.step !== 'declare'), onclick: () => reaction() ? chooseAttack(m.uid, i) : mobRoll(m, i),
          title: reaction() ? `Choose ${a.name}, then set its target in the round controls` : `Roll ${a.name}: d20${a.toHit ? signed(a.toHit) : ''}${a.damage && a.damage !== '0' ? `, ${a.damage} damage` : ''}${a.effects ? `. ${a.effects}` : ''}`,
        }, icon(reaction() ? 'target' : 'dice', { size: 13 }), h('span', a.name), h('small', reaction() ? `${a.damage || '0'} dmg` : `${signed(a.toHit)}${a.damage && a.damage !== '0' ? ` · ${a.damage}` : ''}`), a.buffs?.length ? h('small.cbt-atk-buff', a.buffs.join(', ')) : null))) : h('span.dim', 'No attacks.'),
        m.attacks.length > 1 ? h('div.seg.seg-sm.cbt-amode', { role: 'radiogroup', 'aria-label': 'Which attack in auto mode' },
          [['first', 'First'], ['random', 'Random']].map(([v, l]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(m.attackMode === v), 'aria-pressed': String(m.attackMode === v), onclick: () => act({ t: 'combat.target', uid: m.uid, attackMode: v }) }, l))) : null),
      h('div.cc-block',
        h('span.mini-l', 'Targets'),
        h('div.cbt-tmode',
          h('div.seg.seg-sm', { role: 'radiogroup', 'aria-label': `${m.name} target mode` },
            MODES.map(([v, l]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(m.targetMode === v), 'aria-pressed': String(m.targetMode === v),
              onclick: () => (v === 'focus' && !m.focus && crawlers[0] ? act({ t: 'combat.target', uid: m.uid, focus: crawlers.find((x) => !x.down)?.uid || crawlers[0].uid }) : act({ t: 'combat.target', uid: m.uid, targetMode: v })) }, l))),
          m.targetMode === 'focus' ? select(crawlers.map((x) => ({ value: x.uid, label: x.name })), m.focus || '', { cls: 'inp-sm', label: 'Focus target', onChange: (v) => act({ t: 'combat.target', uid: m.uid, focus: v }) }) : null)),
      h('div.cc-block', h('span.mini-l', 'Conditions'), conditions(m)),
      hasStatBlock(e) ? statBlock({ ...e, evade: m.evade, dr: m.dr, attacks: m.attacks }, getView()?.pack?.ruleset?.combat || {}, getView()?.gm?.origins) : null,
      e?.tactics || e?.notes || e?.lootHint || m.attacks.some((a) => a.effects) ? h('div.cbt-info',
        e?.tactics ? h('p', h('b', 'Tactics. '), e.tactics) : null,
        e?.notes ? h('p', h('b', 'Notes. '), e.notes) : null,
        e?.lootHint ? h('p', h('b', 'Loot. '), e.lootHint) : null,
        m.attacks.filter((a) => a.effects).map((a) => h('p', h('b', `${a.name}. `), a.effects))) : null,
      h('div.cbt-info-row',
        h('label.cbt-mini', h('span.mini-l', 'Name'), field(m.name, { cls: 'inp-sm', attrs: { 'aria-label': 'Name', maxlength: 80 }, onCommit: (v) => v.trim() && act({ t: 'combat.update', uid: m.uid, name: v.trim() }) })),
        h('label.cbt-mini', h('span.mini-l', m.slotValue ? 'Max slots' : 'Max HP'), field(m.hpMax, { type: 'number', cls: 'inp-sm cbt-num', attrs: { min: 1, max: 999 }, onCommit: (v) => act({ t: 'combat.update', uid: m.uid, hpMax: Math.max(1, Math.min(999, Math.round(v) || 1)) }) })),
        h('label.cbt-mini', h('span.mini-l', DEF()), field(m.evade, { type: 'number', cls: 'inp-sm cbt-num', attrs: { min: -99, max: 99 }, onCommit: (v) => act({ t: 'combat.update', uid: m.uid, evade: Math.round(v) || 0 }) })),
        hasDr() ? h('label.cbt-mini', h('span.mini-l', 'DR'), field(m.dr, { type: 'number', cls: 'inp-sm cbt-num', attrs: { min: -99, max: 99 }, onCommit: (v) => act({ t: 'combat.update', uid: m.uid, dr: Math.round(v) || 0 }) })) : null),
      select([{ value: '', label: 'Choose who dealt the damage' }, ...(view.players ?? []).map((p) => ({ value: p.id, label: `Damage by ${p.name}` }))], ui.damageBy[m.uid] || '', {
        cls: 'inp-sm', label: 'Damage credit', onChange: (v) => { ui.damageBy[m.uid] = v; },
      }),
      field(m.notes, { cls: 'inp-sm', placeholder: 'Notes for this one (GM only)', attrs: { maxlength: 500, 'aria-label': `Notes for ${m.name}` }, onCommit: (v) => act({ t: 'combat.update', uid: m.uid, notes: v }) }),
      e?.moments?.length ? h('div.row-start.cbt-moments', h('span.mini-l', 'Moments'), ...e.moments.map((mo) => h('button.btn.btn-sm.btn-quiet', { type: 'button', title: `${mo.sounds?.join(', ') || ''}${mo.text ? ` · says: ${mo.text}` : ''}${mo.on ? ` · auto on ${mo.on} (${Math.round(mo.chance * 100)} %)` : ''}`, onclick: () => { window.__cues?.moment(e, mo); if (mo.text) send?.({ t: 'announce', text: mo.text }); } }, icon('speaker', { size: 13 }), mo.label))) : null,
      h('div.row-end',
        m.sourceKind === 'monster' && e?.intro ? h('button.btn.btn-sm.btn-quiet', { type: 'button', title: 'The System introduces it again (plays by itself the first time it appears)', onclick: () => act({ t: 'voice.intro', kind: 'monster', id: m.sourceId }, `Intro: ${e.name}.`) }, icon('speaker', { size: 14 }), 'Intro') : null,
        h('button.btn.btn-sm.btn-quiet.danger', { type: 'button', onclick: () => act({ t: 'combat.remove', uid: m.uid }, `${m.name} removed.`) }, icon('trash', { size: 14 }), 'Remove'))) : null;
    return h('li.cc.cc-mob', { class: `cc cc-mob${m.down ? ' down' : ''}${m.hidden ? ' is-hidden' : ''}${m.sourceKind === 'boss' ? ' is-boss' : ''}`, 'data-uid': m.uid },
      h('div.cc-who',
        artBtn(entryArt({ name: m.name, image: m.image }, { cls: 'cbt-art' }), `Change the art of ${m.name}`, () => pickMobArt(m)),
        h('div.cc-nm', h('b', m.name), originBadge(e, getView()?.gm?.origins),
          h('span.dim', { title: m.slotValue ? `${m.hp} of ${m.hpMax} health slots` : null }, `${m.hp}/${m.hpMax} ${m.slotValue ? `· ${m.slotValue} HP/slot` : 'HP'}`, m.sourceKind === 'boss' ? h('span.pill.pill-on', m.linked ? 'Boss · on TV' : 'Boss') : null, m.hidden ? h('span.pill', 'Hidden') : null)),
        h('button.icon-btn.cbt-eye', {
          type: 'button', 'aria-pressed': String(!m.hidden), class: m.hidden ? 'icon-btn cbt-eye' : 'icon-btn cbt-eye on',
          title: m.hidden ? 'Hidden: GM only. Tap to reveal on the TV and phones' : 'Revealed. Tap to hide again',
          'aria-label': m.hidden ? `Reveal ${m.name}` : `Hide ${m.name}`,
          onclick: () => act({ t: 'combat.reveal', uid: m.uid, on: m.hidden }),
        }, icon(m.hidden ? 'eyeOff' : 'eye', { size: 16 }))),
      h('div.cc-hp', hpSlots(m.hp, m.hpMax, setHp, m.name)),
      quick(m, true),
      h('button.cc-sub', { type: 'button', 'aria-expanded': String(open), onclick: () => toggle(m.uid) },
        h('span.cc-stat', `${DEF() === 'Evade' ? 'Ev' : DEF()} ${m.evade}`), hasDr() ? h('span.cc-stat', `DR ${m.dr}`) : null,
        m.attacks[0] ? h('span.cc-atk', icon('swords', { size: 12 }), m.attacks.length > 1 ? `${m.attacks.length} attacks` : m.attacks[0].name) : null,
        h('span.cc-mode', { class: `cc-mode m-${m.targetMode}` }, icon('target', { size: 12 }), modeLabel),
        m.conditions.length ? h('span.cc-conds', m.conditions.map((k) => k.name).join(', ')) : null,
        chev(open)),
      more,
    );
  }

  function fallenRow(m) {
    return h('li.cbt-fallen-row',
      entryArt({ name: m.name, image: m.image }, { cls: 'cbt-art sm', lit: false }),
      h('s', m.name),
      h('span.grow'),
      looted(m.uid) ? h('span.dim.cbt-looted', 'Looted') : h('button.btn.btn-sm', { type: 'button', title: 'Drop its loot (library list) on the TV', onclick: () => act({ t: 'loot.corpse', uid: m.uid }, `${m.name} dropped its loot.`) }, icon('gift', { size: 13 }), 'Loot'),
      h('button.btn.btn-sm.btn-quiet', { type: 'button', onclick: () => act({ t: 'combat.heal', uid: m.uid, amount: 1 }, `${m.name} is back up.`), title: 'Back to 1 HP' }, '+1'),
      h('button.icon-btn', { type: 'button', 'aria-label': `Remove ${m.name}`, onclick: () => act({ t: 'combat.remove', uid: m.uid }) }, icon('trash', { size: 14 })));
  }

  /* ---------- loot from the dead (loot.js) ---------- */

  const drops = () => view?.gm?.drops || [];
  const looted = (uid) => drops().some((d) => d.from.uid === uid);
  /** Bodies to loot (downed mobs + crawlers) and the piles to hand out, item by item, to a crawler. */
  function lootPanel() {
    const ds = drops();
    const rules = view?.pack?.ruleset;
    const gold = rules?.loot?.corpseGold?.[view?.crawlers?.floor];
    const bodies = (C().combatants || []).filter((x) => x.down && !looted(x.uid) &&
      (x.type === 'crawler' ? (x.dead || !rules?.combat?.dyingRounds)
        : libEntry(x)?.lootItems?.length || (gold && x.sourceKind !== 'boss' && x.role !== 'boss')));
    if (!ds.length && !bodies.length) return null;
    const ps = view?.players || [];
    const name = (id) => ps.find((p) => p.id === id)?.name || '?';
    return h('section.panel.cbt-lootp',
      h('div.sec-head', h('h2', 'Loot'), h('span.dim', 'Confirm the killer or choose a crawler')),
      bodies.length ? h('div.cbt-bodies', bodies.map((x) => h('button.btn.btn-sm', {
        type: 'button',
        title: x.type === 'mob' ? 'Show its loot on the TV' : 'Everything they carried falls on the TV',
        onclick: () => x.killedBy && ps.some((p) => p.id === x.killedBy)
          ? act({ t: 'loot.confirm', uid: x.uid }, `Loot → ${name(x.killedBy)}.`)
          : act({ t: 'loot.corpse', uid: x.uid }, `${x.name} dropped its loot.`),
      }, icon('gift', { size: 13 }), x.killedBy && ps.some((p) => p.id === x.killedBy) ? `Confirm ${x.name} → ${name(x.killedBy)}` : `Loot ${x.name}`))) : null,
      [...ds].reverse().map((d) => {
        const left = d.items.filter((it) => !it.takenBy).length;
        return h('div.cbt-drop',
          h('div.cbt-drop-head', h('b', d.from.name), h('span.dim', left ? `${left} left` : 'all taken'), h('span.grow'),
            left && ps.some((p) => p.id === d.suggestedFor) ? h('button.btn.btn-sm.btn-primary', { type: 'button', onclick: () => act({ t: 'loot.confirm', dropId: d.id }, `Loot → ${name(d.suggestedFor)}.`) }, `Confirm → ${name(d.suggestedFor)}`) : null,
            h('button.icon-btn', { type: 'button', title: 'Forget this pile', 'aria-label': `Forget the pile of ${d.from.name}`, onclick: () => act({ t: 'loot.clear', dropId: d.id }) }, icon('x', { size: 14 }))),
          h('ul.cbt-drop-items', d.items.map((it) => h('li', { class: it.takenBy ? 'taken' : '' },
            itemArt(it, 'cbt-drop-art'),
            h('span.cbt-drop-nm', it.name, it.qty > 1 ? h('span.dim', ` ×${it.qty}`) : null),
            it.takenBy ? h('span.dim', `→ ${name(it.takenBy)}`)
              : h('span.cbt-drop-to', ps.filter((p) => p.id !== d.from.playerId).map((p) => h('button.btn.btn-sm.btn-quiet', {
                type: 'button', title: `Give ${it.name} to ${p.name}`,
                onclick: () => act({ t: 'loot.take', dropId: d.id, key: it.key, playerId: p.id }, `${p.name} takes ${it.name}.`),
              }, p.name)))))));
      }));
  }

  /* ---------- saved encounters (prep cards of kind "encounter") ---------- */

  async function saveEncounter() {
    const by = new Map();
    for (const m of C().combatants.filter((x) => x.type === 'mob' && x.sourceId)) {
      const k = `${m.sourceKind}:${m.sourceId}`;
      by.set(k, { kind: m.sourceKind, sourceId: m.sourceId, count: (by.get(k)?.count || 0) + 1 });
    }
    const mobs = [...by.values()].slice(0, 20);
    const names = mobs.map((m) => `${m.count > 1 ? `${m.count}× ` : ''}${(lib()[m.kind] || []).find((e) => e.id === m.sourceId)?.name || m.sourceId}`);
    const label = prompt('Name this encounter', names.slice(0, 2).join(' + '))?.trim();
    if (!label) return;
    act({ t: 'enc.save', label: label.slice(0, 80), mobs, mapId: C().mapId, items: C().victoryItems ?? [] }, `Saved "${label}". Find it under Add encounter.`);
  }

  function encounterButton() {
    return h('button.btn.btn-sm.btn-quiet.cbt-add-encounter', { type: 'button', onclick: openEncounters }, icon('plus', { size: 14 }), 'Add encounter…');
  }

  function openEncounters() {
    const latest = () => getView?.() ?? view;
    let rows = encounterRows(latest());
    let signature = JSON.stringify(rows);
    const removed = new Set();
    let busy = false;
    let drawer;
    const search = h('input.inp', { type: 'search', 'aria-label': 'Search encounters', placeholder: 'Encounter or mob name', oninput: redraw });
    const floor = h('select.inp', { 'aria-label': 'Encounter floor', onchange: redraw });
    const list = h('div.cbt-encounter-results');
    function renderFloors() {
      const selected = floor.value;
      const numbers = [...new Set(rows.flatMap((row) => row.floors))].sort((a, b) => a - b);
      floor.replaceChildren(h('option', { value: '' }, 'All floors'), ...numbers.map((n) => h('option', { value: String(n) }, `Floor ${n}`)));
      if (rows.some((row) => !row.floors.length)) floor.append(h('option', { value: 'unknown' }, 'Unspecified floor'));
      floor.value = [...floor.options].some((o) => o.value === selected) ? selected : '';
      redraw();
    }
    async function run(card) {
      if (busy) return;
      busy = true;
      try {
        const r = await act({ t: 'enc.run', id: card.id }, null);
        if (!r) return;
        if (drawer.isConnected) closeDrawer();
        const count = r.result?.uids?.length ?? 0;
        const skipped = r.result?.skipped?.length ?? 0;
        toast(`Added ${count} mob${count === 1 ? '' : 's'} from ${card.label}${skipped ? ` · ${skipped} missing entries skipped` : ''}.`);
      } finally { busy = false; }
    }
    async function remove(card) {
      if (busy) return;
      busy = true;
      try {
        const ok = await ask(`Delete the encounter "${card.label}"?`, { ok: 'Delete', danger: true });
        if (ok && await act({ t: 'enc.remove', id: card.id }, 'Encounter deleted.')) {
          removed.add(card.id);
          rows = rows.filter((row) => row.card.id !== card.id);
          signature = JSON.stringify(rows);
          renderFloors();
        }
      } finally { busy = false; }
    }
    function redraw() {
      const terms = encounterText(search.value).trim().split(/\s+/).filter(Boolean);
      const matches = rows.filter((row) => {
        const haystack = encounterText([row.card.label, row.map, ...row.mobs.map((m) => m.name)].join(' '));
        const onFloor = !floor.value || (floor.value === 'unknown' ? !row.floors.length : row.floors.includes(Number(floor.value)));
        return onFloor && terms.every((term) => haystack.includes(term));
      });
      if (!matches.length) {
        list.replaceChildren(h('p.empty-s', rows.length ? 'No matching encounters. Try another name or floor.' : 'No saved encounters yet. Add mobs to the fight, then choose Save as encounter.'));
        return;
      }
      list.replaceChildren(h('ul.cbt-encounter-list', matches.map(({ card, mobs, count, hidden, map, floors }) => {
        const summary = [floors.length ? floors.map((n) => `Floor ${n}`).join(', ') : 'Unspecified floor', `${count} mob${count === 1 ? '' : 's'}`, `${hidden} hidden`, card.used ? 'Used' : '', map].filter(Boolean).join(' · ');
        const roster = mobs.map((m) => `${m.count}× ${m.name}`).join(', ');
        return h('li.cbt-encounter-entry',
          h('div.cbt-encounter-copy', h('strong', card.label), h('span.dim', summary), roster ? h('span.dim.cbt-encounter-mobs', { title: roster }, roster) : null),
          h('button.btn.btn-sm.btn-primary', { type: 'button', 'aria-label': `Add ${card.label}`, disabled: !mobs.some((m) => m.known), onclick: () => run(card) }, icon('plus', { size: 14 }), 'Add'),
          h('button.icon-btn.danger', { type: 'button', 'aria-label': `Delete encounter ${card.label}`, title: `Delete encounter ${card.label}`, onclick: () => remove(card) }, icon('trash', { size: 15 })));
      })));
    }
    renderFloors();
    drawer = openDrawer({ title: 'Add encounter', body: h('div.cbt-encounter-picker', h('div.cbt-encounter-filters', search, floor), list),
      onClose: () => { ui.refreshEncounters = null; } });
    ui.refreshEncounters = () => {
      if (!drawer.isConnected) { ui.refreshEncounters = null; return; }
      const next = encounterRows(latest()).filter((row) => !removed.has(row.card.id));
      const nextSignature = JSON.stringify(next);
      if (signature === nextSignature) return;
      rows = next;
      signature = nextSignature;
      renderFloors();
    };
    search.focus();
  }

  /* ---------- victory loot, set up before the fight ---------- */

  function prizePanel() {
    const tiers = view?.pack?.lootTiers || [];
    const items = C().victoryItems ?? [];
    const P = pref.prize || {};
    const pickedTier = P.tier ?? tiers[0]?.id ?? '';
    const configure = () => pickFromLibrary({
      view, kinds: ['item'], title: 'Victory loot', multi: true, counts: true,
      onPick: async (list) => {
        const stock = new Map(items.map((it) => [it.id, it.qty]));
        for (const p of list) stock.set(p.id, Math.min(999, (stock.get(p.id) ?? 0) + p.count));
        await act({ t: 'combat.victoryLoot', items: [...stock].map(([id, qty]) => ({ id, qty })) });
      },
    });
    return h('section.cbt-prize.cbt-prize-plan',
      h('div.cbt-loot',
        h('b', 'Victory loot'),
        tiers.length ? select([{ value: '', label: 'No box' }, ...tiers.map((t) => ({ value: t.id, label: t.name }))], pickedTier, {
          cls: 'inp-sm', label: 'Victory box', onChange: (v) => setPref('prize', { tier: v }),
        }) : null,
        h('button.btn.btn-sm', { type: 'button', onclick: configure }, icon('gift', { size: 13 }), 'Add victory items'),
        items.length ? h('span.dim', `${items.length} item${items.length === 1 ? '' : 's'}`) : null),
      items.length ? h('ul.cbt-victory-items', items.map((it, i) => {
        const label = (lib().item || []).find((e) => e.id === it.id)?.name ?? it.id;
        return h('li', `${label} ×${it.qty}`, h('button.icon-btn', { type: 'button', 'aria-label': `Remove ${label} from victory loot`,
          onclick: () => act({ t: 'combat.victoryLoot', items: items.filter((_, j) => j !== i) }) }, icon('x', { size: 12 })));
      })) : null);
  }

  /* ---------- finale follow-up (after combat.end) ---------- */

  function finaleBanner() {
    if (view?.scene?.kind !== 'finale') return null;
    const d = view.scene.data || {};
    const o = OUTCOMES.find((x) => x.id === d.outcome);
    const ps = view.players || [];
    const tiers = view.pack?.lootTiers || [];
    const P = pref.prize || {};
    const killer = d.summary?.finalBlowPlayerId || '';
    if (!ui.loot || ui.loot.sceneId !== view.scene.id) {
      ui.loot = { sceneId: view.scene.id, playerId: ps.some((p) => p.id === killer) ? killer : '', tier: P.tier ?? tiers[0]?.id ?? '', placed: false };
    }
    const L = ui.loot;
    const sum = d.summary;
    return h('section.panel.cbt-finale', { class: `panel cbt-finale${d.outcome === 'victory' ? ' win' : ''}` },
      h('div.sec-head', h('h2', `On TV: ${d.title || o?.label || 'Finale'}`), d.outcome === 'victory' && !L.placed ? h('span.pill.pill-on', 'Hand out the loot') : null, h('span.grow'),
        h('button.btn.btn-sm.btn-quiet', { type: 'button', onclick: () => act({ t: 'scene.set', kind: 'combat', data: {} }, 'Arena on the TV.') }, 'Back to arena')),
      sum ? h('p.dim', `${sum.rounds} round${sum.rounds === 1 ? '' : 's'} · ${sum.dealt} dealt · ${sum.taken} taken · ${sum.mobsDefeated}/${sum.mobsTotal} mobs · ${sum.downs} down${sum.mvp ? ` · MVP ${sum.mvp.name}` : ''}`) : null,
      ps.length && tiers.length ? h('div.cbt-loot',
        h('span.mini-l', 'Loot!'),
        select([{ value: '', label: 'Choose the killer' }, ...ps.map((p) => ({ value: p.id, label: p.name }))], L.playerId, { cls: 'inp-sm', label: 'Who gets the box', onChange: (v) => { L.playerId = v; redraw(); } }),
        select([{ value: '', label: 'No box' }, ...tiers.map((t) => ({ value: t.id, label: t.name }))], L.tier, { cls: 'inp-sm', label: 'Box', onChange: (v) => { L.tier = v; redraw(); } }),
        h('button.btn.btn-sm.btn-primary', { type: 'button', disabled: !L.playerId || !L.tier || L.placed, onclick: async (e) => {
          e.currentTarget.disabled = true;
          if (await act({ t: 'scene.set', kind: 'loot', data: { playerId: L.playerId, tier: L.tier } }, 'Loot box on the TV.')) L.placed = true;
          redraw();
        } }, icon('gift', { size: 14 }), 'Confirm box on TV')) : null);
  }

  /* ---------- auto-end offer (3 s toast with Cancel) ---------- */

  let endTimer = 0;
  let endTick = 0;
  function hideToast() { clearTimeout(endTimer); clearInterval(endTick); endTimer = 0; toastEl.hidden = true; }
  function maybeOffer() {
    const s = C().suggestEnd || null;
    if (!s) { if (ui.offered && !endTimer) ui.offered = null; if (endTimer) hideToast(); return; }
    if (ui.offered === s || endTimer) return;
    const wait = playingLeft();
    if (wait > 0) { clearTimeout(endTimer); endTimer = setTimeout(() => { endTimer = 0; maybeOffer(); }, wait + 50); return; }
    ui.offered = s;
    let n = END_DELAY_S;
    const label = s === 'victory' ? 'Every revealed mob is down. Victory' : 'Every crawler is down. Party wiped';
    const msg = h('span');
    const paint = () => { msg.textContent = `${label} in ${n}…`; };
    paint();
    toastEl.replaceChildren(icon(s === 'victory' ? 'star' : 'skull', { size: 16 }), msg,
      h('button.btn.btn-sm.btn-primary', { type: 'button', onclick: () => { hideToast(); endWith(s); } }, 'Now'),
      h('button.btn.btn-sm', { type: 'button', onclick: () => { hideToast(); toast('Fight goes on. End it from End ▾.'); } }, 'Cancel'));
    toastEl.dataset.outcome = s;
    toastEl.hidden = false;
    endTick = setInterval(() => { n -= 1; if (n > 0) paint(); }, 1000);
    endTimer = setTimeout(() => { hideToast(); if (C().suggestEnd === s) endWith(s); }, END_DELAY_S * 1000);
  }

  /* ---------- builder ---------- */

  function builder() {
    const tabs = [['monsters', 'Monsters'], ['location', 'Location'], ['adhoc', 'Ad hoc']];
    const seg = h('div.seg.seg-sm', { role: 'tablist' }, tabs.map(([id, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(pref.tab === id), 'aria-pressed': String(pref.tab === id), onclick: () => { setPref('tab', id); redraw(); } }, label)));
    let body;
    if (pref.tab === 'location') body = locationTab();
    else if (pref.tab === 'adhoc') body = adhocTab();
    else body = monstersTab();
    return h('section.panel.cbt-builder', h('div.sec-head', h('h2', 'Add to the fight'), h('span.grow'), seg), body,
      h('p.hint', 'New mobs start hidden (GM only). Reveal them when they show up.'));
  }

  const countOf = (key) => ui.counts[key] ?? 1;
  function countStepper(key) {
    const n = countOf(key);
    return h('span.stepper.cbt-count',
      h('button', { type: 'button', 'aria-label': 'One fewer', disabled: n <= 1, onclick: () => { ui.counts[key] = n - 1; redraw(); } }, icon('minus', { size: 12 })),
      h('span.stepper-v', String(n)),
      h('button', { type: 'button', 'aria-label': 'One more', disabled: n >= 20, onclick: () => { ui.counts[key] = n + 1; redraw(); } }, icon('plus', { size: 12 })));
  }
  async function addMob(kind, e, count) {
    if (await act({ t: 'combat.addMob', kind, sourceId: e.id, count }, `${count > 1 ? `${count}× ` : ''}${e.name} added (hidden).`)) { ui.counts[`${kind}:${e.id}`] = 1; redraw(); }
  }
  function monsterItem(kind, e) {
    const key = `${kind}:${e.id}`;
    const linkedHint = kind === 'boss' && view.scene?.kind === 'boss' && view.scene.data?.bossId === e.id ? ' · on TV' : '';
    const sv = e.slotValue || view.pack?.ruleset?.combat?.mobSlotValue;
    return h('li.cbt-pick', { class: e.image ? 'cbt-pick' : 'cbt-pick no-art' },
      artBtn(entryArt(e, { cls: 'cbt-pick-art' }), e.image ? `Change the art of ${e.name}` : `${e.name} has no art yet: pick a picture`, () => pickLibArt(kind, e)),
      h('div.cbt-pick-t', h('b', e.name), originBadge(e, view.gm?.origins), h('span.dim', [kind === 'boss' ? 'Boss' : e.group, e.floor !== '' && e.floor != null ? `F${e.floor}` : '', `${e.hpSlots} ${sv ? `slots × ${sv} HP` : 'HP'}`, `${DEF() === 'Evade' ? 'Ev' : DEF()} ${e.evade ?? 0}`, hasDr() ? `DR ${e.dr ?? 0}` : ''].filter(Boolean).join(' · ') + linkedHint)),
      kind === 'boss' ? h('span') : countStepper(key),
      h('button.btn.btn-sm', { type: 'button', onclick: () => addMob(kind, e, kind === 'boss' ? 1 : countOf(key)), 'aria-label': `Add ${e.name}` }, icon('plus', { size: 13 }), 'Add'));
  }
  function monstersTab() {
    const q = (pref.q || '').toLowerCase();
    const filter = h('select.inp.inp-sm', { 'aria-label': 'Monster origin', onchange: e => { ui.origin = e.target.value; redraw(); } }, originOptions(view.gm?.origins));
    filter.value = ui.origin || '';
    const match = (e) => (!filter.value || e.origin === filter.value) && (!q || `${e.name} ${e.group || ''} ${(e.tags || []).join(' ')} ${e.floor}`.toLowerCase().includes(q));
    const mons = (lib().monster || []).filter(match).sort((a, b) => (Number(a.floor) || 0) - (Number(b.floor) || 0) || a.name.localeCompare(b.name));
    const bosses = (lib().boss || []).filter(match);
    const search = h('input.inp.inp-sm', { type: 'search', value: pref.q || '', placeholder: 'Search monsters', 'aria-label': 'Search monsters', oninput: (ev) => { pref.q = ev.target.value; savePref(pref); redrawKeepFocus(ev.target); } });
    return h('div.cbt-tab', search, filter,
      h('ul.cbt-picks', mons.length ? mons.map((e) => monsterItem('monster', e)) : h('li.empty-s', (lib().monster || []).length ? 'Nothing matches.' : 'No monsters yet. Add monsters.json to the pack or create one in the Library.')),
      bosses.length ? [h('h3.sub-t', 'Bosses as combatants'), h('ul.cbt-picks', bosses.map((e) => monsterItem('boss', e)))] : null);
  }
  function locationTab() {
    const locs = lib().location || [];
    if (!locs.length) return h('p.empty-s', 'No locations in the library.');
    const cur = locs.find((l) => l.id === pref.locationId) || (view.scene?.kind === 'explore' ? locs.find((l) => l.id === view.scene.data?.locationId) : null) || locs[0];
    const mons = (cur.monsters || []).map((id) => (lib().monster || []).find((e) => e.id === id)).filter(Boolean);
    const bosses = (cur.bosses || []).map((id) => (lib().boss || []).find((e) => e.id === id)).filter(Boolean);
    const addAll = async () => {
      for (const e of mons) await act({ t: 'combat.addMob', kind: 'monster', sourceId: e.id, count: countOf(`monster:${e.id}`) });
      toast(`${cur.name}: ${mons.length} kinds of monster added (hidden).`);
    };
    return h('div.cbt-tab',
      select(locs.map((l) => ({ value: l.id, label: `${l.floor !== '' && l.floor != null ? `F${l.floor} ` : ''}${l.name}` })), cur.id, { cls: 'inp-sm', label: 'Location', onChange: (v) => { setPref('locationId', v); redraw(); } }),
      h('ul.cbt-picks', mons.length ? mons.map((e) => monsterItem('monster', e)) : h('li.empty-s', 'This location lists no monsters.')),
      bosses.length ? h('ul.cbt-picks', bosses.map((e) => monsterItem('boss', e))) : null,
      mons.length > 1 ? h('div.row-end', h('button.btn.btn-sm.btn-primary', { type: 'button', onclick: addAll }, icon('plus', { size: 13 }), 'Add all')) : null);
  }
  function adhocTab() {
    const a = ui.adhoc;
    const name = h('input.inp.inp-sm', { value: a.name, placeholder: 'Cultist', maxlength: 60, 'aria-label': 'Name', oninput: (e) => { a.name = e.target.value; } });
    const num = (k, label, lo, hi) => h('label.cbt-mini', h('span.mini-l', label), h('input.inp.inp-sm', { type: 'number', value: a[k], min: lo, max: hi, 'aria-label': label, oninput: (e) => { a[k] = Number(e.target.value); } }));
    return h('form.cbt-tab.cbt-adhoc', {
      onsubmit: async (e) => {
        e.preventDefault();
        if (!a.name.trim()) { name.focus(); return; }
        const ok = await act({ t: 'combat.addAdhoc', name: a.name.trim(), hp: Math.max(1, Math.min(999, Math.round(a.hp) || 1)), evade: Math.round(a.evade) || 0, dr: Math.round(a.dr) || 0, count: Math.max(1, Math.min(20, Math.round(a.count) || 1)), ...(a.image ? { image: a.image } : {}) }, `${a.name.trim()} added (hidden).`);
        if (ok) { a.name = ''; a.image = null; redraw(); }
      },
    },
    h('div.cbt-adhoc-top',
      artBtn(entryArt({ name: a.name || '?', image: a.image || null }, { cls: 'cbt-pick-art' }), 'Pick a picture for this mob', () => openArtGallery(view, {
        title: 'Art for the ad-hoc mob', current: a.image || null, onPick: (u) => { a.image = u; redraw(); },
      })),
      h('label.lbl', h('span.lbl-t', 'Name'), name)),
    h('div.cbt-info-row', num('hp', 'HP', 1, 999), num('evade', DEF(), -99, 99), hasDr() ? num('dr', 'DR', -99, 99) : null, num('count', 'Count', 1, 20)),
    h('div.row-end', h('button.btn.btn-sm.btn-primary', { type: 'submit' }, icon('plus', { size: 13 }), 'Add')));
  }

  function lastRollCard() {
    const r = ui.lastRoll?.fightId === C().id ? ui.lastRoll : null;
    const vis = h('label.chk.cbt-pub', { title: 'Public rolls show in everyone\'s dice log and can trigger the nat 20 / nat 1 lines' },
      h('input', { type: 'checkbox', checked: C().settings?.public !== false, onchange: (e) => act({ t: 'combat.set', settings: { public: e.target.checked } }, e.target.checked ? 'Mob rolls on the TV (Boss and Fight).' : 'Mob rolls GM only (Boss and Fight).') }), h('span', 'Mob rolls on TV'));
    if (!r) return null;
    const crawlers = C().combatants.filter((x) => x.type === 'crawler' && !x.dead);
    const bufs = (r.buffs || []).map((id) => (lib().buff || []).find((b) => b.id === id)).filter(Boolean);
    return h('section.panel.cbt-last', { class: `panel cbt-last${r.nat20 ? ' nat20' : r.nat1 ? ' nat1' : ''}` },
      h('div.sec-head', h('h2', r.attack ? 'Last mob attack' : 'Last damage roll'), h('span.grow'), reaction() ? null : vis),
      r.attack ? h('p.cbt-last-who', h('b', r.name), ` · ${r.attack.name}`, r.public ? null : h('span.pill', icon('lock', { size: 11 }), 'secret')) : null,
      h('div.cbt-last-nums',
        r.total != null ? h('div', h('small', 'To hit'), h('b', String(r.total)), r.nat20 ? h('span.nat-tag', 'NAT 20') : r.nat1 ? h('span.nat-tag', 'NAT 1') : null) : null,
        r.damage != null ? h('div', h('small', 'Raw damage'), h('b', `${r.damage} HP`)) : null),
      r.attack?.effects ? h('p.cbt-last-fx', r.attack.effects) : null,
      r.damage > 0 && crawlers.length ? h('div.cbt-apply', h('span.mini-l', 'Apply damage to'), crawlers.map((x) => h('button.btn.btn-sm', { type: 'button', onclick: async () => {
        const ack = await act({ t: 'combat.damage', uid: x.uid, amount: Math.min(999, r.damage), dr: true, ...(r.attack?.dtype ? { dtype: r.attack.dtype } : {}) }, null);
        if (!ack) return;
        const applied = ack.result?.actualAmount || 0;
        toast(!applied ? `${x.name} loses no health.` : `${x.name} loses ${applied} ${x.slotValue ? `slot${applied === 1 ? '' : 's'}` : 'HP'}.`);
      } }, x.name))) : null,
      bufs.length && crawlers.length ? bufs.map((b) => h('div.cbt-apply', h('span.mini-l', `${b.name} on`), crawlers.map((x) => h('button.btn.btn-sm.btn-quiet', { type: 'button', onclick: () => act({ t: 'combat.condition', uid: x.uid, buffId: b.id, on: true }, `${x.name}: ${b.name}.`) }, x.name)))) : null,
    );
  }

  function manualDamageRoll() {
    if (!C().active || !reaction()) return null;
    const dice = h('input.inp.inp-sm', { 'aria-label': 'Damage dice', maxlength: 60, placeholder: 'e.g. 1d6+2', value: ui.damageFormula || '', required: true,
      oninput: (e) => { ui.damageFormula = e.target.value; } });
    return h('details.cbt-manual', { open: ui.manualDamageOpen || null, ontoggle: (e) => { ui.manualDamageOpen = e.target.open; } },
      h('summary', 'Manual damage'),
      h('form', { onsubmit: async (e) => {
        e.preventDefault();
        if (dice.disabled || !dice.value.trim()) return;
        const fightId = C().id;
        dice.disabled = true;
        try {
          const r = await act({ t: 'roll', what: { kind: 'custom', formula: dice.value.trim(), label: 'Manual damage' }, secret: true }, null);
          if (r && C().id === fightId) { ui.lastRoll = { fightId, damage: r.result.total }; redraw(); }
        } finally { dice.disabled = false; }
      } }, dice, h('button.btn.btn-sm', { type: 'submit' }, 'Roll damage')));
  }

  function redrawKeepFocus(input) {
    const pos = input.selectionStart;
    sig = '';
    draw(true);
    const again = el.querySelector('.cbt-builder input[type="search"]');
    if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch {} }
  }

  function focusFightPart(...queries) {
    const node = queries.map((query) => el.querySelector(query)).find(Boolean);
    if (!node) return;
    node.scrollIntoView({ block: 'nearest' });
    if (!node.matches('button, input, select, summary')) node.tabIndex = -1;
    node.focus({ preventScroll: true });
  }

  function openMobBuilder(tab) {
    if (tab) setPref('tab', tab);
    ui.addOpen = true;
    redraw();
    focusFightPart('.cbt-builder input[type="search"]', '.cbt-add > summary');
  }

  const roundGuide = {
    addMobs() { openMobBuilder(); },
    addAttacks() { openMobBuilder('monsters'); },
    addCrawlers() { if (!view.players?.length && addPlayer) addPlayer(); else focusFightPart('.cbt-late button', '.cbt-party-col'); },
    endCombat() { ui.endMenu = true; ui.special = null; redraw(); focusFightPart('.cbt-endmenu button'); },
    reviewTargets() {
      const target = C().combatants.find((x) => x.type === 'crawler' && x.noTarget && !x.down);
      if (!target) return focusFightPart('.cbt-party-col');
      ui.open.add(target.uid);
      redraw();
      focusFightPart(`[data-uid="${CSS.escape(target.uid)}"] .cbt-target-exclusion input`);
    },
    reviewConditions() {
      const mob = C().combatants.find((x) => x.type === 'mob' && !x.down && x.attacks?.length && x.conditions?.length);
      if (!mob) return focusFightPart('.cbt-mob-col');
      ui.open.add(mob.uid);
      redraw();
      focusFightPart(`[data-uid="${CSS.escape(mob.uid)}"] .cc-sub`);
    },
  };

  function draw(force = false) {
    if (!view) return;
    const c = C();
    const map = startMap();
    const s = JSON.stringify([c, map?.id, map?.name, (view.rolls || []).slice(-5).map((r) => [r.id, r.void]), view.scene?.kind, view.scene?.id, view.scene?.data?.bossId, view.gm?.playersFull?.map((p) => [p.id, p.sheet?.computed?.derived, p.sheet?.portrait, !!portraitSrc(p.sheet?.portrait), p.sheet?.buffs]), view.library?.monster?.length, view.library?.boss?.length, view.library?.buff?.length, view.library?.location?.length, view.library?.item?.length, view.gm?.drops, ui.endMenu, ui.special != null, (view.gm?.prepCards || []).filter((x) => x.kind === 'encounter').map((x) => [x.id, x.label]), view.players?.length, view.pack?.lootTiers?.length, sfx?.on, playingLeft() > 0]);
    if (!force && s === sig) return;
    if (!force && el.contains(document.activeElement) && document.activeElement.matches('input:not([type=checkbox]), textarea')) return;
    sig = s;
    const crawlers = c.combatants.filter((x) => x.type === 'crawler');
    const mobs = c.combatants.filter((x) => x.type === 'mob');
    const living = mobs.filter((m) => !m.down);
    const dead = mobs.filter((m) => m.down);
    const hiddenN = living.filter((m) => m.hidden).length;
    const strength = !c.danger && !c.active && !fixedRules() ? ratingBadge('crawler', c.previewCrawlers ?? view.players ?? [],
      living.map((m) => ({ role: m.sourceKind === 'boss' ? 'boss' : m.role }))) : null;
    // Running fight with mobs on the board: loot comes first, "Add mobs" goes to the bottom (David 2 Dec).
    const addLast = c.active && mobs.length > 0;
    const addMobs = h('details.cbt-add', { open: ui.addOpen ?? !mobs.length, ontoggle: (e) => { ui.addOpen = e.target.open; } }, h('summary', icon('plus', { size: 14 }), 'Add mobs'), builder());
    const list = h('section.panel.cbt-list-panel',
      h('section.cbt-party-col',
      h('div.sec-head', h('h2', 'Crawlers'), c.active ? h('span.dim', c.phase || '') : null),
      !c.active && c.previewCrawlers?.length ? h('ul.cbt-preview-party', c.previewCrawlers.map((p) => {
        const player = view.players?.find((x) => x.id === p.playerId);
        const sheet = view.gm?.playersFull?.find((x) => x.id === p.playerId)?.sheet;
        return h('li', avatar(p.name, { size: 32, src: player?.portrait, color: p.color }), h('div.cbt-preview-person', h('b', p.name), injuryRows(p, sheet?.buffs ?? [])));
      })) : crawlers.length ? h('ul.cbt-list', crawlers.map(crawlerCard)) : h('div.empty-s',
        view.players?.length ? 'Choose a crawler below to join the fight.' : 'Add the first crawler to show the party here.',
        !c.active && !view.players?.length && addPlayer ? h('button.btn.btn-sm.btn-primary', { type: 'button', onclick: addPlayer }, icon('plus', { size: 14 }), 'Add crawler') : null),
      lateJoin(c, crawlers)),
      h('section.cbt-mob-col',
      h('div.sec-head.cbt-mobs-head', h('h2', 'Mobs'), h('span.dim', mobs.length ? `${living.length} standing${hiddenN ? `, ${hiddenN} hidden` : ''}` : ''), strength, h('span.grow'),
        hiddenN ? h('button.btn.btn-sm', { type: 'button', onclick: () => act({ t: 'combat.reveal', all: true }, 'Every mob revealed.') }, icon('eye', { size: 13 }), 'Reveal all') : null,
        mobs.some((m) => m.sourceId) ? h('button.btn.btn-sm.btn-quiet', { type: 'button', title: 'Keep these mobs as a one-tap encounter for later', onclick: saveEncounter }, icon('plus', { size: 13 }), h('span.cbt-roster-action', 'Save as encounter')) : null,
        mobs.length ? h('button.btn.btn-sm.btn-quiet.danger', { type: 'button', onclick: async () => {
          if (!(await ask(`Remove all ${mobs.length} mobs from the fight?`, { ok: 'Remove all', danger: true }))) return;
          for (const m of mobs) await act({ t: 'combat.remove', uid: m.uid }, null);
          toast('Board cleared.');
        } }, icon('trash', { size: 13 }), h('span.cbt-roster-action', 'Remove all')) : null),
      living.length ? h('ul.cbt-list', living.map(mobCard)) : h('p.empty-s', mobs.length ? 'Every mob is down.' : 'No mobs yet. Add them below.'),
      dead.length ? h('details.cbt-fallen', { open: ui.fallenOpen || null, ontoggle: (e) => { ui.fallenOpen = e.target.open; } },
        h('summary', `Defeated (${dead.length})`), h('ul.cbt-list', dead.map(fallenRow))) : null,
      addLast ? null : addMobs),
    );
    const finale = finaleBanner();
    const loot = lootPanel();
    const pendingLoot = view.gm?.drops?.some((d) => d.items.some((it) => !it.takenBy));
    const plan = !finale ? prizePanel() : null;
    const payout = loot && (pendingLoot || finale ? loot : h('details.cbt-compact-tools', h('summary', 'Corpse loot'), loot));
    const side = h('div.cbt-side', c.active && plan ? h('details.cbt-compact-tools', h('summary', 'Victory loot settings'), plan) : null,
      c.active && !c.rx && !reaction() ? h('details.cbt-compact-tools', h('summary', 'Combat settings and log'), autoPanel()) : null, c.active && !c.init?.on ? initPanel() : null);
    // Keep scroll positions across redraws (adding 3 monsters must not jump to the top of the list).
    const keep = [...el.querySelectorAll('.cbt-picks')].map((x) => x.scrollTop);
    const page = el.closest('.gm-main');
    const pageTop = page?.scrollTop;
    el.classList.toggle('is-running', c.active);
    const round = rxPanel({ act, view, draft: rxDraft, guide: roundGuide });
    const last = lastRollCard();
    el.replaceChildren(...[
      h('div.cbt-command', header(), round && last ? h('div.cbt-round-work', round, last) : [round, last], manualDamageRoll(), c.init?.on ? initPanel() : null, ui.editPhases ? phaseEditor() : null),
      finale,
      !c.active && plan,
      !c.active && payout,
      list,
      c.active && battleMap.el,
      c.active && payout,
      side,
      addLast && addMobs,
    ].filter(Boolean));
    [...el.querySelectorAll('.cbt-picks')].forEach((x, i) => { if (keep[i]) x.scrollTop = keep[i]; });
    if (page && pageTop != null) page.scrollTop = pageTop;
    maybeOffer();
  }
  el.addEventListener('focusout', () => setTimeout(() => { if (!el.contains(document.activeElement)) draw(); }, 0));
  onPortraits(() => redraw());
  // Skip / Undo buttons depend on time: refresh once the cinematic is over.
  setInterval(() => { if (view && el.isConnected && C().lastAuto && !el.contains(document.activeElement)) draw(); }, 1000);
  document.addEventListener('pointerdown', (e) => {
    if ((ui.endMenu || ui.soundPop) && !e.target.closest?.('.cbt-endmenu, .cbt-endbtn, .cbt-pop-anchor')) { ui.endMenu = false; ui.soundPop = false; ui.special = null; redraw(); }
  });

  // N = next phase (only while the Combat view is visible and nothing is being typed).
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'n' && e.key !== 'N') return;
    if (e.ctrlKey || e.metaKey || e.altKey || !el.isConnected || el.closest('[hidden]')) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]')) return;
    if (!C().active || C().rx) return;
    e.preventDefault();
    act({ t: 'combat.next' });
  });

  return { el, chooseAttack, update(v) { if (v) v._at = Date.now(); view = v; if (v?.combat?.active) battleMap.update(v); if (v?.scene?.kind !== 'finale') ui.loot = null; ui.refreshEncounters?.(); draw(); } };
}

export { signed };
