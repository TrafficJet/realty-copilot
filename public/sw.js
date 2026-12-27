// RealtyCopilot service worker: keeps the app usable when the connection drops.
// Pages always come from the network; only if that fails do we show the offline page.
const CACHE = 'rc-shell-v1';
const SHELL = ['/offline/', '/icons/icon-192.png', '/favicon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.mode !== 'navigate') return; // API calls, images and scripts go straight to the network
  event.respondWith(
    fetch(req).catch(() => caches.match('/offline/').then((r) => r || new Response('You are offline.', { status: 503, headers: { 'Content-Type': 'text/plain' } })))
  );
});
