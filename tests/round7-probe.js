'use strict';
/* Round-7 real-browser measurement harness: CDP -> headless Chrome (real layout engine).
   Serves vercel-site locally, seeds viewer session, drives the app via DOM clicks,
   measures computed styles + geometry. Usage: node run.js [out.json] */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const SITE = '/home/hatch/workspace/we-smart-system/vercel-site';
const PORT = 8931, DBG = 9223;
const OUT = process.argv[2] || '/tmp/r7/results.json';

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
    sleep(20000).then(() => { throw new Error('eval timeout: ' + String(expr).slice(0, 120)); })
  ]);
  if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 500));
  return r.result ? r.result.value : undefined;
}
async function waitFor(expr, label, timeout) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeout || 20000)) {
    try { if (await ev(expr)) return true; } catch (e) {}
    await sleep(250);
  }
  throw new Error('timeout waiting: ' + label);
}

/* in-page helpers (stringified into the page) */
const HELPERS = `
window.__r7 = {
  lum: function(c){ function f(x){ x=x/255; return x<=0.03928? x/12.92 : Math.pow((x+0.055)/1.055,2.4);} return 0.2126*f(c[0])+0.7152*f(c[1])+0.0722*f(c[2]); },
  parseColor: function(s){ var m=/rgba?\\(([^)]+)\\)/.exec(s||''); if(!m) return null; var p=m[1].split(',').map(function(x){return parseFloat(x);}); return {rgb:[p[0],p[1],p[2]], a:(p.length>3?p[3]:1)}; },
  effBg: function(el){ var n=el; while(n && n!==document.documentElement){ var cs=getComputedStyle(n); var img=cs.backgroundImage||''; if(img.indexOf('gradient')!==-1){ var stops=[]; var re=/rgba?\\(([^)]+)\\)/g, m; while((m=re.exec(img))){ var nums=m[1].match(/[\\d.]+/g); if(nums&&nums.length>=3) stops.push([parseFloat(nums[0]),parseFloat(nums[1]),parseFloat(nums[2])]); } if(stops.length) return {stops:stops, via:(n.className||n.tagName)+' gradient'}; } var c=this.parseColor(cs.backgroundColor); if(c && c.a>0.05) return {rgb:c.rgb, via:n.className||n.tagName}; n=n.parentElement; } return {rgb:[255,255,255], via:'canvas'}; },
  contrast: function(el){ var cs=getComputedStyle(el); var fg=this.parseColor(cs.color); var bg=this.effBg(el); var l1=this.lum(fg.rgb); var ratios=(bg.stops||[bg.rgb]).map(function(rgb){ var l2=__r7.lum(rgb); return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05); }); var ratio=Math.min.apply(null, ratios); return {ratio:Math.round(ratio*100)/100, color:cs.color, bg:(bg.stops? 'gradient['+bg.stops.map(function(x){return 'rgb('+x.join(',')+')';}).join(' ')+']' : 'rgb('+bg.rgb.join(',')+')'), bgVia:String(bg.via).slice(0,40), fontSize:parseFloat(cs.fontSize), fontWeight:cs.fontWeight}; },
  linesOf: function(el){ var r=document.createRange(); r.selectNodeContents(el); var rects=Array.prototype.slice.call(r.getClientRects()).filter(function(x){return x.width>0&&x.height>0;}); rects.sort(function(a,b){return a.top-b.top;}); var lines=0, bottom=-1e9; rects.forEach(function(x){ if(x.top>=bottom-2){ lines++; bottom=x.bottom; } else if(x.bottom>bottom) bottom=x.bottom; }); return lines; },
  wordSplits: function(el){
    var splits=[]; var walker=document.createTreeWalker(el, NodeFilter.SHOW_TEXT); var node;
    while((node=walker.nextNode())){
      var txt=node.nodeValue; if(!txt.trim()) continue;
      var re=/\\S+/g, m;
      while((m=re.exec(txt))){
        var r=document.createRange(); r.setStart(node, m.index); r.setEnd(node, m.index+m[0].length);
        var rects=Array.prototype.slice.call(r.getClientRects()).filter(function(x){return x.width>0;});
        rects.sort(function(a,b){return a.top-b.top;}); var wl=0, wb=-1e9; rects.forEach(function(x){ if(x.top>=wb-2){ wl++; wb=x.bottom; } else if(x.bottom>wb) wb=x.bottom; });
        if(wl>1) splits.push(m[0]);
      }
    }
    return splits;
  },
  minFont: function(root){ var bad=[]; var els=root.querySelectorAll('*'); for(var i=0;i<els.length;i++){ var cs=getComputedStyle(els[i]); var fs=parseFloat(cs.fontSize); if(fs<10.99 && els[i].textContent.trim()) bad.push({tag:els[i].tagName, cls:String(els[i].className).slice(0,40), fs:fs, text:els[i].textContent.trim().slice(0,30)}); } return bad.slice(0,12); },
  touchBad: function(root){ var bad=[]; var els=root.querySelectorAll('a,button,[role="button"],input,select,textarea'); for(var i=0;i<els.length;i++){ var el=els[i]; var r=el.getBoundingClientRect(); if(r.width===0&&r.height===0) continue; var cs=getComputedStyle(el); if(cs.display==='none'||cs.visibility==='hidden') continue; if(r.height<43.5) bad.push({tag:el.tagName, cls:String(el.className).slice(0,50), h:Math.round(r.height*10)/10, w:Math.round(r.width*10)/10, text:(el.textContent||el.value||'').trim().slice(0,40), type:el.getAttribute('type')||''}); } return bad; }
};
true;`;

