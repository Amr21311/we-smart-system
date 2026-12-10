/* boot-resilience-test (2026-12-10 boot-fix): the live site stranded on
   «⏳ جارٍ التحميل…» because Phase 9's CSP tightening dropped `blob:`
   from script-src while app-loader executes the app via a Blob URL —
   the browser blocked the app script silently and nothing rendered.
   Permanent guards:
   1) CSP script-src must allow blob: (root-cause regression).
   2) v1 / corrupted / expired stored tokens resolve to a clean
      no-session state (login), never a hang.
   3) /api/data 401 (stale/revoked session) clears the stored token and
      rejects with a typed auth error so boot lands on login.
   4) app-loader chunk/SHA mismatch self-heals exactly once (purge +
      reload) and never loops; watchdog + recovery card exist so boot
      can never sit on infinite loading again. */
'use strict';
const fs = require('fs'); const path = require('path'); const vm = require('vm'); const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra || ''); } }

/* ---------- 1) CSP regression ---------- */
(function () {
  const vj = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel-site/vercel.json'), 'utf8'));
  let csp = '';
  (vj.headers || []).forEach(h => (h.headers || []).forEach(x => { if (x.key === 'Content-Security-Policy') csp = x.value; }));
  const scriptSrc = (csp.match(/script-src ([^;]*)/) || [])[1] || '';
  t('CSP script-src allows blob: (app executes via Blob URL)', /(^|\s)blob:(\s|$)/.test(scriptSrc), scriptSrc);
  t('CSP keeps script-src-attr none', /script-src-attr 'none'/.test(csp));
  const loader = fs.readFileSync(path.join(ROOT, 'vercel-site/js/app-loader.js'), 'utf8');
  t('app-loader still executes via Blob (CSP need is real)', loader.includes('new Blob(') && loader.includes('createObjectURL'));
  t('boot watchdog present (progress-aware bound)', loader.includes('__wesmartBooted') && loader.includes('12000') && loader.includes('30000'));
  t('boot fetches bypass caches (no-store)', loader.includes("cache: 'no-store'"));
  t('chunk mismatch refetches + re-verifies (never legacy-boots mixed chunks)', loader.includes('chunk_mismatch_refetch') && !loader.includes('after one heal attempt, fall back to legacy'));
  t('app crash before boot signal heals immediately', loader.includes('app_crash') && loader.includes('app_no_boot_signal'));
  t('self-heal present (purge + cache-busting navigation)', loader.includes('wesmart.bootHeal') && loader.includes('purgeStaleState') && loader.includes('wesmart-heal='));
  t('recovery card present (never infinite loading)', loader.includes('bootRetry') && loader.includes('bootReset'));
  t('loadScript has a timeout', loader.includes('load_timeout'));
  t('admin bundle raced with a cap', loader.includes('setTimeout(go, 4000)'));
  const swr = fs.readFileSync(path.join(ROOT, 'vercel-site/js/sw-register.js'), 'utf8');
  t('SW controllerchange one-time reload guard', swr.includes('controllerchange') && swr.includes('wesmart.swReload'));
  const app = fs.readFileSync(path.join(ROOT, 'app-v2-source.js'), 'utf8');
  t('app signals boot to watchdog', app.includes('window.__wesmartBooted = true'));
  t('app boot signal only after successful render', app.includes('boot signal only AFTER a successful render'));
  t('app init failure falls back to login render', app.includes('__wesmartBootError') && app.includes("renderLogin($('#view'))"));
  t('app auth-error path lands on login', app.includes('err.auth') && app.includes('انتهت الجلسة'));
  /* round 2: eviction-proof caching */
  const cc = src => { const h = (vj.headers || []).find(x => x.source === src); const c = h && (h.headers || []).find(x => x.key === 'Cache-Control'); return c ? c.value : ''; };
  t('unversioned /js/min/* served no-cache', cc('/js/min/(.*)') === 'no-cache', cc('/js/min/(.*)'));
  t('unversioned /js/app.js.* served no-cache', cc('/js/app.js.(.*)') === 'no-cache', cc('/js/app.js.(.*)'));
  t('app manifest served no-cache', cc('/js/app.manifest.json') === 'no-cache', cc('/js/app.manifest.json'));
  const sw = fs.readFileSync(path.join(ROOT, 'vercel-site/sw.js'), 'utf8');
  t('SW precache bypasses HTTP cache (reload requests)', sw.includes("cache: 'reload'"));
  t('SW js/css network-first with revalidation', sw.includes("cache: 'no-cache'") && sw.includes("cache: 'no-store'"));
  t('SW activate evicts non-current caches + claims clients', sw.includes('caches.delete(k)') && sw.includes('clients.claim()'));
  const storeSrc = fs.readFileSync(path.join(ROOT, 'vercel-site/js/store.js'), 'utf8');
  t('store typed LS guard preserves corrupt shapes under backup key', storeSrc.includes('shape-backup'));
})();

