// Redesign Phase 7 Space probe: measures the Space Admin Dashboard
// (SettingsView) + package/system editors in real Chrome against a
// local verification bundle (/tmp/p7space/dist, built from the same
// client entry + Tailwind) with a stub actions server holding
// SYNTHETIC data only. app.db is never opened or served.
// Run: node tests/phase7-space-probe.js

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const DIST = '/tmp/p7space/dist';
const CHROME = process.env.CHROME_BIN || '/home/hatch/workspace/tools/pptr/chrome-headless-shell/linux-158.0.8127.107/chrome-headless-shell-linux64/chrome-headless-shell';
const PORT = 8947;
const DBG = 9347;
const WIDTHS = [360, 375, 390, 414, 430, 768, 1024, 1366, 1440];
const SHOTDIR = path.join(__dirname, '..', 'redesign-phase7-shots', 'space');
fs.mkdirSync(SHOTDIR, { recursive: true });

/* ---------- stub actions state (synthetic, in-memory) ---------- */
const MONTH = '2026-12';
function mkEvents() {
  const cats = [['mobile', 'خط'], ['fbb', 'إنترنت منزلي'], ['fv', 'خط أرضي'], ['gold', 'WE Gold'], ['wallet', 'محفظة']];
  const ev = [];
  for (let i = 0; i < 12; i++) {
    const [c, s] = cats[i % cats.length];
    ev.push({ id: i + 1, date: MONTH + '-' + String(1 + (i % 7)).padStart(2, '0'), category: c, subtype: s, service_number: '010000000' + i, amount: 100 + i * 10, source: 'probe', txn_ids: ['P7-' + i], components: [], note: null, gold_candidate: false, counts_unit: true, is_reversal: false });
  }
  return ev;
}
const state = {
  overrides: new Map(),
  edits: new Map(),
  custom: new Map(),
  events: mkEvents(),
  payments: Array.from({ length: 12 }, (_, i) => ({ id: i + 1, date: MONTH + '-02', nst: 'P7', amount: 50, txn_id: 'PP7-' + i })),
  settings: { targets: { [MONTH]: { mobile: 40, gold: 10, fbb: 30, fv: 25, wallet: 15 } }, incentive_rates: {}, gold_threshold: 80, off_weekdays: [5], cpe_rental_counts_unit: false },
  imports: [
    { id: 2, filename: 'probe-bss.xlsx', imported_at: '2026-12-05T10:00:00.000Z', rows_total: 730, events_created: 57, duplicates_skipped: 3 },
    { id: 1, filename: 'probe-bss-2.xlsx', imported_at: '2026-12-01T10:00:00.000Z', rows_total: 100, events_created: 9, duplicates_skipped: 0 },
  ],
};
function handleAction(action, args) {
  switch (action) {
    case 'getSettings': return { settings: state.settings };
    case 'setSettings': state.settings = args.settings; return { ok: true };
    case 'getMonth': {
      const ev = state.events.filter((e) => e.date.startsWith(args.month));
      const pay = state.payments.filter((p) => p.date.startsWith(args.month));
      return { events: ev, payments: pay, sales_revenue: ev.reduce((s, e) => s + e.amount, 0), prepayment_revenue: pay.reduce((s, p) => s + p.amount, 0) };
    }
    case 'getPriceOverrides': return { overrides: [...state.overrides.values()] };
    case 'setPriceOverride': {
      if (args.clear_all) { state.overrides.delete(args.pkg_id); return { ok: true }; }
      const cur = state.overrides.get(args.pkg_id) || { pkg_id: args.pkg_id, price_incl: null, price_excl: null, setup_incl: null, line_price_incl: null };
      for (const k of ['price_incl', 'price_excl', 'setup_incl', 'line_price_incl']) if (k in args) cur[k] = args[k];
      cur.updated_at = '2026-12-08T00:00:00.000Z';
      state.overrides.set(args.pkg_id, cur);
      return { ok: true };
    }
    case 'getContentEdits': return { edits: [...state.edits.values()], custom: [...state.custom.values()] };
    case 'setContentEdit': {
      const key = args.kind + ':' + args.entity_id;
      if (args.data == null) state.edits.delete(key);
      else state.edits.set(key, { entity_id: args.entity_id, kind: args.kind, data: args.data, updated_at: '2026-12-08T00:00:00.000Z' });
      return { ok: true };
    }
    case 'resetContentEdits': { const n = state.edits.size + state.custom.size; state.edits.clear(); state.custom.clear(); return { ok: true, removed: n }; }
    case 'saveCustomEntity': state.custom.set(args.kind + ':' + args.id, { id: args.id, kind: args.kind, data: args.data, updated_at: '2026-12-08T00:00:00.000Z' }); return { ok: true };
    case 'deleteCustomEntity': { for (const k of [...state.custom.keys()]) if (k.endsWith(':' + args.id)) state.custom.delete(k); return { ok: true }; }
    case 'listImports': return { imports: state.imports.slice(0, args.limit || 12) };
    case 'searchEvents': return { events: state.events };
    case 'listMonths': return { months: [MONTH] };
    default: return { ok: true };
  }
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url.startsWith('/actions')) {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      try {
        const { action, args } = JSON.parse(body || '{}');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: handleAction(action, args || {}) }));
      } catch (e) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: String(e) }));
      }
    });
    return;
  }
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(DIST, p);
  if (fs.existsSync(f) && fs.statSync(f).isFile()) {
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    res.end(fs.readFileSync(f));
  } else {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(fs.readFileSync(path.join(DIST, 'index.html')));
  }
});

