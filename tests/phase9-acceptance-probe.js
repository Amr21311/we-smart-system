/* Redesign Phase 9 final QA acceptance probe (MAIN copy) — real headless Chrome via CDP.
   Isolated profile + seeded data only (Amr's real data untouched).
   P0 audit fix C1 (2026-12-09): repaired for the server-first build —
   seeds a clearly-fake 'wesmart.token' in auth.js's exact shape and
   mocks /api/data, /api/fact-overrides, /api/kb-admin, /api/audit,
   /api/forms-download locally, so the 117 checks run headless with no
   real credentials. New 3.0 page checks: Knowledge Manager, review
   queue, audit viewer, chart text-alternative table, forms integrity.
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

/* ---- P0 audit fix C1: current-build fixtures ----
   Auth is server-first now (js/auth.js): the client stores a signed
   token in sessionStorage 'wesmart.token' shaped
   base64url("<role>.<exp>") + "." + signature. The probe mints a
   clearly-fake token in that exact shape (signature is never checked
   client-side; every API below is a local fixture, no real
   credentials or server involved). Knowledge comes from /api/data,
   admin facts from /api/kb-admin, layer writes from
   /api/fact-overrides — all mocked here so the probe runs headless. */
function probeToken(role) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const payload = Buffer.from(role + '.' + exp, 'utf8').toString('base64url');
  return payload + '.PROBE-FAKE-SIGNATURE-NOT-A-REAL-TOKEN';
}
const clientKb = JSON.parse(fs.readFileSync(path.join(SITE, 'api', '_client-kb.json'), 'utf8'));
const kbPayload = JSON.parse(clientKb.text);
let probeLayer = {};
function kbTextWithLayer() {
  const k = JSON.parse(clientKb.text);
  k.admin_layer = probeLayer; k.kb_version = 1; k.num_overrides = {};
  return JSON.stringify(k);
}
const KB_COUNTS = { ok: true, kb_version: 1, today: '2026-12-09', counts: { facts_total: 1994, by_status: { Published: 1994 }, by_state: { current: 1994 }, conflicts_open: 60, conflicted: 60, low_confidence: 0, overridden: 0, missing_price: 58, queue: { docs_pending: 0, teeg: 15, drafts: 0 } } };
const KB_FACTS = { ok: true, total: 1, facts: [{ fact_key: 'pkg:gold-home-600:price', entity_name: 'WE Gold Home 600', kind: 'price', system_name: 'WE Gold', value: 751.86, base_value: 751.86, status: 'Published', state: 'current', history_count: 0 }], missing_price: [] };

/* ---- Phase 8: REAL server handlers for Phase 6/7 surfaces ----
   /api/health, /api/feedback, /api/retrieval run the actual
   fact-overrides handlers (real _health computation, real feedback
   store, real hybrid retrieval) with a real signed admin token minted
   by the real login handler — same pattern as health-center-test.
   No production data involved: stores are in-memory (KV envs deleted). */
