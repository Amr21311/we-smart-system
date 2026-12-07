/* Redesign Phase 6 Sales Workspace probe — real headless Chrome via CDP.
   Serves vercel-site locally in an isolated profile (no real user data is
   touched; seeded sales live only in this profile's localStorage).
   Measures overflow/clip/FAB/contrast/touch/font at 9 widths x light+dark
   on: sales landing, targets, wizard result, compare n3, calculators,
   coach, forms. Then walks at 390px: landing -> targets month view ->
   BSS import preview with tests/test-sheet.xlsx (preview only, cancelled,
   nothing saved) -> recommender 500 EGP / 480GB headline -> compare n3
   scroll + sticky header/label -> coach scenario open -> forms
   search/filter/download -> admin upload UI with mocked
   WEForms.uploadCloudForm (success + error; no real cloud upload) ->
   viewer sees no upload/delete. Screenshots to redesign-phase6-shots/.
   Run: CHROME_BIN=/opt/meta-chromium/chrome node tests/phase6-sales-probe.js */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'vercel-site');
const SHOTS = path.join(ROOT, 'redesign-phase6-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const OUT_JSON = process.env.PHASE6_OUT || path.join(ROOT, 'redesign-scratch', 'phase6-measure-after.json');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const CLOUD_FORM = { id: 'cloud-probe-1', title: 'نموذج سحابي تجريبي للقياس', division: 'Mobile', purpose: 'نموذج مرفوع سحابيًا لاختبار العرض فقط.', url: 'https://example.invalid/forms/cloud-probe-1.pdf', pathname: 'forms/cloud-probe-1.pdf', size: 204800, uploadedAt: '2026-12-01T10:00:00Z', documents: ['بطاقة الرقم القومي'], keywords: ['تجريبي'] };
const server = http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/') url = '/index.html';
  if (url === '/api/forms-list') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify([CLOUD_FORM])); return; }
  if (url.startsWith('/api/')) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"ok":false}'); return; }
  if (url === '/test-sheet.xlsx') { res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); res.end(fs.readFileSync(path.join(ROOT, 'tests', 'test-sheet.xlsx'))); return; }
  if (url === '/xlsx.full.min.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(fs.readFileSync(path.join(ROOT, 'tests', 'node', 'node_modules', 'xlsx', 'dist', 'xlsx.full.min.js'))); return; }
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
  const chromeArgs = ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--remote-debugging-port=9337', '--user-data-dir=/tmp/p6chrome-' + Date.now(), '--window-size=1440,900'];
  if (!CHROME.includes('headless-shell')) chromeArgs.push('--headless=new');
  chromeArgs.push('about:blank');
  const chrome = spawn(CHROME, chromeArgs, { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 50 && !wsUrl; i++) {
    try { const j = await (await fetch('http://127.0.0.1:9337/json/version')).json(); wsUrl = j.webSocketDebuggerUrl; }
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
  try { await send('Browser.grantPermissions', { origin: BASE.replace(/\/$/, ''), permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }); } catch (e) {}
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
      if(el.closest && (el.closest('.tblwrap')||el.closest('.cmp-scroll')||el.closest('.imp-scroll')||el.closest('.modal')))return;
      var r=el.getBoundingClientRect(); if(r.width===0||r.height===0)return;
      if(r.right>viewR.right+1.5||r.left<viewR.left-1.5){out.clip++; if(!out.clipWhat)out.clipWhat=(el.className||el.tagName)+' r='+Math.round(r.right)+' vr='+Math.round(viewR.right);}
    });
    var fab=document.getElementById('aiFab'); out.fabMax=0;
    function clipR(r,b){var l=Math.max(r.left,b.left),rt=Math.min(r.right,b.right),t=Math.max(r.top,b.top),bt=Math.min(r.bottom,b.bottom);if(rt<=l||bt<=t)return null;return{left:l,right:rt,top:t,bottom:bt};}
    if(fab&&R(fab).width>0&&getComputedStyle(fab).display!=='none'){var fr=R(fab);var zone={left:fr.left,right:fr.right,top:fr.top,bottom:fr.bottom};var ring=fab.querySelector('.fab-ring');if(ring){var cx=(fr.left+fr.right)/2,cy=(fr.top+fr.bottom)/2;var hw=(fr.width/2+5)*1.18,hh=(fr.height/2+5)*1.18;zone={left:Math.min(zone.left,cx-hw),right:Math.max(zone.right,cx+hw),top:Math.min(zone.top,cy-hh),bottom:Math.max(zone.bottom,cy+hh)};}
    view.querySelectorAll('*').forEach(function(el){var r=el.getBoundingClientRect();if(r.width===0||r.height===0)return;var c=clipR({left:r.left,right:r.right,top:r.top,bottom:r.bottom},viewR);if(!c)return;var w=Math.min(zone.right,c.right)-Math.max(zone.left,c.left);var h=Math.min(zone.bottom,c.bottom)-Math.max(zone.top,c.top);if(w>0&&h>0)out.fabMax=Math.max(out.fabMax,Math.round(w*h));});}
    var minRatio=99,worstC='';
    view.querySelectorAll('.ws-eyebrow,.ws-sub,.ws-tab,.ws-card-txt b,.ws-card-txt span,.ws-card-meta,.we-kpi-num,.imp-chip,.imp-steps li,.log-count,.wiz-group-t,.wiz-budget-head,.coach-cat-head,.coach-cat-n,.calc-group-t,.calc-result,.form-meta .badge,.form-src,.forms-count,.up-status,.view-title,.card h3,.card h4,.muted,.badge,.btn,.chip,.kv b,.kv span,.coach-count,.coach-body p,.coach-body li,.imp-status').forEach(function(el){
      var r=R(el); if(r.width===0)return; var cs=getComputedStyle(el);
      var txt=(el.textContent||el.value||'').trim();
      if(txt){var rt=ratio(cs.color,effBg(el));if(rt<minRatio){minRatio=rt;worstC=(el.className||'')+' '+txt.slice(0,24);}}
    });
    out.minContrast=minRatio; out.worstContrast=worstC;
    var minTouch=999,worstT='';
    view.querySelectorAll('button,select,summary,input:not([type="checkbox"]):not([type="range"]),a.btn,label.chk').forEach(function(el){var r=R(el);if(r.width===0||r.height===0)return;var m=Math.min(r.width,r.height);if(el.tagName==='LABEL')m=r.height;if(m<minTouch){minTouch=Math.round(m*10)/10;worstT=(el.className||el.tagName)+' '+(el.textContent||'').trim().slice(0,20);}});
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

  /* seed isolated profile: viewer session + December 2026 sales with big revenue */
  const seedEvents = [];
  const cats = [['fv', 24, 412.5], ['fbb', 22, 298.75], ['mobile', 11, 185.0]];
  let n = 0;
  cats.forEach(([cat, count, amt]) => {
    for (let i = 0; i < count; i++) {
      n++;
      seedEvents.push({ id: 'seed-' + n, category: cat, gold_confirmed: false, gold_candidate: cat === 'mobile' && i === 0, subtype: cat.toUpperCase() + ' بيع تجريبي', service_number: '0100000' + String(100 + n), date: '2026-12-' + String(1 + (n % 27)).padStart(2, '0'), time: '', amount: amt, note: 'بيانات قياس معزولة', source: 'import', txn_ids: [], components: [], reversed: n === 3, created_at: '2026-12-07T00:00:00Z' });
    }
  });
  seedEvents.push({ id: 'seed-rev', category: 'fbb', gold_confirmed: false, subtype: 'عملية كبيرة للقياس', service_number: '0100000999', date: '2026-12-05', time: '', amount: 118000.0, note: 'قياس KPI', source: 'import', txn_ids: [], components: [], created_at: '2026-12-07T00:00:00Z' });
  const seedSettings = { goldThreshold: 80, excludeFridays: true, cpeCountsDevice: false, targets: { '2026-12': { mobile: 20, gold: 5, fbb: 25, fv: 25, wallet: 10, revenue: 150000 } }, incentives: {} };

  await S('Page.navigate', { url: BASE });
  await sleep(600);
  await evaluate("sessionStorage.setItem('wesmart.session', JSON.stringify({role:'viewer',at:new Date().toISOString()})); localStorage.setItem('wesmart.theme', JSON.stringify('light')); localStorage.setItem('wesmart.events', " + JSON.stringify(JSON.stringify(seedEvents)) + "); localStorage.setItem('wesmart.settings', " + JSON.stringify(JSON.stringify(seedSettings)) + "); location.reload();");
  await sleep(800);
  check('ready', await waitReady());
  await setViewport(390);

  /* build compare n3 state via system page compare buttons */
  await goHash('#sys/we-space', 900);
  const cmpClicked = await evaluate("(()=>{var bs=[...document.querySelectorAll('[data-compare]')]; bs.slice(0,3).forEach(b=>b.click()); return bs.length;})()");
  check('compare prep: 3 packages selected from system page', cmpClicked >= 3, 'buttons=' + cmpClicked);
  await goHash('#compare', 700);
  const cmpState = await evaluate("(()=>{var t=document.querySelector('.we-compare'); return t? t.className : '';})()");
  check('compare n3 table present', String(cmpState).includes('cmp-n3'), String(cmpState));

  /* wizard result state (defaults: 4 users x 120GB video = 480GB, budget 500) */
  await goHash('#support', 700);
  for (let i = 0; i < 5; i++) { await clickSel('#advNext'); await sleep(250); }
  const wizState = await evaluate("(()=>{var v=document.getElementById('view'); return v? v.textContent : '';})()");
  check('wizard result reached (500/480 defaults)', String(wizState).includes('حساب الاحتياج'));

  /* ---- measurements: 7 pages x 9 widths x light+dark ---- */
  const WIDTHS = [360, 375, 390, 414, 430, 768, 1024, 1366, 1440];
  const PAGES = [
    ['landing', '#sales-tools'], ['targets', '#targets'], ['wizard-result', null],
    ['compare-n3', '#compare'], ['calculators', '#calculators'], ['coach', '#coach'], ['forms', '#forms']
  ];
  const measures = [];
  for (const theme of ['light', 'dark']) {
    await evaluate("localStorage.setItem('wesmart.theme', JSON.stringify(" + JSON.stringify(theme) + ")); document.documentElement.dataset.theme=" + JSON.stringify(theme) + ";");
    for (const [page, hash] of PAGES) {
      if (hash) await goHash(hash, 650);
      if (page === 'wizard-result') { await goHash('#support', 650); const hasNext = await evaluate("!!document.getElementById('advNext')"); if (hasNext) { for (let i = 0; i < 5; i++) { await clickSel('#advNext'); await sleep(200); } } }
      if (page === 'forms') await sleep(500);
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

  /* ---- walk at 390 light ---- */
  await evaluate("localStorage.setItem('wesmart.theme', JSON.stringify('light')); document.documentElement.dataset.theme='light';");
  await setViewport(390);
  await goHash('#dashboard', 700);
  await clickSel('[data-act="calculators"]');
  await sleep(600);
  let st = await evaluate("(()=>({hash:location.hash, subnav:!!document.querySelector('.ws-subnav'), cur:(document.querySelector('.ws-tab[aria-current]')||{}).dataset ? document.querySelector('.ws-tab[aria-current]').dataset.ws : null, cards:document.querySelectorAll('.ws-card').length}))()");
  check('walk: dashboard أدوات المبيعات -> workspace landing', st.hash === '#sales-tools' && st.subnav && st.cur === 'overview' && st.cards === 6, JSON.stringify(st));
  await shot('p6-landing-390-light');

  await clickSel('[data-ws="targets"]');
  await sleep(700);
  st = await evaluate("(()=>{var mp=document.getElementById('mPick'); var kpis=[...document.querySelectorAll('.we-kpi-num')].map(e=>({t:e.textContent.trim(), wrap:getComputedStyle(e).whiteSpace, h:e.getBoundingClientRect().height, lh:parseFloat(getComputedStyle(e).lineHeight)})); return {hash:location.hash, cur:document.querySelector('.ws-tab[aria-current]').dataset.ws, monthType:mp?mp.type:null, monthVal:mp?mp.value:null, kpis:kpis, logCount:(document.querySelector('.log-count')||{}).textContent||'', viewerImport:!!document.getElementById('importFile')};})()");
  check('walk: targets month view (input[type=month], KPI nowrap)', st.hash === '#targets' && st.cur === 'targets' && st.monthType === 'month' && st.kpis.length >= 3 && st.kpis.every(k => k.wrap === 'nowrap'), JSON.stringify(st).slice(0, 300));
  check('walk: KPI numbers single line (F4)', st.kpis.every(k => k.h <= k.lh * 1.6), JSON.stringify(st.kpis));
  check('walk: viewer sees no BSS import control', st.viewerImport === false);
  check('walk: sales log result count visible', /عرض \d+ من \d+/.test(st.logCount), st.logCount);
  await clickSel('#mPrev'); await sleep(500);
  const prevMonth = await evaluate("document.getElementById('mPick').value");
  await clickSel('#mNext'); await sleep(500);
  const backMonth = await evaluate("document.getElementById('mPick').value");
  check('walk: month prev/next navigation', prevMonth !== backMonth && backMonth === st.monthVal, prevMonth + ' -> ' + backMonth);
  await shot('p6-targets-390-light');

  /* admin session for import preview (isolated profile only) */
  await evaluate("sessionStorage.setItem('wesmart.session', JSON.stringify({role:'admin',at:new Date().toISOString()})); location.reload();");
  await sleep(800);
  check('admin ready', await waitReady());
  await goHash('#targets', 800);
  const eventsBefore = await evaluate("JSON.parse(localStorage.getItem('wesmart.events')||'[]').length");
  await evaluate("(()=>{ if(typeof XLSX!=='undefined') return 'cdn'; var sc=document.createElement('script'); sc.src='/xlsx.full.min.js'; document.head.appendChild(sc); return 'injected'; })()");
  for (let i = 0; i < 20; i++) { if (await evaluate("typeof XLSX!=='undefined'")) break; await sleep(250); }
  check('walk: XLSX available for import', await evaluate("typeof XLSX!=='undefined'"));
  await evaluate(`(async () => {
    var buf = await (await fetch('/test-sheet.xlsx')).arrayBuffer();
    var f = new File([buf], 'test-sheet.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    var dt = new DataTransfer(); dt.items.add(f);
    var inp = document.getElementById('importFile'); inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  let preview = null;
  for (let i = 0; i < 40; i++) {
    preview = await evaluate("(()=>{var m=document.querySelector('.modal'); if(!m) return null; return {text:m.textContent, steps:[...m.querySelectorAll('.imp-steps li')].map(li=>li.getAttribute('aria-current')||li.className), chips:m.querySelectorAll('.imp-chip').length, inc:m.querySelectorAll('[data-inc]').length, cats:m.querySelectorAll('[data-cat-sel]').length, gold:m.querySelectorAll('[data-goldchk]').length, theadPos:m.querySelector('.import-tbl thead th')?getComputedStyle(m.querySelector('.import-tbl thead th')).position:null};})()");
    if (preview && preview.inc > 0) break;
    await sleep(300);
  }
  check('walk: import preview opens with steps+chips+controls', !!preview && preview.inc > 0 && preview.cats === preview.inc && preview.chips >= 3, preview ? JSON.stringify({ inc: preview.inc, chips: preview.chips, gold: preview.gold }) : 'no preview');
  const pvNums = preview ? { fv: (/FV:\s*(\d+)/.exec(preview.text) || [])[1], fbb: (/FBB:\s*(\d+)/.exec(preview.text) || [])[1], mob: (/موبايل:\s*(\d+)/.exec(preview.text) || [])[1], rev: (/إيراد كلي\s*([\d,.]+)/.exec(preview.text) || [])[1] } : {};
  check('walk: preview shows FV/FBB/Mobile counts + revenue (test-sheet.xlsx)', !!preview && pvNums.fv !== undefined && pvNums.fbb !== undefined && pvNums.mob !== undefined && !!pvNums.rev, JSON.stringify(pvNums));
  check('walk: preview step 2 current + sticky table header', !!preview && preview.steps[1] === 'step' && preview.theadPos === 'sticky', preview ? JSON.stringify(preview.steps) + ' ' + preview.theadPos : '');
  await shot('p6-import-preview-390');
  await clickSel('#impCancel');
  await sleep(400);
  const eventsAfter = await evaluate("JSON.parse(localStorage.getItem('wesmart.events')||'[]').length");
  check('walk: import cancelled — nothing saved', eventsAfter === eventsBefore, eventsBefore + ' -> ' + eventsAfter);

  /* recommender 500/480 */
  await goHash('#support', 700);
  const wizRestart = await evaluate("!!document.getElementById('advRestart')");
  if (wizRestart) { await clickSel('#advRestart'); await sleep(300); }
  const wizGroups = await evaluate("(()=>({groups:[...document.querySelectorAll('.wiz-group-t')].map(e=>e.textContent), budget:(document.getElementById('budRange')||{}).value||null}))()");
  check('walk: wizard grouped inputs (step 1)', wizGroups.groups.includes('الاحتياج والاستخدام'), JSON.stringify(wizGroups));
  for (let i = 0; i < 5; i++) { await clickSel('#advNext'); await sleep(250); }
  st = await evaluate("(()=>{var v=document.getElementById('view'); var t=v.textContent; var head=v.querySelector('.wiz-budget-head'); var mathIdx=t.indexOf('حساب الاحتياج'); var overIdx=t.indexOf('فوق الميزانية — للمقارنة بس'); return {head:head?head.textContent.trim():'', headFirst:head? (t.indexOf(head.textContent.trim().slice(0,20)) < mathIdx) : false, over:overIdx!==-1, trophyAfterOver: overIdx===-1? null : t.slice(overIdx).includes('🏆'), pitch:!!document.getElementById('pitchCopy'), wa:!!document.getElementById('waCopy')};})()");
  check('walk: 500/480 headline «مفيش باقة في الميزانية دي» first', st.head.includes('مفيش باقة في الميزانية دي') && st.headFirst, st.head.slice(0, 120));
  check('walk: over-budget comparison-only, no trophy', st.over && st.trophyAfterOver === false);
  check('walk: pitch + WhatsApp summary preserved', st.pitch && st.wa);
  await shot('p6-wizard-result-390');

  /* compare n3 scroll + sticky (rebuild set: admin reload cleared in-memory compareSet) */
  await goHash('#sys/we-space', 900);
  await evaluate("(()=>{var bs=[...document.querySelectorAll('[data-compare]')]; bs.slice(0,3).forEach(b=>b.click()); return bs.length;})()");
  await goHash('#compare', 700);
  st = await evaluate(`(() => {
    var wrap=document.querySelector('.cmp-scroll'); var tbl=document.querySelector('.we-compare');
    var th=tbl.querySelector('thead th'); var lbl=tbl.querySelector('tbody th');
    var out={scrolls: wrap.scrollWidth > wrap.clientWidth, theadPos:getComputedStyle(th).position, labelPos:getComputedStyle(lbl).position, cls:tbl.className};
    wrap.scrollTop=300; wrap.scrollLeft=-200;
    return new Promise(res=>setTimeout(()=>{
      var wr=wrap.getBoundingClientRect(); var hr=th.getBoundingClientRect(); var lr=lbl.getBoundingClientRect();
      out.headerStays=Math.abs(hr.top-wr.top)<3; out.labelStays=Math.abs(lr.left-wr.left)<3 || Math.abs(lr.right-wr.right)<3;
      out.srcFull=(tbl.textContent||'').includes('المصدر'); out.checkInline=!!tbl.querySelector('.we-best-wrap');
      res(out);
    },150));
  })()`);
  check('walk: compare n3 genuinely scrolls at 390', st.scrolls === true, JSON.stringify(st));
  check('walk: sticky header row + sticky label column (F8)', st.theadPos === 'sticky' && st.labelPos === 'sticky' && st.headerStays && st.labelStays, JSON.stringify(st));
  check('walk: compare ✓ inline + المصدر row present', st.checkInline && st.srcFull);
  await shot('p6-compare-n3-390');

  /* coach */
  await goHash('#coach', 700);
  st = await evaluate("(()=>({heads:[...document.querySelectorAll('.coach-cat-head')].map(e=>e.textContent.trim()), count:(document.querySelector('.coach-count')||{}).textContent||''}))()");
  check('walk: coach grouped incl company objections', st.heads.some(h => h.includes('اعتراضات عن الشركة')) && st.heads.some(h => h.includes('(13)')), JSON.stringify(st.heads));
  await evaluate("(()=>{var heads=[...document.querySelectorAll('.coach-cat-head')]; var obj=heads.find(h=>h.textContent.includes('اعتراضات عن الشركة')); var card=obj.nextElementSibling; card.querySelector('[data-coachopen]').click(); return true;})()");
  await sleep(500);
  st = await evaluate("(()=>{var b=document.querySelector('.coach-body'); return {open:!!b, steps:b?b.querySelectorAll('.coach-steps li').length:0, roleplay:b?!!b.querySelector('[data-roleplay]'):false, say:b?b.querySelectorAll('.coach-say').length:0};})()");
  check('walk: coach scenario opens with steps + roleplay entry', st.open && st.steps > 0 && st.roleplay && st.say > 0, JSON.stringify(st));
  await shot('p6-coach-390');

  /* forms (admin): search/filter/download + upload states mocked */
  await goHash('#forms', 900);
  st = await evaluate("(()=>({cards:document.querySelectorAll('.form-card').length, dl:document.querySelectorAll('[data-formdl]').length, cloud:document.body.textContent.includes('نموذج سحابي تجريبي للقياس'), upd:document.body.textContent.includes('آخر تحديث:'), del:document.querySelectorAll('[data-clouddel]').length, up:!!document.getElementById('upSave')}))()");
  check('walk: forms list incl cloud form + download + admin delete/upload', st.cards >= 74 && st.dl >= 70 && st.cloud && st.del >= 1 && st.up, JSON.stringify(st));
  await evaluate("(()=>{var i=document.getElementById('formsQ'); i.value='تجريبي'; i.dispatchEvent(new Event('input',{bubbles:true})); return true;})()");
  await sleep(400);
  st = await evaluate("(()=>({cards:document.querySelectorAll('.form-card').length, count:(document.querySelector('.forms-count')||{}).textContent||''}))()");
  check('walk: forms search filters to cloud probe form', st.cards === 1 && /عرض 1/.test(st.count), JSON.stringify(st));
  await evaluate("(()=>{var i=document.getElementById('formsQ'); i.value=''; i.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('[data-fsrc=\"builtin\"]').click(); return true;})()");
  await sleep(500);
  st = await evaluate("(()=>({cloudVisible:document.body.textContent.includes('نموذج سحابي تجريبي للقياس'), cards:document.querySelectorAll('.form-card').length}))()");
  check('walk: source filter builtin hides cloud forms', st.cloudVisible === false && st.cards >= 70, JSON.stringify(st));
  await evaluate("document.querySelector('[data-fsrc=\"all\"]').click();");
  await sleep(500);
  /* upload: file summary + mocked success */
  await evaluate(`(() => {
    window.__upCalls = [];
    window.WEForms.uploadCloudForm = function (o) { window.__upCalls.push({ title: o.title, name: o.file.name, size: o.file.size }); return Promise.resolve({ ok: true }); };
    var f = new File(['%PDF-probe'], 'probe-form.pdf', { type: 'application/pdf' });
    var dt = new DataTransfer(); dt.items.add(f);
    var inp = document.getElementById('upFile'); inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('upPw').value = 'probe-pw';
    document.getElementById('upTitle').value = 'نموذج قياس مرحلة 6';
    return true;
  })()`);
  await sleep(300);
  st = await evaluate("(()=>({info:(document.getElementById('upFileInfo')||{}).textContent||'', status:(document.getElementById('upStatus')||{}).textContent||''}))()");
  check('walk: upload selected-file summary (name/type/size)', st.info.includes('probe-form.pdf') && st.info.includes('PDF') && st.info.includes('بايت'), st.info);
  await clickSel('#upSave');
  await sleep(900);
  st = await evaluate("(()=>({calls:window.__upCalls, toast:(document.querySelector('#toastRoot')||{}).textContent||'', formBack:!!document.getElementById('upSave')}))()");
  check('walk: mocked upload success (no real cloud call)', st.calls && st.calls.length === 1 && st.calls[0].title === 'نموذج قياس مرحلة 6', JSON.stringify(st.calls));
  /* mocked error */
  await evaluate(`(() => {
    window.WEForms.uploadCloudForm = function () { return Promise.reject(new Error('رفض تجريبي من القياس')); };
    var f = new File(['%PDF-probe2'], 'probe-form2.pdf', { type: 'application/pdf' });
    var dt = new DataTransfer(); dt.items.add(f);
    var inp = document.getElementById('upFile'); inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('upPw').value = 'probe-pw';
    document.getElementById('upTitle').value = 'نموذج قياس خطأ';
    return true;
  })()`);
  await clickSel('#upSave');
  await sleep(800);
  st = await evaluate("(()=>{var s=document.getElementById('upStatus'); return {status:s?s.textContent:'', cls:s?s.className:'', barHidden:document.getElementById('upProgress')?document.getElementById('upProgress').hidden:null, btnEnabled:!document.getElementById('upSave').disabled};})()");
  check('walk: mocked upload error state honest + button re-enabled', st.status.includes('رفض تجريبي من القياس') && st.cls.includes('err') && st.btnEnabled, JSON.stringify(st));
  await shot('p6-forms-upload-390');
  /* delete: confirm modal appears, cancel keeps form */
  await evaluate("document.querySelector('[data-clouddel]').click();");
  await sleep(500);
  st = await evaluate("(()=>{var m=document.querySelector('.modal'); return {modal:!!m, text:m?m.textContent.slice(0,80):''};})()");
  check('walk: cloud delete asks confirmation', st.modal && st.text.includes('حذف'), st.text);
  await evaluate("(()=>{var bs=[...document.querySelectorAll('.modal button')]; var c=bs.find(b=>/إلغاء|رجوع/.test(b.textContent)) || document.getElementById('modalX'); c.click(); return true;})()");
  await sleep(400);
  st = await evaluate("document.body.textContent.includes('نموذج سحابي تجريبي للقياس')");
  check('walk: delete cancelled — cloud form kept', st === true);

  /* calculators copy (real clipboard) */
  await goHash('#calculators', 700);
  await evaluate("(()=>{var s=document.getElementById('capProfile'); s.value='video'; s.dispatchEvent(new Event('change',{bubbles:true})); return s.value;})()");
  await sleep(300);
  await clickSel('#capCopy');
  await sleep(400);
  let clip = '';
  try { clip = await evaluate("navigator.clipboard.readText()"); } catch (e) {}
  check('walk: capacity copy carries displayed need', String(clip).includes('مقدّر السعة') && String(clip).includes('480'), String(clip).slice(0, 120));
  await clickSel('#vatCopy');
  await sleep(400);
  try { clip = await evaluate("navigator.clipboard.readText()"); } catch (e) {}
  check('walk: VAT copy carries converted value', String(clip).includes('114') && String(clip).includes('شامل الضريبة'), String(clip).slice(0, 120));
  await shot('p6-calculators-390');

  /* viewer: no upload/delete */
  await evaluate("sessionStorage.setItem('wesmart.session', JSON.stringify({role:'viewer',at:new Date().toISOString()})); location.reload();");
  await sleep(800);
  check('viewer ready again', await waitReady());
  await goHash('#forms', 900);
  st = await evaluate("(()=>({up:!!document.getElementById('upSave'), file:!!document.getElementById('upFile'), del:document.querySelectorAll('[data-clouddel]').length, dl:document.querySelectorAll('[data-formdl]').length}))()");
  check('walk: viewer sees no upload/delete UI, downloads stay', !st.up && !st.file && st.del === 0 && st.dl >= 70, JSON.stringify(st));
  await shot('p6-forms-390-light');
  await evaluate("localStorage.setItem('wesmart.theme', JSON.stringify('dark')); document.documentElement.dataset.theme='dark';");
  await goHash('#sales-tools', 700);
  await shot('p6-landing-390-dark');
  await setViewport(1440);
  await goHash('#compare', 700);
  await shot('p6-compare-1440-light');
  await goHash('#sales-tools', 700);
  await shot('p6-landing-1440-light');

  console.log('\nPHASE6 PROBE: ' + checkCount + ' checks, ' + failures.length + ' failures');
  if (failures.length) console.log('FAILURES:', failures.join(' | '));
  console.log(failures.length ? 'PROBE FAIL' : 'PROBE PASS');
  try { chrome.kill(); } catch (e) {}
  server.close();
  process.exit(failures.length ? 1 : 0);
}
main().catch(e => { console.error('PROBE CRASH', e && e.stack || e); process.exit(2); });
