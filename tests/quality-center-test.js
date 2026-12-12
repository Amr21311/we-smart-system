/* quality-center-test (WE Sales Hub 5.0-7): AI Quality & Learning Center.
   Covers: 12 independent metrics computed exactly from a fixture,
   9-field error-log validation, PII scrub before storage, structural
   no-auto-edit of official knowledge (no write path + kb_version
   unchanged through the approve flow), admin-only API (viewer 403 /
   unauth 401), feedback «إجابة غلط؟» -> review queue, baseline-drop
   flagging (regression guard), pinned baselines vs shipped snapshot,
   and the frozen-set rule: shipped quality code/snapshot/UI never
   reference or display the frozen measurement set. */
'use strict';
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const API = path.join(ROOT, 'vercel-site', 'api');
const { hashPassword } = require(path.join(API, '_auth'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env.AUTH_SECRET = 'quality-test-secret-0123456789abcdef';
process.env.VIEWER_PW_HASH = hashPassword('viewer-test-pw');
delete process.env.KV_REST_API_URL;
delete process.env.KV_REST_API_TOKEN;
delete process.env.BLOB_READ_WRITE_TOKEN;

let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra ? '— ' + extra : ''); } }
function mockRes() {
  return { statusCode: 0, body: null, headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.sent = b; return this; } };
}
let ipSeq = 700;
function req(method, body, headers, query) {
  return { method, body, query: query || {}, headers: Object.assign({ 'x-forwarded-for': '10.9.9.' + (++ipSeq) }, headers || {}) };
}
function bearer(tok) { return { authorization: 'Bearer ' + tok }; }

