// Lưu sẵn app để mở được cả khi không có mạng (để dùng Bluetooth)
const BAN = 'cuacuon-v7';
const TEP = ['./', 'index.html', 'app.css', 'app.js', 'mqtt-mini.js', 'qrcode.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'apple-touch-icon.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(BAN).then((c) => c.addAll(TEP))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== BAN).map((k) => caches.delete(k)))));
  self.clients.claim();
});
// Có mạng thì lấy bản mới nhất, mất mạng thì dùng bản đã lưu
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    const sao = r.clone(); caches.open(BAN).then((c) => c.put(e.request, sao)); return r;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))));
});