async function setupPage(width, theme) {
  await cdp('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 2, mobile: true });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `
    try{ sessionStorage.setItem('wesmart.session', JSON.stringify({role:'viewer', at:new Date().toISOString()})); }catch(e){}
    try{ localStorage.setItem('wesmart.theme', JSON.stringify('${theme}')); localStorage.setItem('wesmart.fabGreetSeen','1'); }catch(e){}
  `});
  await cdp('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
  await waitFor(`!!document.querySelector('.we-div-tile')`, 'home tiles');
  await ev(`(async()=>{ try{ await document.fonts.ready; }catch(e){} return document.fonts ? document.fonts.status : 'n/a'; })()`);
  await ev(HELPERS);
  await sleep(300);
}
async function click(sel) {
  const ok = await ev(`(()=>{ var el=document.querySelector(${JSON.stringify(sel)}); if(!el) return false; el.scrollIntoView({block:'center'}); el.click(); return true; })()`);
  if (!ok) throw new Error('click target missing: ' + sel);
  await sleep(350);
}
async function goHash(h) {
  await ev(`location.hash = ${JSON.stringify(h)}; true`);
  await sleep(500);
}

const results = { engine: 'Chrome 158.0.8127.91 headless via CDP (puppeteer-cached build ~/.cache/puppeteer/chrome; /opt/meta-chromium build blocks loopback navigations with ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS)', runs: {} };

async function coachHeroMeasure() {
  return ev(`(()=>{
    var hero=document.querySelector('.coach-hero'); if(!hero) return {found:false};
    var h3=hero.querySelector('h3'), p=hero.querySelector('p');
    var btns=hero.querySelectorAll('.btn');
    var out={found:true, heroBg:getComputedStyle(hero).backgroundColor, heroImg:getComputedStyle(hero).backgroundImage.slice(0,60)};
    out.title=__r7.contrast(h3); out.body=__r7.contrast(p);
    out.buttons=Array.prototype.map.call(btns,function(b){ var c=__r7.contrast(b); c.text=b.textContent.trim(); return c; });
    return out;
  })()`);
}

async function compareMeasure(label) {
  return ev(`(()=>{
    var wrap=document.querySelector('.cmp-card .tblwrap'); var tbl=document.querySelector('.we-compare');
    if(!wrap||!tbl) return {found:false};
    var out={found:true, label:${JSON.stringify(label)}, scrollWidth:wrap.scrollWidth, clientWidth:wrap.clientWidth, tableW:Math.round(tbl.getBoundingClientRect().width)};
    var cells=tbl.querySelectorAll('td,th');
    out.cellWidths=[]; var firstRow=tbl.rows[0]; for(var i=0;i<firstRow.cells.length;i++) out.cellWidths.push(Math.round(firstRow.cells[i].getBoundingClientRect().width*10)/10);
    out.wordSplits=[]; out.multilineData=0; out.multilineAll=0; out.multilineDetail=[];
    var tds=tbl.querySelectorAll('td');
    tds.forEach(function(td,idx){ var sp=__r7.wordSplits(td); if(sp.length) out.wordSplits.push({cell:idx, words:sp.slice(0,4), text:td.textContent.trim().slice(0,40)}); var L=__r7.linesOf(td); if(L>1){ out.multilineData++; out.multilineDetail.push({cell:idx, lines:L, row:td.parentElement.cells[0].textContent.trim(), text:td.textContent.trim().slice(0,40)}); } });
    var ths=tbl.querySelectorAll('th'); ths.forEach(function(th){ var sp=__r7.wordSplits(th); if(sp.length) out.wordSplits.push({cell:'th', words:sp.slice(0,4), text:th.textContent.trim().slice(0,40)}); if(__r7.linesOf(th)>1) out.multilineAll++; });
    out.multilineAll+=out.multilineData;
    out.splitPrices=0; out.priceDetail=[];
    tbl.querySelectorAll('.we-moneyline').forEach(function(ml){ var r=document.createRange(); r.selectNodeContents(ml); var rects=Array.prototype.slice.call(r.getClientRects()).filter(function(x){return x.width>0;}); rects.sort(function(a,b){return a.top-b.top;}); var pl=0, pb=-1e9; rects.forEach(function(x){ if(x.top>=pb-2){ pl++; pb=x.bottom; } else if(x.bottom>pb) pb=x.bottom; }); if(pl>1){ out.splitPrices++; out.priceDetail.push(ml.textContent.trim()); } });
    out.detachedCheck=0; out.checkDetail=[];
    tbl.querySelectorAll('td.we-best').forEach(function(td){ var mark=td.querySelector('.we-best-mark'); if(!mark) return; var mr=mark.getBoundingClientRect(); var val=mark.nextElementSibling||mark.nextSibling; var vr=null; if(val){ var r=document.createRange(); if(val.nodeType===3){ r.selectNode(val); } else { r.selectNodeContents(val); } var rects=Array.prototype.slice.call(r.getClientRects()).filter(function(x){return x.width>0;}); if(rects.length) vr=rects[0]; } if(!vr){ out.detachedCheck++; out.checkDetail.push({text:td.textContent.trim().slice(0,30), why:'no value rect'}); return; } var overlapY = Math.min(mr.bottom, vr.bottom)-Math.max(mr.top, vr.top); if(overlapY<=0){ out.detachedCheck++; out.checkDetail.push({text:td.textContent.trim().slice(0,30), markTop:Math.round(mr.top), valTop:Math.round(vr.top)}); } });
    out.minFonts=__r7.minFont(tbl);
    var cs=getComputedStyle(tbl.querySelector('td'));
    out.cellWrap={overflowWrap:cs.overflowWrap, wordBreak:cs.wordBreak};
    /* sticky: scroll to far end (RTL: negative scrollLeft in Chrome) */
    wrap.scrollLeft = -wrap.scrollWidth; 
    return new Promise(function(res){ setTimeout(function(){ try {
      var lab=tbl.rows[1].cells[0]; var lr=lab.getBoundingClientRect(); var wr=wrap.getBoundingClientRect();
      var cx=lr.left+lr.width/2, cy=Math.min(lr.top+lr.height/2, wr.bottom-5);
      var hit=document.elementFromPoint(cx, Math.max(cy, wr.top+5));
      out.sticky={scrollLeft:wrap.scrollLeft, labelLeft:Math.round(lr.left), labelRight:Math.round(lr.right), wrapLeft:Math.round(wr.left), wrapRight:Math.round(wr.right), labelVisible:(lr.left>=wr.left-1&&lr.right<=wr.right+1&&lr.width>10), hitIsLabel: !!(hit && (hit===lab||lab.contains(hit))), labelBg:getComputedStyle(lab).backgroundColor, labelPos:getComputedStyle(lab).position, labelZ:getComputedStyle(lab).zIndex};
      wrap.scrollLeft=0;
      } catch(e){ out.stickyError=String(e).slice(0,200); }
      res(out);
    }, 120); });
  })()`);
}

async function buildCompare(sysId, pkgIds) {
  await goHash('#sys/' + sysId);
  await waitFor(`!!document.querySelector('[data-compare="${pkgIds[0]}"]')`, 'pkg cards ' + sysId);
  /* compareSet persists across builds: clear it via the compare view, then select */
  await click('#sysCompareGo');
  await sleep(500);
  for (let i = 0; i < 8; i++) {
    const acted = await ev(`(()=>{ var rm=document.querySelector('[data-rm]'); if(rm){ rm.click(); return 'rm'; } var sel=document.querySelectorAll('[data-compare]'); for(var j=0;j<sel.length;j++){ if(sel[j].textContent.includes('في المقارنة')){ sel[j].click(); return 'cmp'; } } return ''; })()`);
    if (!acted) break;
    await sleep(250);
  }
  await goHash('#sys/' + sysId);
  await waitFor(`!!document.querySelector('[data-compare="${pkgIds[0]}"]')`, 'pkg cards again ' + sysId);
  for (const id of pkgIds) {
    const sel = await ev(`(()=>{ var b=document.querySelector('[data-compare="${id}"]'); return b ? b.textContent.includes('في المقارنة') : false; })()`);
    if (!sel) await click(`[data-compare="${id}"]`);
  }
  console.log('  buildCompare', sysId, pkgIds.join(','), 'goBtn:', await ev(`(document.querySelector('#sysCompareGo')||{}).textContent || 'missing'`));
  await click('#sysCompareGo');
  await sleep(800);
  console.log('  after go:', await ev(`document.querySelector('#view').innerText.slice(0,80).replace(/\\n/g,' | ')`));
  await waitFor(`!!document.querySelector('.we-compare')`, 'compare table');
  await sleep(200);
}

async function runCombo(width, theme) {
  const key = width + '-' + theme;
  const R = {};
  const log=(m)=>console.log('['+key+']',m);
  await setupPage(width, theme); log('setup done');
  R.fonts = await ev(`document.fonts ? document.fonts.status : 'n/a'`);
  R.fontCheck = await ev(`(()=>{ var c=document.createElement('canvas').getContext('2d'); c.font='16px Alexandria'; var a=c.measureText('WE Space 300').width; c.font='16px sans-serif'; var b=c.measureText('WE Space 300').width; return {alexandria:Math.round(a*10)/10, sans:Math.round(b*10)/10, loaded: Math.abs(a-b)>0.5}; })()`);
  /* home: coach hero + FAB/content geometry */
  R.coachHeroHome = await coachHeroMeasure(); log('hero done');
  R.homeExtra = await ev(`(()=>{
    var chips=document.querySelectorAll('.we-hero-chips .chip'); var vis=0, maxR=0;
    chips.forEach(function(c){ var r=c.getBoundingClientRect(); if(r.width>0&&r.left>=-1&&r.right<=innerWidth+1) vis++; if(r.right>maxR) maxR=r.right; });
    var navLbl=document.querySelector('nav.bottomnav button .navlbl');
    var monthI=document.querySelector('input[type="month"]');
    return {heroChips:chips.length, heroChipsVisible:vis, heroChipsWrap:document.querySelector('.we-hero-chips')?getComputedStyle(document.querySelector('.we-hero-chips')).flexWrap:'', navLabelFont:navLbl?parseFloat(getComputedStyle(navLbl).fontSize):null, monthOnHome:!!monthI};
  })()`);
  R.homeGeom = await ev(`(()=>{
    var view=document.querySelector('#view'); var fab=document.querySelector('#aiFab'); var nav=document.querySelector('nav.bottomnav');
    var vr=view.getBoundingClientRect(); var fr=fab?fab.getBoundingClientRect():null; var nr=nav.getBoundingClientRect();
    var card=view.querySelector('.card,.hero3,.we-sec');
    var ix=0; if(fr){ var ox=Math.max(0, Math.min(fr.right,vr.right)-Math.max(fr.left,vr.left)); var oy=Math.max(0, Math.min(fr.bottom,vr.bottom)-Math.max(fr.top,vr.top)); ix=Math.round(ox*oy); }
    return {viewW:Math.round(vr.width), viewClientW:view.clientWidth, viewBottom:Math.round(vr.bottom), fabTop:fr?Math.round(fr.top):null, fabVisibleIntersection:ix, navTop:Math.round(nr.top), firstCardW:card?Math.round(card.getBoundingClientRect().width):null, padLeft:getComputedStyle(view).paddingLeft, padRight:getComputedStyle(view).paddingRight, minFonts:__r7.minFont(view).length, dir:document.documentElement.dir||getComputedStyle(document.body).direction};
  })()`);
  /* divisions */
  R.divisions = {}; log('divisions start');
  for (const dv of ['FV', 'FBB', 'Mobile', 'GEN', 'GF']) {
    if (dv === 'GF') {
      await ev(`(()=>{ var b=document.querySelector('#homeBtn'); if(b) b.click(); return true; })()`);
      await sleep(400);
    } else {
      await ev(`(()=>{ var n=document.querySelector('[data-nav="systems"]'); if(n) n.click(); return true; })()`);
      await sleep(400);
    }
    await ev(`(()=>{ var b=document.querySelector('[data-div="${dv}"]'); if(b){b.click(); return true;} return false; })()`);
    await sleep(450);
    R.divisions[dv] = await ev(`(()=>{
      var cards=document.querySelectorAll('.we-sys-card');
      var badge=document.querySelector('.we-div-summary .badge');
      var titles=Array.prototype.map.call(cards,function(c){ var h=c.querySelector('h3'); return h?h.textContent.trim():''; });
      var seen={}, dups=[]; titles.forEach(function(t){ if(seen[t]) dups.push(t); seen[t]=1; });
      return {headerText: badge?badge.textContent.trim():'', headerNum: badge?parseInt(badge.textContent,10):null, cards:cards.length, dupTitles:dups, titles:titles};
    })()`);
  }
  log('divisions done'); /* search zero + nonzero */
  await ev(`(()=>{ var n=document.querySelector('[data-nav="search"]'); if(n) n.click(); return true; })()`);
  await sleep(400);
  await ev(`(()=>{ var i=document.querySelector('#searchInput'); i.value='ززززززز'; document.querySelector('#searchBtn').click(); return true; })()`);
  await sleep(600);
  R.searchZero = await ev(`(()=>{ var box=document.querySelector('#searchResults'); var t=box?box.textContent:''; return {hasNoResults:t.includes('لا توجد نتائج'), hasOldEmpty:t.includes('مفيش نتائج'), hasApprox:t.includes('النتائج اللي تحت تقريبية'), hasDym:!!box.querySelector('#dymBtn'), chips:box.querySelectorAll('.chip').length, text:t.trim().slice(0,160)}; })()`);
  await ev(`(()=>{ var i=document.querySelector('#searchInput'); i.value='انترنت البيت'; document.querySelector('#searchBtn').click(); return true; })()`);
  await sleep(600);
  R.searchNonzero = await ev(`(()=>{ var box=document.querySelector('#searchResults'); var t=box?box.textContent:''; return {hasApprox:t.includes('النتائج اللي تحت تقريبية'), resultLine:(box.querySelector('.we-result-line')||{}).textContent||'', cards:box.querySelectorAll('.we-pkg,.pkg-card').length, minFonts:__r7.minFont(box).length}; })()`);
  R.searchWeak = null; R.searchApprox = null;
  for (const wq of ['نت سريع', 'انترنيت', 'باقه نت', 'زز انترنت', 'كود الغاء', 'نترو 9999', 'باقات الشركه', 'ززز نت', 'عروض النت', 'باقه رخيصه اوي']) {
    await ev(`(()=>{ var i=document.querySelector('#searchInput'); i.value=${JSON.stringify(wq)}; document.querySelector('#searchBtn').click(); return true; })()`);
    await sleep(550);
    const w = await ev(`(()=>{ var box=document.querySelector('#searchResults'); var t=box?box.textContent:''; return {q:${JSON.stringify(wq)}, hasApprox:t.includes('النتائج اللي تحت تقريبية'), hasDym:t.includes('هل تقصد'), resultLine:(box.querySelector('.we-result-line')||{}).textContent||'', text:t.trim().slice(0,120)}; })()`);
    if (!R.searchWeak) R.searchWeak = w;
    if (w.hasDym && w.resultLine && !R.searchWeak.hasDym) R.searchWeak = w;
    if (w.hasApprox && w.resultLine) { R.searchApprox = w; break; }
  }
  log('search done'); /* compare sets */
  R.compare = {};
  await buildCompare('we-space', ['space-super-250', 'space-super-300']);
  R.compare.n2space = await compareMeasure('n2 space 250/300');
  await buildCompare('we-space', ['space-super-200', 'space-super-250', 'space-super-300']);
  R.compare.n3space = await compareMeasure('n3 space');
  await buildCompare('we-space', ['space-super-200', 'space-super-250', 'space-super-300', 'space-ultra-500']);
  R.compare.n4space = await compareMeasure('n4 space');
  await buildCompare('we-gold', ['gold-home-300', 'gold-home-600']);
  R.compare.n2gold = await compareMeasure('n2 gold 300/600');
  await buildCompare('we-gold', ['gold-home-300', 'gold-home-600', 'gold-home-890', 'gold-home-1200']);
  R.compare.n4gold = await compareMeasure('n4 gold');
  await buildCompare('we-ardy-home', ['ardy-50-m', 'ardy-80-m']);
  R.compare.n2ardy = await compareMeasure('n2 ardy minutes');
  await buildCompare('we-air', ['airaddon-23', 'airaddon-69', 'airaddon-105']);
  R.compare.n3mb = await compareMeasure('n3 MB units');
  await buildCompare('we-space', ['space-a-super-3000', 'space-a-ultra-18000']);
  R.compare.n2annual = await compareMeasure('n2 annual long money');
  /* cross-system n4: space + gold + ardy + nitro */
  await goHash('#sys/we-space');
  await waitFor(`!!document.querySelector('[data-compare="space-super-250"]')`, 'space cards mix');
  await click('#sysCompareGo');
  await sleep(500);
  for (let i = 0; i < 8; i++) {
    const acted = await ev(`(()=>{ var rm=document.querySelector('[data-rm]'); if(rm){ rm.click(); return 'rm'; } var sel=document.querySelectorAll('[data-compare]'); for(var j=0;j<sel.length;j++){ if(sel[j].textContent.includes('في المقارنة')){ sel[j].click(); return 'cmp'; } } return ''; })()`);
    if (!acted) break;
    await sleep(250);
  }
  await goHash('#sys/we-space');
  await waitFor(`!!document.querySelector('[data-compare="space-super-250"]')`, 'space cards mix2');
  await click('[data-compare="space-super-250"]');
  await goHash('#sys/we-gold');
  await waitFor(`!!document.querySelector('[data-compare="gold-home-600"]')`, 'gold cards mix');
  await click('[data-compare="gold-home-600"]');
  await goHash('#sys/we-ardy-home');
  await waitFor(`!!document.querySelector('[data-compare="ardy-80-m"]')`, 'ardy cards mix');
  await click('[data-compare="ardy-80-m"]');
  await goHash('#sys/nitro');
  await waitFor(`!!document.querySelector('[data-compare="nitro-29"]')`, 'nitro cards mix');
  await click('[data-compare="nitro-29"]');
  await click('#sysCompareGo');
  await waitFor(`!!document.querySelector('.we-compare')`, 'mix compare');
  R.compare.n4mix = await compareMeasure('n4 cross-system mix');
  R.compareExtra = await ev(`(()=>{
    var view=document.querySelector('#view'); var fab=document.querySelector('#aiFab');
    var vr=view.getBoundingClientRect(); var fr=fab.getBoundingClientRect();
    var ox=Math.max(0, Math.min(fr.right,vr.right)-Math.max(fr.left,vr.left)); var oy=Math.max(0, Math.min(fr.bottom,vr.bottom)-Math.max(fr.top,vr.top));
    return {fabVisibleIntersection:Math.round(ox*oy), touchBad:__r7.touchBad(view), viewClientW:view.clientWidth};
  })()`);
  log('compare done'); /* coach */
  await ev(`(()=>{ var n=document.querySelector('[data-nav="more"]'); if(n) n.click(); return true; })()`);
  await sleep(400);
  await ev(`(()=>{ var b=document.querySelector('[data-go="coach"]'); if(b){b.click(); return true;} var a=document.querySelector('[data-act="coach"]'); if(a){a.click(); return true;} return false; })()`);
  await sleep(500);
  R.coach = await ev(`(()=>{
    var chip=document.querySelector('[data-ccat="objections"]');
    var all=Array.prototype.map.call(document.querySelectorAll('[data-ccat]'),function(c){return {id:c.dataset.ccat, text:c.textContent.trim()};});
    return {found:!!chip, chipText:chip?chip.textContent.trim():'', all:all};
  })()`);
  R.coachHeroCoach = await coachHeroMeasure();
  R.coachExtra = await ev(`(()=>{ var v=document.querySelector('#view'); return {minFonts:__r7.minFont(v).length, touchBad:__r7.touchBad(v).length}; })()`);
  log('coach done'); /* WE Club + GF touch targets */
  R.touch = {};
  await goHash('#sys/we-club');
  await waitFor(`!!document.querySelector('.we-pkg')`, 'club pkgs');
  R.touch.weClub = await ev(`(()=>{ var bad=__r7.touchBad(document.body); var links=Array.prototype.map.call(document.querySelectorAll('a'),function(a){var r=a.getBoundingClientRect(); return {text:a.textContent.trim().slice(0,30), h:Math.round(r.height*10)/10, w:Math.round(r.width*10)/10, cls:String(a.className).slice(0,30)};}).filter(function(x){return x.text.includes('المصدر الرسمي')||x.text.includes('te.eg');}); return {bad:bad, officialLinks:links.slice(0,6)}; })()`);
  const gfIds = ['telephonet', 'indigo-open', 'indigo-cl', 'indigo-plus', 'indigo-home', 'new-kix', 'old-kix', 'old-control-kix', 'grandfather-control', 'tazbeet-old', 'ahlawy', 'system-12pt'];
  R.touch.gf = {};
  for (const gid of gfIds) {
    await goHash('#sys/' + gid);
    await sleep(450);
    R.touch.gf[gid] = await ev(`__r7.touchBad(document.body)`);
  }
  log('touch done'); /* system page codes table + te.eg links (we-space) */
  await goHash('#sys/we-space');
  await waitFor(`!!document.querySelector('.we-pkg')`, 'space pkgs');
  R.systemSpace = await ev(`(()=>{
    var teeg=Array.prototype.map.call(document.querySelectorAll('a[href*="te.eg"]'),function(a){ return {href:a.href.slice(0,60), text:a.textContent.trim().slice(0,30)}; });
    var trust=document.querySelector('.we-trust-label'); var tc=trust?__r7.contrast(trust):null;
    return {teeg:teeg.slice(0,3), trustContrast:tc, minFonts:__r7.minFont(document.querySelector('#view')).length};
  })()`);
  await goHash('#sys/super-kix');
  await waitFor(`document.querySelectorAll('.v8-codes [data-copycode]').length>=11 && document.querySelector('#view').innerText.includes('Super Kix')`, 'kix codes');
  R.systemCodes = await ev(`(()=>{
    var ct=document.querySelector('.card .v8-codes table'); var cr=ct.getBoundingClientRect(); var card=ct.closest('.card'); var cardR=card.getBoundingClientRect();
    var copyBtns=Array.prototype.map.call(card.querySelectorAll('[data-copycode]'),function(b){ var r=b.getBoundingClientRect(); return {text:b.textContent.trim(), w:Math.round(r.width), h:Math.round(r.height), inViewX:(r.left>=-1&&r.right<=innerWidth+1)}; });
    var ussd=document.querySelector('code.ussd'); var ur=ussd?ussd.getBoundingClientRect():null;
    return {tableW:Math.round(cr.width), cardW:Math.round(cardR.width), fits:(cr.left>=cardR.left-1&&cr.right<=cardR.right+1), copyCount:copyBtns.length, copyVisible:copyBtns.filter(function(x){return x.inViewX;}).length, copyMinH:copyBtns.length?Math.min.apply(null,copyBtns.map(function(x){return x.h;})):null, ussdW:ur?Math.round(ur.width):null};
  })()`);
  log('system done'); /* More + assistant */
  await ev(`(()=>{ var n=document.querySelector('[data-nav="more"]'); if(n) n.click(); return true; })()`);
  await sleep(400);
  R.more = await ev(`(()=>{ var v=document.querySelector('#view'); return {items:v.querySelectorAll('.we-more-item').length, minFonts:__r7.minFont(v).length, touchBad:__r7.touchBad(v).length}; })()`);
  await ev(`(()=>{ var n=document.querySelector('[data-nav="more"]'); if(n) n.click(); return true; })()`);
  await sleep(400);
  await ev(`(()=>{ var b=document.querySelector('[data-go="target"]'); if(b) b.click(); return true; })()`);
  await sleep(600);
  R.target = await ev(`(()=>{ var m=document.querySelector('input[type="month"]'); return {monthInput:!!m, monthH:m?Math.round(m.getBoundingClientRect().height):null, minFonts:__r7.minFont(document.querySelector('#view')).length}; })()`);
  await ev(`(()=>{ var n=document.querySelector('[data-nav="advisor"]'); if(n) n.click(); return true; })()`);
  await sleep(700);
  R.assistant = await ev(`(()=>{
    var chips=document.querySelectorAll('#chatChips .chip');
    var wrap=document.querySelector('#chatChips');
    var vis=0; chips.forEach(function(c){ var r=c.getBoundingClientRect(); if(r.height>0) vis++; });
    var v=document.querySelector('#view');
    return {chips:chips.length, chipsRendered:vis, wrapScrollW:wrap?wrap.scrollWidth:0, wrapClientW:wrap?wrap.clientWidth:0, wrapFlex:wrap?getComputedStyle(wrap).flexWrap:'', minFonts:__r7.minFont(v).length, hasInput:!!document.querySelector('#chatInput, .chat-inputrow input')};
  })()`);
  results.runs[key] = R;
  console.log('done', key);
}

(async () => {
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));
  chrome = spawn('/home/hatch/.cache/puppeteer/chrome/linux-158.0.8127.91/chrome-linux64/chrome', ['--headless=new', '--remote-debugging-port=' + DBG, '--no-sandbox', '--disable-gpu', '--user-data-dir=/tmp/r7/profile', '--window-size=420,900', 'about:blank'], { stdio: 'ignore' });
  let targets = null;
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${DBG}/json/list`); targets = await r.json(); if (targets && targets.length) break; } catch (e) {}
    await sleep(300);
  }
  const page = targets.find(t => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); if (d.error) p.reject(new Error(JSON.stringify(d.error))); else p.resolve(d.result); } };
  await cdp('Page.enable'); await cdp('Runtime.enable');
  const combos = process.argv[3] ? [process.argv[3].split(':')] : [[390, 'light'], [390, 'dark'], [360, 'light'], [360, 'dark']];
  for (const [w, t] of combos) await runCombo(parseInt(w, 10), t);
  fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
  console.log('wrote', OUT);
  ws.close(); chrome.kill(); server.close(); process.exit(0);
})().catch(e => { console.error('HARNESS FAIL', e); try { fs.writeFileSync(OUT, JSON.stringify(results, null, 1)); } catch (x) {} try { chrome.kill(); } catch (x) {} process.exit(1); });