process.env.ADMIN_EMAIL = 'admin@te.eg';
const { hashPassword: _hp } = require(path.join(SITE, 'api', '_auth'));
process.env.ADMIN_PW_HASH_V2 = _hp('probe-admin-pw');
process.env.AUTH_SECRET = 'probe-secret-at-least-32-chars-long-xx';
process.env.VIEWER_PW_HASH = _hp('probe-viewer-pw');
delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN;
const _loginH = require(path.join(SITE, 'api', 'login.js'));
const _fo = require(path.join(SITE, 'api', 'fact-overrides.js'));
function _mockRes() { return { statusCode: 0, body: null, sent: null, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.sent = b; return this; } }; }
let _realToken = null, _realReady = null;
function realToken() {
  if (!_realReady) _realReady = (async () => {
    const r = _mockRes();
    await _loginH({ method: 'POST', body: { user: 'admin@te.eg', password: 'probe-admin-pw' }, headers: { 'x-forwarded-for': '10.9.8.1' } }, r);
    _realToken = r.body && r.body.token;
    /* seed one feedback report so the admin queue renders a real item */
    const s = _mockRes();
    await _fo._feedbackHandler({ method: 'POST', body: { op: 'submit', question: 'سعر جولد 600 كام؟', answer_excerpt: 'باقة WE Gold Home 600 سعرها 751.86 جنيه', class_hint: 'wrong_price', note: 'بلاغ قياس للفحص' }, query: {}, headers: { 'x-forwarded-for': '10.9.8.2', authorization: 'Bearer ' + _realToken } }, s);
    return _realToken;
  })();
  return _realReady;
}
async function runRealHandler(handler, req, res, bodyObj) {
  const tok = await realToken();
  const r = _mockRes();
  const q = {}; new URLSearchParams((req.url.split('?')[1] || '')).forEach((v, k) => { q[k] = v; });
  await handler({ method: req.method, body: bodyObj || null, query: q, headers: { 'x-forwarded-for': '10.9.8.3', authorization: 'Bearer ' + tok } }, r);
  res.writeHead(r.statusCode || 200, Object.assign({ 'Content-Type': 'application/json' }, r.headers));
  res.end(r.sent != null ? String(r.sent) : JSON.stringify(r.body || {}));
}
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }
const server = http.createServer((req, res) => {
  const raw = decodeURIComponent(req.url);
  let url = raw.split('?')[0];
  const qs = new URLSearchParams(raw.split('?')[1] || '');
  if (url === '/') url = '/index.html';
  if (url === '/api/forms-list') { json(res, 200, [CLOUD_FORM]); return; }
  if (url === '/api/forms-upload') { uploadCalls++; json(res, 200, { ok: true, form: CLOUD_FORM }); return; }
  if (url === '/api/login') { json(res, 200, { ok: true, token: probeToken('admin'), role: 'admin' }); return; }
  if (url === '/api/data') {
    if (qs.get('part') === 'coach') { json(res, 200, clientKb.coach || null); return; }
    /* manifest: store.js accepts a full-KB text directly (systems array) */
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(kbTextWithLayer()); return;
  }
  if (url === '/api/fact-overrides') {
    if (req.method === 'POST') {
      let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => {
        try { const j = JSON.parse(body || '{}'); if (j.layer) probeLayer = j.layer; } catch (e) {}
        json(res, 200, { ok: true, admin_layer: probeLayer, kb_version: 1, migrated: [], conflicts: [] });
      }); return;
    }
    json(res, 200, { ok: true, admin_layer: probeLayer, kb_version: 1 }); return;
  }
  if (url === '/api/kb-admin') {
    const view = qs.get('view') || '';
    if (view === 'counts') { json(res, 200, KB_COUNTS); return; }
    if (view === 'facts') { json(res, 200, KB_FACTS); return; }
    if (view === 'conflicts') { json(res, 200, { ok: true, groups: [{ label: 'تعارضات القياس', open: 0, resolved: 0, items: [] }] }); return; }
    if (view === 'review-queue') { json(res, 200, { ok: true, counts: { docs_pending: 0, teeg: 0, drafts: 0 }, docs: { pending: [] }, teeg: [], drafts: [] }); return; }
    if (view === 'fact') { json(res, 200, { ok: true, fact: KB_FACTS.facts[0], base_fact: KB_FACTS.facts[0], lifecycle: {}, timeline: [], allowed_transitions: [], siblings: [], related_conflicts: [] }); return; }
    if (req.method === 'POST') { json(res, 200, { ok: true }); return; }
    json(res, 200, { ok: true }); return;
  }
  if (url === '/api/audit') { json(res, 200, { ok: true, entries: [], total: 0, retained: 0, backend: 'probe-fixture', actions: {} }); return; }
  if (url === '/api/forms-download') {
    const name = qs.get('file') || '';
    const fp = path.join(SITE, 'forms', name);
    fs.readFile(fp, (err, buf) => {
      if (err) { json(res, 404, { ok: false }); return; }
      res.writeHead(200, { 'Content-Type': name.includes('.b64.') ? 'text/plain' : 'application/pdf', 'Content-Length': buf.length });
      res.end(buf);
    }); return;
  }
  if (url === '/api/chat') { json(res, 503, { ok: false, error: 'probe: chat phrasing offline — rule engine answers locally' }); return; }
  if (url === '/api/health') { runRealHandler(_fo._healthHandler, req, res).catch(() => json(res, 500, { ok: false })); return; }
  if (url === '/api/feedback' || url === '/api/retrieval') {
    let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => {
      let obj = null; try { obj = body ? JSON.parse(body) : null; } catch (e) {}
      runRealHandler(url === '/api/feedback' ? _fo._feedbackHandler : _fo._retrievalHandler, req, res, obj).catch(() => json(res, 500, { ok: false }));
    }); return;
  }
  if (url.startsWith('/api/')) { json(res, 404, { ok: false }); return; }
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

/* Fixtures-only smoke mode (no Chrome needed):
   PROBE_FIXTURES_ONLY=1 node tests/phase9-acceptance-probe.js
   Verifies the fake-token shape against the real auth.js decoder and
   every mocked endpoint's response shape. The full 117 checks still
   need a real headless Chrome (CDP). */
