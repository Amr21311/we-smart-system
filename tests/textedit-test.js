/* textedit-test (universal admin text editing, 2026-12-08):
   registry coverage, /api/text-overrides auth + validation + audit,
   and the client annotator/applier under a minimal fake DOM.
   Guarantees under test: every static UI string has a registry key;
   only admin writes; viewer reads; forged tokens rejected; style values
   validated (11px floor); override text renders as inert text (XSS);
   numbers/prices are never wrapped as editable text; assistant answer
   bodies (.msg-body) are excluded; data texts map to data-path keys. */
'use strict';
const path = require('path');
const fs = require('fs');
const API = path.join(__dirname, '..', 'vercel-site', 'api');
const SITE = path.join(__dirname, '..', 'vercel-site');
const { hashPassword } = require(path.join(API, '_auth'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env.AUTH_SECRET = 'textedit-test-secret-32-chars-long-xx';
process.env.VIEWER_PW_HASH = hashPassword('viewer-test-pw');
delete process.env.KV_REST_API_URL;
delete process.env.KV_REST_API_TOKEN;
delete process.env.BLOB_READ_WRITE_TOKEN;

function mockRes() {
  return {
    statusCode: 0, body: null, headers: {}, sent: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.sent = b; return this; }
  };
}
let ipSeq = 300;
function req(method, body, headers, query) {
  return { method: method, body: body, query: query || {}, headers: Object.assign({ 'x-forwarded-for': '10.2.0.' + (++ipSeq) }, headers || {}) };
}
function bearer(t) { return { authorization: 'Bearer ' + t }; }

let pass = 0, fail = 0;
function t(name, cond) { if (cond) pass++; else { fail++; console.log('FAIL:', name); } }

/* ================= 1) registry coverage ================= */
const reg = require(path.join(__dirname, '..', 'scripts', 'build-text-registry.js'));
const built = reg.buildRegistry();
const registry = built.registry;
t('registry has >= 1000 keys', built.keys >= 1000);
let covered = 0, total = 0;
reg.SOURCES.forEach(function (src) {
  const norms = reg.scanFile(src);
  norms.forEach(function (norm) {
    total++;
    if (registry[reg.keyFor(norm)] != null) covered++;
  });
});
const coverage = total ? (covered / total) * 100 : 0;
console.log('registry: ' + built.keys + ' keys, static-segment coverage ' + covered + '/' + total + ' = ' + coverage.toFixed(2) + '%');
t('registry covers >= 95% of static strings', coverage >= 95);
t('registry covers 100% of scanned static strings', covered === total);
['تسجيل الدخول', 'تفاصيل الباقة', 'نسخ تفاصيل الباقة', 'السعر قبل الخصم', 'بعد خصم الموظفين 50%'].forEach(function (s) {
  t('spot key present: ' + s, registry[reg.keyFor(reg.normalize(s))] != null);
});
const shipped = fs.readFileSync(path.join(SITE, 'js', 'text-registry.js'), 'utf8');
t('shipped text-registry.js matches a fresh build', shipped.indexOf('WETextRegistry') !== -1 && Object.keys(registry).every(function (k) { return shipped.indexOf(k) !== -1; }));

/* ================= 2) API: auth, validation, round-trip, audit ================= */
(async () => {
  const login = require(path.join(API, 'login.js'));
  const textApi = require(path.join(API, 'text-overrides.js'));
  const textStore = require(path.join(API, '_textstore.js'));
  const auditApi = require(path.join(API, 'audit.js'));
  const audit = require(path.join(API, '_audit.js'));
  const ratelimit = require(path.join(API, '_ratelimit.js'));
  textStore._reset(); audit._reset(); ratelimit._reset();

  let r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }), r);
  const VT = r.body.token;
  r = mockRes(); await login(req('POST', { user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  const AT = r.body.token;
  t('tokens issued', !!VT && !!AT);

  r = mockRes(); await textApi(req('GET', null, {}), r);
  t('GET without token -> 401', r.statusCode === 401);
  r = mockRes(); await textApi(req('GET', null, bearer('forged.token.value')), r);
  t('GET with forged token -> 401', r.statusCode === 401);
  r = mockRes(); await textApi(req('GET', null, bearer(VT)), r);
  t('GET as viewer -> 200 empty overrides', r.statusCode === 200 && r.body.ok && Object.keys(r.body.overrides).length === 0);

  r = mockRes(); await textApi(req('POST', { key: 't-abc', text: 'نص' }, bearer(VT)), r);
  t('viewer POST -> 403', r.statusCode === 403);
  r = mockRes(); await textApi(req('DELETE', { key: 't-abc' }, bearer(VT)), r);
  t('viewer DELETE -> 403', r.statusCode === 403);
  r = mockRes(); await textApi(req('POST', { key: 't-abc', text: 'نص' }, bearer('forged.token.value')), r);
  t('forged POST -> 401', r.statusCode === 401);

  r = mockRes(); await textApi(req('POST', { key: 't-abc', text: 'نص جديد', color: '#B52A86', size: 20, underline: true, bold: true }, bearer(AT)), r);
  t('admin POST set -> 200', r.statusCode === 200 && r.body.ok && r.body.value.text === 'نص جديد' && r.body.value.color === '#B52A86' && r.body.value.size === 20 && r.body.value.underline === true && r.body.value.bold === true);
  r = mockRes(); await textApi(req('GET', null, bearer(VT)), r);
  t('viewer GET sees the override (applies to all users)', r.body.overrides['t-abc'] && r.body.overrides['t-abc'].text === 'نص جديد');

  r = mockRes(); await textApi(req('POST', { key: 't-floor', size: 5 }, bearer(AT)), r);
  t('size 5 clamped to 11px floor', r.statusCode === 200 && r.body.value.size === 11);
  r = mockRes(); await textApi(req('POST', { key: 't-ceil', size: 99 }, bearer(AT)), r);
  t('size 99 clamped to 32px ceiling', r.statusCode === 200 && r.body.value.size === 32);
  r = mockRes(); await textApi(req('POST', { key: 't-bad', color: 'red; background:url(x)' }, bearer(AT)), r);
  t('bad color -> 400', r.statusCode === 400);
  r = mockRes(); await textApi(req('POST', { key: 't-bad2', color: 'rgb(999,0,0)' }, bearer(AT)), r);
  t('out-of-range rgb -> 400', r.statusCode === 400);
  r = mockRes(); await textApi(req('POST', { key: 'bad key!', text: 'x' }, bearer(AT)), r);
  t('bad key -> 400', r.statusCode === 400);
  r = mockRes(); await textApi(req('POST', { key: 't-empty' }, bearer(AT)), r);
  t('empty override -> 400', r.statusCode === 400);
  r = mockRes(); await textApi(req('POST', { key: 't-num', size: 'abc' }, bearer(AT)), r);
  t('non-numeric size -> 400', r.statusCode === 400);

  r = mockRes(); await textApi(req('POST', { key: 'pkg:we-ardy-40:name', text: 'أرضي أربعين' }, bearer(AT)), r);
  t('data-path key accepted (pkg:<id>:name)', r.statusCode === 200 && r.body.value.text === 'أرضي أربعين');

  const xss = '<img src=x onerror=alert(1)><script>alert(2)</script>';
  r = mockRes(); await textApi(req('POST', { key: 't-xss', text: xss }, bearer(AT)), r);
  t('XSS payload stored as plain text (rendered inert client-side)', r.statusCode === 200 && r.body.value.text === xss);
  r = mockRes(); await textApi(req('POST', { key: 't-ctrl', text: 'a\u0007b\u000Bc' }, bearer(AT)), r);
  t('control chars stripped from text', r.body.value.text === 'abc');

  r = mockRes(); await textApi(req('DELETE', { key: 't-abc' }, bearer(AT)), r);
  t('admin DELETE -> 200 removed', r.statusCode === 200 && r.body.removed === true);
  r = mockRes(); await textApi(req('GET', null, bearer(AT)), r);
  t('reset removes the override', !r.body.overrides['t-abc'] && !!r.body.overrides['pkg:we-ardy-40:name']);

  r = mockRes(); await auditApi(req('GET', null, bearer(AT), { limit: '50' }), r);
  const actions = (r.body.entries || []).map(function (e) { return e.action + ':' + (e.target || ''); });
  t('audit log records text_override_set', actions.some(function (a) { return a.indexOf('text_override_set') === 0; }));
  /* Phase 2 (L11): audit targets carry old→new after the key */
  t('audit log records text_override_reset for t-abc', actions.some(function (a) { return a.indexOf('text_override_reset:t-abc ') === 0 && a.includes('->'); }));
  t('audit log records data-key set', actions.some(function (a) { return a.indexOf('text_override_set:pkg:we-ardy-40:name ') === 0 && a.includes('->'); }));

  /* validator units */
  t('_validColor hex ok / junk rejected', textApi._validColor('#5125A8') && textApi._validColor('rgb(81, 37, 168)') && !textApi._validColor('expression(x)') && !textApi._validColor('#12'));
  t('_validKey bounds', textApi._validKey('sys:we-space:name_ar') && !textApi._validKey('') && !textApi._validKey('a b') && !textApi._validKey('x'.repeat(121)));
  t('_buildValue clamps + coerces booleans', textApi._buildValue({ size: 3, bold: 'yes' }).value.size === 11 && textApi._buildValue({ size: 3, bold: 'yes' }).value.bold === false);

  /* Amr scenario API round-trip: system description (نبذة النظام) key */
  r = mockRes(); await textApi(req('POST', { key: 'sys:we-gold:description', text: 'نبذة معدلة' }, bearer(AT)), r);
  t('admin POST sys description override -> 200', r.statusCode === 200 && r.body.value.text === 'نبذة معدلة');
  r = mockRes(); await textApi(req('GET', null, bearer(VT)), r);
  t('viewer GET sees edited نبذة (applies to all users)', r.body.overrides['sys:we-gold:description'] && r.body.overrides['sys:we-gold:description'].text === 'نبذة معدلة');
  r = mockRes(); await textApi(req('DELETE', { key: 'sys:we-gold:description' }, bearer(AT)), r);
  t('admin DELETE sys description override -> removed', r.statusCode === 200 && r.body.removed === true);

  /* ================= 3) client annotator/applier (fake DOM) ================= */
  runClientTests();
  runTemplateAudit();

  console.log('textedit-test: ' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
})().catch(function (e) { console.error(e); process.exit(1); });

/* ---------- minimal fake DOM ---------- */
function makeDom() {
  function matchSimple(el, sel) {
    sel = sel.trim();
    if (!sel || el.nodeType !== 1) return false;
    if (sel[0] === '.') return (' ' + (el.className || '') + ' ').indexOf(' ' + sel.slice(1) + ' ') !== -1;
    if (sel[0] === '[') {
      const m = /^\[([^\]=]+)(?:=([^\]]+))?\]$/.exec(sel);
      if (!m) return false;
      const v = el.getAttribute(m[1]);
      return m[2] == null ? v != null : v === m[2].replace(/^["']|["']$/g, '');
    }
    return (el.tagName || '').toUpperCase() === sel.toUpperCase();
  }
  function matches(el, sel) { return sel.split(',').some(function (s) { return matchSimple(el, s); }); }
  function TextNode(text) { this.nodeType = 3; this.nodeValue = text; this.parentNode = null; this.childNodes = []; }
  Object.defineProperty(TextNode.prototype, 'nextSibling', { get: function () {
    if (!this.parentNode) return null;
    const sibs = this.parentNode.childNodes; const i = sibs.indexOf(this);
    return i >= 0 && i + 1 < sibs.length ? sibs[i + 1] : null;
  } });
  function Element(tag) {
    this.nodeType = 1; this.tagName = String(tag).toUpperCase(); this.childNodes = [];
    this.parentNode = null; this.attrs = {}; this.dataset = {}; this.style = {}; this.className = '';
    this.classList = { _s: {}, toggle: function (c, on) { this._s[c] = !!on; }, contains: function (c) { return !!this._s[c]; }, add: function (c) { this._s[c] = true; }, remove: function (c) { delete this._s[c]; } };
  }
  Object.defineProperty(Element.prototype, 'nextSibling', { get: function () {
    if (!this.parentNode) return null;
    const sibs = this.parentNode.childNodes; const i = sibs.indexOf(this);
    return i >= 0 && i + 1 < sibs.length ? sibs[i + 1] : null;
  } });
  Object.defineProperty(Element.prototype, 'textContent', {
    get: function () { return this.childNodes.map(function (c) { return c.nodeType === 3 ? c.nodeValue : c.textContent; }).join(''); },
    set: function (v) {
      this.childNodes.forEach(function (c) { c.parentNode = null; });
      this.childNodes = [];
      if (v !== '' && v != null) { const tn = new TextNode(String(v)); tn.parentNode = this; tn.ownerDocument = this.ownerDocument; this.childNodes.push(tn); }
    }
  });
  Element.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v); };
  Element.prototype.getAttribute = function (k) { return k in this.attrs ? this.attrs[k] : null; };
  Element.prototype.appendChild = function (c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.childNodes.push(c); return c; };
  Element.prototype.insertBefore = function (c, ref) {
    if (c.parentNode) c.parentNode.removeChild(c);
    c.parentNode = this;
    if (!ref) { this.childNodes.push(c); return c; }
    const i = this.childNodes.indexOf(ref);
    if (i === -1) this.childNodes.push(c); else this.childNodes.splice(i, 0, c);
    return c;
  };
  Element.prototype.removeChild = function (c) { const i = this.childNodes.indexOf(c); if (i !== -1) { this.childNodes.splice(i, 1); c.parentNode = null; } return c; };
  Element.prototype.closest = function (sel) { let n = this; while (n) { if (n.nodeType === 1 && matches(n, sel)) return n; n = n.parentNode; } return null; };
  Element.prototype.querySelectorAll = function (sel) {
    const out = [];
    (function walk(n) { n.childNodes.forEach(function (c) { if (c.nodeType === 1) { if (matches(c, sel)) out.push(c); walk(c); } }); })(this);
    return out;
  };
  Element.prototype.querySelector = function (sel) { return this.querySelectorAll(sel)[0] || null; };
  Element.prototype.addEventListener = function () {};
  Element.prototype.focus = function () {};
  Element.prototype.select = function () {};
  Element.prototype.remove = function () { if (this.parentNode) this.parentNode.removeChild(this); };

  const doc = {
    readyState: 'complete', body: null,
    createElement: function (tag) { const e = new Element(tag); e.ownerDocument = doc; return e; },
    createTextNode: function (text) { const tn = new TextNode(text); tn.ownerDocument = doc; return tn; },
    getElementById: function () { return null; },
    querySelector: function () { return null; },
    addEventListener: function () {}
  };
  doc.body = doc.createElement('body');
  return { doc: doc, Element: Element, TextNode: TextNode };
}

