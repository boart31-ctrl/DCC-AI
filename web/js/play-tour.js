// Player phone tour (David 2 Dec): right after the crawler is built (or the first time a ready-made
// crawler opens on this phone), a short spotlight walk through the phone: sheet, combat, rolls, messages,
// map, More, and how to get back after a locked phone or cleared cookies. Once per crawler per phone;
// More → Phone tour plays it again. Texts are whole text nodes so the CZ dictionary (i18n-cs.js) swaps them.
import { h } from './client.js';
import { runTour, reaimTour, tourOpen, pick } from './spotlight.js';

const KEY = 'system.ptour.'; // + player id → '1' seen
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const p = (t) => h('p', t);
const tip = (t) => h('p.tour-tip', t);

export function createPlayerTour({ setTab }) {
  const dock = (page) => () => pick(`.ph-dock-btn[data-page="${page}"]`);
  const go = (page) => () => { try { setTab(page); } catch {} };
  let me = null;
  let pending = 0;

  const steps = () => [
    {
      title: 'Your crawler is ready',
      body: () => [p('One minute: what is where on this phone.'), tip('Close it any time. More → Phone tour plays it again.')],
    },
    {
      title: 'Sheet',
      before: go('sheet'),
      target: dock('sheet'),
      body: () => [p('Stats, skills, gear and your story. Tap a skill or an item to see what it does.'), p('New loot lands in your inventory by itself.')],
    },
    {
      title: 'Combat',
      before: go('combat'),
      target: dock('combat'),
      body: () => [p('When a fight starts, this page shows whose turn it is and what you can do: attack, spells, items, Evade.'), p('The GM runs the order. Your phone tells you when it is your turn.')],
    },
    {
      title: 'Rolling dice',
      before: go('sheet'),
      target: () => pick('.roll-fab:not([hidden])', '.ph-dock-btn[data-page="more"]'),
      body: () => [p('Roll real dice at the table and type the number in, or let the phone roll for you.'), p('Switch it in More → Dice on this phone. Every roll goes to the dice log and the TV.')],
    },
    {
      title: 'Messages',
      before: go('msg'),
      target: dock('msg'),
      body: () => [p('Private notes from the GM and the group chat.'), p('Loot boxes, achievements and the System\'s comments also pop up on this phone.')],
    },
    {
      title: 'Map',
      before: go('maps'),
      target: dock('maps'),
      body: () => [p('The part of the map the GM has revealed. When the GM allows it, drag your own figure.')],
    },
    {
      title: 'More',
      before: go('sheet'),
      target: dock('more'),
      body: () => [p('Level up, dice log, rules and cheat sheets, theme, Czech or English.')],
    },
    {
      title: 'Getting back in',
      body: () => [
        p('Phone locked or browser closed: open this page again and you are back. Add it to your home screen for one tap.'),
        p('Cleared cookies, a private window or a new phone: this phone forgets you. Scan your QR code from the GM again, or ask the GM to let you in.'),
        tip('Your crawler lives on the GM\'s table, so nothing is lost.'),
      ],
    },
  ];

  function start() {
    if (!me) return;
    set(KEY + me.id, '1');
    runTour(steps(), { label: 'Tour of your phone', onEnd: () => go('sheet')() });
  }

  /** Called after every render: starts once the crawler is built and nothing else covers the sheet. */
  function maybe({ player, ready }) {
    me = player;
    reaimTour();
    if (!player || !ready || tourOpen() || get(KEY + player.id) === '1' || pending) return;
    const attempt = () => {
      const startBox = document.getElementById('start');
      const takeover = document.getElementById('takeover');
      if (tourOpen() || get(KEY + me.id) === '1') { pending = 0; return; }
      if ((startBox && !startBox.hidden) || document.querySelector('dialog[open]') || (takeover && !takeover.hidden)) { pending = setTimeout(attempt, 2000); return; }
      pending = 0;
      start();
    };
    pending = setTimeout(attempt, 1200);
  }

  return { start, maybe };
}
