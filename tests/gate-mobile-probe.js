/* Gate P2 mobile probe (2026-12-11): measured verification of the mobile
   rendering fixes + P0 data visibility, real headless Chrome via CDP.
   390/360 light+dark: dash-sub not clipped, rings inside card (Wallet),
   «بدون تارجت» once per ring, home data-note (seeded 104/469 Feb+Mar 2026),
   FAB zero-intersection with rings at rest + scrolled, chat last bubble fully
   visible + wide column + one-line header sub, targets all-time strip +
   month-jump to 2026-02, badge/trace-row single-line samples, no h-overflow,
   font floor 11px. Run: node tests/gate-mobile-probe.js */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'vercel-site');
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

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const BASE = 'http://127.0.0.1:' + port + '/';
  const chromeBin = [process.env.CHROME_BIN, path.join(ROOT, '..', 'tools', 'pptr', 'chrome-headless-shell', 'linux-158.0.8127.107', 'chrome-headless-shell-linux64', 'chrome-headless-shell'), '/opt/meta-chromium/chrome'].find(c => c && fs.existsSync(c));
  if (!chromeBin) throw new Error('headless Chrome not found');
  const chrome = spawn(chromeBin, ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--remote-debugging-port=9343', '--user-data-dir=/tmp/gmchrome-' + Date.now(), '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 60 && !wsUrl; i++) {
    try { const r = await fetch('http://127.0.0.1:9343/json/version'); const j = await r.json(); wsUrl = j.webSocketDebuggerUrl; } catch (e) { await sleep(250); }
  }
  const ws = new WebSocket(wsUrl);
  await new Promise(r => ws.addEventListener('open', r, { once: true }));
  let msgId = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } });
  function send(method, params, sessionId) { return new Promise((res, rej) => { const id = ++msgId; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params: params || {}, ...(sessionId ? { sessionId } : {}) })); }); }
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S('Page.enable'); await S('Runtime.enable');
  async function evaluate(expr) {
    const r = await S('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result.value;
  }
  async function setViewport(w, h) { await S('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true }); }
  async function waitReady() {
    for (let i = 0; i < 40; i++) { const ok = await evaluate("!!(window.WEStore&&WEStore.state.K&&document.querySelector('.hp-hero,.dash-welcome'))"); if (ok) return true; await sleep(300); }
    return false;
  }

  await setViewport(390, 844);
  await S('Page.navigate', { url: BASE });
  await sleep(600);
  const b64u = s => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const tok = b64u(JSON.stringify({ v: 2, role: 'viewer', exp: Math.floor(Date.now() / 1000) + 3600, jti: 'gm-probe' })) + '.fakesig';
  /* seed 104/469 (Feb+Mar 2026) BEFORE app boot reads the store */
  const seed = `(function(){var evs=[],pays=[],n=0;var cats=[['fv',24],['fbb',22],['mobile',11]];
    cats.forEach(function(c){for(var i=0;i<c[1];i++){n++;evs.push({id:'e'+n,date:'2026-02-'+String(1+(n%28)).padStart(2,'0'),category:c[0],amount:100,unit:1});}});
    while(evs.length<104){n++;evs.push({id:'e'+n,date:'2026-03-'+String(1+(n%28)).padStart(2,'0'),category:'fbb',amount:100,unit:1});}
    for(var i=0;i<469;i++)pays.push({id:'p'+i,date:(i%2?'2026-02-':'2026-03-')+String(1+(i%28)).padStart(2,'0'),amount:50});
    localStorage.setItem('wesmart.events',JSON.stringify(evs));localStorage.setItem('wesmart.payments',JSON.stringify(pays));})();`;
  await evaluate(seed + "sessionStorage.setItem('wesmart.token', " + JSON.stringify(tok) + "); localStorage.setItem('wesmart.theme', JSON.stringify('light')); localStorage.setItem('wesmart.rememberUser', 'WE'); location.reload();");
  await sleep(800);
  check('ready', await waitReady());

  for (const theme of ['light', 'dark']) {
    await evaluate("localStorage.setItem('wesmart.theme', JSON.stringify('" + theme + "')); document.documentElement.dataset.theme='" + theme + "';");
    for (const w of [390, 360]) {
      await setViewport(w, 844);
      await evaluate("location.hash='#dashboard';");
      await sleep(700);
      const m = JSON.parse(await evaluate(`(function(){
        var R=function(e){return e?e.getBoundingClientRect():null;};
        var out={};
        var hero=document.querySelector('.hp-hero'), sub=document.querySelector('.dash-sub'), txt=document.querySelector('.dash-welcome-txt');
        out.subInHero = !!(hero&&sub&&R(sub).right<=R(hero).right+1&&R(sub).left>=R(hero).left-1);
        out.txtNoOverflow = txt ? (txt.scrollWidth<=txt.clientWidth+1) : false;
        out.txtSW = txt?txt.scrollWidth:-1; out.txtCW = txt?txt.clientWidth:-1;
        var card=document.querySelector('.hp-target'), rings=[...document.querySelectorAll('.hp-ring')];
        out.ringsCount=rings.length;
        var wallet=rings[rings.length-1];
        out.walletInCard = !!(card&&wallet&&R(wallet).left>=R(card).left-1&&R(wallet).right<=R(card).right+1);
        out.walletLeft=wallet?Math.round(R(wallet).left):-1; out.cardLeft=card?Math.round(R(card).left):-1;
        out.dupNoTarget = rings.map(function(r){return (r.textContent.match(/بدون تارجت/g)||[]).length;});
        var note=document.querySelector('.hp-datanote');
        out.datanote = note?note.textContent:'';
        var fab=document.getElementById('aiFab');
        out.fabHitRing=false;
        if(fab&&fab.style.display!=='none'){var fr=R(fab);rings.forEach(function(r){var rr=R(r);if(fr.left<rr.right&&fr.right>rr.left&&fr.top<rr.bottom&&fr.bottom>rr.top)out.fabHitRing=true;});}
        out.hOverflow = document.documentElement.scrollWidth>window.innerWidth+1;
        var minF=99; document.querySelectorAll('.hp-ring-lbl,.hp-ring-sub,.hp-ring-state,.dash-sub,.hp-datanote').forEach(function(e){var f=parseFloat(getComputedStyle(e).fontSize);if(f<minF)minF=f;});
        out.minFont=minF;
        return JSON.stringify(out);
      })()`));
      const tag = theme + ' ' + w + 'px';
      check(tag + ' dash-sub inside hero (not clipped)', m.subInHero && m.txtNoOverflow, 'sw=' + m.txtSW + ' cw=' + m.txtCW);
      check(tag + ' rings=5, Wallet inside card', m.ringsCount === 5 && m.walletInCard, 'walletLeft=' + m.walletLeft + ' cardLeft=' + m.cardLeft);
      check(tag + ' «بدون تارجت» ≤1 per ring', m.dupNoTarget.every(x => x <= 1), JSON.stringify(m.dupNoTarget));
      check(tag + ' home data-note shows 104/469', m.datanote.includes('104') && m.datanote.includes('469'), m.datanote.slice(0, 90));
      check(tag + ' FAB zero-intersection with rings (rest)', !m.fabHitRing);
      check(tag + ' no horizontal overflow', !m.hOverflow);
      check(tag + ' font floor ≥11px', m.minFont >= 11, String(m.minFont));
      /* scrolled: target card near bottom, FAB must still not cover rings */
      await evaluate("(function(){var v=document.getElementById('view');var c=document.querySelector('.hp-target');if(v&&c){v.scrollTop=c.offsetTop-40;}})();");
      await sleep(900);
      const fab2 = await evaluate("(function(){var fab=document.getElementById('aiFab');if(!fab||fab.style.display==='none')return false;var fr=fab.getBoundingClientRect();var hit=false;document.querySelectorAll('.hp-ring').forEach(function(r){var rr=r.getBoundingClientRect();if(fr.left<rr.right&&fr.right>rr.left&&fr.top<rr.bottom&&fr.bottom>rr.top)hit=true;});return hit;})()");
      check(tag + ' FAB zero-intersection with rings (scrolled)', !fab2);
      await evaluate("(function(){var v=document.getElementById('view');if(v)v.scrollTop=0;})();");
      /* fresh dashboard entry: rest position BEFORE any scroll —
         live P3-2 repro (robot rested over Wallet sub-labels on
         entry; cleared only after scrolling). Measure early (500ms)
         and settled (3s) intersections with the Wallet labels. */
      await evaluate("location.hash='#systems';");
      await sleep(600);
      await evaluate("location.hash='#dashboard';");
      await sleep(500);
      const walletHit = "(function(){var fab=document.getElementById('aiFab');if(!fab||fab.style.display==='none')return false;var fr=fab.getBoundingClientRect();var rings=[...document.querySelectorAll('.hp-ring')];var w=rings[rings.length-1];if(!w)return false;var hit=false;w.querySelectorAll('.hp-ring-lbl,.hp-ring-sub,.hp-ring-state').forEach(function(r){var rr=r.getBoundingClientRect();if(fr.left<rr.right&&fr.right>rr.left&&fr.top<rr.bottom&&fr.bottom>rr.top)hit=true;});return hit;})()";
      check(tag + ' FAB zero-overlap Wallet labels (fresh entry, 500ms)', !(await evaluate(walletHit)));
      await sleep(2500);
      check(tag + ' FAB zero-overlap Wallet labels (fresh entry, settled)', !(await evaluate(walletHit)));
      /* live polish 2026-12-11: the robot still clipped the LEFT EDGE
         of the Wallet progress CIRCLE (and its «—» dash) at rest
         while labels were clear — measure FAB ∩ (ring circle svg +
         vis wrapper + pct + labels) for EVERY ring, fresh entry. */
      const circleHit = "(function(){var fab=document.getElementById('aiFab');if(!fab||fab.style.display==='none')return false;var fr=fab.getBoundingClientRect();var hit=false;document.querySelectorAll('.hp-ring-svg,.hp-ring-vis,.hp-ring-pct,.hp-ring-lbl,.hp-ring-sub,.hp-ring-state').forEach(function(r){var rr=r.getBoundingClientRect();if(rr.width&&fr.left<rr.right&&fr.right>rr.left&&fr.top<rr.bottom&&fr.bottom>rr.top)hit=true;});return hit;})()";
      check(tag + ' FAB zero-intersection ring circles+pct+labels (fresh entry, settled)', !(await evaluate(circleHit)));
      await evaluate("(function(){var v=document.getElementById('view');var c=document.querySelector('.hp-target');if(v&&c){v.scrollTop=c.offsetTop-40;}})();");
      await sleep(900);
      check(tag + ' FAB zero-intersection ring circles+pct+labels (scrolled)', !(await evaluate(circleHit)));
      await evaluate("(function(){var v=document.getElementById('view');if(v)v.scrollTop=0;})();");
    }
  }

  /* chat checks at 390 light — LIVE sequence (2026-12-11): home ctx
     first, then Q11, then Q14, exactly like the phone verification */
  await evaluate("localStorage.setItem('wesmart.theme', JSON.stringify('light')); document.documentElement.dataset.theme='light';");
  await setViewport(390, 844);
  await evaluate("location.hash='#assistant';");
  await sleep(700);
  await evaluate("(function(){var i=document.getElementById('chatInput');i.value='هوم انترنت';document.getElementById('chatSend').click();})();");
  await sleep(2000);
  await evaluate("(function(){var i=document.getElementById('chatInput');i.value='سعر اجدع';document.getElementById('chatSend').click();})();");
  await sleep(2500);
  const q11ui = await evaluate("(function(){var b=document.getElementById('chatBox');var t=b?b.textContent:'';return ['15.00','19.00','22.50','30.00','44.00'].every(function(x){return t.includes(x);});})()");
  check('chat Q11 after home ctx (UI): five tiers', q11ui);
  await evaluate("(function(){var i=document.getElementById('chatInput');i.value='سعر رحلة للقمر';document.getElementById('chatSend').click();})();");
  await sleep(2500);
  const q14ui = await evaluate("(function(){var b=document.getElementById('chatBox');var t=b?b.textContent:'';var i=t.lastIndexOf('رحلة للقمر');var tail=i>=0?t.slice(i):'';return tail.includes('المعلومة دي مش موجودة عندي في المصادر المتاحة')&&!tail.includes('مش لاقي باقة بالاسم ده');})()");
  check('chat Q14 after ctx (UI): exact admission', q14ui);
  const cm = JSON.parse(await evaluate(`(function(){
    var box=document.getElementById('chatBox'); var out={};
    var msgs=[...box.querySelectorAll('.msg')]; var last=msgs[msgs.length-1];
    out.lastVisible = !!(last&&last.getBoundingClientRect().bottom<=box.getBoundingClientRect().bottom+2);
    out.lastBottom=last?Math.round(last.getBoundingClientRect().bottom):-1; out.boxBottom=Math.round(box.getBoundingClientRect().bottom);
    var bot=msgs.filter(function(x){return x.classList.contains('bot');}).pop();
    out.botRatio = bot?Math.round(bot.getBoundingClientRect().width/box.clientWidth*100)/100:0;
    var sub=document.querySelector('.chat-head-sub'); out.subH=sub?Math.round(sub.getBoundingClientRect().height):-1;
    out.answerHas44 = box.textContent.includes('44.00');
    return JSON.stringify(out);
  })()`));
  check('chat last bubble fully visible after send', cm.lastVisible, 'lastBottom=' + cm.lastBottom + ' boxBottom=' + cm.boxBottom);
  const actVis = await evaluate("(function(){var b=document.getElementById('chatBox');var fbs=b?[...b.querySelectorAll('[data-fb]')]:[];var last=fbs[fbs.length-1];if(!last)return false;var r=last.getBoundingClientRect();var br=b.getBoundingClientRect();return r.bottom<=br.bottom+2&&r.top>=br.top-2;})()");
  check('chat newest «إجابة غلط؟» action row fully visible', actVis);
  check('chat bot column wide (≥85% of box)', cm.botRatio >= 0.85, String(cm.botRatio));
  check('chat header sub one line (≤22px)', cm.subH > 0 && cm.subH <= 22, String(cm.subH));
  check('chat Q11 live in UI: Agda3 44.00 present', cm.answerHas44);

  /* targets view: all-time strip + month jump */
  await evaluate("location.hash='#targets';");
  await sleep(700);
  const tm = JSON.parse(await evaluate(`(function(){
    var strip=document.querySelector('.tgt-alltime'); var out={};
    out.strip = strip?strip.textContent:'';
    var chip=document.querySelector('[data-monthjump="2026-02"]');
    out.hasFebChip=!!chip;
    if(chip)chip.click();
    return JSON.stringify(out);
  })()`));
  check('targets all-time strip shows 104/469', tm.strip.includes('104') && tm.strip.includes('469'), tm.strip.slice(0, 100));
  check('targets Feb-2026 jump chip exists', tm.hasFebChip);
  await sleep(600);
  const tm2 = JSON.parse(await evaluate(`(function(){
    var pick=document.getElementById('mPick'); var out={month:pick?pick.value:''};
    out.text=document.getElementById('view').textContent.slice(0,400);
    return JSON.stringify(out);
  })()`));
  check('targets month jump lands on 2026-02', tm2.month === '2026-02', tm2.month);

  /* live P3: strip must render at ZERO events too (empty device store) */
  await evaluate("(function(){localStorage.setItem('wesmart.events','[]');localStorage.setItem('wesmart.payments','[]');location.hash='#dashboard';location.reload();})();");
  await sleep(900);
  check('ready after zero-seed reload', await waitReady());
  await evaluate("location.hash='#targets';");
  await sleep(800);
  const zm = JSON.parse(await evaluate(`(function(){
    var strip=document.querySelector('.tgt-alltime'); var out={};
    out.strip = strip?strip.textContent:'';
    out.chips = document.querySelectorAll('[data-monthjump]').length;
    return JSON.stringify(out);
  })()`));
  check('targets strip visible at 0 events (0/0 + guidance)', zm.strip.includes('0 عملية بيع') && zm.strip.includes('0 مدفوعة'), zm.strip.slice(0, 110));
  check('targets no month chips at 0 events', zm.chips === 0, String(zm.chips));
  /* robot at rest AFTER async home paint settles (live overlap repro) */
  await evaluate("location.hash='#dashboard';");
  await sleep(1900);
  const fabRest = await evaluate("(function(){var fab=document.getElementById('aiFab');if(!fab||fab.style.display==='none')return false;var fr=fab.getBoundingClientRect();var hit=false;document.querySelectorAll('.hp-ring,.hp-ring-svg,.hp-ring-vis,.hp-ring-pct,.hp-ring-sub,.hp-ring-lbl,.hp-ring-state').forEach(function(r){var rr=r.getBoundingClientRect();if(fr.left<rr.right&&fr.right>rr.left&&fr.top<rr.bottom&&fr.bottom>rr.top)hit=true;});return hit;})()");
  check('FAB zero-overlap with ring labels at rest (post-paint)', !fabRest);

  /* badge + trace-row CSS samples (admin surfaces; real classes, measured) */
  await setViewport(360, 800);
  const bm = JSON.parse(await evaluate(`(function(){
    var host=document.createElement('div'); host.style.width='328px';
    host.innerHTML='<div class="card"><div class="kv"><span><b dir="ltr">*990*21#</b> — إلغاء نيترو إكس<br><span class="muted small">نظام نيترو · العملية المقترحة: إلغاء · الثقة: متوسطة</span></span><span class="badge amber">قيد التأكيد</span></div></div>'+
      '<div class="trace-row"><span class="trace-q"><b dir="ltr">REQ-20261211-0042</b> — سعر رحلة للقمر</span><span class="muted small trace-ts" dir="ltr">2026-12-11 03:47:12</span><button class="btn ghost sm trace-btn">عرض التتبع</button></div>';
    document.body.appendChild(host);
    var badge=host.querySelector('.badge'); var br=badge.getBoundingClientRect();
    var ts=host.querySelector('.trace-ts'); var btn=host.querySelector('.trace-btn');
    var cs=getComputedStyle(badge); var out={badgeH:Math.round(br.height), badgeW:Math.round(br.width), tsH:Math.round(ts.getBoundingClientRect().height), btnVisible: btn.getBoundingClientRect().right<=host.getBoundingClientRect().right+1, ws:cs.whiteSpace, ow:cs.overflowWrap, fx:cs.flex, mw:cs.minWidth, disp:cs.display, kvW:Math.round(host.querySelector('.kv').getBoundingClientRect().width), sh:badge.scrollHeight, lh:cs.lineHeight, fs:cs.fontSize, txt:badge.textContent, rects:(function(){var r=document.createRange();r.selectNodeContents(badge);return r.getClientRects().length;})()};
    host.remove();
    return JSON.stringify(out);
  })()`));
  check('badge «قيد التأكيد» single line (h≤30, text rects=1)', bm.badgeH <= 30 && bm.rects === 1, 'h=' + bm.badgeH + ' w=' + bm.badgeW + ' rects=' + bm.rects);
  /* live P3: conflict-list context («المصادر والتعارضات») — real kbadmin markup */
  const cf = JSON.parse(await evaluate(`(function(){
    var host=document.createElement('div'); host.style.width='328px';
    host.innerHTML='<div class="card" style="margin-bottom:10px"><div class="kv"><span><b>سعر WE Gold 600 للموظفين</b><br><span class="muted small">تعارض بين جدول WE وسعر البيع المعروض في النظام الحالي للموظفين</span></span><span class="badge cf-status amber">⏳ قيد التأكيد</span></div></div>';
    document.body.appendChild(host);
    var badge=host.querySelector('.cf-status'); var br=badge.getBoundingClientRect();
    var r=document.createRange(); r.selectNodeContents(badge);
    var out={h:Math.round(br.height), w:Math.round(br.width), rects:r.getClientRects().length, inCard: br.right<=host.getBoundingClientRect().right+1};
    host.remove();
    return JSON.stringify(out);
  })()`));
  check('conflict-list badge one line (h≤30, rects=1, inside card)', cf.h <= 30 && cf.rects === 1 && cf.inCard, 'h=' + cf.h + ' w=' + cf.w + ' rects=' + cf.rects);
  check('trace timestamp single line (h≤24)', bm.tsH <= 24, String(bm.tsH));
  check('trace button inside row', bm.btnVisible);

  console.log('\ngate-mobile-probe: ' + (failures.length ? failures.length + ' FAILURES' : 'ALL PASS'));
  failures.forEach(f => console.log('  - ' + f));
  chrome.kill(); server.close();
  process.exit(failures.length ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
