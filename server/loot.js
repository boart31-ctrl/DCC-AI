// Loot from the dead: a downed mob drops its library `lootItems`, a dead crawler drops their inventory.
// Drops are piles the GM hands out item by item (no loot box, no dice). They outlive the fight (looting
// happens after it) and go with session.new.
//
//   st.drops = [{ id, at, from: { type: 'mob'|'crawler', uid, name, image, playerId? },
//                 items: [{ key, itemId, name, rarity, image, qty, invUid?, takenBy: playerId|null }] }]
//
// Events: `loot.drop` (all: the TV shows what fell), `loot.take` (all: who picked up what).
import { bad, notFound } from './errors.js';
import { libraryOf, giveItem } from './character.js';
import { combatantOf } from './combat.js';
import { floorOfState } from './outcome.js';
import { effectiveLootPolicy, rollDrop, isLootable, isJunk, itemBuilds, crawlerBuild, bossBoxTier } from './loot-advisor.js';

export const MAX_DROPS = 128;
export const MAX_DROP_ITEMS = 40;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function normalizeDrops(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter((d) => isObj(d) && typeof d.id === 'string' && isObj(d.from) && Array.isArray(d.items)).slice(-MAX_DROPS).map((d) => ({
    id: d.id,
    at: Number(d.at) || 0,
    suggestedFor: typeof d.suggestedFor === 'string' ? d.suggestedFor : null,
    from: {
      type: ['crawler', 'victory'].includes(d.from.type) ? d.from.type : 'mob',
      uid: typeof d.from.uid === 'string' ? d.from.uid : null,
      name: String(d.from.name ?? '').slice(0, 80),
      image: typeof d.from.image === 'string' ? d.from.image : null,
      ...(typeof d.from.playerId === 'string' ? { playerId: d.from.playerId } : {}),
    },
    items: d.items.filter(isObj).slice(0, MAX_DROP_ITEMS).map((x, k) => ({
      key: typeof x.key === 'string' ? x.key : `k${k}`,
      itemId: typeof x.itemId === 'string' ? x.itemId : null,
      name: String(x.name ?? '').slice(0, 120),
      rarity: typeof x.rarity === 'string' ? x.rarity : null,
      image: typeof x.image === 'string' ? x.image : null,
      qty: Number.isInteger(x.qty) && x.qty > 0 ? x.qty : 1,
      ...(x.currency === 'gold' ? { currency: 'gold' } : {}),
      ...(typeof x.box === 'string' ? { box: x.box, boss: x.boss === true } : {}),
      ...(typeof x.invUid === 'string' ? { invUid: x.invUid } : {}),
      takenBy: typeof x.takenBy === 'string' ? x.takenBy : null,
    })),
  }));
}

const pub = (x) => ({ key: x.key, name: x.name, rarity: x.rarity, image: x.image, qty: x.qty, ...(x.box ? { box: x.box } : {}), ...(x.currency ? { currency: x.currency } : {}) });
const playerOf = (st, id) => {
  const p = st.players.find((x) => x.id === id);
  if (!p) throw notFound(`no player ${id}`);
  return p;
};

function stock(lib, entryIds, ctx) {
  return entryIds.flatMap(({ id, qty }) => {
    const def = lib.get('item', id);
    return def ? [{ key: ctx.genId('lk'), itemId: id, name: def.name, rarity: def.rarity ?? null, image: def.image ?? null, qty, takenBy: null }] : [];
  });
}

// A downed mob's own drop (C1b, loot-advisor.js policy.drops): ordinary mobs now and then (~1 in 10 uncommon,
// ~1 in 50 rare), elites more and better, bosses a Boss box of their rank. Smart-loot: 60% of item drops lean to the
// build of the crawler who made the kill. Off when the campaign sets lootSettings.dropsOff.
function rolledDrop(st, ctx, mob, lib) {
  if (st.lootSettings?.dropsOff ?? (ctx.pack.ruleset.system?.family === 'pf2e')) return [];
  const P = effectiveLootPolicy(ctx.pack.lootPolicy, st.lootSettings, ctx.pack.ruleset.system?.family);
  const src = mob.sourceKind && mob.sourceId ? lib.get(mob.sourceKind, mob.sourceId) : null;
  if (mob.sourceKind === 'boss' || mob.role === 'boss') {
    const tier = bossBoxTier(P, src?.rank ?? src?.tier);
    const name = `${ctx.pack.tiersById?.get(tier)?.name ?? tier} (Boss Box)`;
    return [{ key: ctx.genId('lk'), itemId: null, name, rarity: null, image: null, qty: 1, box: tier, boss: true, takenBy: null }];
  }
  const rng = ctx.rng ?? Math.random;
  const got = rollDrop(P, mob.role === 'elite' ? 'elite' : 'mob', rng);
  if (got === 'none') return [];
  const all = lib.list('item').filter(isLootable);
  let pool = got === 'junk' ? all.filter(isJunk) : all.filter((it) => it.rarity === got && !isJunk(it));
  if (!pool.length) return [];
  const killer = st.players.find((p) => p.id === mob.killedBy);
  if (killer && got !== 'junk' && rng() < 0.6) {
    const b = crawlerBuild(killer.sheet, killer.lootPrefs);
    const want = new Set(b.steered.length ? b.steered : b.top);
    const on = pool.filter((it) => itemBuilds(it).some((x) => want.has(x)));
    if (on.length) pool = on;
  }
  const def = pool[Math.floor(rng() * pool.length) % pool.length];
  return [{ key: ctx.genId('lk'), itemId: def.id, name: def.name, rarity: def.rarity ?? null, image: def.image ?? null, qty: 1, takenBy: null }];
}

