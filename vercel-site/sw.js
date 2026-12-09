/* WE Sales Hub service worker (Phase 4 security closure).
   The app shell is precached; knowledge data is NEVER precached — it is
   fetched from the authenticated /api/data endpoint after login and only
   successful (200) responses are runtime-cached in a separate data cache
   for offline use. Logout deletes that data cache (see js/auth.js).
   Forms and every other /api/* call bypass the cache entirely. */
var CACHE = 'wesmart-20261209163343';
var DATA_CACHE = CACHE + '-data';
var CORE = ['./', 'index.html', 'css/style.css', 'manifest.json', 'api/icon?s=192', 'api/icon?s=512',
  'js/auth.js', 'js/store.js', 'js/search.js', 'js/advisor.js', 'js/chat.js', 'js/parser.js', 'js/admin.js', 'js/forms.js', 'js/text-registry.js', 'js/textedit.js', 'js/app-loader.js'];
self.addEventListener('install', function (e) {
  /* cache CORE items one by one: a single 404 (e.g. a missing icon) must not abort the whole SW install */
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(CORE.map(function (u) { return c.add(u).catch(function () {}); }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE && k !== DATA_CACHE; }).map(function (k) { return caches.delete(k); }));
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
  /* Authenticated knowledge: network-first; cache ONLY 200 responses
     (a 401/503 must never poison the offline copy). */
  if (url.pathname.endsWith('/api/data')) {
    e.respondWith(fetch(e.request).then(function (r) {
      if (r && r.ok) { var cp = r.clone(); caches.open(DATA_CACHE).then(function (c) { c.put(e.request, cp); }); }
      return r;
    }).catch(function () {
      return caches.open(DATA_CACHE).then(function (c) { return c.match(e.request, { ignoreSearch: false }); })
        .then(function (hit) { return hit || new Response('{"ok":false,"reason":"offline"}', { status: 503, headers: { 'Content-Type': 'application/json' } }); });
    }));
    return;
  }
  if (url.pathname.indexOf('/api/') !== -1) return;
  if (url.pathname.indexOf('/js/') !== -1 || url.pathname.indexOf('/css/') !== -1 || url.pathname.endsWith('.html') || url.pathname.endsWith('/')) {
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
