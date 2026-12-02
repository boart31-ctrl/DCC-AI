// Spotlight tour: a dimmed page with a hole around one element and a card next to it (GM desk tour.js,
// player phone play-tour.js). Steps: { title, body() → nodes, target?() → element, before?(), action? }.
// Esc closes, ← → step. Card texts are plain text nodes, so the phone's Czech dictionary can swap them.
import { h } from './client.js';

const $ = (s, r = document) => r.querySelector(s);
export const visible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
/** First visible element of the selectors. */
export const pick = (...sels) => sels.map((s) => $(s)).find(visible) || null;

let cur = null; // { steps, i, el, card, hole, target, opts }

function place() {
  if (!cur) return;
  const { card, hole } = cur;
  const t = cur.target;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (!t || !visible(t)) {
    hole.classList.add('off');
    card.classList.add('center');
    card.style.left = card.style.top = '';
    return;
  }
  const r = t.getBoundingClientRect();
  const pad = 6;
  hole.classList.remove('off');
  Object.assign(hole.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
  card.classList.remove('center');
  const cw = card.offsetWidth;
  const ch = card.offsetHeight;
  const gap = 14;
  let left;
  let top;
  if (r.right + gap + cw < vw - 8) { left = r.right + gap; top = r.top; } // right of a nav column
  else if (r.bottom + gap + ch < vh - 8) { left = r.left; top = r.bottom + gap; } // below a top-bar button
  else if (r.top - gap - ch > 8) { left = r.left; top = r.top - gap - ch; } // above a bottom-bar button
  else { left = (vw - cw) / 2; top = (vh - ch) / 2; }
  card.style.left = `${Math.max(8, Math.min(left, vw - cw - 8))}px`;
  card.style.top = `${Math.max(8, Math.min(top, vh - ch - 8))}px`;
}

function draw() {
  const { steps, opts } = cur;
  const s = steps[cur.i];
  try { s.before?.(); } catch {}
  const n = steps.length;
  const last = cur.i === n - 1;
  cur.card.replaceChildren(
    h('header.tour-head', h('span.tour-n', `${cur.i + 1} / ${n}`), h('h2', s.title),
      h('button.icon-btn.tour-x', { type: 'button', 'aria-label': 'Close the tour', onclick: () => endTour() }, '✕')),
    h('div.tour-body', ...[].concat(s.body()).filter(Boolean)),
    h('footer.tour-foot',
      cur.i === 0 && opts.onNever ? h('button.btn.btn-quiet.btn-sm', { type: 'button', onclick: () => { opts.onNever(); endTour(); } }, 'Don\'t show again')
        : cur.i === 0 ? h('span') : h('button.btn.btn-sm', { type: 'button', onclick: () => go(-1) }, 'Back'),
      h('span.grow'),
      s.action ? h('button.btn.btn-sm', { type: 'button', onclick: () => s.action.run() }, s.action.label) : null,
      h('button.btn.btn-primary.btn-sm', { type: 'button', onclick: () => { if (!last) return go(1); opts.onDone?.(); endTour(); } }, last ? (opts.doneLabel || 'Done') : 'Next')),
  );
  // after before() has laid the new page out
  requestAnimationFrame(() => {
    if (!cur) return;
    cur.target = s.target?.() || null;
    cur.target?.scrollIntoView?.({ block: 'nearest' });
    place();
    cur.card.querySelector('.tour-foot .btn-primary')?.focus();
  });
}

function go(d) {
  cur.i = Math.max(0, Math.min(cur.steps.length - 1, cur.i + d));
  draw();
}

function onKey(e) {
  if (!cur) return;
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endTour(); }
  else if (e.key === 'ArrowRight' && !typing) { e.stopPropagation(); if (cur.i < cur.steps.length - 1) go(1); }
  else if (e.key === 'ArrowLeft' && !typing) { e.stopPropagation(); go(-1); }
}

/** Re-aims the hole after the page redrew (view updates). */
export function reaimTour() {
  if (!cur) return;
  cur.target = cur.steps[cur.i].target?.() || null;
  place();
}
export const tourOpen = () => !!cur;

/**
 * @param {Array} steps
 * @param {{ label?: string, doneLabel?: string, onDone?: () => void, onEnd?: () => void, onNever?: () => void }} [opts]
 * onDone: the last step's main button; onEnd: any way the tour closes.
 */
export function runTour(steps, opts = {}, at = 0) {
  if (cur) endTour();
  const hole = h('div.tour-hole', { 'aria-hidden': 'true' });
  const card = h('section.tour-card', { role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.label || 'Tour' });
  const el = h('div.tour', hole, card);
  document.body.append(el);
  cur = { steps, i: at, el, card, hole, target: null, opts };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', place);
  document.addEventListener('scroll', place, true);
  draw();
}

export function endTour() {
  if (!cur) return;
  const { el, opts } = cur;
  el.remove();
  cur = null;
  window.removeEventListener('keydown', onKey, true);
  window.removeEventListener('resize', place);
  document.removeEventListener('scroll', place, true);
  opts.onEnd?.();
}

/** A one-card notice on the same dim layer (no hole), e.g. the "cookies = lost table" warning. */
export function runNotice({ title, body, label, doneLabel, onDone, onEnd }) {
  runTour([{ title, body }], { label, doneLabel, onDone, onEnd });
  cur.card.classList.add('tour-notice');
  cur.card.querySelector('.tour-n')?.remove();
}