/* ---------- CDP ---------- */
let ws, msgId = 0;
const pending = new Map();
function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function evaluate(expr) {
  const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result.value;
}
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name + ' (' + detail + ')'); console.log('FAIL', name, detail); }
}
async function shot(name) {
  const r = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOTDIR, name + '.png'), Buffer.from(r.data, 'base64'));
  console.log('shot', name);
}
async function setWidth(w) {
  await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 768 });
}
async function setTheme(dark) {
  await evaluate(`(()=>{document.documentElement.dataset.hatchColorScheme = ${JSON.stringify(dark ? 'dark' : 'light')}; document.documentElement.setAttribute('data-hatch-host-theme',''); const r=document.querySelector('[data-generated-space-root]'); if(r){r.dataset.theme=${JSON.stringify(dark ? 'dark' : 'light')};} localStorage.setItem('we-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); return true;})()`);
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
  await sleep(350);
}
const MEASURE = `(() => {
  const root = document.querySelector('[data-generated-space-root]') || document.body;
  const vw = document.documentElement.clientWidth;
  function effBg(el) { let n = el; while (n) { const cs = getComputedStyle(n); const b = cs.backgroundColor; if (b && b !== 'rgba(0, 0, 0, 0)' && b !== 'transparent') return b; const gi = cs.backgroundImage || ''; const gm = gi.match(/rgb\\(\\d+,\\s*\\d+,\\s*\\d+\\)/g); if (gm && gm.length) return gm[gm.length - 1]; n = n.parentElement; } return 'rgb(255,255,255)'; }
  function lum(rgb) { const m = rgb.match(/[\\d.]+/g).map(Number); const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); }
  function ratio(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  let overflow = 0, clip = 0, minContrast = 99, worstC = '', minTouch = 999, worstT = '', minFont = 99, worstF = '';
  const els = root.querySelectorAll('button, a, input, select, textarea, [role="tab"]');
  els.forEach((el) => {
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden' || cs.display === 'none') return;
    if (r.left < -1 || r.right > vw + 1) {
      let n = el.parentElement, clipped = false;
      while (n) { const o = getComputedStyle(n).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') { clipped = true; break; } n = n.parentElement; }
      if (clipped) clip++; else overflow++;
    }
    const t = Math.min(r.width, r.height);
    if (el.tagName !== 'INPUT' || el.type !== 'checkbox') { if (t < minTouch) { minTouch = t; worstT = (el.textContent || el.tagName).trim().slice(0, 30); } }
  });
  root.querySelectorAll('p, span, b, strong, h1, h2, h3, h4, label, button, a, legend, li, td, th, div').forEach((el) => {
    if (el.closest('.we-logo-btn')) return; /* brand logotype: WCAG-exempt, circle bg is an SVG rect */
    if (el.children.length && el.tagName === 'DIV') return;
    const txt = (el.textContent || '').trim(); if (!txt) return;
    const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
    if (r.width === 0 || cs.visibility === 'hidden' || cs.display === 'none') return;
    const fs2 = parseFloat(cs.fontSize);
    if (fs2 < minFont) { minFont = fs2; worstF = txt.slice(0, 30); }
    const cr = ratio(cs.color, effBg(el));
    if (cr < minContrast) { minContrast = cr; worstC = txt.slice(0, 30); }
  });
  return { overflow, clip, minContrast: Math.round(minContrast * 100) / 100, worstC, minTouch: Math.round(minTouch), worstT, minFont, worstF, scrollW: root.scrollWidth, clientW: root.clientWidth };
})()`;

