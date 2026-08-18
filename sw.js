const VERSION = '2026.08.17.04';
const CACHE   = `tetrix-${VERSION}`;
const FILES   = ['./', './index.html', './style.css', './pieces.js',
                 './audio.js', './game.js', './manifest.json', './icon.svg'];

// Precache with cache:'reload' so a new VERSION always pulls fresh bytes.
// Plain addAll() is allowed to answer from the browser's HTTP cache, which
// can leave a new build running against a previous file.
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => Promise.all(
      FILES.map(f => fetch(f, { cache: 'reload' })
        .then(res => (res && res.ok) ? c.put(f, res) : null)
        .catch(() => null))
    ))
  );
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then(clients => clients.forEach(c => c.postMessage({ type: 'NEW_VERSION', version: VERSION })))
  );
});

// cache-first, with a background refresh so the next load picks up changes
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request).then(hit => {
      const net = fetch(e.request).then(res => {
        if (res && res.ok) caches.open(CACHE).then(c => c.put(e.request, res.clone()));
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});
