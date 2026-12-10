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
  function fail() {
    document.body.insertAdjacentHTML('beforeend', '<div style="padding:16px;color:#b00">حصلت مشكلة في تحميل السيستم، حدّث الصفحة</div>');
  }
  function run(bufs) {
    var blob = new Blob(bufs, { type: 'text/javascript' });
    var s = document.createElement('script');
    s.src = URL.createObjectURL(blob);
    document.body.appendChild(s);
  }
  function hex(buf) {
    return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  function legacy() {
    var bufs = [];
    (function next(i) {
      fetch('js/app.js.' + i).then(function (r) {
        if (!r.ok) { if (i === 0) throw 0; boot(bufs); return null; }
        return r.arrayBuffer();
      }).then(function (b) { if (b) { bufs.push(b); next(i + 1); } })
        .catch(function () { if (i === 0) fail(); else boot(bufs); });
    })(0);
  }
  function verified(manifest) {
    var parts = manifest.parts || [];
    if (!parts.length || !(window.crypto && crypto.subtle)) { legacy(); return; }
    var bufs = new Array(parts.length);
    var jobs = parts.map(function (p, i) {
      return fetch('js/' + p.file).then(function (r) {
        if (!r.ok) throw new Error('part ' + p.file);
        return r.arrayBuffer();
      }).then(function (b) {
        if (b.byteLength !== p.bytes) throw new Error('size ' + p.file);
        return crypto.subtle.digest('SHA-256', b).then(function (h) {
          if (hex(h) !== p.sha256) throw new Error('sha ' + p.file);
          bufs[i] = b;
        });
      });
    });
    Promise.all(jobs).then(function () { boot(bufs); }).catch(function () { legacy(); });
  }

  /* ---------- lazy script injection ---------- */
  var _scriptPromises = {};
  function loadScript(src, sri) {
    if (_scriptPromises[src]) return _scriptPromises[src];
    _scriptPromises[src] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      if (sri) { s.integrity = sri; s.crossOrigin = 'anonymous'; s.referrerPolicy = 'no-referrer'; }
      s.onload = function () { resolve(true); };
      s.onerror = function () { delete _scriptPromises[src]; reject(new Error('load_failed:' + src)); };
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
  var ADMIN_BUNDLE = ['js/min/doccore.js', 'js/min/docengine.js', 'js/min/kbadmin.js', 'js/min/admin.js'];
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
      loadAdmin().then(function () { run(bufs); });
    } else {
      run(bufs);
    }
  }

  fetch('js/app.manifest.json').then(function (r) {
    if (!r.ok) throw 0;
    return r.json();
  }).then(verified).catch(function () { legacy(); });
})();
