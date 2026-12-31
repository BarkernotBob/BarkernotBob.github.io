// sw.js — lets the game install and play offline (local play; online rooms need the network).
// The build fills in FILES (the page and its icons, kept at install) and VERSION (a hash of every
// file), so a new build installs as a new cache and the old one is dropped. The page itself is
// fetched fresh when the network is there, from the cache when not. A room's textures and models are
// kept the first time they load, so a table played once plays offline (both rooms up front would be
// about 8 MB on a phone's data).
const VERSION = "470f97ecc5f6";
const FILES = ["apple-touch-icon.png","icon-192.png","icon-512.png","index.html","manifest.webmanifest","replays/wild-west-1.json"];
const CACHE = 'game-' + VERSION;

self.addEventListener('install', (e) => {
    e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
    e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('game-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
    const req = e.request;
    if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
    if (req.mode === 'navigate') {
        e.respondWith(fetch(req).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put('index.html', copy)); } return r; }).catch(() => caches.match('index.html', { ignoreSearch: true })));
        return;
    }
    e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((r) => {
        if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return r;
    })));
});
