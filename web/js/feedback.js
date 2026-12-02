// End-of-part rating (David 2 Dec): after part 1 of a ready adventure the table rates it (three 1–5 scores and an
// optional message). Sending it stores the rating on the host (POST /api/feedback, anonymous) and opens the next
// part in Prep (prep.unlock). Asked once per adventure part in this browser.
import { h, toast } from './client.js';
import { openDrawer, closeDrawer } from './ui.js';

const CATS = [
  ['fun', 'Fun at the table'],
  ['story', 'Story and pacing'],
  ['ease', 'Easy to run (desk, TV, phones)'],
];
const sentKey = (adventureId, key) => `system.feedback.${adventureId}.${key}`;
export const feedbackSent = (adventureId, key) => { try { return localStorage.getItem(sentKey(adventureId, key)) === '1'; } catch { return false; } };

/**
 * @param {{ act: Function, getView: Function, adventureId: string, unlockKey: string|null, title?: string, part?: string }} o
 * unlockKey: the evening this rating opens (null = just a rating).
 */
export function openFeedback({ act, getView, adventureId, unlockKey, title = 'How was it?', part = 'Part 1' }) {
  const scores = {};
  const next = unlockKey ? (getView?.()?.gm?.prep?.evenings ?? []).find((e) => e.adventureId === adventureId && e.key === unlockKey) : null;
  const msg = h('textarea.inp', { rows: 3, maxlength: 1000, placeholder: 'Anything you loved, hated or missed? (optional)' });
  const send = h('button.btn.btn-primary', { type: 'button', disabled: true }, unlockKey ? 'Send and unlock the next part' : 'Send');
  const rows = CATS.map(([id, label]) => {
    const btns = [1, 2, 3, 4, 5].map((n) => h('button.fb-star', { type: 'button', 'aria-label': `${label}: ${n} of 5`, onclick: () => {
      scores[id] = n;
      btns.forEach((b, i) => b.classList.toggle('on', i < n));
      send.disabled = CATS.some(([c]) => !scores[c]);
    } }, '★'));
    return h('div.fb-row', h('span.fb-label', label), h('div.fb-stars', btns));
  });
  send.addEventListener('click', async () => {
    send.disabled = true;
    const v = getView?.() ?? {};
    const body = { adventureId, part, scores, message: msg.value.trim().slice(0, 1000), players: (v.players ?? []).length, lang: document.documentElement.lang || 'en' };
    let stored = false;
    try {
      const r = await fetch('/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      stored = r.ok;
    } catch { /* offline: the unlock still works */ }
    try { localStorage.setItem(sentKey(adventureId, unlockKey || part), '1'); } catch {}
    if (unlockKey) {
      const r = await act({ t: 'prep.unlock', adventureId, key: unlockKey });
      if (r) toast(`${r.result?.title ?? 'Part 2'} is unlocked: Prep → New evening → From the book.`, { ms: 8000 });
    } else toast('Thank you!');
    if (!stored) toast('Thanks! (The rating could not be sent from here, but nothing is lost.)', { ms: 5000 });
    closeDrawer();
  });
  openDrawer({
    title, sub: `${part} · takes 20 seconds`,
    body: h('div.fb',
      h('p', 'You made it to the end of ' + part.toLowerCase() + '. Rate it together, 1 to 5 stars. It goes to the people who build The System, without your names.'),
      ...rows,
      h('label.fb-msg', h('span', 'Message (optional)'), msg),
      unlockKey ? h('p.dim', `Sending opens ${next?.title ?? 'the next part'} in Prep.${next?.blurb ? ` ${next.blurb}` : ''}`) : null),
    actions: [h('button.btn.btn-quiet', { type: 'button', onclick: () => closeDrawer() }, 'Later'), send],
  });
}
