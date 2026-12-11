// 오프라인에서도 열리도록 앱 파일을 캐시한다.
// ponytail: 캐시 우선이라 파일을 고치면 아래 버전 숫자를 올려야 새 버전이 나간다.
const C = 'family-vault-1';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'vault.js', 'manifest.json', 'icon.svg'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(C).then((c) => c.addAll(FILES))));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== C).map((k) => caches.delete(k))))));
self.addEventListener('fetch', (e) => e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request))));
