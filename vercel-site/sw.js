/* WE Sales Hub service worker (Phase 4 security closure).
   The app shell is precached; knowledge data is NEVER precached — it is
   fetched from the authenticated /api/data endpoint after login and only
   successful (200) responses are runtime-cached in a separate data cache
   for offline use. Logout deletes that data cache (see js/auth.js).
   Forms and every other /api/* call bypass the cache entirely.

   Phase 9 perf (P6/P8):
   - CORE precaches the complete boot shell: every script index.html
     loads eagerly (minified js/min/*), the app.js.* parts and
     app.manifest.json, so the app boots offline from precache alone
     (previously the app parts were runtime-cached only).
   - Admin-only JS (doccore/docengine/kbadmin/admin) is NOT precached;
     it runtime-caches via stale-while-revalidate when an admin loads
     it. textedit.js stays in CORE: it is the employee-side
     override-apply runtime.
   - /js/ and /css/ are stale-while-revalidate (cache versioning rides
     the CACHE name bump on every build), HTML stays network-first.
   - Shell assets are cached ONLY on r.ok responses — an error page can
     never poison the offline shell. */
var CACHE = 'wesmart-20261211214024';
var DATA_CACHE = CACHE + '-data';
var CORE = ['./', 'index.html', 'css/style.css', 'manifest.json', 'api/icon?s=192', 'api/icon?s=512',
  /*CORE_MIN*/'js/min/theme-init.js', 'js/min/xlsx-loader.js', 'js/min/auth.js', 'js/min/metric-core.js', 'js/min/store.js', 'js/min/parser.js', 'js/min/query-core.js', 'js/min/needs-core.js', 'js/min/reco-core.js', 'js/min/context-core.js', 'js/min/search.js', 'js/min/advisor.js', 'js/min/chat.js', 'js/min/forms.js', 'js/min/text-registry.js', 'js/min/textedit.js', 'js/min/app-loader.js', 'js/min/sw-register.js'/*/CORE_MIN*/,
  'js/app.manifest.json', /*APP_PARTS*/'js/app.js.0', 'js/app.js.1', 'js/app.js.2', 'js/app.js.3', 'js/app.js.4', 'js/app.js.5', 'js/app.js.6', 'js/app.js.7'/*/APP_PARTS*/];
self.addEventListener('install', function (e) {
  /* cache CORE items one by one: a single 404 (e.g. a missing icon) must not abort the whole SW install.
     Boot-fix round 2: precache with cache:'reload' — a plain c.add(u)
     can be answered by the HTTP cache (unversioned /js/* carried
     max-age=3600), precaching a stale generation under the new
     CACHE name and re-poisoning every self-heal. */
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(CORE.map(function (u) { return c.add(new Request(u, { cache: 'reload' })).catch(function () {}); }));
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
  /* Cross-origin requests (CDN scripts) go straight to the network:
     the SW must not proxy them (SRI/CORS belong to the page load). */
  if (url.origin !== self.location.origin) return;
  /* Boot-fix round 2: js/css are NETWORK-FIRST with revalidation.
     Stale-while-revalidate served the previous generation's chunks
     while the new index/manifest were already live, and its
     background fetch respected the HTTP cache (max-age=3600), so the
     "refresh" re-stored the same stale bytes — mixed generations
     that no purge could evict. Network-first with cache:'no-cache'
     revalidates (cheap 304s) and only falls back to Cache Storage
     offline. A page fetch with cache:'no-store'/'reload' (every
     app-loader boot fetch) is honored network-only. */
  if (url.pathname.indexOf('/js/') !== -1 || url.pathname.indexOf('/css/') !== -1) {
    e.respondWith(caches.open(CACHE).then(function (c) {
      var mode = e.request.cache;
      var netReq = (mode === 'no-store' || mode === 'reload')
        ? fetch(e.request.url, { cache: 'no-store' })
        : fetch(e.request.url, { cache: 'no-cache' });
      return netReq.then(function (r) {
        if (r && r.ok) c.put(e.request, r.clone());
        return r;
      }).catch(function () { return c.match(e.request); });
    }));
    return;
  }
  /* HTML: network-first so a new deploy's shell is picked up at once;
     cache only r.ok responses, fall back to the cached shell offline. */
  if (url.pathname.endsWith('.html') || url.pathname.endsWith('/')) {
    e.respondWith(fetch(e.request).then(function (r) {
      if (r && r.ok) { var cp = r.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, cp); }); }
      return r;
    }).catch(function () { return caches.match(e.request); }));
    return;
  }
  e.respondWith(caches.match(e.request).then(function (hit) {
    var net = fetch(e.request).then(function (r) {
      if (r && r.ok) { var cp = r.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, cp); }); }
      return r;
    }).catch(function () { return hit; });
    return hit || net;
  }));
});
