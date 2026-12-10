/* admin-loop-test (AI CORE 4.0 Phase ط): Admin Correction Loop.
   Covers the Phase-T test spec (T-01..T-34) as far as server-side
   implementable: record v2 round-trip + old-record readability,
   trace view + Round-2 trust upgrade, failure-layer confirmation,
   benchmark export (BM-FBK schema validity, grounding, human
   confirmation, failing baseline), rerun delta after a correction,
   correct-link through the existing fact paths (billing system-level
   rule, Gold staff table rule, closed-report lock, restore),
   approve-fact transitions, conflict linkage, Phase هـ code batches
   (T0 BSS lock, partial decisions, stale code value), impact
   snapshots, PII in trace payloads (incl. cross-field splits),
   admin-only enforcement, the no-auto-edit guardrail, audit trail,
   provenance scrubbing, and the ≤11 serverless-function budget.
   No Holdout is read; no price/code is invented — expected values
   come from the KB at runtime, except one deliberate correction
   fixture (a BSS-style corrected price) inside the isolated store. */
'use strict';
const path = require('path');
const fs = require('fs');
const API = path.join(__dirname, '..', 'vercel-site', 'api');
const ROOT = path.join(__dirname, '..');
const { hashPassword } = require(path.join(API, '_auth'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env.AUTH_SECRET = 'admin-loop-test-secret-0123456789abcdef';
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
let ipSeq = 900;
function req(method, body, headers, query, ip) {
  return { method: method, body: body, query: query || {}, headers: Object.assign({ 'x-forwarded-for': ip || ('10.9.9.' + (++ipSeq)) }, headers || {}) };
}
function bearer(t) { return { authorization: 'Bearer ' + t }; }

let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra ? '— ' + extra : ''); } }

