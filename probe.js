'use strict';
/* Phase 2 measurement harness: headless Chrome via CDP, real layout.
   Usage: node /tmp/phase2/probe.js <label>   (label: before | after)
   Writes /tmp/phase2/<label>.json and prints a summary. */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn, execSync } = require('child_process');

const ROOT = '/home/hatch/workspace/we-smart-system';
const SITE = path.join(ROOT, 'vercel-site');
const LABEL = process.argv[2] || 'before';
const PORT = 8941, DBG = 9231;
const OUT = '/tmp/phase2/' + LABEL + '.json';
fs.mkdirSync('/tmp/phase2', { recursive: true });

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
    sleep(30000).then(() => { throw new Error('eval timeout: ' + String(expr).slice(0, 140)); })
  ]);
  if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 700));
  return r.result ? r.result.value : undefined;
}
async function waitFor(expr, label, timeout) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeout || 20000)) {
    try { if (await ev(expr)) return true; } catch (e) {}
    await sleep(200);
  }
  throw new Error('timeout waiting: ' + label);
}
async function click(sel) {
  const ok = await ev(`(()=>{ var el=document.querySelector(${JSON.stringify(sel)}); if(!el) return false; el.scrollIntoView({block:'center'}); el.click(); return true; })()`);
  if (!ok) throw new Error('click target missing: ' + sel);
  await sleep(420);
}
async function clickNth(sel, n) {
  const ok = await ev(`(()=>{ var els=document.querySelectorAll(${JSON.stringify(sel)}); var el=els[${n}]; if(!el) return false; el.scrollIntoView({block:'center'}); el.click(); return true; })()`);
  if (!ok) throw new Error('clickNth missing: ' + sel + ' [' + n + ']');
  await sleep(420);
}
async function setVal(sel, val) {
  const ok = await ev(`(()=>{ var el=document.querySelector(${JSON.stringify(sel)}); if(!el) return false; el.focus(); el.value=${JSON.stringify(val)}; el.dispatchEvent(new Event('input',{bubbles:true})); return true; })()`);
  if (!ok) throw new Error('setVal missing: ' + sel);
  await sleep(250);
}

