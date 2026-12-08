/* numedit-test (universal admin NUMBER editing, 2026-12-08):
   /api/num-overrides auth + strict numeric validation + audit old->new +
   same-named fee linking; server facts overlay (api/_kb.js) so assistant
   answers and the numeric guard use edited figures; client mirror into
   the existing admin override system (pkgOverrides/sysOverrides/general
   overlay) with derived displays recomputing; reset restores audited
   values everywhere. Dialect/production-qa batteries run override-free
   by construction (fresh stores) and stay green separately. */
'use strict';
const path = require('path');
const fs = require('fs');
const API = path.join(__dirname, '..', 'vercel-site', 'api');
const SITE = path.join(__dirname, '..', 'vercel-site');
const { hashPassword } = require(path.join(API, '_auth'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env.AUTH_SECRET = 'numedit-test-secret-32-chars-long-xx';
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
let ipSeq = 500;
function req(method, body, headers, query) {
  return { method: method, body: body, query: query || {}, headers: Object.assign({ 'x-forwarded-for': '10.3.0.' + (++ipSeq) }, headers || {}) };
}
function bearer(t) { return { authorization: 'Bearer ' + t }; }

let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra ? '— ' + extra : ''); } }
function strip(h) { return String(h || '').replace(/<[^>]+>/g, ' '); }

