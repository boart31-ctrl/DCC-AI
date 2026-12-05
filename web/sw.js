// The System — service worker. Caches the app shell only.
// Never touches /ws, /pack/* (images, audio), /qr or anything else dynamic.

const CACHE = 'system-shell-v117';
const SHELL = [
  '/',
  '/gm',
  '/play',
  '/stage',
  '/css/base.css',
  '/css/gm.css',
  '/css/play.css',
  '/css/phone-nav.css',
  '/css/phone-combat.css',
  '/css/stage.css',
  '/css/tool.css',
  '/css/start.css',
  '/js/start.js',
  '/js/tvcode.js',
  '/js/folder-backup.js',
  '/js/tour.js',
  '/js/gm-link.js',
  '/js/spotlight.js',
  '/js/play-tour.js',
  '/js/feedback.js',
  '/js/voice-review.js',
  '/js/chase-phone.js',
  '/css/sheet.css',
  '/js/client.js',
  '/js/gm.js',
  '/js/gm-origins.js',
  '/js/gm-prep.js',
  '/js/prep-bench.js',
  '/js/danger.js',
  '/js/danger-bar.js',
  '/js/prep-danger.js',
  '/js/play.js',
  '/js/i18n.js',
  '/js/i18n-cs.js',
  '/js/stage.js',
  '/js/rules.js',
  '/js/ui.js',
  '/js/sheet.js',
  '/js/builder.js',
  '/js/dicelog.js',
  '/js/library.js',
  '/js/combat.js',
  '/js/statblock.js',
  '/js/gm-scenes.js',
  '/js/gm-audio.js',
  '/js/voice.js',
  '/js/stingers.js',
  '/js/show-audio.js',
  '/js/sfx.js',
  '/js/gm-sound.js',
  '/css/sound.css',
  '/css/prep.css',
  '/css/evening-tools.css',
  '/js/evening-tools.js',
  '/js/evening.js',
  '/js/director.js',
  '/js/evening-scene.js',
  '/js/prep-checks.js',
  '/js/check-dc.js',
  '/css/evening.css',
  '/css/evening-scene.css',
  '/css/map.css',
  '/js/map-view.js',
  '/js/gm-maps.js',
  '/js/gm-rules.js',
  '/js/gm-whatnow.js',
  '/js/gm-loot.js',
  '/js/marks.js',
  '/js/gm-ach.js',
  '/js/gm-ach-batch.js',
  '/js/gm-tables.js',
  '/js/gm-quick.js',
  '/js/json-zip.js',
  '/js/gm-table-editor.js',
  '/js/whatnow.js',
  '/js/gm-encounter.js',
  '/js/gm-battlemap.js',
  '/js/lib-picker.js',
  '/js/creator.js',
  '/js/gm-reaction.js',
  '/js/rx-phone.js',
  '/js/level-up.js',
  '/js/scenes/map.js',
  '/js/scenes/chase.js',
  '/js/scenes/director.js',
  '/js/scenes/common.js',
  '/js/scenes/lobby.js',
  '/js/scenes/explore.js',
  '/js/scenes/boss.js',
  '/js/scenes/loot.js',
  '/js/scenes/countdown.js',
  '/js/scenes/roll.js',
  '/js/scenes/recap.js',
  '/js/scenes/builds.js',
  '/js/scenes/blank.js',
  '/js/scenes/combat.js',
  '/js/scenes/finale.js',
  '/js/scenes/npc.js',
  '/js/combat-sfx.js',
  '/js/ticker.js',
  '/js/crawlers.js',
  '/js/gm-crawlers.js',
  '/js/gm-grind.js',
  '/js/gm-survival.js',
  '/js/ui-art.js',
  '/css/ui-art.css',
  '/css/scenes-combat.css',
  '/css/gm-combat.css',
  '/css/scenes.css',
  '/css/neon.css',
  '/css/gm-scenes.css',
  '/css/msgcenter.css',
  '/js/msgcenter.js',
  '/js/rollpad.js',
  '/js/give-once.js',
  '/js/glossary.js',
  '/css/rollpad.css',
  '/js/initiative.js',
  '/js/campaigns.js',
  '/fonts/barlow-condensed-latin-800-italic.woff2',
  '/fonts/barlow-condensed-latin-900-italic.woff2',
  '/fonts/barlow-condensed-latin-800-normal.woff2',
  '/fonts/barlow-semi-condensed-latin-500-normal.woff2',
  '/fonts/barlow-semi-condensed-latin-600-normal.woff2',
  '/fonts/barlow-semi-condensed-latin-700-normal.woff2',
  '/fonts/barlow-latin-400-normal.woff2',
  '/fonts/barlow-latin-500-normal.woff2',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/maskable-512.png',
];
const SHELL_SET = new Set(SHELL);

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => {}))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const path = url.pathname;
  if (path === '/ws' || path.startsWith('/pack/') || path.startsWith('/qr')) return;

  // Pages are matched without their query/hash (/play?room=ABCD -> /play).
  const key = path.endsWith('.html') ? path.replace(/\.html$/, '').replace(/\/index$/, '/') : path;
  if (!SHELL_SET.has(key)) return;

  // Network first (the host is on the LAN and code changes during development),
  // fall back to cache when the host is briefly unreachable.
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(key).then((hit) => hit || Response.error())),
  );
});
