/* Hors ligne : on sert le cache d'abord, puis on le met à jour en arrière-plan.
   Après une mise à jour du code, change le numéro de CACHE ci-dessous. */
var CACHE = 'memoire-v2';
var FILES = ['./', 'index.html', 'style.css', 'data.js', 'core.js', 'app.js',
  'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request).then(function (hit) {
    var net = fetch(e.request).then(function (r) {
      if (r && r.ok && new URL(e.request.url).origin === location.origin) {
        var cp = r.clone();
        caches.open(CACHE).then(function (c) { c.put(e.request, cp); });
      }
      return r;
    }).catch(function () { return hit; });
    return hit || net;
  }));
});
