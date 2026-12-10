/* boot-sw-heal-test (boot-fix round 2, PERMANENT gate test): the
   Amr-phone trap. Phase A poisons the profile the way mixed deploys
   did: an old SW cache generation, old long-lived HTTP cache headers
   (max-age=3600 on unversioned /js/*), and a chunk set that does not
   match its manifest (mutated app.js.3). Boot must refuse the
   unverified chunks (recovery card, never a SyntaxError boot).
   Phase B serves the current build: ONE reload must self-heal to
   the login form with no manual clicks, and the old cache
   generation must be evicted.
   Run: node tests/boot-sw-heal-test.js */
'use strict';
const { makeServer, launchChrome, sleep } = require('./boot-cdp-lib');
let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra || ''); } }

(async () => {
  let phase = 'A';
  const server = makeServer({
    swStamp: () => (phase === 'A' ? 'wesmart-oldtest111' : 'wesmart-newtest222'),
    headersOverride: (url, headers) => {
      if (phase === 'A' && (url.startsWith('/js/min/') || /^\/js\/app\.js\./.test(url))) {
        headers['Cache-Control'] = 'public, max-age=3600, stale-while-revalidate=86400';
      }
      return headers;
    },
    mutate: (url, buf) => {
      if (phase === 'A' && url === '/js/app.js.3') { const b = Buffer.from(buf); b[100] = b[100] ^ 0xFF; return b; }
      return null;
    }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:' + server.address().port + '/';
  const { chrome, S, evl, waitLogin, problems } = await launchChrome(9362);
  try {
    /* ---- phase A: poisoned generation ---- */
    await S('Page.navigate', { url: BASE });
    await sleep(5000);
    await S('Page.reload', {});
    await sleep(6000);
    const a = await evl("({login:!!document.getElementById('liBtn'),recovery:!!document.getElementById('bootReset'),booted:!!window.__wesmartBooted,view:document.getElementById('view').textContent.replace(/\\s+/g,' ').slice(0,80)})");
    t('phase A poisoned chunks: unverified set is NOT booted (no login)', a.login === false && a.booted === false, JSON.stringify(a));
    t('phase A poisoned chunks: recovery card shown (never infinite loading)', a.recovery === true, JSON.stringify(a));
    t('phase A: no SyntaxError from booting mixed chunks', problems.exceptions.length === 0, problems.exceptions.join(' | ').slice(0, 300));
    const cachesA = await evl("caches.keys()");
    t('phase A: old SW cache generation present', cachesA.includes('wesmart-oldtest111'), cachesA.join(','));

    /* ---- phase B: current build, ONE reload must heal ---- */
    phase = 'B';
    await S('Page.reload', {});
    const ms = await waitLogin(30000);
    t('phase B: self-heals to login within one reload (<=30s, no clicks)', ms >= 0, 'ms=' + ms);
    /* the loader clears the heal guard on its 250ms boot-watch tick
       after seeing the boot signal — poll briefly instead of racing it */
    let b = null;
    for (let i = 0; i < 20; i++) { b = await evl("({booted:!!window.__wesmartBooted,heal:sessionStorage.getItem('wesmart.bootHeal')})"); if (b.booted && !b.heal) break; await sleep(250); }
    t('phase B: boot signal set and heal guard cleared', b.booted === true && !b.heal, JSON.stringify(b));
    let cachesB = [];
    for (let i = 0; i < 20; i++) { cachesB = await evl("caches.keys()"); if (!cachesB.includes('wesmart-oldtest111')) break; await sleep(500); }
    t('phase B: old cache generation evicted', !cachesB.includes('wesmart-oldtest111'), cachesB.join(','));
    await S('Page.reload', {});
    t('phase B: stable login on next reload', (await waitLogin(5000)) >= 0);
    t('zero CSP violations across heal', problems.csp.length === 0, problems.csp.join(' | ').slice(0, 300));
  } finally {
    chrome.kill('SIGKILL'); server.close();
  }
  console.log('boot-sw-heal-test: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
