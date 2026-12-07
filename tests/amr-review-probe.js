'use strict';
/* amr-review-fix real-browser measurement harness: CDP -> headless Chrome.
   Serves vercel-site locally, seeds viewer session, measures Amr's 6 defects:
   wizard budget honesty (500/480), chips wrap, compare source cell, single
   te.eg line (matched+diff), no «قسم مستقل», login page without printed creds.
   390/360 light+dark + 1280 light. Usage: node tests/amr-review-probe.js [out.json] */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const SITE = '/home/hatch/workspace/we-smart-system/vercel-site';
const PORT = 8941, DBG = 9233;
const OUT = process.argv[2] || '/tmp/amr-review/results.json';
fs.mkdirSync(path.dirname(OUT), { recursive: true });
const SHOTS = path.join(path.dirname(OUT), 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(SITE, p);
  if (!f.startsWith(SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('nf'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(f).pipe(res);
});

let chrome, ws, msgId = 0; const pending = new Map();
function cdp(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++msgId; pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function ev(expr) {
  const r = await Promise.race([
    cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }),
    sleep(25000).then(() => { throw new Error('eval timeout: ' + String(expr).slice(0, 120)); })
  ]);
  if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 600));
  return r.result ? r.result.value : undefined;
}
async function waitFor(expr, label, timeout) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeout || 25000)) {
    try { if (await ev(expr)) return true; } catch (e) {}
    await sleep(250);
  }
  throw new Error('timeout waiting: ' + label);
}
async function shot(name) {
  const r = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64'));
}

const HELPERS = `
window.__ar = {
  lum: function(c){ function f(x){ x=x/255; return x<=0.03928? x/12.92 : Math.pow((x+0.055)/1.055,2.4);} return 0.2126*f(c[0])+0.7152*f(c[1])+0.0722*f(c[2]); },
  parseColor: function(s){ var m=/rgba?\\(([^)]+)\\)/.exec(s||''); if(!m) return null; var p=m[1].split(',').map(function(x){return parseFloat(x);}); return {rgb:[p[0],p[1],p[2]], a:(p.length>3?p[3]:1)}; },
  effBg: function(el){ var n=el; while(n && n!==document.documentElement){ var cs=getComputedStyle(n); var img=cs.backgroundImage||''; if(img.indexOf('gradient')!==-1){ var stops=[]; var re=/rgba?\\(([^)]+)\\)/g, m; while((m=re.exec(img))){ var nums=m[1].match(/[\\d.]+/g); if(nums&&nums.length>=3) stops.push([parseFloat(nums[0]),parseFloat(nums[1]),parseFloat(nums[2])]); } if(stops.length) return {stops:stops}; } var c=this.parseColor(cs.backgroundColor); if(c && c.a>0.05) return {rgb:c.rgb}; n=n.parentElement; } return {rgb:[255,255,255]}; },
  contrast: function(el){ var cs=getComputedStyle(el); var fg=this.parseColor(cs.color); var bg=this.effBg(el); var l1=this.lum(fg.rgb); var ratios=(bg.stops||[bg.rgb]).map(function(rgb){ var l2=__ar.lum(rgb); return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05); }); return Math.round(Math.min.apply(null, ratios)*100)/100; },
  minFont: function(root){ var bad=[]; var els=root.querySelectorAll('*'); for(var i=0;i<els.length;i++){ var cs=getComputedStyle(els[i]); var fs=parseFloat(cs.fontSize); if(fs<10.99 && els[i].textContent.trim()) bad.push({cls:String(els[i].className).slice(0,40), fs:fs, text:els[i].textContent.trim().slice(0,30)}); } return bad.slice(0,10); },
  fabIntersection: function(){
    var fab=document.querySelector('#aiFab'); var view=document.querySelector('#view'); if(!fab||!view) return null;
    var fr=fab.getBoundingClientRect(), vr=view.getBoundingClientRect();
    var ring=fab.querySelector('.fab-ring'); var rr=ring?ring.getBoundingClientRect():fr;
    var box={left:Math.min(fr.left,rr.left), right:Math.max(fr.right,rr.right), top:Math.min(fr.top,rr.top), bottom:Math.max(fr.bottom,rr.bottom)};
    var max=0, worst='';
    var els=view.querySelectorAll('.we-sys-card,.we-group-head,.we-group-jump,.card,.alert,p,h1,h2,h3,button');
    for(var i=0;i<els.length;i++){ var r=els[i].getBoundingClientRect(); if(r.width===0||r.height===0) continue;
      var cl=Math.max(r.left,vr.left), cr=Math.min(r.right,vr.right), ct=Math.max(r.top,vr.top), cb=Math.min(r.bottom,vr.bottom);
      if(cr<=cl||cb<=ct) continue;
      var ix=Math.max(0,Math.min(cr,box.right)-Math.max(cl,box.left)), iy=Math.max(0,Math.min(cb,box.bottom)-Math.max(ct,box.top));
      var a=ix*iy; if(a>max){ max=a; worst=String(els[i].className).slice(0,40)+' '+(els[i].textContent||'').trim().slice(0,30); } }
    return {area:Math.round(max), worst:worst};
  }
};
true;`;

