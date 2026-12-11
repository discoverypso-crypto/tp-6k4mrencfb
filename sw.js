// 오프라인에서도 열리게 — 판이 바뀌면 VER을 올린다(build.sh pad가 고친다)
const VER = 'prompter-pad-v12111246';
const FILES = ['./', 'index.html', 'common.js', 'manifest.json', 'icon-180.png', 'icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VER).then((c) => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VER).map((k) => caches.delete(k))))); self.clients.claim(); });
// 인터넷이 되면 새 판을 먼저, 안 되면 저장해 둔 것
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(VER).then((ca) => ca.put(e.request, c)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then((m) => m || caches.match('index.html'))));
});
