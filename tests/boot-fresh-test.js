/* boot-fresh-test (boot-fix round 2, PERMANENT gate test): real
   headless Chrome, fresh profile, REAL vercel.json headers (CSP
   included). The login form must render within 5s with zero CSP
   violations and zero console errors. Also covers: reload stability,
   corrupt localStorage shapes, and a stored admin token whose
   /api/data call 401s (must land on login, session cleared).
   Run: node tests/boot-fresh-test.js */
'use strict';
const { makeServer, launchChrome, sleep } = require('./boot-cdp-lib');
let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra || ''); } }
function b64u(s) { return Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }

(async () => {
  const server = makeServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:' + server.address().port + '/';
  const { chrome, S, evl, waitLogin, problems } = await launchChrome(9361);
  try {
    const t0 = Date.now();
    await S('Page.navigate', { url: BASE });
    const ms = await waitLogin(5000);
    t('fresh profile: login form rendered within 5s', ms >= 0, 'waited=' + (Date.now() - t0) + 'ms');
    t('fresh profile: boot signal set', await evl('!!window.__wesmartBooted'));
    const loginShape = await evl("({user:!!document.getElementById('liUser'),pass:!!document.getElementById('liPass'),btn:document.getElementById('liBtn')?document.getElementById('liBtn').textContent.trim():''})");
    t('login form fields present', loginShape.user && loginShape.pass && loginShape.btn.includes('تسجيل الدخول'), JSON.stringify(loginShape));

    await S('Page.reload', {});
    t('reload: login again within 5s', (await waitLogin(5000)) >= 0);

    /* corrupt localStorage shapes must not crash boot */
    await evl("localStorage.setItem('wesmart.events', JSON.stringify({x:1})); localStorage.setItem('wesmart.payments', JSON.stringify('oops')); localStorage.setItem('wesmart.chat', '123'); localStorage.setItem('wesmart.settings', JSON.stringify([1,2])); localStorage.setItem('wesmart.admin', JSON.stringify('bad')); true");
    await S('Page.reload', {});
    t('corrupt localStorage shapes: still boots to login', (await waitLogin(5000)) >= 0);
    const backup = await evl("localStorage.getItem('wesmart.events.shape-backup')");
    t('corrupt shape preserved under backup key (no silent data loss)', !!backup && backup.includes('"x":1'), String(backup));
    const eventsOk = await evl("Array.isArray(WEStore.state.events) && Array.isArray(WEStore.state.payments)");
    t('store state arrays healed to defaults', eventsOk === true);

    /* stored admin token + /api/data 401 -> login, session cleared */
    const tok = b64u(JSON.stringify({ v: 2, role: 'admin', exp: Math.floor(Date.now() / 1000) + 3600, jti: 'boot-test' })) + '.fakesig';
    await evl("sessionStorage.setItem('wesmart.token', " + JSON.stringify(tok) + "); true");
    await S('Page.reload', {});
    t('stale admin token (data 401): lands on login', (await waitLogin(8000)) >= 0);
    const cleared = await evl("!sessionStorage.getItem('wesmart.token')");
    t('stale admin token: session cleared after 401', cleared === true);

    t('zero CSP violations during boot', problems.csp.length === 0, problems.csp.join(' | ').slice(0, 300));
    t('zero uncaught exceptions during boot', problems.exceptions.length === 0, problems.exceptions.join(' | ').slice(0, 300));
    t('zero console errors during boot', problems.consoleErrors.length === 0, problems.consoleErrors.join(' | ').slice(0, 300));
  } finally {
    chrome.kill('SIGKILL'); server.close();
  }
  console.log('boot-fresh-test: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
