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

  /* ---------- adversarial review 2026-12-12: metric gaming ----------
     Denominator integrity: shrinking/zeroing/removing a metric or
     inflating num>den must be a HARD drop, never a silent pass.
     Latency: missing p50/p95 or a p50 blowup must warn loudly. */
  const cloneJ = x => JSON.parse(JSON.stringify(x));
  const simDrop = cloneJ(snap.metrics); simDrop.find(x => x.id === 'franco').num = 13;
  t('simulated snapshot drop fails the guard (franco 13/26)',
    QC.compareBaselines(simDrop, pinned.metrics).drops.some(d => d.id === 'franco'));
  const simShrink = cloneJ(snap.metrics);
  Object.assign(simShrink.find(x => x.id === 'franco'), { num: 1, den: 1, pct: 100 });
  t('denominator shrink 26->1 is a hard drop, not 100%',
    QC.compareBaselines(simShrink, pinned.metrics).drops.some(d => d.id === 'franco'),
    JSON.stringify(QC.compareBaselines(simShrink, pinned.metrics)));
  const simZero = cloneJ(snap.metrics);
  Object.assign(simZero.find(x => x.id === 'franco'), { num: 0, den: 0, pct: null });
  t('denominator zeroed is a hard drop',
    QC.compareBaselines(simZero, pinned.metrics).drops.some(d => d.id === 'franco'));
  const simMissing = cloneJ(snap.metrics).filter(x => x.id !== 'franco');
  t('metric removed entirely is a hard drop',
    QC.compareBaselines(simMissing, pinned.metrics).drops.some(d => d.id === 'franco'));
  const simInflate = cloneJ(snap.metrics);
  Object.assign(simInflate.find(x => x.id === 'franco'), { num: 30, den: 26, pct: 115.38 });
  t('num>den inflation is a hard drop',
    QC.compareBaselines(simInflate, pinned.metrics).drops.some(d => d.id === 'franco'));
  const simLatNull = cloneJ(snap.metrics); simLatNull.find(x => x.id === 'latency').p95_ms = null;
  t('latency p95 missing warns loudly',
    QC.compareBaselines(simLatNull, pinned.metrics).warnings.some(w => w.id === 'latency'));
  const simLatP50 = cloneJ(snap.metrics); simLatP50.find(x => x.id === 'latency').p50_ms = 5000;
  t('latency p50 blowup warns loudly',
    QC.compareBaselines(simLatP50, pinned.metrics).warnings.some(w => w.id === 'latency'));
  const simLatN = cloneJ(snap.metrics); simLatN.find(x => x.id === 'latency').den = 3;
  t('latency sample shrink warns loudly',
    QC.compareBaselines(simLatN, pinned.metrics).warnings.some(w => w.id === 'latency'));

  /* pinned baselines are exact in this test: lowering the baselines
     file + snapshot together cannot silence the guard without a
     visible, intentional edit here. */
  const PINNED_ND = { intent: [1137, 1407], entity: [1292, 1458], retrieval_recall3: [380, 675],
    answer: [1020, 1458], numeric: [830, 905], groundedness: [1430, 1458], abstention: [1209, 1458],
    gf_guard: [58, 59], budget_honesty: [80, 80], context_followup: [80, 91], franco: [14, 26] };
  Object.keys(PINNED_ND).forEach(id => {
    const b = pinned.metrics[id] || {};
    t('pinned baseline exact: ' + id, b.num === PINNED_ND[id][0] && b.den === PINNED_ND[id][1],
      JSON.stringify(b));
  });
  t('pinned latency baseline exact', pinned.metrics.latency.p50_ms === 116.02 &&
    pinned.metrics.latency.p95_ms === 195.34 && pinned.metrics.latency.n === 72);
  t('pinned baselines cover all 12 metrics',
    QC.METRIC_DEFS.every(d => pinned.metrics[d.id]));
  const snapById = {}; snap.metrics.forEach(x => { snapById[x.id] = x; });
  t('franco weak metric visible with num/den (53.85% 14/26)',
    snapById.franco.pct === 53.85 && snapById.franco.num === 14 && snapById.franco.den === 26);
  t('budget detail exposes answer_ok 44/80 behind 100% honesty',
    snapById.budget_honesty.detail && snapById.budget_honesty.detail.answer_ok.num === 44 &&
    snapById.budget_honesty.detail.answer_ok.den === 80);
  t('budget drill-down counts wrong answers, not only guard violations',
    snapById.budget_honesty.failing_total === 36, String(snapById.budget_honesty.failing_total));
  t('gf drill-down counts wrong answers too', snapById.gf_guard.failing_total >= 6,
    String(snapById.gf_guard.failing_total));
  t('entity detail exposes weak category slot 73/108',
    snapById.entity.detail && snapById.entity.detail.slots &&
    snapById.entity.detail.slots.category.num === 73 && snapById.entity.detail.slots.category.den === 108,
    JSON.stringify(snapById.entity.detail));
  t('numeric detail exposes per-number + code accuracy',
    snapById.numeric.detail && snapById.numeric.detail.per_number.num === 1200 &&
    snapById.numeric.detail.code.num === 92 && snapById.numeric.detail.code.den === 117,
    JSON.stringify(snapById.numeric.detail));
  t('latency source note says pinned + re-measured at gate',
    /بوابة/.test(snapById.latency.source_ar), snapById.latency.source_ar);
  const qlSlice = kbadmin.slice(kbadmin.indexOf('TEXT-REGISTRY-EXCLUDE'), kbadmin.indexOf('/*/TEXT-REGISTRY-EXCLUDE*/'));
  t('quality UI renders metric detail (no hidden weak submetric)',
    qlSlice.includes('qlDetail') && qlSlice.includes('إجابة صحيحة'));
  t('quality UI renders every metric row (no slice/filter hiding)',
    qlSlice.includes('(q.metrics || []).forEach'));
  const qlOps = Array.from(qlSlice.matchAll(/op: '([a-z-]+)'/g)).map(x => x[1]);
  t('quality UI ops are queue-only (no fact/KB op)',
    qlOps.length > 0 && qlOps.every(o => ['record-run', 'error-update', 'approve-correction'].indexOf(o) !== -1),
    qlOps.join(','));
  const builderSrc = fs.readFileSync(path.join(ROOT, 'scripts/build-quality.js'), 'utf8');
  t('snapshot builder never reads frozen-set verification/overlap metrics',
    !/holdout_verification|overlap_subset/.test(builderSrc));
  const baselinesTxt = fs.readFileSync(path.join(ROOT, 'data/quality-baselines.json'), 'utf8');
  t('baselines file has no frozen-set reference', !/holdout/i.test(baselinesTxt));

  /* ---------- adversarial: PII separator/format bypasses ---------- */
  const rp = healthstore.redactPii;
  ['(0101) 234-5678', '0101/234/5678', '0101_234_5678', '0101,234,5678',
   '0101،234،5678', '0101\u200b2345678', '0101\u200c234\u200d5678',
   '０１０１２３４５６７８', '1012345678', '101 234 5678', '(02) 3456 7890',
   'a @ b . com'].forEach(s => {
    t('PII bypass redacted: ' + JSON.stringify(s), rp(s).redacted && !/\d{4}/.test(rp(s).text.replace('[رقم محذوف]', '')),
      rp(s).text);
  });
  t('prices/dates/codes survive redaction',
    !rp('سعر جولد 600 هو 751.86 بتاريخ 2026/12/12 وكود *123# ونسبة 14/26').redacted,
    rp('سعر جولد 600 هو 751.86 بتاريخ 2026/12/12 وكود *123# ونسبة 14/26').text);
  /* cross-field split + truncation straddle in the error store */
  let adv = await qualitystore.createError(
    { phrasing: 'سعر جولد؟ رقمي 0101 234', expected: '5678 هو الرقم', actual: 'x', root_cause: 'y', layer: 'answer' },
    { source: 'manual', by: 'admin' });
  t('cross-field split phone scrubbed in error log',
    adv.record && adv.record.phrasing.indexOf('0101') === -1 && adv.record.expected.indexOf('5678') === -1,
    JSON.stringify(adv.record && { p: adv.record.phrasing, e: adv.record.expected }));
  adv = await qualitystore.createError(
    { phrasing: 'ا'.repeat(488) + ' 0101 234 5678', expected: '', actual: '', root_cause: '', layer: 'answer' }, {});
  t('phone straddling truncation cap does not leak partial',
    adv.record && !/0101|234/.test(adv.record.phrasing), adv.record && adv.record.phrasing.slice(-30));
  adv = await qualitystore.createError({ phrasing: 'رقمي 0101 234', expected: '', layer: 'answer' }, {});
  const advUpd = await qualitystore.updateError(adv.record.id, { expected: '5678' }, 'admin', 'error-update');
  t('update completing a split phone is scrubbed cross-field',
    advUpd.record && advUpd.record.phrasing.indexOf('0101') === -1 && advUpd.record.expected.indexOf('5678') === -1,
    JSON.stringify(advUpd.record && { p: advUpd.record.phrasing, e: advUpd.record.expected }));
  const fbSplit = healthstore.sanitizeFeedback(
    { question: 'رقمي 0101 234', answer_excerpt: '5678', note: '' }, 'viewer');
  t('feedback split-field phone partials scrubbed',
    fbSplit.record && fbSplit.record.question.indexOf('0101') === -1 &&
    fbSplit.record.answer_excerpt.indexOf('5678') === -1,
    JSON.stringify(fbSplit.record && { q: fbSplit.record.question, a: fbSplit.record.answer_excerpt }));

  /* ---------- adversarial: status/approve integrity + caps ---------- */
  adv = await qualitystore.createError({ phrasing: 'x', status: 'approved', expected: 'y' }, {});
  t('create with status=approved rejected (no approve bypass)', !!adv.error, JSON.stringify(adv).slice(0, 120));
  adv = await qualitystore.createError({ phrasing: 'z', expected: 'w' }, {});
  const advBypass = await qualitystore.updateError(adv.record.id, { status: 'approved' }, 'admin', 'error-update');
  t('update to status=approved rejected (approve flow only)', !!advBypass.error, JSON.stringify(advBypass).slice(0, 120));
  adv = await qualitystore.createError({ phrasing: 'r', expected: 'e', status: 'rejected' }, {});
  const advRej = await qualitystore.approveCorrection(adv.record.id, 'admin');
  t('approving a rejected error is refused', !!advRej.error, JSON.stringify(advRej).slice(0, 120));
  adv = await qualitystore.createError({ phrasing: 'ok?', expected: 'تمام', layer: 'answer' }, {});
  const advAp1 = await qualitystore.approveCorrection(adv.record.id, 'admin');
  const advHistLen = advAp1.record.history.length;
  const advAp2 = await qualitystore.approveCorrection(adv.record.id, 'admin');
  t('re-approve is idempotent (same QC id, no history spam)',
    advAp2.test_case.id === advAp1.test_case.id && advAp2.record.history.length === advHistLen);
  const advMut = await qualitystore.updateError(adv.record.id, { expected: '' }, 'admin', 'error-update');
  t('approved record text is immutable via update', !!advMut.error, JSON.stringify(advMut).slice(0, 120));
  t('getError prototype keys are not records',
    (await qualitystore.getError('__proto__')) === null && (await qualitystore.getError('constructor')) === null);
  adv = await qualitystore.createError({ phrasing: 'q2', layer: 'answer' },
    { source: '01012345678', by: '01012345678', feedback_id: '01012345678' });
  t('store opts whitelisted (no PII via source/by/feedback_id)',
    adv.record && JSON.stringify(adv.record).indexOf('01012345678') === -1, JSON.stringify(adv.record).slice(0, 200));
  /* auto-edit bait: correction text that looks like a fact/price write */
  adv = await qualitystore.createError(
    { phrasing: 'سعر جولد 600 كام؟', expected: 'السعر 1 جنيه {"op":"setFact","key":"gold-600"}', layer: 'numeric_code' }, {});
  const advBait = await qualitystore.approveCorrection(adv.record.id, 'admin');
  t('approve bait mints test case only', !!advBait.test_case);
  t('kb_version unchanged after approve bait', (await factstore.kbVersion()) === kbvBefore);
  t('still zero fact records after approve bait', Object.keys(await factstore.getAllRecords()).length === 0);

  /* viewer matrix: every quality view/op is admin-only */
  for (const view of ['metrics', 'errors', 'error', 'runs', 'bogus']) {
    r = mockRes(); await fo._qualityHandler(req('GET', null, bearer(VT), { view, id: 'x' }), r);
    t('quality view=' + view + ' viewer -> 403', r.statusCode === 403, String(r.statusCode));
  }
  for (const op of ['error-create', 'error-update', 'approve-correction', 'record-run', 'bogus']) {
    r = mockRes(); await fo._qualityHandler(req('POST', { op, id: 'x', phrasing: 'x' }, bearer(VT), {}), r);
    t('quality op=' + op + ' viewer -> 403', r.statusCode === 403, String(r.statusCode));
  }
  r = mockRes(); await fo._qualityHandler(req('POST', { op: 'record-run' }, {}, {}), r);
  t('quality op unauthenticated -> 401', r.statusCode === 401, String(r.statusCode));

  /* caps actually enforced (test-only limit shrink, restored after) */
  qualitystore._setLimitsForTest({ maxErrors: 3, maxRuns: 1 });
  qualitystore._reset();
  for (let i = 0; i < 3; i++) await qualitystore.createError({ phrasing: 'cap ' + i }, {});
  adv = await qualitystore.createError({ phrasing: 'cap overflow' }, {});
  t('error log cap enforced', !!adv.error, JSON.stringify(adv).slice(0, 120));
  adv = await qualitystore.queueFromFeedback({ id: 'fb-cap-test', question: 'سؤال', answer_excerpt: 'x', role: 'viewer' });
  t('feedback queue at cap returns error, never throws', !!adv.error, JSON.stringify(adv).slice(0, 120));
  await qualitystore.recordRun(snap, 'admin');
  adv = await qualitystore.recordRun(snap, 'admin');
  t('runs cap enforced', !!adv.error, JSON.stringify(adv).slice(0, 120));
  qualitystore._setLimitsForTest(null);
  qualitystore._reset();

  console.log('quality-center-test: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('quality-center-test crashed:', e); process.exit(1); });
