/* Redesign Phase 9 final QA acceptance probe (MAIN copy) — real headless Chrome via CDP.
   Isolated profile + seeded data only (Amr's real data untouched).
   Covers §19 acceptance: IA deep-link walk, search-first answer card, Gold both-prices,
   budget honesty, GF refusal, fee-first, ownership routing, unknown-name gate, compare
   n2/n3/n4 sticky+scroll, forms search/filter, admin review queue accept->restore,
   viewer #admin blocked, responsive spot (360/390/1440 light+dark), FAB 0, font>=11,
   contrast>=4.5, touch>=44, desktop sidebar, keyboard-up, perf timings.
   Screenshots: redesign-phase9-shots/. Run: CHROME_BIN=/opt/meta-chromium/chrome node tests/phase9-acceptance-probe.js */
'use strict';
const fs = require('fs'); const path = require('path'); const http = require('http');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'); const SITE = path.join(ROOT, 'vercel-site');
const SHOTS = path.join(ROOT, 'redesign-phase9-shots');
fs.mkdirSync(SHOTS, { recursive: true }); fs.mkdirSync(path.join(ROOT, 'redesign-scratch'), { recursive: true });
const OUT_JSON = path.join(ROOT, 'redesign-scratch', 'phase9-acceptance.json');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const CLOUD_FORM = { id: 'cloud-probe-1', title: 'نموذج سحابي تجريبي للقياس', division: 'Mobile', purpose: 'نموذج مرفوع سحابيًا لاختبار العرض فقط.', url: 'https://example.invalid/forms/cloud-probe-1.pdf', pathname: 'forms/cloud-probe-1.pdf', size: 204800, uploadedAt: '2026-12-01T10:00:00Z', documents: ['بطاقة الرقم القومي'], keywords: ['تجريبي'] };
let uploadCalls = 0;
const server = http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/') url = '/index.html';
  if (url === '/api/forms-list') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify([CLOUD_FORM])); return; }
  if (url === '/api/forms-upload') { uploadCalls++; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, form: CLOUD_FORM })); return; }
  if (url.startsWith('/api/')) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"ok":false}'); return; }
  const fp = path.join(SITE, url);
  fs.readFile(fp, (err, buf) => { if (err) { res.writeHead(404); res.end('nf'); return; } res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' }); res.end(buf); });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = []; let checkCount = 0; const results = [];
function check(name, cond, extra) { checkCount++; results.push({ name, pass: !!cond, extra: extra || '' }); if (!cond) { console.log('FAIL ' + name + (extra ? ' — ' + extra : '')); failures.push(name); } else console.log('PASS ' + name + (extra ? ' — ' + extra : '')); return cond; }
function info(name, extra) { console.log('INFO ' + name + (extra ? ' — ' + extra : '')); }

/* reuse Phase 8 measured strings verbatim (computed-style audits) */
const p8 = fs.readFileSync(path.join(__dirname, 'phase8-a11y-probe.js'), 'utf8');
function extract(name) { const a = p8.indexOf('const ' + name + ' = `'); if (a < 0) throw new Error('extract ' + name); const start = a + ('const ' + name + ' = `').length; const b = p8.indexOf('`;', start); if (b < 0) throw new Error('extract end ' + name); return p8.slice(start, b).replace(/\\\\/g, '\\'); }
const MEASURE = extract('MEASURE'); const FABCHECK = extract('FABCHECK');

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:' + server.address().port + '/';
  const CHROME = process.env.CHROME_BIN || '/opt/meta-chromium/chrome';
  const chromeArgs = ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--remote-debugging-port=9345', '--user-data-dir=/tmp/p9chrome-' + Date.now(), '--window-size=1440,900'];
  if (!CHROME.includes('headless-shell')) chromeArgs.push('--headless=new');
  chromeArgs.push('about:blank');
  const chrome = spawn(CHROME, chromeArgs, { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 60 && !wsUrl; i++) { try { wsUrl = (await (await fetch('http://127.0.0.1:9345/json/version')).json()).webSocketDebuggerUrl; } catch (e) { await sleep(200); } }
  if (!wsUrl) throw new Error('chrome CDP not reachable');
  const ws = new WebSocket(wsUrl); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 0; const pending = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } };
  function send(method, params, sessionId) { return new Promise((res, rej) => { const id = ++msgId; const to = setTimeout(() => { pending.delete(id); rej(new Error('CDP timeout: ' + method)); }, 20000); pending.set(id, { res: v => { clearTimeout(to); res(v); }, rej: e => { clearTimeout(to); rej(e); } }); ws.send(JSON.stringify({ id, method, params: params || {}, ...(sessionId ? { sessionId } : {}) })); }); }
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S('Page.enable'); await S('Runtime.enable'); await S('Network.enable');
  async function evaluate(expr) { const r = await S('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 400)); return r.result.value; }
  async function waitReady() { for (let i = 0; i < 70; i++) { const ok = await evaluate("!!(window.WEStore && WEStore.state.K && document.querySelector('#view') && document.querySelector('#view').innerHTML.length > 200)").catch(() => false); if (ok) return true; await sleep(300); } return false; }
  async function setViewport(w, h) { await S('Emulation.setDeviceMetricsOverride', { width: w, height: h || (w < 1024 ? 844 : 900), deviceScaleFactor: 1, mobile: w < 1024 }); await sleep(160); }
  async function shot(name) { for (let i = 0; i < 3; i++) { try { const r = await S('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64')); return; } catch (e) { if (i === 2) throw e; await sleep(600); } } }
  async function goHash(h, waitMs) { await evaluate("location.hash=" + JSON.stringify(h) + ";"); await sleep(waitMs || 700); }
  async function clickSel(sel) { return evaluate("(()=>{var el=document.querySelector(" + JSON.stringify(sel) + "); if(!el) return false; el.click(); return true;})()"); }
  const viewText = () => evaluate("document.getElementById('view').textContent.replace(/\\s+/g,' ')");
  async function chatAsk(q) {
    await goHash('#assistant', 700);
    const before = await evaluate("document.querySelectorAll('#chatBox .msg.bot').length");
    await evaluate("(()=>{var i=document.getElementById('chatInput'); i.value=" + JSON.stringify(q) + "; document.getElementById('chatSend').click(); return true;})()");
    let out = '';
    for (let i = 0; i < 30; i++) {
      await sleep(350);
      out = await evaluate("(()=>{var bots=[...document.querySelectorAll('#chatBox .msg.bot:not(.is-typing)')]; var last=bots[bots.length-1]; var typing=!!document.querySelector('#chatBox .is-typing'); return {n:bots.length, typing:typing, text:last? last.querySelector('.msg-body').textContent.replace(/\\s+/g,' ') : ''};})()");
      if (out.n > before && !out.typing && out.text.length > 5) break;
    }
    return out.text || '';
  }

  /* ---- boot + perf (cold load, headless) ---- */
  const t0 = Date.now();
  await S('Page.navigate', { url: BASE }); await sleep(1200);
  const perf = await evaluate("(()=>{var n=performance.getEntriesByType('navigation')[0]||{}; var res=performance.getEntriesByType('resource'); var bytes=res.reduce((a,r)=>a+(r.transferSize||0),0); return {domContentLoaded:Math.round(n.domContentLoadedEventEnd||0), loadEvent:Math.round(n.loadEventEnd||0), resources:res.length, transferKB:Math.round(bytes/1024)};})()");
  info('perf cold load (headless)', JSON.stringify(perf) + ' wallMs=' + (Date.now() - t0));

  /* ---- seed isolated admin profile ---- */
  const seedEvents = []; for (let i = 0; i < 12; i++) seedEvents.push({ id: 'seed-' + i, category: 'fbb', gold_confirmed: false, gold_candidate: false, subtype: 'FBB بيع تجريبي', service_number: '0100000' + (100 + i), date: '2026-12-' + String(1 + i).padStart(2, '0'), time: '', amount: 298.75, note: 'بيانات قياس معزولة', source: 'import', txn_ids: [], components: [], created_at: '2026-12-07T00:00:00Z' });
  const seedPayments = seedEvents.map((e, i) => ({ id: 'pay-' + i, event_id: e.id, amount: e.amount, date: e.date }));
  await evaluate("sessionStorage.setItem('wesmart.session', JSON.stringify({role:'admin',at:new Date().toISOString()})); localStorage.setItem('wesmart.theme', JSON.stringify('light')); localStorage.setItem('wesmart.events', " + JSON.stringify(JSON.stringify(seedEvents)) + "); localStorage.setItem('wesmart.payments', " + JSON.stringify(JSON.stringify(seedPayments)) + "); localStorage.setItem('wesmart.favorites', " + JSON.stringify(JSON.stringify(['gold-home-600', 'superkix-29'])) + "); location.reload();");
  check('boot: admin ready', await waitReady());

  /* ---- WE identity: palette + logo ---- */
  const ident = await evaluate("(()=>{var cs=getComputedStyle(document.documentElement); var all=[...document.querySelectorAll('*')].slice(0,400).map(e=>getComputedStyle(e).backgroundColor+' '+getComputedStyle(e).color).join(' '); var logo=document.querySelector('.logo-mark,.brand-mark,header svg,.logo svg'); return {hasLogo:!!logo, palette:getComputedStyle(document.body).getPropertyValue('--we-purple')||cs.getPropertyValue('--brand')||''};})()");
  check('identity: logo present', ident.hasLogo, JSON.stringify(ident));
  const cssTxt = fs.readFileSync(path.join(SITE, 'css/style.css'), 'utf8');
  check('identity: palette #5125A8/#7029C7/#B52A86 in CSS', /#5125a8/i.test(cssTxt) && /#7029c7/i.test(cssTxt) && /#b52a86/i.test(cssTxt));

  /* ---- IA walk: every deep link + nav destination ---- */
  const hashes = ['#dashboard', '#div/Mobile', '#div/FBB', '#div/FV', '#div/GEN', '#div/GF', '#sys/super-kix', '#sys/we-gold', '#sys/we-space', '#pkg/gold-home-600', '#pkg/superkix-29', '#assistant', '#knowledge', '#sales-tools', '#targets', '#recommender', '#compare', '#calculators', '#coach', '#forms', '#admin', '#settings', '#favorites', '#search'];
  let iaOk = 0; const iaBad = [];
  for (const h of hashes) {
    await goHash(h, 650);
    const st = await evaluate("(()=>{var v=document.getElementById('view'); return {len:v?v.innerHTML.length:0, h1:!!v.querySelector('h1'), hash:location.hash};})()");
    if (st.len > 200 && st.h1) iaOk++; else iaBad.push(h + ' len=' + st.len + ' h1=' + st.h1);
  }
  check('IA walk: all deep links render with h1', iaBad.length === 0, iaOk + '/' + hashes.length + (iaBad.length ? ' bad: ' + iaBad.join('; ') : ''));

  /* ---- search-first answer card ---- */
  await goHash('#search', 700);
  await evaluate("(()=>{var i=document.getElementById('searchInput'); i.value='ارخص نت للبيت'; document.getElementById('searchBtn').click(); return true;})()");
  await sleep(900);
  let txt = await viewText();
  check('search: answer card (إجابة مباشرة/3 ثواني) + SUPER 100GB 171', (txt.includes('الإجابة في 3 ثواني') || txt.includes('إجابة مباشرة')) && txt.includes('SUPER 100GB') && txt.includes('171'), txt.slice(0, 200));

  /* ---- Gold both-prices labeled (system page) ---- */
  await goHash('#sys/we-gold', 900); txt = await viewText();
  check('gold: 600 before 751.86 + staff 452.41 labeled', txt.includes('751.86') && txt.includes('452.41') && txt.includes('قبل الخصم') && txt.includes('بعد خصم الموظفين'), txt.slice(0, 200));
  check('gold: Home 300 = 383', txt.includes('383'));

  /* ---- VAT-inclusive big price (package detail) ---- */
  await goHash('#pkg/space-super-250', 800);
  const big = await evaluate("(()=>{var w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT); var hits=[]; while(w.nextNode()){ if(w.currentNode.textContent.includes('450.30')) hits.push(parseFloat(getComputedStyle(w.currentNode.parentElement).fontSize)); } return {found:hits.length>0, maxSize:Math.max(...hits,0), incl:document.body.textContent.includes('شامل الضريبة')};})()");
  check('price: VAT-incl 450.30 is the big number + شامل الضريبة', big.found && big.incl && big.maxSize >= 20, JSON.stringify(big));

  /* ---- assistant acceptance (live chat UI) ---- */
  let a = await chatAsk('معايا 500 جنيه وعايز نت بيت يكفي 480 جيجا');
  check('assistant budget: headline «مفيش باقة في الميزانية دي» + no trophy on over-budget', a.includes('مفيش باقة في الميزانية دي'), a.slice(0, 220));
  a = await chatAsk('عايز اشترك في انديجو هوم');
  check('assistant GF sell refused + successor', (a.includes('موقوف') || a.includes('مش متاح')) && (a.includes('OneHome') || a.includes('بديل')), a.slice(0, 220));
  a = await chatAsk('رسوم نقل الخط داخل العقار كام؟');
  check('assistant fee leads with 115.65', a.includes('115.65') && a.indexOf('115.65') < 220, a.slice(0, 220));
  a = await chatAsk('عايز انقل ملكية الخط لابني اعمل ايه');
  check('assistant ownership routing (not child pkg)', a.includes('نقل ملكية') && !a.includes('باقة الطفل — التحكم الأبوي'), a.slice(0, 220));
  await chatAsk('رسوم نقل الخط داخل العقار كام؟');
  a = await chatAsk('سعر باقة زينو');
  check('assistant unknown-name gate after fee context', a.includes('مش لاقي باقة بالاسم ده') && !a.includes('115.65'), a.slice(0, 220));
  a = await chatAsk('سعر الدهبي 600');
  check('assistant fresh-fix: الدهبي 600 → 751.86', a.includes('751.86'), a.slice(0, 220));

  /* ---- compare n2/n3/n4 ---- */
  await setViewport(390);
  for (const n of [2, 3, 4]) {
    await goHash('#sys/we-space', 900);
    await evaluate("(()=>{var bs=[...document.querySelectorAll('[data-compare]')]; bs.slice(0," + n + ").forEach(b=>b.click()); return bs.length;})()");
    await goHash('#compare', 800);
    const st = await evaluate(`(() => { var wrap=document.querySelector('.cmp-scroll'); var tbl=document.querySelector('.we-compare'); if(!wrap||!tbl) return {ok:false}; var th=tbl.querySelector('thead th'); var lbl=tbl.querySelector('tbody th'); var out={ok:true, cls:tbl.className, scrolls:wrap.scrollWidth>wrap.clientWidth, theadPos:getComputedStyle(th).position, labelPos:getComputedStyle(lbl).position}; wrap.scrollTop=300; wrap.scrollLeft=-200; return new Promise(res=>setTimeout(()=>{ var wr=wrap.getBoundingClientRect(); out.headerStays=Math.abs(th.getBoundingClientRect().top-wr.top)<3; res(out); },150)); })()`);
    check('compare n' + n + ': table + sticky header/label', st.ok && String(st.cls).includes('cmp-n' + n) && st.theadPos === 'sticky' && st.labelPos === 'sticky' && st.headerStays, JSON.stringify(st));
    if (n === 3) check('compare n3: genuinely scrolls at 390', st.scrolls === true, JSON.stringify(st));
    await evaluate("(()=>{var bs=[...document.querySelectorAll('[data-compare]')]; return true;})()");
    await goHash('#sys/we-space', 700);
    await evaluate("(()=>{[...document.querySelectorAll('[data-compare]')].forEach(b=>{if(b.textContent.includes('في المقارنة'))b.click();}); return true;})()");
  }

  /* ---- forms: search/filter/download ---- */
  await goHash('#forms', 900);
  const f0 = await evaluate("(()=>({cards:document.querySelectorAll('#view [data-form], #view .form-card, #view a[href*=\"forms/\"]').length, text:document.getElementById('view').textContent.includes('74')||document.getElementById('view').textContent.includes('نموذج')}))()");
  check('forms: library renders', f0.text && f0.cards > 0, JSON.stringify(f0));
  await evaluate("(()=>{var i=document.querySelector('#view input[type=\"search\"], #view input'); if(i){i.value='تنازل'; i.dispatchEvent(new Event('input',{bubbles:true}));} return !!i;})()");
  await sleep(700);
  const f1 = await evaluate("(()=>{var t=document.getElementById('view').textContent; return {hasTanzel:t.includes('تنازل'), count:(t.match(/تنازل/g)||[]).length};})()");
  check('forms: search «تنازل» filters', f1.hasTanzel, JSON.stringify(f1));
  await clickSel('#view [data-form]'); await sleep(700);
  const dl = await evaluate("(()=>{var m=document.getElementById('modalRoot'); var a=m?m.querySelector('a[download], a[href$=\".pdf\"], a[href*=\"forms/\"], #formDl, [data-formdl]'):null; return {href:a?(a.getAttribute('href')||'button:'+a.id||'button'):null, modal:!!m&&m.textContent.length>20, text:m?m.textContent.replace(/\\s+/g,' ').slice(0,120):''};})()");
  check('forms: detail modal with download control', !!dl.href && dl.modal, JSON.stringify(dl));
  await evaluate("(()=>{var m=document.getElementById('modalRoot'); var b=m?[...m.querySelectorAll('button')].find(x=>/إغلاق|✕|×/.test(x.textContent)||x.getAttribute('aria-label')==='إغلاق'):null; if(b)b.click(); return true;})()"); await sleep(300);

  /* ---- admin review queue accept -> restore ---- */
  await goHash('#admin', 800); await clickSel('[data-admsec="prices"]'); await sleep(600);
  let st = await evaluate("(()=>{var b=document.querySelector('[data-offaccept]'); return {has:!!b, id:b?b.dataset.offaccept:null, rows:document.querySelectorAll('[data-offaccept]').length};})()");
  check('admin queue: te.eg diff rows present', st.has && st.rows > 0, JSON.stringify(st));
  if (st.has) {
    const acceptId = st.id;
    const before = await evaluate("(()=>{var p=WEStore.getPackage(" + JSON.stringify(acceptId) + "); return {price:WEStore.priceOf(p), official:p.official.incl, name:p.name};})()");
    await clickSel('[data-offaccept="' + acceptId + '"]'); await sleep(600);
    st = await evaluate("(()=>{var p=WEStore.getPackage(" + JSON.stringify(acceptId) + "); var ov=(JSON.parse(localStorage.getItem('wesmart.admin')||'{}').pkgOverrides||{})[" + JSON.stringify(acceptId) + "]; return {price:WEStore.priceOf(p), ov:ov||null, stillQueued:!!document.querySelector('[data-offaccept=\\\"" + acceptId + "\\\"]'), listed:!!document.querySelector('[data-pkgreset=\\\"" + acceptId + "\\\"]')};})()");
    check('admin queue: accept sets te.eg override, price follows, leaves queue', st.ov && st.ov._source === 'te.eg' && Math.abs(st.price - before.official) < 0.01 && !st.stillQueued && st.listed, JSON.stringify(st));
    await clickSel('[data-pkgreset="' + acceptId + '"]'); await sleep(500);
    const modalPre = await evaluate("(()=>{var m=document.getElementById('modalRoot'); return {modal:!!m&&m.textContent.includes('استعادة'), names:m?m.textContent.includes(" + JSON.stringify(before.name) + "):false};})()");
    await evaluate("(()=>{var bs=[...document.querySelectorAll('#modalRoot button')]; var ok=bs.find(b=>b.textContent.includes('استعيد الأصلي')); if(ok)ok.click(); return !!ok;})()");
    const modal = modalPre;
    await sleep(600);
    st = await evaluate("(()=>{var p=WEStore.getPackage(" + JSON.stringify(acceptId) + "); var ov=(JSON.parse(localStorage.getItem('wesmart.admin')||'{}').pkgOverrides||{})[" + JSON.stringify(acceptId) + "]; return {price:WEStore.priceOf(p), ov:ov||null, queued:!!document.querySelector('[data-offaccept=\\\"" + acceptId + "\\\"]')};})()");
    check('admin queue: restore returns original price + queue row', modal.modal && !st.ov && Math.abs(st.price - before.price) < 0.01 && st.queued, JSON.stringify(st));
  }
  /* admin upload: mocked WEForms.uploadCloudForm (no real cloud call) */
  await goHash('#forms', 900);
  const up = await evaluate("(()=>({up:!!document.getElementById('upSave'), file:!!document.getElementById('upFile')}))()");
  check('admin forms: upload UI present', up.up && up.file, JSON.stringify(up));
  await evaluate(`(() => {
    window.__upCalls = [];
    window.WEForms.uploadCloudForm = function (o) { window.__upCalls.push({ title: o.title, name: o.file.name }); return Promise.resolve({ ok: true }); };
    var f = new File(['%PDF-probe'], 'probe-form.pdf', { type: 'application/pdf' });
    var dt = new DataTransfer(); dt.items.add(f);
    var inp = document.getElementById('upFile'); inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('upPw').value = 'probe-pw';
    document.getElementById('upTitle').value = 'نموذج قياس مرحلة 9';
    return true;
  })()`);
  await sleep(300); await clickSel('#upSave'); await sleep(900);
  const upSt = await evaluate("(()=>({calls:window.__upCalls, status:(document.getElementById('upStatus')||{}).textContent||''}))()");
  check('admin forms: mocked upload success state', upSt.calls && upSt.calls.length === 1 && upSt.calls[0].title === 'نموذج قياس مرحلة 9', JSON.stringify(upSt));

  /* ---- targets/BSS surface ---- */
  await goHash('#targets', 800); txt = await viewText();
  check('targets: divisions + seeded events visible', txt.includes('Mobile') && (txt.includes('FBB') || txt.includes('الإنترنت')), txt.slice(0, 160));

  /* ---- responsive spot matrix + FAB + a11y numbers ---- */
  const pages = [['dashboard', '#dashboard'], ['superkix', '#sys/super-kix'], ['gold', '#sys/we-gold'], ['assistant', '#assistant'], ['sales', '#sales-tools'], ['forms', '#forms'], ['admin', '#admin']];
  const measures = [];
  for (const theme of ['light', 'dark']) {
    await evaluate("localStorage.setItem('wesmart.theme', JSON.stringify(" + JSON.stringify(theme) + ")); document.documentElement.dataset.theme=" + JSON.stringify(theme) + ";");
    for (const [page, hash] of pages) {
      await goHash(hash, 650);
      for (const w of [360, 390, 1440]) {
        await setViewport(w); await sleep(200);
        const m = await evaluate(MEASURE); const f = await evaluate(FABCHECK);
        measures.push({ page, theme, width: w, overflow: m.overflow, clip: m.clip, fab: f.fabMax, minContrast: m.minContrast, minTouch: m.minTouch, minFont: m.minFont, dom: m.domNodes });
        check('measure ' + page + ' ' + theme + ' ' + w + ': overflow/clip/FAB 0', m.overflow === 0 && m.clip === 0 && f.fabMax === 0, 'ov=' + m.overflow + ' clip=' + m.clip + ' fab=' + f.fabMax);
        check('measure ' + page + ' ' + theme + ' ' + w + ': contrast>=4.5 touch>=44 font>=11', m.minContrast >= 4.5 && m.minTouch >= 43.5 && m.minFont >= 10.99, 'c=' + m.minContrast + ' t=' + m.minTouch + ' f=' + m.minFont);
      }
    }
  }
  /* desktop sidebar >=1024 */
  await setViewport(1440); await goHash('#dashboard', 700);
  const sb = await evaluate("(()=>{var s=document.getElementById('sidebar'); var bn=document.getElementById('bottomnav'); return {sidebar:!!s&&getComputedStyle(s).display!=='none'&&s.getBoundingClientRect().width>0, bottomnavHidden:!bn||getComputedStyle(bn).display==='none'};})()");
  check('desktop: sidebar visible >=1024', sb.sidebar, JSON.stringify(sb));
  await setViewport(390);
  const mb = await evaluate("(()=>{var bn=document.getElementById('bottomnav'); return {bottomnav:!!bn&&getComputedStyle(bn).display!=='none'};})()");
  check('mobile: bottom nav visible at 390', mb.bottomnav, JSON.stringify(mb));
  /* keyboard-up 390x420: chat input visible+focused */
  await setViewport(390, 420); await goHash('#assistant', 700);
  const kb = await evaluate("(()=>{var i=document.getElementById('chatInput'); i.focus(); var r=i.getBoundingClientRect(); return {focused:document.activeElement===i, visible:r.top>=0&&r.bottom<=420};})()");
  check('keyboard-up 390x420: chat input visible+focused', kb.focused && kb.visible, JSON.stringify(kb));
  await setViewport(390, 844);

  /* ---- viewer blocked ---- */
  await evaluate("sessionStorage.setItem('wesmart.session', JSON.stringify({role:'viewer',at:new Date().toISOString()})); location.reload();");
  await waitReady(); await goHash('#admin', 800);
  const vw = await evaluate("(()=>({hash:location.hash, adminUI:!!document.querySelector('[data-admsec]'), text:document.getElementById('view').textContent.slice(0,80)}))()");
  check('viewer: #admin blocked (no admin UI)', !vw.adminUI, JSON.stringify(vw));
  await goHash('#forms', 800);
  const vf = await evaluate("(()=>({upload:!!document.querySelector('#view input[type=\"file\"]')}))()");
  check('viewer: forms no upload control', !vf.upload, JSON.stringify(vf));

  /* ---- back to admin for screenshots ---- */
  await evaluate("sessionStorage.setItem('wesmart.session', JSON.stringify({role:'admin',at:new Date().toISOString()})); location.reload();");
  await waitReady();
  const shotPages = [['dashboard', '#dashboard'], ['superkix', '#sys/super-kix'], ['gold', '#sys/we-gold'], ['assistant', '#assistant'], ['sales', '#sales-tools'], ['forms', '#forms'], ['admin', '#admin']];
  for (const theme of ['light', 'dark']) {
    await evaluate("localStorage.setItem('wesmart.theme', JSON.stringify(" + JSON.stringify(theme) + ")); document.documentElement.dataset.theme=" + JSON.stringify(theme) + ";");
    for (const [page, hash] of shotPages) {
      await goHash(hash, 700);
      await setViewport(390); await shot('p9-' + page + '-390-' + theme);
      await setViewport(1440); await shot('p9-' + page + '-1440-' + theme);
    }
  }
  info('screenshots', shotPages.length * 4 + ' shots in redesign-phase9-shots/');

  /* ---- seeded data integrity ---- */
  const integ = await evaluate("(()=>({events:JSON.parse(localStorage.getItem('wesmart.events')||'[]').length, payments:JSON.parse(localStorage.getItem('wesmart.payments')||'[]').length, overrides:Object.keys((JSON.parse(localStorage.getItem('wesmart.admin')||'{}').pkgOverrides)||{}).length}))()");
  check('seeded profile: 12/12 intact, 0 leftover overrides', integ.events === 12 && integ.payments === 12 && integ.overrides === 0, JSON.stringify(integ));

  const agg = measures.reduce((x, m) => ({ overflow: Math.max(x.overflow, m.overflow), clip: Math.max(x.clip, m.clip), fab: Math.max(x.fab, m.fab), minContrast: Math.min(x.minContrast, m.minContrast), minTouch: Math.min(x.minTouch, m.minTouch), minFont: Math.min(x.minFont, m.minFont) }), { overflow: 0, clip: 0, fab: 0, minContrast: 99, minTouch: 999, minFont: 99 });
  info('measure aggregate (' + measures.length + ' states)', JSON.stringify(agg));
  fs.writeFileSync(OUT_JSON, JSON.stringify({ perf, agg, measures, results, failures, checkCount }, null, 1));
  console.log('phase9-acceptance: ' + (checkCount - failures.length) + '/' + checkCount + ' passed, ' + failures.length + ' failed');
  chrome.kill(); server.close();
  process.exit(failures.length ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