async function fixturesOnly() {
  let n = 0, bad = 0;
  const ok = (name, cond, extra) => { n++; if (!cond) bad++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); };
  const store = {};
  global.sessionStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  global.localStorage = { removeItem: () => {} };
  delete require.cache[require.resolve(path.join(SITE, 'js', 'auth.js'))];
  const WEAuth = require(path.join(SITE, 'js', 'auth.js'));
  sessionStorage.setItem('wesmart.token', probeToken('admin'));
  ok('token: auth.js decodes probe admin token', WEAuth.getSession() && WEAuth.getSession().role === 'admin');
  sessionStorage.setItem('wesmart.token', probeToken('viewer'));
  ok('token: auth.js decodes probe viewer token', WEAuth.getSession() && WEAuth.getSession().role === 'viewer');
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const B = 'http://127.0.0.1:' + server.address().port;
  const man = await (await fetch(B + '/api/data?part=manifest')).json();
  ok('fixture /api/data manifest: 63 systems + admin_layer', Array.isArray(man.systems) && man.systems.length === 63 && 'admin_layer' in man);
  const coach = await (await fetch(B + '/api/data?part=coach')).json();
  ok('fixture /api/data coach responds', coach === null || typeof coach === 'object');
  const counts = await (await fetch(B + '/api/kb-admin?view=counts')).json();
  ok('fixture kb-admin counts', counts.ok && counts.counts.facts_total === 1994);
  const facts = await (await fetch(B + '/api/kb-admin?view=facts&limit=50&offset=0')).json();
  ok('fixture kb-admin facts', facts.ok && facts.facts.length === 1 && facts.facts[0].entity_name.includes('Gold'));
  const rq = await (await fetch(B + '/api/kb-admin?view=review-queue')).json();
  ok('fixture kb-admin review-queue shape', rq.ok && rq.counts && Array.isArray(rq.teeg) && Array.isArray(rq.drafts));
  const cf = await (await fetch(B + '/api/kb-admin?view=conflicts')).json();
  ok('fixture kb-admin conflicts shape', cf.ok && Array.isArray(cf.groups) && Array.isArray(cf.groups[0].items));
  const au = await (await fetch(B + '/api/audit?limit=50')).json();
  ok('fixture /api/audit shape', au.ok && Array.isArray(au.entries) && au.total === 0);
  const post = await (await fetch(B + '/api/fact-overrides', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'apply-layer', layer: { pkgOverrides: { x: { price: 1 } } } }) })).json();
  const layer = await (await fetch(B + '/api/fact-overrides?view=layer')).json();
  ok('fixture fact-overrides roundtrip', post.ok && layer.ok && layer.admin_layer.pkgOverrides.x.price === 1);
  const f03 = kbPayload.general.forms.find(f => f.id === 'form-03');
  const part = await fetch(B + '/api/forms-download?file=' + encodeURIComponent(f03.file + '.b64.0'));
  ok('fixture forms-download serves real b64 part with Content-Length', part.ok && Number(part.headers.get('content-length')) > 0);
  const login = await (await fetch(B + '/api/login', { method: 'POST' })).json();
  ok('fixture /api/login returns probe token', login.ok && login.token.includes('PROBE-FAKE'));
  /* Phase 8: real Phase 6/7 handlers behind the probe server */
  const hl = await (await fetch(B + '/api/health?view=summary')).json();
  ok('real /api/health summary: numeric score + components', hl.ok && typeof hl.health.score === 'number' && hl.health.components.length === 5, hl.ok ? 'score=' + hl.health.score : JSON.stringify(hl).slice(0, 120));
  const fb = await (await fetch(B + '/api/feedback?view=list&limit=100')).json();
  ok('real /api/feedback list: seeded report present', fb.ok && Array.isArray(fb.feedback) && fb.feedback.length >= 1 && fb.total >= 1, JSON.stringify(fb).slice(0, 120));
  const rt = await (await fetch(B + '/api/retrieval', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: 'ارخص نت للبيت', filters: {}, limit: 8 }) })).json();
  ok('real /api/retrieval: ranked results with package top-3', rt.ok && Array.isArray(rt.results) && rt.results.length > 0 && rt.results.slice(0, 3).some(r => r.kind === 'package'), JSON.stringify(rt).slice(0, 160));
  server.close();
  console.log('probe-fixtures: ' + (n - bad) + '/' + n + ' passed');
  process.exit(bad ? 1 : 0);
}
if (process.env.PROBE_FIXTURES_ONLY) { fixturesOnly().catch(e => { console.error(e); process.exit(1); }); }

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
  /* Phase 9 UX/WCAG permanent checks need real key events (focus
     traps and focus retention cannot be proven with .click()) */
  async function key(k, code, vk, shift) {
    /* rawKeyDown+char+keyUp with nativeVirtualKeyCode — the sequence
       ux-retest-probe proved actually activates buttons/summaries
       (plain keyDown/keyUp was a harness artifact, see ux-findings) */
    const base = { key: k, code: code || k, windowsVirtualKeyCode: vk || 0, nativeVirtualKeyCode: vk || 0, modifiers: shift ? 8 : 0 };
    await S('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    if (k === 'Enter') await S('Input.dispatchKeyEvent', { type: 'char', ...base, text: '\r' });
    await S('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    await sleep(110);
  }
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
  await evaluate("sessionStorage.setItem('wesmart.token', " + JSON.stringify(probeToken('admin')) + "); sessionStorage.removeItem('wesmart.session'); localStorage.setItem('wesmart.theme', JSON.stringify('light')); localStorage.setItem('wesmart.events', " + JSON.stringify(JSON.stringify(seedEvents)) + "); localStorage.setItem('wesmart.payments', " + JSON.stringify(JSON.stringify(seedPayments)) + "); localStorage.setItem('wesmart.favorites', " + JSON.stringify(JSON.stringify(['gold-home-600', 'superkix-29'])) + "); location.reload();");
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
  /* Phase 8 (Phase 6 surfaces): structured filter chips + hybrid strip */
  const sf = await evaluate("(()=>{var g={}; document.querySelectorAll('[data-sfilter]').forEach(b=>{g[b.dataset.sfilter]=(g[b.dataset.sfilter]||0)+1;}); return g;})()");
  check('search: filter chips billing/category/maxPrice/validity present', sf.billing >= 4 && sf.category >= 7 && sf.maxPrice >= 4 && sf.validity >= 2, JSON.stringify(sf));
  let stripOk = false;
  for (let i = 0; i < 12 && !stripOk; i++) { await sleep(400); stripOk = await evaluate("!!document.querySelector('.we-server-rank')"); }
  const stripTxt = stripOk ? await evaluate("document.querySelector('.we-server-rank').textContent.replace(/\\s+/g,' ').slice(0,160)") : '';
  check('search: hybrid retrieval strip renders ranked packages', stripOk && stripTxt.includes('الأقرب لطلبك'), stripTxt);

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
  /* Phase 8 (Phase 7 surface): «إجابة غلط؟» report flow on a real answer */
  const fbBtn = await evaluate("(()=>{var b=document.querySelector('#chatBox [data-fb]'); return {has:!!b, label:b?b.textContent.trim():''};})()");
  check('assistant feedback: «إجابة غلط؟» button on bot answer', fbBtn.has && fbBtn.label.includes('إجابة غلط'), JSON.stringify(fbBtn));
  await clickSel('#chatBox [data-fb]'); await sleep(400);
  const fbForm = await evaluate("(()=>{var f=document.querySelector('[data-fbform]'); var note=f?f.querySelector('.fb-note'):null; return {form:!!f, classes:f?f.querySelectorAll('input[type=radio], select option').length:0, warn:!!note && (note.getAttribute('placeholder')||'').includes('بيانات عملاء')};})()");
  check('assistant feedback: form opens with defect classes + no-customer-data warning', fbForm.form && fbForm.classes >= 4 && fbForm.warn, JSON.stringify(fbForm));
  await clickSel('[data-fbsend]'); await sleep(900);
  const fbSent = await evaluate("(()=>{var b=document.querySelector('#chatBox .fb-sent'); var t=document.getElementById('chatBox').textContent; return {sent:!!b && t.includes('اتسجل البلاغ'), formGone:!document.querySelector('[data-fbform]')};})()");
  check('assistant feedback: submit reaches sent state', fbSent.sent && fbSent.formGone, JSON.stringify(fbSent));

  /* ---- Phase 9 UX/WCAG permanent checks (D1-D13 regression gate) ----
     Root-cause fixes from .phase9-scratch/ux-findings.md, proven with
     real CDP key events + computed-style reads. Each check names its
     defect so a future regression points straight at the cause. */
  await setViewport(390);
  /* D5/D6/D7: feedback form — label association, Esc cancel, focus restore */
  await chatAsk('سعر جولد 600');
  await clickSel('#chatBox [data-fb]'); await sleep(400);
  let st = await evaluate("(()=>{var f=document.querySelector('[data-fbform]'); var lbl=f?f.querySelector('.fb-label'):null; var sel=f?f.querySelector('.fb-class'):null; var note=f?f.querySelector('.fb-note'):null; var nlbl=f?f.querySelector('label[for=\\\"'+(note?note.id:'')+'\\\"]'):null; return {form:!!f, labelFor:lbl?lbl.getAttribute('for'):null, selId:sel?sel.id:null, noteId:note?note.id:null, noteLabel:!!nlbl};})()");
  check('ux D6: feedback labels tied via for/id (select + textarea)', st.form && st.labelFor && st.labelFor === st.selId && st.noteLabel, JSON.stringify(st));
  await key('Escape', 'Escape', 27); await sleep(300);
  st = await evaluate("(()=>{var a=document.activeElement; return {formGone:!document.querySelector('[data-fbform]'), focusFb:!!(a&&a.hasAttribute&&a.hasAttribute('data-fb'))};})()");
  check('ux D7+D5: Escape cancels feedback form + focus back on «إجابة غلط؟»', st.formGone && st.focusFb, JSON.stringify(st));
  await clickSel('#chatBox [data-fb]'); await sleep(400);
  await clickSel('[data-fbcancel]'); await sleep(300);
  st = await evaluate("(()=>{var a=document.activeElement; return {formGone:!document.querySelector('[data-fbform]'), focusFb:!!(a&&a.hasAttribute&&a.hasAttribute('data-fb'))};})()");
  check('ux D5: cancel restores focus to originating feedback button', st.formGone && st.focusFb, JSON.stringify(st));
  await clickSel('#chatBox [data-fb]'); await sleep(400);
  await clickSel('[data-fbsend]'); await sleep(900);
  st = await evaluate("(()=>{var a=document.activeElement; return {sent:!!document.querySelector('#chatBox .fb-sent'), focusSent:!!(a&&a.classList&&a.classList.contains('fb-sent'))};})()");
  check('ux D5: submit success moves focus to .fb-sent status', st.sent && st.focusSent, JSON.stringify(st));
  /* D3/D8/D12/D13: search chips focus retention, groups, cue, status line */
  await goHash('#search', 800);
  st = await evaluate("(()=>{var rows=[...document.querySelectorAll('.we-search-filters .chips')]; return {rows:rows.length, grouped:rows.every(g=>g.getAttribute('role')==='group'&&g.getAttribute('aria-labelledby')&&document.getElementById(g.getAttribute('aria-labelledby')))};})()");
  check('ux D8: search filter rows are labelled groups', st.rows === 4 && st.grouped, JSON.stringify(st));
  await evaluate("document.querySelector('[data-sfilter=\"billing\"][data-sfval=\"card\"]').focus();");
  await key('Enter', 'Enter', 13); await sleep(400);
  st = await evaluate("(()=>{var b=document.querySelector('[data-sfilter=\"billing\"][data-sfval=\"card\"]'); var all=document.querySelector('[data-sfilter=\"billing\"][data-sfval=\"all\"]'); var cs=getComputedStyle(b); var bf=getComputedStyle(b,'::before'); return {pressed:b.getAttribute('aria-pressed'), allPressed:all.getAttribute('aria-pressed'), focused:document.activeElement===b, underline:cs.textDecorationLine, before:bf.content, beforeVis:bf.visibility, overflow:document.documentElement.scrollWidth-window.innerWidth};})()");
  check('ux D3: search chip keeps focus + aria-pressed toggles in place', st.pressed === 'true' && st.allPressed === 'false' && st.focused, JSON.stringify(st));
  check('ux D12: selected chip has non-color cue (underline + ✓ slot), no 390 overflow', (st.underline.includes('underline') || (st.before.includes('✓') && st.beforeVis === 'visible')) && st.overflow === 0, JSON.stringify(st));
  await evaluate("(()=>{var i=document.getElementById('searchInput'); i.value='ارخص نت للبيت'; document.getElementById('searchBtn').click(); return true;})()");
  await sleep(900);
  st = await evaluate("(()=>{var l=document.querySelector('.we-result-line'); return {role:l?l.getAttribute('role'):null, text:l?l.textContent.replace(/\\s+/g,' ').slice(0,60):''};})()");
  check('ux D13: search results announce via role=status line', st.role === 'status' && st.text.includes('لقينا') && st.text.includes('نتيجة'), JSON.stringify(st));
  await evaluate("(()=>{var i=document.getElementById('searchInput'); i.value='qqqqzzzz'; document.getElementById('searchBtn').click(); return true;})()");
  await sleep(900);
  st = await evaluate("(()=>{var l=document.querySelector('.we-result-line[role=\"status\"]'); return {text:l?l.textContent.replace(/\\s+/g,' ').slice(0,60):'', zero:document.getElementById('searchResults').textContent.includes('لا توجد نتائج')};})()");
  check('ux D13: zero-result search announces «لقينا 0 نتيجة»', st.text.includes('0 نتيجة') && st.zero, JSON.stringify(st));
  /* D4: system + coach toggle chips expose aria-pressed, focus retained */
  await goHash('#sys/super-kix', 900);
  st = await evaluate("(()=>{var cap=[...document.querySelectorAll('[data-fcapacity]')], per=[...document.querySelectorAll('[data-fperiod]')], bil=[...document.querySelectorAll('[data-fbilling]')]; return {cap:cap.length, per:per.length, bil:bil.length, pressed:[...cap,...per,...bil].every(b=>b.getAttribute('aria-pressed')!==null), oneTrue:bil.filter(b=>b.getAttribute('aria-pressed')==='true').length};})()");
  check('ux D4: system capacity/period/billing chips carry aria-pressed', st.cap >= 4 && st.per >= 5 && st.bil === 3 && st.pressed && st.oneTrue === 1, JSON.stringify(st));
  await evaluate("document.querySelector('[data-fbilling=\"prepaid\"]').focus();");
  await key('Enter', 'Enter', 13); await sleep(500);
  st = await evaluate("(()=>{var b=document.querySelector('[data-fbilling=\"prepaid\"]'); return {pressed:b.getAttribute('aria-pressed'), focused:document.activeElement===b};})()");
  check('ux D4: system chip click updates aria-pressed + focus retained after re-render', st.pressed === 'true' && st.focused, JSON.stringify(st));
  await goHash('#coach', 900);
  st = await evaluate("(()=>{var bs=[...document.querySelectorAll('[data-ccat]')]; return {n:bs.length, pressed:bs.every(b=>b.getAttribute('aria-pressed')!==null), group:!!document.querySelector('[data-ccat]')&&document.querySelector('[data-ccat]').closest('[role=\"group\"]')!==null};})()");
  check('ux D4: coach category chips carry aria-pressed in a labelled group', st.n >= 2 && st.pressed && st.group, JSON.stringify(st));
  /* D1/D2: modal focus trap, accessible name, inert background, restore */
  await goHash('#forms', 900);
  await evaluate("document.querySelector('#view [data-form]').focus();");
  await key('Enter', 'Enter', 13); await sleep(700);
  st = await evaluate("(()=>{var dlg=document.querySelector('#modalRoot .modal'); var lb=dlg?dlg.getAttribute('aria-labelledby'):null; var h=lb?document.getElementById(lb):null; var v=document.getElementById('view'); return {open:!!dlg, named:!!(h&&h.textContent.trim()), name:h?h.textContent.trim().slice(0,40):'', inside:!!(dlg&&dlg.contains(document.activeElement)), inert:!!(v&&v.inert===true)};})()");
  check('ux D1+D2: modal opens named, focus inside, background inert', st.open && st.named && st.inside && st.inert, JSON.stringify(st));
  for (let i = 0; i < 12; i++) await key('Tab', 'Tab', 9);
  st = await evaluate("(()=>{var m=document.getElementById('modalRoot'); return {inside:!!(m&&m.contains(document.activeElement))};})()");
  check('ux D1: Tab stays trapped inside modal after 12 tabs', st.inside, JSON.stringify(st));
  for (let i = 0; i < 4; i++) await key('Tab', 'Tab', 9, true);
  st = await evaluate("(()=>{var m=document.getElementById('modalRoot'); return {inside:!!(m&&m.contains(document.activeElement))};})()");
  check('ux D1: Shift+Tab stays trapped inside modal', st.inside, JSON.stringify(st));
  await key('Escape', 'Escape', 27); await sleep(400);
  st = await evaluate("(()=>{var m=document.getElementById('modalRoot'); var a=document.activeElement; var v=document.getElementById('view'); return {closed:!(m&&m.textContent.trim().length>20), restored:!!(a&&a.hasAttribute&&a.hasAttribute('data-form')), inertOff:!(v&&v.inert===true)};})()");
  check('ux D1: Escape closes modal, focus restored to opener, inert lifted', st.closed && st.restored && st.inertOff, JSON.stringify(st));
  /* D1-class follow-up: drawer (aria-modal) focus trap + restore */
  await evaluate("(()=>{var b=document.querySelector('[data-nav=\"more\"]')||document.getElementById('menuBtn'); if(b){b.focus(); b.click();} return !!b;})()"); await sleep(600);
  st = await evaluate("(()=>{var d=document.querySelector('#drawerRoot .drawer'); var v=document.getElementById('view'); return {open:!!d, inside:!!(d&&d.contains(document.activeElement)), inert:!!(v&&v.inert===true)};})()");
  check('ux drawer: opens with focus inside + background inert', st.open && st.inside && st.inert, JSON.stringify(st));
  for (let i = 0; i < 14; i++) await key('Tab', 'Tab', 9);
  st = await evaluate("(()=>{var d=document.getElementById('drawerRoot'); return {inside:!!(d&&d.contains(document.activeElement))};})()");
  check('ux drawer: Tab stays trapped inside drawer after 14 tabs', st.inside, JSON.stringify(st));
  await key('Escape', 'Escape', 27); await sleep(400);
  st = await evaluate("(()=>{var d=document.getElementById('drawerRoot'); var a=document.activeElement; var v=document.getElementById('view'); return {closed:!(d&&d.querySelector('.drawer')), restored:!!(a&&((a.dataset&&a.dataset.nav==='more')||a.id==='menuBtn'||a.id==='view')), inertOff:!(v&&v.inert===true)};})()");
  check('ux drawer: Escape closes, focus restored, inert lifted', st.closed && st.restored && st.inertOff, JSON.stringify(st));
  /* D9/D11: chart table scopes + pace progressbars */
  await goHash('#targets', 900);
  st = await evaluate("(()=>{var tbl=document.querySelector('#chartDataTable table'); var bars=[...document.querySelectorAll('.progress[role=\"progressbar\"]')]; return {th:tbl?tbl.querySelectorAll('th').length:0, scoped:tbl?[...tbl.querySelectorAll('th')].filter(x=>x.hasAttribute('scope')).length:0, rowHeads:tbl?tbl.querySelectorAll('tbody th[scope=\"row\"]').length:0, bars:bars.length, barsOk:bars.every(b=>b.getAttribute('aria-valuemin')==='0'&&b.getAttribute('aria-valuemax')==='100'&&/^\\d+$/.test(b.getAttribute('aria-valuenow')||'')&&!!b.getAttribute('aria-label'))};})()");
  check('ux D9: chart table th scope=col + day th scope=row', st.th > 0 && st.scoped === st.th && st.rowHeads > 0, JSON.stringify(st));
  check('ux D11: pace bars are progressbars with min/max/now + label', st.bars >= 1 && st.barsOk, JSON.stringify(st));
  /* D10: health center status announcements + score band */
  await goHash('#admin', 800); await clickSel('[data-admsec="health"]'); await sleep(1400);
  st = await evaluate("(()=>{var sc=document.querySelector('.hl-score'); var num=document.querySelector('.hl-score-num'); var band=document.querySelector('.hl-score-band'); return {status:!!(sc&&sc.getAttribute('role')==='status'), band:band?band.textContent.trim():'', cls:num?num.className:''};})()");
  check('ux D10: health score announced as status with text band + applied class', st.status && /جيد|يحتاج شغل|ضعيف/.test(st.band) && /green|amber|red/.test(st.cls), JSON.stringify(st));
  st = await evaluate("(()=>{document.getElementById('hlReload').click(); var l=document.querySelector('#hlBox [role=\"status\"]'); return {loading:!!l&&l.textContent.includes('جارٍ')};})()");
  check('ux D10: health loading state is role=status', st.loading, JSON.stringify(st));
  await sleep(1200);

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
  const fInteg = await evaluate("WEForms.downloadBuiltin(WEStore.state.K.general.forms.find(f=>f.id==='form-03')).then(b=>({ok:true,size:b.size})).catch(e=>({ok:false,err:e.message}))");
  const f03 = await evaluate("WEStore.state.K.general.forms.find(f=>f.id==='form-03').size");
  check('forms: builtin download verifies integrity (size matches)', fInteg.ok && fInteg.size === f03, JSON.stringify(fInteg) + ' expected=' + f03);
  await evaluate("(()=>{var m=document.getElementById('modalRoot'); var b=m?[...m.querySelectorAll('button')].find(x=>/إغلاق|✕|×/.test(x.textContent)||x.getAttribute('aria-label')==='إغلاق'):null; if(b)b.click(); return true;})()"); await sleep(300);

  /* ---- admin review queue accept -> restore ---- */
  await goHash('#admin', 800); await clickSel('[data-admsec="prices"]'); await sleep(600);
  st = await evaluate("(()=>{var b=document.querySelector('[data-offaccept]'); return {has:!!b, id:b?b.dataset.offaccept:null, rows:document.querySelectorAll('[data-offaccept]').length};})()");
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
    /* current build has no upload password field — the admin token authorizes (mocked API) */
    document.getElementById('upTitle').value = 'نموذج قياس مرحلة 9';
    return true;
  })()`);
  await sleep(300); await clickSel('#upSave'); await sleep(900);
  const upSt = await evaluate("(()=>({calls:window.__upCalls, status:(document.getElementById('upStatus')||{}).textContent||''}))()");
  check('admin forms: mocked upload success state', upSt.calls && upSt.calls.length === 1 && upSt.calls[0].title === 'نموذج قياس مرحلة 9', JSON.stringify(upSt));

  /* ---- new 3.0 pages on fixtures (P0 C1 additions) ---- */
  await goHash('#admin', 800); await clickSel('[data-admsec="kbm"]'); await sleep(900);
  st = await evaluate("(()=>{var t=document.getElementById('view').textContent; return {counts:t.includes('1,994')||t.includes('1994'), fact:t.includes('WE Gold Home 600'), search:!!document.getElementById('kbmQ')};})()");
  check('kb manager: counts + fact row render from fixture', st.counts && st.fact && st.search, JSON.stringify(st));
  await clickSel('[data-admsec="queue"]'); await sleep(800);
  st = await evaluate("(()=>{var t=document.getElementById('view').textContent; return {queue:t.includes('قائمة المراجعة')||t.includes('فروقات أسعار te.eg')};})()");
  check('review queue: renders from fixture', st.queue, JSON.stringify(st));
  await clickSel('[data-admsec="audit"]'); await sleep(800);
  st = await evaluate("(()=>{var t=document.getElementById('view').textContent; return {audit:t.includes('إجمالي المطابق')||t.includes('سجل التدقيق')};})()");
  check('audit viewer: renders from fixture', st.audit, JSON.stringify(st));
  /* Phase 8 (Phase 7 surfaces): Data Health Center + AI Feedback Center
     render from the REAL handlers (see runRealHandler fixtures). */
  await clickSel('[data-admsec="health"]'); await sleep(1400);
  st = await evaluate("(()=>{var t=document.getElementById('view').textContent; var sc=document.querySelector('.hl-score-num'); return {title:t.includes('درجة صحة البيانات'), score:sc?sc.textContent.trim():'', comps:document.querySelectorAll('.hl-comp').length, issues:t.includes('المشاكل المفتوحة')};})()");
  check('health center: score + 5 components + issues render (real handler)', st.title && /^\d+(\.\d+)?$/.test(st.score) && st.comps === 5 && st.issues, JSON.stringify(st));
  st = await evaluate("(()=>{var t=document.getElementById('view').textContent; return {split:t.includes('بلا أي سعر') && t.includes('قبل الضريبة فقط'), conflicts:t.includes('التعارضات — مفتوح'), queues:t.includes('قوائم الانتظار')};})()");
  check('health center: missing-price split + conflicts + queues visible', st.split && st.conflicts && st.queues, JSON.stringify(st));
  await clickSel('[data-admsec="aifeedback"]'); await sleep(1200);
  st = await evaluate("(()=>{var t=document.getElementById('view').textContent; return {title:t.includes('مركز أخطاء'), seeded:t.includes('سعر جولد 600 كام؟'), tabs:document.querySelectorAll('[data-fbtab]').length};})()");
  check('feedback center: seeded report listed + 3 tabs (real handler)', st.title && st.seeded && st.tabs === 3, JSON.stringify(st));
  await clickSel('[data-fbtab="digest"]'); await sleep(900);
  st = await evaluate("(()=>{var t=document.getElementById('view').textContent; return {digest:t.includes('الملخص') || t.includes('الأسبوع')};})()");
  check('feedback center: weekly digest tab renders', st.digest, JSON.stringify(st));

  /* ---- targets/BSS surface ---- */
  await goHash('#targets', 800); txt = await viewText();
  check('targets: divisions + seeded events visible', txt.includes('Mobile') && (txt.includes('FBB') || txt.includes('الإنترنت')), txt.slice(0, 160));
  st = await evaluate("(()=>{var d=document.querySelector('details.chart-alt'); var tbl=document.querySelector('#chartDataTable table'); var cum=document.getElementById('chCum'); return {details:!!d, rows:tbl?tbl.querySelectorAll('tbody tr').length:0, aria:cum?cum.getAttribute('aria-label'):null, summary:document.getElementById('chartDataTable')?document.getElementById('chartDataTable').textContent.includes('إجمالي وحدات الشهر'):false};})()");
  check('targets charts: text-alternative table + aria-labels present', st.details && st.rows > 0 && !!st.aria && st.summary, JSON.stringify(st));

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
  await evaluate("sessionStorage.setItem('wesmart.token', " + JSON.stringify(probeToken('viewer')) + "); location.reload();");
  await waitReady(); await goHash('#admin', 800);
  const vw = await evaluate("(()=>({hash:location.hash, adminUI:!!document.querySelector('[data-admsec]'), text:document.getElementById('view').textContent.slice(0,80)}))()");
  check('viewer: #admin blocked (no admin UI)', !vw.adminUI, JSON.stringify(vw));
  await goHash('#forms', 800);
  const vf = await evaluate("(()=>({upload:!!document.querySelector('#view input[type=\"file\"]')}))()");
  check('viewer: forms no upload control', !vf.upload, JSON.stringify(vf));
  /* Phase 8: employee feedback button is an employee feature — viewer keeps it */
  await chatAsk('سعر جولد 600');
  const vfb = await evaluate("(()=>({has:!!document.querySelector('#chatBox [data-fb]')}))()");
  check('viewer: assistant «إجابة غلط؟» available to employees', vfb.has, JSON.stringify(vfb));

  /* ---- back to admin for screenshots ---- */
  await evaluate("sessionStorage.setItem('wesmart.token', " + JSON.stringify(probeToken('admin')) + "); location.reload();");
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
if (!process.env.PROBE_FIXTURES_ONLY) main().catch(e => { console.error(e); process.exit(1); });