function corpseItems(st, ctx, mob, ids, lib, roll = true) {
  const items = [...stock(lib, ids.map((id) => ({ id, qty: 1 })), ctx), ...(roll ? rolledDrop(st, ctx, mob, lib) : [])];
  const sides = ctx.pack.ruleset.loot?.corpseGold?.[floorOfState(st)];
  if (sides && items.length < MAX_DROP_ITEMS && mob.sourceKind !== 'boss' && mob.role !== 'boss') {
    const qty = (ctx.dieInt ?? ctx.rollInt ?? ctx.randInt)(sides) + 1;
    items.push({ key: ctx.genId('lk'), itemId: null, name: 'Gold', rarity: null, image: null, qty, currency: 'gold', takenBy: null });
  }
  return items;
}

function saveDrop(st, ctx, from, items, suggestedFor) {
  const drop = { id: ctx.genId('dr'), at: ctx.now, from, items, suggestedFor: suggestedFor ?? null };
  st.drops ??= [];
  st.drops.push(drop);
  if (st.drops.length > MAX_DROPS) {
    const claimed = st.drops.findIndex((d) => d.items.every((it) => it.takenBy));
    st.drops.splice(claimed < 0 ? 0 : claimed, 1);
  }
  return drop;
}

export function prepareEndLoot(st, ctx, outcome) {
  const c = st.combat;
  if (!c) return;
  const lib = libraryOf(st, ctx.pack);
  for (const mob of (c.combatants ?? [])) {
    if (mob.type !== 'mob' || mob.hp > 0 || st.drops?.some((d) => d.from.uid === mob.uid)) continue;
    const ids = lib.get(mob.sourceKind, mob.sourceId)?.lootItems ?? [];
    const items = corpseItems(st, ctx, mob, ids, lib);
    if (items.length) saveDrop(st, ctx, { type: 'mob', uid: mob.uid, name: mob.name, image: mob.image ?? null }, items, mob.killedBy);
  }
  if (outcome === 'victory') {
    const items = stock(lib, c.victoryItems ?? [], ctx);
    if (items.length) saveDrop(st, ctx, { type: 'victory', uid: c.id, name: 'Victory loot', image: null }, items, c.lastKill?.playerId);
  }
}

