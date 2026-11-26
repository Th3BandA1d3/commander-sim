// Offline support: the app shell is cached on install; card images are cached as you see them.
// Bump VERSION when you change any app file so phones pick up the update.
const VERSION = 'v3';
const SHELL = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png',
  'js/app.js', 'js/util.js', 'js/cards.js', 'js/mana.js', 'js/engine.js', 'js/ai.js', 'js/deckparse.js',
  'js/scryfall.js', 'js/edhrec.js', 'js/storage.js', 'js/save.js', 'js/ui/dom.js', 'js/ui/board.js', 'js/ui/scanner.js',
];
const IMG = 'img-' + VERSION;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open('shell-' + VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => !k.endsWith(VERSION)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname === 'cards.scryfall.io') {
    e.respondWith(caches.open(IMG).then(async (c) => (await c.match(e.request)) || fetch(e.request).then((r) => { if (r.ok || r.type === 'opaque') c.put(e.request, r.clone()); return r; })));
    return;
  }
  if (url.origin === location.origin) {
    // Network first so updates arrive quickly; fall back to the cache offline.
    e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open('shell-' + VERSION).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
  }
});
