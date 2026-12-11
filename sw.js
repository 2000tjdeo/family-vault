// 온라인이면 항상 최신 파일을 받고, 오프라인이면 마지막으로 받은 파일로 연다.
const C = 'family-vault-15';
const FILES = ['./', 'index.html', 'style.css', 'boot.js', 'app.js', 'vault.js', 'manifest.json', 'icon.svg'];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(C).then((c) => c.addAll(FILES))); });
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== C).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then((r) => {
    const copy = r.clone(); caches.open(C).then((c) => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request)));
});