export const LOOT_GM = {
  'combat.victoryLoot'(st, a, ctx) {
    if (!Array.isArray(a.items) || a.items.length > 20) throw bad('pick up to 20 victory loot entries');
    const lib = libraryOf(st, ctx.pack);
    st.combat.victoryItems = a.items.map((it) => {
      if (!it || typeof it.id !== 'string' || !lib.get('item', it.id)) throw bad('unknown victory loot item');
      if (!Number.isInteger(it.qty) || it.qty < 1 || it.qty > 999) throw bad('loot quantity must be 1 to 999');
      return { id: it.id, qty: it.qty };
    });
  },


  /**
   * Loot a body: `uid` = a downed combatant (mob → its library lootItems, crawler → their inventory),
   * optional `itemIds` replaces a mob's list (GM's own pick). One drop per body.
   */
  'loot.corpse'(st, a, ctx, out) {
    st.drops = Array.isArray(st.drops) ? st.drops : [];
    const x = combatantOf(st, a.uid);
    if (st.drops.some((d) => d.from.uid === x.uid)) throw bad('already looted (see the loot piles)');
    const lib = libraryOf(st, ctx.pack);
    let from;
    let items = [];
    if (x.type === 'mob') {
      if (x.hp > 0) throw bad(`${x.name} is still standing`);
      let ids;
      if (a.itemIds !== undefined) {
        if (!Array.isArray(a.itemIds) || a.itemIds.length > MAX_DROP_ITEMS || !a.itemIds.every((id) => typeof id === 'string' && ID_RE.test(id))) throw bad('itemIds must be a list of item ids');
        ids = a.itemIds;
      } else {
        const src = x.sourceKind && x.sourceId ? lib.get(x.sourceKind, x.sourceId) : null;
        ids = src?.lootItems ?? [];
      }
      items = corpseItems(st, ctx, x, ids, lib, a.itemIds === undefined);
      from = { type: 'mob', uid: x.uid, name: x.name, image: x.image ?? null };
    } else {
      if (ctx.pack.ruleset.combat?.dyingRounds && !x.dead) throw bad('that crawler is still alive');
      const p = playerOf(st, x.playerId);
      items = p.inventory.slice(0, MAX_DROP_ITEMS).map((i) => ({ key: ctx.genId('lk'), itemId: i.itemId ?? null, name: i.name, rarity: i.rarity ?? null, image: i.image ?? null, qty: i.qty ?? 1, invUid: i.uid, takenBy: null }));
      from = { type: 'crawler', uid: x.uid, name: p.name, image: null, playerId: p.id };
    }
    if (!items.length) throw bad(x.type === 'mob' ? `${x.name} has nothing to drop (set its loot in the library, or pick items)` : `${from.name} carries nothing`);
    const drop = saveDrop(st, ctx, from, items, x.type === 'mob' ? x.killedBy : null);
    const ev = out.emit({ kind: 'loot.drop', dropId: drop.id, from: { type: from.type, name: from.name, image: from.image }, items: items.map(pub) }, 'all');
    ctx.h.feedPush?.(st, ev, `${from.name} dropped ${items.length === 1 ? items[0].name : `${items.length} items`}`);
    out.result = { dropId: drop.id, items: items.length };
  },

  'loot.confirm'(st, a, ctx, out) {
    let drop = (st.drops ?? []).find((d) => a.dropId != null ? d.id === a.dropId : a.uid != null && d.from.uid === a.uid);
    if (!drop && a.uid != null && a.dropId == null) {
      const sub = { ...out, result: null };
      LOOT_GM['loot.corpse'](st, { uid: a.uid }, ctx, sub);
      drop = st.drops.find((d) => d.id === sub.result.dropId);
    }
    if (!drop) throw notFound('no loot pile');
    const playerId = a.playerId ?? drop.suggestedFor;
    if (!playerId) throw bad('choose the crawler who made the kill');
    const pending = drop.items.filter((it) => !it.takenBy);
    if (!pending.length) throw bad('this loot was already confirmed');
    for (const it of pending) LOOT_GM['loot.take'](st, { dropId: drop.id, key: it.key, playerId }, ctx, out);
    out.result = { dropId: drop.id, playerId, items: pending.length };
  },

  /** Hand one item of a drop to a crawler (a dead crawler's own item moves, a mob's is created). */
  'loot.take'(st, a, ctx, out) {
    const d = (st.drops ?? []).find((x) => x.id === a.dropId);
    if (!d) throw notFound(`no drop ${a.dropId}`);
    const it = d.items.find((x) => x.key === a.key);
    if (!it) throw notFound(`no item ${a.key} in that drop`);
    if (it.takenBy) throw bad(`${it.name} is already taken`);
    const p = playerOf(st, a.playerId);
    let inv;
    if (it.box) {
      // A Boss box waits on the crawler until the GM opens it (Loot tab, with the System's offers).
      p.pendingBoxes = [...(p.pendingBoxes ?? []), { id: ctx.genId('pb'), tier: it.box, boss: !!it.boss, from: d.from.name, at: ctx.now }].slice(-20);
    } else if (it.currency === 'gold') {
      p.gold = (p.gold ?? 0) + it.qty;
    } else if (it.invUid) {
      const owner = st.players.find((x) => x.id === d.from.playerId);
      const idx = owner ? owner.inventory.findIndex((i) => i.uid === it.invUid) : -1;
      if (idx < 0) throw bad(`${it.name} is no longer on ${d.from.name}`);
      if (owner.id === p.id) throw bad(`${p.name} already has it`);
      const [moved] = owner.inventory.splice(idx, 1);
      for (const c of owner.inventory) if (c.containerUid === moved.uid) c.containerUid = null; // its contents stay behind
      owner.sheet.hotlist = (owner.sheet.hotlist ?? []).map((u) => (u === moved.uid ? null : u));
      moved.containerUid = null;
      moved.equippedSlot = null;
      p.inventory.push(moved);
      inv = moved;
    } else {
      const def = libraryOf(st, ctx.pack).get('item', it.itemId);
      if (!def) throw notFound(`unknown item ${it.itemId}`);
      inv = giveItem(p, def, ctx, it.qty);
    }
    it.takenBy = p.id;
    const ev = out.emit({ kind: 'loot.take', dropId: d.id, playerId: p.id, name: p.name, item: pub(it), from: d.from.name }, 'all');
    ctx.h.feedPush?.(st, ev, `${p.name} took ${it.name} from ${d.from.name}`);
    out.result = inv ? { uid: inv.uid } : it.box ? { pendingBox: it.box } : { gold: p.gold };
  },

  /** Forget a pile (what is left stays where it was: a dead crawler keeps their untaken items). */
  'loot.clear'(st, a) {
    const before = (st.drops ?? []).length;
    st.drops = (st.drops ?? []).filter((d) => d.id !== a.dropId);
    if (st.drops.length === before) throw notFound(`no drop ${a.dropId}`);
  },
};
