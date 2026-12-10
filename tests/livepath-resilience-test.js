/* Live-path resilience battery (Runtime Integrity brief §7 cases 5/6/7/10
   + §6 diagnostics): real Chrome, real built site bytes (vercel-site ==
   live build, min parity verified), stub API with the real KB envelope.
   Cases: slow-3G throttle boot+answer; offline mid-session answer;
   offline reload via SW; reconnect; same question ×3 (distinct request
   ids, identical selection); user correction both directions; browser
   restart with persistent profile (PWA-restart simulation — physical
   phone PWA restart remains Amr's gate); Runtime Diagnostics screen +
   Request ID copy. Run: node tests/livepath-resilience-test.js */
'use strict';
const fs = require('fs'); const path = require('path'); const http = require('http');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'); const SITE = path.join(ROOT, 'vercel-site');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + String(extra).slice(0, 240) : ''); }
}
const kbClient = JSON.parse(fs.readFileSync(path.join(SITE, 'api/_client-kb.json'), 'utf8'));
const buildMeta = JSON.parse(fs.readFileSync(path.join(SITE, 'build.json'), 'utf8'));
const traces = [];
function makeServer() {
  const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
  return http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    const q = new URL(req.url, 'http://x').searchParams;
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    if (url === '/api/data') {
      if (q.get('part') === 'all') return json(200, { ok: true, kb_version: kbClient.kb_version_base, sha256: kbClient.sha256, chars: kbClient.text.length, text: kbClient.text, coach: kbClient.coach, build: buildMeta.build, builtAt: buildMeta.builtAt });
      return json(200, { ok: true, kb_version: kbClient.kb_version_base, sha256: kbClient.sha256, chars: kbClient.text.length, parts: [] });
    }
    if (url === '/api/chat') return json(200, { ok: false, reason: 'no_key', build: buildMeta.build });
    if (url === '/api/trace') {
      if (req.method === 'POST') { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { try { traces.push(JSON.parse(b).trace); } catch (e) {} json(200, { ok: true }); }); return; }
      const id = q.get('id');
      if (id) { const t = traces.find(x => x.requestId === id); return t ? json(200, { ok: true, trace: t }) : json(404, { ok: false }); }
      return json(200, { ok: true, traces: traces.map(t => ({ requestId: t.requestId, question: t.question, storedAt: 'stub' })) });
    }
    if (url === '/api/runtime') return json(200, { ok: true, runtime: { backendBuild: buildMeta.build, builtAt: buildMeta.builtAt, kbVersion: kbClient.kb_version_base, storageBackend: 'stub', health: { ok: true, checkedAt: new Date().toISOString() } } });
    if (url === '/api/icon') { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(fs.readFileSync(path.join(SITE, 'icon-192.png'))); return; }
    if (url.startsWith('/api/')) return json(404, { ok: false });
    const fp = path.join(SITE, url === '/' ? '/index.html' : url);
    fs.readFile(fp, (err, buf) => {
      if (err) { res.writeHead(404); res.end('nf'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(buf);
    });
  });
}
function findChrome() {
  const c = [process.env.CHROME_BIN, path.join(ROOT, '..', 'tools', 'pptr', 'chrome-headless-shell', 'linux-158.0.8127.107', 'chrome-headless-shell-linux64', 'chrome-headless-shell'), '/opt/meta-chromium/chrome'].filter(Boolean);
  for (const x of c) { try { if (fs.existsSync(x)) return x; } catch (e) {} }
  return null;
}
async function launch(port, profileDir) {
  const CHROME = findChrome(); if (!CHROME) throw new Error('chrome not found');
  const args = ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + profileDir, '--window-size=390,844'];
  if (!CHROME.includes('headless-shell')) args.push('--headless=new');
  args.push('about:blank');
  const chrome = spawn(CHROME, args, { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 80 && !wsUrl; i++) { try { wsUrl = (await (await fetch('http://127.0.0.1:' + port + '/json/version')).json()).webSocketDebuggerUrl; } catch (e) { await sleep(200); } }
  const ws = new WebSocket(wsUrl); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pending = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } };
  function send(method, params, sessionId) { return new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params: params || {}, ...(sessionId ? { sessionId } : {}) })); }); }
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S('Page.enable'); await S('Runtime.enable'); await S('Network.enable');
  async function evl(expr) { const r = await S('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 300)); return r.result.value; }
  return { chrome, S, evl };
}
(async () => {
  const server = makeServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:' + server.address().port + '/';
  const profile = '/tmp/resilience-chrome-' + Date.now();
  let { chrome, S, evl } = await launch(9347, profile);
  const tok = Buffer.from(JSON.stringify({ v: 2, role: 'admin', exp: Math.floor(Date.now() / 1000) + 7200, jti: 'resilience-test' })).toString('base64url') + '.stub';
  async function waitFor(expr, timeoutMs) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) { const v = await evl(expr).catch(() => false); if (v) return true; await sleep(300); }
    return false;
  }
  async function bootAndLogin(throttle) {
    await S('Page.navigate', { url: BASE });
    await waitFor("!!window.__wesmartBooted", throttle ? 40000 : 15000);
    await evl("sessionStorage.setItem('wesmart.token', " + JSON.stringify(tok) + "); localStorage.setItem('wesmart.theme', JSON.stringify('light')); location.reload();");
    await waitFor("!!window.__wesmartBooted && !document.getElementById('liBtn')", throttle ? 40000 : 15000);
    await evl("location.hash='#assistant';");
    await waitFor("!!document.getElementById('chatBox')", 15000);
  }
  async function ask(q, timeoutMs) {
    const before = await evl("document.querySelectorAll('#chatBox .msg.bot').length").catch(() => 0);
    await evl("var i=document.getElementById('chatInput'); i.focus(); i.value=" + JSON.stringify(q) + "; document.getElementById('chatSend').click();");
    const t0 = Date.now();
    while (Date.now() - t0 < (timeoutMs || 20000)) {
      const n = await evl("document.querySelectorAll('#chatBox .msg.bot').length").catch(() => before);
      if (n > before) { await sleep(700); return await evl("var ms=document.querySelectorAll('#chatBox .msg.bot'); ms[ms.length-1].textContent.replace(/\\s+/g,' ').trim();"); }
      await sleep(250);
    }
    return '';
  }
  try {
    /* Case 6a: slow 3G */
    await S('Network.emulateNetworkConditions', { offline: false, latency: 400, downloadThroughput: 50 * 1024, uploadThroughput: 25 * 1024 });
    await bootAndLogin(true);
    check('RES slow-3G app boots to assistant', await evl("!!document.getElementById('chatBox')"));
    let a = await ask('اغلى نظام فاتوره', 30000);
    check('RES slow-3G Q1 → Gold 2300', a.includes('2,847') && a.includes('1,697') && !a.includes('Indigo'), a);
    await S('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

    /* Case 7: same question ×3 */
    const sels = [];
    for (let i = 0; i < 3; i++) { a = await ask('اغلى انترنت منزلى'); sels.push(a.includes('ELITE') && a.includes('3,990')); }
    check('RES repeat ×3 identical selection (ELITE 3,990)', sels.every(Boolean), sels.join(','));
    const q3traces = traces.filter(t => t.question === 'اغلى انترنت منزلى');
    check('RES repeat traces have distinct request ids', q3traces.length >= 3 && new Set(q3traces.map(t => t.requestId)).size === q3traces.length, 'n=' + q3traces.length);

    /* Case 10: correction both directions */
    a = await ask('اغلى نظام فاتوره');
    a = await ask('لا قصدي نت بيت مش موبايل');
    check('RES correction → home (ELITE), no Gold 2300', a.includes('3,990') && !a.includes('2,847'), a);
    a = await ask('لا قصدي موبايل فاتورة');
    check('RES correction back → Gold 2300', a.includes('2,847') && a.includes('1,697'), a);

    /* Case 6b: offline mid-session (KB already loaded) */
    await S('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    a = await ask('سعر WE Gold 600 كام قبل وبعد خصم الموظفين', 20000);
    check('RES offline mid-session Q9 → 452.41 (deterministic local)', a.includes('452.41') && !a.includes('375.93'), a);
    /* Case 6c: offline reload → SW shell */
    await S('Page.reload', {});
    await sleep(4000);
    const offlineState = await evl("({login:!!document.getElementById('liBtn'),chat:!!document.getElementById('chatBox'),recovery:!!document.getElementById('bootReset'),txt:(document.body?document.body.innerText.slice(0,120):'')})").catch(() => null);
    check('RES offline reload renders shell (login/chat/recovery, never blank)', !!(offlineState && (offlineState.login || offlineState.chat || offlineState.recovery)), JSON.stringify(offlineState));
    await S('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await S('Page.reload', {});
    await sleep(3500);
    await evl("location.hash='#assistant';");
    await sleep(1200);
    a = await ask('اغلى نظام فاتوره');
    check('RES after reconnect Q1 → Gold 2300', a.includes('2,847') && !a.includes('Indigo'), a);

    /* Case 5: browser restart, persistent profile (PWA-restart simulation) */
    chrome.kill('SIGKILL'); await sleep(800);
    ({ chrome, S, evl } = await launch(9348, profile));
    await S('Page.navigate', { url: BASE });
    await sleep(3000);
    const swAfter = await evl("navigator.serviceWorker.getRegistration().then(r=>r?('SW:'+r.scope):'none')").catch(() => 'err');
    check('RES restart: SW registration persists', String(swAfter).startsWith('SW:'), swAfter);
    await evl("sessionStorage.setItem('wesmart.token', " + JSON.stringify(tok) + "); location.reload();");
    await sleep(3500);
    await evl("location.hash='#assistant';");
    await sleep(1200);
    a = await ask('اغلى نظام فاتوره');
    check('RES restart Q1 → Gold 2300 (new generation answers)', a.includes('2,847') && !a.includes('Indigo'), a);

    /* §6 diagnostics + Request ID copy */
    await evl("location.hash='#admin';");
    await sleep(2500);
    await evl("var b=[].slice.call(document.querySelectorAll('button')).filter(x=>x.textContent.indexOf('تشخيص التشغيل')!==-1)[0]; if(b)b.click();");
    await sleep(2500);
    const diag = await evl("var b=document.getElementById('admRuntime'); b?b.innerText.replace(/\\s+/g,' ').slice(0,1200):''").catch(() => '');
    check('RES diagnostics shows FE build', diag.includes(buildMeta.build), diag.slice(0, 200));
    check('RES diagnostics shows KB version + compat', diag.includes(kbClient.kb_version_base) && diag.includes('متوافق'), diag.slice(0, 200));
    check('RES diagnostics lists trace request ids', /req-/.test(diag), diag.slice(0, 200));
    const copyRes = await evl("(async()=>{ window.__copied=''; try{ Object.defineProperty(navigator,'clipboard',{value:{writeText:t=>{window.__copied=t;return Promise.resolve();}}}); }catch(e){} var b=document.querySelector('[data-copy-trace]'); if(!b) return 'no-button'; b.click(); await new Promise(r=>setTimeout(r,400)); return window.__copied||'empty'; })()").catch(() => 'err');
    check('RES Request ID copy button copies id', /^req-/.test(String(copyRes)), copyRes);
    const detail = await evl("(async()=>{ var b=document.querySelector('[data-trace]'); if(!b) return 'no-button'; b.click(); await new Promise(r=>setTimeout(r,800)); var d=document.getElementById('admTraceDetail'); return d?d.innerText.slice(0,300):'none'; })()").catch(() => 'err');
    check('RES trace detail opens with requestId', String(detail).includes('requestId'), String(detail).slice(0, 160));
  } finally {
    try { chrome.kill('SIGKILL'); } catch (e) {}
    server.close();
  }
  console.log('livepath-resilience: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('resilience error:', e && e.message || e); process.exit(1); });