(async () => {
  /* ---------- core: 12 metrics, exact fixture math ---------- */
  const QC = require(path.join(ROOT, 'scripts', 'quality-core-source.js'));
  t('core exposes 12 metric defs', QC.METRIC_DEFS.length === 12, String(QC.METRIC_DEFS.length));
  const fixture = {
    tuning: {
      intent: { num: 80, den: 100 }, entity_all_slots: { num: 90, den: 100 },
      retrieval_recall3: { num: 30, den: 60 }, answer: { num: 70, den: 100 },
      numeric_case: { num: 45, den: 50 }, grounded: { num: 98, den: 100 },
      correct_abstention: { num: 15, den: 20 }, false_abstention: { num: 5, den: 80 }
    },
    slices: {
      gf_guard: { num: 19, den: 20 }, budget_honesty: { num: 10, den: 10 },
      context_followup: { num: 8, den: 10 }, franco: { num: 3, den: 6 }
    },
    latency: { p50_ms: 100, p95_ms: 200, n: 42 }
  };
  const m = QC.computeMetrics(fixture);
  t('computeMetrics returns 12 independent metrics', m.length === 12);
  const byId = {}; m.forEach(x => { byId[x.id] = x; });
  t('intent exact 80/100=80%', byId.intent.num === 80 && byId.intent.den === 100 && byId.intent.pct === 80);
  t('entity exact 90%', byId.entity.pct === 90);
  t('retrieval recall@3 exact 50%', byId.retrieval_recall3.pct === 50);
  t('answer exact 70%', byId.answer.pct === 70);
  t('numeric exact 90%', byId.numeric.pct === 90);
  t('groundedness exact 98%', byId.groundedness.pct === 98);
  /* abstention correctness = correct abstentions + correct non-abstentions
     (15 + (80-5)) / (20+80) = 90/100 */
  t('abstention correctness exact 90/100', byId.abstention.num === 90 && byId.abstention.den === 100 && byId.abstention.pct === 90, JSON.stringify(byId.abstention));
  t('gf guard exact 95%', byId.gf_guard.pct === 95);
  t('budget honesty exact 100%', byId.budget_honesty.pct === 100);
  t('context follow-up exact 80%', byId.context_followup.pct === 80);
  t('franco exact 50%', byId.franco.pct === 50);
  t('latency carries p50/p95/n, no fake pct', byId.latency.p50_ms === 100 && byId.latency.p95_ms === 200 && byId.latency.den === 42 && byId.latency.pct === null);
  t('every metric has Arabic label + source note', m.every(x => x.label_ar && x.source_ar));
  t('no aggregate metric', !m.some(x => /aggregate|overall|total/i.test(x.id)));

  /* ---------- baseline-drop flagging ---------- */
  const base = { intent: { num: 80, den: 100 }, franco: { num: 3, den: 6 }, latency: { p95_ms: 200 } };
  const same = QC.compareBaselines(m, base);
  t('no drop at baseline', same.drops.length === 0 && same.warnings.length === 0, JSON.stringify(same));
  const dropped = QC.computeMetrics(JSON.parse(JSON.stringify(fixture)));
  dropped.find(x => x.id === 'intent').num = 79;
  dropped.find(x => x.id === 'intent').pct = 79;
  const cmp = QC.compareBaselines(dropped, base);
  t('metric drop flagged as hard drop', cmp.drops.length === 1 && cmp.drops[0].id === 'intent', JSON.stringify(cmp));
  const slow = QC.computeMetrics(JSON.parse(JSON.stringify(fixture)));
  slow.find(x => x.id === 'latency').p95_ms = 300;
  const cmp2 = QC.compareBaselines(slow, base);
  t('latency p95 >1.2x baseline = loud warning, not silent', cmp2.warnings.some(w => w.id === 'latency'), JSON.stringify(cmp2));

  /* ---------- 9-field error record validation ---------- */
  t('error fields are exactly the 9', QC.ERROR_FIELDS.length === 9, QC.ERROR_FIELDS.join(','));
  const good = { id: 'err-1', timestamp: '2026-12-12T17:00:00.000Z', phrasing: 'سعر جولد 600 كام؟',
    conversation_shape: 'single_turn', expected: '751.86', actual: '50 جنيه', root_cause: 'طبقة الأرقام',
    layer: 'numeric_code', status: 'review' };
  t('valid 9-field record passes', QC.validateErrorRecord(good).ok === true, JSON.stringify(QC.validateErrorRecord(good)));
  QC.ERROR_FIELDS.forEach(f => {
    const bad = Object.assign({}, good); delete bad[f];
    t('missing field rejected: ' + f, QC.validateErrorRecord(bad).ok === false);
  });
  t('bad status rejected', QC.validateErrorRecord(Object.assign({}, good, { status: 'whatever' })).ok === false);
  t('bad layer rejected', QC.validateErrorRecord(Object.assign({}, good, { layer: 'whatever' })).ok === false);
  t('bad timestamp rejected', QC.validateErrorRecord(Object.assign({}, good, { timestamp: 'yesterday' })).ok === false);

  /* ---------- shipped snapshot vs pinned baselines ---------- */
  const snap = JSON.parse(fs.readFileSync(path.join(API, '_quality.json'), 'utf8'));
  const pinned = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'quality-baselines.json'), 'utf8'));
  t('snapshot has 12 metrics', snap.metrics.length === 12);
  t('snapshot benchmark pass pinned 793/1458', snap.benchmark_pass.num === 793 && snap.benchmark_pass.den === 1458, JSON.stringify(snap.benchmark_pass));
  t('pinned Gold 403/403 + 583-Dev 408/408', pinned.suites['gold-standard-eval'].pass === 403 && pinned.suites['testset583-development'].pass === 408);
  const snapCmp = QC.compareBaselines(snap.metrics, pinned.metrics);
  t('snapshot has NO drop vs pinned metric baselines', snapCmp.drops.length === 0, JSON.stringify(snapCmp.drops));
  t('snapshot failing-case drill-down present (development cases only)',
    snap.metrics.some(x => Array.isArray(x.failing_cases) && x.failing_cases.length > 0));
  t('snapshot carries source type + last review only (no provenance paths)',
    !/merged-v4|benchmark-dev|source_page|kb_file|"provenance"\s*:/.test(JSON.stringify(snap)));
  t('snapshot trend vs pinned phases present', Array.isArray(snap.trend) && snap.trend.length >= 1 && snap.trend.every(x => x.phase && x.metrics));

  /* ---------- frozen set never referenced in shipped quality surfaces ---------- */
  const shipped = ['vercel-site/js/quality-core.js', 'vercel-site/api/_quality-core.js',
    'vercel-site/api/_qualitystore.js', 'vercel-site/api/_quality.json'];
  shipped.forEach(f => {
    const txt = fs.readFileSync(path.join(ROOT, f), 'utf8');
    t('no frozen-set reference in ' + f, !/holdout/i.test(txt));
  });
  const kbadmin = fs.readFileSync(path.join(ROOT, 'vercel-site/js/kbadmin.js'), 'utf8');
  const qStart = kbadmin.indexOf('renderQuality');
  t('quality UI exists in admin-lazy kbadmin bundle', qStart !== -1);
  t('quality UI has no frozen-set reference', qStart === -1 || !/holdout/i.test(kbadmin.slice(qStart, qStart + 20000)));
  const indexHtml = fs.readFileSync(path.join(ROOT, 'vercel-site/index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'vercel-site/sw.js'), 'utf8');
  t('quality-core lazy (not eager/precached)', !indexHtml.includes('js/min/quality-core.js') && !sw.includes('js/min/quality-core.js'));
  const loader = fs.readFileSync(path.join(ROOT, 'vercel-site/js/app-loader.js'), 'utf8');
  t('quality-core in admin bundle only', loader.includes("'js/min/quality-core.js'") && loader.indexOf('ADMIN_BUNDLE') < loader.indexOf('quality-core'));
  const adminJs = fs.readFileSync(path.join(ROOT, 'vercel-site/js/admin.js'), 'utf8');
  t('admin section registered', adminJs.includes("'quality'") && adminJs.includes('مركز الجودة والتعلم'));

  /* ---------- structural no-auto-edit ---------- */
  const storeSrc = fs.readFileSync(path.join(API, '_qualitystore.js'), 'utf8');
  t('qualitystore has no KB/fact write path', !/_factstore|setFact|writeMeta|_kb['")]|applyLayer/.test(storeSrc));
  const foSrc = fs.readFileSync(path.join(API, 'fact-overrides.js'), 'utf8');
  const qHandler = foSrc.slice(foSrc.indexOf('async function qualityHandler'), foSrc.indexOf('async function handler'));
  t('quality handler exists', qHandler.length > 100);
  t('quality handler writes no facts/KB', !/factstore\.(setFact|transitionFact|archiveFact|restoreFact)|writeMeta|applyLayer/.test(qHandler));

  /* ---------- API: admin-only + queue + PII + approve ---------- */
  const login = require(path.join(API, 'login.js'));
  const fo = require(path.join(API, 'fact-overrides.js'));
  const factstore = require(path.join(API, '_factstore.js'));
  const healthstore = require(path.join(API, '_healthstore.js'));
  const qualitystore = require(path.join(API, '_qualitystore.js'));
  factstore._reset(); healthstore._reset(); qualitystore._reset();
  let r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }), r);
  const VT = r.body.token;
  r = mockRes(); await login(req('POST', { user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  const AT = r.body.token;
  const kbvBefore = await factstore.kbVersion();

  r = mockRes(); await fo._qualityHandler(req('GET', null, {}, { view: 'metrics' }), r);
  t('quality metrics unauthenticated -> 401', r.statusCode === 401, String(r.statusCode));
  r = mockRes(); await fo._qualityHandler(req('GET', null, bearer(VT), { view: 'metrics' }), r);
  t('quality metrics viewer -> 403', r.statusCode === 403, String(r.statusCode));
  r = mockRes(); await fo._qualityHandler(req('GET', null, bearer(VT), { view: 'errors' }), r);
  t('error log viewer -> 403', r.statusCode === 403);
  r = mockRes(); await fo._qualityHandler(req('POST', { op: 'error-create', phrasing: 'x' }, bearer(VT), {}), r);
  t('error create viewer -> 403', r.statusCode === 403);
  r = mockRes(); await fo._qualityHandler(req('GET', null, bearer(AT), { view: 'metrics' }), r);
  t('quality metrics admin ok, 12 metrics', r.statusCode === 200 && r.body.quality.metrics.length === 12, JSON.stringify(r.body).slice(0, 160));
  t('metrics payload: no provenance leakage', !/merged-v4|source_page|benchmark-dev/.test(JSON.stringify(r.body)));

  /* feedback submit -> review queue entry with PII scrubbed */
  r = mockRes();
  await fo._feedbackHandler(req('POST', { op: 'submit', question: 'سعر جولد 600 كام؟ رقمي 0101 234 5678 وحسابي 12345678901234',
    answer_excerpt: 'السعر 50 جنيه', class_hint: 'wrong-price' }, bearer(VT), {}), r);
  t('feedback submit ok', r.statusCode === 200 && !!r.body.id, JSON.stringify(r.body));
  const fbId = r.body.id;
  r = mockRes(); await fo._qualityHandler(req('GET', null, bearer(AT), { view: 'errors', status: 'review' }), r);
  const queued = (r.body.errors || []).find(e => e.feedback_id === fbId);
  t('feedback report landed in quality review queue', !!queued, JSON.stringify(r.body).slice(0, 200));
  t('queued entry has all 9 fields', queued && QC.ERROR_FIELDS.every(f => f in queued));
  t('queued phrasing PII-scrubbed (mobile + account)', queued && queued.phrasing.indexOf('0101') === -1 && queued.phrasing.indexOf('12345678901234') === -1, queued && queued.phrasing);
  t('queued status=review, actual kept', queued && queued.status === 'review' && queued.actual.indexOf('50') !== -1);

  /* admin completes + approves correction -> permanent test case record, KB untouched */
  r = mockRes();
  await fo._qualityHandler(req('POST', { op: 'error-update', id: queued.id, expected: '751.86 شامل الضريبة',
    root_cause: 'رقم غير مؤرض', layer: 'numeric_code', status: 'confirmed' }, bearer(AT), {}), r);
  t('error-update ok', r.statusCode === 200 && r.body.error.status === 'confirmed', JSON.stringify(r.body).slice(0, 160));
  r = mockRes();
  await fo._qualityHandler(req('POST', { op: 'approve-correction', id: queued.id }, bearer(AT), {}), r);
  t('approve-correction ok + permanent test case record',
    r.statusCode === 200 && r.body.error.status === 'approved' && /^QC-\d+$/.test(r.body.test_case.id) &&
    r.body.test_case.phrasing === queued.phrasing && r.body.test_case.expected.indexOf('751.86') !== -1,
    JSON.stringify(r.body).slice(0, 240));
  const kbvAfter = await factstore.kbVersion();
  t('kb_version unchanged by quality flow (no auto-edit)', kbvAfter === kbvBefore, kbvBefore + ' -> ' + kbvAfter);
  const records = await factstore.getAllRecords();
  t('no fact records written by quality flow', Object.keys(records).length === 0);

  /* manual error create with PII in every text field */
  r = mockRes();
  await fo._qualityHandler(req('POST', { op: 'error-create', phrasing: 'كلمني على 01012345678',
    conversation_shape: 'multi_turn', expected: 'x', actual: 'y', root_cause: 'z', layer: 'context' }, bearer(AT), {}), r);
  t('manual error-create ok + PII scrubbed', r.statusCode === 200 && r.body.error.phrasing.indexOf('01012345678') === -1, JSON.stringify(r.body).slice(0, 160));
  r = mockRes();
  await fo._qualityHandler(req('POST', { op: 'error-create', phrasing: 'x', layer: 'bogus' }, bearer(AT), {}), r);
  t('manual error-create bad layer -> 400', r.statusCode === 400);

  /* record-run stores a metrics run (we:quality) */
  r = mockRes();
  await fo._qualityHandler(req('POST', { op: 'record-run' }, bearer(AT), {}), r);
  t('record-run ok', r.statusCode === 200 && !!r.body.run.id, JSON.stringify(r.body).slice(0, 160));
  r = mockRes(); await fo._qualityHandler(req('GET', null, bearer(AT), { view: 'runs' }), r);
  t('runs list contains recorded run', r.statusCode === 200 && (r.body.runs || []).length >= 1);

  console.log('quality-center-test: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('quality-center-test crashed:', e); process.exit(1); });
