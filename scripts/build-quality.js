/* AI 5.0-7 Quality & Learning Center — deterministic snapshot builder.
   Derives vercel-site/api/_quality.json (server-only, admin surface)
   from EXISTING measurement artifacts — it never re-runs or re-tunes
   anything and never touches the frozen measurement set:
     - tests/benchmark-4.0/reports/benchmark-run.json
       tuning_metrics (Development cases only, overlap-excluded by the
       benchmark runner) + per-case records for slice metrics and
       failing-case drill-down. Slice denominators are documented in
       the 5.0-7 report; every metric keeps its own num/den.
     - tests/benchmark-results.json pinned latency baselines
       (assistant p50/p95; gate benchmark-test re-measures every gate).
     - data/quality-baselines.json pinned phase/suite baselines
       (trend + regression guard; this builder never rewrites it).
   Output carries source TYPE + last-review date only — no file paths,
   no provenance, no customer data (phrasings are Development cases,
   PII-scrubbed again here before shipping). */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const QC = require('./quality-core-source');
const { redactPii } = require('../vercel-site/api/_healthstore');

function readJson(p) { return JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8')); }

function latencySampleSize() {
  /* replicate tests/benchmark-test.js question-set selection exactly */
  const GS = readJson('tests/gold-standard.json');
  const BUCKETS = { price: [], budget: [], compare: [], code: [], procedure: [], abstain: [] };
  for (const c of GS.cases) {
    if (!c.q || c.seq || (c.setup && c.setup.length)) continue;
    const e = c.expect || {};
    if (e.abstain) BUCKETS.abstain.push(c);
    else if (e.intent === 'compare') BUCKETS.compare.push(c);
    else if (e.intent === 'code') BUCKETS.code.push(c);
    else if (e.intent === 'procedure' || e.intent === 'fee') BUCKETS.procedure.push(c);
    else if (e.intent === 'budget' || e.intent === 'cheapest') BUCKETS.budget.push(c);
    else if (e.intent === 'price') BUCKETS.price.push(c);
  }
  return Object.keys(BUCKETS).reduce((a, k) => a + Math.min(12, BUCKETS[k].length), 0);
}

function buildQualitySnapshot() {
  const report = readJson('tests/benchmark-4.0/reports/benchmark-run.json');
  const dev = readJson('tests/benchmark-4.0/benchmark-dev.json');
  const benchResults = readJson('tests/benchmark-results.json');
  const pinned = readJson('data/quality-baselines.json');
  const byId = {};
  dev.cases.forEach(c => { byId[c.id] = c; });
  /* Development tuning subset only — overlap-flagged records are
     excluded exactly as the benchmark runner excludes them from
     tuning_metrics; nothing from the frozen set is read or shown. */
  const tun = report.records.filter(r => !r.holdout_overlap);
  if (tun.length !== report.tuning_metrics.n) {
    throw new Error('quality: tuning record count ' + tun.length + ' != tuning_metrics.n ' + report.tuning_metrics.n);
  }
  const isGf = c => !!c.expected_answer.successor_system_id || /^(gf_|sales_gf)/.test(c.expected_answer.subtype || '');
  const isBudget = c => (c.expected_query.scope && c.expected_query.scope.budget_max_egp != null) ||
    (c.tags || []).some(t => /budget/.test(t));
  const isContext = c => c.turns.length > 1;
  const isFranco = c => /[a-z]{3}/i.test(c.turns.join(' ')) && !/[؀-ۿ]/.test(c.turns.join(' '));
  function slice(pred, okFn) {
    const s = tun.filter(r => pred(byId[r.id]));
    return { num: s.filter(okFn).length, den: s.length,
      detail: { answer_ok: { num: s.filter(r => r.answer_ok).length, den: s.length },
        strict_pass: { num: s.filter(r => r.pass).length, den: s.length } },
      records: s };
  }
  const gf = slice(isGf, r => r.must_not_ok);
  const budget = slice(isBudget, r => r.must_not_ok);
  const context = slice(isContext, r => r.answer_ok);
  const franco = slice(isFranco, r => r.answer_ok);
  const latBase = benchResults.baselines || {};
  const metrics = QC.computeMetrics({
    tuning: report.tuning_metrics,
    slices: { gf_guard: gf, budget_honesty: budget, context_followup: context, franco: franco },
    latency: {
      p50_ms: latBase['assistant.p50_ms'] && latBase['assistant.p50_ms'].value,
      p95_ms: latBase['assistant.p95_ms'] && latBase['assistant.p95_ms'].value,
      n: latencySampleSize()
    }
  });
  /* failing-case drill-down (Development only, capped, scrubbed) */
  const failPred = {
    intent: r => r.intent_scored && r.slots && r.slots.intent === false,
    entity: r => r.layer_pass && r.layer_pass.entity === false,
    retrieval_recall3: r => r.recall3 === false,
    answer: r => !r.answer_ok,
    numeric: r => r.num_results.length > 0 && !r.numeric_ok,
    groundedness: r => !r.grounded_ok,
    abstention: r => !r.abstention_ok,
    /* drill-down counts wrong ANSWERS too, not only guard
       violations — a 100% honesty headline must not show 0 failing
       while most answers in the slice are wrong. */
    gf_guard: r => isGf(byId[r.id]) && (!r.must_not_ok || !r.answer_ok),
    budget_honesty: r => isBudget(byId[r.id]) && (!r.must_not_ok || !r.answer_ok),
    context_followup: r => isContext(byId[r.id]) && !r.answer_ok,
    franco: r => isFranco(byId[r.id]) && !r.answer_ok,
    latency: () => false
  };
  metrics.forEach(m => {
    m.failing_cases = tun.filter(failPred[m.id]).slice(0, 25).map(r => ({
      id: r.id,
      phrasing: redactPii(r.turns.join(' ← ')).text.slice(0, 240),
      expected_type: r.expected_type,
      attribution: r.attribution || null
    }));
    m.failing_total = tun.filter(failPred[m.id]).length;
  });
  const snapshot = {
    schema: 'we-quality-snapshot/1',
    generated_at: report.generated_at,
    source_type_ar: 'قياس حالات تطوير موثقة + نتائج بوابات الجودة',
    last_reviewed: String(report.generated_at).slice(0, 10),
    benchmark_pass: report.tuning_metrics.pass,
    metrics: metrics,
    trend: pinned.phase_baselines,
    suites: pinned.suites
  };
  const outPath = path.join(ROOT, 'vercel-site/api/_quality.json');
  fs.writeFileSync(outPath, JSON.stringify(snapshot, null, 1), 'utf8');
  return { metrics: metrics.length, tuning: tun.length,
    benchmark_pass: snapshot.benchmark_pass, bytes: fs.statSync(outPath).size };
}

if (require.main === module) {
  const r = buildQualitySnapshot();
  console.log('quality snapshot: ' + r.metrics + ' metrics, tuning n=' + r.tuning +
    ', benchmark ' + r.benchmark_pass.num + '/' + r.benchmark_pass.den + ' (' + r.benchmark_pass.pct + '%), ' + r.bytes + ' bytes');
}
module.exports = { buildQualitySnapshot };
