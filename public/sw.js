// Service worker do Tocha 360: permite abrir a app e ver o mapa já visitado sem rede.
//  - páginas e dados públicos: rede primeiro, cópia guardada se não houver rede;
//  - ficheiros da app (JS, CSS, letras): cópia guardada, atualizada em segundo plano;
//  - mosaicos do mapa: guardados à medida que são vistos (limite de 600);
//  - área AMPT e envios: nunca guardados (sempre pela rede).
const VERSION = 'tocha360-v11';
const SHELL = `${VERSION}-app`;
const DATA = `${VERSION}-dados`;
const TILES = `${VERSION}-mapa`;
const MAX_TILES = 600;

const PRECACHE = [
  './',
  'css/styles.css',
  'js/app.js',
  'js/ui.js',
  'js/map.js',
  'js/picker.js',
  'js/icons.js',
  'js/store.js',
  'js/offline.js',
  'js/timeline.js',
  'js/i18n.js',
  'vendor/leaflet/leaflet.js',
  'vendor/leaflet/leaflet.css',
  'vendor/altcha/main/altcha.js',
  'vendor/altcha/i18n/pt-pt.js',
  'vendor/fonts/public-sans/index.css',
  'vendor/fonts/young-serif/latin-400.css',
  'img/tocha360.svg',
  'manifest.webmanifest',
  'privacidade.html',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL).then((c) => Promise.all(PRECACHE.map((u) => c.add(u).catch(() => null)))).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const isTile = (url) => url.hostname === 'tile.openstreetmap.org' || url.hostname === 'server.arcgisonline.com';
const PUBLIC_API = /\/api\/(config|occurrences|notices|photo-points|assets|photos\/)/;
const NEVER = /\/api\/(admin|auth|altcha|reports|subscriptions|track|parceiro)|\/(admin|parceiro)(\/|$|\?)/;

async function networkFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    const hit = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
    if (hit) return hit;
    if (req.mode === 'navigate') return (await caches.open(SHELL)).match('./');
    throw new Error('sem rede');
  }
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(req);
  const fresh = fetch(req)
    .then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    })
    .catch(() => hit);
  return hit || fresh;
}

async function tile(req) {
  const cache = await caches.open(TILES);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  try {
    const res = await fetch(req.url, { mode: 'cors', credentials: 'omit' });
    if (res.ok) {
      await cache.put(req.url, res.clone());
      const keys = await cache.keys();
      if (keys.length > MAX_TILES) await Promise.all(keys.slice(0, keys.length - MAX_TILES).map((k) => cache.delete(k)));
    }
    return res;
  } catch {
    return fetch(req);
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (isTile(url)) return event.respondWith(tile(req));
  if (url.origin !== self.location.origin || NEVER.test(url.pathname)) return;
  if (req.mode === 'navigate') return event.respondWith(networkFirst(req, DATA));
  if (PUBLIC_API.test(url.pathname)) return event.respondWith(networkFirst(req, DATA));
  event.respondWith(staleWhileRevalidate(req));
});
