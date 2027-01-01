// Offline support: the app shell is cached on install; card images are cached as you see them.
// Bump VERSION when you change any app file so phones pick up the update.
const VERSION = 'v1.209';
const SHELL = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png',
  'js/app.js', 'js/guide.js', 'js/util.js', 'js/cards.js', 'js/parts.js', 'js/mana.js', 'js/engine.js', 'js/ai.js', 'js/deckparse.js',
  'js/scryfall.js', 'js/edhrec.js', 'js/storage.js', 'js/save.js', 'js/bounty.js', 'js/planechase.js', 'js/archenemy.js', 'js/oathbreaker.js', 'js/systems.js', 'js/vote.js', 'js/data/bounties.js', 'js/data/planes.js', 'js/data/schemes.js', 'js/ui/bountyui.js', 'js/ui/planeui.js', 'js/ui/schemeui.js', 'js/analysis.js', 'js/reportcard.js', 'js/tokens.js', 'js/achievements.js', 'js/starters.js', 'js/devfixes.js', 'js/rulefixes.js', 'js/data/keywords.js', 'js/data/creaturetypes.js', 'js/data/progress.js', 'js/data/meld.js', 'js/dictionary.js', 'js/ui/dictionary.js', 'js/sim.js', 'js/simworker.js', 'js/ui/lab.js', 'js/theme.js', 'js/holidays.js', 'js/ui/holifx.js', 'js/quick.js', 'js/gauntlet.js', 'js/recap.js', 'js/ui/fx.js', 'js/ui/dom.js', 'js/ui/hold.js', 'js/ui/board.js', 'js/ui/scanner.js', 'js/ui/devui.js', 'js/ui/onlinelab.js', 'js/ui/report.js', 'js/net.js', 'js/friends.js', 'js/ui/explain.js', 'js/tutorials.js', 'js/tutorial.js', 'js/data/tutorial-cards.js', 'js/data/creature-types.js', 'js/backup.js', 'js/fill.js', 'js/counts.js', 'js/dungeons.js', 'js/custom.js', 'js/faces.js', 'js/art.js', 'js/stepbuild.js', 'js/stats.js', 'js/ui/flipbook.js', 'js/binderstyles.js', 'img/custom/aetheris.png', 'img/custom/aetheris-art.jpg',
];
const IMG = 'img-v1'; // kept across app updates so card art doesn't re-download
const MAX_IMAGES = 3000;
let trimming = false;
async function trim(c) {
  if (trimming) return; trimming = true;
  try { const keys = await c.keys(); for (let i = 0; i < keys.length - MAX_IMAGES; i++) await c.delete(keys[i]); } finally { trimming = false; }
}

self.addEventListener('install', (e) => {
  // cache: 'reload' skips the browser's HTTP cache so a new version never stores a stale file.
  e.waitUntil(caches.open('shell-' + VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => !k.endsWith(VERSION) && k !== IMG).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname === 'cards.scryfall.io') {
    // Card images: cache-first. Fetch with CORS so the cached copy is a normal response (opaque
    // responses take far more storage quota); fall back to a plain request if CORS isn't offered.
    e.respondWith(caches.open(IMG).then(async (c) => {
      const hit = await c.match(e.request.url);
      if (hit) return hit;
      try {
        const r = await fetch(e.request.url, { mode: 'cors', credentials: 'omit' });
        if (r.ok) { c.put(e.request.url, r.clone()); trim(c); }
        return r;
      } catch { return fetch(e.request); }
    }));
    return;
  }
  if (url.origin === location.origin) {
    // Network first so updates arrive quickly; fall back to the cache offline.
    e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => { const copy = r.clone(); caches.open('shell-' + VERSION).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
  }
});
