/* Phase 2 shell probe — real headless Chrome via CDP.
   Serves vercel-site locally, signs in as viewer (session injection; the viewer
   password exists only as a salted hash in auth.js), measures the acceptance
   matrix: 9 widths x light/dark overflow, FAB 0px² intersection at scroll
   stops, shell contrast (computed), touch targets, font floor, bottom-nav
   clearance, sidebar collapse/persist, drawer, IA walk, deep links, back
   button, login form render + error path, LTR spot-check. Screenshots to
   redesign-phase2-shots/. Run: node tests/phase2-shell-probe.js */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'vercel-site');
const SHOTS = path.join(ROOT, 'redesign-phase2-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.pdf': 'application/pdf' };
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
  const chrome = spawn(process.env.CHROME_BIN || '/tmp/pptr/chrome-headless-shell/linux-158.0.8127.107/chrome-headless-shell-linux64/chrome-headless-shell', ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--remote-debugging-port=9333', '--user-data-dir=/tmp/p2chrome-' + Date.now(), '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 50 && !wsUrl; i++) {
    try {
      const j = await (await fetch('http://127.0.0.1:9333/json/version')).json();
      wsUrl = j.webSocketDebuggerUrl;
    } catch (e) { await sleep(200); }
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
    return new Promise((res, rej) => {
      const id = ++msgId;
      pending.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params: params || {}, ...(sessionId ? { sessionId } : {}) }));
    });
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
  async function navigate(url) {
    await S('Page.navigate', { url });
    await sleep(400);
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
  const MEASURE = `(() => {
    function R(el){var r=el.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};}
    function inter(a,b){var w=Math.min(a.right,b.right)-Math.max(a.left,b.left);var h=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top);return(w>0&&h>0)?Math.round(w*h*100)/100:0;}
    function clip(r,b){var l=Math.max(r.left,b.left),rt=Math.min(r.right,b.right),t=Math.max(r.top,b.top),bt=Math.min(r.bottom,b.bottom);if(rt<=l||bt<=t)return null;return{left:l,right:rt,top:t,bottom:bt};}
    function lum(c){var m=/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/.exec(c||'');if(!m)return null;var f=function(x){x=+x/255;return x<=0.03928?x/12.92:Math.pow((x+0.055)/1.055,2.4)};return 0.2126*f(m[1])+0.7152*f(m[2])+0.0722*f(m[3]);}
    function alpha(c){var m=/rgba\\(\\d+,\\s*\\d+,\\s*\\d+,\\s*([\\d.]+)\\)/.exec(c||'');return m?parseFloat(m[1]):1;}
    function effBg(el){var n=el;while(n){var bg=getComputedStyle(n).backgroundColor;if(bg&&alpha(bg)>0)return bg;n=n.parentElement;}return 'rgb(255,255,255)';}
    function ratio(fg,bg){var l1=lum(fg),l2=lum(bg);if(l1==null||l2==null)return 99;return Math.round(((Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05))*100)/100;}
    var view=document.getElementById('view'), viewR=R(view);
    var out={overflowDoc:document.documentElement.scrollWidth-window.innerWidth, overflowView:view.scrollWidth-view.clientWidth};
    /* FAB zone vs clipped content */
    var fab=document.getElementById('aiFab');
    out.fabVisible=!!(fab&&fab.style.display!=='none'&&R(fab).width>0);
    out.fabMax=0; out.fabWorst='';
    if(out.fabVisible){
      var fr=R(fab); var zone={left:fr.left,right:fr.right,top:fr.top,bottom:fr.bottom};
      var ring=fab.querySelector('.fab-ring');
      if(ring){var cx=(fr.left+fr.right)/2,cy=(fr.top+fr.bottom)/2;var hw=(fr.width/2+5)*1.18,hh=(fr.height/2+5)*1.18;zone={left:Math.min(zone.left,cx-hw),right:Math.max(zone.right,cx+hw),top:Math.min(zone.top,cy-hh),bottom:Math.max(zone.bottom,cy+hh)};}
      out.fabRect={left:Math.round(fr.left),right:Math.round(fr.right),top:Math.round(fr.top),bottom:Math.round(fr.bottom)};
      var els=view.querySelectorAll('*');
      for(var i=0;i<els.length;i++){var el=els[i];var r=el.getBoundingClientRect();if(r.width===0||r.height===0)continue;var c=clip({left:r.left,right:r.right,top:r.top,bottom:r.bottom},viewR);if(!c)continue;var a=inter(zone,c);if(a>out.fabMax){out.fabMax=a;out.fabWorst=(el.className&&el.className.baseVal!==undefined?'svg':String(el.className||el.tagName)).slice(0,60);}}
    }
    /* shell contrast / touch / font / clipping */
    var shellSel='header.topbar, #sidebar, nav.bottomnav';
    var minRatio=99, worstC='', minTouch=999, worstT='', minFont=99, clipped=[];
    document.querySelectorAll(shellSel).forEach(function(root){
      if(!root||R(root).width===0)return;
      root.querySelectorAll('button, .rolebadge, .ia-badge, .bell-badge, .logo-name, .logo-sub2, .hdr-search-txt').forEach(function(el){
        var r=R(el); if(r.width===0||r.height===0)return;
        var cs=getComputedStyle(el);
        if(el.tagName==='BUTTON'){var m=Math.min(r.width,r.height);if(m<minTouch){minTouch=Math.round(m*10)/10;worstT=(el.getAttribute('aria-label')||el.className||'').slice(0,40);}}
        var fs=parseFloat(cs.fontSize); if(fs<minFont)minFont=fs;
        var txt=(el.textContent||'').trim();
        if(txt){var rt=ratio(cs.color,effBg(el));if(rt<minRatio){minRatio=rt;worstC=txt.slice(0,30)+' '+cs.color+' on '+effBg(el);}}
        if(el.scrollWidth>el.clientWidth+1&&cs.overflowX==='hidden'&&cs.textOverflow!=='ellipsis')clipped.push((el.getAttribute('aria-label')||txt).slice(0,30));
      });
    });
    var fl=fab?fab.querySelector('.fab-label'):null;
    if(fl&&R(fl).width>0){var fcs=getComputedStyle(fl);out.fabLabelRatio=ratio(fcs.color,effBg(fl));out.fabLabelColor=fcs.color;}
    out.minContrast=minRatio; out.worstContrast=worstC; out.minTouch=minTouch; out.worstTouch=worstT; out.minFont=minFont; out.clipped=clipped.slice(0,5);
    out.offscreen=[];
    document.querySelectorAll('header.topbar button, #sidebar button, nav.bottomnav button').forEach(function(el){var r=R(el);if(r.width===0)return;if(r.left<-1||r.right>window.innerWidth+1)out.offscreen.push((el.getAttribute('aria-label')||el.id||'').slice(0,30));});
    /* bottom clearance (mobile) */
    var nav=document.getElementById('bottomnav');
    if(nav&&R(nav).width>0&&window.innerWidth<1024){
      out.navTop=Math.round(R(nav).top); out.viewBottom=Math.round(viewR.bottom);
      out.bodyPadBottom=parseFloat(getComputedStyle(document.body).paddingBottom);
      out.navHeight=Math.round(R(nav).height);
      out.fabTop=out.fabVisible?Math.round(R(fab).top):null;
    }
    out.sidebarW=(function(){var sb=document.getElementById('sidebar');return sb?Math.round(R(sb).width):0;})();
    out.sidebarRect=(function(){var sb=document.getElementById('sidebar');if(!sb)return null;var r=R(sb);return{left:Math.round(r.left),right:Math.round(r.right)};})();
    out.hash=location.hash;
    out.viewText=(view.innerText||'').slice(0,80);
    return out;
  })()`;
  async function measure() { return evaluate(MEASURE); }
  async function scrollSweep() {
    let worst = 0, worstInfo = '';
    for (const f of [0, 0.25, 0.5, 0.75, 1]) {
      await evaluate(`(() => { var v=document.getElementById('view'); v.scrollTop = (v.scrollHeight - v.clientHeight) * ${f}; })()`);
      await sleep(120);
      const m = await measure();
      if (m.fabMax > worst) { worst = m.fabMax; worstInfo = m.fabWorst; }
    }
    await evaluate("document.getElementById('view').scrollTop = 0");
    return { worst, worstInfo };
  }
  const results = { widths: [], iaWalk: [], notes: [] };

  /* ---------- login form (no session) ---------- */
  await S('Page.addScriptToEvaluateOnNewDocument', { source: "try{localStorage.setItem('wesmart.theme', JSON.stringify('light'));localStorage.setItem('wesmart.fabGreetSeen','1');}catch(e){}" });
  await setViewport(390);
  await navigate(BASE);
  await sleep(1200);
  let login = await evaluate("({form:!!document.getElementById('liBtn'), logo:!!document.querySelector('.login-logo svg'), user:!!document.getElementById('liUser')})");
  check('login: form + WE circle logo render', login.form && login.logo && login.user, JSON.stringify(login));
  await shot('login-390-light');
  await evaluate("document.getElementById('liUser').value='we';document.getElementById('liPass').value='wrong-pass';document.getElementById('liBtn').click();");
  await sleep(400);
  let errShown = await evaluate("!!document.querySelector('#liErr .alert')");
  check('login: wrong password shows error (form path works)', errShown);
  results.notes.push('viewer form-login success not exercised: viewer password exists only as salted SHA-256 in auth.js; viewer session verified via session injection + wrong-password error path via the real form');

  /* ---------- viewer session ---------- */
  await S('Page.addScriptToEvaluateOnNewDocument', { source: "try{sessionStorage.setItem('wesmart.session', JSON.stringify({role:'viewer'}));localStorage.setItem('wesmart.fabGreetSeen','1');}catch(e){}" });
  await setViewport(1440);
  await navigate(BASE + 'index.html#dashboard');
  check('viewer: app loads to dashboard', await waitReady());
  await shot('desktop-1440-light-expanded');

  /* IA walk (desktop) */
  const IA = [
    ['dashboard', '#dashboard', 'WE Gold'], ['assistant', '#assistant', 'المساعد'], ['knowledge', '#knowledge', 'مركز المعرفة'],
    ['systems', '#systems', 'الأنظمة'], ['sys-mobile', '#div/Mobile', 'الموبايل'], ['sys-fbb', '#div/FBB', 'الإنترنت المنزلي'],
    ['sys-fv', '#div/FV', 'الخط الأرضي'], ['sys-pay', '#sys/we-pay', 'WE Pay'], ['sys-gold', '#sys/we-gold', 'WE Gold'],
    ['sys-other', '#div/GEN', 'خدمات'], ['sys-gf', '#div/GF', 'Grandfather'], ['offers', '#offers', 'العروض والباقات'],
    ['compare', '#compare', 'مقارنة'], ['calculators', '#calculators', 'حاسبات'], ['targets', '#targets', 'التارجت'],
    ['support', '#support', ''], ['forms', '#forms', 'النماذج'], ['academy', '#coach', 'المبيعات'],
    ['updates', '#updates', 'آخر تحديثات البيانات'], ['favorites', '#favorites', 'المفضلة'], ['settings', '#settings', 'الإعدادات']
  ];
  for (const [key, hash, marker] of IA) {
    const clicked = await evaluate(`(() => { var b=document.querySelector('#sidebar [data-ia="${key}"]'); if(!b) return false; b.click(); return true; })()`);
    await sleep(450);
    const st = await evaluate("({hash:location.hash, txt:document.getElementById('view').innerText.slice(0,3000)})");
    const ok = clicked && st.hash === hash && (!marker || st.txt.includes(marker));
    check('ia-walk: ' + key + ' -> ' + hash, ok, 'got ' + st.hash);
    results.iaWalk.push({ key, hash: st.hash, ok });
  }
  /* back button */
  await evaluate("history.back()");
  await sleep(500);
  let backHash = await evaluate("location.hash");
  check('hash: back button returns to previous section', backHash === '#favorites', backHash);
  await evaluate("history.forward()");
  await sleep(500);
  let fwdHash = await evaluate("location.hash");
  check('hash: forward button works', fwdHash === '#settings', fwdHash);

  /* sidebar collapse */
  await evaluate("document.querySelector('[data-ia=\"dashboard\"]').click()");
  await sleep(400);
  await evaluate("document.getElementById('sbToggle').click()");
  await sleep(300);
  let sb = await evaluate("({w:Math.round(document.getElementById('sidebar').getBoundingClientRect().width), ls:localStorage.getItem('wesmart.sidebarCollapsed'), exp:document.getElementById('sbToggle').getAttribute('aria-expanded')})");
  check('sidebar: collapse to 72px rail + persists + aria', sb.w >= 70 && sb.w <= 74 && sb.ls === '1' && sb.exp === 'false', JSON.stringify(sb));
  await shot('desktop-1440-light-collapsed');
  let mCol = await measure();
  check('sidebar collapsed: FAB 0 overlap + no overflow', mCol.fabMax === 0 && mCol.overflowDoc <= 0 && mCol.overflowView <= 0, 'fab=' + mCol.fabMax + ' ov=' + mCol.overflowDoc + '/' + mCol.overflowView);
  await evaluate("document.getElementById('sbToggle').click()");
  await sleep(300);
  sb = await evaluate("({w:Math.round(document.getElementById('sidebar').getBoundingClientRect().width), ls:localStorage.getItem('wesmart.sidebarCollapsed')})");
  check('sidebar: expand back to 248px', sb.w >= 246 && sb.w <= 250 && sb.ls === '0', JSON.stringify(sb));

  /* deep links */
  await navigate(BASE + '#sys/nitro');
  await waitReady(); await sleep(400);
  let dl = await evaluate("({txt:document.getElementById('view').innerText.slice(0,2000), crumb:!!document.querySelector('.we-breadcrumb')})");
  check('deeplink: #sys/nitro resolves with breadcrumb', dl.crumb && dl.txt.includes('Nitro'));
  await navigate(BASE + '#pkg/gold-home-300');
  await waitReady(); await sleep(500);
  dl = await evaluate("({modal:document.getElementById('modalRoot').innerText.slice(0,2000)})");
  check('deeplink: #pkg/gold-home-300 opens detail (383)', dl.modal.includes('383'));
  await evaluate("document.getElementById('modalX').click()");
  await sleep(300);
  dl = await evaluate("({hash:location.hash, modal:document.getElementById('modalRoot').innerHTML})");
  check('deeplink: closing pkg modal returns to view hash', dl.modal === '' && dl.hash !== '#pkg/gold-home-300', dl.hash);

  /* width x theme sweep on dashboard + system */
  const WIDTHS = [360, 375, 390, 414, 430, 768, 1024, 1366, 1440];
  for (const theme of ['light', 'dark']) {
    await evaluate(`localStorage.setItem('wesmart.theme', JSON.stringify('${theme}')); document.documentElement.dataset.theme='${theme}';`);
    await sleep(200);
    for (const w of WIDTHS) {
      await setViewport(w);
      await evaluate("(() => { var b=document.querySelector('[data-ia=\"dashboard\"]'); if(b) b.click(); })()");
      await sleep(350);
      const m = await measure();
      const sweep = await scrollSweep();
      const tag = theme + ' ' + w;
      check(tag + ': overflow 0', m.overflowDoc <= 0 && m.overflowView <= 0, 'doc=' + m.overflowDoc + ' view=' + m.overflowView);
      check(tag + ': FAB intersection 0px² (sweep)', sweep.worst === 0, 'worst=' + sweep.worst + ' ' + sweep.worstInfo);
      check(tag + ': shell contrast >=4.5', m.minContrast >= 4.5, 'min=' + m.minContrast + ' ' + m.worstContrast);
      check(tag + ': shell touch >=44', m.minTouch >= 44, 'min=' + m.minTouch + ' ' + m.worstTouch);
      check(tag + ': shell font >=11', m.minFont >= 11, 'min=' + m.minFont);
      check(tag + ': no clipped shell text', m.clipped.length === 0, m.clipped.join(','));
      check(tag + ': no shell button off-screen', m.offscreen.length === 0, m.offscreen.join(','));
      if (w < 1024) {
        check(tag + ': bottom clearance (view ends above nav+FAB)', m.viewBottom <= m.navTop && m.viewBottom <= m.fabTop, 'viewBottom=' + m.viewBottom + ' navTop=' + m.navTop + ' fabTop=' + m.fabTop);
        check(tag + ': body reserve >= nav height', m.bodyPadBottom >= m.navHeight, 'pad=' + m.bodyPadBottom + ' nav=' + m.navHeight);
      } else {
        check(tag + ': FAB inside sidebar zone', m.fabRect && m.sidebarRect && m.fabRect.left >= m.sidebarRect.left - 1 && m.fabRect.right <= m.sidebarRect.right + 1, 'fab=' + JSON.stringify(m.fabRect) + ' sb=' + JSON.stringify(m.sidebarRect));
        if (m.fabLabelRatio != null) check(tag + ': FAB label contrast (F1)', m.fabLabelRatio >= 4.5, 'ratio=' + m.fabLabelRatio);
      }
      results.widths.push({ theme, w, overflowDoc: m.overflowDoc, overflowView: m.overflowView, fabWorst: sweep.worst, minContrast: m.minContrast, minTouch: m.minTouch, minFont: m.minFont, fabLabelRatio: m.fabLabelRatio || null });
    }
    /* system page sweep subset */
    for (const w of [360, 390, 768, 1024, 1440]) {
      await setViewport(w);
      await navigate(BASE + '#sys/we-space');
      await waitReady(); await sleep(400);
      const m = await measure();
      const sweep = await scrollSweep();
      check(theme + ' ' + w + ' system: overflow 0 + FAB 0', m.overflowDoc <= 0 && m.overflowView <= 0 && sweep.worst === 0, 'ov=' + m.overflowDoc + '/' + m.overflowView + ' fab=' + sweep.worst + ' ' + sweep.worstInfo);
      const crumb = await evaluate("!!document.querySelector('.we-breadcrumb') && document.querySelector('.we-breadcrumb').innerText.includes('الأنظمة والخدمات')");
      check(theme + ' ' + w + ' system: breadcrumb present', crumb);
    }
  }

  /* mobile drawer + screenshots */
  await evaluate("localStorage.setItem('wesmart.theme', JSON.stringify('light')); document.documentElement.dataset.theme='light';");
  await setViewport(390);
  await navigate(BASE + 'index.html#dashboard');
  await waitReady(); await sleep(400);
  await shot('mobile-390-light-home');
  await evaluate("document.querySelector('[data-nav=\"more\"]').click()");
  await sleep(400);
  let drawer = await evaluate("({open:!!document.querySelector('.drawer'), items:document.querySelectorAll('.drawer [data-ia]').length})");
  check('drawer: opens with full IA', drawer.open && drawer.items >= 18, JSON.stringify(drawer));
  await shot('mobile-390-light-drawer');
  await evaluate("document.querySelector('.drawer [data-ia=\"favorites\"]').click()");
  await sleep(400);
  drawer = await evaluate("({closed:!document.querySelector('.drawer'), hash:location.hash})");
  check('drawer: navigate closes drawer', drawer.closed && drawer.hash === '#favorites', JSON.stringify(drawer));
  await navigate(BASE + '#sys/we-space');
  await waitReady(); await sleep(400);
  await shot('mobile-390-light-system');
  await evaluate("localStorage.setItem('wesmart.theme', JSON.stringify('dark')); document.documentElement.dataset.theme='dark';");
  await sleep(300);
  await shot('mobile-390-dark-system');
  await navigate(BASE + '#dashboard');
  await waitReady(); await sleep(300);
  await shot('mobile-390-dark-home');
  await setViewport(1440);
  await navigate(BASE + '#sys/we-space');
  await waitReady(); await sleep(400);
  await shot('desktop-1440-dark-system');
  await navigate(BASE + '#dashboard');
  await waitReady(); await sleep(300);
  await shot('desktop-1440-dark-expanded');

  /* LTR spot-check */
  for (const w of [390, 1440]) {
    await setViewport(w);
    await evaluate("document.documentElement.dir='ltr';");
    await sleep(300);
    const m = await measure();
    check('ltr ' + w + ': no overflow', m.overflowDoc <= 0 && m.overflowView <= 0, 'doc=' + m.overflowDoc + ' view=' + m.overflowView);
    await evaluate("document.documentElement.dir='rtl';");
  }

  results.failures = failures;
  fs.writeFileSync(path.join(SHOTS, 'probe-results.json'), JSON.stringify(results, null, 1));
  console.log('\nPHASE2 PROBE: ' + (failures.length ? failures.length + ' FAILURES' : 'ALL PASS'));
  failures.forEach(f => console.log(' - ' + f));
  ws.close(); chrome.kill(); server.close();
  process.exit(failures.length ? 1 : 0);
}
main().catch(e => { console.error('PROBE CRASH', e && e.stack || e); process.exit(2); });