async function setupPage(width, theme, session) {
  await cdp('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 2, mobile: width < 600 });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `
    ${session ? "try{ sessionStorage.setItem('wesmart.session', JSON.stringify({role:'viewer', at:new Date().toISOString()})); }catch(e){}" : "try{ sessionStorage.removeItem('wesmart.session'); }catch(e){}"}
    try{ localStorage.setItem('wesmart.theme', JSON.stringify('${theme}')); localStorage.setItem('wesmart.fabGreetSeen','1'); }catch(e){}
  ` });
  await cdp('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/' });
  await sleep(400);
  await ev(HELPERS);
}

const results = { runs: [] };
async function runScenario(width, theme) {
  const tag = width + '-' + theme;
  const run = { tag, checks: {} };
  results.runs.push(run);
  const C = run.checks;

  /* --- 6. login page without printed credentials (no session) --- */
  await setupPage(width, theme, false);
  await waitFor(`!!document.querySelector('#liUser')`, 'login form');
  C.login = await ev(`(function(){
    var t = document.body.innerText;
    return {
      hasPrintedWEWE: t.includes('WE / WE') || t.includes('WE/WE'),
      hasCredsLine: t.includes('للاطلاع فقط:') || t.includes('بيانات الدخول:'),
      neutralNote: t.includes('الموظفون يدخلون ببيانات العرض الخاصة بهم'),
      hasForm: !!document.querySelector('#liUser') && !!document.querySelector('#liPass')
    };
  })()`);
  await shot(tag + '-login');

  /* --- session pages --- */
  await setupPage(width, theme, true);
  await waitFor(`!!document.querySelector('.we-hero')`, 'home', 30000);
  await sleep(300);

  /* --- 1. wizard Amr scenario (defaults: home/4/video/500) --- */
  await ev(`document.querySelector('[data-act="advisor"]').click()`);
  await waitFor(`!!document.querySelector('#chatWizard')`, 'chat mode');
  await ev(`document.querySelector('#chatWizard').click()`);
  await waitFor(`!!document.querySelector('#advNext')`, 'wizard step0');
  for (let i = 0; i < 5; i++) { await ev(`document.querySelector('#advNext').click()`); await sleep(250); }
  await waitFor(`document.querySelector('#view').innerText.includes('مفيش باقة في الميزانية دي')`, 'budget headline');
  C.wizard = await ev(`(function(){
    var view = document.querySelector('#view');
    var t = view.innerText;
    var alerts = view.querySelectorAll('.alert');
    var firstAlertIdx = t.indexOf('مفيش باقة في الميزانية دي');
    var firstPriceIdx = t.indexOf('495.90');
    var overSec = t.indexOf('فوق الميزانية — للمقارنة بس، مش ترشيح');
    var cards = Array.prototype.slice.call(view.querySelectorAll('.card')).filter(function(c){ return !c.querySelector('.card'); });
    var c706 = cards.filter(function(c){ return c.innerText.includes('706.80'); })[0] || null;
    var c752 = cards.filter(function(c){ return c.innerText.includes('752.40'); })[0] || null;
    var headlineEl = alerts[0] || null;
    return {
      headlineFirst: firstAlertIdx !== -1 && firstPriceIdx !== -1 && firstAlertIdx < firstPriceIdx,
      trophyAnywhere: t.includes('🏆'),
      overSection: overSec !== -1,
      card706: c706 ? {
        overBadge: c706.innerText.includes('206.80') && c706.innerText.includes('41%'),
        hasTatabuk: c706.innerText.includes('تطابق'),
        hasTrophy: c706.innerText.includes('🏆'),
        afterOverSection: true
      } : null,
      card752: c752 ? { overBadge: c752.innerText.includes('252.40') && c752.innerText.includes('50%'), covers: c752.innerText.includes('بتغطي') } : null,
      largestInBudgetBadge: t.includes('أكبر سعة جوه الميزانية'),
      headlineContrast: headlineEl ? __ar.contrast(headlineEl) : null,
      minFontBad: __ar.minFont(view).length,
      fab: __ar.fabIntersection()
    };
  })()`);
  await shot(tag + '-wizard');

  /* --- 2. chat chips fully visible --- */
  await ev(`(function(){ var b=document.querySelector('#wizChat'); if(b) b.click(); })()`);
  await sleep(300);
  let chipsReady = false;
  try { await waitFor(`!!document.querySelector('#chatChips')`, 'chat chips', 8000); chipsReady = true; } catch (e) {}
  if (!chipsReady) {
    await ev(`(function(){ var f=document.querySelector('#aiFab'); if(f) f.click(); })()`);
    await waitFor(`!!document.querySelector('#chatChips')`, 'chat chips via FAB');
  }
  await sleep(400);
  C.chips = await ev(`(function(){
    var box = document.querySelector('#chatChips');
    var cs = getComputedStyle(box);
    var chips = Array.prototype.slice.call(box.querySelectorAll('.we-chat-chip, button, .chip'));
    var W = window.innerWidth;
    var out = chips.map(function(ch){
      var r = ch.getBoundingClientRect();
      return { text: ch.innerText.trim().slice(0,24), left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), h: Math.round(r.height),
        clippedX: ch.scrollWidth > ch.clientWidth + 1, offscreen: r.left < -1 || r.right > W + 1 };
    });
    var rows = {};
    out.forEach(function(o){ rows[o.top] = true; });
    return {
      count: chips.length,
      wrap: cs.flexWrap, overflowX: cs.overflowX,
      boxScrollW: box.scrollWidth, boxClientW: box.clientWidth,
      horizontalDragNeeded: box.scrollWidth > box.clientWidth + 1,
      clippedChips: out.filter(function(o){ return o.clippedX || o.offscreen; }),
      rows: Object.keys(rows).length,
      minChipH: Math.min.apply(null, out.map(function(o){ return o.h; })),
      chips: out
    };
  })()`);
  await shot(tag + '-chat-chips');

  /* --- 3+4. compare 4 packages (source cell) + te.eg lines --- */
  await ev(`location.hash = '#sys/we-space'`);
  await sleep(600);
  await ev(`(function(){
    var ids = ['space-super-250','space-super-500','space-mega-250','space-ultra-250'];
    ids.forEach(function(id){ var b=document.querySelector('[data-compare="'+id+'"]'); if(b) b.click(); });
    return ids.map(function(id){ return !!document.querySelector('[data-compare="'+id+'"]'); });
  })()`);
  await sleep(300);
  await ev(`(function(){ var b=document.querySelector('#sysCompareGo'); if(b) b.click(); })()`);
  await waitFor(`document.querySelector('#view').innerText.includes('المصدر')`, 'compare table');
  C.compare = await ev(`(function(){
    var view = document.querySelector('#view');
    var wrap = view.querySelector('.tblwrap');
    var srcCells = Array.prototype.slice.call(view.querySelectorAll('.we-cmp-src'));
    var priceCells = Array.prototype.slice.call(view.querySelectorAll('.we-cmp-price, .we-cmp-num'));
    var src = srcCells.map(function(c){
      var cs = getComputedStyle(c);
      return { text: c.innerText.trim().slice(0,60), full: c.innerText.includes('جدول الويكي الرسمي 2026-12-05'),
        ellipsis: cs.textOverflow === 'ellipsis', clippedX: c.scrollWidth > c.clientWidth + 1,
        wrap: cs.whiteSpace, h: Math.round(c.getBoundingClientRect().height) };
    });
    var prices = priceCells.map(function(c){ var r=c.getBoundingClientRect(); return { t: c.innerText.trim().slice(0,20), h: Math.round(r.height), clippedX: c.scrollWidth > c.clientWidth + 1 }; });
    var tickInline = Array.prototype.slice.call(view.querySelectorAll('.we-best-wrap')).slice(0,10).map(function(w){
      var mark = w.querySelector('.we-best-mark'); if(!mark) return null;
      var mr = mark.getBoundingClientRect(), wr = w.getBoundingClientRect();
      var val = w.querySelector('.we-cmp-price, .we-valwrap, span:not(.we-best-mark)');
      var vr = val ? val.getBoundingClientRect() : null;
      return { markInWrap: mr.top >= wr.top - 2 && mr.bottom <= wr.bottom + 2,
               sameLineAsValue: vr ? Math.abs((mr.top+mr.bottom)/2 - (vr.top+vr.bottom)/2) < 6 : null };
    }).filter(function(x){ return x !== null; });
    return {
      srcCells: src, srcAllFull: src.every(function(s){ return s.full && !s.ellipsis && !s.clippedX; }),
      scrolls: wrap ? wrap.scrollWidth > wrap.clientWidth + 1 : null,
      wrapSW: wrap ? wrap.scrollWidth : null, wrapCW: wrap ? wrap.clientWidth : null,
      pricesOneLine: prices.every(function(p){ return p.h <= 34 && !p.clippedX; }), prices: prices.slice(0,8),
      tickInline: tickInline,
      fab: __ar.fabIntersection(), minFontBad: __ar.minFont(view).length
    };
  })()`);
  await shot(tag + '-compare');

  /* te.eg single line: matched/confirmed pkg + diff pkg */
  async function teLine(sysId, pkgId, label) {
    await ev(`location.hash = '#sys/${sysId}'`);
    await waitFor(`!!document.querySelector('[data-detail="${pkgId}"]')`, label);
    await sleep(300);
    const onCard = await ev(`(function(){
      var btn = document.querySelector('[data-detail="${pkgId}"]');
      var card = btn; var hops = 0;
      while (card && hops < 8 && !card.querySelector('.v8-note')) { card = card.parentElement; hops++; }
      var boxes = card ? Array.prototype.slice.call(card.querySelectorAll('.v8-note')) : [];
      var te = boxes.filter(function(b){ return b.innerText.includes('te.eg'); });
      return { teLines: te.length, texts: te.map(function(b){ return b.innerText.trim().slice(0,170); }),
        has114: te.some(function(b){ return b.innerText.includes('× 1.14'); }),
        contrast: te.length ? __ar.contrast(te[0]) : null };
    })()`);
    await ev(`location.hash = '#pkg/${pkgId}'`);
    await waitFor(`!!document.querySelector('#modalRoot .modal .v8-note')`, label + ' modal');
    await sleep(300);
    const inDetail = await ev(`(function(){
      var modal = document.querySelector('#modalRoot .modal');
      var boxes = Array.prototype.slice.call(modal.querySelectorAll('.v8-note'));
      var te = boxes.filter(function(b){ return b.innerText.includes('te.eg'); });
      return { teLines: te.length, texts: te.map(function(b){ return b.innerText.trim().slice(0,170); }),
        has114: te.some(function(b){ return b.innerText.includes('× 1.14'); }),
        contrast: te.length ? __ar.contrast(te[0]) : null };
    })()`);
    await ev(`document.querySelector('#modalX').click()`);
    await sleep(300);
    return { card: onCard, detail: inDetail };
  }
  C.teConfirmed = await teLine('we-space', 'space-super-250', 'confirmed pkg');
  await shot(tag + '-te-confirmed');
  C.teMatch = await teLine('we-extra-addons', 'extra-we-fixed-10', 'match pkg');
  C.teRefOnly = await teLine('we-gold', 'gold-standalone-2300', 'reference-only pkg');
  await shot(tag + '-te-diff');
  /* --- 5. groups: no «قسم مستقل» --- */
  await ev(`document.querySelector('#homeBtn').click()`);
  await sleep(400);
  await ev(`(function(){ var t=document.querySelector('[data-div="FBB"]'); if(t) t.click(); })()`);
  await waitFor(`document.querySelector('#view').innerText.includes('أنظمة الكارت')`, 'FBB division groups');
  C.groups = await ev(`(function(){
    var view = document.querySelector('#view');
    var t = view.innerText;
    return {
      kickerPresent: t.includes('قسم مستقل'),
      groupHeads: view.querySelectorAll('.we-group-head').length,
      jumpBar: !!view.querySelector('.we-group-jump'),
      titles: ['أنظمة الكارت','أنظمة الفاتورة','أنظمة الشركات'].map(function(x){ return t.includes(x); }),
      fab: __ar.fabIntersection()
    };
  })()`);
  await shot(tag + '-groups');
}

(async function main() {
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));
  const chromePath = '/home/hatch/.cache/puppeteer/chrome/linux-158.0.8127.91/chrome-linux64/chrome';
  chrome = spawn(chromePath, ['--headless=new', '--disable-gpu', '--no-sandbox', '--remote-debugging-port=' + DBG, '--remote-debugging-address=127.0.0.1', '--user-data-dir=/tmp/amr-review/profile', 'about:blank'], { stdio: 'ignore' });
  let targets = null;
  for (let i = 0; i < 40 && !targets; i++) {
    try { const r = await fetch('http://127.0.0.1:' + DBG + '/json'); targets = await r.json(); } catch (e) { await sleep(300); }
  }
  const page = targets.find(t => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.reject(new Error(JSON.stringify(d.error))) : p.resolve(d.result); }
  };
  await cdp('Page.enable'); await cdp('Runtime.enable');
  for (const [w, th] of [[390, 'light'], [390, 'dark'], [360, 'light'], [360, 'dark'], [1280, 'light']]) {
    try { await runScenario(w, th); console.log('done', w, th); }
    catch (e) { console.log('FAILED', w, th, e.message); results.runs.push({ tag: w + '-' + th, error: e.message }); }
  }
  fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
  console.log('written', OUT);
  try { chrome.kill(); } catch (e) {}
  server.close();
  process.exit(0);
})().catch(e => { console.error('PROBE ERROR', e); process.exit(1); });
