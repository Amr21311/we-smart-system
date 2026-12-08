/* Admin numeric-validation probe — real headless Chrome via CDP.
   Permanent regression for the live defect of 2026-12-08 (WE Ardy 40:
   typing «abc» in «السعر شامل الضريبة» saved as null). Serves vercel-site
   locally in an isolated profile; Amr's real data is never touched.
   Scenarios on ardy-40-m (price_incl 45.6):
     1. «abc» in price_incl -> blocked, Arabic error naming the field,
        modal stays open, stored override unchanged, price still 45.6.
     2. empty price_incl -> blocked (price-required), nothing saved.
     3. negative price -> blocked, nothing saved.
     4. «abc» in an optional field (deposit) -> blocked.
     5. valid edit 50.25 -> saves, price follows.
     6. clearing optional deposit (was set in 5) -> saves as null.
     7. استعادة الأصلي -> back to 45.6, overrides 0.
     8. add-package: «abc» price blocked; valid add works; package deleted.
   Run: CHROME_BIN=/opt/meta-chromium/chrome node tests/admin-validation-probe.js */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'vercel-site');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/') url = '/index.html';
  if (url.startsWith('/api/')) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"ok":false}'); return; }
  const fp = path.join(SITE, url);
  fs.readFile(fp, (err, buf) => {
    if (err) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
    res.end(buf);
  });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = [];
