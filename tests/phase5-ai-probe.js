/* Redesign Phase 5 AI Workspace probe — real headless Chrome via CDP.
   Serves vercel-site locally, signs in as viewer (session injection), seeds a
   rich conversation, measures overflow/clip/FAB/contrast/touch/font at
   9 widths x light+dark, then walks the workspace at 390 + 1440:
   cheapest-home answer with package actions -> fee leads with 115.65 ->
   unknown package honest not-found -> copy answer -> error bubble + retry ->
   suggestion chip -> roleplay persona + fallback label -> coach entry ->
   wizard entry -> clear (confirm) -> keyboard-up emulation -> FAB from a
   system page -> desktop context panel (mirrored chips, ctx label, quick
   actions). Screenshots to redesign-phase5-shots/.
   Baseline mode: PHASE5_MEASURE_ONLY=1 PHASE5_OUT=redesign-scratch/phase5-measure-before.json
   Run: CHROME_BIN=/opt/meta-chromium/chrome node tests/phase5-ai-probe.js */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'vercel-site');
const SHOTS = path.join(ROOT, 'redesign-phase5-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const MEASURE_ONLY = process.env.PHASE5_MEASURE_ONLY === '1';
const OUT_JSON = process.env.PHASE5_OUT || path.join(ROOT, 'redesign-scratch', 'phase5-measure-after.json');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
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
let checkCount = 0;
function check(name, cond, extra) {
  checkCount++;
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures.push(name + (extra ? ' (' + extra + ')' : ''));
}

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const BASE = 'http://127.0.0.1:' + port + '/';
  const CHROME = process.env.CHROME_BIN || (fs.existsSync(path.join(ROOT, '..', 'tools', 'pptr', 'chrome-headless-shell', 'linux-158.0.8127.107', 'chrome-headless-shell-linux64', 'chrome-headless-shell')) ? path.join(ROOT, '..', 'tools', 'pptr', 'chrome-headless-shell', 'linux-158.0.8127.107', 'chrome-headless-shell-linux64', 'chrome-headless-shell') : '/tmp/pptr/chrome-headless-shell/linux-158.0.8127.107/chrome-headless-shell-linux64/chrome-headless-shell');
  const chromeArgs = ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--remote-debugging-port=9336', '--user-data-dir=/tmp/p5chrome-' + Date.now(), '--window-size=1440,900'];
  if (!CHROME.includes('headless-shell')) chromeArgs.push('--headless=new');
  chromeArgs.push('about:blank');
  const chrome = spawn(CHROME, chromeArgs, { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 50 && !wsUrl; i++) {
    try { const j = await (await fetch('http://127.0.0.1:9336/json/version')).json(); wsUrl = j.webSocketDebuggerUrl; }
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
  try { await send('Browser.grantPermissions', { origin: BASE.replace(/\/$/, ''), permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }); } catch (e) {}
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
  async function setViewport(w, h) {
    await S('Emulation.setDeviceMetricsOverride', { width: w, height: h || (w < 1024 ? 800 : 900), deviceScaleFactor: 1, mobile: w < 1024 });
    await sleep(150);
  }
  async function shot(name) {
    const r = await S('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64'));
    console.log('shot', name);
  }
  async function botState() {
    return evaluate(`(() => {
      var b=document.getElementById('chatBox'); if(!b) return null;
      var bots=b.querySelectorAll('.msg.bot'); var last=bots[bots.length-1];
      var body=last?last.querySelector('.msg-body'):null;
      return { typing: !!b.querySelector('.is-typing,.typing'), n: bots.length,
        users: b.querySelectorAll('.msg.user').length,
        lastBody: body?body.textContent:'', lastHtml: body?body.innerHTML:'',
        lastCls: last?last.className:'' };
    })()`);
  }
  async function ask(q, expect, timeoutMs) {
    const before = await botState();
    const n0 = before ? before.n : 0;
    await evaluate("var i=document.getElementById('chatInput'); i.focus(); i.value=" + JSON.stringify(q) + "; document.getElementById('chatSend').click();");
    const t0 = Date.now();
    while (Date.now() - t0 < (timeoutMs || 10000)) {
      const st = await botState();
      if (st && !st.typing && st.n > n0 && st.lastBody.includes(expect)) { await sleep(400); return await botState(); }
      await sleep(250);
    }
    return await botState();
  }
  const MEASURE = `(() => {
    function R(el){if(!el||!el.getBoundingClientRect)return{left:0,right:0,top:0,bottom:0,width:0,height:0};var r=el.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};}
    function lum(c){var m=/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/.exec(c||'');if(!m)return null;var f=function(x){x=+x/255;return x<=0.03928?x/12.92:Math.pow((x+0.055)/1.055,2.4)};return 0.2126*f(m[1])+0.7152*f(m[2])+0.0722*f(m[3]);}
    function alpha(c){var m=/rgba\\(\\d+,\\s*\\d+,\\s*\\d+,\\s*([\\d.]+)\\)/.exec(c||'');return m?parseFloat(m[1]):1;}
    function effBg(el){var n=el;while(n){var cs=getComputedStyle(n);var bg=cs.backgroundColor;if(bg&&alpha(bg)>0)return bg;var bi=cs.backgroundImage;if(bi&&bi!=='none'){var m=/rgba?\\(\\d+,\\s*\\d+,\\s*\\d+(?:,\\s*[\\d.]+)?\\)/.exec(bi);if(m)return m[0];}n=n.parentElement;}return document.documentElement.dataset.theme==='dark'?'rgb(18,16,26)':'rgb(255,255,255)';}
    function ratio(fg,bg){var l1=lum(fg),l2=lum(bg);if(l1==null||l2==null)return 99;return Math.round(((Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05))*100)/100;}
    var view=document.getElementById('view'); if(!view)return{overflow:-1,clip:-1,clipWhat:'noview',fabMax:-1,minContrast:0,worstContrast:'noview',minTouch:0,worstTouch:'',minFont:0,worstFont:''}; var viewR=R(view);
    var out={overflow:document.documentElement.scrollWidth-window.innerWidth, clip:0, clipWhat:''};
    view.querySelectorAll('*').forEach(function(el){
      if(el.closest && (el.closest('.tblwrap')||el.closest('.msg-body')))return;
      var r=el.getBoundingClientRect(); if(r.width===0||r.height===0)return;
      if(r.right>viewR.right+1.5||r.left<viewR.left-1.5){out.clip++; if(!out.clipWhat)out.clipWhat=(el.className||el.tagName)+' r='+Math.round(r.right)+' vr='+Math.round(viewR.right);}
    });
    var fab=document.getElementById('aiFab'); out.fabMax=0;
    function clipR(r,b){var l=Math.max(r.left,b.left),rt=Math.min(r.right,b.right),t=Math.max(r.top,b.top),bt=Math.min(r.bottom,b.bottom);if(rt<=l||bt<=t)return null;return{left:l,right:rt,top:t,bottom:bt};}
    if(fab&&R(fab).width>0&&getComputedStyle(fab).display!=='none'){var fr=R(fab);var zone={left:fr.left,right:fr.right,top:fr.top,bottom:fr.bottom};var ring=fab.querySelector('.fab-ring');if(ring){var cx=(fr.left+fr.right)/2,cy=(fr.top+fr.bottom)/2;var hw=(fr.width/2+5)*1.18,hh=(fr.height/2+5)*1.18;zone={left:Math.min(zone.left,cx-hw),right:Math.max(zone.right,cx+hw),top:Math.min(zone.top,cy-hh),bottom:Math.max(zone.bottom,cy+hh)};}
    view.querySelectorAll('*').forEach(function(el){var r=el.getBoundingClientRect();if(r.width===0||r.height===0)return;var c=clipR({left:r.left,right:r.right,top:r.top,bottom:r.bottom},viewR);if(!c)return;var w=Math.min(zone.right,c.right)-Math.max(zone.left,c.left);var h=Math.min(zone.bottom,c.bottom)-Math.max(zone.top,c.top);if(w>0&&h>0)out.fabMax=Math.max(out.fabMax,Math.round(w*h));});}
    var minRatio=99,worstC='';
    view.querySelectorAll('.chat-head-t,.chat-head-sub,.msg-body,.msg.user .msg-body,.msg-name,.msg-time,.msg-copy,.msg-retry,.ai-thinking,.chat-hint,.ai-panel h2,.ai-panel p,.ai-ctx-name,.ai-ctx-pkg,.chat-ok,.chat-warn,.msg-body .muted.small,.chat-meta,.coach-note,.suggest-item,.msg-body .badge,.ai-panel-action,.chat-inputrow input,.view-title,#chatChips .chip,.ai-panel-chips .chip,.chat-actions .btn,.msg-body a,.chat-item').forEach(function(el){
      var r=R(el); if(r.width===0)return; var cs=getComputedStyle(el);
      var txt=(el.textContent||el.value||'').trim();
      if(txt){var rt=ratio(cs.color,effBg(el));if(rt<minRatio){minRatio=rt;worstC=(el.className||'')+' '+txt.slice(0,24);}}
    });
    out.minContrast=minRatio; out.worstContrast=worstC;
    var minTouch=999,worstT='';
    view.querySelectorAll('button,select,summary,input:not([type="checkbox"])').forEach(function(el){var r=R(el);if(r.width===0||r.height===0)return;var m=Math.min(r.width,r.height);if(m<minTouch){minTouch=Math.round(m*10)/10;worstT=(el.className||el.tagName)+' '+(el.textContent||'').trim().slice(0,20);}});
    view.querySelectorAll('a.btn,a.we-touch-link,.msg-body a,label.chk').forEach(function(el){var r=R(el);if(r.width===0||r.height===0)return;if(r.height<minTouch){minTouch=Math.round(r.height*10)/10;worstT='link '+(el.textContent||'').trim().slice(0,20);}});
    out.minTouch=minTouch; out.worstTouch=worstT;
    var minFont=99,worstF='';
    view.querySelectorAll('*').forEach(function(el){
      if(el.children && el.children.length)return;
      var txt=(el.textContent||'').trim(); if(!txt)return;
      var r=R(el); if(r.width===0)return;
      var fs=parseFloat(getComputedStyle(el).fontSize);
      if(fs<minFont){minFont=fs;worstF=(el.className||el.tagName)+' '+txt.slice(0,20);}
    });
    out.minFont=minFont; out.worstFont=worstF;
    return out;
  })()`;

  await S('Page.navigate', { url: BASE });
  await sleep(600);
  /* viewer session + one OLD stored message (no ts) to prove honest rendering */
  await evaluate("sessionStorage.setItem('wesmart.session', JSON.stringify({role:'viewer',user:'WE',ts:Date.now()})); localStorage.setItem('wesmart.theme', JSON.stringify('light')); localStorage.setItem('wesmart.chat', JSON.stringify([{role:'bot',html:'رسالة قديمة محفوظة من قبل تحديث مساحة العمل — سعر تجريبي 42.05 ج/شهر شامل الضريبة.'}])); location.reload();");
  await sleep(800);
  check('ready', await waitReady());
  await setViewport(390);
  await evaluate("location.hash='#assistant';");
  await sleep(800);
  const opened = await evaluate("!!document.getElementById('chatBox')");
  check('workspace opens', opened === true);
  if (!MEASURE_ONLY) {
    const oldMsg = await evaluate(`(() => {
      var b=document.querySelector('#chatBox .msg.bot'); if(!b) return null;
      return { time: !!b.querySelector('.msg-time'), copy: !!b.querySelector('[data-copy-answer]'),
        copyLabel: (b.querySelector('[data-copy-answer]')||{}).getAttribute ? b.querySelector('[data-copy-answer]').getAttribute('aria-label') : null,
        role: document.getElementById('chatBox').getAttribute('role'),
        live: document.getElementById('chatBox').getAttribute('aria-live'),
        inputLabel: document.getElementById('chatInput').getAttribute('aria-label'),
        robot: !!b.querySelector('.msg-av svg'), panel: !!document.querySelector('.ai-panel') };
    })()`);
    check('old stored message: no fake timestamp', oldMsg && oldMsg.time === false, JSON.stringify(oldMsg));
    check('old stored message: copy action present', oldMsg && oldMsg.copy === true && oldMsg.copyLabel === 'نسخ الإجابة', JSON.stringify(oldMsg));
    check('a11y: chatBox role=log aria-live=polite', oldMsg && oldMsg.role === 'log' && oldMsg.live === 'polite', JSON.stringify(oldMsg));
    check('a11y: input aria-label + robot SVG avatar', oldMsg && !!oldMsg.inputLabel && oldMsg.robot === true, JSON.stringify(oldMsg));
    check('workspace: context panel in DOM', oldMsg && oldMsg.panel === true);
  }

  /* seed rich conversation for measurements */
  let st = await ask('أرخص نت للبيت', '171');
  check('seed: cheapest home answer 171', st && st.lastBody.includes('171'), st && st.lastBody.slice(0, 120));
  st = await ask('رسوم نقل الخط داخل العقار كام؟', '115.65');
  check('seed: fee answer 115.65', st && st.lastBody.includes('115.65'), st && st.lastBody.slice(0, 120));
  st = await ask('سعر WE Gold 600', '751.86');
  check('seed: Gold 600 answer 751.86', st && st.lastBody.includes('751.86'), st && st.lastBody.slice(0, 120));

  /* ---- measurements: 9 widths x light+dark ---- */
  const WIDTHS = [360, 375, 390, 414, 430, 768, 1024, 1366, 1440];
  const measures = [];
  for (const theme of ['light', 'dark']) {
    await evaluate("document.documentElement.dataset.theme='" + theme + "';");
    for (const w of WIDTHS) {
      await setViewport(w);
      await evaluate("var b=document.getElementById('chatBox'); if(b) b.scrollTop=b.scrollHeight;");
      await sleep(250);
      let m = await evaluate(MEASURE).catch(() => null);
      if (!m || m.overflow === -1) { await sleep(600); m = await evaluate(MEASURE); }
      measures.push({ theme, w, ...m });
      check(theme + ' ' + w + ' workspace: overflow 0', m.overflow === 0, 'overflow=' + m.overflow);
      check(theme + ' ' + w + ' workspace: no clipped content', m.clip === 0, 'clip=' + m.clip + ' ' + m.clipWhat);
      check(theme + ' ' + w + ' workspace: FAB 0', m.fabMax === 0, 'fab=' + m.fabMax);
      check(theme + ' ' + w + ' workspace: contrast>=4.5', m.minContrast >= 4.5, m.minContrast + ' ' + m.worstContrast);
      check(theme + ' ' + w + ' workspace: touch>=44', m.minTouch >= 44, 'min=' + m.minTouch + ' ' + m.worstTouch);
      check(theme + ' ' + w + ' workspace: font>=11', m.minFont >= 11, 'min=' + m.minFont + ' ' + m.worstFont);
      if (!MEASURE_ONLY) {
        if (w === 390 && theme === 'light') await shot('workspace-390-light');
        if (w === 390 && theme === 'dark') await shot('workspace-390-dark');
        if (w === 1440 && theme === 'light') await shot('workspace-1440-light');
        if (w === 1440 && theme === 'dark') await shot('workspace-1440-dark');
      }
    }
  }
  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
  fs.writeFileSync(OUT_JSON, JSON.stringify({ mode: MEASURE_ONLY ? 'before' : 'after', measures }, null, 1));
  console.log('measures written', OUT_JSON);
  if (MEASURE_ONLY) {
    console.log('MEASURE-ONLY DONE checks=' + checkCount + ' failures=' + failures.length + (failures.length ? ' :: ' + failures.join(' | ') : ''));
    try { ws.close(); } catch (e) {}
    chrome.kill(); server.close();
    process.exit(0);
  }

  /* ---- functional walk at 390 light ---- */
  await evaluate("document.documentElement.dataset.theme='light';");
  await setViewport(390);
  await evaluate("location.hash='#assistant';");
  await sleep(600);
  /* clear to a clean walk start */
  await evaluate("document.getElementById('chatClear').click();");
  await sleep(500);
  await evaluate("document.getElementById('cfYes').click();");
  await sleep(600);
  const cleared0 = await evaluate("document.querySelectorAll('#chatBox .msg').length");
  check('walk: clear empties to welcome only', cleared0 === 1, 'msgs=' + cleared0);
  const welcomeTs = await evaluate("var t=document.querySelector('#chatBox .msg.bot .msg-time'); t ? t.textContent.trim() : ''");
  check('walk: new welcome has HH:MM timestamp', /^\d{2}:\d{2}$/.test(welcomeTs), welcomeTs);

  /* ask cheapest with loading capture */
  await evaluate("var i=document.getElementById('chatInput'); i.focus(); i.value='أرخص نت للبيت'; document.getElementById('chatSend').click();");
  await sleep(200);
  const loading = await evaluate(`(() => {
    var t=document.querySelector('#chatBox .is-typing'); if(!t) return null;
    return { role: t.getAttribute('role'), text: t.textContent.includes('جارٍ التفكير'), dots: !!t.querySelector('.typing'), robot: !!t.querySelector('.msg-av svg') };
  })()`);
  check('walk: loading = robot + جارٍ التفكير + dots + role=status', loading && loading.role === 'status' && loading.text && loading.dots && loading.robot, JSON.stringify(loading));
  await shot('walk-loading-390');
  for (let i = 0; i < 40; i++) { const s2 = await botState(); if (s2 && !s2.typing && s2.lastBody.includes('171')) break; await sleep(250); }
  const cheap = await evaluate(`(() => {
    var bodies=[...document.querySelectorAll('#chatBox .msg.bot .msg-body')];
    var hit=bodies.find(function(b){return b.textContent.includes('171');});
    var srcA=hit?hit.querySelector('a[href*="te.eg"]'):null;
    return { found: !!hit, item: !!(hit && hit.querySelector('.chat-item')), detail: !!(hit && hit.querySelector('[data-detail]')),
      actions: !!(hit && hit.querySelector('.chat-actions')), source: !!(srcA && srcA.textContent.includes('المصدر الرسمي')) };
  })()`);
  check('walk: cheapest answer renders package card + actions', cheap.found && cheap.item && cheap.detail && cheap.actions, JSON.stringify(cheap));
  check('walk: answer carries official source link', cheap.source === true, JSON.stringify(cheap));
  await shot('walk-answer-390');
  /* in-answer quick action: package detail deep link */
  await evaluate("var b=[...document.querySelectorAll('#chatBox .msg.bot .msg-body [data-detail]')].pop(); if(b) b.click();");
  await sleep(700);
  const modal = await evaluate("({open: !!document.querySelector('.modal'), hash: location.hash})");
  check('walk: in-answer detail opens package (#pkg)', modal.open && modal.hash.startsWith('#pkg/'), JSON.stringify(modal));
  await evaluate("history.back();");
  await sleep(800);
  check('walk: back returns to workspace', await evaluate("!!document.getElementById('chatBox')") === true);
  /* price answer: full quick actions (detail + قارنها + system page) + source chips */
  st = await ask('سعر WE Space SUPER 250', '450.30');
  const priceActs = await evaluate(`(() => {
    var bodies=[...document.querySelectorAll('#chatBox .msg.bot .msg-body')];
    var hit=bodies[bodies.length-1];
    return { detail: !!hit.querySelector('[data-detail]'), compare: !!hit.querySelector('[data-chat-send]'),
      sys: !!hit.querySelector('[data-sys]'), srcChip: !!hit.querySelector('.muted.small'), ok: !!hit.querySelector('.chat-ok') };
  })()`);
  check('walk: price answer quick actions + source chips', priceActs.detail && priceActs.compare && priceActs.sys && priceActs.srcChip && priceActs.ok, JSON.stringify(priceActs));
  /* in-answer system deep link */
  await evaluate("var b=document.querySelector('#chatBox .msg.bot:last-of-type .msg-body [data-sys]') || [...document.querySelectorAll('#chatBox .msg.bot .msg-body [data-sys]')].pop(); if(b) b.click();");
  await sleep(800);
  check('walk: in-answer system link opens system page', await evaluate("location.hash") === '#sys/we-space');
  await evaluate("location.hash='#assistant';");
  await sleep(700);
  /* in-answer compare action */
  await evaluate("var b=[...document.querySelectorAll('#chatBox .msg.bot .msg-body [data-chat-send]')].find(function(x){return x.dataset.chatSend.indexOf('قارن')===0;}); if(b) b.click();");
  await sleep(300);
  let cmpOk = false;
  for (let i = 0; i < 40; i++) { const s2 = await botState(); if (s2 && !s2.typing && s2.lastBody.includes('مقارنة')) { cmpOk = true; break; } await sleep(250); }
  check('walk: in-answer «قارنها» sends comparison', cmpOk === true);

  /* fee leads with 115.65 */
  st = await ask('رسوم نقل الخط داخل العقار كام؟', '115.65');
  const firstNum = st ? (st.lastBody.match(/[\d,]+\.\d+|[\d,]+/) || [])[0] : '';
  check('walk: fee answer leads with 115.65', firstNum === '115.65', 'first=' + firstNum + ' :: ' + (st ? st.lastBody.slice(0, 120) : ''));
  await shot('walk-fee-390');

  /* unknown package: honest not-found, no invented price. Asked in a fresh
     conversation: with an active ctx the (untouched) engine answers unknown
     names with the context system's listing instead — verified pre-existing
     behavior; fresh ctx returns the honest not-found (baseline s25). */
  await evaluate("document.getElementById('chatClear').click();");
  await sleep(500);
  await evaluate("document.getElementById('cfYes').click();");
  await sleep(600);
  st = await ask('سعر باقة زينو', 'مش لاقي باقة بالاسم ده');
  check('walk: زينو honest not-found', st && st.lastBody.includes('مش لاقي باقة بالاسم ده'), st && st.lastBody.slice(0, 140));
  check('walk: زينو invents no price', st && !/\d+\.\d{2}\s*ج\/شهر/.test(st.lastBody), st && st.lastBody.slice(0, 140));
  await shot('walk-notfound-390');

  /* copy answer */
  await evaluate("var c=[...document.querySelectorAll('#chatBox .msg.bot [data-copy-answer]')].pop(); if(c){c.scrollIntoView(); c.click();}");
  await sleep(600);
  const toastTxt = await evaluate("(document.querySelector('.toast')||{}).textContent||''");
  check('walk: copy answer toast', toastTxt.includes('اتنسخت الإجابة'), toastTxt);
  let clip = '';
  try { clip = await evaluate("navigator.clipboard.readText()"); } catch (e) {}
  check('walk: clipboard holds answer plain text', clip.includes('زينو') || clip.includes('مش لاقي'), clip.slice(0, 80));
  const copyH = await evaluate("var c=document.querySelector('#chatBox .msg.bot [data-copy-answer]'); c ? Math.round(c.getBoundingClientRect().height) : 0");
  check('walk: copy button >=44px', copyH >= 44, 'h=' + copyH);

  /* error bubble + retry (probe-only fault injection; logic files untouched) */
  await evaluate("window.__p5orig = window.WEChat.answer; window.WEChat.answer = function(){ throw new Error('probe-fault'); };");
  st = await ask('سعر WE Gold 600', 'حصلت مشكلة لحظية في الرد');
  check('walk: error bubble keeps catch text', st && st.lastBody.includes('حصلت مشكلة لحظية في الرد، جرّب تاني.'), st && st.lastBody.slice(0, 120));
  const retryInfo = await evaluate("var b=document.querySelector('#chatBox .msg.is-error [data-retry]'); b ? {label: b.textContent.trim(), h: Math.round(b.getBoundingClientRect().height)} : null");
  check('walk: error retry button «حاول تاني» >=44', retryInfo && retryInfo.label.includes('حاول تاني') && retryInfo.h >= 44, JSON.stringify(retryInfo));
  await shot('walk-error-390');
  await evaluate("window.WEChat.answer = window.__p5orig; var rb=document.querySelector('#chatBox .msg.is-error [data-retry]'); if(rb) rb.click();");
  let retryOk = false;
  for (let i = 0; i < 40; i++) { const s2 = await botState(); if (s2 && !s2.typing && s2.lastBody.includes('751.86')) { retryOk = true; break; } await sleep(250); }
  check('walk: retry resends and answers 751.86', retryOk === true);

  /* suggestion chip tap sends */
  const usersBefore = (await botState()).users;
  const chipUsed = await evaluate("var c=[...document.querySelectorAll('#chatChips .chip')].find(function(x){return x.dataset.chatSend==='كود الاستعلام عن الرصيد';}) || document.querySelector('#chatChips .chip'); if(c){c.click(); c.dataset.chatSend;} else ''");
  let chipOk = false;
  for (let i = 0; i < 40; i++) { const s2 = await botState(); if (s2 && !s2.typing && s2.users > usersBefore && (chipUsed === 'كود الاستعلام عن الرصيد' ? /\*\d+/.test(s2.lastBody) : s2.lastBody.length > 10)) { chipOk = true; break; } await sleep(250); }
  check('walk: suggestion chip sends + answer', chipOk === true, 'chip=' + chipUsed);
  const chipsWrap = await evaluate("var c=document.getElementById('chatChips'); var cs=getComputedStyle(c); ({wrap: cs.flexWrap, n: c.querySelectorAll('.chip').length, minH: Math.min(...[...c.querySelectorAll('.chip')].map(function(x){return x.getBoundingClientRect().height;}))})");
  check('walk: chips wrap, all >=44', chipsWrap.wrap === 'wrap' && chipsWrap.n >= 4 && chipsWrap.minH >= 44, JSON.stringify(chipsWrap));

  /* roleplay persona + fallback label (local api 404 -> scripted fallback) */
  await evaluate("var c=[...document.querySelectorAll('#chatChips .chip')].find(function(x){return x.dataset.chatSend==='__roleplay';}); if(c) c.click(); else { var i=document.getElementById('chatInput'); i.value='__roleplay'; document.getElementById('chatSend').click(); }");
  await sleep(800);
  await evaluate("var c=[...document.querySelectorAll('#chatChips .chip')].find(function(x){return x.dataset.chatSend && x.dataset.chatSend.indexOf('__roleplay-persona:')===0;}); if(c) c.click();");
  let rpOk = false;
  for (let i = 0; i < 60; i++) {
    const rp = await evaluate("({persona: !!document.querySelector('#chatBox .msg.persona'), fallback: document.getElementById('chatBox').textContent.includes('وضع تدريب احتياطي (Gemini مشغول لحظيًا) — التدريب مكمل عادي.')})");
    if (rp.persona && rp.fallback) { rpOk = true; break; }
    await sleep(300);
  }
  check('walk: persona bubble distinct + fallback label verbatim', rpOk === true);
  await shot('walk-roleplay-390');
  await evaluate("var c=[...document.querySelectorAll('#chatChips .chip')].find(function(x){return x.dataset.chatSend==='__roleplay-exit';}); if(c) c.click();");
  await sleep(800);
  check('walk: roleplay exit returns to assistant', await evaluate("document.getElementById('chatBox').textContent.includes('خلص التدريب')") === true);

  /* coach entry */
  await evaluate("document.getElementById('chatCoach').click();");
  await sleep(800);
  const coach = await evaluate("({hero: !!document.querySelector('.coach-hero'), hash: location.hash})");
  check('walk: coach entry opens coach', coach.hero && coach.hash === '#coach', JSON.stringify(coach));
  await shot('walk-coach-390');
  await evaluate("location.hash='#assistant';");
  await sleep(700);
  check('walk: back to workspace after coach', await evaluate("!!document.getElementById('chatBox')") === true);

  /* wizard entry */
  await evaluate("document.getElementById('chatWizard').click();");
  await sleep(700);
  const wiz = await evaluate("({wiz: !!document.getElementById('wizChat'), text: document.getElementById('view').textContent.includes('العميل محتاج إيه')})");
  check('walk: wizard entry opens wizard', wiz.wiz && wiz.text, JSON.stringify(wiz));
  await shot('walk-wizard-390');
  await evaluate("document.getElementById('wizChat').click();");
  await sleep(700);
  check('walk: wizard back to chat', await evaluate("!!document.getElementById('chatBox')") === true);
  /* home entry preserved */
  await evaluate("document.getElementById('chatHome').click();");
  await sleep(700);
  check('walk: chatHome returns to dashboard', await evaluate("!!document.querySelector('.we-hero')") === true);
  await evaluate("location.hash='#assistant';");
  await sleep(700);

  /* clear with confirm empties */
  await evaluate("document.getElementById('chatClear').click();");
  await sleep(500);
  const confirmShown = await evaluate("!!document.getElementById('cfYes')");
  check('walk: clear asks confirm', confirmShown === true);
  await evaluate("document.getElementById('cfNo').click();");
  await sleep(400);
  const kept = await evaluate("document.querySelectorAll('#chatBox .msg').length");
  check('walk: cancel keeps conversation', kept > 1, 'msgs=' + kept);
  await evaluate("document.getElementById('chatClear').click();");
  await sleep(500);
  await evaluate("document.getElementById('cfYes').click();");
  await sleep(600);
  const emptied = await evaluate("({n: document.querySelectorAll('#chatBox .msg').length, users: document.querySelectorAll('#chatBox .msg.user').length})");
  check('walk: clear empties conversation', emptied.n === 1 && emptied.users === 0, JSON.stringify(emptied));

  /* keyboard-up emulation at 390: shrink visual viewport height */
  st = await ask('أرخص نت للبيت', '171');
  await setViewport(390, 420);
  await sleep(500);
  const kb = await evaluate(`(() => {
    var inp=document.getElementById('chatInput'), box=document.getElementById('chatBox');
    var ir=inp.getBoundingClientRect();
    box.scrollTop=box.scrollHeight;
    var msgs=box.querySelectorAll('.msg'); var last=msgs[msgs.length-1]; var lr=last.getBoundingClientRect(); var br=box.getBoundingClientRect();
    return { inputBottom: Math.round(ir.bottom), innerH: window.innerHeight, inputH: Math.round(ir.height),
      /* reachable = scrolled to max and the last message's bottom edge is on screen
         (a tall answer legitimately extends above the box top) */
      lastVisible: lr.bottom <= br.bottom + 2 && lr.bottom > br.top && (box.scrollTop + box.clientHeight >= box.scrollHeight - 2),
      vvh: document.documentElement.style.getPropertyValue('--vvh') };
  })()`);
  check('walk: keyboard-up input visible above fold', kb.inputBottom <= kb.innerH + 1 && kb.inputH >= 44, JSON.stringify(kb));
  check('walk: keyboard-up last message reachable', kb.lastVisible === true, JSON.stringify(kb));
  await shot('walk-keyboard-390');
  await setViewport(390, 800);
  await sleep(300);

  /* FAB from a system page opens workspace */
  await evaluate("location.hash='#sys/super-kix';");
  await sleep(900);
  const fabM = await evaluate(MEASURE);
  check('walk: FAB intersection 0 on system page', fabM.fabMax === 0, 'fab=' + fabM.fabMax);
  await evaluate("document.getElementById('aiFab').click();");
  await sleep(800);
  const fabOpen = await evaluate("({box: !!document.getElementById('chatBox'), hash: location.hash})");
  check('walk: FAB opens workspace', fabOpen.box && fabOpen.hash === '#assistant', JSON.stringify(fabOpen));

  /* ---- desktop walk at 1440: context panel ---- */
  await setViewport(1440, 900);
  await evaluate("location.hash='#assistant';");
  await sleep(800);
  const panel = await evaluate(`(() => {
    var p=document.querySelector('.ai-panel'); if(!p) return null;
    var cs=getComputedStyle(p);
    return { display: cs.display, w: Math.round(p.getBoundingClientRect().width),
      mainChips: document.querySelectorAll('#chatChips .chip').length,
      panelChips: document.querySelectorAll('#chatPanelChips .chip').length,
      note: p.textContent.includes('المحادثة محفوظة على جهازك'),
      actions: !!document.getElementById('chatWizardP') && !!document.getElementById('chatCoachP') && !!document.getElementById('chatClearP') };
  })()`);
  check('desktop: context panel visible 320px', panel && panel.display !== 'none' && panel.w >= 300 && panel.w <= 340, JSON.stringify(panel));
  check('desktop: panel chips mirror main chips', panel && panel.panelChips === panel.mainChips && panel.panelChips >= 4, JSON.stringify(panel));
  check('desktop: panel honest local-history note + quick actions', panel && panel.note && panel.actions, JSON.stringify(panel));
  st = await ask('سعر WE Gold 600', '751.86');
  const ctxLbl = await evaluate("var e=document.getElementById('chatCtxName'); e ? e.textContent.trim() : ''");
  check('desktop: context label from ctx.lastSystem (WE Gold)', ctxLbl.includes('Gold'), ctxLbl);
  const tsAll = await evaluate("[...document.querySelectorAll('#chatBox .msg')].filter(function(m){return !m.querySelector('.msg-time');}).length");
  check('desktop: every new message timestamped', tsAll === 0, 'missing=' + tsAll);
  await shot('walk-panel-1440');
  /* panel chip sends */
  const u0 = (await botState()).users;
  await evaluate("var c=[...document.querySelectorAll('#chatPanelChips .chip')].find(function(x){return x.dataset.chatSend==='كود الاستعلام عن الرصيد';}) || document.querySelector('#chatPanelChips .chip'); if(c) c.click();");
  let pChip = false;
  for (let i = 0; i < 40; i++) { const s2 = await botState(); if (s2 && !s2.typing && s2.users > u0 && /\*\d+/.test(s2.lastBody)) { pChip = true; break; } await sleep(250); }
  check('desktop: panel chip sends via same mechanism', pChip === true);
  /* panel wizard + back */
  await evaluate("document.getElementById('chatWizardP').click();");
  await sleep(700);
  check('desktop: panel wizard opens wizard', await evaluate("!!document.getElementById('wizChat')") === true);
  await evaluate("document.getElementById('wizChat').click();");
  await sleep(700);
  /* panel coach */
  await evaluate("document.getElementById('chatCoachP').click();");
  await sleep(800);
  check('desktop: panel coach opens coach', await evaluate("!!document.querySelector('.coach-hero')") === true);
  await evaluate("location.hash='#assistant';");
  await sleep(700);
  /* panel clear (cancel keeps) */
  await evaluate("document.getElementById('chatClearP').click();");
  await sleep(500);
  check('desktop: panel clear asks confirm', await evaluate("!!document.getElementById('cfYes')") === true);
  await evaluate("document.getElementById('cfNo').click();");
  await sleep(400);
  /* mobile: panel hidden */
  await setViewport(390);
  await sleep(300);
  const panelMobile = await evaluate("var p=document.querySelector('.ai-panel'); p ? getComputedStyle(p).display : 'missing'");
  check('mobile: panel hidden, single column', panelMobile === 'none', panelMobile);

  console.log('checks=' + checkCount);
  console.log(failures.length ? ('PROBE FAIL: ' + failures.join(' | ')) : 'PROBE PASS');
  try { ws.close(); } catch (e) {}
  chrome.kill(); server.close();
  process.exit(failures.length ? 1 : 0);
}
main().catch(e => { console.error('PROBE ERROR', e.message); process.exit(2); });
