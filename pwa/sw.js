// Service worker for the installed app. Built by vite.config.ts, which fills in BUILD and FILES.
// Keeps this build's own files (script, styles, fonts, icons) so the table opens without a network.
// Card art is not here: it lives in the browser's IndexedDB, where Art Sync puts it. Requests to other sites
// (card data API, Supabase, Google) are never touched.
const BUILD = '__BUILD__';
const FILES = __FILES__;
const CACHE = `table-${BUILD}`;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

// The page asks for this when the person presses Refresh on the update notice.
self.addEventListener('message', (e) => { if (e.data === 'skip-waiting') self.skipWaiting(); });

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('table-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/version.json')) return; // the update check always asks the network

  if (req.mode === 'navigate') {
    // The page itself: newest from the network, the kept copy when offline.
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) { const c = await caches.open(CACHE); await c.put('./', res.clone()); }
        return res;
      } catch {
        const c = await caches.open(CACHE);
        return (await c.match('./')) ?? (await c.match('index.html')) ?? Response.error();
      }
    })());
    return;
  }

  // Build files have content hashes in their names, so a kept copy is always right.
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') await c.put(req, res.clone());
    return res;
  })());
});