function runClientTests() {
  const dom = makeDom();
  global.document = dom.doc;
  global.WETextRegistry = registry;
  global.WEAuth = { getSession: function () { return null; }, authHeaders: function (h) { return h || {}; } };
  const fakeSys = {
    id: 'test-sys', name_ar: 'نظام الاختبار', name_en: 'Test', description: 'وصف النظام التجريبي الكامل الذي يظهر في نبذة النظام',
    availability_note: '', system_features: [], conditions: [], source_notes: [], fees: [], codes: [],
    procedures: [], faqs: [], installments: [], cross_refs: [], devices: [],
    packages: [{ id: 'test-pkg', name: 'باقة الاختبار', notes: 'ملاحظة الباقة', features: ['ميزة واحدة'] }]
  };
  global.WEStore = {
    state: {
      K: { divisions: [{ id: 'fv', name_ar: 'أرضي', name_en: 'FV', desc: '' }], systems: [fakeSys], general: { fees: [], codes: [], procedures: [], forms: [] } },
      admin: { pkgOverrides: {}, sysOverrides: {}, addedSystems: [] }
    },
    getSystems: function () { return [fakeSys]; },
    effectivePackage: function (p) { return p; },
    coach: function () { return null; }
  };
  delete require.cache[require.resolve(path.join(SITE, 'js', 'textedit.js'))];
  const WEText = require(path.join(SITE, 'js', 'textedit.js'));
  WEText._internals.buildDataIndex();

  function mkDiv(cls, text) {
    const d = dom.doc.createElement('div');
    if (cls) d.className = cls;
    d.appendChild(dom.doc.createTextNode(text));
    dom.doc.body.appendChild(d);
    return d;
  }
  function spansIn(el) { return el.querySelectorAll('[data-tkey]'); }

  /* static label wraps with its registry key */
  const d1 = mkDiv('', 'تفاصيل الباقة');
  WEText.annotate(d1);
  const keyDetails = reg.keyFor(reg.normalize('تفاصيل الباقة'));
  t('static label wrapped with registry key', spansIn(d1).length === 1 && spansIn(d1)[0].getAttribute('data-tkey') === keyDetails);

  /* override round-trip: apply -> reset */
  WEText.setOverrides({}); WEText.setOverrides({ [keyDetails]: { text: 'عرض التفاصيل', color: '#B52A86', size: 8, underline: true, bold: true } });
  WEText.apply(d1);
  const sp1 = spansIn(d1)[0];
  t('override text applied', sp1.textContent === 'عرض التفاصيل');
  t('override color applied', sp1.style.color === '#B52A86');
  t('size floor enforced on apply (8 -> 11px)', sp1.style.fontSize === '11px');
  t('underline + bold applied', sp1.style.textDecoration === 'underline' && sp1.style.fontWeight === '700');
  WEText.setOverrides({});
  WEText.apply(d1);
  t('reset restores default text + clears styles', sp1.textContent === 'تفاصيل الباقة' && sp1.style.color === '' && sp1.style.fontSize === '');

  /* XSS payload stays inert text */
  WEText.setOverrides({ [keyDetails]: { text: '<img src=x onerror=alert(1)>' } });
  WEText.apply(d1);
  t('XSS override rendered as literal text, no element children', sp1.textContent === '<img src=x onerror=alert(1)>' && sp1.childNodes.every(function (c) { return c.nodeType === 3; }));
  WEText.setOverrides({}); WEText.apply(d1);

  /* numeric / price nodes never wrapped */
  const d2 = mkDiv('', '751.86');
  WEText.annotate(d2);
  t('bare number not wrapped', spansIn(d2).length === 0);
  const d3 = mkDiv('', '751.86 ج');
  WEText.annotate(d3);
  t('price-with-currency node not wrapped (numbers stay data-bound)', spansIn(d3).length === 0);

  /* composed label+value: only the static label wraps */
  const d4 = mkDiv('', 'آخر فحص 2026-12-08');
  WEText.annotate(d4);
  const sp4 = spansIn(d4);
  t('composed node: static prefix wrapped, date left bare', sp4.length === 1 && sp4[0].textContent === 'آخر فحص' && d4.textContent.indexOf('2026-12-08') !== -1);

  /* assistant answer bodies excluded */
  const d5 = mkDiv('msg-body', 'تفاصيل الباقة');
  WEText.annotate(d5);
  t('.msg-body content never annotated (assistant numbers protected)', spansIn(d5).length === 0);

  /* data value match assigns the data-path key */
  const d6 = mkDiv('', 'نظام الاختبار');
  WEText.annotate(d6);
  const sp6 = spansIn(d6);
  t('data text wrapped under sys:<id>:name_ar key', sp6.length === 1 && sp6[0].getAttribute('data-tkey') === 'sys:test-sys:name_ar' && sp6[0].getAttribute('data-dtext') === '1');
  WEText.setOverrides({ 'sys:test-sys:name_ar': { text: 'نظام معدّل' } });
  WEText.apply(d6);
  t('data-text override renders', sp6[0].textContent === 'نظام معدّل');
  t('dataText() returns override for copied summaries', WEText.dataText('sys:test-sys:name_ar', 'نظام الاختبار') === 'نظام معدّل');
  WEText.setOverrides({});

  /* package name key via value match */
  const d7 = mkDiv('', 'باقة الاختبار');
  WEText.annotate(d7);
  t('package name wrapped under pkg:<id>:name key', spansIn(d7).length === 1 && spansIn(d7)[0].getAttribute('data-tkey') === 'pkg:test-pkg:name');

  /* unknown pure-label text still editable via dynamic key */
  const d8 = mkDiv('', 'نص حر جديد تمامًا');
  WEText.annotate(d8);
  t('unknown label gets a dynamic editable key', spansIn(d8).length === 1 && /^d[0-9a-f]+$/.test(spansIn(d8)[0].getAttribute('data-tkey')));

  /* str() substitution for toasts */
  const dynK = spansIn(d8)[0].getAttribute('data-tkey');
  WEText.setOverrides({ [dynK]: { text: 'نص مستبدل' } });
  t('str() substitutes override for programmatic texts', WEText.str('نص حر جديد تمامًا') === 'نص مستبدل');
  t('str() leaves unknown text untouched', WEText.str('كلام آخر') === 'كلام آخر');
  WEText.setOverrides({});

  /* clampSize unit */
  t('clampSize floor/ceiling', WEText._internals.clampSize(4) === 11 && WEText._internals.clampSize(40) === 32 && WEText._internals.clampSize(18) === 18);

  /* template-annotated element with child markup is not flattened without override */
  const d9 = dom.doc.createElement('span');
  d9.setAttribute('data-tkey', 'pkg:test-pkg:name'); d9.setAttribute('data-dtext', '1');
  const inner = dom.doc.createElement('span'); inner.className = 'we-namew'; inner.textContent = 'باقة';
  d9.appendChild(inner); d9.appendChild(dom.doc.createTextNode(' الاختبار'));
  dom.doc.body.appendChild(d9);
  WEText.setOverrides({});
  WEText.apply(dom.doc.body);
  t('annotated element keeps child markup when no override', d9.querySelectorAll('.we-namew').length === 1);
  WEText.setOverrides({ 'pkg:test-pkg:name': { text: 'اسم جديد' } });
  WEText.apply(dom.doc.body);
  t('override replaces annotated element text', d9.textContent === 'اسم جديد');
  WEText.setOverrides({}); WEText.apply(dom.doc.body);
  t('reset restores annotated element default text', d9.textContent === 'باقة الاختبار');

  /* data entries expose coach/form/system keys for the admin list */
  const de = WEText.dataEntries().map(function (e) { return e.key; });
  t('dataEntries includes sys/pkg/div keys', de.indexOf('sys:test-sys:name_ar') !== -1 && de.indexOf('pkg:test-pkg:name') !== -1 && de.indexOf('div:fv:name_ar') !== -1);
  t('registryEntries non-empty', WEText.registryEntries().length >= 1000);

  /* ===== Amr 2026-12-08: «نبذة النظام» must be editable =====
     System-page about section: heading + description paragraph +
     sliced header one-liner sharing the description key. Taps on the
     container (paragraph/heading/row) must resolve DOWN to the editable
     span; the sliced header edits the FULL description; overrides
     round-trip to the employee view. */
  global.WEAuth = { getSession: function () { return { role: 'admin' }; }, authHeaders: function (h) { return h || {}; } };
  WEText.setEditMode(true);
  t('edit mode on for admin', WEText.isEditMode() === true);

  function mkEl(tag, cls, parent) {
    const e = dom.doc.createElement(tag);
    if (cls) e.className = cls;
    (parent || dom.doc.body).appendChild(e);
    return e;
  }
  function mkSpan(key, text, parent, slice) {
    const s = dom.doc.createElement('span');
    s.setAttribute('data-tkey', key); s.setAttribute('data-dtext', '1');
    if (slice) s.setAttribute('data-dslice', String(slice));
    s.textContent = text;
    parent.appendChild(s);
    return s;
  }
  function tap(target) {
    WEText._internals.onDocClick({ target: target, preventDefault: function () {}, stopPropagation: function () {} });
    const sheets = dom.doc.body.querySelectorAll('.te-sheet');
    return sheets.length ? sheets[sheets.length - 1] : null;
  }
  function sheetText(sheet) {
    if (!sheet) return null;
    const tas = sheet.querySelectorAll('.te-text');
    return tas.length ? tas[0].value : null;
  }
  function closeSheet() { WEText.closeEditor(); dom.doc.body.querySelectorAll('.te-overlay').forEach(function (o) { o.remove(); }); }

  const FULL_DESC = 'وصف النظام التجريبي الكامل الذي يظهر في نبذة النظام';
  const aboutSec = mkEl('section', 'we-sys-sec');
  const h2 = mkEl('h2', 'we-sys-sec-title', aboutSec);
  h2.appendChild(dom.doc.createTextNode('📖 نبذة النظام'));
  const card = mkEl('div', 'card', aboutSec);
  const pDesc = mkEl('p', '', card);
  const descSpan = mkSpan('sys:test-sys:description', FULL_DESC, pDesc);
  const headP = mkEl('p', 'we-syshead-desc', aboutSec);
  const headSpan = mkSpan('sys:test-sys:description', FULL_DESC.slice(0, 10), headP, 10);
  WEText.annotate(aboutSec);
  WEText.apply(aboutSec);

  /* heading text got an editable span from the annotator */
  t('نبذة heading wrapped editable', h2.querySelectorAll('[data-tkey]').length === 1);

  /* tap on the description span itself */
  let sheet = tap(descSpan);
  t('tap on نبذة paragraph text opens editor', !!sheet);
  t('editor shows the full description', sheetText(sheet) === FULL_DESC);
  closeSheet();

  /* tap on the paragraph CONTAINER (padding / line gap) resolves down */
  sheet = tap(pDesc);
  t('tap on نبذة paragraph container resolves down to editor', !!sheet && sheetText(sheet) === FULL_DESC);
  closeSheet();

  /* tap on the heading container resolves down */
  sheet = tap(h2);
  t('tap on نبذة heading container resolves down to editor', !!sheet);
  closeSheet();

  /* tap on the sliced header one-liner edits the FULL text, not the slice */
  sheet = tap(headSpan);
  t('sliced header tap opens editor with FULL description', !!sheet && sheetText(sheet) === FULL_DESC);
  closeSheet();
  t('defaultFor(sliced) returns full data default', WEText._internals.defaultFor('sys:test-sys:description', headSpan) === FULL_DESC);

  /* override round-trip: about shows full edit, header shows its slice */
  WEText.setOverrides({ 'sys:test-sys:description': { text: 'نبذة جديدة من الأدمن' } });
  WEText.apply(aboutSec);
  t('employee view: about paragraph shows edited نبذة', descSpan.textContent === 'نبذة جديدة من الأدمن');
  t('employee view: header one-liner shows sliced edit', headSpan.textContent === 'نبذة جديدة');
  WEText.setOverrides({});
  WEText.apply(aboutSec);
  t('reset restores نبذة defaults (full + slice)', descSpan.textContent === FULL_DESC && headSpan.textContent === FULL_DESC.slice(0, 10));

  /* editor never opens empty over visible text */
  const orphan = dom.doc.createElement('span');
  orphan.setAttribute('data-tkey', 'sys:ghost:description');
  orphan.textContent = 'نص ظاهر للمستخدم';
  dom.doc.body.appendChild(orphan);
  t('defaultFor falls back to visible text', WEText._internals.defaultFor('sys:ghost:description', orphan) === 'نص ظاهر للمستخدم');

  /* resolveDown unit: container with a number descendant prefers the number */
  const row = mkEl('div', 'v8-line');
  const nspanEl = dom.doc.createElement('span');
  nspanEl.setAttribute('data-nkey', 'pkg:test-pkg:price_incl');
  nspanEl.textContent = '100 ج';
  row.appendChild(nspanEl);
  const down = WEText._internals.resolveDown(row);
  t('resolveDown finds number descendant in row container', !!down && down.num === true && down.el === nspanEl);
  const downText = WEText._internals.resolveDown(pDesc);
  t('resolveDown finds text descendant in paragraph container', !!downText && downText.num === false && downText.el === descSpan);

  /* index build retry: a throwing build must not freeze a half index */
  const realGetSystems = global.WEStore.getSystems;
  const fakeSys2 = JSON.parse(JSON.stringify(fakeSys));
  fakeSys2.id = 'test-sys-2'; fakeSys2.name_ar = 'نظام ثانٍ'; fakeSys2.description = 'وصف النظام الثاني';
  global.WEStore.state.K.systems.push(fakeSys2);
  global.WEStore.getSystems = function () { throw new Error('boom'); };
  WEText._internals.buildDataIndex();
  let deKeys = WEText.dataEntries().map(function (e) { return e.key; });
  t('failed index build keeps previous index (no half freeze)', deKeys.indexOf('sys:test-sys:description') !== -1);
  global.WEStore.getSystems = function () { return [fakeSys, fakeSys2]; };
  WEText._internals.buildDataIndex();
  deKeys = WEText.dataEntries().map(function (e) { return e.key; });
  t('index build retries after failure and completes', deKeys.indexOf('sys:test-sys-2:description') !== -1 && deKeys.indexOf('sys:test-sys:description') !== -1);
  global.WEStore.getSystems = realGetSystems;
  global.WEStore.state.K.systems.pop();
  WEText._internals.buildDataIndex();
  WEText.setEditMode(false);
}

/* ===== static audit: data-bound renders carry explicit edit keys ===== */
function runTemplateAudit() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app-v2-source.js'), 'utf8');
  const mustHave = [
    "cust:sys:", "cust:pkg:", "trust_source", "feeTextKey(", "codeTextKey(", "codeNKeyFor(",
    "procTextKey(", "khTitleKey(", "docTextKey(", "spec:' + r.key", "wiz:prof:",
    "conflict:' + cid + ':detail", "genproc:' + gi + ':step:'"
  ];
  mustHave.forEach(function (s) { t('template carries edit key wiring: ' + s, src.indexOf(s) !== -1); });
  const mustNot = [
    "esc(r.item.service)", "esc(r.item.fee.name)", "🧭 ' + esc(r.item.proc.title)",
    "summary>' + esc(p.title)", "kh-title\">' + esc(it.title)", "esc(f.label)", "esc(f.value)",
    "esc(c.service) + '</span>", "esc(f.name) + '</td>"
  ];
  mustNot.forEach(function (s) { t('no unkeyed data render left: ' + s, src.indexOf(s) === -1); });
}
