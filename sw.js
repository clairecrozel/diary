// Offline support. Serves the app from the phone's cache, then quietly fetches
// any newer version in the background so the next launch is up to date.
const CACHE = 'diary-v31';
const PIN_CACHE = 'diary-pins'; // journal pictures and the sync library, kept for offline use
const ASSETS = [
  './', 'index.html', 'styles.css', 'app.js', 'db.js', 'covers.js', 'gottman.js', 'sync.js', 'remote.js', 'firebase-config.js', 'manifest.webmanifest', 'pins.json',
  'Schoolbell.woff2', 'LondrinaSolid.woff2', 'Jost.woff2', 'BirthstoneBounce.woff2', 'Inspiration.woff2',
  'brush-1.svg', 'brush-2.svg', 'brush-3.svg',
  'house.jpg', 'road-1.jpg', 'road-2.jpg', 'road-3.jpg', 'road-4.jpg', 'road-5.jpg',
  'icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== PIN_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method === 'GET' && (req.url.startsWith('https://i.pinimg.com/') || req.url.startsWith('https://is1-ssl.mzstatic.com/') || req.url.startsWith('https://www.gstatic.com/firebasejs/'))) {
    e.respondWith((async () => {
      const cache = await caches.open(PIN_CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') e.waitUntil(cache.put(req, res.clone()));
      return res;
    })());
    return;
  }
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req, { ignoreSearch: true })
      || (req.mode === 'navigate' ? await cache.match('index.html') : undefined);
    const fresh = fetch(req).then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    }).catch(() => undefined);
    if (cached) { e.waitUntil(fresh); return cached; }
    return (await fresh) || new Response('Offline', { status: 503 });
  })());
});