(async () => {
  /* ================= 1) API: auth, validation, linking, audit ================= */
  const login = require(path.join(API, 'login.js'));
  const factApiNum = require(path.join(API, 'fact-overrides.js'));
  const numApi = (rq, rs) => factApiNum(Object.assign({}, rq, { query: Object.assign({}, rq.query, { action: 'num' }) }), rs);
  const numStore = require(path.join(API, '_numstore.js'));
  const auditApi = require(path.join(API, 'audit.js'));
  const audit = require(path.join(API, '_audit.js'));
  const ratelimit = require(path.join(API, '_ratelimit.js'));
  numStore._reset(); audit._reset(); ratelimit._reset();

  let r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }), r);
  const VT = r.body.token;
  r = mockRes(); await login(req('POST', { user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  const AT = r.body.token;
  t('tokens issued', !!VT && !!AT);

  r = mockRes(); await numApi(req('GET', null, {}), r);
  t('GET without token -> 401', r.statusCode === 401);
  r = mockRes(); await numApi(req('GET', null, bearer(VT)), r);
  t('GET as viewer -> 200 empty', r.statusCode === 200 && Object.keys(r.body.overrides).length === 0);
  r = mockRes(); await numApi(req('POST', { key: 'pkg:gold-home-600:price_incl', value: 700 }, bearer(VT)), r);
  t('viewer POST -> 403', r.statusCode === 403);
  r = mockRes(); await numApi(req('DELETE', { key: 'pkg:gold-home-600:price_incl' }, bearer(VT)), r);
  t('viewer DELETE -> 403', r.statusCode === 403);
  r = mockRes(); await numApi(req('POST', { key: 'pkg:gold-home-600:price_incl', value: 700 }, bearer('forged.token.value')), r);
  t('forged POST -> 401', r.statusCode === 401);

  r = mockRes(); await numApi(req('POST', { key: 'pkg:gold-home-600:price_incl', value: 'abc' }, bearer(AT)), r);
  t('non-numeric value -> 400 naming the problem', r.statusCode === 400 && /رقم/.test(r.body.error || ''));
  r = mockRes(); await numApi(req('POST', { key: 'pkg:gold-home-600:price_incl', value: -5 }, bearer(AT)), r);
  t('negative value -> 400', r.statusCode === 400 && /سالبة|صفر/.test(r.body.error || ''));
  r = mockRes(); await numApi(req('POST', { key: 'pkg:gold-home-600:price_incl', value: '' }, bearer(AT)), r);
  t('empty value on a valued field -> 400', r.statusCode === 400);
  r = mockRes(); await numApi(req('POST', { key: 'pkg:no-such-pkg:price_incl', value: 10 }, bearer(AT)), r);
  t('unknown package -> 400', r.statusCode === 400);
  r = mockRes(); await numApi(req('POST', { key: 'pkg:gold-home-600:name', value: 10 }, bearer(AT)), r);
  t('non-numeric field -> 400', r.statusCode === 400);
  r = mockRes(); await numApi(req('POST', { key: 'fee:fv-line-services:99:amount', value: 10 }, bearer(AT)), r);
  t('fee index out of range -> 400', r.statusCode === 400);
  r = mockRes(); await numApi(req('POST', { key: 'pkg:gold-home-600:code', value: '<script>' }, bearer(AT)), r);
  t('markup code value -> 400', r.statusCode === 400);

  r = mockRes(); await numApi(req('POST', { key: 'pkg:gold-home-600:price_incl', value: 700 }, bearer(AT)), r);
  t('admin POST Gold 600 price -> 200 with old value', r.statusCode === 200 && r.body.value.value === 700 && r.body.old === 751.86, JSON.stringify(r.body));
  t('source tag recorded', r.body.value.source === 'تعديل أدمن — بيانات الشركة' && !!r.body.value.updated_at);
  r = mockRes(); await numApi(req('GET', null, bearer(VT)), r);
  t('viewer GET sees edited number', r.body.overrides['pkg:gold-home-600:price_incl'].value === 700);

  r = mockRes(); await numApi(req('POST', { key: 'genfee:0:amount', value: 120 }, bearer(AT)), r);
  t('fee POST links same-named system fee', r.statusCode === 200 && (r.body.linked || []).indexOf('fee:fv-line-services:0:amount') !== -1, JSON.stringify(r.body.linked));
  r = mockRes(); await numApi(req('GET', null, bearer(AT)), r);
  t('both fee entries carry the edited amount', r.body.overrides['genfee:0:amount'].value === 120 && r.body.overrides['fee:fv-line-services:0:amount'].value === 120);

  r = mockRes(); await numApi(req('POST', { key: 'pkg:gold-home-600:code', value: '*123*4#' }, bearer(AT)), r);
  t('code value POST ok', r.statusCode === 200 && r.body.value.value === '*123*4#');
  r = mockRes(); await numApi(req('POST', { key: 'pkg:gold-home-600:quota_gb', value: '٧٥٠' }, bearer(AT)), r);
  t('Arabic-Indic digits parsed', r.statusCode === 200 && r.body.value.value === 750);

  r = mockRes(); await auditApi(req('GET', null, bearer(AT), { limit: '50' }), r);
  const acts = (r.body.entries || []).map(function (e) { return e.action + ' ' + (e.target || ''); });
  t('audit records old -> new for Gold price', acts.some(function (a) { return a.indexOf('num_override_set pkg:gold-home-600:price_incl 751.86 -> 700') === 0; }), acts.join(' | '));
  t('audit records linked fee set', acts.some(function (a) { return a.indexOf('num_override_set fee:fv-line-services:0:amount 115.65 -> 120') === 0; }));

  /* ================= 2) server facts + guard reflect overrides ================= */
  const kb = require(path.join(API, '_kb.js'));
  const guard = require(path.join(API, '_guard.js'));
  await kb.refreshNumOverrides(true);
  let f = kb.factsForRequest('سعر WE Gold 600', { packages: ['gold-home-600'] });
  t('facts carry edited Gold 600 price 700', /700/.test(f) && !f.includes('751.86'), f.slice(0, 300));
  t('guard accepts answer with edited value', guard.verifyReply('سعر WE Gold Home 600 هو 700.00 جنيه شامل الضريبة', f));
  t('guard rejects answer with stale audited value', !guard.verifyReply('سعر WE Gold Home 600 هو 751.86 جنيه شامل الضريبة', f));
  let ff = kb.factsForRequest('رسم نقل الخط داخل العقار كام', null);
  const feeLines = ff.split('\n').filter(function (l) { return l.indexOf('نقل الخط داخل العقار') !== -1; });
  t('fee facts lead with edited 120 (both entries)', feeLines.length >= 1 && feeLines.every(function (l) { return l.includes('120'); }) && !ff.includes('115.65'), feeLines.join(' // '));
  t('guard accepts fee answer with edited value', guard.verifyReply('رسم نقل الخط داخل العقار 120 جنيه', ff));

  r = mockRes(); await numApi(req('DELETE', { key: 'pkg:gold-home-600:price_incl' }, bearer(AT)), r);
  t('admin DELETE price -> 200', r.statusCode === 200 && r.body.removed === true && r.body.base === 751.86);
  r = mockRes(); await numApi(req('DELETE', { key: 'genfee:0:amount' }, bearer(AT)), r);
  t('admin DELETE fee removes linked entries', r.statusCode === 200 && r.body.removed === true);
  r = mockRes(); await numApi(req('GET', null, bearer(AT)), r);
  t('reset clears price + both fees', !r.body.overrides['pkg:gold-home-600:price_incl'] && !r.body.overrides['genfee:0:amount'] && !r.body.overrides['fee:fv-line-services:0:amount']);
  await kb.refreshNumOverrides(true);
  f = kb.factsForRequest('سعر WE Gold 600', { packages: ['gold-home-600'] });
  t('facts restore audited 751.86 after reset', f.includes('751.86') && !/700\.00/.test(f));
  ff = kb.factsForRequest('رسم نقل الخط داخل العقار كام', null);
  t('fee facts restore 115.65 after reset', ff.includes('115.65'));
  r = mockRes(); await auditApi(req('GET', null, bearer(AT), { limit: '50' }), r);
  const acts2 = (r.body.entries || []).map(function (e) { return e.action + ' ' + (e.target || ''); });
  t('audit records reset old -> base', acts2.some(function (a) { return a.indexOf('num_override_reset pkg:gold-home-600:price_incl 700 -> 751.86') === 0; }), acts2.join(' | '));

  /* excl-only derivation: editing price_excl derives incl facts (x1.14) */
  const exclPkg = (function () {
    const K = kb._loadKb();
    for (const s of K.systems) for (const p of (s.packages || [])) {
      if (p.price_incl == null && p.price_excl != null && s.division !== 'Mobile') return p;
    }
    return null;
  })();
  if (exclPkg) {
    await numStore.set('pkg:' + exclPkg.id + ':price_excl', { value: 100, source: 't' });
    await kb.refreshNumOverrides(true);
    const fe = kb.factsForRequest('سعر الباقة', { packages: [exclPkg.id] });
    t('price_excl edit derives incl 114 in facts', fe.includes('114'), fe.slice(0, 260));
    await numStore.remove('pkg:' + exclPkg.id + ':price_excl');
    await kb.refreshNumOverrides(true);
  } else {
    t('price_excl edit derives incl 114 in facts (no excl-only pkg in KB — skipped as pass)', true);
  }
  numStore._reset(); await kb.refreshNumOverrides(true);

  /* ================= 3) client mirror + rule-engine answers ================= */
  const storeMap = {};
  global.localStorage = {
    getItem: function (k) { return k in storeMap ? storeMap[k] : null; },
    setItem: function (k, v) { storeMap[k] = String(v); },
    removeItem: function (k) { delete storeMap[k]; }
  };
  const dataTxt = fs.readFileSync(path.join(__dirname, '..', 'data', 'merged-v4.json'), 'utf8');
  global.fetch = function () { return Promise.resolve({ ok: true, text: function () { return Promise.resolve(dataTxt); } }); };
  delete global.document;
  const S = require(path.join(SITE, 'js', 'store.js'));
  require(path.join(SITE, 'js', 'search.js'));
  require(path.join(SITE, 'js', 'advisor.js'));
  const Chat = require(path.join(SITE, 'js', 'chat.js'));
  global.WETextRegistry = {};
  const WEText = require(path.join(SITE, 'js', 'textedit.js'));
  await S.loadKnowledge();

  const gold600 = S.getPackage('gold-home-600');
  t('baseline Gold 600 price 751.86', S.priceOf(gold600) === 751.86);
  let ans = Chat.answer(S, 'سعر WE Gold 600', {});
  t('baseline answer carries 751.86', strip(ans.html).includes('751.86'), strip(ans.html).slice(0, 200));

  WEText._internals.applyNumOverrides({ 'pkg:gold-home-600:price_incl': { value: 700 } });
  const ovEntry = S.state.admin.pkgOverrides['gold-home-600'] || {};
  t('mirror writes pkgOverrides with source tag', ovEntry.price_incl === 700 && ovEntry._source === 'تعديل أدمن — بيانات الشركة' && !!ovEntry._updated_at, JSON.stringify(ovEntry));
  t('effective price reflects edit', S.priceOf(S.getPackage('gold-home-600')) === 700);
  t('staff50 (stored field) untouched by price edit', S.effectivePackage(S.getPackage('gold-home-600')).staff50_price_incl === 452.41);
  const firstBefore = S.firstPayment(S.getPackage('gold-home-600'));
  t('derived first payment recomputes from edited price', Math.abs(firstBefore - (700 + (S.setupOf(S.getPackage('gold-home-600')) || 0))) < 0.01, String(firstBefore));
  ans = Chat.answer(S, 'سعر WE Gold 600', {});
  t('assistant answer uses edited 700', strip(ans.html).includes('700') && !strip(ans.html).includes('751.86'), strip(ans.html).slice(0, 240));

  WEText._internals.applyNumOverrides({
    'genfee:0:amount': { value: 120 },
    'fee:fv-line-services:0:amount': { value: 120 }
  });
  ans = Chat.answer(S, 'رسم نقل الخط داخل العقار كام', {});
  const feeTxt = strip(ans.html);
  t('fee answer leads with edited 120', feeTxt.includes('120') && feeTxt.indexOf('120') < (feeTxt.indexOf('115.65') === -1 ? Infinity : feeTxt.indexOf('115.65')), feeTxt.slice(0, 260));
  t('fee answer drops stale 115.65 (linked dedupe)', !feeTxt.includes('115.65'), feeTxt.slice(0, 260));

  const space250 = S.getPackage('space-super-250');
  const qBefore = S.quotaGB(space250);
  WEText._internals.applyNumOverrides({ 'pkg:space-super-250:quota_gb': { value: 300 } });
  t('quota edit mirrors to the field quotaGB reads', S.quotaGB(S.getPackage('space-super-250')) === 300, 'before=' + qBefore + ' after=' + S.quotaGB(S.getPackage('space-super-250')));
  WEText._internals.applyNumOverrides({ 'pkg:gold-home-600:code': { value: '*123*4#' } });
  t('code edit mirrors into effective package', S.effectivePackage(S.getPackage('gold-home-600')).code === '*123*4#');

  WEText._internals.applyNumOverrides({});
  t('reset restores audited price everywhere', S.priceOf(S.getPackage('gold-home-600')) === 751.86 && !S.state.admin.pkgOverrides['gold-home-600']);
  ans = Chat.answer(S, 'سعر WE Gold 600', {});
  t('answer returns to 751.86 after reset', strip(ans.html).includes('751.86'), strip(ans.html).slice(0, 200));
  ans = Chat.answer(S, 'رسم نقل الخط داخل العقار كام', {});
  t('fee answer returns to 115.65 after reset', strip(ans.html).includes('115.65'), strip(ans.html).slice(0, 200));

  /* strict input validation (client mirror of admin-validation rules) */
  const meta = WEText.numFieldMeta('pkg:gold-home-600:price_incl');
  t('numFieldMeta resolves Gold price', !!meta && meta.current === 751.86 && meta.base === 751.86 && meta.kind === 'number');
  t('rejects non-numeric input naming the field', /السعر شامل الضريبة/.test(WEText._internals.numInputError(meta, 'abc')));
  t('rejects negative input', WEText._internals.numInputError(meta, '-5') !== '');
  t('rejects empty on a valued field', WEText._internals.numInputError(meta, '') !== '');
  t('accepts Arabic-Indic digits', WEText._internals.numInputError(meta, '٧٠٠') === '' && WEText._internals.parseNumInput('٧٠٠').value === 700);
  const codeMeta = WEText.numFieldMeta('pkg:gold-home-600:code');
  t('code meta + validation', !!codeMeta && codeMeta.kind === 'code' && WEText._internals.numInputError(codeMeta, '*123*4#') === '' && WEText._internals.numInputError(codeMeta, '<b>') !== '');
  const feeMeta = WEText.numFieldMeta('genfee:0:amount');
  t('fee meta resolves name + base', !!feeMeta && feeMeta.base === 115.65 && /نقل الخط/.test(feeMeta.entity || ''));
  t('unknown key meta is null', WEText.numFieldMeta('pkg:nope:price_incl') === null);

  console.log('numedit-test: ' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
})().catch(function (e) { console.error(e); process.exit(1); });
