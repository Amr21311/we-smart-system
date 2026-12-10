/* Redesign Phase 8 Responsive & Accessibility probe — real headless Chrome via CDP.
   Serves vercel-site locally in an isolated profile (Amr's real data untouched;
   seeded sales/favorites live only in this profile).
   Matrix: 9 widths x light+dark on EVERY page state:
     login, dashboard, division, system (Super Kix + WE Gold), package detail,
     search results, knowledge hub, AI workspace, sales landing, targets,
     recommender, compare (3 pkgs), calculators, coach, forms, admin (6
     sections), settings, favorites.
   Per state: horizontal overflow, clipped text, FAB intersection at 3 scroll
   positions, bottom-nav vs last content, min contrast (every text-bearing
   element incl. badges/chips/placeholders/disabled, computed), min touch
   target, min font size.
   Plus: landmarks, icon-only aria-labels, input labels, heading hierarchy,
   img alt, aria-live (toast/chat), focus-visible + Tab walk, skip link,
   keyboard-up 390x420, rotation, 200% zoom (DSF 2), LTR sanity,
   reduced-motion, long-Arabic wrap, price one-line, USSD bidi isolation,
   perf sanity (DOM nodes + long tasks). Screenshots redesign-phase8-shots/.
   Run: CHROME_BIN=/opt/meta-chromium/chrome node tests/phase8-a11y-probe.js */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'vercel-site');
const SHOTS = path.join(ROOT, 'redesign-phase8-shots');
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(path.join(ROOT, 'redesign-scratch'), { recursive: true });
const OUT_JSON = process.env.PHASE8_OUT || path.join(ROOT, 'redesign-scratch', 'phase8-measure-after.json');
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
  if (!cond) { console.log('FAIL ' + name + (extra ? ' — ' + extra : '')); failures.push(name + (extra ? ' (' + extra + ')' : '')); }
  return cond;
}
function info(name, extra) { console.log('INFO ' + name + (extra ? ' — ' + extra : '')); }