/* ---------- 2) stored-token resolution ---------- */
(function () {
  const store = {};
  global.sessionStorage = {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  };
  global.localStorage = global.sessionStorage;
  delete require.cache[require.resolve(path.join(ROOT, 'vercel-site/js/auth.js'))];
  const A = require(path.join(ROOT, 'vercel-site/js/auth.js'));
  const b64u = s => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const future = Math.floor(Date.now() / 1000) + 3600;
  const past = Math.floor(Date.now() / 1000) - 60;
  store['wesmart.token'] = b64u('admin.' + future) + '.sig';
  const s1 = A.getSession();
  t('v1 token parses to a session (grace window)', !!s1 && s1.role === 'admin');
  store['wesmart.token'] = b64u(JSON.stringify({ v: 2, role: 'viewer', exp: future, jti: 'x' })) + '.sig';
  const s2 = A.getSession();
  t('v2 token parses to a session', !!s2 && s2.role === 'viewer');
  store['wesmart.token'] = 'not-a-token';
  t('corrupted token -> no session (login)', A.getSession() === null);
  store['wesmart.token'] = b64u('admin.' + past) + '.sig';
  t('expired token -> no session', A.getSession() === null);
  t('expired token is cleared from storage', !store['wesmart.token']);
  store['wesmart.token'] = b64u('{broken json') + '.sig';
  t('broken JSON payload -> no session', A.getSession() === null);
  delete store['wesmart.token'];
  t('no token -> no session', A.getSession() === null);
})();

/* ---------- 3) /api/data 401 clears the session ---------- */
async function store401() {
  const lsMap = {};
  global.localStorage = { getItem: k => (k in lsMap ? lsMap[k] : null), setItem: (k, v) => { lsMap[k] = String(v); }, removeItem: k => { delete lsMap[k]; } };
  let logoutCalls = 0;
  global.WEAuth = {
    authHeaders: h => Object.assign({}, h, { Authorization: 'Bearer stale-v1-token' }),
    getSession: () => ({ role: 'admin', exp: 9999999999 }),
    logout: () => { logoutCalls++; }
  };
  global.fetch = () => Promise.resolve({ ok: false, status: 401, text: () => Promise.resolve('{"ok":false}') });
  delete require.cache[require.resolve(path.join(ROOT, 'vercel-site/js/store.js'))];
  const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
  let err = null;
  try { await S.loadKnowledge(); } catch (e) { err = e; }
  t('data 401 rejects loadKnowledge', !!err);
  t('data 401 rejection is a typed auth error', !!err && err.auth === true && err.status === 401, err && String(err.message));
  t('data 401 clears the stored session (logout)', logoutCalls >= 1, 'logoutCalls=' + logoutCalls);
  t('data 401 leaves no knowledge loaded', !S.state.K);
}

/* ---------- 4) app-loader mismatch self-heal (vm) ---------- */
function loaderRun(healPreset) {
  return new Promise(resolve => {
    const src = fs.readFileSync(path.join(ROOT, 'vercel-site/js/app-loader.js'), 'utf8');
    const ssMap = {};
    if (healPreset) ssMap['wesmart.bootHeal'] = '1';
    let reloads = 0; const fetched = [];
    const viewEl = { innerHTML: '' };
    const sandbox = {
      console, setTimeout, clearTimeout, setInterval, clearInterval, Promise,
      sessionStorage: { getItem: k => (k in ssMap ? ssMap[k] : null), setItem: (k, v) => { ssMap[k] = String(v); }, removeItem: k => { delete ssMap[k]; } },
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      addEventListener: () => {},
      location: { reload: () => { reloads++; }, replace: () => { reloads++; }, pathname: '/', hash: '' },
      navigator: {},
      Blob: class { constructor(parts) { this.parts = parts; } },
      URL: { createObjectURL: () => 'blob:fake' },
      AbortController,
      crypto: crypto.webcrypto,
      fetch: url => {
        fetched.push(url);
        if (url.includes('app.manifest.json')) {
          return Promise.resolve({ ok: true, json: () => Promise.resolve({ parts: [{ file: 'app.js.0', bytes: 3, sha256: '0'.repeat(64) }] }) });
        }
        if (url.includes('app.js.0')) return Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new TextEncoder().encode('abc').buffer) });
        if (url.includes('app.js.')) return Promise.resolve({ ok: false, arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) });
        return Promise.resolve({ ok: false, arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) });
      },
      document: {
        body: { appendChild: () => {}, insertAdjacentHTML: () => {} },
        head: { appendChild: () => {} },
        createElement: () => ({ style: {} }),
        getElementById: id => (id === 'view' ? viewEl : null),
        addEventListener: () => {}
      }
    };
    sandbox.window = sandbox;
    sandbox.window.crypto = crypto.webcrypto;
    vm.createContext(sandbox);
    vm.runInContext(src, sandbox);
    setTimeout(() => resolve({ reloads, ssMap, fetched, viewEl }), 600);
  });
}

(async () => {
  await store401();
  const r1 = await loaderRun(false);
  t('SHA mismatch self-heals with exactly one reload', r1.reloads === 1, 'reloads=' + r1.reloads);
  t('self-heal sets the loop guard', r1.ssMap['wesmart.bootHeal'] === '1');
  const r2 = await loaderRun(true);
  t('after one heal, mismatch does NOT reload again (no loop)', r2.reloads === 0, 'reloads=' + r2.reloads);
  t('mismatch refetches the set no-store before giving up (never legacy-boots)', r2.fetched.filter(u => u.includes('app.js.0')).length >= 3, r2.fetched.join(','));
  console.log('boot-resilience-test: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
