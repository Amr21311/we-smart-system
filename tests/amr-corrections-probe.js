/* amr-corrections-probe (2026-12-10): measured proof for Amr's two
   corrections in real headless Chrome (getComputedStyle + rects):
   (1) outside billing control on system cards moves the WHOLE system
       to its new section immediately and survives reload;
   (2) robot FAB = 52px movable icon, zero intersection with nav /
       header / interactive elements at scroll stops, no white band
       (view-bottom -> nav-top gap), drag snaps + persists.
   Widths 390 + 360, light + dark. Run: node tests/amr-corrections-probe.js */
'use strict';
const fs = require('fs'); const path = require('path'); const http = require('http');
const { launchChrome, sleep } = require('./boot-cdp-lib');
const ROOT = path.join(__dirname, '..'); const SITE = path.join(ROOT, 'vercel-site');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.mjs': 'text/javascript' };
let pass = 0, fail = 0; const numbers = [];
function t(name, cond, extra) { if (cond) { pass++; console.log('PASS', name, extra || ''); } else { fail++; console.log('FAIL', name, extra || ''); } }
function probeToken(role) { const exp = Math.floor(Date.now() / 1000) + 3600; return Buffer.from(role + '.' + exp, 'utf8').toString('base64url') + '.PROBE-FAKE'; }
const clientKb = JSON.parse(fs.readFileSync(path.join(SITE, 'api', '_client-kb.json'), 'utf8'));
let probeLayer = {};
function kbText() { const k = JSON.parse(clientKb.text); k.admin_layer = probeLayer; k.kb_version = 1; k.num_overrides = {}; return JSON.stringify(k); }
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }
const server = http.createServer((req, res) => {
  const raw = decodeURIComponent(req.url); let url = raw.split('?')[0];
  if (url === '/') url = '/index.html';
  if (url === '/api/login') { json(res, 200, { ok: true, token: probeToken('admin'), role: 'admin' }); return; }
  if (url === '/api/data') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(kbText()); return; }
  if (url === '/api/fact-overrides') {
    if (req.method === 'POST') { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { try { const j = JSON.parse(b || '{}'); if (j.layer) probeLayer = j.layer; } catch (e) {} json(res, 200, { ok: true, admin_layer: probeLayer, kb_version: 1, migrated: [], conflicts: [] }); }); return; }
    json(res, 200, { ok: true, admin_layer: probeLayer, kb_version: 1 }); return;
  }
  if (url === '/api/kb-admin') { json(res, 200, { ok: true, counts: { facts_total: 2570, by_status: {}, by_state: {}, conflicts_open: 59, missing_price: 58, queue: { docs_pending: 0, teeg: 0, drafts: 0 } }, facts: [], groups: [] }); return; }
  if (url.startsWith('/api/')) { json(res, 404, { ok: false }); return; }
  const fp = path.join(SITE, url);
  fs.readFile(fp, (err, buf) => { if (err) { res.writeHead(404); res.end('nf'); return; } res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' }); res.end(buf); });
});

