/* WE Smart service worker — network-first for data/API, cache-first for static shell. */
var CACHE = 'wesmart-20261208074541';
var CORE = ['./', 'index.html', 'css/style.css', 'manifest.json', 'api/icon?s=192', 'api/icon?s=512',
  'js/auth.js', 'js/store.js', 'js/search.js', 'js/advisor.js', 'js/chat.js', 'js/parser.js', 'js/admin.js', 'js/forms.js', 'js/app-loader.js'];
self.addEventListener('install', function (e) {
  /* cache CORE items one by one: a single 404 (e.g. a missing icon) must not abort the whole SW install */
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(CORE.map(function (u) { return c.add(u).catch(function () {}); }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  /* Phase 8 font resilience: Google Fonts serves per-UA unicode-range woff2
     subsets with rotating URLs, so install-time precache of exact woff2
     files is not safely determinable. Instead cache the font CSS + woff2
     at runtime (stale-while-revalidate): after the first online visit the
     Alexandria/Cairo subsets this device actually uses work offline.
     CSP already allows fonts.googleapis.com (style-src) and
     fonts.gstatic.com (font-src); this changes no CSP or build hashes. */
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(CACHE).then(function (c) {
      return c.match(e.request).then(function (hit) {
        var net = fetch(e.request).then(function (r) {
          if (r && (r.ok || r.type === 'opaque')) c.put(e.request, r.clone());
          return r;
        }).catch(function () { return hit; });
        return hit || net;
      });
    }));
    return;
  }
  if (url.pathname.indexOf('/api/') !== -1) return;
  if (url.pathname.indexOf('/data/') !== -1 || url.pathname.indexOf('/forms/') !== -1 || url.pathname.indexOf('/js/') !== -1 || url.pathname.indexOf('/css/') !== -1 || url.pathname.endsWith('.html') || url.pathname.endsWith('/')) {
    e.respondWith(fetch(e.request).then(function (r) {
      var cp = r.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, cp); }); return r;
    }).catch(function () { return caches.match(e.request); }));
    return;
  }
  e.respondWith(caches.match(e.request).then(function (hit) {
    var net = fetch(e.request).then(function (r) {
      var cp = r.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, cp); }); return r;
    }).catch(function () { return hit; });
    return hit || net;
  }));
});