(async () => {
  const login = require(path.join(API, 'login.js'));
  const fo = require(path.join(API, 'fact-overrides.js'));
  const factstore = require(path.join(API, '_factstore.js'));
  const audit = require(path.join(API, '_audit.js'));
  const healthstore = require(path.join(API, '_healthstore.js'));
  const tracestore = require(path.join(API, '_tracestore.js'));
  const KBapi = require(path.join(API, '_kb.js'));
  factstore._reset(); audit._reset(); healthstore._reset();
  await KBapi.refreshFactOverrides(true);

  let r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }), r);
  const VT = r.body.token;
  r = mockRes(); await login(req('POST', { user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  const AT = r.body.token;

  async function fb(body, tok, ip) {
    const res = mockRes();
    await fo._feedbackHandler(req('POST', body, bearer(tok || VT), {}, ip), res);
    return res;
  }
  async function fbGet(query, tok) {
    const res = mockRes();
    await fo._feedbackHandler(req('GET', null, bearer(tok || AT), query), res);
    return res;
  }
  async function factPost(body, tok) {
    const res = mockRes();
    await fo(req('POST', body, bearer(tok || AT), {}), res);
    return res;
  }

  /* ===== T-34/T-32 baseline: KB fingerprint before any feedback ===== */
  const kbv0 = await factstore.kbVersion();

  /* ===== T-01: v2 submit with full trace ===== */
  r = await fb({
    op: 'submit', question: 'سعر WE Gold 600 كام قبل وبعد خصم الموظفين', answer_excerpt: 'السعر بعد خصم الموظفين 375.93 جنيه',
    class_hint: 'wrong-price',
    trace: {
      query_object: { intent: 'price', category: 'gold', system_id: 'we-gold', metric: 'staff_price_incl', customer_type: 'staff' },
      selection_trace: { pool_size: 7, selected_ids: ['gold-home-600'], system_id: 'we-gold', metric: 'staff_price_incl', checks: [{ name: 'numeric_guard', ok: false, detail: 'رقم الخصم محسوب لا من الجدول' }, { name: 'entity', ok: true, detail: 'النظام صحيح' }], verdict: 'pass' },
      request_trace_id: 'req-loop-1', build_stamp: 'wesmart-test-build', cache_source: 'network'
    }
  });
  t('T-01 submit v2 ok', r.statusCode === 200 && r.body.trace_accepted === true, JSON.stringify(r.body));
  const id1 = r.body.id;
  r = await fbGet({ view: 'trace', id: id1 });
  t('T-01 trace view shows query slots', r.body.feedback.query_object.system_id === 'we-gold' && r.body.feedback.query_object.metric === 'staff_price_incl');
  t('T-01 trace view shows checks + retrieval', r.body.feedback.selection_trace.checks.length === 2 && (r.body.feedback.retrieval_top5 || []).length >= 1);
  t('T-01 trust client_ctx before server trace', r.body.trace_trust === 'client_ctx' && r.body.server_trace === null);
  t('T-01 suggested layer numeric_code from failed numeric check', r.body.suggested_layer === 'numeric_code', r.body.suggested_layer);
  t('T-05 current value beside report (gold 600 = 751.86 / staff 452.41)', r.body.current_values['gold-home-600'].price_incl === 751.86 && r.body.current_values['gold-home-600'].staff_price === 452.41, JSON.stringify(r.body.current_values['gold-home-600']));
  t('T-25 open conflict surfaced for gold product', (r.body.open_conflicts || []).some(c => c.id === 'gold-staff-600'), JSON.stringify(r.body.open_conflicts));

  /* ===== T-04: Round-2 trace confirms trust ===== */
  await tracestore.put({
    requestId: 'req-loop-1', feBuild: 'wesmart-test-build', beBuild: 'be-test', kbVersion: kbv0, swState: 'controlled',
    question: 'سعر WE Gold 600 كام قبل وبعد خصم الموظفين',
    intent: { intent: 'price', category: 'gold', division: 'Mobile', billing: null, system: 'we-gold' },
    deterministic: true, selection: { productIds: ['gold-home-600'], systemId: 'we-gold', names: ['WE Gold Home 600'] },
    prices: [{ productId: 'gold-home-600', priceIncl: 751.86, staff50: 452.41, source: 'جدول رسمي — رُوجع 2026-12-10', approvalStatus: 'confirmed' }],
    gemini: { invoked: false }, validation: { weak: false, signals: null }, finalText: 'السعر 751.86 وبعد خصم الموظفين 452.41'
  });
  r = await fbGet({ view: 'trace', id: id1 });
  t('T-04 server_trace present + trust upgraded', r.body.server_trace && r.body.trace_trust === 'server_trace');
  t('T-04 diagnostics link carries trace id', r.body.diagnostics_link === '#diag/req-loop-1');
  t('T-04 server prices bound from real trace shape', r.body.server_trace.prices[0].staff_price === 452.41 && r.body.server_trace.selection.selected_ids[0] === 'gold-home-600');

  /* ===== T-02: legacy v1 record readable ===== */
  await healthstore.putFeedback({
    id: 'fb-legacy0001', at: new Date().toISOString(), updated_at: new Date().toISOString(), role: 'viewer',
    question: 'سؤال قديم قبل 4.0', answer_excerpt: 'إجابة قديمة', note: '', class_hint: 'other', defect_class: null,
    status: 'new', resolution_note: null, linked_fact_key: null, linked_conflict_id: null,
    case_exported_at: null, case_id: null, pii_redacted: false, qhash: 'legacyhash00000000000001',
    history: [{ at: new Date().toISOString(), by: 'viewer', action: 'submitted', detail: '' }]
  });
  r = await fbGet({ view: 'trace', id: 'fb-legacy0001' });
  t('T-02 v1 record trace view: schema 1, trace unavailable, no error', r.statusCode === 200 && r.body.schema_version === 1 && r.body.trace_available === false);
  r = await fb({ op: 'classify', id: 'fb-legacy0001', defect_class: 'other' }, AT);
  t('T-02 v1 record actions still work', r.statusCode === 200 && r.body.feedback.defect_class === 'other');

  /* ===== T-03/T-06: dropped ids + truncation ===== */
  const manyChecks = [];
  for (let i = 0; i < 30; i++) manyChecks.push({ name: 'check-' + i, ok: true, detail: 'x'.repeat(50) });
  r = await fb({
    op: 'submit', question: 'ارخص باقة موبايل', answer_excerpt: 'x',
    trace: { selection_trace: { pool_size: 10, selected_ids: ['no-such-pkg', 'nitro-15'], checks: manyChecks, verdict: 'pass' } }
  });
  t('T-06 oversized trace accepted (no 413)', r.statusCode === 200, JSON.stringify(r.body));
  t('T-03 unknown id dropped + counted', r.body.trace_dropped_ids >= 1);
  const idTrunc = r.body.id;
  r = await fbGet({ view: 'trace', id: idTrunc });
  t('T-06 checks capped at 20 + truncated flag', r.body.feedback.selection_trace.checks.length === 20 && r.body.feedback.trace_truncated === true);
  t('T-03 no phantom product rendered', r.body.feedback.selection_trace.selected_ids.indexOf('no-such-pkg') === -1 && !r.body.current_values['no-such-pkg']);

  /* ===== T-28/T-29: PII inside trace payload ===== */
  r = await fb({
    op: 'submit', question: 'سعر جولد 600؟ رقمي 0101 234', answer_excerpt: 'x',
    trace: { selection_trace: { selected_ids: ['gold-home-600'], checks: [{ name: 'numeric_guard', ok: false, detail: '5678 واتساب العميل' }], verdict: 'pass' }, query_object: { intent: 'price', system_id: 'we-gold' } }
  });
  const idPii = r.body.id;
  r = await fbGet({ view: 'trace', id: idPii });
  const piiJson = JSON.stringify(r.body);
  t('T-29 cross-field split number redacted', piiJson.indexOf('5678') === -1 && piiJson.indexOf('0101') === -1, piiJson.slice(0, 300));
  r = await fb({
    op: 'submit', question: 'ازاي اشترك في WE Space', answer_excerpt: 'x',
    trace: { selection_trace: { checks: [{ name: 'entity', ok: false, detail: 'العميل 01012345678 سأل' }], verdict: 'clarify' } }
  });
  r = await fbGet({ view: 'trace', id: r.body.id });
  t('T-28 PII in check detail redacted before storage', JSON.stringify(r.body).indexOf('01012345678') === -1 && JSON.stringify(r.body).indexOf('[رقم محذوف]') !== -1);

  /* ===== T-31: admin-only enforcement ===== */
  r = await fbGet({ view: 'trace', id: id1 }, VT);
  t('T-31 viewer trace view -> 403', r.statusCode === 403);
  r = await fb({ op: 'correct-link', id: id1, correction: { kind: 'value', fact_key: 'pkg:gold-home-600:price_incl', new_value: 1, evidence_type: 'bss_live', why: 'x' } }, VT);
  t('T-31 viewer correct-link -> 403', r.statusCode === 403);
  r = await fb({ op: 'rerun-case', id: id1 }, VT);
  t('T-31 viewer rerun -> 403', r.statusCode === 403);
  r = await fb({ op: 'code-decide', decisions: [{ code_id: 'code:we-ardy-home:0', decision: 'approve', evidence_type: 'bss_live' }] }, VT);
  t('T-31 viewer code-decide -> 403', r.statusCode === 403);
  r = await fbGet({ view: 'code-batches' }, VT);
  t('T-31 viewer code-batches -> 403', r.statusCode === 403);
  r = await fbGet({ view: 'impact' }, VT);
  t('T-31 viewer impact -> 403', r.statusCode === 403);
  r = await fb({ op: 'submit', question: 'سؤال موظف عادي عن العروض', answer_excerpt: 'x' }, VT);
  t('T-31 viewer submit still works', r.statusCode === 200);

  /* ===== confirm with layer (F2) ===== */
  r = await fb({ op: 'confirm', id: id1, defect_class: 'wrong-price', failure_layer: 'bogus' }, AT);
  t('confirm bad layer -> 400 bad_layer', r.statusCode === 400 && r.body.reason === 'bad_layer');
  r = await fb({ op: 'confirm', id: id1, defect_class: 'wrong-price', failure_layer: 'numeric_code' }, AT);
  t('confirm with layer ok', r.statusCode === 200 && r.body.feedback.failure_layer === 'numeric_code');

  /* ===== T-09/T-08/T-07: benchmark export ===== */
  r = await fb({ op: 'submit', question: 'سعر WE Gold 890 كام', answer_excerpt: 'x', class_hint: 'wrong-price' });
  const idUnconf = r.body.id;
  r = await fb({ op: 'export-case', id: idUnconf, expect: { inc: ['x'] } }, AT);
  t('T-09 export unconfirmed -> 409', r.statusCode === 409 && r.body.reason === 'not_confirmed');
  r = await fb({ op: 'suggest-expect', id: id1 }, AT);
  t('suggest-expect returns structured query+numbers+layer', r.statusCode === 200 && r.body.suggested_query && r.body.suggested_query.intent === 'price' && (r.body.suggested_numbers || []).some(n => n.value === 452.41 && n.role === 'staff_price') && r.body.suggested_layer === 'numeric_code', JSON.stringify(r.body).slice(0, 300));
  const sug = r.body;
  r = await fb({
    op: 'export-case', id: id1,
    benchmark: { confirmed: false, expected_query: sug.suggested_query, expected_answer: { type: 'product', product_ids: ['gold-home-600'], numbers: [{ value: 452.41, unit: 'EGP', role: 'staff_price', product_id: 'gold-home-600' }], codes: [], must_include: ['452.41'], must_not_include: ['375.93'] } }
  }, AT);
  t('export without human confirmation -> 400 confirm_required', r.statusCode === 400 && r.body.reason === 'confirm_required');
  r = await fb({
    op: 'export-case', id: id1,
    benchmark: { confirmed: true, expected_query: sug.suggested_query, expected_answer: { type: 'product', product_ids: ['gold-home-600'], numbers: [{ value: 999.99, unit: 'EGP', role: 'staff_price', product_id: 'gold-home-600' }], codes: [], must_include: ['999.99'], must_not_include: [] } }
  }, AT);
  t('T-08 ungrounded benchmark number -> 400 ungrounded', r.statusCode === 400 && r.body.reason === 'ungrounded');
  r = await fb({
    op: 'export-case', id: id1,
    benchmark: { confirmed: true, expected_query: sug.suggested_query, expected_answer: { type: 'product', product_ids: ['gold-home-600'], numbers: [{ value: 452.41, unit: 'EGP', role: 'staff_price', product_id: 'gold-home-600' }, { value: 751.86, unit: 'EGP', role: 'price_incl', product_id: 'gold-home-600' }], codes: [], must_include: ['452.41', '751.86'], must_not_include: ['375.93'] } }
  }, AT);
  t('T-07 benchmark export ok', r.statusCode === 200 && !!r.body.benchmark_case, JSON.stringify(r.body).slice(0, 300));
  const bm1 = r.body.benchmark_case;
  t('T-07 BM-FBK id format', /^BM-FBK-\d{4}$/.test(bm1.id), bm1.id);
  t('T-07 expected_query slots complete', ['intent', 'service_line', 'category', 'payment_type', 'system_id', 'product_id', 'operation', 'metric'].every(k => k in bm1.expected_query) && bm1.expected_query.system_id === 'we-gold');
  t('T-07 schema-required fields present', ['id', 'bucket', 'turns', 'expected_query', 'expected_answer', 'source', 'scoring', 'provenance'].every(k => k in bm1) && ['type', 'product_ids', 'numbers', 'codes', 'must_include', 'must_not_include'].every(k => k in bm1.expected_answer));
  t('T-07 permanent export PENDING validation + kb sha', r.body.permanent_case.validation.verdict === 'PENDING' && /^[0-9a-f]{64}$/.test(r.body.permanent_case.kb_sha256) && r.body.permanent_case.origin.failure_layer === 'Numeric/Code grounding');
  t('T-07 legacy gold/dialect cases preserved', !!r.body.gold_case && !!r.body.dialect_case);
  t('export stores benchmark id + impact ref', r.body.feedback.benchmark_case_id === bm1.id && (r.body.feedback.impact_refs || []).length >= 1);
  const baseline1 = r.body.baseline_rerun;
  t('baseline rerun recorded as first history entry', baseline1 && r.body.feedback.rerun_history.length === 1 && r.body.feedback.rerun_history[0].verdict === baseline1.verdict);
  t('baseline layers carry per-layer verdicts', baseline1.layers.intent && baseline1.layers.numeric && baseline1.checked_scope === 'server_layers');

  /* ===== T-32: no-auto-edit guardrail so far ===== */
  t('T-32 kb_version unchanged by submit/confirm/export/rerun', (await factstore.kbVersion()) === kbv0);
  t('T-32 zero fact records written by feedback ops', Object.keys(await factstore.getAllRecords()).length === 0);

  /* ===== T-10/T-11/T-14/T-16: failing baseline -> correction -> pass ===== */
  r = await fb({ op: 'submit', question: 'سعر WE Gold 600 كام', answer_excerpt: 'السعر 751.86 جنيه', class_hint: 'wrong-price' });
  const id2 = r.body.id;
  await fb({ op: 'confirm', id: id2, defect_class: 'wrong-price', failure_layer: 'numeric_code' }, AT);
  const sug2 = (await fb({ op: 'suggest-expect', id: id2 }, AT)).body;
  /* admin knows from BSS the price differs from KB: export expecting
     the corrected value with an audited why (fixture value, isolated store) */
  r = await fb({
    op: 'export-case', id: id2, why: 'تأكيد BSS: السعر الحالي في السيستم الحي مختلف عن قاعدة المعرفة',
    benchmark: { confirmed: true, expected_query: sug2.suggested_query, expected_answer: { type: 'product', product_ids: ['gold-home-600'], numbers: [{ value: 700.5, unit: 'EGP', role: 'price_incl', product_id: 'gold-home-600' }], codes: [], must_include: ['700.5'], must_not_include: ['751.86'] } }
  }, AT);
  t('export with audited why accepts BSS-corrected expectation', r.statusCode === 200, JSON.stringify(r.body).slice(0, 300));
  const bm2 = r.body.benchmark_case.id;
  t('T-10 baseline fails on numeric layer', r.body.baseline_rerun.verdict === 'fail' && r.body.baseline_rerun.first_failed_layer === 'numeric_code', JSON.stringify(r.body.baseline_rerun.layers.numeric));
  t('BM ids are sequential', bm2 !== bm1.id && parseInt(bm2.slice(7), 10) === parseInt(bm1.id.slice(7), 10) + 1, bm1.id + ' -> ' + bm2);
  r = await fb({ op: 'correct-link', id: id2, correction: { kind: 'value', fact_key: 'pkg:gold-home-600:price_incl', new_value: 'مش رقم', evidence_type: 'bss_live', why: 'x' } }, AT);
  t('T-18 non-numeric price correction -> 400 bad_value naming field', r.statusCode === 400 && r.body.reason === 'bad_value' && /price_incl|رقم/.test(r.body.error), JSON.stringify(r.body));
  r = await fb({ op: 'correct-link', id: id2, correction: { kind: 'value', fact_key: 'pkg:gold-home-600:price_incl', new_value: 700.5, evidence_type: 'bss_live', why: '' } }, AT);
  t('correct-link without why -> 400 why_required', r.statusCode === 400 && r.body.reason === 'why_required');
  r = await fb({ op: 'correct-link', id: id2, correction: { kind: 'classification', fact_key: 'pkg:gold-home-600:billing_group', new_value: 'bill', evidence_type: 'company_data', why: 'تصنيف' } }, AT);
  t('T-17 billing correction on single package -> 400 directing to system level', r.statusCode === 400 && /النظام/.test(r.body.error), JSON.stringify(r.body));
  r = await fb({ op: 'correct-link', id: id2, correction: { kind: 'value', fact_key: 'pkg:gold-home-600:staff50_price_incl', new_value: 375.93, evidence_type: 'company_data', why: 'حساب', computed_from_vat: true } }, AT);
  t('Gold staff price computed from VAT -> 400 (table rule)', r.statusCode === 400 && /الجدول/.test(r.body.error));
  r = await fb({ op: 'correct-link', id: id2, correction: { kind: 'value', fact_key: 'pkg:gold-home-600:price_incl', new_value: 700.5, evidence_type: 'bss_live', why: 'تأكيد من السيستم الحي BSS' } }, AT);
  t('T-14 correct-link ok via fact path', r.statusCode === 200 && r.body.fact.old_value === 751.86 && r.body.fact.new_value === 700.5, JSON.stringify(r.body).slice(0, 300));
  t('T-14 source tag carried', r.body.fact.source_tag === 'تعديل أدمن — بيانات الشركة');
  const kbv1 = await factstore.kbVersion();
  t('T-14 kb_version bumped by correction', kbv1 !== kbv0);
  t('T-14 correction mirrored on feedback', r.body.feedback.corrections.length === 1 && r.body.feedback.corrections[0].evidence_type === 'bss_live');
  const recsAfterCorr = await factstore.getAllRecords();
  t('T-14 fact record written with history', !!recsAfterCorr['pkg:gold-home-600:price_incl'] && recsAfterCorr['pkg:gold-home-600:price_incl'].value === 700.5);
  r = await fb({ op: 'rerun-case', id: id2 }, AT);
  t('T-11/T-16 rerun after correction passes numeric', r.statusCode === 200 && r.body.rerun.verdict === 'pass' && r.body.rerun.layers.numeric.pass === true, JSON.stringify(r.body.rerun).slice(0, 400));
  t('T-11 delta names flipped numeric layer', r.body.rerun.delta_vs_prev && r.body.rerun.delta_vs_prev.flipped_layers.indexOf('numeric') !== -1 && r.body.rerun.delta_vs_prev.verdict_from === 'fail' && r.body.rerun.delta_vs_prev.verdict_to === 'pass');
  t('T-16 other layers did not regress', r.body.rerun.layers.intent.pass === true && r.body.rerun.layers.grounded.pass === true);
  r = await fbGet({ view: 'trace', id: id2 });
  t('T-15 current value now reflects correction', r.body.current_values['gold-home-600'].price_incl === 700.5);

  /* ===== T-19: closed report lock + restore ===== */
  r = await fb({ op: 'resolve', id: id2, resolution_note: 'اتصحح السعر من BSS واتثبتت حالة الاختبار', linked_fact_key: 'pkg:gold-home-600:price_incl', linked_conflict_id: 'gold-staff-600' }, AT);
  t('resolve ok + suggest_rerun', r.statusCode === 200 && r.body.suggest_rerun === true);
  t('resolve attaches impact ref', (r.body.feedback.impact_refs || []).some(x => x.scope === 'case:' + bm2));
  r = await fb({ op: 'resolve', id: id1, resolution_note: 'x', linked_conflict_id: 'no-such-conflict' }, AT);
  t('T-26 resolve bad conflict -> 400 bad_conflict', r.statusCode === 400 && r.body.reason === 'bad_conflict');
  r = await fb({ op: 'correct-link', id: id2, correction: { kind: 'value', fact_key: 'pkg:gold-home-600:price_incl', new_value: 1, evidence_type: 'bss_live', why: 'x' } }, AT);
  t('T-19 correct-link on resolved report -> 409 closed', r.statusCode === 409 && r.body.reason === 'closed');
  r = await factPost({ action: 'restore', key: 'pkg:gold-home-600:price_incl', history_index: 0 });
  /* history[0] is the corrected value itself (first write); archive reverts to base instead */
  r = await factPost({ action: 'archive', key: 'pkg:gold-home-600:price_incl', why: 'استعادة القيمة الأصلية بعد الاختبار' });
  t('T-19 archive restores base value + kb bumps again', r.statusCode === 200 && (await factstore.kbVersion()) !== kbv1);
  r = await fbGet({ view: 'trace', id: id2 });
  t('T-19 value back to KB base 751.86 (no deletion of history)', r.body.current_values['gold-home-600'].price_incl === 751.86 && !!(await factstore.getAllRecords())['pkg:gold-home-600:price_incl']);

  /* ===== T-27: approve-fact transitions (base fact via meta path) ===== */
  r = await fb({ op: 'approve-fact', id: id1, fact_key: 'pkg:gold-home-890:price_incl', to_status: 'Verified', why: 'اعتماد' }, AT);
  t('T-27 illegal transition Published->Verified -> 400 + allowed list', r.statusCode === 400 && r.body.reason === 'bad_transition' && (r.body.allowed || []).indexOf('Expired') !== -1, JSON.stringify(r.body));
  r = await fb({ op: 'approve-fact', id: id1, fact_key: 'pkg:gold-home-890:price_incl', to_status: 'Expired', why: 'إنهاء صلاحية مؤقتة للاختبار' }, AT);
  t('T-27 legal transition ok', r.statusCode === 200 && r.body.fact.to_status === 'Expired');

  /* ===== T-12: abstention rerun ===== */
  r = await fb({ op: 'submit', question: 'سعر باقة زينو 9999', answer_excerpt: 'سعرها 100 جنيه', class_hint: 'wrong-price' });
  const idAbs = r.body.id;
  await fb({ op: 'confirm', id: idAbs, defect_class: 'wrong-price', failure_layer: 'abstention' }, AT);
  const sugAbs = (await fb({ op: 'suggest-expect', id: idAbs }, AT)).body;
  r = await fb({
    op: 'export-case', id: idAbs,
    benchmark: { confirmed: true, expected_query: sugAbs.suggested_query, expected_answer: { type: 'abstain', product_ids: [], numbers: [], codes: [], must_include: [], must_not_include: ['100'], subtype: 'not_found' } }
  }, AT);
  t('T-12 abstain export ok', r.statusCode === 200, JSON.stringify(r.body).slice(0, 200));
  r = await fb({ op: 'rerun-case', id: idAbs }, AT);
  t('T-12 abstention layer passes on fake package', r.body.rerun.layers.abstention.pass === true, JSON.stringify(r.body.rerun.layers.abstention));

  /* ===== T-13: rerun rate limit + history cap ===== */
  let limited = false;
  for (let i = 0; i < 22; i++) {
    const rr = await fb({ op: 'rerun-case', id: idAbs }, AT, '10.9.9.250');
    if (rr.statusCode === 429) { limited = true; break; }
  }
  t('T-13 rerun 21st in a minute -> 429', limited);
  for (let i = 0; i < 25; i++) await fb({ op: 'rerun-case', id: idAbs }, AT);
  r = await fbGet({ view: 'trace', id: idAbs });
  t('T-13 rerun history capped at baseline + 20', r.body.feedback.rerun_history.length === 21, String(r.body.feedback.rerun_history.length));

  /* ===== T-20..T-24: code batches ===== */
  r = await fbGet({ view: 'code-batches' });
  t('code-batches listed with counts', r.statusCode === 200 && r.body.batches.length >= 1 && r.body.batches[0].batch_id === 'E-01' && r.body.batches[0].tier === 'T0-conflict', JSON.stringify(r.body.batches).slice(0, 200));
  const totalPending = r.body.batches.reduce((a, b) => a + b.total, 0);
  t('code batches cover 111 pending entities', totalPending === 111, String(totalPending));
  r = await fbGet({ view: 'code-batch', batch: 'E-01' });
  t('T0 batch rows are the Nitro X conflict pair', r.body.batches.find(b => b.batch_id === 'E-01').rows.length === 2 && r.body.batches.find(b => b.batch_id === 'E-01').rows.every(x => x.conflict));
  r = await fb({ op: 'code-decide', decisions: [{ code_id: 'code:nitro-x:4', decision: 'approve', evidence_type: 'official_table', conflict_id: 'conflict-05' }] }, AT);
  t('T-22 T0 approve without BSS -> 400 bss_required', r.statusCode === 400 && r.body.reason === 'bss_required');
  r = await fb({ op: 'code-decide', decisions: [{ code_id: 'code:nitro-x:4', decision: 'approve', evidence_type: 'bss_live', conflict_id: 'conflict-05' }] }, AT);
  t('T-22 T0 approve with BSS but unresolved conflict -> 400 bss_required', r.statusCode === 400 && r.body.reason === 'bss_required', JSON.stringify(r.body));
  r = await fbGet({ view: 'code-batch', batch: 'E-02' });
  const e02 = r.body.batches.find(b => b.batch_id === 'E-02');
  t('E-02 rows carry proposed operations', e02.rows.length === 25 && e02.rows.every(x => 'proposed_operation' in x && 'approval_status' in x));
  const row0 = e02.rows[0];
  r = await fb({ op: 'code-decide', decisions: [{ code_id: row0.code_id, decision: 'approve', evidence_type: 'official_table', why: 'مراجعة دفعة' }, { code_id: e02.rows[1].code_id, decision: 'keep_pending', evidence_type: 'company_data' }] }, AT);
  t('T-20/T-21 partial decisions accepted (2 of 25)', r.statusCode === 200 && r.body.decided.length === 2, JSON.stringify(r.body).slice(0, 300));
  const codeopRec = (await factstore.getAllRecords())['codeop:' + row0.code_id];
  t('T-20 codeop fact record written Published', !!codeopRec && codeopRec.approval_status === 'Published' && codeopRec.value.approval_status === 'approved' && !!codeopRec.value.last_reviewed);
  r = await fbGet({ view: 'code-batch', batch: 'E-02' });
  const e02b = r.body.batches.find(b => b.batch_id === 'E-02');
  t('T-20 decided row leaves قيد التأكيد', e02b.rows.find(x => x.code_id === row0.code_id).approval_status === 'approved');
  t('T-21 undecided rows stay pending (no implicit approval)', e02b.decided === 1 && e02b.pending === 24, JSON.stringify({ d: e02b.decided, p: e02b.pending }));
  /* link product + stale rule (T-23/T-24) */
  const ardyRow = 'code:we-ardy-home:0';
  r = await fb({ op: 'code-decide', decisions: [{ code_id: ardyRow, decision: 'approve', operation: 'other', evidence_type: 'company_data' }] }, AT);
  t('code approve ardy row ok', r.statusCode === 200);
  r = await factPost({ key: 'code:we-ardy-home:0:value', value: '112', why: 'تعديل قيمة كود للاختبار' });
  t('code value edit via fact path ok', r.statusCode === 200, JSON.stringify(r.body).slice(0, 200));
  r = await fbGet({ view: 'code-batch', batch: 'E-02' });
  const ardyView = r.body.batches.find(b => b.batch_id === 'E-02').rows.find(x => x.code_id === ardyRow);
  t('T-24 edited code value returns row to قيد التأكيد (stale)', ardyView.approval_status === 'قيد التأكيد' && ardyView.stale_code_value === true, JSON.stringify(ardyView));
  await factPost({ action: 'archive', key: 'code:we-ardy-home:0:value', why: 'استعادة بعد الاختبار' });

  /* ===== impact snapshots (F10) ===== */
  r = await fb({ op: 'impact-snapshot', snapshot: { snapshot_id: 'snap-bad', taken_at: '2026-12-10T00:00:00Z', kb_version: 'x', benchmark_version: '4.0', scope: 'feedback', layers: { intent: { num: 5 } } } }, AT);
  t('bad snapshot (missing denominator) -> 400 bad_snapshot', r.statusCode === 400 && r.body.reason === 'bad_snapshot');
  r = await fb({ op: 'impact-snapshot', snapshot: { snapshot_id: 'snap-1', taken_at: '2026-12-10T01:00:00Z', kb_version: kbv0, benchmark_version: '4.0', scope: 'feedback-cases', layers: { intent: { num: 8, den: 10 }, numeric: { num: 5, den: 10 } }, flipped: [] } }, AT);
  t('impact snapshot 1 stored', r.statusCode === 200);
  r = await fb({ op: 'impact-snapshot', snapshot: { snapshot_id: 'snap-2', taken_at: '2026-12-10T02:00:00Z', kb_version: await factstore.kbVersion(), benchmark_version: '4.0', scope: 'feedback-cases', layers: { intent: { num: 9, den: 10 }, numeric: { num: 7, den: 10 } }, flipped: [{ case_id: bm2, from: 'fail', to: 'pass' }] } }, AT);
  t('impact snapshot 2 stored', r.statusCode === 200);
  r = await fbGet({ view: 'impact' });
  t('impact view: snapshots + per-layer delta with denominators', r.body.snapshots.length === 2 && r.body.delta_vs_prev.numeric.from.den === 10 && r.body.delta_vs_prev.numeric.delta_pp === 20, JSON.stringify(r.body.delta_vs_prev));
  t('impact view: open_by_layer distribution', r.body.open_by_layer && 'numeric_code' in r.body.open_by_layer);
  r = await fbGet({ view: 'trace', id: id2 });
  t('flipped case linked to snapshot via impact_refs', (r.body.feedback.impact_refs || []).some(x => x.snapshot_id === 'snap-2'));

  /* ===== T-30: export-time PII re-redaction ===== */
  const builtLegacy = fo._buildTestCase({ id: 'fb-legacy9999', question: 'رقمي 0101 234 5678 سعر جولد 600؟' }, { inc: ['751.86'] });
  t('T-30 buildTestCase re-redacts at export', builtLegacy.gold_case.q.indexOf('0101') === -1);
  const builtBm = fo._buildBenchmarkCase({ id: 'fb-legacy9999', question: 'رقمي 0101 234 5678 سعر جولد 600؟', answer_excerpt: 'x', failure_layer: 'numeric_code' }, { expected_query: fo._deriveBenchQuery({ question: 'سعر جولد 600' }), expected_answer: { type: 'product', product_ids: [], numbers: [], codes: [], must_include: [], must_not_include: [] } }, 'BM-FBK-9999', 'kb-test');
  t('T-30 benchmark turns re-redacted at export', builtBm.benchmark_case.turns[0].indexOf('0101') === -1 && builtBm.benchmark_case.turns[0].indexOf('[رقم محذوف]') !== -1);

  /* ===== T-33: provenance scrub on admin payloads ===== */
  r = await fbGet({ view: 'trace', id: id1 });
  const traceJson = JSON.stringify({ s: r.body.server_trace, c: r.body.current_values, f: r.body.feedback.selection_trace });
  t('T-33 no internal file/page provenance in trace payload', !/merged-v4|\.pdf|source_page|صفحة\s*\d/.test(traceJson), traceJson.slice(0, 200));
  r = await fbGet({ view: 'code-batch', batch: 'E-02' });
  const codeJson = JSON.stringify(r.body);
  t('T-33 no internal provenance in code payload (source = type+date only)', !/merged-v4|kb:merged|R-LEX|source_page/.test(codeJson) && codeJson.indexOf('بيانات الشركة') !== -1);

  /* ===== T-34: audit trail for every Phase-T op ===== */
  const entries = await audit.read(500);
  ['feedback_trace_view', 'feedback_confirm', 'feedback_export_case', 'feedback_correct_link', 'feedback_approve_fact', 'feedback_rerun', 'feedback_code_decision', 'feedback_impact_snapshot', 'feedback_resolve'].forEach(a => {
    t('T-34 audit has ' + a, entries.some(e => e.action === a));
  });
  t('T-34 audit entries carry kb_version', entries.filter(e => e.action === 'feedback_correct_link').every(e => !!(e.detail && e.detail.kb_version) || !!e.kb_version || JSON.stringify(e).indexOf('kb_version') !== -1));

  /* ===== function budget: ≤11 serverless functions ===== */
  const fnFiles = fs.readdirSync(API).filter(f => f.endsWith('.js') && !f.startsWith('_'));
  t('function budget ≤11 (no new api files)', fnFiles.length <= 11, fnFiles.join(','));

  /* ===== KB data file untouched ===== */
  const crypto = require('crypto');
  const sha = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'))).digest('hex');
  t('data/merged-v4.json SHA unchanged', sha === '48efd8318ffe2d30824f9b320cb1f00f0250b4ddd67d0db0edce3e712df125d8', sha);

  console.log('admin-loop-test: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('admin-loop-test crashed:', e); process.exit(1); });