const MEASURE = `(async () => {
  var fab = document.getElementById('aiFab'); var view = document.getElementById('view');
  if (!fab || !view) return null;
  function R(el){var r=el.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};}
  function inter(a,b){var w=Math.min(a.right,b.right)-Math.max(a.left,b.left);var h=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top);return w>0&&h>0?Math.round(w*h):0;}
  function clip(r,vr){var l=Math.max(r.left,vr.left),rt=Math.min(r.right,vr.right),t=Math.max(r.top,vr.top),b=Math.min(r.bottom,vr.bottom);return rt>l&&b>t?{left:l,right:rt,top:t,bottom:b}:null;}
  var cs = getComputedStyle(fab);
  var out = { fabW: fab.offsetWidth, fabH: fab.offsetHeight, touchAction: cs.touchAction, bodyPadBottom: getComputedStyle(document.body).paddingBottom, viewPadBottom: getComputedStyle(view).paddingBottom, stops: [] };
  var maxScroll = Math.max(0, view.scrollHeight - view.clientHeight);
  var stops = [0, Math.round(maxScroll/2), maxScroll];
  for (var i=0;i<stops.length;i++){
    view.scrollTop = stops[i];
    await new Promise(function(r){setTimeout(r,950);});
    var fr = R(fab); var vr = R(view);
    var zone = {left:fr.left-12,right:fr.right+12,top:fr.top-12,bottom:fr.bottom+12};
    var nav = document.querySelector('nav.bottomnav'); var hdr = document.querySelector('header.topbar');
    var m = { scroll: stops[i], fabLeft: Math.round(fr.left), fabTop: Math.round(fr.top), navInter: nav?inter(R(nav),zone):0, hdrInter: hdr?inter(R(hdr),zone):0, bandGap: nav?Math.round(R(nav).top - vr.bottom):null, interactiveInter: 0, worst: '' };
    view.querySelectorAll('button, a, input, select, textarea, summary').forEach(function(el){
      var r=R(el); if(!r.width||!r.height||r.height>160) return; var c=clip(r,vr); if(!c) return;
      var a=inter(c,zone); if(a>m.interactiveInter){m.interactiveInter=a; m.worst=(el.className||el.tagName).toString().slice(0,50);}
    });
    out.stops.push(m);
  }
  view.scrollTop = 0;
  return out;
})()`;

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:' + server.address().port + '/';
  const { chrome, S, evl } = await launchChrome(9367);
  try {
    await S('Page.navigate', { url: BASE }); await sleep(1200);
    await evl("sessionStorage.setItem('wesmart.token', " + JSON.stringify(probeToken('admin')) + "); localStorage.setItem('wesmart.theme', JSON.stringify('light')); location.reload(); true");
    await sleep(2500);

    /* ---- (1) outside billing: Mobile division -> WE Mix card ---- */
    await evl("location.hash='#systems'; true"); await sleep(900);
    await evl("(()=>{var b=document.querySelector('.we-div-tile[data-div=\"Mobile\"]'); if(b)b.click(); return !!b;})()"); await sleep(900);
    const before = await evl("(()=>{var c=document.querySelector('.we-sys-card[data-sys=\"we-mix\"]'); if(!c)return null; var sec=c.closest('.we-group-sec'); return {hasCtl:!!c.querySelector('[data-billctl]'), segBtns:c.querySelectorAll('[data-billseg]').length, section: sec?sec.textContent.slice(0,40):'', badge:(c.querySelector('.we-billctl .badge')||{}).textContent||''};})()");
    t('outside: WE Mix card carries the billing control', before && before.hasCtl && before.segBtns === 3, JSON.stringify(before));
    await evl("(()=>{var b=document.querySelector('.we-sys-card[data-sys=\"we-mix\"] [data-billseg=\"we-mix:card\"]'); if(b)b.click(); return !!b;})()"); await sleep(1500);
    const after = await evl("(()=>{var c=document.querySelector('.we-sys-card[data-sys=\"we-mix\"]'); if(!c)return null; var sec=c.closest('.we-group-sec'); var h=sec?sec.querySelector('h2,h3,.we-group-head'):null; return {sectionHead: h?h.textContent.trim().slice(0,40):'', badge:(c.querySelector('.we-billctl .badge')||{}).textContent||'', pressed:(c.querySelector('[data-billseg=\"we-mix:card\"]')||{}).getAttribute?c.querySelector('[data-billseg=\"we-mix:card\"]').getAttribute('aria-pressed'):''};})()");
    t('outside: one tap moved WE Mix to كارت section + confirmed badge', after && /كارت/.test(after.sectionHead) && /مؤكد يدويًا/.test(after.badge) && after.pressed === 'true', JSON.stringify(after));
    await S('Page.reload', {}); await sleep(3500);
    await evl("location.hash='#systems'; true"); await sleep(1200);
    await evl("(()=>{var b=document.querySelector('.we-div-tile[data-div=\"Mobile\"]'); if(b)b.click(); return !!b;})()"); await sleep(1500);
    const persisted = await evl("(()=>{var c=document.querySelector('.we-sys-card[data-sys=\"we-mix\"]'); if(!c)return null; var sec=c.closest('.we-group-sec'); var h=sec?sec.querySelector('h2,h3,.we-group-head'):null; return {sectionHead: h?h.textContent.trim().slice(0,40):'', badge:(c.querySelector('.we-billctl .badge')||{}).textContent||''};})()");
    t('outside: move survives reload (server-persisted)', persisted && /كارت/.test(persisted.sectionHead) && /مؤكد يدويًا/.test(persisted.badge), JSON.stringify(persisted));
    /* system page header control */
    await evl("location.hash='#sys/we-mix'; true"); await sleep(1200);
    const hdr = await evl("(()=>{var k=document.querySelector('.we-keystrip [data-billctl]'); return {has:!!k, seg:k?k.querySelectorAll('[data-billseg]').length:0};})()");
    t('outside: system page header carries the same control', hdr && hdr.has && hdr.seg === 3, JSON.stringify(hdr));
    await evl("location.hash='#systems'; true"); await sleep(800);
    await evl("(()=>{var b=document.querySelector('.we-div-tile[data-div=\"Mobile\"]'); if(b)b.click(); return !!b;})()"); await sleep(900);

    /* ---- (2) FAB measurements: 390/360 x light/dark ---- */
    for (const w of [390, 360]) {
      await S('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 2, mobile: true });
      await sleep(400);
      for (const theme of ['light', 'dark']) {
        await evl("document.documentElement.dataset.theme=" + JSON.stringify(theme) + "; true"); await sleep(300);
        const m = await evl(MEASURE);
        const worst = m ? Math.max(...m.stops.map(s => s.interactiveInter)) : -1;
        const navW = m ? Math.max(...m.stops.map(s => s.navInter)) : -1;
        const hdrW = m ? Math.max(...m.stops.map(s => s.hdrInter)) : -1;
        const band = m ? Math.max(...m.stops.map(s => s.bandGap)) : -1;
        numbers.push(w + 'px ' + theme + ': fab ' + (m && m.fabW) + 'x' + (m && m.fabH) + ' touch=' + (m && m.touchAction) + ' bodyPad=' + (m && m.bodyPadBottom) + ' viewPad=' + (m && m.viewPadBottom) + ' bandGap=' + band + 'px navInter=' + navW + ' hdrInter=' + hdrW + ' interactiveInter=' + worst + ' stops=' + JSON.stringify(m && m.stops.map(s => [s.scroll, s.fabLeft, s.fabTop])));
        t('fab ' + w + ' ' + theme + ': 52px icon, zero nav/header/interactive intersection, no band',
          m && m.fabW === 52 && m.fabH === 52 && worst === 0 && navW === 0 && hdrW === 0 && band <= 8, numbers[numbers.length - 1]);
      }
    }
    /* drag -> snap + persist */
    await S('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(300);
    const drag = await evl(`(async () => {
      var fab = document.getElementById('aiFab');
      localStorage.removeItem('wesmart.fabPos');
      var r0 = fab.getBoundingClientRect();
      function pe(type,x,y){ fab.dispatchEvent(new PointerEvent(type,{pointerId:7,clientX:x,clientY:y,bubbles:true,pointerType:'touch'})); }
      pe('pointerdown', r0.left+26, r0.top+26);
      pe('pointermove', r0.left+180, r0.top-160);
      pe('pointermove', 330, 300);
      pe('pointerup', 330, 300);
      await new Promise(function(r){setTimeout(r,500);});
      var r1 = fab.getBoundingClientRect();
      return { left: Math.round(r1.left), top: Math.round(r1.top), saved: localStorage.getItem('wesmart.fabPos') };
    })()`);
    t('fab: drag snaps to edge + persists position', drag && drag.left === 390 - 12 - 52 && /"edge":"right"/.test(drag.saved || ''), JSON.stringify(drag));
    await S('Page.reload', {}); await sleep(2500);
    const kept = await evl("(()=>{var f=document.getElementById('aiFab'); var r=f.getBoundingClientRect(); return {left:Math.round(r.left), top:Math.round(r.top)};})()");
    t('fab: position kept after reload', kept && kept.left === 390 - 12 - 52, JSON.stringify(kept));
  } finally { chrome.kill('SIGKILL'); server.close(); }
  console.log('NUMBERS:\n' + numbers.join('\n'));
  console.log('amr-corrections-probe: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