const HELPERS = `
window.__p2 = {
  lum: function(c){ function f(x){ x=x/255; return x<=0.03928? x/12.92 : Math.pow((x+0.055)/1.055,2.4);} return 0.2126*f(c[0])+0.7152*f(c[1])+0.0722*f(c[2]); },
  parseColor: function(s){ var m=/rgba?\\(([^)]+)\\)/.exec(s||''); if(!m) return null; var p=m[1].split(',').map(function(x){return parseFloat(x);}); return {rgb:[p[0],p[1],p[2]], a:(p.length>3?p[3]:1)}; },
  gradStops: function(img){ var stops=[]; var re=/rgba?\\(([^)]+)\\)/g, m; while((m=re.exec(img||''))){ var nums=m[1].match(/[\\d.]+/g); if(nums&&nums.length>=3) stops.push({rgb:[parseFloat(nums[0]),parseFloat(nums[1]),parseFloat(nums[2])], a:(nums.length>3?parseFloat(nums[3]):1)}); } return stops; },
  composite: function(fg, bg){ var a=fg.a; return [fg.rgb[0]*a+bg[0]*(1-a), fg.rgb[1]*a+bg[1]*(1-a), fg.rgb[2]*a+bg[2]*(1-a)]; },
  effBgList: function(el){
    /* collect background layers from element up to body, composite over body base */
    var layers=[]; var n=el;
    while(n && n!==document.documentElement){
      var cs=getComputedStyle(n);
      var img=cs.backgroundImage||'';
      if(img.indexOf('gradient')!==-1){ var st=this.gradStops(img); if(st.length){ layers.push({stops:st}); n=n.parentElement; continue; } }
      var c=this.parseColor(cs.backgroundColor);
      if(c && c.a>0.01){ layers.push({rgb:c.rgb, a:c.a}); if(c.a>=0.999) break; }
      n=n.parentElement;
    }
    var base=[255,255,255];
    var bcs=getComputedStyle(document.body); var bc=this.parseColor(bcs.backgroundColor);
    if(bc && bc.a>0.5) base=bc.rgb;
    var candidates=[base];
    for(var i=layers.length-1;i>=0;i--){
      var L=layers[i]; var next=[];
      candidates.forEach(function(bg){
        if(L.stops){ L.stops.forEach(function(s){ next.push(__p2.composite(s,bg)); }); }
        else next.push(__p2.composite(L,bg));
      });
      candidates=next;
      if(candidates.length>12) candidates=candidates.slice(0,12);
    }
    return candidates;
  },
  opacityChain: function(el){ var o=1; var n=el; while(n && n!==document.documentElement){ var v=parseFloat(getComputedStyle(n).opacity); if(!isNaN(v)) o*=v; n=n.parentElement; } return o; },
  contrast: function(el){
    var cs=getComputedStyle(el); var fg=this.parseColor(cs.color); if(!fg) return null;
    fg.a = fg.a * this.opacityChain(el);
    var bgs=this.effBgList(el);
    var ratios=bgs.map(function(bg){ var eff=__p2.composite(fg,bg); var l1=__p2.lum(eff), l2=__p2.lum(bg); return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05); });
    return Math.round(Math.min.apply(null,ratios)*100)/100;
  },
  ownText: function(el){ var t=''; for(var i=0;i<el.childNodes.length;i++){ var n=el.childNodes[i]; if(n.nodeType===3) t+=n.textContent; } return t.trim(); },
  visible: function(el){ var r=el.getBoundingClientRect(); if(r.width===0&&r.height===0) return false; var cs=getComputedStyle(el); if(cs.display==='none'||cs.visibility==='hidden') return false; return true; },
  sig: function(el){ var c=String(el.className&&el.className.baseVal!==undefined?el.className.baseVal:el.className||'').trim().split(/\\s+/).filter(Boolean).slice(0,3).join('.'); return el.tagName.toLowerCase()+(el.id?'#'+el.id:'')+(c?'.'+c:'')+(el.getAttribute&&el.getAttribute('type')?'[type='+el.getAttribute('type')+']':''); },
  txt: function(el){ return (el.textContent||'').replace(/\\s+/g,' ').trim().slice(0,36); },
  touchAudit: function(){
    var sel='button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [tabindex], label.btn, .coach-head';
    var els=[]; var seen=new Set();
    document.querySelectorAll(sel).forEach(function(el){ if(!seen.has(el)){ seen.add(el); els.push(el); } });
    var offenders=[], widthOff=[], all=[];
    els.forEach(function(el){
      if(el.getAttribute && el.getAttribute('tabindex')==='-1') return;
      if(!__p2.visible(el)) return;
      var r=el.getBoundingClientRect();
      var h=Math.round(r.height*10)/10, w=Math.round(r.width*10)/10;
      var effH=h, effNote='';
      var type=(el.getAttribute&&el.getAttribute('type'))||'';
      if(type==='checkbox'||type==='radio'){
        var lab=el.closest?el.closest('label'):null;
        if(lab){ var lr=lab.getBoundingClientRect(); effH=Math.round(lr.height*10)/10; effNote='label'; }
        else effNote='bare';
      }
      var effW=w;
      if(type==='checkbox'||type==='radio'){ var lab2=el.closest?el.closest('label'):null; if(lab2) effW=Math.round(lab2.getBoundingClientRect().width*10)/10; }
      var item={sig:__p2.sig(el), text:__p2.txt(el), h:h, w:w, effH:effH, effW:effW, effNote:effNote, aria:(el.getAttribute&&el.getAttribute('aria-label'))||'', title:(el.getAttribute&&el.getAttribute('title'))||''};
      all.push(item);
      if(effH<43.5) offenders.push(item);
      else if(effW<43.5) widthOff.push(item);
    });
    /* icon-only buttons without accessible name */
    var noName=[];
    els.forEach(function(el){
      if(!__p2.visible(el)) return;
      var t=(el.textContent||'').replace(/[\\s\\u{1F300}-\\u{1FAFF}\\u{2600}-\\u{27BF}]/gu,'').trim();
      var hasSvg=!!el.querySelector('svg');
      var name=((el.getAttribute&&el.getAttribute('aria-label'))||'').trim();
      if((hasSvg||t.length===0) && t.length===0 && !name && el.tagName!=='INPUT' && el.tagName!=='SELECT' && el.tagName!=='TEXTAREA') noName.push({sig:__p2.sig(el), text:__p2.txt(el), title:(el.getAttribute&&el.getAttribute('title'))||''});
    });
    return {total:all.length, offenders:offenders, widthOffenders:widthOff, noName:noName};
  },
  contrastAudit: function(){
    var offenders=[], wcagOff=[], disabledList=[], placeholders=[];
    var els=document.body.querySelectorAll('*');
    var checked=0;
    for(var i=0;i<els.length;i++){
      var el=els[i];
      var tag=el.tagName;
      if(tag==='SCRIPT'||tag==='STYLE'||tag==='LINK'||tag==='META'||tag==='BR'||tag==='HR') continue;
      if(el.closest && el.closest('[aria-hidden="true"]')) continue;
      if(el.namespaceURI && el.namespaceURI.indexOf('svg')!==-1) continue;
      var own=__p2.ownText(el);
      if(!own) continue;
      if(!/[\\p{L}\\p{N}]/u.test(own)) continue;
      if(!__p2.visible(el)) continue;
      if(__p2.opacityChain(el)<0.05) continue;
      var cs=getComputedStyle(el);
      var fs=parseFloat(cs.fontSize);
      var fw=cs.fontWeight==='bold'?700:(parseInt(cs.fontWeight,10)||400);
      var large=fs>=24||(fw>=700&&fs>=18.66);
      var ratio=__p2.contrast(el);
      if(ratio==null) continue;
      checked++;
      var dis=el.disabled===true||(el.getAttribute&&el.getAttribute('aria-disabled')==='true');
      var item={sig:__p2.sig(el), text:own.slice(0,36), ratio:ratio, fs:Math.round(fs*10)/10, fw:fw, large:large, color:cs.color};
      if(dis){ if(ratio<4.5) disabledList.push(item); continue; }
      if(ratio<4.5) offenders.push(item);
      if(ratio<(large?3:4.5)) wcagOff.push(item);
    }
    document.querySelectorAll('input[placeholder], textarea[placeholder]').forEach(function(el){
      if(!__p2.visible(el)) return;
      var pcs=getComputedStyle(el,'::placeholder'); var fg=__p2.parseColor(pcs.color); if(!fg) return;
      var bgs=__p2.effBgList(el);
      var ratios=bgs.map(function(bg){ var eff=__p2.composite(fg,bg); var l1=__p2.lum(eff), l2=__p2.lum(bg); return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05); });
      placeholders.push({sig:__p2.sig(el), ratio:Math.round(Math.min.apply(null,ratios)*100)/100, color:pcs.color});
    });
    offenders.sort(function(a,b){return a.ratio-b.ratio;});
    return {checked:checked, offenders:offenders.slice(0,220), offenderCount:offenders.length, wcagCount:wcagOff.length, disabled:disabledList, placeholders:placeholders};
  },
  overflowAudit: function(){
    var de=document.documentElement, view=document.querySelector('#view');
    var out={docSW:de.scrollWidth, docCW:de.clientWidth, viewSW:view?view.scrollWidth:null, viewCW:view?view.clientWidth:null,
      pageOverflow:(de.scrollWidth>de.clientWidth+1)||(view?view.scrollWidth>view.clientWidth+1:false), offenders:[], scrollers:[]};
    function inScroller(el){ var n=el.parentElement; while(n&&n!==document.body){ var cs=getComputedStyle(n); if((cs.overflowX==='auto'||cs.overflowX==='scroll')&&n.scrollWidth>n.clientWidth+1) return __p2.sig(n); n=n.parentElement; } return null; }
    var els=document.body.querySelectorAll('*');
    for(var i=0;i<els.length;i++){
      var el=els[i]; if(el.namespaceURI&&el.namespaceURI.indexOf('svg')!==-1) continue;
      var r=el.getBoundingClientRect(); if(r.width===0||r.height===0) continue;
      var cs=getComputedStyle(el); if(cs.display==='none'||cs.visibility==='hidden') continue;
      if(r.right>window.innerWidth+1||r.left<-1){
        var sc=inScroller(el);
        if(sc){ if(out.scrollers.indexOf(sc)===-1) out.scrollers.push(sc); continue; }
        if(el.id==='aiFab'||el.closest&&el.closest('#aiFab')) continue;
        out.offenders.push({sig:__p2.sig(el), text:__p2.txt(el), left:Math.round(r.left), right:Math.round(r.right), w:Math.round(r.width)});
        if(out.offenders.length>=18) break;
      }
    }
    return out;
  },
  fontAudit: function(){
    var bad=[], min=999;
    var els=document.body.querySelectorAll('*');
    for(var i=0;i<els.length;i++){ var el=els[i]; if(el.namespaceURI&&el.namespaceURI.indexOf('svg')!==-1) continue; var own=__p2.ownText(el); if(!own) continue; if(!__p2.visible(el)) continue; var fs=parseFloat(getComputedStyle(el).fontSize); if(fs<min) min=fs; if(fs<10.99) bad.push({sig:__p2.sig(el), fs:fs, text:own.slice(0,30)}); }
    return {min:min===999?null:Math.round(min*100)/100, bad:bad.slice(0,20), badCount:bad.length};
  },
  fabAudit: function(){
    var fab=document.querySelector('#aiFab'); var view=document.querySelector('#view');
    if(!fab||!view) return null;
    var cs=getComputedStyle(fab); if(cs.display==='none') return {visible:false};
    var fr=fab.getBoundingClientRect(), vr=view.getBoundingClientRect();
    var ring=fab.querySelector('.fab-ring'); var rr=ring?ring.getBoundingClientRect():fr;
    var box={left:Math.min(fr.left,rr.left), right:Math.max(fr.right,rr.right), top:Math.min(fr.top,rr.top), bottom:Math.max(fr.bottom,rr.bottom)};
    var max=0, worst='';
    var els=view.querySelectorAll('*');
    for(var i=0;i<els.length;i++){ var r=els[i].getBoundingClientRect(); if(r.width===0||r.height===0) continue;
      var cl=Math.max(r.left,vr.left), cr=Math.min(r.right,vr.right), ct=Math.max(r.top,vr.top), cb=Math.min(r.bottom,vr.bottom);
      if(cr<=cl||cb<=ct) continue;
      var ix=Math.max(0,Math.min(cr,box.right)-Math.max(cl,box.left)), iy=Math.max(0,Math.min(cb,box.bottom)-Math.max(ct,box.top));
      var a=ix*iy; if(a>max){ max=a; worst=__p2.sig(els[i])+' '+__p2.txt(els[i]); } }
    var cx=(fr.left+fr.right)/2, cy=(fr.top+fr.bottom)/2;
    var hit=document.elementFromPoint(cx,cy);
    var greet=document.querySelector('#fabGreet');
    var gInfo=null;
    if(greet&&greet.classList.contains('show')){ var gr=greet.getBoundingClientRect(); var range=document.createRange(); range.selectNodeContents(greet); var tops=[]; Array.prototype.forEach.call(range.getClientRects(),function(x){ if(x.width===0&&x.height===0) return; if(!tops.some(function(t){return Math.abs(t-x.top)<=2;})) tops.push(x.top); });
      var gmax=0; for(var j=0;j<els.length;j++){ var r2=els[j].getBoundingClientRect(); if(r2.width===0||r2.height===0) continue; var cl2=Math.max(r2.left,vr.left), cr2=Math.min(r2.right,vr.right), ct2=Math.max(r2.top,vr.top), cb2=Math.min(r2.bottom,vr.bottom); if(cr2<=cl2||cb2<=ct2) continue; var ix2=Math.max(0,Math.min(cr2,gr.right)-Math.max(cl2,gr.left)), iy2=Math.max(0,Math.min(cb2,gr.bottom)-Math.max(ct2,gr.top)); var a2=ix2*iy2; if(a2>gmax) gmax=a2; }
      gInfo={lines:tops.length, visibleIntersection:Math.round(gmax), w:Math.round(gr.width), h:Math.round(gr.height)}; }
    return {visible:true, fabW:Math.round(fr.width*10)/10, fabH:Math.round(fr.height*10)/10, inViewport:fr.left>=-1&&fr.right<=window.innerWidth+1&&fr.top>=-1&&fr.bottom<=window.innerHeight+1,
      hitIsFab:!!(hit&&(hit===fab||fab.contains(hit))), maxVisibleIntersection:Math.round(max), worst:worst, greet:gInfo};
  },
  headerAudit: function(){
    var h=document.querySelector('header.topbar'); if(!h) return null;
    var hr=h.getBoundingClientRect();
    var logo=h.querySelector('.logo'); var lines=0;
    if(logo){ var range=document.createRange(); range.selectNodeContents(logo); var tops=[]; Array.prototype.forEach.call(range.getClientRects(),function(x){ if(x.width===0&&x.height===0) return; if(!tops.some(function(t){return Math.abs(t-x.top)<=2;})) tops.push(x.top); }); lines=tops.length; }
    var btns=[]; h.querySelectorAll('.iconbtn').forEach(function(b){ var r=b.getBoundingClientRect(); btns.push({id:b.id, w:Math.round(r.width*10)/10, h:Math.round(r.height*10)/10, aria:b.getAttribute('aria-label')||'', title:b.getAttribute('title')||''}); });
    var view=document.querySelector('#view');
    var first=view&&view.firstElementChild?view.firstElementChild.getBoundingClientRect():null;
    return {headerH:Math.round(hr.height*10)/10, logoLines:lines, btns:btns, viewW:view?Math.round(view.getBoundingClientRect().width*10)/10:null, contentW:first?Math.round(first.width*10)/10:null};
  },
  navAudit: function(){
    var nav=document.querySelector('#bottomnav'); if(!nav) return null;
    var btns=nav.querySelectorAll('button'); var out={count:btns.length, items:[]};
    btns.forEach(function(b){ var r=b.getBoundingClientRect(); var lbl=b.querySelector('.navlbl'); out.items.push({id:b.dataset.nav, h:Math.round(r.height*10)/10, w:Math.round(r.width*10)/10, lblFs:lbl?Math.round(parseFloat(getComputedStyle(lbl).fontSize)*10)/10:null, aria:b.getAttribute('aria-label')||''}); });
    return out;
  },
  chipsAudit: function(){
    var chips=document.querySelectorAll('.we-hero-chips .chip'); if(!chips.length) return null;
    var view=document.querySelector('#view'); var vr=view.getBoundingClientRect(); var tops=[]; var clipped=0;
    chips.forEach(function(c){ var r=c.getBoundingClientRect(); if(r.left<vr.left-1||r.right>vr.right+1) clipped++; var t=Math.round(r.top); if(tops.indexOf(t)===-1) tops.push(t); });
    return {count:chips.length, rows:tops.length, clipped:clipped};
  },
  trustAudit: function(){
    var out={};
    var ok=document.querySelector('.we-trust-label.ok'); if(ok) out.labelOk={ratio:__p2.contrast(ok), text:__p2.txt(ok)};
    var pill=document.querySelector('.we-trust.ok'); if(pill) out.pillOk={ratio:__p2.contrast(pill), text:__p2.txt(pill)};
    var warn=document.querySelector('.we-trust-label.warn'); if(warn) out.labelWarn={ratio:__p2.contrast(warn)};
    var soft=document.querySelector('.we-trust-label.soft'); if(soft) out.labelSoft={ratio:__p2.contrast(soft)};
    return out;
  },
  coachHeroAudit: function(){
    var h=document.querySelector('.coach-hero'); if(!h) return null;
    var t=h.querySelector('h3'), p=h.querySelector('p');
    return {title:t?__p2.contrast(t):null, body:p?__p2.contrast(p):null, bg:getComputedStyle(h).backgroundColor, bgImg:getComputedStyle(h).backgroundImage.slice(0,60)};
  },
  compareAudit: function(){
    var wrap=document.querySelector('.tblwrap'); var tbl=document.querySelector('.we-compare'); if(!tbl) return null;
    var n=(tbl.className.match(/cmp-n(\\d)/)||[])[1];
    var firstTh=tbl.querySelector('th:first-child'); var fcs=firstTh?getComputedStyle(firstTh):null;
    var prices=[]; tbl.querySelectorAll('.we-cmp-price').forEach(function(p){ var range=document.createRange(); range.selectNodeContents(p); var tops=[]; Array.prototype.forEach.call(range.getClientRects(),function(x){ if(x.width===0&&x.height===0) return; if(!tops.some(function(t){return Math.abs(t-x.top)<=2;})) tops.push(x.top); }); prices.push({text:__p2.txt(p), lines:tops.length, fs:Math.round(parseFloat(getComputedStyle(p).fontSize)*10)/10}); });
    var bests=[]; tbl.querySelectorAll('td.we-best').forEach(function(td){ var mark=td.querySelector('.we-best-mark'); var val=td.querySelector('.we-cmp-price, .we-moneyline, .we-valwrap'); var same=null;
      if(mark&&val){ var mr=mark.getBoundingClientRect(), vrr=val.getBoundingClientRect(); same=Math.abs(mr.top-vrr.top)<=Math.max(mr.height,vrr.height)*0.9; }
      var range=document.createRange(); range.selectNodeContents(td); var tops=[]; Array.prototype.forEach.call(range.getClientRects(),function(x){ if(x.width===0&&x.height===0) return; if(!tops.some(function(t){return Math.abs(t-x.top)<=2;})) tops.push(x.top); });
      bests.push({text:__p2.txt(td), markSameLine:same, cellLines:tops.length}); });
    var trustLines=[]; tbl.querySelectorAll('.we-cmp-trust').forEach(function(t){ var range=document.createRange(); range.selectNodeContents(t); var tops=[]; Array.prototype.forEach.call(range.getClientRects(),function(x){ if(x.width===0&&x.height===0) return; if(!tops.some(function(tt){return Math.abs(tt-x.top)<=2;})) tops.push(x.top); }); trustLines.push(tops.length); });
    var minFs=999; tbl.querySelectorAll('*').forEach(function(el){ if(__p2.ownText(el)){ var fs=parseFloat(getComputedStyle(el).fontSize); if(fs<minFs) minFs=fs; } });
    return {n:n, wrapSW:wrap?wrap.scrollWidth:null, wrapCW:wrap?wrap.clientWidth:null, scrolls:wrap?wrap.scrollWidth>wrap.clientWidth+1:null,
      stickyPos:fcs?fcs.position:null, stickyInset:fcs?fcs.insetInlineStart:null, prices:prices, bests:bests, trustLines:trustLines, minFs:minFs===999?null:Math.round(minFs*10)/10};
  },
  codesAudit: function(){
    var box=document.querySelector('.v8-codes'); if(!box) return null;
    var tbl=box.querySelector('table'); var btns=box.querySelectorAll('[data-copycode]');
    var btnInfo=[]; btns.forEach(function(b){ var r=b.getBoundingClientRect(); btnInfo.push({w:Math.round(r.width), h:Math.round(r.height*10)/10, inWidth:r.right<=window.innerWidth+1&&r.left>=-1}); });
    return {boxSW:box.scrollWidth, boxCW:box.clientWidth, tblW:tbl?Math.round(tbl.getBoundingClientRect().width):null, fits:box.scrollWidth<=box.clientWidth+1, copyBtns:btnInfo};
  },
  countsAudit: function(){
    var view=document.querySelector('#view');
    var sum=document.querySelector('.we-div-summary'); var hm=sum?/([0-9]+) نظام/.exec(sum.textContent):null;
    var sections=[]; view.querySelectorAll('.we-group-sec').forEach(function(sec){ var counts=sec.querySelector('.we-group-counts'); var cm=counts?/([0-9]+) نظام/.exec(counts.textContent):null; sections.push({g:sec.dataset.groupSec, declared:cm?parseInt(cm[1],10):null, cards:sec.querySelectorAll('.we-sys-card').length}); });
    return {headerSystems:hm?parseInt(hm[1],10):null, totalCards:view.querySelectorAll('.we-sys-card').length, sections:sections};
  },
  audit: function(){
    return {touch:__p2.touchAudit(), contrast:__p2.contrastAudit(), overflow:__p2.overflowAudit(), fonts:__p2.fontAudit(), fab:__p2.fabAudit(),
      dir:document.documentElement.getAttribute('dir'), theme:document.documentElement.dataset.theme};
  }
};
true;`;

