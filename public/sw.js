const CACHE = 'krikbuzz-v2';
const OFFLINE_STATE = '/api/offline-state';
const SHELL = ['/', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  const url = new URL(req.url);

  // Offline scorecard: mirror live state/balls into a dedicated cache entry.
  if (url.pathname === '/api/matches/demo/state' || url.pathname === '/api/matches/demo/balls') {
    event.respondWith(
      fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(OFFLINE_STATE, copy));
        }
        return res;
      }).catch(async () => (await caches.match(OFFLINE_STATE)) || new Response(JSON.stringify({ offline: true }), {
        status: 503, headers: { 'Content-Type': 'application/json' },
      }))
    );
    return;
  }

  if (url.pathname.startsWith('/api/')) return;

  // HTML shell must be network-first so deploys never leave users on stale JS.
  if (req.mode === 'navigate' || url.pathname === '/') {
    event.respondWith(
      fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('/', copy));
        }
        return res;
      }).catch(() => caches.match('/'))
    );
    return;
  }

  // Hashed assets are immutable: cache-first is safe and fast.
  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    }))
  );
});
