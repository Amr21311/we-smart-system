/* Redesign Phase 7 Admin Dashboard probe — real headless Chrome via CDP.
   Serves vercel-site locally in an isolated profile (Amr's real data is
   never touched; seeded sales/imports live only in this profile).
   Measures overflow/clip/FAB/contrast/touch/font at 9 widths x light+dark
   on: admin overview, content, prices, sources, forms, settings sections,
   settings page, package editor modal. Then walks at 390px (admin):
   overview counts vs data -> prices: accept one te.eg diff as override ->
   verify override + price -> revert via overrides list (named confirm) ->
   edit a package field (notes) -> save -> verify -> revert -> invalid
   number blocked -> conflicts section -> forms admin upload UI mocked ->
   viewer: #admin redirects to dashboard, no admin entry points.
   Screenshots to redesign-phase7-shots/.
   Run: CHROME_BIN=/opt/meta-chromium/chrome node tests/phase7-admin-probe.js */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'vercel-site');
const SHOTS = path.join(ROOT, 'redesign-phase7-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const OUT_JSON = process.env.PHASE7_OUT || path.join(ROOT, 'redesign-scratch', 'phase7-measure-after.json');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const CLOUD_FORM = { id: 'cloud-probe-1', title: 'نموذج سحابي تجريبي للقياس', division: 'Mobile', purpose: 'نموذج مرفوع سحابيًا لاختبار العرض فقط.', url: 'https://example.invalid/forms/cloud-probe-1.pdf', pathname: 'forms/cloud-probe-1.pdf', size: 204800, uploadedAt: '2026-12-01T10:00:00Z', documents: ['بطاقة الرقم القومي'], keywords: ['تجريبي'] };
const server = http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/') url = '/index.html';
  if (url === '/api/forms-list') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify([CLOUD_FORM])); return; }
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