async function startChrome(profileDir) {
  chrome = spawn('/home/hatch/.cache/puppeteer/chrome/linux-158.0.8127.91/chrome-linux64/chrome', ['--headless=new', '--remote-debugging-port=' + DBG, '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--user-data-dir=' + profileDir, '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
  let targets = null;
  for (let i = 0; i < 50 && !targets; i++) {
    await sleep(400);
    try { targets = await (await fetch(`http://127.0.0.1:${DBG}/json/list`)).json(); } catch (e) {}
  }
  if (!targets) throw new Error('chrome debug port never came up');
  const page = targets.find(t => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); if (d.error) p.reject(new Error(JSON.stringify(d.error))); else p.resolve(d.result); }
  };
  await cdp('Page.enable'); await cdp('Runtime.enable');
}
async function stopChrome() { try { ws.close(); } catch (e) {} try { chrome.kill(); } catch (e) {} await sleep(500); }

async function setupPage(width, theme, role, greetSeen) {
  const mobile = width < 900;
  await cdp('Emulation.setDeviceMetricsOverride', { width, height: mobile ? 844 : 900, deviceScaleFactor: mobile ? 2 : 1, mobile });
  const seed = `
    window.__p2ready=null;
    (function(){ function chk(){ if(document.querySelector('.we-div-tile')){ window.__p2ready=performance.now(); return; } requestAnimationFrame(chk); } requestAnimationFrame(chk); })();
    try{ ${role ? `sessionStorage.setItem('wesmart.session', JSON.stringify({role:'${role}', at:new Date().toISOString()}));` : `sessionStorage.removeItem('wesmart.session');`} }catch(e){}
    try{ localStorage.setItem('wesmart.theme', JSON.stringify('${theme}')); ${greetSeen ? `localStorage.setItem('wesmart.fabGreetSeen','1');` : `localStorage.removeItem('wesmart.fabGreetSeen');`} }catch(e){}
  `;
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: seed });
  await cdp('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
  if (role) await waitFor(`!!document.querySelector('.we-div-tile')`, 'home tiles');
  else await waitFor(`!!document.querySelector('#liBtn')`, 'login');
  await ev(`(async()=>{ try{ await Promise.race([document.fonts.ready, new Promise(r=>setTimeout(r,6000))]); }catch(e){} return true; })()`);
  await ev(HELPERS);
  await sleep(350);
}
async function firstRender() {
  return ev(`(()=>{
    var nav=performance.getEntriesByType('navigation')[0]||{};
    var paints={}; performance.getEntriesByType('paint').forEach(function(p){ paints[p.name]=Math.round(p.startTime); });
    return {readyAt:window.__p2ready?Math.round(window.__p2ready):null, dcl:nav.domContentLoadedEventEnd?Math.round(nav.domContentLoadedEventEnd):null,
      load:nav.loadEventEnd?Math.round(nav.loadEventEnd):null, paints:paints,
      alexandria:document.fonts?document.fonts.check('700 16px Alexandria'):null, cairo:document.fonts?document.fonts.check('700 16px Cairo'):null};
  })()`);
}
async function measure(name, screens, extraExpr) {
  try {
    const base = await ev(`__p2.audit()`);
    const rec = { touch: base.touch, contrast: base.contrast, overflow: base.overflow, fonts: base.fonts, fab: base.fab, dir: base.dir, theme: base.theme };
    if (extraExpr) { try { rec.extra = await ev(extraExpr); } catch (e) { rec.extraError = String(e.message).slice(0, 200); } }
    screens[name] = rec;
    console.log('  [' + name + '] touchOff=' + rec.touch.offenders.length + '/' + rec.touch.total + ' widthOff=' + rec.touch.widthOffenders.length + ' noName=' + rec.touch.noName.length +
      ' contrastOff=' + rec.contrast.offenderCount + ' (wcag ' + rec.contrast.wcagCount + ') overflow=' + rec.overflow.pageOverflow + '/' + rec.overflow.offenders.length + ' minFont=' + rec.fonts.min + ' fab=' + (rec.fab ? rec.fab.maxVisibleIntersection : 'n/a'));
  } catch (e) {
    screens[name] = { error: String(e.message).slice(0, 300) };
    console.log('  [' + name + '] ERROR ' + String(e.message).slice(0, 160));
  }
}

