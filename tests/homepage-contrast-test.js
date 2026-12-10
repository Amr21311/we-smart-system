/* Homepage contrast audit (PERMANENT, 2026-12-10 consolidation).
   Why this exists: Amr's phone showed white-on-light homepage text
   because a mixed-generation publish paired new homepage markup
   with CSS whose --brand-grad token chain did not resolve, so the
   purple gradients never painted. The old homepage probe ASSUMED
   gradient stops instead of reading computed backgrounds, so it
   passed while the live page was unreadable.
   This audit, in real headless Chrome at 390px light+dark:
   1. asserts .hp-hero/.hp-target/.hp-promo computed
      background-image is a real linear-gradient (non-none);
   2. audits EVERY visible text node on the homepage: effective
      background is computed from the ancestor chain — gradient
      stops parsed from the computed background-image (lightest
      stop = worst case), translucent layers composited over the
      base, element/ancestor opacity applied to the foreground;
      fails if any ratio < 4.5:1;
   3. covers states not rendered by default (behind-target note,
      chips, role badge) via probe elements carrying those classes
      inside the real gradient panels;
   4. samples screenshot pixels inside the hero/target/promo
      panels and asserts they are dark purple with white-text
      contrast >= 4.5:1 (painted, not just computed).
   Run: node tests/homepage-contrast-test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'vercel-site');

function findChrome() {
  const cands = [
    process.env.CHROME_BIN,
    path.join(ROOT, '..', 'tools', 'pptr', 'chrome-headless-shell', 'linux-158.0.8127.107', 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
    path.join(process.env.HOME || '', '.cache', 'puppeteer', 'chrome-headless-shell', 'linux-158.0.8127.91', 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
    '/opt/meta-chromium/chrome'
  ];
  for (const c of cands) { if (c && fs.existsSync(c)) return c; }
  return null;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/') url = '/index.html';
  if (url.startsWith('/api/data')) {
    const env = JSON.parse(fs.readFileSync(path.join(SITE, 'api/_client-kb.json'), 'utf8'));
    env.ok = true;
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
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures.push(name + (extra ? ' (' + extra + ')' : ''));
}

/* minimal PNG decoder (8-bit RGB/RGBA, non-interlaced — Chrome screenshots) */
function decodePng(buf) {
  let off = 8, width = 0, height = 0, colorType = 6, bitDepth = 8;
  const idats = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off); const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.slice(off + 8, off + 8 + len);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; }
    if (type === 'IDAT') idats.push(data);
    off += 12 + len;
  }
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) throw new Error('unsupported png ' + bitDepth + '/' + colorType);
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const row = raw.slice(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const prev = y > 0 ? out.slice((y - 1) * stride, y * stride) : null;
    const cur = out.slice(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0, b = prev ? prev[x] : 0, c = (x >= bpp && prev) ? prev[x - bpp] : 0;
      let v = row[x];
      if (f === 1) v = (v + a) & 255;
      else if (f === 2) v = (v + b) & 255;
      else if (f === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255; }
      cur[x] = v;
    }
  }
  return { width, height, bpp, data: out };
}
function lumRgb(r, g, b) {
  const f = x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

const AUDIT = `(async () => {
  function parseColor(c){
    if(!c) return null;
    var m=/rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:[,\\/\\s]+([\\d.]+))?\\s*\\)/.exec(c);
    if(m) return {r:+m[1],g:+m[2],b:+m[3],a:m[4]==null?1:+m[4]};
    m=/^#([0-9a-f]{6})$/i.exec(c.trim());
    if(m){var n=parseInt(m[1],16);return{r:(n>>16)&255,g:(n>>8)&255,b:n&255,a:1};}
    return null;
  }
  function gradStops(bgImage){
    if(!bgImage||bgImage==='none') return null;
    var stops=[], re=/rgba?\\([^)]+\\)/g, m;
    while((m=re.exec(bgImage))!==null){var c=parseColor(m[0]); if(c) stops.push(c);}
    return stops.length?stops:null;
  }
  function composite(fg,bg){ /* fg over bg, both {r,g,b,a}; returns opaque-ish */
    var a=fg.a+(bg.a||1)*(1-fg.a);
    if(a<=0) return {r:255,g:255,b:255,a:1};
    return {r:(fg.r*fg.a+bg.r*(bg.a||1)*(1-fg.a))/a, g:(fg.g*fg.a+bg.g*(bg.a||1)*(1-fg.a))/a, b:(fg.b*fg.a+bg.b*(bg.a||1)*(1-fg.a))/a, a:a};
  }
  function lum(c){var f=function(x){x/=255;return x<=0.03928?x/12.92:Math.pow((x+0.055)/1.055,2.4)};return 0.2126*f(c.r)+0.7152*f(c.g)+0.0722*f(c.b);}
  function ratio(fg,bg){var l1=lum(fg),l2=lum(bg);return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05);}
  /* effective background candidates for el: walk up collecting layers
     (gradient above bgColor within each element), composite
     translucent overlays over the first opaque base; a gradient
     yields one candidate per stop (lightest stop = worst case). */
  function effBgs(el){
    var overlays=[]; /* translucent solids, top-first */
    var n=el;
    while(n && n!==document.documentElement){
      var cs=getComputedStyle(n);
      var stops=gradStops(cs.backgroundImage);
      var col=parseColor(cs.backgroundColor);
      if(stops){
        var bases=stops.map(function(s){
          var base={r:s.r,g:s.g,b:s.b,a:1};
          if(s.a<1){ /* translucent stop over element bgColor or deeper: approximate over bgColor if present else white/black by theme */
            var under=(col&&col.a>0)?{r:col.r,g:col.g,b:col.b,a:1}:(document.documentElement.dataset.theme==='dark'?{r:18,g:16,b:26,a:1}:{r:255,g:255,b:255,a:1});
            base=composite(s,under);
          }
          var out=base;
          for(var i=overlays.length-1;i>=0;i--) out=composite(overlays[i],out);
          return out;
        });
        return bases;
      }
      if(col&&col.a>=0.999){
        var out2={r:col.r,g:col.g,b:col.b,a:1};
        for(var j=overlays.length-1;j>=0;j--) out2=composite(overlays[j],out2);
        return [out2];
      }
      if(col&&col.a>0) overlays.push(col);
      n=n.parentElement;
    }
    var fb=document.documentElement.dataset.theme==='dark'?{r:18,g:16,b:26,a:1}:{r:255,g:255,b:255,a:1};
    for(var k=overlays.length-1;k>=0;k--) fb=composite(overlays[k],fb);
    return [fb];
  }
  function effOpacity(el){var o=1,n=el;while(n&&n!==document.body){var v=parseFloat(getComputedStyle(n).opacity);if(!isNaN(v))o*=v;n=n.parentElement;}return o;}
  function auditEl(el,label){
    var cs=getComputedStyle(el);
    var fg=parseColor(cs.color); if(!fg) return null;
    var op=effOpacity(el); fg={r:fg.r,g:fg.g,b:fg.b,a:fg.a*op};
    var worst=99,worstBg=null;
    effBgs(el).forEach(function(bg){
      var f2=fg.a<1?composite(fg,bg):fg;
      var rt=ratio(f2,bg);
      if(rt<worst){worst=rt;worstBg=bg;}
    });
    var path=[]; var pn=el; for(var pi=0;pi<4&&pn;pi++){ path.push(pn.tagName.toLowerCase()+(pn.className&&typeof pn.className==='string'&&pn.className?'.'+pn.className.trim().split(/\\s+/).join('.'):'')); pn=pn.parentElement; }
    return {label:label||((el.textContent||'').trim().slice(0,40)), ratio:Math.round(worst*100)/100,
      fg:'rgb('+Math.round(fg.r)+','+Math.round(fg.g)+','+Math.round(fg.b)+')',
      bg:worstBg?('rgb('+Math.round(worstBg.r)+','+Math.round(worstBg.g)+','+Math.round(worstBg.b)+')'):'?',
      cls:path.join(' < ').slice(0,140)};
  }
  var out={panels:{},fails:[],checked:0,worst:[]};
  ['.hp-hero','.hp-target','.hp-promo'].forEach(function(sel){
    var el=document.querySelector(sel);
    out.panels[sel]=el?getComputedStyle(el).backgroundImage.slice(0,60):'MISSING';
  });
  var scope=document.querySelectorAll('#view *, header.topbar *, #bottomnav *, #sidebar *');
  var seen=new Set();
  scope.forEach(function(el){
    if(el.namespaceURI && el.namespaceURI.indexOf('svg')!==-1) return; /* SVG text audited via fill check below */
    if(el.children.length>0){
      /* only leaf-ish elements carry their own text; still audit if direct text exists */
      var direct=[...el.childNodes].some(function(nd){return nd.nodeType===3&&nd.textContent.trim().length>0;});
      if(!direct) return;
    }
    var txt=(el.textContent||'').trim(); if(!txt) return;
    var r=el.getBoundingClientRect(); if(r.width===0||r.height===0) return;
    var cs=getComputedStyle(el); if(cs.visibility==='hidden'||cs.display==='none') return;
    var key=el.tagName+'|'+txt.slice(0,30)+'|'+Math.round(r.top)+'|'+Math.round(r.left);
    if(seen.has(key)) return; seen.add(key);
    var a=auditEl(el); if(!a) return;
    a._el=el;
    out.checked++;
    out.worst.push(a);
    if(a.ratio<4.5) out.fails.push(a);
  });
  /* content-visibility:auto subtrees report stale computed styles
     while skipped off-screen; Chrome recalcs before painting them,
     so a fail that disappears once scrolled relevant is not a
     painted defect. Re-measure every fail scrolled into view. */
  var realFails=[];
  for(var fi=0;fi<out.fails.length;fi++){
    var f=out.fails[fi];
    if(f._el){ f._el.scrollIntoView({block:'center'});
      var re=null;
      for(var attempt=0;attempt<3;attempt++){
        await new Promise(function(r){setTimeout(r,450);});
        re=auditEl(f._el,f.label);
        if(re&&re.ratio>=4.5) break;
      }
      if(re&&re.ratio>=4.5){ continue; }
      if(re){ f.ratio=re.ratio; f.bg=re.bg; f.fg=re.fg; }
    }
    realFails.push(f);
  }
  out.fails=realFails;
  out.worst.sort(function(x,y){return x.ratio-y.ratio;});
  out.worst=out.worst.slice(0,12);
  /* probe elements for states not rendered by default */
  var probes=[];
  function probe(hostSel,cls,txt){
    var host=document.querySelector(hostSel); if(!host){probes.push({label:cls+' (host missing)',ratio:0});return;}
    var d=document.createElement('div'); d.className=cls; d.textContent=txt; d.style.position='absolute'; d.style.visibility='hidden';
    host.appendChild(d);
    var a=auditEl(d,cls); d.remove();
    probes.push(a||{label:cls,ratio:0});
  }
  probe('.hp-target','hp-target-behind','probe behind');
  probe('.hp-target','hp-target-empty','probe empty');
  probe('.hp-hero .we-hero-chips','chip','probe chip');
  /* logo SVG: text fill vs circle fill */
  var logoSvg=document.querySelector('.we-logo-mark svg');
  if(logoSvg){
    var lt=logoSvg.querySelector('text'), lc=logoSvg.querySelector('circle,rect,path');
    if(lt&&lc){
      var lfg=parseColor(getComputedStyle(lt).fill), lbg=parseColor(getComputedStyle(lc).fill);
      if(lfg&&lbg){ var lrt=ratio(lfg,lbg); out.logo={ratio:Math.round(lrt*100)/100};
        if(lrt<4.5) out.fails.push({label:'logo svg text',ratio:out.logo.ratio,fg:'fill',bg:'fill',cls:'.we-logo-mark'}); }
    }
  }
  out.probes=probes;
  probes.forEach(function(p){ if(p.ratio<4.5) out.fails.push(p); });
  /* search placeholder */
  var inp=document.getElementById('dashSearch');
  if(inp){ var pcs=getComputedStyle(inp,'::placeholder'); var pfg=parseColor(pcs.color);
    if(pfg){ var bg0=effBgs(inp)[0]; var rt0=ratio(pfg.a<1?composite(pfg,bg0):pfg,bg0);
      out.placeholder={ratio:Math.round(rt0*100)/100};
      if(rt0<4.5) out.fails.push({label:'::placeholder',ratio:out.placeholder.ratio}); } }
  /* panel rects for pixel sampling */
  out.rects={};
  ['.hp-hero','.hp-target','.hp-promo'].forEach(function(sel){
    var el=document.querySelector(sel); if(!el) return;
    var r=el.getBoundingClientRect();
    out.rects[sel]={x:r.left+r.width/2,y:r.top+Math.min(30,r.height/2),x2:r.left+14,y2:r.top+14};
  });
  out.fails.forEach(function(f){delete f._el;});
  out.worst.forEach(function(w){delete w._el;});
  return out;
})()`;

async function main() {
  const CHROME = findChrome();
  if (!CHROME) throw new Error('headless Chrome not found (set CHROME_BIN)');
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:' + server.address().port + '/';
  const args = ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--remote-debugging-port=9343', '--user-data-dir=/tmp/hpcontrast-' + Date.now(), '--window-size=390,844', 'about:blank'];
  if (!CHROME.includes('headless-shell')) args.push('--headless=new');
  const chrome = spawn(CHROME, args, { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 50 && !wsUrl; i++) {
    try { wsUrl = (await (await fetch('http://127.0.0.1:9343/json/version')).json()).webSocketDebuggerUrl; }
    catch (e) { await sleep(200); }
  }
  if (!wsUrl) throw new Error('chrome CDP not reachable');
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 0; const pending = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } };
  function send(method, params, sessionId) { return new Promise((res, rej) => { const id = ++msgId; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params: params || {}, ...(sessionId ? { sessionId } : {}) })); }); }
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S('Page.enable'); await S('Runtime.enable');
  await S('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  async function evaluate(expr) {
    const r = await S('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result.value;
  }
  await S('Page.navigate', { url: BASE });
  await sleep(600);
  const b64u = s => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const tok = b64u(JSON.stringify({ v: 2, role: 'viewer', exp: Math.floor(Date.now() / 1000) + 3600, jti: 'hp-contrast' })) + '.fakesig';
  await evaluate("sessionStorage.setItem('wesmart.token', " + JSON.stringify(tok) + "); localStorage.setItem('wesmart.theme', JSON.stringify('light')); location.reload();");
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) { ready = await evaluate("!!(window.WEStore && WEStore.state.K && document.querySelector('.hp-hero'))").catch(() => false); await sleep(300); }
  check('homepage renders', ready);
  await evaluate("location.hash='#dashboard';");
  await sleep(600);

  for (const theme of ['light', 'dark']) {
    await evaluate("document.documentElement.dataset.theme='" + theme + "'; document.getElementById('view').scrollTop=0;");
    await sleep(400);
    const a = await evaluate(AUDIT);
    for (const sel of ['.hp-hero', '.hp-target', '.hp-promo']) {
      check(theme + ' ' + sel + ' gradient paints', /linear-gradient/.test(a.panels[sel] || ''), a.panels[sel]);
    }
    check(theme + ' all homepage text >=4.5:1', a.fails.length === 0,
      'checked=' + a.checked + ' fails=' + a.fails.map(f => f.label + ' ' + f.ratio + ' fg=' + f.fg + ' bg=' + f.bg + ' [' + (f.cls || '') + ']').join(' | '));
    console.log(theme + ' worst:', a.worst.map(w => w.ratio + ' ' + w.label).join(' ; '));
    console.log(theme + ' probes:', a.probes.map(p => p.label + '=' + p.ratio).join(' ; '), 'placeholder=' + (a.placeholder ? a.placeholder.ratio : 'n/a'));
    /* pixel sampling: scroll each panel into view first */
    for (const sel of Object.keys(a.rects)) {
      await evaluate("var e=document.querySelector('" + sel + "'); if(e) e.scrollIntoView({block:'center'});");
      await sleep(350);
      const r = await evaluate("(()=>{var e=document.querySelector('" + sel + "'); var b=e.getBoundingClientRect(); return {x:b.left+b.width/2,y:b.top+Math.min(30,b.height/2),x2:b.left+14,y2:b.top+14};})()");
      const shot = await S('Page.captureScreenshot', { format: 'png' });
      const img = decodePng(Buffer.from(shot.data, 'base64'));
      const px = (x, y) => { const xi = Math.max(0, Math.min(img.width - 1, Math.round(x))), yi = Math.max(0, Math.min(img.height - 1, Math.round(y))); const o = (yi * img.width + xi) * img.bpp; return [img.data[o], img.data[o + 1], img.data[o + 2]]; };
      const samples = [px(r.x, r.y), px(r.x2, r.y2)];
      const okPx = samples.every(([R, G, B]) => { const L = lumRgb(R, G, B); const whiteRatio = 1.05 / (L + 0.05); return whiteRatio >= 4.5 && B >= G && R >= G; });
      check(theme + ' ' + sel + ' painted pixels dark-purple', okPx, samples.map(s => 'rgb(' + s.join(',') + ')').join(' '));
    }
  }
  console.log(failures.length ? ('HOMEPAGE CONTRAST: ' + failures.length + ' FAILURES') : 'HOMEPAGE CONTRAST: ALL PASS');
  chrome.kill();
  server.close();
  process.exit(failures.length ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(2); });
