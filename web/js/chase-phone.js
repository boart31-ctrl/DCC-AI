// Chase / race on the phone (David 2 Dec): when the GM asks for a leg (chase.ask), every crawler still running
// sees what to roll (the leg, the skill or stat, the hazard) and sends the die (real d20 or the phone rolls,
// following Dice on this phone). The GM rolls the leg with what came in.
import { h, toast } from './client.js';
import { dieFaces } from './ui.js';

export function createChasePhone({ send }) {
  const el = h('section.chase-ph', { hidden: true, 'aria-label': 'Chase', role: 'dialog' });
  document.body.append(el);
  let sig = '';
  let way = null; // the crawler switched the way for this leg
  let busy = false;

  async function submit(view, die) {
    if (busy) return;
    busy = true;
    try {
      const r = await send(die == null ? { t: 'chase.enter', digital: true } : { t: 'chase.enter', die });
      toast(`Sent: d20 ${r?.result?.die ?? die}. The GM rolls the leg.`);
    } catch (err) { toast(err.message, { error: true }); }
    busy = false;
    sig = '';
    update(view, latestMe);
  }

  let latestMe = null;
  function update(view, me) {
    latestMe = me;
    const sc = view?.scene;
    const d = sc?.kind === 'chase' ? sc.data : null;
    const mine = d?.runners?.find((r) => r.playerId === me?.id);
    const ask = d?.ask && d.ask.leg === d.leg && !d.done ? d.ask : null;
    const running = mine && !mine.out && !(d.mode === 'chase' && mine.caught);
    const sent = ask?.dice?.[me?.id];
    const next = JSON.stringify([!!ask, ask?.leg, running, sent, me?.diceMode, way, busy]);
    if (next === sig) return;
    sig = next;
    if (!ask || !running) { el.hidden = true; way = null; return; }
    const leg = d.legs[d.leg] ?? {};
    const lib = view.library ?? {};
    const what = leg.skillId ? (lib.skill ?? []).find((s) => s.id === leg.skillId)?.name ?? leg.skillId
      : (view.pack?.ruleset?.stats ?? []).find((s) => s.id === leg.statId)?.label ?? leg.statId ?? 'a check';
    const digitalOk = me.diceMode !== 'off';
    const how = way || (digitalOk && me.diceMode === 'digital' ? 'digital' : 'faces');
    const swap = (to, text) => h('button.btn.btn-quiet.btn-sm.chase-ph-swap', { type: 'button', onclick: () => { way = to; sig = ''; update(view, me); } }, text);
    el.hidden = false;
    el.replaceChildren(
      h('strong.chase-ph-title', `${d.mode === 'race' ? 'Race' : 'Chase'} · leg ${d.leg + 1} of ${d.legs.length}`),
      h('p.chase-ph-leg', h('b', leg.label || `Leg ${d.leg + 1}`), ` · roll ${what}`),
      leg.hazard ? h('p.chase-ph-hazard', `Careful: ${leg.hazard}`) : null,
      sent != null
        ? [h('p.chase-ph-sent', `Sent: d20 ${sent}. Wait for the GM.`), h('p.dim', 'Wrong number? Tap another one before the GM rolls.'), dieFaces(20, (n) => submit(view, n), { disabled: busy })]
        : how === 'digital'
          ? [h('button.btn.btn-primary.chase-ph-roll', { type: 'button', disabled: busy, onclick: () => submit(view, null) }, 'Roll d20'), swap('faces', 'I rolled a real die')]
          : [h('p', 'Roll your d20 and tap the result.'), dieFaces(20, (n) => submit(view, n), { disabled: busy }), digitalOk ? swap('digital', 'Let the phone roll instead') : null],
    );
  }
  return { el, update };
}