async function navTiming() {
  const legs = [
    ['home->division', `[data-div="Mobile"]`],
    ['division->system', `[data-sys="we-gold"]`],
    ['system->search', `[data-nav="search"]`],
    ['search->home', `#homeBtn`]
  ];
  const samples = {};
  for (let rep = 0; rep < 5; rep++) {
    for (const [name, sel] of legs) {
      const r = await ev(`(async()=>{
        var el=document.querySelector(${JSON.stringify(sel)}); if(!el) return null;
        var view=document.querySelector('#view');
        el.scrollIntoView({block:'center'});
        var t0=performance.now();
        var mutated=new Promise(function(res){ var done=false; var mo=new MutationObserver(function(){ if(!done){done=true; mo.disconnect(); res();} }); mo.observe(view,{childList:true}); setTimeout(function(){ if(!done){done=true; mo.disconnect(); res();} },2500); });
        el.click();
        await mutated;
        var tDom=performance.now();
        await new Promise(function(res){ requestAnimationFrame(function(){ requestAnimationFrame(res); }); });
        var tPaint=performance.now();
        return {dom:Math.round(tDom-t0), paint:Math.round(tPaint-t0)};
      })()`);
      if (r) { (samples[name] = samples[name] || []).push(r); }
      await sleep(300);
    }
  }
  const med = arr => { const s = arr.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  const out = {};
  for (const k of Object.keys(samples)) out[k] = { domMedian: med(samples[k].map(x => x.dom)), paintMedian: med(samples[k].map(x => x.paint)), samples: samples[k] };
  return out;
}

async function jumpAudit() {
  return ev(`(async()=>{
    var view=document.querySelector('#view'); var jump=view.querySelector('.we-group-jump'); if(!jump) return null;
    var shell=window.matchMedia('(max-width: 899px)').matches;
    if(shell) view.scrollTop=900; else window.scrollTo(0,900);
    await new Promise(r=>setTimeout(r,400));
    var vr=view.getBoundingClientRect(), jr=jump.getBoundingClientRect();
    var active=view.querySelector('[data-group-jump].active');
    var stick={jumpTopFromView:Math.round((jr.top-vr.top)*10)/10, jumpTopViewport:Math.round(jr.top*10)/10, jumpH:Math.round(jr.height*10)/10, position:getComputedStyle(jump).position, activeAfterScroll:active?active.dataset.groupJump:null, fab:__p2.fabAudit()};
    var bill=view.querySelector('[data-group-jump="bill"]');
    if(bill){ bill.click(); await new Promise(r=>setTimeout(r,1000)); }
    var sec=view.querySelector('[data-group-sec="bill"]');
    var landed=null;
    if(sec){ var sr=sec.getBoundingClientRect(); var jr2=jump.getBoundingClientRect(); var act2=view.querySelector('[data-group-jump].active');
      landed={secBelowJump:sr.top>=jr2.bottom-2, gap:Math.round((sr.top-jr2.bottom)*10)/10, activeAfterClick:act2?act2.dataset.groupJump:null, fab:__p2.fabAudit()}; }
    if(shell) view.scrollTop=0; else window.scrollTo(0,0);
    await new Promise(r=>setTimeout(r,250));
    return {stick:stick, landed:landed};
  })()`);
}

async function runCombo(width, theme) {
  const key = width + '-' + theme;
  console.log('=== ' + key + ' (viewer) ===');
  const profile = '/tmp/phase2/profile-' + LABEL + '-' + key;
  fs.rmSync(profile, { recursive: true, force: true });
  await startChrome(profile);
  const combo = { screens: {} };
  try {
    await setupPage(width, theme, 'viewer', true);
    combo.firstRender = await firstRender();
    console.log('  firstRender ' + JSON.stringify(combo.firstRender));
    await measure('home', combo.screens, `({header:__p2.headerAudit(), nav:__p2.navAudit(), chips:__p2.chipsAudit(), trust:__p2.trustAudit(), coachHero:__p2.coachHeroAudit(), quick:(()=>{ var q=document.querySelector('.we-quick'); if(!q) return null; var btns=[]; q.querySelectorAll('button').forEach(function(b){ var r=b.getBoundingClientRect(); btns.push({act:b.dataset.act, h:Math.round(r.height*10)/10, text:__p2.txt(b)}); }); return {btns:btns}; })(), clearBtns:document.querySelectorAll('.we-clear').length})`);
    /* nav timing (starts/ends at home) */
    combo.navTiming = await navTiming();
    console.log('  navTiming ' + JSON.stringify(Object.fromEntries(Object.entries(combo.navTiming).map(([k, v]) => [k, v.domMedian + '/' + v.paintMedian + 'ms']))));
    await measure('home-after-nav', combo.screens, `({header:__p2.headerAudit()})`);
    /* systems */
    await click('[data-nav="systems"]');
    await waitFor(`!!document.querySelector('.we-div-tile.big')`, 'systems');
    await measure('systems', combo.screens, `({trust:__p2.trustAudit()})`);
    /* division Mobile */
    await click('[data-div="Mobile"]');
    await waitFor(`!!document.querySelector('.we-div-summary')`, 'division Mobile');
    await measure('division-mobile', combo.screens, `({counts:__p2.countsAudit()})`);
    combo.jump = await jumpAudit();
    console.log('  jump ' + JSON.stringify(combo.jump && combo.jump.stick) + ' landed ' + JSON.stringify(combo.jump && combo.jump.landed && { secBelowJump: combo.jump.landed.secBelowJump, gap: combo.jump.landed.gap, active: combo.jump.landed.activeAfterClick }));
    await measure('division-mobile-scrolled', combo.screens);
    /* division FBB */
    await click('[data-nav="systems"]');
    await waitFor(`!!document.querySelector('[data-div="FBB"]')`, 'systems again');
    await click('[data-div="FBB"]');
    await waitFor(`!!document.querySelector('.we-div-summary')`, 'division FBB');
    await measure('division-fbb', combo.screens, `({counts:__p2.countsAudit()})`);
    /* system we-gold (via Mobile division card) */
    await click('[data-nav="systems"]');
    await waitFor(`!!document.querySelector('[data-div="Mobile"]')`, 'systems 3');
    await click('[data-div="Mobile"]');
    await waitFor(`!!document.querySelector('[data-sys="we-gold"]')`, 'gold card');
    await click('[data-sys="we-gold"]');
    await waitFor(`!!document.querySelector('.we-status')`, 'system gold');
    await measure('system-gold', combo.screens, `({codes:__p2.codesAudit(), trust:__p2.trustAudit(), clearBtns:document.querySelectorAll('.we-clear').length})`);
    /* deep-link highlight: go home, then hash #pkg/gold-home-300 */
    await ev(`(()=>{ location.hash='#pkg/gold-home-300'; return true; })()`);
    await sleep(900);
    combo.deepLink = await ev(`(()=>{ var m=document.querySelector('.modal'); var card=document.querySelector('#pkgcard-gold-home-300'); return {modalOpen:!!m, modalHas383:m?m.textContent.indexOf('383')!==-1:null, cardFlash:card?card.className.indexOf('v8-flash')!==-1:null}; })()`);
    console.log('  deepLink ' + JSON.stringify(combo.deepLink));
    /* detail modal (close deep-link modal first if open, then open via button) */
    await ev(`(()=>{ var x=document.querySelector('#modalX'); if(x) x.click(); return true; })()`);
    await sleep(300);
    await clickNth('[data-detail]', 0);
    await waitFor(`!!document.querySelector('.modal')`, 'detail modal');
    await measure('modal-detail', combo.screens, `({codes:__p2.codesAudit(), trust:__p2.trustAudit()})`);
    await click('#modalX');
    await sleep(300);
    /* compare: add 4, measure n4 -> n3 -> n2 */
    for (let i = 0; i < 4; i++) await clickNth('[data-compare]', i);
    await click('#sysCompareGo');
    await waitFor(`!!document.querySelector('.we-compare.cmp-n4')`, 'compare n4');
    await measure('compare-n4', combo.screens, `__p2.compareAudit()`);
    await clickNth('[data-rm]', 0);
    await waitFor(`!!document.querySelector('.we-compare.cmp-n3')`, 'compare n3');
    await measure('compare-n3', combo.screens, `__p2.compareAudit()`);
    await clickNth('[data-rm]', 0);
    await waitFor(`!!document.querySelector('.we-compare.cmp-n2')`, 'compare n2');
    await measure('compare-n2', combo.screens, `__p2.compareAudit()`);
    /* search */
    await click('[data-nav="search"]');
    await waitFor(`!!document.querySelector('#searchInput')`, 'search view');
    await measure('search-empty', combo.screens, `({clearBtns:document.querySelectorAll('.we-clear').length})`);
    await setVal('#searchInput', 'سعر WE Gold 600');
    await click('#searchBtn');
    await waitFor(`!!document.querySelector('.we-result-line')`, 'search results');
    await measure('search-results', combo.screens, `({codes:__p2.codesAudit(), clearBtns:document.querySelectorAll('.we-clear').length})`);
    await setVal('#searchInput', 'زقزقةqqq123');
    await click('#searchBtn');
    await waitFor(`(document.querySelector('#searchResults')||{}).textContent && document.querySelector('#searchResults').textContent.indexOf('لا توجد نتائج')!==-1`, 'search zero');
    await measure('search-zero', combo.screens, `({zeroText:document.querySelector('#searchResults').textContent.indexOf('لا توجد نتائج')!==-1, approxNote:document.querySelector('#searchResults').textContent.indexOf('تقريبية')!==-1})`);
    await setVal('#searchInput', 'كود إلغاء الباقة');
    await click('#searchBtn');
    await sleep(700);
    await measure('search-codes', combo.screens, `({codes:__p2.codesAudit()})`);
    /* more */
    await click('[data-nav="more"]');
    await waitFor(`!!document.querySelector('.we-more-item')`, 'more');
    await measure('more', combo.screens);
    /* coach */
    await click('[data-go="coach"]');
    await waitFor(`!!document.querySelector('.coach-card')`, 'coach');
    await measure('coach', combo.screens, `({coachHero:__p2.coachHeroAudit(), clearBtns:document.querySelectorAll('.we-clear').length})`);
    await clickNth('.coach-head', 0);
    await waitFor(`!!document.querySelector('.coach-body')`, 'coach open');
    await measure('coach-open', combo.screens);
    /* assistant */
    await click('[data-nav="advisor"]');
    await waitFor(`!!document.querySelector('#chatInput')`, 'chat');
    await sleep(400);
    await measure('assistant', combo.screens);
    await setVal('#chatInput', 'سعر WE Gold 600');
    await click('#chatSend');
    await waitFor(`document.querySelectorAll('#chatBox .msg').length>=3`, 'chat answer', 12000);
    await sleep(600);
    await measure('assistant-answer', combo.screens);
    /* wizard */
    await click('#chatWizard');
    await waitFor(`!!document.querySelector('.wizopt')`, 'wizard');
    await measure('wizard-step0', combo.screens);
    await click('#advNext'); await click('#advNext'); await click('#advNext');
    await waitFor(`!!document.querySelector('#budRange')`, 'wizard step3');
    await measure('wizard-step3-range', combo.screens);
    await click('#advNext');
    await waitFor(`!!document.querySelector('[data-flag]')`, 'wizard step4');
    await measure('wizard-step4-checks', combo.screens);
    await click('#advNext');
    await sleep(800);
    await measure('wizard-step5-result', combo.screens);
    /* target / forms / calculators / general / settings via More */
    await click('[data-nav="more"]');
    await waitFor(`!!document.querySelector('[data-go="target"]')`, 'more 2');
    await click('[data-go="target"]');
    await waitFor(`!!document.querySelector('#mPick')`, 'target');
    await sleep(600);
    await measure('target', combo.screens, `({monthPicker:!!document.querySelector('input[type="month"]#mPick'), clearBtns:document.querySelectorAll('.we-clear').length})`);
    await click('[data-nav="more"]'); await waitFor(`!!document.querySelector('[data-go="forms"]')`, 'more 3');
    await click('[data-go="forms"]');
    await waitFor(`!!document.querySelector('.form-card')`, 'forms', 15000);
    await measure('forms', combo.screens, `({clearBtns:document.querySelectorAll('.we-clear').length})`);
    await click('[data-nav="more"]'); await waitFor(`!!document.querySelector('[data-go="calculators"]')`, 'more 4');
    await click('[data-go="calculators"]');
    await waitFor(`!!document.querySelector('#calcPkg')`, 'calculators');
    await measure('calculators', combo.screens);
    await click('[data-nav="more"]'); await waitFor(`!!document.querySelector('[data-go="general"]')`, 'more 5');
    await click('[data-go="general"]');
    await waitFor(`!!document.querySelector('#genBox .kv')`, 'general codes');
    await measure('general-codes', combo.screens, `({clearBtns:document.querySelectorAll('.we-clear').length})`);
    await click('[data-tab="procs"]');
    await waitFor(`!!document.querySelector('#genBox details.acc')`, 'general procs');
    await clickNth('#genBox details.acc summary', 0);
    await sleep(400);
    await measure('general-procs-open', combo.screens);
    await click('[data-tab="fees"]');
    await waitFor(`!!document.querySelector('#genBox table')`, 'general fees');
    await measure('general-fees', combo.screens);
    await click('[data-nav="more"]'); await waitFor(`!!document.querySelector('[data-go="settings"]')`, 'more 6');
    await click('[data-go="settings"]');
    await waitFor(`!!document.querySelector('#bkExport')`, 'settings');
    await measure('settings', combo.screens);
  } catch (e) {
    combo.fatal = String(e.message).slice(0, 400);
    console.log('  COMBO FATAL ' + combo.fatal);
  }
  await stopChrome();
  return combo;
}

async function runGreet(width, theme) {
  const key = width + '-' + theme;
  console.log('=== greet ' + key + ' ===');
  const profile = '/tmp/phase2/profile-' + LABEL + '-greet-' + key;
  fs.rmSync(profile, { recursive: true, force: true });
  await startChrome(profile);
  let out = null;
  try {
    await setupPage(width, theme, 'viewer', false);
    await sleep(1800);
    out = await ev(`__p2.fabAudit()`);
    console.log('  greet ' + JSON.stringify(out));
  } catch (e) { out = { error: String(e.message).slice(0, 300) }; }
  await stopChrome();
  return out;
}

async function runAdmin(width, theme) {
  const key = width + '-' + theme;
  console.log('=== admin ' + key + ' ===');
  const profile = '/tmp/phase2/profile-' + LABEL + '-admin-' + key;
  fs.rmSync(profile, { recursive: true, force: true });
  await startChrome(profile);
  const combo = { screens: {} };
  try {
    await setupPage(width, theme, 'admin', true);
    await measure('admin-home', combo.screens, `({header:__p2.headerAudit()})`);
    await click('[data-div="Mobile"]');
    await waitFor(`!!document.querySelector('.we-div-summary')`, 'admin division');
    await measure('admin-division', combo.screens);
    await click('[data-sys="we-gold"]');
    await waitFor(`!!document.querySelector('.we-status')`, 'admin system');
    await measure('admin-system', combo.screens, `({codes:__p2.codesAudit()})`);
    await clickNth('[data-detail]', 0);
    await waitFor(`!!document.querySelector('.modal')`, 'admin modal');
    await measure('admin-modal', combo.screens);
    await click('#modalX'); await sleep(300);
    await click('[data-nav="more"]'); await waitFor(`!!document.querySelector('[data-go="target"]')`, 'admin more');
    await click('[data-go="target"]');
    await waitFor(`!!document.querySelector('#mPick')`, 'admin target');
    await sleep(600);
    await measure('admin-target', combo.screens);
    await click('#manualAdd');
    await waitFor(`!!document.querySelector('#maSave')`, 'manual add modal');
    await measure('admin-manual-add', combo.screens);
    await click('#modalX'); await sleep(300);
    await click('#editTargets');
    await waitFor(`!!document.querySelector('#tgSave')`, 'targets editor');
    await measure('admin-targets-editor', combo.screens);
    await click('#modalX'); await sleep(300);
    await click('[data-nav="more"]'); await waitFor(`!!document.querySelector('[data-go="forms"]')`, 'admin more 2');
    await click('[data-go="forms"]');
    await waitFor(`!!document.querySelector('#upSave')`, 'admin forms', 15000);
    await measure('admin-forms', combo.screens);
    await click('[data-nav="more"]'); await waitFor(`!!document.querySelector('[data-go="settings"]')`, 'admin more 3');
    await click('[data-go="settings"]');
    await waitFor(`!!document.querySelector('#bkExport')`, 'admin settings');
    await measure('admin-settings', combo.screens);
    await click('#goAdmin');
    await sleep(900);
    await measure('admin-panel', combo.screens, `({head:(document.querySelector('#view')||{}).textContent ? document.querySelector('#view').textContent.replace(/\\s+/g,' ').trim().slice(0,120) : ''})`);
  } catch (e) {
    combo.fatal = String(e.message).slice(0, 400);
    console.log('  ADMIN FATAL ' + combo.fatal);
  }
  await stopChrome();
  return combo;
}

async function runLogin(width, theme) {
  const key = width + '-' + theme;
  console.log('=== login ' + key + ' ===');
  const profile = '/tmp/phase2/profile-' + LABEL + '-login-' + key;
  fs.rmSync(profile, { recursive: true, force: true });
  await startChrome(profile);
  const combo = { screens: {} };
  try {
    await setupPage(width, theme, null, true);
    await measure('login', combo.screens, `({header:__p2.headerAudit()})`);
  } catch (e) {
    combo.fatal = String(e.message).slice(0, 400);
    console.log('  LOGIN FATAL ' + combo.fatal);
  }
  await stopChrome();
  return combo;
}

function bundles() {
  const parts = fs.readdirSync(path.join(SITE, 'js')).filter(f => /^app\.js\.\d+$/.test(f)).sort();
  const partBytes = parts.map(f => ({ file: f, bytes: fs.statSync(path.join(SITE, 'js', f)).size }));
  return {
    appParts: partBytes,
    appTotal: partBytes.reduce((a, p) => a + p.bytes, 0),
    appSourceBytes: fs.statSync(path.join(ROOT, 'app-v2-source.js')).size,
    styleBytes: fs.statSync(path.join(SITE, 'css/style.css')).size,
    indexBytes: fs.statSync(path.join(SITE, 'index.html')).size
  };
}

(async () => {
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));
  let chromeVersion = '';
  try { chromeVersion = execSync('/home/hatch/.cache/puppeteer/chrome/linux-158.0.8127.91/chrome-linux64/chrome --version').toString().trim(); } catch (e) {}
  const results = { label: LABEL, chrome: chromeVersion, at: new Date().toISOString(), bundles: bundles(), combos: {}, greet: {}, admin: {}, login: {} };
  console.log('bundles ' + JSON.stringify(results.bundles));
  for (const width of [390, 360, 1280]) {
    for (const theme of ['light', 'dark']) {
      results.combos[width + '-' + theme] = await runCombo(width, theme);
      fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
    }
  }
  for (const theme of ['light', 'dark']) results.greet['390-' + theme] = await runGreet(390, theme);
  for (const theme of ['light', 'dark']) results.admin['390-' + theme] = await runAdmin(390, theme);
  results.login['390-light'] = await runLogin(390, 'light');
  results.login['390-dark'] = await runLogin(390, 'dark');
  results.login['1280-light'] = await runLogin(1280, 'light');
  /* totals */
  const tot = { touchOffenders: 0, touchScreens: 0, contrastOffenders: 0, wcagOffenders: 0, overflowScreens: 0, screens: 0, touchSigs: {}, contrastSigs: {} };
  function accum(screens) {
    for (const name of Object.keys(screens)) {
      const s = screens[name]; if (!s || s.error || !s.touch) continue;
      tot.screens++;
      tot.touchOffenders += s.touch.offenders.length;
      if (s.touch.offenders.length) tot.touchScreens++;
      tot.contrastOffenders += s.contrast.offenderCount;
      tot.wcagOffenders += s.contrast.wcagCount;
      if (s.overflow.pageOverflow || s.overflow.offenders.length) tot.overflowScreens++;
      s.touch.offenders.forEach(o => { const k = o.sig + ' h=' + o.h; tot.touchSigs[k] = (tot.touchSigs[k] || 0) + 1; });
      s.contrast.offenders.forEach(o => { const k = o.sig + ' r=' + o.ratio; tot.contrastSigs[k] = (tot.contrastSigs[k] || 0) + 1; });
    }
  }
  Object.values(results.combos).forEach(c => accum(c.screens));
  Object.values(results.admin).forEach(c => accum(c.screens));
  Object.values(results.login).forEach(c => accum(c.screens));
  results.totals = tot;
  fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
  console.log('TOTALS ' + JSON.stringify({ touchOffenders: tot.touchOffenders, touchScreens: tot.touchScreens, contrastOffenders: tot.contrastOffenders, wcagOffenders: tot.wcagOffenders, overflowScreens: tot.overflowScreens, screens: tot.screens }));
  console.log('TOUCH SIGS ' + JSON.stringify(tot.touchSigs, null, 1));
  console.log('CONTRAST SIGS ' + JSON.stringify(tot.contrastSigs, null, 1));
  console.log('WROTE ' + OUT);
  server.close(); process.exit(0);
})().catch(e => { console.error('HARNESS FAIL', e); try { chrome.kill(); } catch (x) {} process.exit(1); });