let checkCount = 0;
function check(name, cond, extra) {
  checkCount++;
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures.push(name + (extra ? ' (' + extra + ')' : ''));
}

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const BASE = 'http://127.0.0.1:' + port + '/';
  const CHROME = process.env.CHROME_BIN || (fs.existsSync(path.join(ROOT, '..', 'tools', 'pptr', 'chrome-headless-shell', 'linux-158.0.8127.107', 'chrome-headless-shell-linux64', 'chrome-headless-shell')) ? path.join(ROOT, '..', 'tools', 'pptr', 'chrome-headless-shell', 'linux-158.0.8127.107', 'chrome-headless-shell-linux64', 'chrome-headless-shell') : '/tmp/pptr/chrome-headless-shell/linux-158.0.8127.107/chrome-headless-shell-linux64/chrome-headless-shell');
  const chromeArgs = ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--remote-debugging-port=9341', '--user-data-dir=/tmp/avchrome-' + Date.now(), '--window-size=1280,900'];
  if (!CHROME.includes('headless-shell')) chromeArgs.push('--headless=new');
  chromeArgs.push('about:blank');
  const chrome = spawn(CHROME, chromeArgs, { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 50 && !wsUrl; i++) {
    try { const j = await (await fetch('http://127.0.0.1:9341/json/version')).json(); wsUrl = j.webSocketDebuggerUrl; }
    catch (e) { await sleep(200); }
  }
  if (!wsUrl) throw new Error('chrome CDP not reachable');
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 0; const pending = new Map();
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p.res(m.result); }
  };
  function send(method, params, sessionId) {
    return new Promise((res, rej) => { const id = ++msgId; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params: params || {}, ...(sessionId ? { sessionId } : {}) })); });
  }
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S('Page.enable'); await S('Runtime.enable');
  async function evaluate(expr) {
    const r = await S('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result.value;
  }
  async function waitReady() {
    for (let i = 0; i < 60; i++) {
      const ok = await evaluate("!!(window.WEStore && WEStore.state.K && document.querySelector('#view') && document.querySelector('#view').innerHTML.length > 200)").catch(() => false);
      if (ok) return true;
      await sleep(300);
    }
    return false;
  }

  await S('Page.navigate', { url: BASE });
  await sleep(600);
  await evaluate("sessionStorage.setItem('wesmart.session', JSON.stringify({role:'admin',at:new Date().toISOString()})); location.reload();");
  await sleep(800);
  check('ready (admin)', await waitReady());

  const PKG = 'ardy-40-m';
  async function openEditor() {
    await evaluate("WEAdmin.openPackageEditor(" + JSON.stringify(PKG) + ");");
    await sleep(400);
    return evaluate("(()=>{var inp=document.querySelector('[data-f=\"price_incl\"]'); return {open:!!document.getElementById('peSave'), type:inp?inp.type:null, num:inp?inp.dataset.num:null, val:inp?inp.value:null, price:WEStore.priceOf(WEStore.getPackage(" + JSON.stringify(PKG) + "))};})()");
  }
  async function setFieldAndSave(field, text) {
    await evaluate("(()=>{var inp=document.querySelector('[data-f=\"" + field + "\"]'); inp.focus(); inp.select(); document.execCommand('insertText', false, " + JSON.stringify(text) + "); document.getElementById('peSave').click(); return inp.value;})()");
    await sleep(400);
    return evaluate("(()=>{var e=document.getElementById('admFormErr'); var ov=(JSON.parse(localStorage.getItem('wesmart.admin')||'{}').pkgOverrides||{})[" + JSON.stringify(PKG) + "]; var inp=document.querySelector('[data-f=\"" + field + "\"]'); return {err:e?e.textContent:'', modalOpen:!!document.getElementById('peSave'), ov:ov||null, price:WEStore.priceOf(WEStore.getPackage(" + JSON.stringify(PKG) + ")), ariaInvalid:inp?inp.getAttribute('aria-invalid'):null};})()");
  }

  let st = await openEditor();
  check('editor opens on WE Ardy 40 with raw-text numeric input', st.open && st.type === 'text' && st.num === '1' && st.val === '45.6' && Math.abs(st.price - 45.6) < 0.001, JSON.stringify(st));

  st = await setFieldAndSave('price_incl', 'abc');
  check('abc in price_incl blocked, field named, nothing saved', st.modalOpen && st.err.includes('السعر شامل الضريبة') && st.err.includes('رقمًا صحيحًا') && !st.ov && Math.abs(st.price - 45.6) < 0.001 && st.ariaInvalid === 'true', JSON.stringify(st));

  st = await setFieldAndSave('price_incl', '');
  check('empty price_incl blocked (price-required), nothing saved', st.modalOpen && st.err.includes('مطلوبة') && !st.ov && Math.abs(st.price - 45.6) < 0.001, JSON.stringify(st));

  st = await setFieldAndSave('price_incl', '-5');
  check('negative price blocked, nothing saved', st.modalOpen && st.err.includes('صفر أو أكبر') && !st.ov && Math.abs(st.price - 45.6) < 0.001, JSON.stringify(st));

  await evaluate("(()=>{var a=document.querySelector('[data-f=\"price_incl\"]'); a.value='45.6'; return true;})()");
  st = await setFieldAndSave('deposit', 'abc');
  check('abc in optional deposit blocked, nothing saved', st.modalOpen && st.err.includes('مبلغ التأمين') && !st.ov, JSON.stringify(st));

  /* valid edit: price 50.25 + deposit 300 */
  await evaluate("(()=>{var a=document.querySelector('[data-f=\"price_incl\"]'); a.value='50.25'; var d=document.querySelector('[data-f=\"deposit\"]'); d.value='300'; document.getElementById('peSave').click(); return true;})()");
  await sleep(500);
  st = await evaluate("(()=>{var ov=(JSON.parse(localStorage.getItem('wesmart.admin')||'{}').pkgOverrides||{})[" + JSON.stringify(PKG) + "]; return {ov:ov||null, modalOpen:!!document.getElementById('peSave'), price:WEStore.priceOf(WEStore.getPackage(" + JSON.stringify(PKG) + "))};})()");
  check('valid edit saves (price 50.25, deposit 300), modal closes', !st.modalOpen && st.ov && st.ov.price_incl === 50.25 && st.ov.deposit === 300 && Math.abs(st.price - 50.25) < 0.001, JSON.stringify(st));

  /* clearing optional deposit is legitimate (null) */
  st = await openEditor();
  st = await setFieldAndSave('deposit', '');
  check('clearing optional deposit saves as null', !st.modalOpen && st.ov && st.ov.deposit === null && st.ov.price_incl === 50.25, JSON.stringify(st));

  /* restore original */
  st = await openEditor();
  await evaluate("(()=>{var b=document.getElementById('peReset'); if(b) b.click(); return !!b;})()");
  await sleep(400);
  await evaluate("(()=>{var bs=[...document.querySelectorAll('#modalRoot button')]; var ok=bs.find(b=>b.textContent.includes('استعيد الأصلي')); if(ok) ok.click(); return !!ok;})()");
  await sleep(500);
  st = await evaluate("(()=>{var ov=(JSON.parse(localStorage.getItem('wesmart.admin')||'{}').pkgOverrides||{})[" + JSON.stringify(PKG) + "]; var inp=document.querySelector('[data-f=\"price_incl\"]'); return {ov:ov||null, price:WEStore.priceOf(WEStore.getPackage(" + JSON.stringify(PKG) + ")), val:inp?inp.value:null};})()");
  check('restore returns 45.6, overrides cleared', !st.ov && Math.abs(st.price - 45.6) < 0.001 && st.val === '45.6', JSON.stringify(st));
  await evaluate("(()=>{var b=document.getElementById('peCancel'); if(b) b.click(); return true;})()");
  await sleep(300);

  /* add-package: abc price blocked; valid add; delete */
  await evaluate("WEAdmin.openAddPackage('we-ardy-home');");
  await sleep(400);
  st = await evaluate("(()=>{var n=document.querySelector('[data-f=\"name\"]'); n.value='باقة اختبار تحقق'; var p=document.querySelector('[data-f=\"price_incl\"]'); p.focus(); p.select(); document.execCommand('insertText', false, 'abc'); document.getElementById('apSave').click(); return true;})()");
  await sleep(400);
  st = await evaluate("(()=>{var e=document.getElementById('admFormErr'); var added=(JSON.parse(localStorage.getItem('wesmart.admin')||'{}').addedPackages||{}); var n=Object.values(added).reduce((a,x)=>a+x.length,0); return {err:e?e.textContent:'', open:!!document.getElementById('apSave'), added:n};})()");
  check('add-package abc price blocked, nothing added', st.open && st.err.includes('رقمًا صحيحًا') && st.added === 0, JSON.stringify(st));
  await evaluate("(()=>{var p=document.querySelector('[data-f=\"price_incl\"]'); p.value='99.5'; document.getElementById('apSave').click(); return true;})()");
  await sleep(500);
  st = await evaluate("(()=>{var added=(JSON.parse(localStorage.getItem('wesmart.admin')||'{}').addedPackages||{}); var all=Object.values(added).flat(); return {added:all.length, id:all.length?all[0].id:null, price:all.length?all[0].price_incl:null};})()");
  check('add-package valid price saves', st.added === 1 && st.price === 99.5, JSON.stringify(st));
  if (st.id) {
    await evaluate("(()=>{WEAdmin.deletePackage(" + JSON.stringify(st.id) + "); return true;})()");
    await sleep(400);
    await evaluate("(()=>{var bs=[...document.querySelectorAll('#modalRoot button')]; var ok=bs.find(b=>b.textContent.includes('احذف نهائيًا')); if(ok) ok.click(); return !!ok;})()");
    await sleep(500);
    st = await evaluate("(()=>{var added=(JSON.parse(localStorage.getItem('wesmart.admin')||'{}').addedPackages||{}); return {added:Object.values(added).reduce((a,x)=>a+x.length,0)};})()");
    check('test package deleted, profile clean', st.added === 0, JSON.stringify(st));
  }

  console.log('\nADMIN VALIDATION PROBE: ' + (checkCount - failures.length) + ' passed, ' + failures.length + ' failed');
  if (failures.length) console.log('FAILURES:', failures.join(' | '));
  try { ws.close(); } catch (e) {}
  chrome.kill('SIGKILL');
  server.close();
  process.exit(failures.length ? 1 : 0);
}

main().catch(e => { console.error('PROBE CRASH', e && e.stack || e); process.exit(2); });
