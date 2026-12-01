/* เก็บไฟล์หน้าแอปไว้ในเครื่อง (ไม่เก็บข้อมูลจากฐานข้อมูล) เมื่ออัปเดตไฟล์ ให้เปลี่ยนเลข CACHE */
const CACHE = 'mark-shell-sheets7-20261201-r81-quiet-refresh-logo2';
const SHELL = ['./', 'index.html', 'app.js?v=sheets7-20261201-r81-quiet-refresh', 'config.js', 'gas-bridge.js', 'pwa.js', 'manifest.webmanifest', 'icons/icon-192.png'];
const CDN = ['unpkg.com', 'cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(k => k.startsWith('mark-shell-') && k !== CACHE).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  const put = res => { if (res.ok || res.type === 'opaque') { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(req, copy))); } return res; };
  if (url.origin === self.location.origin) {
    // r81: app.js มีเลขเวอร์ชันในลิงก์ (ไฟล์เดิมไม่เปลี่ยน) จึงใช้จากเครื่องทันที ไม่ต้องถามเน็ตทุกครั้งที่เปิดแอป
    if (url.pathname.endsWith('/app.js') && url.searchParams.has('v')) {
      e.respondWith(caches.match(req).then(r => r || fetch(req).then(put)));
      return;
    }
    // ไฟล์ของแอป: เอาของใหม่จากเน็ตก่อน ถ้าไม่มีเน็ตจึงใช้ของในเครื่อง
    e.respondWith(fetch(req, { cache: 'no-cache' }).then(put).catch(() => caches.match(req).then(r => r || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
  } else if (CDN.includes(url.hostname)) {
    const net = fetch(req).then(put);
    e.respondWith(caches.match(req).then(r => r || net));
    e.waitUntil(net.catch(() => {}));
  }
});