async function goHash(hash, wait = 800) {
  await evaluate(`location.hash = ${JSON.stringify(hash)}`);
  await sleep(wait);
}
async function clickText(txt) {
  return evaluate(`(()=>{var bs=[...document.querySelectorAll('button, a')]; var b=bs.find(x=>x.textContent.includes(${JSON.stringify(txt)})); if(b){b.click(); return true;} return false;})()`);
}

async function main() {
  await new Promise((r) => server.listen(PORT, r));
  const profile = '/tmp/p7space/profile';
  fs.rmSync(profile, { recursive: true, force: true });
  const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--remote-debugging-port=' + DBG, '--user-data-dir=' + profile, '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
  let target = null;
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + DBG + '/json/list');
      const j = await r.json();
      target = j.find((t) => t.type === 'page');
      if (target) break;
    } catch (e) {}
    await sleep(300);
  }
  if (!target) throw new Error('chrome CDP not reachable');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.reject(new Error(JSON.stringify(d.error))) : p.resolve(d.result); }
  };
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await setWidth(390);
  await cdp('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/#v/settings' });
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    const ready = await evaluate("document.querySelectorAll('.p7-kpi').length >= 7 && document.body.textContent.includes('probe-bss.xlsx') && document.body.textContent.includes('مش متاح في النسخة الحالية')");
    if (ready) break;
  }

  await evaluate("(()=>{var b=document.querySelector('[data-admin-tab=\"overview\"]'); if(b) b.click(); return !!b;})()");
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    const ready = await evaluate("document.querySelectorAll('.p7-kpi').length >= 7 && document.body.textContent.includes('probe-bss.xlsx')");
    if (ready) break;
  }
  console.log('DEBUG', JSON.stringify(await evaluate("(()=>({hash:location.hash,kpis:document.querySelectorAll('.p7-kpi').length,tabs:document.querySelectorAll('[data-admin-tab]').length,active:(document.querySelector('[data-admin-tab].on')||{}).dataset?.adminTab||'',text:document.body.textContent.replace(/\\s+/g,' ').slice(0,700)}))()")));
  let st = await evaluate("(()=>({tabs:document.querySelectorAll('[data-admin-tab]').length, dash:document.body.textContent.includes('لوحة الإدارة'), kpis:document.querySelectorAll('.p7-kpi').length}))()");
  check('walk: admin dashboard renders with 6 tabs', st.tabs === 6 && st.dash, JSON.stringify(st));
  st = await evaluate("(()=>{var t=document.body.textContent; return {sys:t.includes('63'), pkgs:t.includes('422'), forms:t.includes('74'), queue:t.includes('مراجعة أسعار te.eg'), conflicts:t.includes('16'), sales:t.includes('12'), imports:t.includes('probe-bss.xlsx'), audit:t.includes('مش متاح في النسخة الحالية')};})()");
  check('walk: overview real counts + queue + conflicts + sales + imports + audit note', st.sys && st.pkgs && st.forms && st.queue && st.conflicts && st.sales && st.imports && st.audit, JSON.stringify(st));
  await shot('p7-space-overview-390-light');

  /* prices: queue accept -> override listed -> clear with named confirm */
  await evaluate("document.querySelector('[data-admin-tab=\"prices\"]').click()");
  await sleep(600);
  st = await evaluate("(()=>({rows:[...document.querySelectorAll('button')].filter(b=>b.textContent.includes('اعتماد الرسمي')).length, hasQueue:document.body.textContent.includes('مراجعة الأسعار الرسمية')}))()");
  check('walk: review queue rows present', st.hasQueue && st.rows > 0, JSON.stringify(st));
  const q0 = st.rows;
  await evaluate("(()=>{var b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('اعتماد الرسمي')); b.click(); return true;})()");
  await sleep(900);
  st = await evaluate("(()=>({rows:[...document.querySelectorAll('button')].filter(b=>b.textContent.includes('اعتماد الرسمي')).length, listed:document.body.textContent.includes('استعادة الأصلي'), ovCount:document.body.textContent.includes('الأسعار المعدّلة عندك (1)')}))()");
  check('walk: accept creates override + queue shrinks', st.rows === q0 - 1 && st.listed && st.ovCount, JSON.stringify(st) + ' q0=' + q0);
  await shot('p7-space-prices-390-light');
  await evaluate("(()=>{var b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='استعادة الأصلي'); b.click(); return true;})()");
  await sleep(400);
  st = await evaluate("(()=>({confirm:document.body.textContent.includes('متأكد؟ استعيد الأصلي'), names:[...document.querySelectorAll('button')].some(b=>(b.getAttribute('aria-label')||'').includes('تأكيد استعادة السعر الأصلي لباقة'))}))()");
  check('walk: clear confirmation names the package', st.confirm && st.names, JSON.stringify(st));
  await evaluate("(()=>{var b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('متأكد؟ استعيد الأصلي')); b.click(); return true;})()");
  await sleep(900);
  st = await evaluate("(()=>({rows:[...document.querySelectorAll('button')].filter(b=>b.textContent.includes('اعتماد الرسمي')).length, empty:document.body.textContent.includes('لسه مفيش أسعار معدّلة محفوظة')}))()");
  check('walk: revert restores queue row + overrides empty', st.rows === q0 && st.empty, JSON.stringify(st));

  /* sources: conflicts grouped */
  await evaluate("document.querySelector('[data-admin-tab=\"sources\"]').click()");
  await sleep(500);
  st = await evaluate("(()=>{var t=document.body.textContent; return {open:t.includes('قيد التأكيد (16)'), resolved:t.includes('محسوم (7)'), noPages:!t.includes('صفحة 1')};})()");
  check('walk: conflicts grouped open/resolved', st.open && st.resolved, JSON.stringify(st));
  await shot('p7-space-sources-390-light');

  /* forms + settings sections */
  await evaluate("document.querySelector('[data-admin-tab=\"forms\"]').click()");
  await sleep(400);
  st = await evaluate("(()=>({note:document.body.textContent.includes('الموقع الرئيسي بس'), count:document.body.textContent.includes('74')}))()");
  check('walk: forms section honest main-site upload note', st.note && st.count, JSON.stringify(st));
  await evaluate("document.querySelector('[data-admin-tab=\"settings\"]').click()");
  await sleep(400);
  st = await evaluate("(()=>({thr:document.body.textContent.includes('80'), backup:document.body.textContent.includes('تصدير نسخة احتياطية كاملة'), cpe:document.body.textContent.includes('حساب إيجار CPE')}))()");
  check('walk: settings summary real values + backup', st.thr && st.backup && st.cpe, JSON.stringify(st));

  /* content section */
  await evaluate("document.querySelector('[data-admin-tab=\"content\"]').click()");
  await sleep(400);
  st = await evaluate("(()=>({edits:document.body.textContent.includes('تعديلات محتوى محفوظة'), guide:document.body.textContent.includes('فتح الأنظمة للتعديل')}))()");
  check('walk: content section counts + guidance', st.edits && st.guide, JSON.stringify(st));

  /* package editor: open Super Kix 29 via its deep link */
  await goHash('#pkg/superkix-29', 1200);
  st = await evaluate("(()=>({detail:document.body.textContent.includes('42.05'), editorBtn:document.body.textContent.includes('تعديل بيانات الباقة')}))()");
  check('walk: package detail opens with editor entry', st.detail && st.editorBtn, JSON.stringify(st));
  await evaluate("(()=>{var b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('فتح المحرر')); if(b) b.click(); return true;})()");
  await sleep(500);
  st = await evaluate("(()=>({groups:document.querySelectorAll('.p7-editor-group').length, legends:[...document.querySelectorAll('.p7-editor-group legend')].map(l=>l.textContent), cancel:[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='إلغاء')}))()");
  check('walk: package editor grouped + cancel', st.groups >= 5 && st.cancel, JSON.stringify(st));
  await shot('p7-space-pkgeditor-390-light');
  /* invalid number blocked */
  await evaluate("(()=>{var inp=document.querySelector('input[aria-label^=\"تعديل الشهري شامل الضريبة\"]'); inp.focus(); inp.select(); document.execCommand('insertText', false, '-5'); var b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('حفظ التعديل')); b.click(); return inp.value;})()");
  await sleep(500);
  st = await evaluate("(()=>({err:(document.querySelector('.p7-form-err')||{}).textContent||''}))()");
  check('walk: negative number blocked with message', st.err.includes('لازم تكون رقمًا'), JSON.stringify(st));
  /* valid edit saves (notes), then restore via named confirm */
  await evaluate("(()=>{var inp=document.querySelector('input[aria-label^=\"تعديل الشهري شامل الضريبة\"]'); inp.focus(); inp.select(); document.execCommand('insertText', false, '42.05'); var n=document.querySelector('textarea[aria-label^=\"تعديل ملاحظات\"]'); n.focus(); document.execCommand('insertText', false, 'ملاحظة قياس مرحلة 7'); var b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('حفظ التعديل')); b.click(); return true;})()");
  await sleep(1000);
  st = await evaluate("(()=>({saved:document.body.textContent.includes('ملاحظة قياس مرحلة 7'), restore:[...document.querySelectorAll('button')].some(b=>b.textContent.includes('استعادة الأصلي'))}))()");
  check('walk: edit saves + restore affordance appears', st.saved && st.restore, JSON.stringify(st));
  await evaluate("(()=>{var b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('استعادة الأصلي')); b.click(); return true;})()");
  await sleep(500);
  st = await evaluate("(()=>({names:document.body.textContent.includes('استعادة باقة «')}))()");
  check('walk: restore confirmation names the package', st.names, JSON.stringify(st));
  await evaluate("(()=>{var b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('استعيد الأصلي')); b.click(); return true;})()");
  await sleep(1000);
  st = await evaluate("(()=>({gone:!document.body.textContent.includes('ملاحظة قياس مرحلة 7')}))()");
  check('walk: restore reverts the edit', st.gone, JSON.stringify(st));

  /* measurements: admin pages x widths x themes */
  const pages = [
    ['overview', async () => { await goHash('#v/settings', 700); await evaluate("document.querySelector('[data-admin-tab=\"overview\"]').click()"); await sleep(400); }],
    ['prices', async () => { await evaluate("document.querySelector('[data-admin-tab=\"prices\"]').click()"); await sleep(400); }],
    ['sources', async () => { await evaluate("document.querySelector('[data-admin-tab=\"sources\"]').click()"); await sleep(400); }],
    ['content', async () => { await evaluate("document.querySelector('[data-admin-tab=\"content\"]').click()"); await sleep(400); }],
    ['forms', async () => { await evaluate("document.querySelector('[data-admin-tab=\"forms\"]').click()"); await sleep(400); }],
    ['settings-sec', async () => { await evaluate("document.querySelector('[data-admin-tab=\"settings\"]').click()"); await sleep(400); }],
  ];
  const agg = { overflow: 0, clip: 0, minContrast: 99, minTouch: 999, minFont: 99 };
  for (const [pname, open] of pages) {
    await open();
    for (const dark of [false, true]) {
      await setTheme(dark);
      for (const w of WIDTHS) {
        await setWidth(w); await sleep(120);
        const m = await evaluate(MEASURE);
        agg.overflow = Math.max(agg.overflow, m.overflow); agg.clip = Math.max(agg.clip, m.clip);
        agg.minContrast = Math.min(agg.minContrast, m.minContrast); agg.minTouch = Math.min(agg.minTouch, m.minTouch); agg.minFont = Math.min(agg.minFont, m.minFont);
        check(`measure ${pname} ${dark ? 'dark' : 'light'} ${w}: overflow 0`, m.overflow === 0, 'overflow=' + m.overflow);
        check(`measure ${pname} ${dark ? 'dark' : 'light'} ${w}: contrast>=4.5`, m.minContrast >= 4.5, m.minContrast + ' ' + m.worstC);
        check(`measure ${pname} ${dark ? 'dark' : 'light'} ${w}: touch>=44`, m.minTouch >= 44, m.minTouch + ' ' + m.worstT);
        check(`measure ${pname} ${dark ? 'dark' : 'light'} ${w}: font>=11`, m.minFont >= 11, m.minFont + ' ' + m.worstF);
      }
    }
    await setTheme(false); await setWidth(390);
    await shot('p7-space-' + pname + '-390-light');
  }
  console.log('MEASURE AGG', JSON.stringify(agg));
  fs.writeFileSync(path.join(__dirname, '..', 'redesign-scratch', 'phase7-space-measure.json'), JSON.stringify({ agg, pass, fail, failures }, null, 2));

  console.log(`PHASE7 SPACE PROBE: ${pass} checks, ${fail} failures`);
  if (failures.length) console.log('FAILURES:', failures.join(' | '));
  console.log(fail ? 'PROBE FAIL' : 'PROBE PASS');
  chrome.kill(); server.close();
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.log('PROBE CRASH', e.stack || e); process.exit(1); });