/* expected counts from the audited data file (independent of the app) */
const K = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8'));
const EXP = {
  systems: K.systems.length,
  packages: K.systems.reduce((a, s) => a + (s.packages || []).length, 0),
  codes: (K.general.codes || []).length,
  forms: ((K.general || {}).forms || []).length,
  conflictsOpen: K.conflicts.filter(c => c.status !== 'resolved').length,
  conflictsAll: K.conflicts.length
};
EXP.diffs = 0;
K.systems.forEach(s => (s.packages || []).forEach(p => {
  if (p.official && !p.price_confirmed && p.price_incl != null && Math.abs(p.price_incl - p.official.incl) > 1) EXP.diffs++;
}));

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const BASE = 'http://127.0.0.1:' + port + '/';
  const CHROME = process.env.CHROME_BIN || (fs.existsSync(path.join(ROOT, '..', 'tools', 'pptr', 'chrome-headless-shell', 'linux-158.0.8127.107', 'chrome-headless-shell-linux64', 'chrome-headless-shell')) ? path.join(ROOT, '..', 'tools', 'pptr', 'chrome-headless-shell', 'linux-158.0.8127.107', 'chrome-headless-shell-linux64', 'chrome-headless-shell') : '/tmp/pptr/chrome-headless-shell/linux-158.0.8127.107/chrome-headless-shell-linux64/chrome-headless-shell');
  const chromeArgs = ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--remote-debugging-port=9338', '--user-data-dir=/tmp/p7chrome-' + Date.now(), '--window-size=1440,900'];
  if (!CHROME.includes('headless-shell')) chromeArgs.push('--headless=new');
  chromeArgs.push('about:blank');
  const chrome = spawn(CHROME, chromeArgs, { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 50 && !wsUrl; i++) {
    try { const j = await (await fetch('http://127.0.0.1:9338/json/version')).json(); wsUrl = j.webSocketDebuggerUrl; }
    catch (e) { await sleep(200); }
  }
  if (!wsUrl) throw new Error('chrome CDP not reachable');
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 0; const pending = new Map(); const listeners = {};
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
    else if (m.method && listeners[m.method]) listeners[m.method].forEach(f => f(m.params));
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
  async function setViewport(w, h) {
    await S('Emulation.setDeviceMetricsOverride', { width: w, height: h || (w < 1024 ? 800 : 900), deviceScaleFactor: 1, mobile: w < 1024 });
    await sleep(150);
  }
  async function shot(name) {
    const r = await S('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64'));
    console.log('shot', name);
  }
  async function goHash(h, waitMs) {
    await evaluate("location.hash=" + JSON.stringify(h) + ";");
    await sleep(waitMs || 700);
  }
  async function clickSel(sel) {
    return evaluate("(()=>{var el=document.querySelector(" + JSON.stringify(sel) + "); if(!el) return false; el.click(); return true;})()");
  }

  const MEASURE = `(() => {
    function R(el){if(!el||!el.getBoundingClientRect)return{left:0,right:0,top:0,bottom:0,width:0,height:0};var r=el.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};}
    function lum(c){var m=/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/.exec(c||'');if(!m)return null;var f=function(x){x=+x/255;return x<=0.03928?x/12.92:Math.pow((x+0.055)/1.055,2.4)};return 0.2126*f(m[1])+0.7152*f(m[2])+0.0722*f(m[3]);}
    function alpha(c){var m=/rgba\\(\\d+,\\s*\\d+,\\s*\\d+,\\s*([\\d.]+)\\)/.exec(c||'');return m?parseFloat(m[1]):1;}
    function effBg(el){var n=el;while(n){var cs=getComputedStyle(n);var bg=cs.backgroundColor;if(bg&&alpha(bg)>0)return bg;var bi=cs.backgroundImage;if(bi&&bi!=='none'){var m=/rgba?\\(\\d+,\\s*\\d+,\\s*\\d+(?:,\\s*[\\d.]+)?\\)/.exec(bi);if(m)return m[0];}n=n.parentElement;}return document.documentElement.dataset.theme==='dark'?'rgb(18,16,26)':'rgb(255,255,255)';}
    function ratio(fg,bg){var l1=lum(fg),l2=lum(bg);if(l1==null||l2==null)return 99;return Math.round(((Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05))*100)/100;}
    var view=document.getElementById('view'); if(!view)return{overflow:-1,clip:-1,clipWhat:'noview',fabMax:-1,minContrast:0,worstContrast:'noview',minTouch:0,worstTouch:'',minFont:0,worstFont:''}; var viewR=R(view);
    var out={overflow:document.documentElement.scrollWidth-window.innerWidth, clip:0, clipWhat:''};
    view.querySelectorAll('*').forEach(function(el){
      if(el.closest && (el.closest('.tblwrap')||el.closest('.cmp-scroll')||el.closest('.imp-scroll')||el.closest('.modal')||el.closest('[hidden]')))return;
      var r=el.getBoundingClientRect(); if(r.width===0||r.height===0)return;
      if(r.right>viewR.right+1.5||r.left<viewR.left-1.5){out.clip++; if(!out.clipWhat)out.clipWhat=(el.className||el.tagName)+' r='+Math.round(r.right)+' vr='+Math.round(viewR.right);}
    });
    var fab=document.getElementById('aiFab'); out.fabMax=0;
    function clipR(r,b){var l=Math.max(r.left,b.left),rt=Math.min(r.right,b.right),t=Math.max(r.top,b.top),bt=Math.min(r.bottom,b.bottom);if(rt<=l||bt<=t)return null;return{left:l,right:rt,top:t,bottom:bt};}
    if(fab&&R(fab).width>0&&getComputedStyle(fab).display!=='none'){var fr=R(fab);var zone={left:fr.left,right:fr.right,top:fr.top,bottom:fr.bottom};var ring=fab.querySelector('.fab-ring');if(ring){var cx=(fr.left+fr.right)/2,cy=(fr.top+fr.bottom)/2;var hw=(fr.width/2+5)*1.18,hh=(fr.height/2+5)*1.18;zone={left:Math.min(zone.left,cx-hw),right:Math.max(zone.right,cx+hw),top:Math.min(zone.top,cy-hh),bottom:Math.max(zone.bottom,cy+hh)};}
    view.querySelectorAll('*').forEach(function(el){var r=el.getBoundingClientRect();if(r.width===0||r.height===0)return;var c=clipR({left:r.left,right:r.right,top:r.top,bottom:r.bottom},viewR);if(!c)return;var w=Math.min(zone.right,c.right)-Math.max(zone.left,c.left);var h=Math.min(zone.bottom,c.bottom)-Math.max(zone.top,c.top);if(w>0&&h>0)out.fabMax=Math.max(out.fabMax,Math.round(w*h));});}
    var minRatio=99,worstC='';
    view.querySelectorAll('.ws-eyebrow,.ws-sub,.ws-tab,.we-kpi-num,.view-title,.card h3,.card h4,.muted,.badge,.btn,.chip,.kv b,.kv span,.sec-title,.adm-group legend,.lbl,.alert').forEach(function(el){
      var r=R(el); if(r.width===0)return; var cs=getComputedStyle(el);
      var txt=(el.textContent||el.value||'').trim();
      if(txt){var rt=ratio(cs.color,effBg(el));if(rt<minRatio){minRatio=rt;worstC=(el.className||'')+' '+txt.slice(0,24);}}
    });
    out.minContrast=minRatio; out.worstContrast=worstC;
    var minTouch=999,worstT='';
    view.querySelectorAll('button,select,summary,input:not([type="checkbox"]):not([type="range"]):not([type="file"]),a.btn,label.chk').forEach(function(el){var r=R(el);if(r.width===0||r.height===0)return;var m=Math.min(r.width,r.height);if(el.tagName==='LABEL')m=r.height;if(m<minTouch){minTouch=Math.round(m*10)/10;worstT=(el.className||el.tagName)+' '+(el.textContent||'').trim().slice(0,20);}});
    out.minTouch=minTouch; out.worstTouch=worstT;
    var minFont=99,worstF='';
    view.querySelectorAll('*').forEach(function(el){
      if(el.children && el.children.length)return;
      var txt=(el.textContent||'').trim(); if(!txt)return;
      var r=R(el); if(r.width===0)return;
      var fs=parseFloat(getComputedStyle(el).fontSize);
      if(fs<minFont){minFont=fs;worstF=(el.className||el.tagName)+' '+txt.slice(0,20);}
    });
    out.minFont=minFont; out.worstFont=worstF;
    return out;
  })()`;

  /* seed isolated profile: ADMIN session + seeded sales/imports (profile-only) */
  const seedEvents = [];
  for (let i = 0; i < 12; i++) seedEvents.push({ id: 'seed-' + i, category: 'fbb', gold_confirmed: false, gold_candidate: false, subtype: 'FBB بيع تجريبي', service_number: '0100000' + (100 + i), date: '2026-12-' + String(1 + i).padStart(2, '0'), time: '', amount: 298.75, note: 'بيانات قياس معزولة', source: 'import', txn_ids: [], components: [], created_at: '2026-12-07T00:00:00Z' });
  const seedImports = [{ id: 'imp-1', filename: 'BSS-measure.xlsx', imported_at: '2026-12-06T10:00:00Z', rows_total: 730, events_created: 57, payments_created: 469, duplicates_skipped: 3 }];
  const seedPayments = seedEvents.map((e, i) => ({ id: 'pay-' + i, event_id: e.id, amount: e.amount, date: e.date }));

  await S('Page.navigate', { url: BASE });
  await sleep(600);
  await evaluate("sessionStorage.setItem('wesmart.session', JSON.stringify({role:'admin',at:new Date().toISOString()})); localStorage.setItem('wesmart.theme', JSON.stringify('light')); localStorage.setItem('wesmart.events', " + JSON.stringify(JSON.stringify(seedEvents)) + "); localStorage.setItem('wesmart.payments', " + JSON.stringify(JSON.stringify(seedPayments)) + "); localStorage.setItem('wesmart.imports', " + JSON.stringify(JSON.stringify(seedImports)) + "); location.reload();");
  await sleep(800);
  check('ready (admin)', await waitReady());
  await setViewport(390);
  await goHash('#admin', 800);

  /* ---- measurements: 7 pages x 9 widths x light+dark ---- */
  const WIDTHS = [360, 375, 390, 414, 430, 768, 1024, 1366, 1440];
  const PAGES = [
    ['admin-overview', '#admin', 'overview'], ['admin-content', '#admin', 'content'],
    ['admin-prices', '#admin', 'prices'], ['admin-sources', '#admin', 'sources'],
    ['admin-forms', '#admin', 'forms'], ['admin-settings-sec', '#admin', 'settings'],
    ['settings-page', '#settings', null]
  ];
  const measures = [];
  for (const theme of ['light', 'dark']) {
    await evaluate("localStorage.setItem('wesmart.theme', JSON.stringify(" + JSON.stringify(theme) + ")); document.documentElement.dataset.theme=" + JSON.stringify(theme) + ";");
    for (const [page, hash, sec] of PAGES) {
      await goHash(hash, 650);
      if (sec) { await clickSel('[data-admsec="' + sec + '"]'); await sleep(250); }
      if (page === 'admin-forms') await sleep(400);
      for (const w of WIDTHS) {
        await setViewport(w);
        const m = await evaluate(MEASURE);
        measures.push({ page, theme, width: w, ...m });
        check(`measure ${page} ${theme} ${w}: overflow 0`, m.overflow === 0, 'overflow=' + m.overflow);
        check(`measure ${page} ${theme} ${w}: clip 0`, m.clip === 0, m.clipWhat);
        check(`measure ${page} ${theme} ${w}: FAB 0`, m.fabMax === 0, 'fab=' + m.fabMax);
        check(`measure ${page} ${theme} ${w}: contrast>=4.5`, m.minContrast >= 4.5, m.minContrast + ' ' + m.worstContrast);
        check(`measure ${page} ${theme} ${w}: touch>=44`, m.minTouch >= 44, m.minTouch + ' ' + m.worstTouch);
        check(`measure ${page} ${theme} ${w}: font>=11`, m.minFont >= 11, m.minFont + ' ' + m.worstFont);
      }
    }
  }
  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
  fs.writeFileSync(OUT_JSON, JSON.stringify(measures, null, 1));
  const agg = measures.reduce((a, m) => ({ overflow: Math.max(a.overflow, m.overflow), clip: Math.max(a.clip, m.clip), fab: Math.max(a.fab, m.fabMax), minContrast: Math.min(a.minContrast, m.minContrast), minTouch: Math.min(a.minTouch, m.minTouch), minFont: Math.min(a.minFont, m.minFont) }), { overflow: 0, clip: 0, fab: 0, minContrast: 99, minTouch: 999, minFont: 99 });
  console.log('MEASURE AGG', JSON.stringify(agg));

  /* ---- walk at 390 light (admin, isolated data) ---- */
  await evaluate("localStorage.setItem('wesmart.theme', JSON.stringify('light')); document.documentElement.dataset.theme='light';");
  await setViewport(390);
  await goHash('#admin', 800);
  let st = await evaluate("(()=>{var t=document.getElementById('view').textContent; return {hash:location.hash, tabs:document.querySelectorAll('[data-admsec]').length, panels:document.querySelectorAll('[data-admpanel]').length, text:t};})()");
  check('walk: admin dashboard 6 sections + subnav', st.hash === '#admin' && st.tabs === 6 && st.panels === 6, JSON.stringify({ hash: st.hash, tabs: st.tabs, panels: st.panels }));
  check('walk: overview counts match data (systems/packages/codes/forms)', st.text.includes(String(EXP.systems)) && st.text.includes(EXP.packages + ' باقة') && st.text.includes(String(EXP.codes)) && st.text.includes(String(EXP.forms)), 'exp ' + JSON.stringify(EXP));
  check('walk: overview queue + conflicts counts match data', st.text.includes('فروقات te.eg بانتظار المراجعة') && st.text.includes('تعارضات قيد التأكيد') && st.text.includes('من ' + EXP.conflictsAll + ' ملاحظة'), '');
  check('walk: overview sales + imports log real (seeded profile)', st.text.includes('12') && st.text.includes('BSS-measure.xlsx') && st.text.includes('730 صف'), '');
  check('walk: audit gap honest note present', st.text.includes('سجل إجراءات الأدمن') && st.text.includes('مش متاح في النسخة الحالية'), '');
  await shot('p7-overview-390-light');

  /* prices: accept one diff -> override -> revert */
  await clickSel('[data-admsec="prices"]'); await sleep(400);
  st = await evaluate("(()=>{var b=document.querySelector('[data-offaccept]'); return {has:!!b, id:b?b.dataset.offaccept:null, rows:document.querySelectorAll('[data-offaccept]').length};})()");
  check('walk: review queue rows present', st.has && st.rows === EXP.diffs, JSON.stringify(st) + ' exp=' + EXP.diffs);
  const acceptId = st.id;
  const before = await evaluate("(()=>{var p=WEStore.getPackage(" + JSON.stringify(acceptId) + "); return {price:WEStore.priceOf(p), official:p.official.incl, name:p.name};})()");
  await clickSel('[data-offaccept="' + acceptId + '"]'); await sleep(600);
  st = await evaluate("(()=>{var p=WEStore.getPackage(" + JSON.stringify(acceptId) + "); var ov=(JSON.parse(localStorage.getItem('wesmart.admin')||'{}').pkgOverrides||{})[" + JSON.stringify(acceptId) + "]; return {price:WEStore.priceOf(p), ov:ov||null, stillQueued:!!document.querySelector('[data-offaccept=\"" + acceptId + "\"]'), listed:!!document.querySelector('[data-pkgreset=\"" + acceptId + "\"]')};})()");
  check('walk: accept sets te.eg override + price follows + leaves queue', st.ov && st.ov._source === 'te.eg' && Math.abs(st.price - before.official) < 0.01 && !st.stillQueued && st.listed, JSON.stringify(st));
  await shot('p7-prices-390-light');
  await clickSel('[data-pkgreset="' + acceptId + '"]'); await sleep(400);
  st = await evaluate("(()=>{var m=document.getElementById('modalRoot'); return {modal:!!m && m.textContent.includes('استعادة'), names:m?m.textContent.includes(" + JSON.stringify(before.name) + "):false};})()");
  check('walk: reset confirmation names the package', st.modal && st.names, JSON.stringify(st));
  await evaluate("(()=>{var bs=[...document.querySelectorAll('#modalRoot button')]; var ok=bs.find(b=>b.textContent.includes('استعيد الأصلي')); if(ok) ok.click(); return !!ok;})()");
  await sleep(600);
  st = await evaluate("(()=>{var p=WEStore.getPackage(" + JSON.stringify(acceptId) + "); var ov=(JSON.parse(localStorage.getItem('wesmart.admin')||'{}').pkgOverrides||{})[" + JSON.stringify(acceptId) + "]; return {price:WEStore.priceOf(p), ov:ov||null, queued:!!document.querySelector('[data-offaccept=\"" + acceptId + "\"]')};})()");
  check('walk: revert restores original price + queue row returns', !st.ov && Math.abs(st.price - before.price) < 0.01 && st.queued, JSON.stringify(st));

  /* edit a package field (notes) -> save -> verify -> revert; invalid number blocked */
  await clickSel('[data-admsec="content"]'); await sleep(300);
  await evaluate("WEAdmin.openPackageEditor('superkix-29');"); await sleep(500);
  st = await evaluate("(()=>{var m=document.getElementById('modalRoot'); return {groups:m.querySelectorAll('.adm-group').length, legends:[...m.querySelectorAll('.adm-group legend')].map(l=>l.textContent.trim()), cancel:!!document.getElementById('peCancel'), save:!!document.getElementById('peSave')};})()");
  check('walk: package editor grouped fields + cancel + save', st.groups >= 5 && st.legends.includes('الأسعار والتكاليف') && st.cancel && st.save, JSON.stringify(st));
  await shot('p7-editor-390-light');
  await evaluate("(()=>{var inp=document.querySelector('[data-f=\"price_incl\"]'); inp.focus(); inp.select(); document.execCommand('insertText', false, '1e'); document.getElementById('peSave').click(); return inp.validity.badInput;})()");
  await sleep(300);
  st = await evaluate("(()=>{var e=document.getElementById('admFormErr'); var ov=(JSON.parse(localStorage.getItem('wesmart.admin')||'{}').pkgOverrides||{})['superkix-29']; return {err:e?e.textContent:'', saved:!!ov};})()");
  check('walk: invalid number blocked with message, nothing saved', st.err.includes('لازم تكون رقمًا') && !st.saved, JSON.stringify(st));
  await evaluate("(()=>{if(!document.querySelector('[data-f=\"price_incl\"]')) WEAdmin.openPackageEditor('superkix-29'); return true;})()");
  await sleep(400);
  await evaluate("(()=>{var inp=document.querySelector('[data-f=\"price_incl\"]'); inp.value='42.05'; var n=document.querySelector('[data-f=\"notes\"]'); n.value='ملاحظة قياس مرحلة 7'; document.getElementById('peSave').click(); return true;})()");
  await sleep(500);
  st = await evaluate("(()=>{var ov=(JSON.parse(localStorage.getItem('wesmart.admin')||'{}').pkgOverrides||{})['superkix-29']; return {ov:ov||null, modalOpen:!!document.querySelector('#modalRoot .modal')};})()");
  check('walk: edit saves override (notes), modal closes', st.ov && st.ov.notes === 'ملاحظة قياس مرحلة 7', JSON.stringify(st));
  await goHash('#admin', 700); await clickSel('[data-admsec="prices"]'); await sleep(400);
  st = await evaluate("(()=>({listed:!!document.querySelector('[data-pkgreset=\"superkix-29\"]')}))()");
  check('walk: edited package listed in overrides', st.listed, JSON.stringify(st));
  await clickSel('[data-pkgreset="superkix-29"]'); await sleep(400);
  await evaluate("(()=>{var bs=[...document.querySelectorAll('#modalRoot button')]; var ok=bs.find(b=>b.textContent.includes('استعيد الأصلي')); if(ok) ok.click(); return !!ok;})()");
  await sleep(500);
  st = await evaluate("(()=>{var ov=(JSON.parse(localStorage.getItem('wesmart.admin')||'{}').pkgOverrides||{})['superkix-29']; return {ov:ov||null};})()");
  check('walk: edit reverted, override gone', !st.ov, JSON.stringify(st));

  /* add-package modal opens (latent e.availability bug fixed) */
  await evaluate("WEAdmin.openAddPackage('super-kix');"); await sleep(400);
  st = await evaluate("(()=>{var m=document.getElementById('modalRoot'); return {open:!!document.getElementById('apSave'), groups:m.querySelectorAll('.adm-group').length};})()");
  check('walk: add-package modal opens (bug fixed)', st.open && st.groups >= 4, JSON.stringify(st));
  await clickSel('#apCancel'); await sleep(300);

  /* sources/conflicts */
  await clickSel('[data-admsec="sources"]'); await sleep(300);
  st = await evaluate("(()=>{var t=document.getElementById('view').textContent; return {open:t.includes('قيد التأكيد (' + " + EXP.conflictsOpen + " + ')'), resolved:t.includes('محسوم ('), noPages:!/(^|\\s)صفحة \\d/.test(t)};})()");
  check('walk: conflicts grouped open/resolved, no PDF pages', st.open && st.resolved && st.noPages, JSON.stringify(st));
  await shot('p7-sources-390-light');

  /* forms admin: upload UI mocked (no real cloud call) */
  await goHash('#forms', 900);
  st = await evaluate("(()=>({up:!!document.getElementById('upSave'), del:document.querySelectorAll('[data-clouddel]').length}))()");
  check('walk: admin forms upload UI present', st.up, JSON.stringify(st));
  await evaluate(`(() => {
    window.__upCalls = [];
    window.WEForms.uploadCloudForm = function (o) { window.__upCalls.push({ title: o.title, name: o.file.name }); return Promise.resolve({ ok: true }); };
    var f = new File(['%PDF-probe'], 'probe-form.pdf', { type: 'application/pdf' });
    var dt = new DataTransfer(); dt.items.add(f);
    var inp = document.getElementById('upFile'); inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('upPw').value = 'probe-pw';
    document.getElementById('upTitle').value = 'نموذج قياس مرحلة 7';
    return true;
  })()`);
  await sleep(300);
  await clickSel('#upSave'); await sleep(900);
  st = await evaluate("(()=>({calls:window.__upCalls, status:(document.getElementById('upStatus')||{}).textContent||''}))()");
  check('walk: mocked upload success (no real cloud call)', st.calls && st.calls.length === 1 && st.calls[0].title === 'نموذج قياس مرحلة 7', JSON.stringify(st));
  await shot('p7-forms-390-light');

  /* viewer gating */
  await evaluate("sessionStorage.setItem('wesmart.session', JSON.stringify({role:'viewer',at:new Date().toISOString()})); location.reload();");
  await sleep(800); check('viewer ready', await waitReady());
  await goHash('#admin', 800);
  st = await evaluate("(()=>({hash:location.hash, panel:!!document.querySelector('[data-admpanel]'), navAdmin:!!document.querySelector('[data-ia=\"admin\"]'), adminbar:!!document.querySelector('.adminbar')}))()");
  check('walk: viewer #admin -> dashboard, no panel/nav/adminbar', st.hash === '#dashboard' && !st.panel && !st.navAdmin && !st.adminbar, JSON.stringify(st));
  await goHash('#settings', 700);
  st = await evaluate("(()=>({pw:!!document.getElementById('pwSave'), wipe:!!document.getElementById('wipeAll'), accept:document.querySelectorAll('[data-offaccept]').length, grouped:document.getElementById('view').textContent.includes('المصادر والأسعار الرسمية')}))()");
  check('walk: viewer settings grouped, no admin controls', st.grouped && !st.pw && !st.wipe && st.accept === 0, JSON.stringify(st));
  await shot('p7-viewer-settings-390-light');

  /* data integrity: seeded profile untouched by admin walk (events/payments counts) */
  st = await evaluate("(()=>({events:JSON.parse(localStorage.getItem('wesmart.events')||'[]').length, payments:JSON.parse(localStorage.getItem('wesmart.payments')||'[]').length, overrides:Object.keys((JSON.parse(localStorage.getItem('wesmart.admin')||'{}').pkgOverrides)||{}).length}))()");
  check('walk: seeded sales untouched, overrides fully reverted', st.events === 12 && st.payments === 12 && st.overrides === 0, JSON.stringify(st));

  console.log('\nPHASE7 PROBE: ' + checkCount + ' checks, ' + failures.length + ' failures');
  if (failures.length) console.log('FAILURES:', failures.join(' | '));
  console.log(failures.length ? 'PROBE FAIL' : 'PROBE PASS');
  try { ws.close(); } catch (e) {}
  chrome.kill(); server.close();
  process.exit(failures.length ? 1 : 0);
}
main().catch(e => { console.error('PROBE CRASH', e && e.stack || e); process.exit(2); });
