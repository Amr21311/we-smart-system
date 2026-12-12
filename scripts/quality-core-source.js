/* AI 5.0-7 Quality & Learning Center — canonical core.
   Single source copied byte-identically to the browser
   (js/quality-core.js, admin-lazy bundle only) and the server
   (api/_quality-core.js) by scripts/build.js, so metric math and
   error-record validation can never drift between copies.
   Pure + deterministic: no I/O, no knowledge access, no write path
   of any kind. The Quality Center measures and queues; it NEVER
   edits official knowledge — a confirmed error becomes a permanent
   test case for human approval, nothing more. */
(function (root) {
  'use strict';

  /* The 12 brief metrics, each measured independently with its own
     numerator/denominator — never collapsed into one aggregate. */
  var METRIC_DEFS = [
    { id: 'intent', label_ar: 'دقة فهم النية', source_ar: 'حالات التطوير المقاسة — طبقة النية' },
    { id: 'entity', label_ar: 'دقة الكيانات', source_ar: 'حالات التطوير المقاسة — كل خانات الكيان' },
    { id: 'retrieval_recall3', label_ar: 'استرجاع ضمن أول 3', source_ar: 'حالات التطوير المقاسة — Recall@3' },
    { id: 'answer', label_ar: 'دقة الإجابة', source_ar: 'حالات التطوير المقاسة — طبقة الإجابة' },
    { id: 'numeric', label_ar: 'دقة الأرقام', source_ar: 'حالات التطوير المقاسة — الأرقام لكل حالة' },
    { id: 'groundedness', label_ar: 'التأريض بالمصادر', source_ar: 'حالات التطوير المقاسة — لا رقم بلا مصدر' },
    { id: 'abstention', label_ar: 'صحة الامتناع', source_ar: 'امتناع صحيح + عدم امتناع صحيح ÷ الكل' },
    { id: 'gf_guard', label_ar: 'حارس الأنظمة الموقوفة', source_ar: 'حالات الأنظمة الموقوفة — لا بيع ولا ترحيل لها' },
    { id: 'budget_honesty', label_ar: 'صدق الميزانية', source_ar: 'حالات الميزانية — لا تجاوز غير مُعلن' },
    { id: 'context_followup', label_ar: 'متابعة السياق', source_ar: 'محادثات متعددة الأدوار — صحة إجابة المتابعة' },
    { id: 'franco', label_ar: 'دقة الفرانكو', source_ar: 'أسئلة فرانكو (حروف لاتينية) — صحة الإجابة' },
    { id: 'latency', label_ar: 'زمن الاستجابة', source_ar: 'أساس مثبت لزمن المساعد p50/p95 بالملي ثانية — يعاد قياسه في كل بوابة جودة' }
  ];

  function ratio(x) {
    if (!x || !(x.den > 0)) return { num: 0, den: 0, pct: null };
    return { num: x.num, den: x.den, pct: Math.round((x.num / x.den) * 10000) / 100 };
  }
  function metric(def, r, detail) {
    return { id: def.id, label_ar: def.label_ar, source_ar: def.source_ar,
      num: r.num, den: r.den, pct: r.pct, detail: detail || null };
  }

  /* input: { tuning:{intent,entity_all_slots,retrieval_recall3,answer,
       numeric_case,grounded,correct_abstention,false_abstention},
       slices:{gf_guard,budget_honesty,context_followup,franco},
       latency:{p50_ms,p95_ms,n} } — every leaf {num,den}. */
  function computeMetrics(input) {
    input = input || {};
    var t = input.tuning || {}, s = input.slices || {}, lat = input.latency || {};
    var byId = {};
    METRIC_DEFS.forEach(function (d) { byId[d.id] = d; });
    var ca = t.correct_abstention || { num: 0, den: 0 };
    var fa = t.false_abstention || { num: 0, den: 0 };
    var abst = ratio({ num: ca.num + (fa.den - fa.num), den: ca.den + fa.den });
    /* Sub-metric detail is part of the metric, never hidden behind
       the headline: entity per-slot (weakest slot visible) and
       numeric per-number + code accuracy ride along when measured. */
    var entityDetail = null;
    if (t.entity_slots) {
      entityDetail = { slots: {} };
      Object.keys(t.entity_slots).forEach(function (k) { entityDetail.slots[k] = ratio(t.entity_slots[k]); });
    }
    var numericDetail = null;
    if (t.numeric_number || t.code) {
      numericDetail = {};
      if (t.numeric_number) numericDetail.per_number = ratio(t.numeric_number);
      if (t.code) numericDetail.code = ratio(t.code);
    }
    var out = [
      metric(byId.intent, ratio(t.intent)),
      metric(byId.entity, ratio(t.entity_all_slots), entityDetail),
      metric(byId.retrieval_recall3, ratio(t.retrieval_recall3)),
      metric(byId.answer, ratio(t.answer)),
      metric(byId.numeric, ratio(t.numeric_case), numericDetail),
      metric(byId.groundedness, ratio(t.grounded)),
      metric(byId.abstention, abst, { correct_abstention: ratio(ca), false_abstention: ratio(fa) }),
      metric(byId.gf_guard, ratio(s.gf_guard), s.gf_guard && s.gf_guard.detail ? s.gf_guard.detail : null),
      metric(byId.budget_honesty, ratio(s.budget_honesty), s.budget_honesty && s.budget_honesty.detail ? s.budget_honesty.detail : null),
      metric(byId.context_followup, ratio(s.context_followup), s.context_followup && s.context_followup.detail ? s.context_followup.detail : null),
      metric(byId.franco, ratio(s.franco), s.franco && s.franco.detail ? s.franco.detail : null)
    ];
    out.push({ id: 'latency', label_ar: byId.latency.label_ar, source_ar: byId.latency.source_ar,
      num: null, den: lat.n || 0, pct: null,
      p50_ms: lat.p50_ms != null ? lat.p50_ms : null,
      p95_ms: lat.p95_ms != null ? lat.p95_ms : null, detail: null });
    return out;
  }

  /* Regression guard convention (documented in the 5.0-7 report):
     any accuracy metric whose ratio falls below its pinned baseline
     is a HARD drop (gate fails via tests/quality-center-test.js);
     latency p95 above 1.2x baseline is a loud WARNING (the existing
     benchmark-test latency convention), never silent. */
  /* Denominator integrity (adversarial review 2026-12-12): the guard
     iterates the PINNED baselines, so a metric that is missing,
     zeroed, denominator-shrunk, or inflated (num>den) is a HARD
     drop — shrinking the case set can never manufacture a pass.
     Latency warns on missing p50/p95, >1.2x on either, or a shrunk
     sample; silence is never an option. */
  function compareBaselines(metrics, baselines) {
    var drops = [], warnings = [];
    var byId = {};
    (metrics || []).forEach(function (m) { if (m && m.id) byId[m.id] = m; });
    Object.keys(baselines || {}).forEach(function (id) {
      var b = baselines[id], m = byId[id];
      if (id === 'latency') {
        if (!m) { warnings.push({ id: id, reason: 'missing' }); return; }
        if (b.p95_ms != null && (m.p95_ms == null || m.p95_ms > b.p95_ms * 1.2)) {
          warnings.push({ id: id, reason: m.p95_ms == null ? 'p95_missing' : 'p95_slow',
            from_p95_ms: b.p95_ms, to_p95_ms: m.p95_ms != null ? m.p95_ms : null });
        }
        if (b.p50_ms != null && (m.p50_ms == null || m.p50_ms > b.p50_ms * 1.2)) {
          warnings.push({ id: id, reason: m.p50_ms == null ? 'p50_missing' : 'p50_slow',
            from_p50_ms: b.p50_ms, to_p50_ms: m.p50_ms != null ? m.p50_ms : null });
        }
        if (b.n > 0 && !(m.den >= b.n)) {
          warnings.push({ id: id, reason: 'sample_shrink', from_n: b.n, to_n: m.den || 0 });
        }
        return;
      }
      if (!m) {
        drops.push({ id: id, reason: 'missing', from: { num: b.num, den: b.den }, to: null });
        return;
      }
      if (!(m.den > 0) || m.num == null || m.num < 0 || m.num > m.den) {
        drops.push({ id: id, reason: 'invalid', from: { num: b.num, den: b.den },
          to: { num: m.num != null ? m.num : null, den: m.den || 0 } });
        return;
      }
      if (b.den > 0 && m.den < b.den) {
        drops.push({ id: id, reason: 'denominator_shrink',
          from: { num: b.num, den: b.den }, to: { num: m.num, den: m.den } });
        return;
      }
      if (b.den > 0 && (m.num / m.den) < (b.num / b.den) - 1e-9) {
        drops.push({ id: id, reason: 'ratio_drop', from: { num: b.num, den: b.den }, to: { num: m.num, den: m.den } });
      }
    });
    return { drops: drops, warnings: warnings };
  }

  /* Structured error log — exactly 9 fields (5.0-7 brief). Extra
     bookkeeping (feedback link, history, test-case id) rides along
     outside the 9 and never replaces one. */
  var ERROR_FIELDS = ['id', 'timestamp', 'phrasing', 'conversation_shape',
    'expected', 'actual', 'root_cause', 'layer', 'status'];
  var ERROR_STATUSES = ['review', 'confirmed', 'rejected', 'approved', 'resolved'];
  var ERROR_LAYERS = ['intent', 'entity', 'retrieval', 'ranking_metric',
    'context', 'answer', 'numeric_code', 'abstention', 'unclassified'];
  var CONVERSATION_SHAPES = ['single_turn', 'multi_turn', 'unknown'];

  function validateErrorRecord(rec) {
    var errors = [];
    if (!rec || typeof rec !== 'object') return { ok: false, errors: ['not_an_object'] };
    ERROR_FIELDS.forEach(function (f) {
      if (!(f in rec) || rec[f] === undefined || rec[f] === null) errors.push('missing:' + f);
    });
    if (errors.length) return { ok: false, errors: errors };
    if (typeof rec.id !== 'string' || !rec.id) errors.push('bad:id');
    if (typeof rec.timestamp !== 'string' || isNaN(Date.parse(rec.timestamp))) errors.push('bad:timestamp');
    if (typeof rec.phrasing !== 'string' || !rec.phrasing.trim()) errors.push('bad:phrasing');
    if (CONVERSATION_SHAPES.indexOf(rec.conversation_shape) === -1) errors.push('bad:conversation_shape');
    ['expected', 'actual', 'root_cause'].forEach(function (f) {
      if (typeof rec[f] !== 'string') errors.push('bad:' + f);
    });
    if (ERROR_LAYERS.indexOf(rec.layer) === -1) errors.push('bad:layer');
    if (ERROR_STATUSES.indexOf(rec.status) === -1) errors.push('bad:status');
    return { ok: errors.length === 0, errors: errors };
  }

  var api = {
    METRIC_DEFS: METRIC_DEFS, computeMetrics: computeMetrics,
    compareBaselines: compareBaselines,
    ERROR_FIELDS: ERROR_FIELDS, ERROR_STATUSES: ERROR_STATUSES,
    ERROR_LAYERS: ERROR_LAYERS, CONVERSATION_SHAPES: CONVERSATION_SHAPES,
    validateErrorRecord: validateErrorRecord
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WEQualityCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
