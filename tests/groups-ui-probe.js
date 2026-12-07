'use strict';
/* groups-ui real-browser measurement harness: CDP -> headless Chrome (real layout).
   Serves vercel-site locally, seeds viewer session, measures the كارت/فاتورة/شركات
   section presentation on every division page at 390+360, light+dark.
   Usage: node tests/groups-ui-probe.js [out.json] */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const SITE = '/home/hatch/workspace/we-smart-system/vercel-site';
const PORT = 8937, DBG = 9229;
const OUT = process.argv[2] || '/tmp/groups-ui/results.json';
fs.mkdirSync(path.dirname(OUT), { recursive: true });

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
  while (Date.now() - t0 < (timeout || 20000)) {
    try { if (await ev(expr)) return true; } catch (e) {}
    await sleep(250);
  }
  throw new Error('timeout waiting: ' + label);
}

const HELPERS = `
window.__gu = {
  lum: function(c){ function f(x){ x=x/255; return x<=0.03928? x/12.92 : Math.pow((x+0.055)/1.055,2.4);} return 0.2126*f(c[0])+0.7152*f(c[1])+0.0722*f(c[2]); },
  parseColor: function(s){ var m=/rgba?\\(([^)]+)\\)/.exec(s||''); if(!m) return null; var p=m[1].split(',').map(function(x){return parseFloat(x);}); return {rgb:[p[0],p[1],p[2]], a:(p.length>3?p[3]:1)}; },
  effBg: function(el){ var n=el; while(n && n!==document.documentElement){ var cs=getComputedStyle(n); var img=cs.backgroundImage||''; if(img.indexOf('gradient')!==-1){ var stops=[]; var re=/rgba?\\(([^)]+)\\)/g, m; while((m=re.exec(img))){ var nums=m[1].match(/[\\d.]+/g); if(nums&&nums.length>=3) stops.push([parseFloat(nums[0]),parseFloat(nums[1]),parseFloat(nums[2])]); } if(stops.length) return {stops:stops}; } var c=this.parseColor(cs.backgroundColor); if(c && c.a>0.05) return {rgb:c.rgb}; n=n.parentElement; } return {rgb:[255,255,255]}; },
  contrast: function(el){ var cs=getComputedStyle(el); var fg=this.parseColor(cs.color); var bg=this.effBg(el); var l1=this.lum(fg.rgb); var ratios=(bg.stops||[bg.rgb]).map(function(rgb){ var l2=__gu.lum(rgb); return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05); }); return Math.round(Math.min.apply(null, ratios)*100)/100; },
  minFont: function(root){ var bad=[]; var els=root.querySelectorAll('*'); for(var i=0;i<els.length;i++){ var cs=getComputedStyle(els[i]); var fs=parseFloat(cs.fontSize); if(fs<10.99 && els[i].textContent.trim()) bad.push({cls:String(els[i].className).slice(0,40), fs:fs, text:els[i].textContent.trim().slice(0,30)}); } return bad.slice(0,10); },
  clipped: function(el){ return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1; },
  fabVisibleIntersection: function(){
    var fab=document.querySelector('#aiFab'); var view=document.querySelector('#view'); if(!fab||!view) return null;
    var fr=fab.getBoundingClientRect(), vr=view.getBoundingClientRect();
    var ring=fab.querySelector('.fab-ring'); var rr=ring?ring.getBoundingClientRect():fr;
    var box={left:Math.min(fr.left,rr.left), right:Math.max(fr.right,rr.right), top:Math.min(fr.top,rr.top), bottom:Math.max(fr.bottom,rr.bottom)};
    var max=0, worst='';
    var els=view.querySelectorAll('.we-sys-card,.we-group-head,.we-group-jump,.we-div-tile,.card,p,h1,h2,h3,button');
    for(var i=0;i<els.length;i++){ var r=els[i].getBoundingClientRect(); if(r.width===0||r.height===0) continue;
      var cl=Math.max(r.left,vr.left), cr=Math.min(r.right,vr.right), ct=Math.max(r.top,vr.top), cb=Math.min(r.bottom,vr.bottom);
      if(cr<=cl||cb<=ct) continue;
      var ix=Math.max(0,Math.min(cr,box.right)-Math.max(cl,box.left)), iy=Math.max(0,Math.min(cb,box.bottom)-Math.max(ct,box.top));
      var a=ix*iy; if(a>max){ max=a; worst=String(els[i].className).slice(0,40)+' '+(els[i].textContent||'').trim().slice(0,30); } }
    return {area:Math.round(max), worst:worst};
  }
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
  await ev(`(async()=>{ try{ await document.fonts.ready; }catch(e){} return true; })()`);
  await ev(HELPERS);
  await sleep(300);
}
async function click(sel) {
  const ok = await ev(`(()=>{ var el=document.querySelector(${JSON.stringify(sel)}); if(!el) return false; el.scrollIntoView({block:'center'}); el.click(); return true; })()`);
  if (!ok) throw new Error('click target missing: ' + sel);
  await sleep(450);
}

async function divisionMeasure(divId) {
  return ev(`(()=>{
    var view=document.querySelector('#view');
    var out={div:${JSON.stringify(divId)}};
    var sum=document.querySelector('.we-div-summary');
    out.headerText=sum?sum.textContent.replace(/\\s+/g,' ').trim():'';
    var hm=/([0-9]+) نظام/.exec(out.headerText); out.headerSystems=hm?parseInt(hm[1],10):null;
    out.totalCards=view.querySelectorAll('.we-sys-card').length;
    out.jump=null;
    var jump=view.querySelector('.we-group-jump');
    if(jump){ var jr=jump.getBoundingClientRect(); var btns=jump.querySelectorAll('[data-group-jump]');
      out.jump={h:Math.round(jr.height*10)/10, w:Math.round(jr.width*10)/10, position:getComputedStyle(jump).position,
        buttons:Array.prototype.map.call(btns,function(b){ var r=b.getBoundingClientRect(); return {g:b.dataset.groupJump, h:Math.round(r.height*10)/10, w:Math.round(r.width*10)/10, active:b.classList.contains('active'), clipped:__gu.clipped(b), text:b.textContent.replace(/\\s+/g,' ').trim()}; })}; }
    out.sections=[];
    var secs=view.querySelectorAll('.we-group-sec');
    var prevLastBottom=null;
    secs.forEach(function(sec){
      var head=sec.querySelector('.we-group-head'); var title=sec.querySelector('.we-group-title'); var counts=sec.querySelector('.we-group-counts'); var kicker=sec.querySelector('.we-group-kicker');
      var sr=sec.getBoundingClientRect(), hr=head.getBoundingClientRect();
      var cards=sec.querySelectorAll('.we-sys-card');
      var last=cards[cards.length-1]; var lastBottom=last?last.getBoundingClientRect().bottom:null;
      var contained=true;
      cards.forEach(function(c){ var r=c.getBoundingClientRect(); if(r.left<sr.left-1||r.right>sr.right+1) contained=false; });
      var cm=/([0-9]+) نظام • ([0-9]+) باقة/.exec(counts?counts.textContent:'');
      out.sections.push({
        g:sec.dataset.groupSec, id:sec.id,
        title:title?title.textContent.trim():'', titleFont:title?parseFloat(getComputedStyle(title).fontSize):null,
        titleContrast:title?__gu.contrast(title):null, kickerContrast:kicker?__gu.contrast(kicker):null, countsContrast:counts?__gu.contrast(counts):null,
        countsText:counts?counts.textContent.trim():'', countSystems:cm?parseInt(cm[1],10):null, countPackages:cm?parseInt(cm[2],10):null,
        cards:cards.length, countsMatch:cm?parseInt(cm[1],10)===cards.length:false,
        headerH:Math.round(hr.height*10)/10, headerW:Math.round(hr.width*10)/10, sectionW:Math.round(sr.width*10)/10,
        sectionBg:getComputedStyle(sec).backgroundColor, headerBg:getComputedStyle(head).backgroundImage.slice(0,80),
        gapFromPrevLastCard:prevLastBottom==null?null:Math.round((hr.top-prevLastBottom)*10)/10,
        contained:contained,
        titleClipped:title?__gu.clipped(title):null, countsClipped:counts?__gu.clipped(counts):null,
        badgeInCards:sec.querySelectorAll('.we-gbadge').length
      });
      prevLastBottom=lastBottom;
    });
    out.minFontBad=__gu.minFont(view);
    out.viewW=Math.round(view.getBoundingClientRect().width*10)/10;
    out.hOverflow=document.documentElement.scrollWidth>document.documentElement.clientWidth+1 || view.scrollWidth>view.clientWidth+1;
    return out;
  })()`);
}

async function jumpBehavior() {
  /* scroll down: jump must stick near view top; click bill: section lands below jump; active switches */
  const stick = await ev(`(async()=>{
    var view=document.querySelector('#view'); view.scrollTop=900;
    await new Promise(r=>setTimeout(r,350));
    var jump=view.querySelector('.we-group-jump'); var vr=view.getBoundingClientRect(); var jr=jump.getBoundingClientRect();
    var active=view.querySelector('[data-group-jump].active');
    return {jumpTopFromView:Math.round((jr.top-vr.top)*10)/10, jumpH:Math.round(jr.height*10)/10, activeAfterScroll:active?active.dataset.groupJump:null, fab:__gu.fabVisibleIntersection()};
  })()`);
  await click('[data-group-jump="bill"]');
  await sleep(900);
  const landed = await ev(`(()=>{
    var view=document.querySelector('#view'); var sec=view.querySelector('[data-group-sec="bill"]'); var jump=view.querySelector('.we-group-jump');
    var sr=sec.getBoundingClientRect(), jr=jump.getBoundingClientRect(), vr=view.getBoundingClientRect();
    var active=view.querySelector('[data-group-jump].active');
    return {secTopFromView:Math.round((sr.top-vr.top)*10)/10, jumpBottomFromView:Math.round((jr.bottom-vr.top)*10)/10, secBelowJump:sr.top>=jr.bottom-2, activeAfterClick:active?active.dataset.groupJump:null, fab:__gu.fabVisibleIntersection()};
  })()`);
  return { stick, landed };
}

const results = { engine: 'Chrome 158.0.8127.91 headless via CDP (puppeteer-cached build)', runs: {} };

(async () => {
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));
  chrome = spawn('/home/hatch/.cache/puppeteer/chrome/linux-158.0.8127.91/chrome-linux64/chrome', ['--headless=new', '--remote-debugging-port=' + DBG, '--no-sandbox', '--disable-gpu', '--user-data-dir=/tmp/groups-ui/profile', '--window-size=420,900', 'about:blank'], { stdio: 'ignore' });
  let targets = null;
  for (let i = 0; i < 40 && !targets; i++) {
    await sleep(500);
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

  for (const width of [390, 360]) {
    for (const theme of ['light', 'dark']) {
      const key = width + '-' + theme;
      console.log('=== ' + key + ' ===');
      await setupPage(width, theme);
      results.runs[key] = {};
      for (const div of ['FV', 'FBB', 'Mobile', 'GEN', 'GF']) {
        if (div === 'GF') { await click('#homeBtn'); await waitFor(`!!document.querySelector('[data-div="GF"]')`, 'GF entry'); }
        await click(`[data-div="${div}"]`);
        await waitFor(`!!document.querySelector('.we-div-summary')`, 'division ' + div);
        await sleep(300);
        const m = await divisionMeasure(div);
        results.runs[key][div] = m;
        console.log(div, 'header', m.headerSystems, 'cards', m.totalCards, 'sections', m.sections.map(s => s.g + ':' + s.cards + '/' + s.countSystems + ' h' + s.headerH + ' gap' + s.gapFromPrevLastCard).join(' '), 'jump', m.jump ? m.jump.buttons.map(b => b.g + b.h).join(',') : 'none');
        if (div === 'Mobile') {
          results.runs[key].MobileJump = await jumpBehavior();
          console.log(' jump stick', JSON.stringify(results.runs[key].MobileJump.stick), 'landed', JSON.stringify(results.runs[key].MobileJump.landed));
        }
        await click('[data-nav="systems"]');
        await waitFor(`!!document.querySelector('[data-div="FV"]')`, 'systems list');
      }
    }
  }
  fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
  console.log('WROTE ' + OUT);
  ws.close(); chrome.kill(); server.close(); process.exit(0);
})().catch(e => { console.error('HARNESS FAIL', e); try { fs.writeFileSync(OUT, JSON.stringify(results, null, 1)); } catch (x) {} try { chrome.kill(); } catch (x) {} process.exit(1); });
