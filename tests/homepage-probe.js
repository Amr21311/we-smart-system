/* Homepage redesign probe (2026-12-10, Amr master brief) — real headless Chrome via CDP.
   Serves vercel-site locally, viewer session injection, measures at
   360/375/390/412/430/768/1440 light+dark: overflow, FAB intersection,
   contrast (gradient stops checked worst-case), touch, font floor,
   ring progressbars, real category counts/prices, last-section
   reachability above bottom nav, search suggestions + navigation.
   Screenshots to homepage-shots/. Run: node tests/homepage-probe.js */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'vercel-site');
const SHOTS = path.join(ROOT, 'homepage-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/') url = '/index.html';
  if (url.startsWith('/api/data')) {
    /* part=all harness path: full KB text is accepted directly by store.js */
    const env = JSON.parse(fs.readFileSync(path.join(SITE, 'api/_client-kb.json'), 'utf8'));
    env.ok = true; /* the real /api/data adds ok:true to the stored envelope */
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(env)); return;
  }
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
const results = {};
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures.push(name + (extra ? ' (' + extra + ')' : ''));
}

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const BASE = 'http://127.0.0.1:' + port + '/';
  const chromeBin = [process.env.CHROME_BIN, path.join(ROOT, '..', 'tools', 'pptr', 'chrome-headless-shell', 'linux-158.0.8127.107', 'chrome-headless-shell-linux64', 'chrome-headless-shell'), path.join(process.env.HOME || '', '.cache', 'puppeteer', 'chrome-headless-shell', 'linux-158.0.8127.91', 'chrome-headless-shell-linux64', 'chrome-headless-shell'), '/opt/meta-chromium/chrome'].find(c => c && fs.existsSync(c));
  if (!chromeBin) throw new Error('headless Chrome not found (set CHROME_BIN)');
  const chrome = spawn(chromeBin, ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--remote-debugging-port=9341', '--user-data-dir=/tmp/hpchrome-' + Date.now(), '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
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
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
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
    function effBg(el){var n=el;while(n){var bg=getComputedStyle(n).backgroundColor;if(bg&&alpha(bg)>0)return bg;n=n.parentElement;}return document.documentElement.dataset.theme==='dark'?'rgb(18,16,26)':'rgb(255,255,255)';}
    function ratio(fg,bg){var l1=lum(fg),l2=lum(bg);if(l1==null||l2==null)return 99;return Math.round(((Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05))*100)/100;}
    var view=document.getElementById('view'), viewR=R(view);
    var out={overflow:document.documentElement.scrollWidth-window.innerWidth};
    var fab=document.getElementById('aiFab'); out.fabMax=0;
    function clipR(r,b){var l=Math.max(r.left,b.left),rt=Math.min(r.right,b.right),t=Math.max(r.top,b.top),bt=Math.min(r.bottom,b.bottom);if(rt<=l||bt<=t)return null;return{left:l,right:rt,top:t,bottom:bt};}
    if(fab&&R(fab).width>0){var fr=R(fab);var zone={left:fr.left,right:fr.right,top:fr.top,bottom:fr.bottom};
    view.querySelectorAll('button,a,input,.hp-cat,.hp-promo').forEach(function(el){var r=el.getBoundingClientRect();if(r.width===0||r.height===0)return;var c=clipR({left:r.left,right:r.right,top:r.top,bottom:r.bottom},viewR);if(!c)return;var w=Math.min(zone.right,c.right)-Math.max(zone.left,c.left);var h=Math.min(zone.bottom,c.bottom)-Math.max(zone.top,c.top);if(w>0&&h>0)out.fabMax=Math.max(out.fabMax,Math.round(w*h));});}
    var minRatio=99,worstC='',minTouch=999,minFont=99;
    view.querySelectorAll('.dash-title,.dash-sub,.dash-role,.hp-ring-lbl,.hp-ring-sub,.hp-ring-state,.hp-ring-pct,.hp-cat-txt b,.hp-cat-desc,.hp-cat-price,.hp-promo-txt b,.hp-promo-txt span,.sec-title,.dash-act b').forEach(function(el){
      var r=R(el); if(r.width===0)return; var cs=getComputedStyle(el);
      var fs=parseFloat(cs.fontSize); if(fs<minFont)minFont=fs;
      var txt=(el.textContent||'').trim();
      if(txt){
        /* gradient panels: worst-case stop is the lightest brand stop #7029C7 */
        var inGrad = el.closest('.hp-hero,.hp-target,.hp-promo,.hp-act-hot');
        var rt;
        if (inGrad) {
          var stops = (getComputedStyle(inGrad).backgroundImage.match(/rgba?\([^)]+\)/g) || []);
          rt = stops.length ? Math.min.apply(null, stops.map(function(s){return ratio(cs.color, s);})) : ratio(cs.color, effBg(el));
        } else rt = ratio(cs.color, effBg(el));
        if(el.closest('.hp-cat-gold')) rt = ratio(cs.color,'rgb(245,197,66)');
        if(rt<minRatio){minRatio=rt;worstC=txt.slice(0,30);}
      }
    });
    view.querySelectorAll('.hp-hero button,.hp-hero input,.hp-target button,.hp-quick button,.hp-cat,.hp-promo,.we-gf-entry').forEach(function(el){var r=R(el);if(r.width===0||r.height===0)return;var m=Math.min(r.width,r.height);if(m<minTouch)minTouch=Math.round(m*10)/10;});
    out.minContrast=minRatio; out.worstContrast=worstC; out.minTouch=minTouch; out.minFont=minFont;
    out.title=(document.querySelector('.dash-title')||{}).textContent||'';
    out.placeholder=(document.querySelector('#dashSearch')||{}).placeholder||'';
    out.actions=[...document.querySelectorAll('.dash-act')].map(function(b){return b.dataset.act;});
    out.rings=[...document.querySelectorAll('.hp-ring')].map(function(r){return {now:r.getAttribute('aria-valuenow'), txt:(r.querySelector('.hp-ring-pct')||{}).textContent||''};});
    out.cats=[...document.querySelectorAll('.hp-cat')].map(function(c){return (c.dataset.div||c.dataset.sys||'') + ':' + ((c.querySelector('.we-div-counts')||{}).textContent||'');});
    out.prices=[...document.querySelectorAll('.hp-cat-price')].map(function(e){return e.textContent.trim();});
    out.promo=!!document.querySelector('.hp-promo');
    out.filterBtn=!!document.getElementById('dashFilterBtn');
    out.navActive=(document.querySelector('#bottomnav button.active')||{}).dataset ? document.querySelector('#bottomnav button.active').dataset.nav : '';
    /* last section reachable above bottom nav */
    var nav=document.getElementById('bottomnav'); var navTop = (nav && R(nav).height>0) ? R(nav).top : window.innerHeight;
    view.scrollTop = view.scrollHeight;
    var last = view.querySelector('.we-sec:last-of-type') || view.lastElementChild;
    out.lastReachable = last ? (R(last).bottom <= navTop + 2) : false;
    out.lastBottom = last ? Math.round(R(last).bottom) : -1; out.navTop = Math.round(navTop);
    view.scrollTop = 0;
    return out;
  })()`;

  await S('Page.navigate', { url: BASE });
  await sleep(600);
  const b64u = s => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const tok = b64u(JSON.stringify({ v: 2, role: 'viewer', exp: Math.floor(Date.now() / 1000) + 3600, jti: 'hp-probe' })) + '.fakesig';
  await evaluate("sessionStorage.setItem('wesmart.token', " + JSON.stringify(tok) + "); localStorage.setItem('wesmart.theme', JSON.stringify('light')); localStorage.setItem('wesmart.rememberUser', 'WE'); location.reload();");
  await sleep(800);
  const readyOk = await waitReady();
  if (!readyOk) {
    const dbg = await evaluate("fetch('api/data?part=all').then(r=>r.text().then(t=>'status='+r.status+' len='+t.length+' head='+t.slice(0,80))).catch(e=>'ERR '+e.message)");
    console.log('DEBUG data fetch:', dbg);
    const dbg2 = await evaluate("JSON.stringify({K:!!(window.WEStore&&WEStore.state.K), sess:!!sessionStorage.getItem('wesmart.token'), view:(document.getElementById('view')||{}).textContent.slice(0,120)})");
    console.log('DEBUG state:', dbg2);
  }
  check('ready', readyOk);
  await evaluate("location.hash='#dashboard';");
  await sleep(600);

  const WIDTHS = [360, 375, 390, 412, 430, 768, 1440];
  for (const theme of ['light', 'dark']) {
    await evaluate("document.documentElement.dataset.theme='" + theme + "';");
    for (const w of WIDTHS) {
      await setViewport(w);
      await evaluate("location.hash='#dashboard';");
      await sleep(350);
      const m = await evaluate(MEASURE);
      results[theme + '-' + w] = m;
      check(theme + ' ' + w + ': overflow 0', m.overflow === 0, 'overflow=' + m.overflow);
      let fabWorst = m.fabMax;
      for (const frac of [0.5, 1]) {
        await evaluate("var v=document.getElementById('view'); v.scrollTop = (v.scrollHeight - v.clientHeight) * " + frac + ";");
        await sleep(650);
        const mm = await evaluate(MEASURE);
        fabWorst = Math.max(fabWorst, mm.fabMax);
      }
      await evaluate("document.getElementById('view').scrollTop = 0;");
      check(theme + ' ' + w + ': FAB intersection 0', fabWorst === 0, 'fab=' + fabWorst);
      check(theme + ' ' + w + ': contrast>=4.5', m.minContrast >= 4.5, m.minContrast + ' ' + m.worstContrast);
      check(theme + ' ' + w + ': touch>=44', m.minTouch >= 44, 'min=' + m.minTouch);
      check(theme + ' ' + w + ': font>=11', m.minFont >= 11, 'min=' + m.minFont);
      check(theme + ' ' + w + ': last section reachable', m.lastReachable, 'lastBottom=' + m.lastBottom + ' navTop=' + m.navTop);
      if (w === 390) await shot('home-390-' + theme);
      if (w === 1440) await shot('home-1440-' + theme);
    }
  }
  await evaluate("document.documentElement.dataset.theme='light';");
  await setViewport(390);
  await evaluate("location.hash='#dashboard';");
  await sleep(500);
  const dbgGold = await evaluate("(()=>{var b=document.querySelector('.hp-cat-gold .hp-cat-txt b');var c=document.querySelector('.hp-cat-gold');return b?JSON.stringify({color:getComputedStyle(b).color,btnColor:getComputedStyle(c).color,bg:getComputedStyle(c).backgroundColor,theme:document.documentElement.dataset.theme}):'none';})()");
  console.log('DEBUG gold:', dbgGold); console.log('DEBUG var:', await evaluate("(()=>{var cs=getComputedStyle(document.documentElement);var rules=[...document.styleSheets[1].cssRules];var hp=rules.filter(r=>r.selectorText&&r.selectorText.includes('hp-hero'));var root=rules.filter(r=>r.selectorText===':root');return JSON.stringify({primary:cs.getPropertyValue('--primary'),gd:cs.getPropertyValue('--gd-grad').slice(0,20),brand:cs.getPropertyValue('--brand-grad'),rootRules:root.length,lastRoot:root.length?root[root.length-1].cssText.slice(0,120):'',hpRules:hp.length,total:rules.length});})()"));
  const m0 = await evaluate(MEASURE);
  check('welcome personalized shell', m0.title.includes('أهلاً بك'), m0.title);
  check('placeholder per brief', m0.placeholder === 'ابحث عن نظام، باقة، سعر أو عرض...', m0.placeholder);
  check('filter button present', m0.filterBtn === true);
  check('quick access brief six', JSON.stringify(m0.actions) === JSON.stringify(['advisor', 'calculators', 'offers', 'systems', 'forms', 'coach']), m0.actions.join(','));
  check('rings >=5 progressbars', m0.rings.length >= 5, JSON.stringify(m0.rings));
  check('rings honest (pct only with target)', m0.rings.every(r => r.txt === '—' || /^\d+%$/.test(r.txt)), JSON.stringify(m0.rings));
  check('categories FBB/FV/Mobile/GEN/Gold/Pay', ['FBB', 'FV', 'Mobile', 'GEN', 'we-gold', 'we-pay'].every(id => m0.cats.some(c => c.startsWith(id + ':'))), m0.cats.join(' | '));
  check('real starting prices shown', m0.prices.length >= 3 && m0.prices.every(p => /^من [\d.,]+ ج/.test(p)), m0.prices.join(' | '));
  check('promo banner present', m0.promo === true);
  /* gradient paint + token generation check (Amr phone evidence 05:30) */
  const grad = await evaluate("(()=>{var h=document.querySelector('.hp-hero');var t=document.querySelector('.hp-target');var cs=getComputedStyle(document.documentElement);return {heroBg:h?getComputedStyle(h).backgroundImage.slice(0,40):'',targetBg:t?getComputedStyle(t).backgroundImage.slice(0,40):'',brandVar:cs.getPropertyValue('--brand-grad').trim().slice(0,20),gdVar:cs.getPropertyValue('--gd-grad').trim().slice(0,20)};})()");
  check('hero gradient paints (same CSS generation)', grad.heroBg.includes('gradient') && grad.targetBg.includes('gradient'), JSON.stringify(grad));
  check('brand tokens resolve', grad.brandVar.length > 0 && grad.gdVar.length > 0, JSON.stringify(grad));
  /* theme toggle visible + functional + persistent (Amr 05:32) */
  const tb0 = await evaluate("(()=>{var b=document.getElementById('themeBtn');if(!b)return null;var r=b.getBoundingClientRect();var cs=getComputedStyle(b);return {w:Math.round(r.width),h:Math.round(r.height),disp:cs.display,theme:document.documentElement.dataset.theme};})()");
  check('theme toggle visible >=44px at 390', tb0 && tb0.disp !== 'none' && tb0.w >= 44 && tb0.h >= 44, JSON.stringify(tb0));
  await evaluate("document.getElementById('themeBtn').click();");
  await sleep(300);
  const tb1 = await evaluate("JSON.stringify({theme:document.documentElement.dataset.theme,stored:localStorage.getItem('wesmart.theme'),label:document.getElementById('themeBtn').getAttribute('aria-label')})");
  check('theme toggle switches + persists', JSON.parse(tb1).theme === 'dark' && (JSON.parse(tb1).stored || '').includes('dark'), tb1);
  await evaluate("document.getElementById('themeBtn').click();");
  await sleep(300);
  const tb2 = await evaluate("document.documentElement.dataset.theme");
  check('theme toggle switches back to light', tb2 === 'light', tb2);
  check('bottom nav active=dashboard', m0.navActive === 'dashboard', m0.navActive);

  /* search suggestions from first char + navigation */
  await evaluate("var i=document.getElementById('dashSearch'); i.focus(); i.value='ن'; i.dispatchEvent(new Event('input',{bubbles:true}));");
  await sleep(500);
  const sug = await evaluate("var s=document.getElementById('dashSuggest'); s ? (s.style.display!=='none' && s.children.length>0) : false");
  check('suggestions from first char', sug === true);
  await evaluate("var i=document.getElementById('dashSearch'); i.value='سعر WE Gold 600'; document.getElementById('dashSearchBtn').click();");
  await sleep(700);
  const searched = await evaluate("document.getElementById('view').textContent.includes('452.41') || document.getElementById('view').textContent.includes('WE Gold')");
  check('search navigates to results', searched === true);
  await evaluate("location.hash='#dashboard';");
  await sleep(400);
  await evaluate("document.querySelector('[data-act=\"target\"]').click();");
  await sleep(500);
  const onTarget = await evaluate("location.hash.includes('target') || document.getElementById('view').textContent.includes('مركز التارجت') || document.getElementById('view').textContent.includes('حالة التارجت')");
  check('عرض التفاصيل opens targets', onTarget === true);

  fs.writeFileSync(path.join(SHOTS, 'probe-results.json'), JSON.stringify(results, null, 1));
  console.log(failures.length ? ('HOMEPAGE PROBE: ' + failures.length + ' FAILURES\n' + failures.join('\n')) : 'HOMEPAGE PROBE: ALL PASS');
  chrome.kill();
  server.close();
  process.exit(failures.length ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(2); });
