/* Redesign Phase 4 systems & knowledge-hub probe — real headless Chrome via CDP.
   Serves vercel-site locally, signs in as viewer (session injection), measures:
   division -> system walk (Super Kix / WE Gold / grandfather / WE Space) ->
   package detail -> back, in-page search filters, index jumps, code copy,
   expandable card details, Knowledge Hub search + type/service filters with
   counts reconciled against the data, hub favorites on the dashboard, and
   compare preservation — plus overflow/contrast/touch/font/FAB at
   9 widths x light+dark. Screenshots to redesign-phase4-shots/.
   Run: node tests/phase4-sys-probe.js */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'vercel-site');
const SHOTS = path.join(ROOT, 'redesign-phase4-shots');
fs.mkdirSync(SHOTS, { recursive: true });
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
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures.push(name + (extra ? ' (' + extra + ')' : ''));
}

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const BASE = 'http://127.0.0.1:' + port + '/';
  const chrome = spawn(process.env.CHROME_BIN || '/tmp/pptr/chrome-headless-shell/linux-158.0.8127.107/chrome-headless-shell-linux64/chrome-headless-shell', ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--remote-debugging-port=9335', '--user-data-dir=/tmp/p4chrome-' + Date.now(), '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 50 && !wsUrl; i++) {
    try { const j = await (await fetch('http://127.0.0.1:9335/json/version')).json(); wsUrl = j.webSocketDebuggerUrl; }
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
  async function setViewport(w) {
    await S('Emulation.setDeviceMetricsOverride', { width: w, height: w < 1024 ? 800 : 900, deviceScaleFactor: 1, mobile: w < 1024 });
    await sleep(150);
  }
  async function shot(name) {
    const r = await S('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64'));
    console.log('shot', name);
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
      if(el.closest && el.closest('.tblwrap'))return;
      var r=el.getBoundingClientRect(); if(r.width===0||r.height===0)return;
      if(r.right>viewR.right+1.5||r.left<viewR.left-1.5){out.clip++; if(!out.clipWhat)out.clipWhat=(el.className||el.tagName)+' r='+Math.round(r.right)+' vr='+Math.round(viewR.right);}
    });
    var fab=document.getElementById('aiFab'); out.fabMax=0;
    function clipR(r,b){var l=Math.max(r.left,b.left),rt=Math.min(r.right,b.right),t=Math.max(r.top,b.top),bt=Math.min(r.bottom,b.bottom);if(rt<=l||bt<=t)return null;return{left:l,right:rt,top:t,bottom:bt};}
    if(fab&&R(fab).width>0){var fr=R(fab);var zone={left:fr.left,right:fr.right,top:fr.top,bottom:fr.bottom};var ring=fab.querySelector('.fab-ring');if(ring){var cx=(fr.left+fr.right)/2,cy=(fr.top+fr.bottom)/2;var hw=(fr.width/2+5)*1.18,hh=(fr.height/2+5)*1.18;zone={left:Math.min(zone.left,cx-hw),right:Math.max(zone.right,cx+hw),top:Math.min(zone.top,cy-hh),bottom:Math.max(zone.bottom,cy+hh)};}
    view.querySelectorAll('*').forEach(function(el){var r=el.getBoundingClientRect();if(r.width===0||r.height===0)return;var c=clipR({left:r.left,right:r.right,top:r.top,bottom:r.bottom},viewR);if(!c)return;var w=Math.min(zone.right,c.right)-Math.max(zone.left,c.left);var h=Math.min(zone.bottom,c.bottom)-Math.max(zone.top,c.top);if(w>0&&h>0)out.fabMax=Math.max(out.fabMax,Math.round(w*h));});}
    var minRatio=99,worstC='';
    view.querySelectorAll('.we-syshead h1,.we-syshead-desc,.we-keystrip-div,.we-keystrip-count,.we-status .we-trust,.we-status-counts,.we-status-meta,.we-sys-sec-title,.we-pkg-name,.we-price-num,.we-price-per,.we-spec,.v8-box-l,.v8-box-v,.v8-box-s,.v8-line,.we-sysindex-btn,.kh-title,.kh-sub,.kh-body,.kh-meta,.kh-type,.kh-status,.kh-div,.we-group-title,.we-group-counts,.we-group-jump-btn,.we-sys-card h3,.we-sys-desc,.we-sys-cheap,.v8-note,.we-trust-label,.chip,.btn,.view-title,.muted,.kh-fee b,.v8-code-desc').forEach(function(el){
      var r=R(el); if(r.width===0)return; var cs=getComputedStyle(el);
      var txt=(el.textContent||'').trim();
      if(txt){var rt=ratio(cs.color,effBg(el));if(rt<minRatio){minRatio=rt;worstC=(el.className||'')+' '+txt.slice(0,24);}}
    });
    out.minContrast=minRatio; out.worstContrast=worstC;
    var minTouch=999,worstT='';
    view.querySelectorAll('button,select,summary,input:not([type="checkbox"])').forEach(function(el){var r=R(el);if(r.width===0||r.height===0)return;var m=Math.min(r.width,r.height);if(m<minTouch){minTouch=Math.round(m*10)/10;worstT=(el.className||el.tagName)+' '+(el.textContent||'').trim().slice(0,20);}});
    view.querySelectorAll('a.btn,a.we-touch-link,label.chk').forEach(function(el){var r=R(el);if(r.width===0||r.height===0)return;if(r.height<minTouch){minTouch=Math.round(r.height*10)/10;worstT='link '+(el.textContent||'').trim().slice(0,20);}});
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

  await S('Page.navigate', { url: BASE });
  await sleep(600);
  await evaluate("sessionStorage.setItem('wesmart.session', JSON.stringify({role:'viewer',user:'WE',ts:Date.now()})); localStorage.setItem('wesmart.theme', JSON.stringify('light')); location.reload();");
  await sleep(800);
  check('ready', await waitReady());

  const PAGES = [
    ['division-mobile', '#div/Mobile'],
    ['sys-superkix', '#sys/super-kix'],
    ['sys-gold', '#sys/we-gold'],
    ['sys-gf-oldkix', '#sys/old-kix'],
    ['sys-space', '#sys/we-space'],
    ['hub', '#knowledge']
  ];
  const WIDTHS = [360, 375, 390, 414, 430, 768, 1024, 1366, 1440];
  for (const theme of ['light', 'dark']) {
    await evaluate("document.documentElement.dataset.theme='" + theme + "';");
    for (const w of WIDTHS) {
      await setViewport(w);
      for (const [pname, hash] of PAGES) {
        await evaluate("location.hash='" + hash + "';");
        await sleep(420);
        let m = await evaluate(MEASURE).catch(() => null);
        if (!m || m.overflow === -1) { await sleep(600); m = await evaluate(MEASURE); }
        check(theme + ' ' + w + ' ' + pname + ': overflow 0', m.overflow === 0, 'overflow=' + m.overflow);
        check(theme + ' ' + w + ' ' + pname + ': no clipped content', m.clip === 0, 'clip=' + m.clip + ' ' + m.clipWhat);
        let fabWorst = m.fabMax;
        for (const frac of [0.5, 1]) {
          await evaluate("var v=document.getElementById('view'); v.scrollTop = (v.scrollHeight - v.clientHeight) * " + frac + ";");
          await sleep(200);
          const mm = await evaluate(MEASURE);
          fabWorst = Math.max(fabWorst, mm.fabMax);
        }
        await evaluate("document.getElementById('view').scrollTop = 0;");
        check(theme + ' ' + w + ' ' + pname + ': FAB 0', fabWorst === 0, 'fab=' + fabWorst);
        check(theme + ' ' + w + ' ' + pname + ': contrast>=4.5', m.minContrast >= 4.5, m.minContrast + ' ' + m.worstContrast);
        check(theme + ' ' + w + ' ' + pname + ': touch>=44', m.minTouch >= 44, 'min=' + m.minTouch + ' ' + m.worstTouch);
        check(theme + ' ' + w + ' ' + pname + ': font>=11', m.minFont >= 11, 'min=' + m.minFont + ' ' + m.worstFont);
        if (w === 390 && theme === 'light') await shot(pname + '-390-light');
        if (w === 390 && theme === 'dark') await shot(pname + '-390-dark');
        if (w === 1440 && theme === 'light' && (pname === 'sys-space' || pname === 'hub')) await shot(pname + '-1440-light');
      }
    }
  }

  /* ---- functional walk at 390 light ---- */
  await evaluate("document.documentElement.dataset.theme='light';");
  await setViewport(390);
  await evaluate("location.hash='#div/Mobile';");
  await sleep(700);
  const divWalk = await evaluate(`(() => {
    var secs=[...document.querySelectorAll('[data-group-sec]')].map(function(s){return s.dataset.groupSec;});
    var jump=[...document.querySelectorAll('[data-group-jump]')].map(function(b){return b.dataset.groupJump;});
    var cards=document.querySelectorAll('.we-sys-card').length;
    var head=document.querySelector('.we-div-summary') ? document.querySelector('.we-div-summary').textContent : '';
    return {secs:secs, jump:jump, cards:cards, head:head};
  })()`);
  check('walk: division groups + jump bar', JSON.stringify(divWalk.secs) === JSON.stringify(['card', 'bill', 'corp']) && JSON.stringify(divWalk.jump) === JSON.stringify(['card', 'bill', 'corp']), JSON.stringify(divWalk));
  check('walk: division header count matches cards', divWalk.head.includes(divWalk.cards + ' نظام'), divWalk.head + ' cards=' + divWalk.cards);
  await evaluate("document.querySelector('[data-group-jump=\"corp\"]').click();");
  await sleep(900);
  const jumpPos = await evaluate("var s=document.getElementById('group-Mobile-corp'), v=document.getElementById('view'); var sr=s.getBoundingClientRect(), vr=v.getBoundingClientRect(); sr.top - vr.top;");
  check('walk: division jump lands section at view top area', jumpPos > -40 && jumpPos < 220, 'offset=' + Math.round(jumpPos));
  await evaluate("document.querySelector('[data-sys=\"super-kix\"]').click();");
  await sleep(800);
  const sk = await evaluate(`(() => {
    var t=document.getElementById('view').textContent;
    return {
      hash: location.hash,
      keystrip: !!document.querySelector('.we-keystrip'),
      index: [...document.querySelectorAll('[data-sysjump]')].map(function(b){return b.dataset.sysjump;}),
      cards: document.querySelectorAll('[data-pkgcard]').length,
      trustPills: document.querySelectorAll('.we-trust.ok,.we-trust.warn,.we-trust.soft').length,
      more: document.querySelectorAll('.we-pkg-more').length,
      price: (document.querySelector('[data-pkgcard="superkix-29"] .we-price-num')||{}).textContent||'',
      taxNote: t.includes('شامل الضريبة'),
      codesSec: !!document.getElementById('sys-sec-codes'),
      procSec: !!document.getElementById('sys-sec-procedures')
    };
  })()`);
  check('walk: Super Kix opens unified page', sk.hash === '#sys/super-kix' && sk.keystrip && sk.cards === 7, JSON.stringify(sk));
  check('walk: Super Kix index sections (no procedures)', sk.index.includes('packages') && sk.index.includes('codes') && sk.index.includes('sources') && !sk.index.includes('procedures'), sk.index.join(','));
  check('walk: Super Kix trust pill once + expandable cards', sk.trustPills === 1 && sk.more === 7, 'pills=' + sk.trustPills + ' more=' + sk.more);
  check('walk: Super Kix 29 price + tax note', sk.price === '42.05' && sk.taxNote, sk.price);
  await evaluate("document.querySelector('[data-sysjump=\"codes\"]').click();");
  await sleep(900);
  const codePos = await evaluate("var s=document.getElementById('sys-sec-codes'), v=document.getElementById('view'), ix=document.querySelector('.we-sysindex'); var sr=s.getBoundingClientRect(), vr=v.getBoundingClientRect(), ir=ix.getBoundingClientRect(); ({off: sr.top-vr.top, clear: sr.top-ir.bottom});");
  check('walk: index jump to codes, title clears sticky bar', codePos.off > -40 && codePos.clear >= -2, JSON.stringify(codePos));
  await evaluate("var b=[...document.querySelectorAll('[data-copycode]')].find(function(x){return x.dataset.copycode==='*707*29#';}); b.click();");
  await sleep(600);
  const toastTxt = await evaluate("(document.querySelector('.toast')||{}).textContent||''");
  check('walk: code copy works (toast)', toastTxt.includes('اتنسخ الكود'), toastTxt);
  /* expandable details */
  await evaluate("document.querySelector('[data-sysjump=\"packages\"]').click();");
  await sleep(700);
  const detOpen = await evaluate("var d=document.querySelector('[data-pkgcard=\"superkix-69\"] .we-pkg-more'); d.querySelector('summary').click(); d.open && d.textContent.includes('كوبون شراء');");
  check('walk: card details expand with full v8 content', detOpen === true);
  /* in-page search filter */
  await evaluate("var i=document.getElementById('sysQ'); i.focus(); i.value='Booster'; i.dispatchEvent(new Event('input',{bubbles:true}));");
  await sleep(900);
  const filt = await evaluate("({n: document.querySelectorAll('[data-pkgcard]').length, has29: !!document.querySelector('[data-pkgcard=\"superkix-29\"]'), has150: !!document.querySelector('[data-pkgcard=\"superkix-150\"]')});");
  /* Booster exists only on tiers 29-69 in the data (4 packages) */
  check('walk: in-page search filters to Booster tiers', filt.n === 4 && filt.has29 && !filt.has150, JSON.stringify(filt));
  await evaluate("document.getElementById('sysQClear').click();");
  await sleep(700);
  check('walk: clear restores all 7', await evaluate("document.querySelectorAll('[data-pkgcard]').length") === 7);
  /* package detail -> back */
  await evaluate("document.querySelector('[data-detail=\"superkix-69\"]').click();");
  await sleep(700);
  const modal = await evaluate("({open: !!document.querySelector('.modal'), price: (document.querySelector('.modal')||{textContent:''}).textContent.includes('99.20'), hash: location.hash});");
  check('walk: package detail opens (99.20)', modal.open && modal.price && modal.hash === '#pkg/superkix-69', JSON.stringify(modal));
  await evaluate("history.back();");
  await sleep(800);
  const back = await evaluate("({hash: location.hash, modal: !!document.querySelector('.modal'), sys: !!document.querySelector('.we-keystrip')});");
  check('walk: back returns to system page', back.hash === '#sys/super-kix' && !back.modal && back.sys, JSON.stringify(back));
  /* Gold */
  await evaluate("location.hash='#sys/we-gold';");
  await sleep(800);
  const gold = await evaluate(`(() => {
    var c=document.querySelector('[data-pkgcard="gold-home-600"]');
    var t=c?c.textContent:'';
    return {prices: !!document.getElementById('sys-sec-prices'), before: t.includes('السعر قبل الخصم'), staff: t.includes('بعد خصم الموظفين 50%') && t.includes('452.41'), matrix: document.getElementById('view').textContent.includes('أسعار WE Gold Home قبل الخصم حسب سعة Super')};
  })()`);
  check('walk: Gold prices section + both-prices + matrix', gold.prices && gold.before && gold.staff && gold.matrix, JSON.stringify(gold));
  /* grandfather */
  await evaluate("location.hash='#sys/old-kix';");
  await sleep(800);
  const gf = await evaluate("({stopped: document.getElementById('view').textContent.includes('نظام Grandfather قديم'), succ: !!document.querySelector('[data-sys=\"super-kix\"]')});");
  check('walk: grandfather موقوفة + successor', gf.stopped && gf.succ, JSON.stringify(gf));
  await evaluate("document.querySelector('#sys-sec-related [data-sys=\"super-kix\"]').click();");
  await sleep(700);
  check('walk: successor opens Super Kix', await evaluate("location.hash") === '#sys/super-kix');
  /* Space annual equiv once */
  await evaluate("location.hash='#sys/we-space';");
  await sleep(800);
  const sp = await evaluate("var c=document.querySelector('[data-pkgcard=\"space-a-super-3000\"]'); var t=c?c.textContent:''; ({n:(t.match(/ج\\/شهر/g)||[]).length, dup:t.includes('المكافئ الشهري')});");
  check('walk: Space annual equiv once (F11)', sp.n <= 2 && !sp.dup, JSON.stringify(sp));

  /* ---- Knowledge Hub ---- */
  await evaluate("location.hash='#knowledge';");
  await sleep(900);
  const exp = await evaluate(`(() => {
    var K=WEStore.state.K, S=WEStore;
    var sysCodes=S.getSystems(false).reduce(function(a,s){return a+(s.codes||[]).length;},0);
    var sysProcs=S.getSystems(false).reduce(function(a,s){return a+(s.procedures||[]).length;},0);
    var sysFees=S.getSystems(false).reduce(function(a,s){return a+(s.fees||[]).length;},0);
    var mobCodes=S.getSystems(false).filter(function(s){return s.division==='Mobile';}).reduce(function(a,s){return a+(s.codes||[]).length;},0);
    return {codes:(K.general.codes||[]).length+sysCodes, procs:(K.general.procedures||[]).length+sysProcs, fees:(K.general.fees||[]).length+sysFees, forms:(K.general.forms||[]).length, systems:S.getSystems(false).length, conflicts:(K.conflicts||[]).length, mobCodes:mobCodes};
  })()`);
  const hub0 = await evaluate("({count: document.getElementById('khCount').textContent, items: document.querySelectorAll('.kh-item').length});");
  check('hub: initial count = all content', hub0.count.startsWith(String(exp.codes + exp.procs + exp.fees + exp.forms + exp.systems + exp.conflicts)), hub0.count + ' exp=' + JSON.stringify(exp));
  await evaluate("document.querySelector('[data-khtype=\"code\"]').click();");
  await sleep(600);
  const hubCode = await evaluate("document.getElementById('khCount').textContent");
  check('hub: type filter codes subset', hubCode.startsWith(String(exp.codes)), hubCode);
  await evaluate("document.querySelector('[data-khdiv=\"Mobile\"]').click();");
  await sleep(600);
  const hubMob = await evaluate("document.getElementById('khCount').textContent");
  check('hub: service filter Mobile codes subset', hubMob.startsWith(String(exp.mobCodes)), hubMob + ' exp=' + exp.mobCodes);
  await evaluate("document.querySelector('[data-khdiv=\"all\"]').click();");
  await sleep(500);
  await evaluate("var i=document.getElementById('khSearch'); i.focus(); i.value='تحويل رصيد'; i.dispatchEvent(new Event('input',{bubbles:true}));");
  await sleep(800);
  const hubSearch = await evaluate("({count: document.getElementById('khCount').textContent, first: (document.querySelector('.kh-item')||{textContent:''}).textContent.slice(0,80), code: document.getElementById('view').textContent.includes('551')});");
  check('hub: in-hub search finds balance-transfer code', hubSearch.code && hubSearch.first.includes('تحويل رصيد'), JSON.stringify(hubSearch));
  await evaluate("document.getElementById('khSearchClear').click();");
  await sleep(500);
  await evaluate("document.querySelector('[data-khtype=\"proc\"]').click();");
  await sleep(600);
  const hubProc = await evaluate("({count: document.getElementById('khCount').textContent, steps: document.querySelectorAll('.kh-steps li').length});");
  check('hub: procedures subset + step-by-step reading', hubProc.count.startsWith(String(exp.procs)) && hubProc.steps > 0, JSON.stringify(hubProc));
  await evaluate("document.querySelector('[data-khtype=\"conflict\"]').click();");
  await sleep(600);
  const hubConf = await evaluate("({count: document.getElementById('khCount').textContent, status: document.querySelectorAll('.kh-status').length, pages: /صفحة \\d/.test(document.getElementById('view').textContent)});");
  check('hub: conflicts subset + status, no PDF pages', hubConf.count.startsWith(String(exp.conflicts)) && hubConf.status > 0 && !hubConf.pages, JSON.stringify(hubConf));
  /* hub favorite -> dashboard */
  await evaluate("document.querySelector('[data-khtype=\"system\"]').click();");
  await sleep(600);
  await evaluate("document.querySelector('[data-khfav=\"sys:super-kix\"]').click();");
  await sleep(500);
  await evaluate("location.hash='#dashboard';");
  await sleep(800);
  const dashFav = await evaluate("!!document.querySelector('[data-khopen=\"sys:super-kix\"]')");
  check('hub: favorite from hub appears on dashboard', dashFav === true);
  await shot('hub-fav-dashboard-390');

  /* ---- compare preserved ---- */
  await evaluate("location.hash='#sys/we-space';");
  await sleep(800);
  await evaluate("document.querySelector('[data-compare=\"space-super-100\"]').click(); document.querySelector('[data-compare=\"space-super-250\"]').click();");
  await sleep(400);
  await evaluate("location.hash='#compare';");
  await sleep(800);
  const cmp2 = await evaluate("var w=document.querySelector('.tblwrap'); ({n: document.querySelectorAll('.we-compare th').length, fits: w ? w.scrollWidth <= w.clientWidth + 1 : false, src: document.getElementById('view').textContent.includes('المصدر')});");
  check('compare: n2 fits 390 + source row full text', cmp2.fits && cmp2.src, JSON.stringify(cmp2));
  await evaluate("location.hash='#sys/we-space';");
  await sleep(800);
  await evaluate("document.querySelector('[data-compare=\"space-super-300\"]').click();");
  await sleep(400);
  await evaluate("location.hash='#compare';");
  await sleep(800);
  const cmp3 = await evaluate("var w=document.querySelector('.tblwrap'); var th=document.querySelector('.we-compare th'); ({scrolls: w ? w.scrollWidth > w.clientWidth : false, sticky: th ? getComputedStyle(th).position : '', best: !!document.querySelector('.we-best-wrap')});");
  check('compare: n3 scrolls with sticky labels + best mark inline', cmp3.scrolls && cmp3.sticky === 'sticky' && cmp3.best, JSON.stringify(cmp3));
  await shot('compare-n3-390');

  console.log(failures.length ? ('PROBE FAIL: ' + failures.join(' | ')) : 'PROBE PASS');
  try { ws.close(); } catch (e) {}
  chrome.kill(); server.close();
  process.exit(failures.length ? 1 : 0);
}
main().catch(e => { console.error('PROBE ERROR', e.message); process.exit(2); });
