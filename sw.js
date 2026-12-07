/* Service Worker — Keuangan Pondok Pesantren
   Strategi: network-first untuk navigasi & aset (app selalu dapat versi terbaru
   dari server; update banner versi_kode tetap berfungsi), fallback cache saat offline.
   API (api.php) TIDAK PERNAH di-cache — data privat santri/wali. */
const CACHE = 'keuangan-v1';
const SHELL = [
  './',
  'index.html',
  'assets/style.css',
  'assets/app.js',
  'manifest.json',
  'assets/img/icon-192.png',
  'assets/img/icon-512.png',
  'assets/img/icon-maskable-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((u) => c.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  /* data privat: selalu lewat jaringan, jangan simpan di cache */
  if (url.pathname.endsWith('api.php') || url.pathname.includes('/api/')) return;

  /* navigasi (buka aplikasi): network-first, fallback cache saat offline.
     cache:'no-store' — JANGAN pakai HTTP cache browser: setelah git pull /
     tombol ⟳, index.html selalu diambil segar dari server (bila hosting tidak
     mengirim header .htaccess, cache heuristik browser tetap tidak dipakai). */
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req, { cache: 'no-store' })
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('index.html', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('index.html').then((m) => m || Response.error()))
    );
    return;
  }

  /* aset statis (js/css/gambar/manifest): network-first + simpan ke cache */
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && (res.type === 'basic' || res.type === 'default')) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((m) => m || Response.error()))
  );
});