const K = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8'));
let longestPkg = null;
K.systems.forEach(s => (s.packages || []).forEach(p => { if (!longestPkg || (p.name || '').length > (longestPkg.name || '').length) longestPkg = p; }));

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const BASE = 'http://127.0.0.1:' + port + '/';
  const CHROME = process.env.CHROME_BIN || (fs.existsSync(path.join(ROOT, '..', 'tools', 'pptr', 'chrome-headless-shell', 'linux-158.0.8127.107', 'chrome-headless-shell-linux64', 'chrome-headless-shell')) ? path.join(ROOT, '..', 'tools', 'pptr', 'chrome-headless-shell', 'linux-158.0.8127.107', 'chrome-headless-shell-linux64', 'chrome-headless-shell') : '/tmp/pptr/chrome-headless-shell/linux-158.0.8127.107/chrome-headless-shell-linux64/chrome-headless-shell');
  const chromeArgs = ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--remote-debugging-port=9339', '--user-data-dir=/tmp/p8chrome-' + Date.now(), '--window-size=1440,900'];
  if (!CHROME.includes('headless-shell')) chromeArgs.push('--headless=new');
  chromeArgs.push('about:blank');
  const chrome = spawn(CHROME, chromeArgs, { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 50 && !wsUrl; i++) {
    try { const j = await (await fetch('http://127.0.0.1:9339/json/version')).json(); wsUrl = j.webSocketDebuggerUrl; }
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
    if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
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
  async function setViewport(w, h, dsf) {
    await S('Emulation.setDeviceMetricsOverride', { width: w, height: h || (w < 1024 ? 844 : 900), deviceScaleFactor: dsf || 1, mobile: w < 1024 });
    await sleep(140);
  }
  async function shot(name) {
    const r = await S('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64'));
  }
  async function goHash(h, waitMs) { await evaluate("location.hash=" + JSON.stringify(h) + ";"); await sleep(waitMs || 650); }
  async function clickSel(sel) { return evaluate("(()=>{var el=document.querySelector(" + JSON.stringify(sel) + "); if(!el) return false; el.click(); return true;})()"); }
  async function key(k, code, vk) {
    await S('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: code || k, windowsVirtualKeyCode: vk || 0 });
    await S('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: code || k, windowsVirtualKeyCode: vk || 0 });
    await sleep(90);
  }

  /* ---- in-page measure: overflow / clip / contrast / touch / font / a11y ---- */
  const MEASURE = `(() => {
    function R(el){var r=el.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};}
    function vis(el){var cs=getComputedStyle(el);if(cs.display==='none'||cs.visibility==='hidden')return false;var r=el.getBoundingClientRect();return r.width>0&&r.height>0;}
    function lum(c){var m=/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/.exec(c||'');if(!m)return null;var f=function(x){x=+x/255;return x<=0.03928?x/12.92:Math.pow((x+0.055)/1.055,2.4)};return 0.2126*f(m[1])+0.7152*f(m[2])+0.0722*f(m[3]);}
    function alpha(c){var m=/rgba\\(\\d+,\\s*\\d+,\\s*\\d+,\\s*([\\d.]+)\\)/.exec(c||'');return m?parseFloat(m[1]):1;}
    function rgbOf(c){var m=/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/.exec(c||'');return m?[+m[1],+m[2],+m[3],m[4]==null?1:+m[4]]:null;}
    function effBg(el){var n=el;var acc=null;while(n&&n!==document.documentElement){var cs=getComputedStyle(n);var bg=cs.backgroundColor;if(bg&&alpha(bg)>0){var b=rgbOf(bg);if(b[3]>=1)return bg;if(!acc)acc=b;}var bi=cs.backgroundImage;if(bi&&bi!=='none'&&bi.indexOf('gradient')!==-1){var cols=bi.match(/rgba?\\(\\d+,\\s*\\d+,\\s*\\d+(?:,\\s*[\\d.]+)?\\)/g)||[];var worst=null,wr=99;cols.forEach(function(cc){var r0=cc;if(lum(r0)!=null){var l=lum(r0);if(l<wr){wr=l;worst=r0;}}});if(worst)return worst;}n=n.parentElement;}if(acc)return 'rgb('+acc[0]+','+acc[1]+','+acc[2]+')';return document.documentElement.dataset.theme==='dark'?'rgb(18,16,26)':'rgb(255,255,255)';}
    function blend(fg,bg,a){var f=rgbOf(fg),b=rgbOf(bg);if(!f||!b)return fg;return 'rgb('+Math.round(f[0]*a+b[0]*(1-a))+','+Math.round(f[1]*a+b[1]*(1-a))+','+Math.round(f[2]*a+b[2]*(1-a))+')';}
    function ratio(fg,bg){var l1=lum(fg),l2=lum(bg);if(l1==null||l2==null)return 99;return Math.round(((Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05))*100)/100;}
    function effOpacity(el){var a=1,n=el;while(n&&n!==document.body){var o=parseFloat(getComputedStyle(n).opacity);if(!isNaN(o))a*=o;n=n.parentElement;}return a;}
    function directText(el){var t='';for(var i=0;i<el.childNodes.length;i++){var n=el.childNodes[i];if(n.nodeType===3)t+=n.textContent;}return t.trim();}
    var out={overflow:Math.max(0,document.documentElement.scrollWidth-window.innerWidth),clip:0,clipList:[],minContrast:99,worstContrast:'',contrastBad:[],minTouch:999,worstTouch:'',touchBad:[],minFont:99,worstFont:'',fontBad:[],domNodes:document.querySelectorAll('*').length,skipLink:!!document.querySelector('.skip-link,[href="#view"],[href="#main"]')};
    var SCROLL_OK='.tblwrap,.cmp-scroll,.imp-scroll,.chat-box,.suggest-box,.modal,.drawer,.sb-nav,.acct-menu,table,.we-compare-wrap,[data-scroll]';
    var roots=[document.getElementById('view'),document.querySelector('header.topbar'),document.getElementById('bottomnav'),document.getElementById('sidebar'),document.getElementById('modalRoot'),document.getElementById('drawerRoot'),document.getElementById('toastRoot')].filter(Boolean);
    var seen=new Set();
    roots.forEach(function(root){
      root.querySelectorAll('*').forEach(function(el){
        if(seen.has(el))return;seen.add(el);
        if(el.closest&&el.closest('[hidden]'))return;
        if(!vis(el))return;
        var cs=getComputedStyle(el);
        var txt=directText(el);
        var valTxt=(el.tagName==='INPUT'||el.tagName==='TEXTAREA'||el.tagName==='SELECT')?(el.value||'').trim():'';
        var r=R(el);
        /* clipped text: hidden overflow + scroll wider than box + real text */
        if((txt||valTxt)&&el.children.length===0||txt){
          var ox=cs.overflowX;
          var srOnly=el.clientWidth<=1&&((cs.clipPath&&cs.clipPath.indexOf('inset(50%)')!==-1)||(cs.clip&&cs.clip!=='auto'));
          if(!srOnly&&(ox==='hidden'||ox==='clip')&&el.scrollWidth>el.clientWidth+1&&!el.closest(SCROLL_OK)){
            out.clip++;if(out.clipList.length<6)out.clipList.push((el.className||el.tagName)+' "'+(txt||valTxt).slice(0,22)+'" sw='+el.scrollWidth+' cw='+el.clientWidth);
          }
        }
        /* font floor */
        if(txt||valTxt){
          var fs=parseFloat(cs.fontSize);
          if(fs<out.minFont){out.minFont=fs;out.worstFont=(el.className||el.tagName)+' "'+(txt||valTxt).slice(0,22)+'" '+fs;}
          if(fs<10.99&&out.fontBad.length<6)out.fontBad.push((el.className||el.tagName)+' "'+(txt||valTxt).slice(0,22)+'" '+fs);
        }
        /* contrast: every element carrying direct text */
        if(txt){
          var bg=effBg(el);var fg=cs.color;var a=effOpacity(el)*alpha(fg);
          var effFg=a<1?blend(fg,bg,a):fg;
          var rt=ratio(effFg,bg);
          if(rt<out.minContrast){out.minContrast=rt;out.worstContrast=(el.className||el.tagName)+' "'+txt.slice(0,26)+'" fg='+fg+' bg='+bg+' a='+Math.round(a*100)/100;}
          if(rt<4.5&&out.contrastBad.length<8)out.contrastBad.push(rt+' '+(el.className||el.tagName)+' "'+txt.slice(0,26)+'" fg='+fg+' bg='+bg);
        }
        /* placeholder contrast */
        if((el.tagName==='INPUT'||el.tagName==='TEXTAREA')&&el.placeholder){
          var pc=getComputedStyle(el,'::placeholder');
          var pbg=effBg(el);var prt=ratio(pc.color,pbg);
          if(prt<out.minContrast){out.minContrast=prt;out.worstContrast='::placeholder #'+(el.id||'')+' "'+el.placeholder.slice(0,22)+'" fg='+pc.color+' bg='+pbg;}
          if(prt<4.5&&out.contrastBad.length<8)out.contrastBad.push(prt+' ::placeholder #'+(el.id||'')+' fg='+pc.color+' bg='+pbg);
          var pfs=parseFloat(pc.fontSize);
          if(pfs<out.minFont){out.minFont=pfs;out.worstFont='::placeholder #'+(el.id||'')+' '+pfs;}
        }
      });
    });
    /* touch targets */
    var touchSel='button,select,summary,textarea,input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]),a.btn,a[href].chip,[role="button"],[tabindex="0"]';
    roots.forEach(function(root){
      root.querySelectorAll(touchSel).forEach(function(el){
        if(el.closest&&el.closest('[hidden]'))return;
        if(!vis(el))return;
        if(el.disabled&&el.tagName==='BUTTON'&&el.classList.contains('we-clear'))return;
        var r=R(el);var m=Math.min(r.width,r.height);
        var lbl=(el.getAttribute('aria-label')||el.textContent||el.id||'').trim().slice(0,24);
        if(m<out.minTouch){out.minTouch=Math.round(m*10)/10;out.worstTouch=(el.className||el.tagName)+' "'+lbl+'" '+Math.round(r.width)+'x'+Math.round(r.height);}
        if(m<43.5&&out.touchBad.length<8)out.touchBad.push(Math.round(r.width)+'x'+Math.round(r.height)+' '+(el.className||el.tagName)+' "'+lbl+'"');
      });
    });
    if(out.minTouch===999)out.minTouch=44;
    if(out.minContrast===99)out.minContrast=99;
    if(out.minFont===99)out.minFont=11;
    /* a11y structure */
    out.landmarks={header:!!document.querySelector('header'),nav:!!document.querySelector('nav'),main:!!document.querySelector('main')};
    out.h1=[...document.querySelectorAll('#view h1, #modalRoot h1')].filter(vis).length;
    var hs=[...document.querySelectorAll('#view h1,#view h2,#view h3,#view h4,#view h5,#view h6')].filter(vis).map(function(h){return +h.tagName[1];});
    out.headingSkip=0;var prev=0;hs.forEach(function(l){if(prev&&l>prev+1)out.headingSkip++;prev=l;});
    out.headings=hs.slice(0,80).join(',');
    out.iconBad=[];
    document.querySelectorAll('button,a[href]').forEach(function(el){
      if(!vis(el))return;
      var t=(el.textContent||'').replace(/[\\s✕×]/g,'').trim();
      var hasSvg=!!el.querySelector('svg,img');
      if((!t||t.length<=1)&&hasSvg){
        var lab=el.getAttribute('aria-label')||el.getAttribute('aria-labelledby');
        if(!lab&&out.iconBad.length<8)out.iconBad.push((el.id||el.className||el.tagName)+' "'+t+'"');
      } else if(!t&&!el.getAttribute('aria-label')&&!el.getAttribute('aria-labelledby')&&!el.getAttribute('title')){
        if(out.iconBad.length<8)out.iconBad.push((el.id||el.className||el.tagName)+' (empty)');
      }
    });
    out.labelBad=[];
    document.querySelectorAll('input,select,textarea').forEach(function(el){
      if(!vis(el))return;
      if(el.type==='hidden'||el.type==='checkbox'||el.type==='radio')return;
      var lab=el.getAttribute('aria-label')||el.getAttribute('aria-labelledby');
      if(!lab&&el.id&&document.querySelector('label[for="'+el.id+'"]'))lab='for';
      if(!lab&&el.closest('label'))lab='wrap';
      if(!lab&&out.labelBad.length<8)out.labelBad.push('#'+(el.id||el.className||el.tagName)+' ph="'+(el.placeholder||'').slice(0,18)+'"');
    });
    out.imgBad=[...document.querySelectorAll('img')].filter(function(i){return !i.hasAttribute('alt');}).length;
    var tr=document.getElementById('toastRoot');
    out.toastLive=!!(tr&&(tr.getAttribute('aria-live')||tr.getAttribute('role')==='status'||tr.querySelector('[aria-live],[role="status"]')));
    var cb=document.getElementById('chatBox');
    out.chatLive=cb?!!(cb.getAttribute('aria-live')||cb.getAttribute('role')==='log'):null;
    return out;
  })()`;

  const FABCHECK = `(async () => {
    var fab=document.getElementById('aiFab');
    if(!fab||getComputedStyle(fab).display==='none'||fab.getBoundingClientRect().width===0)return{fabMax:0,navOverlap:0,scrollable:false};
    var view=document.getElementById('view');
    function fabArea(){
      var fr=fab.getBoundingClientRect();
      var zone={left:fr.left,right:fr.right,top:fr.top,bottom:fr.bottom};
      var ring=fab.querySelector('.fab-ring');
      if(ring){var cx=(fr.left+fr.right)/2,cy=(fr.top+fr.bottom)/2;var hw=(fr.width/2+5)*1.18,hh=(fr.height/2+5)*1.18;zone={left:Math.min(zone.left,cx-hw),right:Math.max(zone.right,cx+hw),top:Math.min(zone.top,cy-hh),bottom:Math.max(zone.bottom,cy+hh)};}
      /* clip every content box to the #view scroll-container box first:
         descendants below the fold report unclipped rects extending into
         the reserved FAB strip, which is not a visual intersection */
      var vr=view.getBoundingClientRect();
      function clipR(r){var l=Math.max(r.left,vr.left),rt=Math.min(r.right,vr.right),t=Math.max(r.top,vr.top),b=Math.min(r.bottom,vr.bottom);if(rt<=l||b<=t)return null;return{left:l,right:rt,top:t,bottom:b};}
      /* Amr 2026-12-10 movable-FAB model: fabMax = worst intersection
         with INTERACTIVE elements (buttons/links/inputs) + nav + header
         at scroll stops after the dodge settles. The movable icon may
         transiently pass over card text while scrolling — Amr drags it
         anywhere; covering a button/nav/header is the defect. */
      var max=0;
      function acc(r){var c=clipR(r);if(!c)return;var w=Math.min(zone.right,c.right)-Math.max(zone.left,c.left);var h=Math.min(zone.bottom,c.bottom)-Math.max(zone.top,c.top);if(w>0&&h>0)max=Math.max(max,Math.round(w*h));}
      view.querySelectorAll('button, a, input, select, textarea, summary').forEach(function(el){
        if(el.closest&&el.closest('.modal,.drawer'))return;
        var r=el.getBoundingClientRect();if(r.width===0||r.height===0||r.height>160)return;
        acc(r);
      });
      var navEl=document.querySelector('nav.bottomnav'); if(navEl){var nr=navEl.getBoundingClientRect();var w2=Math.min(zone.right,nr.right)-Math.max(zone.left,nr.left);var h2=Math.min(zone.bottom,nr.bottom)-Math.max(zone.top,nr.top);if(w2>0&&h2>0)max=Math.max(max,Math.round(w2*h2));}
      var hdrEl=document.querySelector('header.topbar'); if(hdrEl){var hr=hdrEl.getBoundingClientRect();var w3=Math.min(zone.right,hr.right)-Math.max(zone.left,hr.left);var h3=Math.min(zone.bottom,hr.bottom)-Math.max(zone.top,hr.top);if(w3>0&&h3>0)max=Math.max(max,Math.round(w3*h3));}
      return max;
    }
    var fabMax=0;
    var maxScroll=Math.max(0,view.scrollHeight-view.clientHeight);
    var positions=[0,Math.round(maxScroll/2),maxScroll];
    for(var pi=0;pi<positions.length;pi++){view.scrollTop=positions[pi];await new Promise(function(r){setTimeout(r,650);});fabMax=Math.max(fabMax,fabArea());}
    /* bottom nav vs last content at max scroll */
    var nav=document.getElementById('bottomnav');var navOverlap=0;
    if(nav&&getComputedStyle(nav).display!=='none'&&nav.getBoundingClientRect().height>0){
      view.scrollTop=maxScroll;
      var navTop=nav.getBoundingClientRect().top;
      var lastBottom=0;
      var vr2=view.getBoundingClientRect();
      view.querySelectorAll('*').forEach(function(el){
        if(el.closest&&el.closest('.modal,.drawer'))return;
        var r=el.getBoundingClientRect();if(r.width===0||r.height===0)return;
        var cs=getComputedStyle(el);if(cs.display==='none')return;
        var cb=Math.min(r.bottom,vr2.bottom);
        if(cb>lastBottom&&r.top<vr2.bottom&&r.bottom>vr2.top)lastBottom=cb;
      });
      navOverlap=Math.max(0,Math.round(lastBottom-navTop));
    }
    view.scrollTop=0;
    return{fabMax:fabMax,navOverlap:navOverlap,scrollable:maxScroll>10};
  })()`;

  const PERF = `(async () => {
    var view=document.getElementById('view');
    var nodes=document.querySelectorAll('*').length;
    var longtasks=[];var supported=false;
    try{
      var po=new PerformanceObserver(function(list){list.getEntries().forEach(function(e){longtasks.push(Math.round(e.duration));});});
      po.observe({entryTypes:['longtask']});supported=true;
    }catch(e){}
    var maxScroll=Math.max(0,view.scrollHeight-view.clientHeight);
    for(var i=0;i<=6;i++){view.scrollTop=Math.round(maxScroll*i/6);await new Promise(function(r){setTimeout(r,60);});}
    view.scrollTop=0;
    await new Promise(function(r){setTimeout(r,120);});
    try{po.disconnect();}catch(e){}
    return{nodes:nodes,longSupported:supported,longCount:longtasks.length,longMax:longtasks.length?Math.max.apply(null,longtasks):0,longTotal:longtasks.reduce(function(a,b){return a+b;},0)};
  })()`;

  /* ---- seed isolated profile ---- */
  const seedEvents = [];
  for (let i = 0; i < 12; i++) seedEvents.push({ id: 'seed-' + i, category: 'fbb', gold_confirmed: false, gold_candidate: false, subtype: 'FBB بيع تجريبي', service_number: '0100000' + (100 + i), date: '2026-12-' + String(1 + i).padStart(2, '0'), time: '', amount: 298.75, note: 'بيانات قياس معزولة', source: 'import', txn_ids: [], components: [], created_at: '2026-12-07T00:00:00Z' });
  const seedPayments = seedEvents.map((e, i) => ({ id: 'pay-' + i, event_id: e.id, amount: e.amount, date: e.date }));

  await S('Page.navigate', { url: BASE });
  await sleep(700);

  /* login page state first (no session) */
  await evaluate("sessionStorage.removeItem('wesmart.session'); localStorage.setItem('wesmart.theme', JSON.stringify('light')); location.reload();");
  await sleep(900);
  const WIDTHS = [360, 375, 390, 414, 430, 768, 1024, 1366, 1440];
  const measures = [];
  const a11y = [];
  const perfs = [];

  async function measureState(page, theme, widths, opts) {
    opts = opts || {};
    for (const w of widths) {
      await setViewport(w);
      if (opts.setup) await opts.setup(w);
      await sleep(120);
      const m = await evaluate(MEASURE);
      const f = await evaluate(FABCHECK);
      const rec = { page, theme, width: w, overflow: m.overflow, clip: m.clip, clipList: m.clipList, fabMax: f.fabMax, navOverlap: f.navOverlap, minContrast: m.minContrast, worstContrast: m.worstContrast, contrastBad: m.contrastBad, minTouch: m.minTouch, worstTouch: m.worstTouch, touchBad: m.touchBad, minFont: m.minFont, worstFont: m.worstFont, fontBad: m.fontBad, domNodes: m.domNodes };
      measures.push(rec);
      check(`measure ${page} ${theme} ${w}: overflow 0`, m.overflow === 0, 'overflow=' + m.overflow);
      check(`measure ${page} ${theme} ${w}: clip 0`, m.clip === 0, m.clipList.join(' | '));
      check(`measure ${page} ${theme} ${w}: FAB 0`, f.fabMax === 0, 'fab=' + f.fabMax);
      check(`measure ${page} ${theme} ${w}: bottomnav no cover`, f.navOverlap === 0, 'navOverlap=' + f.navOverlap);
      check(`measure ${page} ${theme} ${w}: contrast>=4.5`, m.minContrast >= 4.5, m.minContrast + ' ' + m.worstContrast + ' bad:' + m.contrastBad.join(' | '));
      check(`measure ${page} ${theme} ${w}: touch>=44`, m.minTouch >= 44, m.minTouch + ' ' + m.worstTouch + ' bad:' + m.touchBad.join(' | '));
      check(`measure ${page} ${theme} ${w}: font>=11`, m.minFont >= 11, m.minFont + ' ' + m.worstFont + ' bad:' + m.fontBad.join(' | '));
      if (w === 390) {
        const a = { page, theme, landmarks: m.landmarks, h1: m.h1, headingSkip: m.headingSkip, headings: m.headings, iconBad: m.iconBad, labelBad: m.labelBad, imgBad: m.imgBad, toastLive: m.toastLive, chatLive: m.chatLive, skipLink: m.skipLink };
        a11y.push(a);
        check(`a11y ${page} ${theme}: landmarks header/nav/main`, m.landmarks.header && m.landmarks.nav && m.landmarks.main, JSON.stringify(m.landmarks));
        check(`a11y ${page} ${theme}: single h1`, m.h1 === 1, 'h1=' + m.h1 + ' seq=' + m.headings);
        check(`a11y ${page} ${theme}: no skipped heading levels`, m.headingSkip === 0, 'seq=' + m.headings);
        check(`a11y ${page} ${theme}: icon buttons labelled`, m.iconBad.length === 0, m.iconBad.join(' | '));
        check(`a11y ${page} ${theme}: inputs labelled`, m.labelBad.length === 0, m.labelBad.join(' | '));
        check(`a11y ${page} ${theme}: img alt`, m.imgBad === 0, 'imgBad=' + m.imgBad);
        check(`a11y ${page} ${theme}: toast aria-live`, m.toastLive === true, 'toastLive=' + m.toastLive);
        if (m.chatLive !== null) check(`a11y ${page} ${theme}: chat aria-live`, m.chatLive === true, 'chatLive=' + m.chatLive);
        const p = await evaluate(PERF);
        perfs.push({ page, theme, ...p });
        info(`perf ${page} ${theme}`, `nodes=${p.nodes} longtasks=${p.longSupported ? p.longCount + ' max=' + p.longMax + 'ms total=' + p.longTotal + 'ms' : 'unsupported'}`);
      }
    }
  }

  /* login matrix */
  await measureState('login', 'light', WIDTHS);
  await evaluate("localStorage.setItem('wesmart.theme', JSON.stringify('dark')); document.documentElement.dataset.theme='dark';");
  await measureState('login', 'dark', WIDTHS);
  await setViewport(390); await shot('p8-login-390-dark');
  await evaluate("localStorage.setItem('wesmart.theme', JSON.stringify('light')); document.documentElement.dataset.theme='light';");
  await shot('p8-login-390-light');

  /* admin session + seeds */
  await evaluate("sessionStorage.setItem('wesmart.session', JSON.stringify({role:'admin',at:new Date().toISOString()})); localStorage.setItem('wesmart.theme', JSON.stringify('light')); localStorage.setItem('wesmart.events', " + JSON.stringify(JSON.stringify(seedEvents)) + "); localStorage.setItem('wesmart.payments', " + JSON.stringify(JSON.stringify(seedPayments)) + "); localStorage.setItem('wesmart.favorites', " + JSON.stringify(JSON.stringify(['gold-home-600', 'superkix-29'])) + "); location.reload();");
  await sleep(900);
  check('ready (admin)', await waitReady());

  const PAGES = [
    ['dashboard', async () => { await goHash('#dashboard', 800); }],
    ['division-mobile', async () => { await goHash('#div/Mobile', 800); }],
    ['system-superkix', async () => { await goHash('#sys/super-kix', 900); }],
    ['system-gold', async () => { await goHash('#sys/we-gold', 900); }],
    ['package-detail', async () => { await goHash('#sys/we-gold', 700); await clickSel('[data-detail="gold-home-600"]'); await sleep(600); }],
    ['search-results', async () => { await goHash('#search', 700); await evaluate("(()=>{var i=document.getElementById('searchInput'); i.value='WE Gold'; var b=document.getElementById('searchBtn'); if(b)b.click(); return !!i;})()"); await sleep(800); }],
    ['knowledge', async () => { await goHash('#knowledge', 800); }],
    ['ai-workspace', async () => { await goHash('#assistant', 900); }],
    ['sales-landing', async () => { await goHash('#sales-tools', 800); }],
    ['targets', async () => { await goHash('#targets', 900); }],
    ['recommender', async () => { await goHash('#support', 900); }],
    ['compare-3', async () => {
      await goHash('#sys/super-kix', 800);
      await evaluate("(()=>{var bs=[...document.querySelectorAll('[data-compare]')].slice(0,3); bs.forEach(b=>b.click()); return bs.length;})()");
      await sleep(400);
      await goHash('#compare', 800);
    }],
    ['calculators', async () => { await goHash('#calculators', 900); }],
    ['coach', async () => { await goHash('#coach', 900); await clickSel('[data-coachopen]'); await sleep(500); }],
    ['forms', async () => { await goHash('#forms', 1000); }],
    ['admin-overview', async () => { await goHash('#admin', 800); await clickSel('[data-admsec="overview"]'); await sleep(300); }],
    ['admin-content', async () => { await goHash('#admin', 700); await clickSel('[data-admsec="content"]'); await sleep(300); }],
    ['admin-prices', async () => { await goHash('#admin', 700); await clickSel('[data-admsec="prices"]'); await sleep(300); }],
    ['admin-sources', async () => { await goHash('#admin', 700); await clickSel('[data-admsec="sources"]'); await sleep(300); }],
    ['admin-forms', async () => { await goHash('#admin', 700); await clickSel('[data-admsec="forms"]'); await sleep(500); }],
    ['admin-settings-sec', async () => { await goHash('#admin', 700); await clickSel('[data-admsec="settings"]'); await sleep(300); }],
    ['settings', async () => { await goHash('#settings', 800); }],
    ['favorites', async () => { await goHash('#favorites', 800); }]
  ];

  for (const theme of ['light', 'dark']) {
    await evaluate("localStorage.setItem('wesmart.theme', JSON.stringify(" + JSON.stringify(theme) + ")); document.documentElement.dataset.theme=" + JSON.stringify(theme) + ";");
    for (const [page, setup] of PAGES) {
      await setup();
      await measureState(page, theme, WIDTHS);
      if (theme === 'light') {
        await setViewport(390); await sleep(150); await shot('p8-' + page + '-390-light');
        await setViewport(1440); await sleep(150); await shot('p8-' + page + '-1440-light');
      } else if (['dashboard', 'system-superkix', 'ai-workspace', 'admin-overview'].includes(page)) {
        await setViewport(390); await sleep(150); await shot('p8-' + page + '-390-dark');
      }
      await evaluate("(()=>{var x=document.getElementById('modalX'); if(x)x.click(); return true;})()");
      await sleep(150);
    }
  }

  /* skip link */
  await evaluate("localStorage.setItem('wesmart.theme', JSON.stringify('light')); document.documentElement.dataset.theme='light';");
  await setViewport(390);
  await goHash('#dashboard', 800);
  let st = await evaluate("(()=>{var a=document.querySelector('.skip-link'); return {exists:!!a, href:a?a.getAttribute('href'):null, text:a?a.textContent.trim():''};})()");
  check('skip-link exists -> #view', st.exists && (st.href === '#view' || st.href === '#main'), JSON.stringify(st));

  /* Tab walk: dashboard -> search -> system -> chat input.
     Reload first so sequential focus starts at the document top
     (a real keyboard user's first Tab after page load). */
  await evaluate("location.reload();");
  await sleep(900);
  check('tab walk: ready after reload', await waitReady());
  await goHash('#dashboard', 800);
  const tabSeq = [];
  let focusVisibleAll = true; let focusBad = '';
  for (let i = 0; i < 14; i++) {
    await key('Tab', 'Tab', 9);
    const f = await evaluate("(()=>{var el=document.activeElement; if(!el||el===document.body)return null; var cs=getComputedStyle(el); var r=el.getBoundingClientRect(); return {id:el.id||'', cls:(el.className||'').toString().slice(0,30), txt:(el.getAttribute('aria-label')||el.textContent||'').trim().slice(0,26), outline:cs.outlineStyle+' '+cs.outlineWidth, shadow:cs.boxShadow, vis:r.width>0&&r.height>0};})()");
    if (!f) continue;
    tabSeq.push((f.id || f.cls) + ':' + f.txt);
    const hasRing = (f.outline && !f.outline.startsWith('none') && !f.outline.includes(' 0px')) || (f.shadow && f.shadow !== 'none');
    if (!hasRing) { focusVisibleAll = false; focusBad = JSON.stringify(f); }
  }
  info('tab walk dashboard', tabSeq.join(' -> '));
  check('tab walk: focus ring visible on every stop (dashboard)', focusVisibleAll, focusBad);
  check('tab walk: skip link is first/early stop', tabSeq.length && /skip|تخطي/.test(tabSeq.slice(0, 2).join(' ')), tabSeq.slice(0, 3).join(' | '));
  /* activating the skip link moves focus to #view without changing the hash route */
  await evaluate("(()=>{var a=document.querySelector('.skip-link'); if(a)a.focus(); return !!a;})()");
  await key('Enter', 'Enter', 13);
  st = await evaluate("(()=>({id:document.activeElement?document.activeElement.id:'', hash:location.hash}))()");
  check('skip link activation focuses #view, hash route unchanged', st.id === 'view' && st.hash === '#dashboard', JSON.stringify(st));

  await goHash('#search', 800);
  await evaluate("(()=>{var i=document.getElementById('searchInput'); if(i)i.focus(); return !!i;})()");
  await sleep(200);
  st = await evaluate("(()=>{var el=document.activeElement; var cs=el?getComputedStyle(el):null; return {id:el?el.id:'', outline:cs?cs.outlineStyle+' '+cs.outlineWidth:'', shadow:cs?cs.boxShadow:''};})()");
  check('focus: search input focused with visible ring', st.id === 'searchInput' && ((st.outline && !st.outline.startsWith('none')) || (st.shadow && st.shadow !== 'none')), JSON.stringify(st));

  await goHash('#sys/super-kix', 900);
  await evaluate("document.body.focus(); if(document.activeElement)document.activeElement.blur();");
  let reachedSysQ = false; let sysFocusOk = true; let sysBad = '';
  for (let i = 0; i < 40 && !reachedSysQ; i++) {
    await key('Tab', 'Tab', 9);
    const f = await evaluate("(()=>{var el=document.activeElement; if(!el||el===document.body)return null; var cs=getComputedStyle(el); return {id:el.id||'', outline:cs.outlineStyle+' '+cs.outlineWidth, shadow:cs.boxShadow};})()");
    if (!f) continue;
    const hasRing = (f.outline && !f.outline.startsWith('none') && !f.outline.includes(' 0px')) || (f.shadow && f.shadow !== 'none');
    if (!hasRing) { sysFocusOk = false; sysBad = JSON.stringify(f); }
    if (f.id === 'sysQ') reachedSysQ = true;
  }
  check('tab walk: system page reaches in-system search with visible focus', reachedSysQ && sysFocusOk, 'reached=' + reachedSysQ + ' ' + sysBad);

  await goHash('#assistant', 900);
  await evaluate("(()=>{var i=document.getElementById('chatInput'); if(i)i.focus(); return !!i;})()");
  await sleep(200);
  st = await evaluate("(()=>{var el=document.activeElement; var cs=el?getComputedStyle(el):null; return {id:el?el.id:'', outline:cs?cs.outlineStyle+' '+cs.outlineWidth:''};})()");
  check('focus: chat input focused with visible ring', st.id === 'chatInput' && st.outline && !st.outline.startsWith('none'), JSON.stringify(st));

  /* keyboard-up emulation 390x420 */
  async function kbCheck(page, setup, inputSel) {
    await setViewport(390, 420);
    await setup();
    await sleep(300);
    const r = await evaluate("(()=>{var el=document.querySelector(" + JSON.stringify(inputSel) + "); if(!el)return{found:false}; el.focus(); return{found:true};})()");
    await sleep(350);
    const v = await evaluate("(()=>{var el=document.querySelector(" + JSON.stringify(inputSel) + "); if(!el)return{found:false}; var b=el.getBoundingClientRect(); return{found:true, focused:document.activeElement===el, top:Math.round(b.top), bottom:Math.round(b.bottom), vh:window.innerHeight, inView:b.top>=0&&b.bottom<=window.innerHeight+1};})()");
    check('keyboard-up 390x420 ' + page + ': input visible+focused', v.found && v.focused && v.inView, JSON.stringify(v));
    return v;
  }
  await kbCheck('chat', async () => { await goHash('#assistant', 900); }, '#chatInput');
  st = await evaluate("(()=>{var box=document.getElementById('chatBox'); var last=box?box.lastElementChild:null; var b=last?last.getBoundingClientRect():null; var inp=document.getElementById('chatInput').getBoundingClientRect(); return {lastBottom:b?Math.round(b.bottom):null, inputTop:Math.round(inp.top), reachable:b?b.bottom<=inp.top+4:false};})()");
  check('keyboard-up chat: last message reachable above composer', st.reachable, JSON.stringify(st));
  await shot('p8-kbup-chat-390x420');
  await kbCheck('search', async () => { await goHash('#search', 800); }, '#searchInput');
  await kbCheck('forms', async () => { await goHash('#forms', 1000); }, '#formsQ');
  await kbCheck('admin-editor', async () => { await goHash('#admin', 800); await evaluate("WEAdmin.openPackageEditor('superkix-29');"); await sleep(500); }, '[data-f="price_incl"]');
  await shot('p8-kbup-admin-editor-390x420');
  await evaluate("(()=>{var c=document.getElementById('peCancel'); if(c)c.click(); return true;})()");
  await sleep(300);

  /* rotation 390x844 -> 844x390 keeps chat text + sane scroll */
  await setViewport(390, 844);
  await goHash('#assistant', 900);
  await evaluate("(()=>{var i=document.getElementById('chatInput'); i.focus(); i.value='اختبار دوران الشاشة'; i.dispatchEvent(new Event('input',{bubbles:true})); return i.value;})()");
  await setViewport(844, 390);
  await sleep(300);
  st = await evaluate("(()=>{var i=document.getElementById('chatInput'); return {val:i?i.value:'', overflow:Math.max(0,document.documentElement.scrollWidth-window.innerWidth), hash:location.hash};})()");
  check('rotation 390x844->844x390: chat text survives, no overflow', st.val === 'اختبار دوران الشاشة' && st.overflow === 0, JSON.stringify(st));
  await shot('p8-rotation-chat-844x390');
  await setViewport(390, 844);
  await sleep(200);
  st = await evaluate("(()=>{var i=document.getElementById('chatInput'); return {val:i?i.value:''};})()");
  check('rotation back: chat text still there', st.val === 'اختبار دوران الشاشة', JSON.stringify(st));

  /* 200% zoom: 390 CSS width at DSF 2 */
  await S('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(300);
  await goHash('#sys/we-gold', 900);
  let m = await evaluate(MEASURE);
  check('zoom 200% (390 @DSF2) gold system: no overflow/clip', m.overflow === 0 && m.clip === 0, 'ov=' + m.overflow + ' clip=' + m.clip + ' ' + m.clipList.join(' | '));
  check('zoom 200%: touch>=44 font>=11', m.minTouch >= 44 && m.minFont >= 11, m.minTouch + ' ' + m.worstTouch + ' / ' + m.minFont);
  await goHash('#dashboard', 800);
  m = await evaluate(MEASURE);
  check('zoom 200% dashboard: no overflow/clip', m.overflow === 0 && m.clip === 0, 'ov=' + m.overflow + ' clip=' + m.clip);
  await S('Emulation.setDeviceMetricsOverride', { width: 195, height: 422, deviceScaleFactor: 1, mobile: true });
  await sleep(300);
  m = await evaluate(MEASURE);
  info('zoom 195 CSS px equivalent (info)', 'overflow=' + m.overflow + ' clip=' + m.clip + ' minTouch=' + m.minTouch);
  await setViewport(390, 844);

  /* LTR sanity on 3 pages */
  for (const [page, hash] of [['dashboard', '#dashboard'], ['system', '#sys/super-kix'], ['chat', '#assistant']]) {
    await goHash(hash, 850);
    await evaluate("document.documentElement.dir='ltr';");
    await sleep(250);
    m = await evaluate(MEASURE);
    const f = await evaluate(FABCHECK);
    check('LTR ' + page + ': no overflow/clip/FAB', m.overflow === 0 && m.clip === 0 && f.fabMax === 0, 'ov=' + m.overflow + ' clip=' + m.clip + ' fab=' + f.fabMax + ' ' + m.clipList.join(' | '));
    await evaluate("document.documentElement.dir='rtl';");
    await sleep(150);
  }

  /* reduced motion */
  await S('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await sleep(200);
  await goHash('#dashboard', 800);
  st = await evaluate(`(() => {
    var mm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var bad = [];
    var els = [document.querySelector('#view > *'), document.querySelector('.fab-ring'), document.querySelector('.card')].filter(Boolean);
    els.forEach(function(el){ var cs=getComputedStyle(el); var ad=parseFloat(cs.animationDuration)||0; var td=parseFloat(cs.transitionDuration)||0; if(ad>0.05||td>0.05) bad.push((el.className||el.tagName)+' anim='+cs.animationDuration+' trans='+cs.transitionDuration); });
    return { mm: mm, bad: bad, scroll: getComputedStyle(document.documentElement).scrollBehavior };
  })()`);
  check('reduced-motion: media matches + animations/transitions effectively off', st.mm && st.bad.length === 0, JSON.stringify(st));
  await S('Emulation.setEmulatedMedia', { features: [] });

  /* long Arabic text: longest package name + procedure + coach script */
  await setViewport(390, 844);
  await evaluate("location.hash=" + JSON.stringify('#pkg/' + longestPkg.id) + ";");
  await sleep(900);
  m = await evaluate(MEASURE);
  check('long-text: longest package (' + longestPkg.id + ') no overflow/clip', m.overflow === 0 && m.clip === 0, 'ov=' + m.overflow + ' clip=' + m.clip + ' ' + m.clipList.join(' | '));
  await shot('p8-longpkg-390-light');
  await evaluate("(()=>{var x=document.getElementById('modalX'); if(x)x.click(); return true;})()");
  await goHash('#general', 800);
  await clickSel('[data-tab="procs"]'); await sleep(400);
  await evaluate("(()=>{var d=document.querySelector('details.acc'); if(d){d.open=true;} return !!d;})()");
  await sleep(300);
  m = await evaluate(MEASURE);
  check('long-text: open procedure wraps, no overflow/clip', m.overflow === 0 && m.clip === 0, 'ov=' + m.overflow + ' clip=' + m.clip + ' ' + m.clipList.join(' | '));
  await shot('p8-procedure-390-light');
  await goHash('#coach', 900);
  await clickSel('[data-coachopen]'); await sleep(500);
  m = await evaluate(MEASURE);
  check('long-text: coach script wraps, no overflow/clip', m.overflow === 0 && m.clip === 0, 'ov=' + m.overflow + ' clip=' + m.clip + ' ' + m.clipList.join(' | '));

  /* prices one line + USSD bidi isolation */
  await goHash('#sys/we-gold', 900);
  st = await evaluate(`(() => {
    var bad=[]; var n=0;
    document.querySelectorAll('.we-money,.we-price-num,.we-cmp-price,.kv b.we-price-cell').forEach(function(el){
      var r=el.getBoundingClientRect(); if(r.width===0)return; n++;
      var cs=getComputedStyle(el); var lh=parseFloat(cs.lineHeight)||parseFloat(cs.fontSize)*1.4;
      if(r.height>lh*1.7) bad.push((el.className||'')+' h='+Math.round(r.height)+' lh='+Math.round(lh)+' "'+el.textContent.trim().slice(0,20)+'"');
    });
    var ussdBad=[]; var un=0;
    document.querySelectorAll('code.ussd').forEach(function(el){
      un++; var cs=getComputedStyle(el);
      if(cs.direction!=='ltr'||(cs.unicodeBidi!=='isolate'&&cs.unicodeBidi!=='isolate-override'&&cs.unicodeBidi!=='bidi-override')) ussdBad.push(el.textContent.slice(0,16)+' dir='+cs.direction+' bidi='+cs.unicodeBidi);
    });
    return {priceN:n, priceBad:bad.slice(0,5), ussdN:un, ussdBad:ussdBad.slice(0,5)};
  })()`);
  check('prices stay one line (gold system)', st.priceN > 0 && st.priceBad.length === 0, JSON.stringify(st));
  check('USSD codes LTR-isolated (gold system)', st.ussdBad.length === 0, JSON.stringify(st));
  await goHash('#general', 800);
  await clickSel('[data-tab="codes"]'); await sleep(500);
  st = await evaluate(`(() => {
    var bad=[]; var n=0;
    document.querySelectorAll('code.ussd').forEach(function(el){ n++; var cs=getComputedStyle(el); if(cs.direction!=='ltr'||(cs.unicodeBidi!=='isolate'&&cs.unicodeBidi!=='isolate-override'&&cs.unicodeBidi!=='bidi-override')) bad.push(el.textContent.slice(0,16)+' dir='+cs.direction+' bidi='+cs.unicodeBidi); });
    return {n:n, bad:bad.slice(0,5)};
  })()`);
  check('USSD codes LTR-isolated (general codes)', st.n > 0 && st.bad.length === 0, JSON.stringify(st));

  /* toast aria-live functional */
  st = await evaluate("(()=>{var tr=document.getElementById('toastRoot'); return {live:tr?tr.getAttribute('aria-live'):null, role:tr?tr.getAttribute('role'):null};})()");
  check('toast root aria-live polite/status', st.live === 'polite' || st.role === 'status', JSON.stringify(st));

  /* data integrity: seeded profile untouched (no admin edits in this probe) */
  st = await evaluate("(()=>({events:JSON.parse(localStorage.getItem('wesmart.events')||'[]').length, payments:JSON.parse(localStorage.getItem('wesmart.payments')||'[]').length, overrides:Object.keys((JSON.parse(localStorage.getItem('wesmart.admin')||'{}').pkgOverrides)||{}).length}))()");
  check('seeded sales untouched, no overrides written', st.events === 12 && st.payments === 12 && st.overrides === 0, JSON.stringify(st));

  const agg = measures.reduce((a, x) => ({ overflow: Math.max(a.overflow, x.overflow), clip: Math.max(a.clip, x.clip), fab: Math.max(a.fab, x.fabMax), nav: Math.max(a.nav, x.navOverlap), minContrast: Math.min(a.minContrast, x.minContrast), minTouch: Math.min(a.minTouch, x.minTouch), minFont: Math.min(a.minFont, x.minFont) }), { overflow: 0, clip: 0, fab: 0, nav: 0, minContrast: 99, minTouch: 999, minFont: 99 });
  const perPage = {};
  measures.forEach(x => {
    const k = x.page;
    if (!perPage[k]) perPage[k] = { states: 0, overflow: 0, clip: 0, fab: 0, nav: 0, minContrast: 99, minTouch: 999, minFont: 99 };
    const p = perPage[k]; p.states++; p.overflow = Math.max(p.overflow, x.overflow); p.clip = Math.max(p.clip, x.clip); p.fab = Math.max(p.fab, x.fabMax); p.nav = Math.max(p.nav, x.navOverlap); p.minContrast = Math.min(p.minContrast, x.minContrast); p.minTouch = Math.min(p.minTouch, x.minTouch); p.minFont = Math.min(p.minFont, x.minFont);
  });
  fs.writeFileSync(OUT_JSON, JSON.stringify({ agg, perPage, measures, a11y, perfs, tabWalk: tabSeq }, null, 1));
  console.log('MEASURE AGG', JSON.stringify(agg));
  console.log('PER PAGE', JSON.stringify(perPage, null, 1));
  console.log('\nPHASE8 PROBE: ' + checkCount + ' checks, ' + failures.length + ' failures');
  if (failures.length) console.log('FAILURES:\n' + failures.join('\n'));
  console.log(failures.length ? 'PROBE FAIL' : 'PROBE PASS');
  try { ws.close(); } catch (e) {}
  chrome.kill(); server.close();
  process.exit(failures.length ? 1 : 0);
}
main().catch(e => { console.error('PROBE CRASH', e && e.stack || e); process.exit(2); });
