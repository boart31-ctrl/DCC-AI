// Anonymous end-of-part ratings (web/js/feedback.js → POST /api/feedback). Browser-safe, no Node imports.
// Stored by the host (Worker lobby table / Node data/feedback.jsonl); read by the maintainer with FEEDBACK_KEY.
const CATS = ['fun', 'story', 'ease'];
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

/** → a clean row, or null when the body is not a rating. */
export function normalizeFeedback(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const scores = {};
  for (const c of CATS) {
    const n = raw.scores?.[c];
    if (!Number.isInteger(n) || n < 1 || n > 5) return null;
    scores[c] = n;
  }
  const adventureId = str(raw.adventureId, 64);
  if (!/^[a-z0-9_-]{1,64}$/i.test(adventureId)) return null;
  return {
    at: now, adventureId, part: str(raw.part, 40) || 'Part 1', scores,
    message: str(raw.message, 1000),
    players: Number.isInteger(raw.players) && raw.players >= 0 && raw.players <= 50 ? raw.players : null,
    lang: /^[a-z]{2}$/.test(raw.lang ?? '') ? raw.lang : null,
  };
}
