/* App loader (brief 2.9): reads js/app.manifest.json, fetches each part, verifies byte size +
   SHA-256 (crypto.subtle) before executing. Falls back to the legacy sequential fetch
   (app.js.0, app.js.1, ... until 404) when the manifest is missing or crypto is unavailable.

   Phase 9 perf:
   - P1: Chart.js is lazy-loaded (SRI-pinned CDN build, same URL/hash the
     static tag carried) when the Targets charts first need it — a canvas
     appearing in the DOM, or a tap on a Targets entry — then the current
     view re-renders via WEUI.rerender so charts draw. The app's own
     typeof-Chart guard renders the text table meanwhile.
   - P3: the admin bundle (doccore/docengine/kbadmin/admin) loads only
     for an admin session: at boot when a stored admin token exists, or
     right after an admin login (WEAuth.login is wrapped so the app
     renders with WEAdmin ready). Employees get a minimal WEAdmin stub
     whose adminStats() replicates admin.js exactly (the one unguarded
     employee-reachable call, from Settings); every other WEAdmin entry
     point in the app is already admin-gated. textedit.js stays eager:
     it is the employee-side override-apply runtime, not admin UI. */
(function () {
  /* ---------- boot watchdog + self-heal (2026-12-10 boot-fix round 2) ----------
     The app must ALWAYS resolve to login or app within a bounded time.
     Round-1 lesson (Amr's phone): a mixed-generation chunk set failed
     SHA verification, the heal purged Cache Storage, but the legacy
     fallback then booted the SAME unverified mixed chunks (SyntaxError)
     and the HTTP cache (max-age=3600 on unversioned /js/*) re-poisoned
     every purge. Round 2 rules:
       1. NEVER boot chunks that fail SHA/size verification — refetch
          them with cache:'no-store' (bypasses SW stale hits AND the
          HTTP cache) and re-verify; legacy sequential load is only for
          a missing manifest / missing crypto, never for a mismatch.
       2. Every boot fetch is cache:'no-store', so one boot always reads
          one server generation.
       3. Self-heal evicts everything evictable (session token, ALL
          Cache Storage, ALL SW registrations) and then navigates with
          a cache-busting query so even a controlling old SW / HTTP
          cache cannot re-serve the poisoned shell.
       4. The watchdog is progress-aware (slow networks get time) and
          app-script crashes (window error before boot signal) heal
          immediately instead of waiting for the watchdog. */
  var HEAL_KEY = 'wesmart.bootHeal';
  var _bootT0 = Date.now();
  var _bootProgress = Date.now();
  var _bootError = '';
  function progress() { _bootProgress = Date.now(); }
  function noteBootError(msg) {
    if (_bootError) return;
    _bootError = String(msg || 'error').slice(0, 160);
    try { sessionStorage.setItem('wesmart.bootError', _bootError); } catch (e) {}
  }
  window.addEventListener('error', function (ev) {
    if (window.__wesmartBooted) return;
    var m = (ev && ev.message) || (ev && ev.error && ev.error.message) || 'script_error';
    noteBootError(m);
    /* a crash before the boot signal will never recover on its own */
    setTimeout(function () { if (!window.__wesmartBooted) selfHeal('app_crash'); }, 400);
  });
  window.addEventListener('unhandledrejection', function (ev) {
    if (window.__wesmartBooted) return;
    noteBootError((ev && ev.reason && ev.reason.message) || 'unhandled_rejection');
  });
  function healFlag() { try { return sessionStorage.getItem(HEAL_KEY) === '1'; } catch (e) { return false; } }
  function setHealFlag(v) { try { if (v) sessionStorage.setItem(HEAL_KEY, '1'); else sessionStorage.removeItem(HEAL_KEY); } catch (e) {} }
  function purgeStaleState() {
    try { sessionStorage.removeItem('wesmart.token'); sessionStorage.removeItem('wesmart.session'); } catch (e) {}
    var jobs = [];
    try {
      if (window.caches && caches.keys) jobs.push(caches.keys().then(function (ks) {
        return Promise.all(ks.map(function (k) { return caches.delete(k); }));
      }).catch(function () {}));
    } catch (e) {}
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
        jobs.push(navigator.serviceWorker.getRegistrations().then(function (rs) {
          return Promise.all(rs.map(function (r) { return r.unregister(); }));
        }).catch(function () {}));
      }
    } catch (e) {}
    return Promise.all(jobs);
  }
  function hardReload() {
    /* cache-busting navigation: a fresh URL cannot be answered from
       the HTTP cache or a stale SW shell cache */
    try {
      var u = location.pathname + '?wesmart-heal=' + Date.now() + (location.hash || '');
      location.replace(u);
    } catch (e) { location.reload(); }
  }
  function selfHeal(reason) {
    if (window.__wesmartBooted) return;
    if (healFlag()) { showRecovery(reason); return; }
    setHealFlag(true);
    purgeStaleState().then(hardReload);
  }
  function showRecovery(reason) {
    try {
      var view = document.getElementById('view');
      if (!view) return;
      var reasonTxt = '';
      try { reasonTxt = sessionStorage.getItem('wesmart.bootError') || _bootError || reason || ''; } catch (e) { reasonTxt = _bootError || reason || ''; }
      view.innerHTML = '<div class="card" role="alert"><h2>حصلت مشكلة في تحميل السيستم</h2>' +
        '<p>الصفحة ما كملتش تحميل. جرّب إعادة المحاولة، ولو المشكلة فضلت موجودة امسح الجلسة والكاش وسجل الدخول من جديد — بياناتك المحلية (المبيعات والمدفوعات) مش هتتمسح.</p>' +
        (reasonTxt ? '<p class="muted small" dir="ltr" style="text-align:left">boot: ' + String(reasonTxt).replace(/[<>&"]/g, '') + '</p>' : '') +
        '<div class="actions" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">' +
        '<button class="btn" id="bootRetry" type="button">إعادة المحاولة</button>' +
        '<button class="btn ghost" id="bootReset" type="button">مسح الجلسة والكاش</button></div></div>';
      var retry = document.getElementById('bootRetry');
      if (retry) retry.onclick = function () { setHealFlag(false); hardReload(); };
      var reset = document.getElementById('bootReset');
      if (reset) reset.onclick = function () { setHealFlag(false); purgeStaleState().then(hardReload); };
    } catch (e) {}
  }
  var _bootWatch = setInterval(function () {
    if (window.__wesmartBooted) {
      clearInterval(_bootWatch); setHealFlag(false);
      try { sessionStorage.removeItem('wesmart.bootError'); } catch (e) {}
      return;
    }
    /* progress-aware watchdog: heal only when boot has made NO
       progress for 12s, with a 30s absolute cap — a slow mobile
       network downloading verified chunks is not a failure */
    var now = Date.now();
    if (now - _bootProgress > 12000 || now - _bootT0 > 30000) {
      clearInterval(_bootWatch);
      selfHeal('watchdog');
    }
  }, 250);
  function fetchT(url, ms) {
    progress();
    /* cache:'no-store' on every boot fetch: one boot = one server
       generation, immune to SW stale hits and HTTP-cache poisoning */
    if (typeof AbortController === 'undefined') return fetch(url, { cache: 'no-store' });
    var ctl = new AbortController();
    var t = setTimeout(function () { try { ctl.abort(); } catch (e) {} }, ms || 10000);
    return fetch(url, { signal: ctl.signal, cache: 'no-store' }).then(function (r) { clearTimeout(t); progress(); return r; }, function (e) { clearTimeout(t); throw e; });
  }
  function fail() { selfHeal('load_failed'); }
  function run(bufs) {
    progress();
    var blob = new Blob(bufs, { type: 'text/javascript' });
    var s = document.createElement('script');
    s.src = URL.createObjectURL(blob);
    s.onerror = function () { noteBootError('app_script_blocked'); selfHeal('app_script_blocked'); };
    s.onload = function () {
      progress();
      /* loaded but never signalled boot = crashed during init */
      setTimeout(function () { if (!window.__wesmartBooted) selfHeal('app_no_boot_signal'); }, 3000);
    };
    document.body.appendChild(s);
  }
  function hex(buf) {
    return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  function legacy() {
    var bufs = [];
    (function next(i) {
      fetchT('js/app.js.' + i).then(function (r) {
        if (!r.ok) { if (i === 0) throw 0; boot(bufs); return null; }
        return r.arrayBuffer();
      }).then(function (b) { if (b) { bufs.push(b); next(i + 1); } })
        .catch(function () { /* a mid-sequence network failure must never boot a partial chunk set */ fail(); });
    })(0);
  }
  function verified(manifest) {
    var parts = manifest.parts || [];
    if (!parts.length || !(window.crypto && crypto.subtle)) { legacy(); return; }
    progress();
    function fetchPart(p) {
      return fetchT('js/' + p.file).then(function (r) {
        if (!r.ok) throw new Error('part ' + p.file);
        return r.arrayBuffer();
      }).then(function (b) {
        if (b.byteLength !== p.bytes) throw new Error('size ' + p.file);
        return crypto.subtle.digest('SHA-256', b).then(function (h) {
          if (hex(h) !== p.sha256) throw new Error('sha ' + p.file);
          progress();
          return b;
        });
      });
    }
    function attempt(round) {
      return Promise.all(parts.map(fetchPart)).then(function (bufs) { boot(bufs); }).catch(function (err) {
        var msg = String((err && err.message) || err || '');
        if (/^(sha|size|part) /.test(msg) && round < 2) {
          /* Mixed generations (stale SW/HTTP cache): refetch the whole
             set no-store and re-verify. NEVER boot a mismatched set —
             round 1's legacy fallback did exactly that and stranded
             Amr's phone on the recovery card. */
          noteBootError('chunk_mismatch_refetch');
          return attempt(round + 1);
        }
        noteBootError(msg || 'chunk_load_failed');
        selfHeal(/^(sha|size) /.test(msg) ? 'chunk_mismatch' : 'load_failed');
      });
    }
    attempt(0);
  }

  /* ---------- lazy script injection ---------- */
  var _scriptPromises = {};
  function loadScript(src, sri) {
    if (_scriptPromises[src]) return _scriptPromises[src];
    _scriptPromises[src] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return; settled = true;
        delete _scriptPromises[src]; reject(new Error('load_timeout:' + src));
      }, 10000);
      s.src = src;
      if (sri) { s.integrity = sri; s.crossOrigin = 'anonymous'; s.referrerPolicy = 'no-referrer'; }
      s.onload = function () { if (settled) return; settled = true; clearTimeout(timer); resolve(true); };
      s.onerror = function () { if (settled) return; settled = true; clearTimeout(timer); delete _scriptPromises[src]; reject(new Error('load_failed:' + src)); };
      document.head.appendChild(s);
    });
    return _scriptPromises[src];
  }

  /* ---------- P1: Chart.js on first Targets/charts need ---------- */
  var CHART_SRC = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js';
  var CHART_SRI = 'sha384-9nhczxUqK87bcKHh20fSQcTGD4qq5GhayNYSYWqwBkINBhOfQLg/P5HG5lF1urn4';
  var _chartPromise = null;
  function ensureChart() {
    if (typeof window.Chart !== 'undefined') return Promise.resolve(window.Chart);
    if (_chartPromise) return _chartPromise;
    _chartPromise = loadScript(CHART_SRC, CHART_SRI).then(function () {
      /* charts were skipped by the app's typeof guard on first render —
         re-render the current view so they draw now */
      if (document.getElementById('chDaily') && window.WEUI && WEUI.rerender) {
        try { WEUI.rerender(); } catch (e) {}
      }
      return window.Chart;
    }).catch(function () { _chartPromise = null; return null; });
    return _chartPromise;
  }
  window.WESMARTEnsureChart = ensureChart;
  function watchCharts() {
    if (!window.MutationObserver || !document.body) return;
    var mo = new MutationObserver(function () {
      if (document.getElementById('chDaily')) ensureChart();
    });
    mo.observe(document.body, { childList: true, subtree: true });
    /* warm the fetch as soon as a Targets entry is tapped, in parallel
       with the view render */
    document.addEventListener('pointerdown', function (e) {
      var t = e.target;
      var el = t && t.closest ? t.closest('[data-go="target"],[data-view="target"],[data-nav="target"]') : null;
      if (!el && t && t.closest) {
        var btn = t.closest('button,a');
        if (btn && /التارجت|التارجت|تارجت/.test(btn.textContent || '')) el = btn;
      }
      if (el) ensureChart();
    }, true);
  }

  /* ---------- P3: admin bundle only for admin sessions ---------- */
  var ADMIN_BUNDLE = ['js/min/doccore.js', 'js/min/docengine.js', 'js/min/quality-core.js', 'js/min/kbadmin.js', 'js/min/admin.js'];
  var _adminPromise = null, _adminLoaded = false;
  function isAdminSession() {
    try { var s = window.WEAuth && WEAuth.getSession && WEAuth.getSession(); return !!(s && s.role === 'admin'); } catch (e) { return false; }
  }
  function loadAdmin() {
    if (_adminLoaded) return Promise.resolve(true);
    if (_adminPromise) return _adminPromise;
    _adminPromise = ADMIN_BUNDLE.reduce(function (chain, src) {
      return chain.then(function () { return loadScript(src); });
    }, Promise.resolve()).then(function () {
      _adminLoaded = true;
      return true;
    }).catch(function () { _adminPromise = null; return false; });
    return _adminPromise;
  }
  window.WESMARTLoadAdmin = loadAdmin;
  /* Employee stub: adminStats replicates admin.js byte-for-byte in
     values; the gated entry points load the real bundle and re-render
     so the admin can repeat the tap (primary paths load the bundle
     before the app renders at all). */
  function installAdminStub() {
    if (window.WEAdmin) return;
    function gated() {
      loadAdmin().then(function (ok) {
        if (ok && window.WEUI && WEUI.rerender) { try { WEUI.rerender(); } catch (e) {} }
      });
    }
    window.WEAdmin = {
      _lazyStub: true,
      adminStats: function () {
        var a = (window.WEStore && WEStore.state && WEStore.state.admin) || {};
        return {
          editedPkgs: Object.keys(a.pkgOverrides || {}).length,
          customPkgFields: Object.keys(a.pkgCustomFields || {}).length,
          customSysFields: Object.keys(a.sysCustomFields || {}).length,
          editedSystems: Object.keys(a.sysOverrides || {}).length,
          addedPkgs: Object.keys(a.addedPackages || {}).reduce(function (x, k) { return x + a.addedPackages[k].length; }, 0),
          addedSystems: (a.addedSystems || []).length,
          hiddenPkgs: Object.keys(a.hiddenPackages || {}).length,
          hiddenSystems: Object.keys(a.hiddenSystems || {}).length
        };
      },
      isAdminAddedPkg: function () { return false; },
      renderAdminPanel: gated, openAddSystem: gated, openSystemEditor: gated,
      openAddPackage: gated, openCustomFields: gated, toggleHideSystem: gated,
      deleteSystem: gated, openPackageEditor: gated, toggleHidePackage: gated,
      deletePackage: gated, resetAllAdmin: gated,
      resetPackage: function () { gated(); return Promise.resolve(false); }
    };
  }
  function watchAdminSession() {
    /* post-login: hold the login resolution until the admin bundle is
       ready, so the first admin render already has WEAdmin */
    try {
      if (window.WEAuth && WEAuth.login && !WEAuth.login._lazyWrapped) {
        var origLogin = WEAuth.login;
        var wrapped = function (user, password) {
          return origLogin(user, password).then(function (res) {
            if (res && res.ok && res.role === 'admin') {
              return loadAdmin().then(function () { return res; });
            }
            return res;
          });
        };
        wrapped._lazyWrapped = true;
        WEAuth.login = wrapped;
      }
    } catch (e) {}
    /* backstop: token restored outside the login path */
    setInterval(function () {
      if (!_adminLoaded && isAdminSession()) loadAdmin();
    }, 2000);
  }

  function boot(bufs) {
    installAdminStub();
    watchCharts();
    watchAdminSession();
    if (isAdminSession()) {
      /* never let the admin bundle hang boot: race it with a 4s cap —
         the employee stub covers the gap and the bundle re-renders
         when it lands */
      var raced = false;
      var go = function () { if (!raced) { raced = true; run(bufs); } };
      setTimeout(go, 4000);
      loadAdmin().then(go);
    } else {
      run(bufs);
    }
  }

  fetchT('js/app.manifest.json').then(function (r) {
    if (!r.ok) throw 0;
    return r.json();
  }).then(verified).catch(function () { legacy(); });
})();
