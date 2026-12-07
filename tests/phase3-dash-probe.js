/* Redesign Phase 3 dashboard probe — real headless Chrome via CDP.
   Serves vercel-site locally, signs in as viewer (session injection), measures:
   welcome/search/actions/categories/target/updates/favorites + overflow, contrast,
   touch, font floor, FAB intersection, suggestions from first char, hamza-less
   search answer card, quick-action navigation, favorite + recently-viewed flow.
   Screenshots to redesign-phase3-shots/. Run: node tests/phase3-dash-probe.js */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'vercel-site');
const SHOTS = path.join(ROOT, 'redesign-phase3-shots');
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
  const chrome = spawn(process.env.CHROME_BIN || '/tmp/pptr/chrome-headless-shell/linux-158.0.8127.107/chrome-headless-shell-linux64/chrome-headless-shell', ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--remote-debugging-port=9334', '--user-data-dir=/tmp/p3chrome-' + Date.now(), '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 50 && !wsUrl; i++) {
    try { const j = await (await fetch('http://127.0.0.1:9334/json/version')).json(); wsUrl = j.webSocketDebuggerUrl; }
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
    function R(el){var r=el.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};}
    function lum(c){var m=/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/.exec(c||'');if(!m)return null;var f=function(x){x=+x/255;return x<=0.03928?x/12.92:Math.pow((x+0.055)/1.055,2.4)};return 0.2126*f(m[1])+0.7152*f(m[2])+0.0722*f(m[3]);}
    function alpha(c){var m=/rgba\\(\\d+,\\s*\\d+,\\s*\\d+,\\s*([\\d.]+)\\)/.exec(c||'');return m?parseFloat(m[1]):1;}
    function effBg(el){var n=el;while(n){var bg=getComputedStyle(n).backgroundColor;if(bg&&alpha(bg)>0)return bg;n=n.parentElement;}var hb=getComputedStyle(document.documentElement).backgroundColor;if(hb&&alpha(hb)>0)return hb;return document.documentElement.dataset.theme==='dark'?'rgb(18,16,26)':'rgb(255,255,255)';}
    function ratio(fg,bg){var l1=lum(fg),l2=lum(bg);if(l1==null||l2==null)return 99;return Math.round(((Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05))*100)/100;}
    var view=document.getElementById('view'), viewR=R(view);
    var out={overflow:document.documentElement.scrollWidth-window.innerWidth};
    var fab=document.getElementById('aiFab'); out.fabMax=0;
    function clipR(r,b){var l=Math.max(r.left,b.left),rt=Math.min(r.right,b.right),t=Math.max(r.top,b.top),bt=Math.min(r.bottom,b.bottom);if(rt<=l||bt<=t)return null;return{left:l,right:rt,top:t,bottom:bt};}
    if(fab&&R(fab).width>0){var fr=R(fab);var zone={left:fr.left,right:fr.right,top:fr.top,bottom:fr.bottom};var ring=fab.querySelector('.fab-ring');if(ring){var cx=(fr.left+fr.right)/2,cy=(fr.top+fr.bottom)/2;var hw=(fr.width/2+5)*1.18,hh=(fr.height/2+5)*1.18;zone={left:Math.min(zone.left,cx-hw),right:Math.max(zone.right,cx+hw),top:Math.min(zone.top,cy-hh),bottom:Math.max(zone.bottom,cy+hh)};}
    view.querySelectorAll('*').forEach(function(el){var r=el.getBoundingClientRect();if(r.width===0||r.height===0)return;var c=clipR({left:r.left,right:r.right,top:r.top,bottom:r.bottom},viewR);if(!c)return;var w=Math.min(zone.right,c.right)-Math.max(zone.left,c.left);var h=Math.min(zone.bottom,c.bottom)-Math.max(zone.top,c.top);if(w>0&&h>0)out.fabMax=Math.max(out.fabMax,Math.round(w*h));});}
    var minRatio=99,worstC='',minTouch=999,minFont=99;
    view.querySelectorAll('.dash-title,.dash-sub,.dash-act b,.dash-tcat-head b,.dash-tcat-num,.we-div-tile b,.we-div-counts,.we-div-desc,.upd-item b,.upd-item p,.sec-title,.dash-role').forEach(function(el){
      var r=R(el); if(r.width===0)return; var cs=getComputedStyle(el);
      var fs=parseFloat(cs.fontSize); if(fs<minFont)minFont=fs;
      var txt=(el.textContent||'').trim();
      if(txt){var rt=ratio(cs.color,effBg(el));if(rt<minRatio){minRatio=rt;worstC=txt.slice(0,30);}}
    });
    view.querySelectorAll('button,input').forEach(function(el){var r=R(el);if(r.width===0||r.height===0)return;var m=Math.min(r.width,r.height);if(m<minTouch)minTouch=Math.round(m*10)/10;});
    out.minContrast=minRatio; out.worstContrast=worstC; out.minTouch=minTouch; out.minFont=minFont;
    out.title=(document.querySelector('.dash-title')||{}).textContent||'';
    out.placeholder=(document.querySelector('#dashSearch')||{}).placeholder||'';
    out.actions=[...document.querySelectorAll('.dash-act')].map(function(b){return b.dataset.act;});
    out.tcats=document.querySelectorAll('.dash-tcat').length;
    out.updItems=document.querySelectorAll('.upd-item').length;
    out.updDates=[...document.querySelectorAll('.upd-date')].map(function(e){return e.textContent.trim();});
    out.catTiles=[...document.querySelectorAll('.we-div-tile')].length;
    out.goldTile=!!document.querySelector('[data-sys="we-gold"]');
    out.payTile=!!document.querySelector('[data-sys="we-pay"]');
    out.coachTip=document.body.textContent.includes('نصيحة اليوم');
    return out;
  })()`;

  await S('Page.navigate', { url: BASE });
  await sleep(600);
  /* viewer session injection (same as phase2 probe) */
  await evaluate("sessionStorage.setItem('wesmart.session', JSON.stringify({role:'viewer',user:'WE',ts:Date.now()})); localStorage.setItem('wesmart.theme', JSON.stringify('light')); location.reload();");
  await sleep(800);
  check('ready', await waitReady());
  await evaluate("location.hash='#dashboard';");
  await sleep(600);

  const WIDTHS = [360, 375, 390, 414, 430, 768, 1024, 1366, 1440];
  for (const theme of ['light', 'dark']) {
    await evaluate("document.documentElement.dataset.theme='" + theme + "';");
    for (const w of WIDTHS) {
      await setViewport(w);
      await evaluate("location.hash='#dashboard';");
      await sleep(350);
      const m = await evaluate(MEASURE);
      check(theme + ' ' + w + ': overflow 0', m.overflow === 0, 'overflow=' + m.overflow);
      /* FAB at scroll stops: top, middle, bottom */
      let fabWorst = m.fabMax;
      for (const frac of [0.5, 1]) {
        await evaluate("var v=document.getElementById('view'); v.scrollTop = (v.scrollHeight - v.clientHeight) * " + frac + ";");
        await sleep(250);
        const mm = await evaluate(MEASURE);
        fabWorst = Math.max(fabWorst, mm.fabMax);
      }
      await evaluate("document.getElementById('view').scrollTop = 0;");
      check(theme + ' ' + w + ': FAB 0', fabWorst === 0, 'fab=' + fabWorst);
      check(theme + ' ' + w + ': contrast>=4.5', m.minContrast >= 4.5, m.minContrast + ' ' + m.worstContrast);
      check(theme + ' ' + w + ': touch>=44', m.minTouch >= 44, 'min=' + m.minTouch);
      check(theme + ' ' + w + ': font>=11', m.minFont >= 11, 'min=' + m.minFont);
      if (w === 390) await shot('dash-390-' + theme);
      if (w === 1440) await shot('dash-1440-' + theme);
    }
  }
  await evaluate("document.documentElement.dataset.theme='light';");
  await setViewport(390);
  await evaluate("location.hash='#dashboard';");
  await sleep(500);
  const m0 = await evaluate(MEASURE);
  check('welcome title', m0.title.includes('أهلاً بك في WE Smart System'), m0.title);
  check('placeholder per brief', m0.placeholder === 'ابحث عن نظام، باقة، سعر، عرض، إجراء أو مستند...', m0.placeholder);
  check('quick actions six', JSON.stringify(m0.actions) === JSON.stringify(['advisor', 'systems', 'compare', 'forms', 'offers', 'calculators']), m0.actions.join(','));
  check('target cats 5', m0.tcats === 5);
  check('updates real+dated', m0.updItems >= 2 && m0.updDates.length >= 1, JSON.stringify(m0.updDates));
  check('category tiles >=6 (4 div + gold + pay)', m0.catTiles >= 6 && m0.goldTile && m0.payTile, 'tiles=' + m0.catTiles);
  check('coach tip kept', m0.coachTip === true);

  /* counts match data */
  const counts = await evaluate(`(() => {
    var txt = document.getElementById('view').textContent;
    var sys = WEStore.state.K.systems.length;
    var pkgs = WEStore.state.K.systems.reduce(function(a,s){return a+(s.packages||[]).length;},0);
    return { sys: sys, pkgs: pkgs, has63: txt.includes('نظام') };
  })()`);
  check('data counts 63 systems', counts.sys === 63, 'sys=' + counts.sys);

  /* suggestions from first character */
  await evaluate("var i=document.getElementById('dashSearch'); i.focus(); i.value='ن'; i.dispatchEvent(new Event('input',{bubbles:true}));");
  await sleep(700);
  const sug = await evaluate("var b=document.getElementById('dashSuggest'); b && b.style.display!=='none' ? b.textContent.trim().slice(0,60) : ''");
  check('suggestions from first char', sug.length > 0, sug);

  /* hamza-less search → answer card */
  await evaluate("var i=document.getElementById('dashSearch'); i.value='ارخص نت للبيت'; document.getElementById('dashSearchBtn').click();");
  await sleep(1400);
  const sr = await evaluate("({answer: !!document.querySelector('.we-answer, .card.direct'), results: document.querySelectorAll('.we-pkg,.we-sys-row,.we-sys-card').length, hash: location.hash})");
  check('hamza-less answer card', sr.answer === true, JSON.stringify(sr));
  check('hamza-less results', sr.results > 0);

  /* quick action: offers */
  await evaluate("location.hash='#dashboard';");
  await sleep(600);
  await evaluate("document.querySelector('.dash-act[data-act=\"offers\"]').click();");
  await sleep(700);
  check('offers nav', await evaluate("location.hash") === '#offers');

  /* favorite flow */
  const starred = await evaluate("var s=document.querySelector('[data-fav]'); if(s){s.click(); true;} else false;");
  await sleep(400);
  await evaluate("location.hash='#dashboard';");
  await sleep(700);
  const favN = await evaluate("var secs=[...document.querySelectorAll('.we-sec')]; var f=secs.find(function(s){return s.textContent.includes('المفضلة وآخر ما شفته');}); f ? f.querySelectorAll('.we-pkg').length : -1;");
  check('favorite appears on dashboard', starred && favN > 0, 'fav=' + favN);

  /* recently viewed flow */
  await evaluate("location.hash='#sys/nitro';");
  await sleep(900);
  await evaluate("location.hash='#dashboard';");
  await sleep(700);
  const recN = await evaluate("var secs=[...document.querySelectorAll('.we-sec')]; var f=secs.find(function(s){return s.textContent.includes('المفضلة وآخر ما شفته');}); f ? f.querySelectorAll('.we-sys-card').length : -1;");
  check('recently viewed appears', recN > 0, 'rec=' + recN);
  await shot('dash-final-390');

  console.log(failures.length ? ('PROBE FAIL: ' + failures.join(' | ')) : 'PROBE PASS');
  try { ws.close(); } catch (e) {}
  chrome.kill(); server.close();
  process.exit(failures.length ? 1 : 0);
}
main().catch(e => { console.error('PROBE ERROR', e.message); process.exit(2); });
