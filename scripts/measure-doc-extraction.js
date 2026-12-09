#!/usr/bin/env node
/* Phase 3 measurement: run js/doccore.js over real-PDF geometry and
   score it against the current KB.
   Usage: node scripts/measure-doc-extraction.js /tmp/all-in-one-geometry.json [out.json]
   Metrics:
   - coverage per page status (no page silently skipped)
   - agreement: targeted candidates whose value equals the current KB
     value (duplicate) vs disagrees (conflict). Conflicts mix genuine
     source-vs-KB disagreements with extraction errors; the dump lists
     them for manual classification.
   - recall: KB metadata facts sourced from this PDF (price/quota/code)
     that the engine reproduces with the same target+value. */
'use strict';
const fs = require('fs');
const path = require('path');
const Core = require(path.join(__dirname, '..', 'vercel-site', 'js', 'doccore.js'));
const kb = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'merged-v4.json'), 'utf8'));
const meta = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'kb-metadata.json'), 'utf8'));

const fixturePath = process.argv[2] || '/tmp/all-in-one-geometry.json';
const outPath = process.argv[3] || '/tmp/doc-measure-out.json';
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));

const t0 = Date.now();
const out = Core.analyzeGeometryPages(fixture.pages, kb, { documentId: 'measure', fileName: 'All_In_One_7-11-2026.pdf' });
const elapsed = Date.now() - t0;

const coverage = {};
out.coverage.forEach(function (c) { coverage[c.status] = (coverage[c.status] || 0) + 1; });
const summary = Core.summarizeCandidates(out.candidates);

/* agreement per type */
const byType = {};
out.candidates.forEach(function (c) {
  if (!c.target_key) return;
  const t = byType[c.type] || (byType[c.type] = { targeted: 0, duplicate: 0, conflict: 0, new: 0 });
  t.targeted++;
  if (c.comparison === 'duplicate') t.duplicate++;
  else if (c.comparison === 'conflict') t.conflict++;
  else if (c.comparison === 'new') t.new++;
});
Object.keys(byType).forEach(function (t) {
  const d = byType[t];
  d.agreement = (d.duplicate + d.conflict) ? Math.round(d.duplicate / (d.duplicate + d.conflict) * 1000) / 10 : null;
});

/* recall vs KB metadata pdf facts */
const candByTargetValue = {};
out.candidates.forEach(function (c) {
  if (!c.target_key) return;
  candByTargetValue[c.target_key + '|' + String(c.value)] = 1;
});
function metaTarget(f) {
  if (f.entity_type !== 'package') return null;
  return 'pkg:' + f.entity_id + ':' + f.field;
}
const recall = {};
let recallHit = 0, recallTotal = 0;
(meta.facts || []).forEach(function (f) {
  if (f.source_type !== 'pdf') return;
  if (['price_incl', 'price_excl', 'quota_total_gb', 'code'].indexOf(f.field) === -1) return;
  const target = metaTarget(f);
  if (!target) return;
  const cur = Core.currentValueFor(kb, target);
  if (cur == null) return;
  const kind = f.field === 'code' ? 'code' : (f.field.indexOf('quota') === 0 ? 'quota' : 'price');
  const r = recall[kind] || (recall[kind] = { hit: 0, total: 0 });
  r.total++; recallTotal++;
  /* quota_total_gb may be extracted as quota_gb etc: accept any quota field hit on same package+value */
  let hit = !!candByTargetValue[target + '|' + String(cur)];
  if (!hit && kind === 'quota') {
    hit = out.candidates.some(function (c) { return c.package_id === f.entity_id && c.type === 'quota' && Core.valuesEqual(c.value, cur); });
  }
  if (!hit && kind === 'code') {
    hit = out.candidates.some(function (c) { return c.type === 'code' && String(c.value) === String(cur); });
  }
  if (hit) { r.hit++; recallHit++; }
});
Object.keys(recall).forEach(function (k) { recall[k].pct = Math.round(recall[k].hit / recall[k].total * 1000) / 10; });

const conflicts = out.candidates.filter(function (c) { return c.comparison === 'conflict'; }).map(function (c) {
  return {
    type: c.type, target: c.target_key, extracted: c.value, current: c.current_value,
    confidence: c.confidence, page: c.provenance.page, label: c.field_label,
    row: (c.provenance.row_context || []).join(' | '), cell: c.provenance.cell_text
  };
});

const report = {
  elapsed_ms: elapsed,
  pages: fixture.pages.length,
  coverage: coverage,
  scanned_pages: out.coverage.filter(function (c) { return c.status === 'scanned'; }).map(function (c) { return c.page; }),
  summary: summary,
  agreement_by_type: byType,
  recall: recall,
  recall_overall: { hit: recallHit, total: recallTotal, pct: recallTotal ? Math.round(recallHit / recallTotal * 1000) / 10 : null },
  conflicts: conflicts
};
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  elapsed_ms: elapsed, pages: report.pages, coverage: coverage,
  scanned_pages: report.scanned_pages, summary: summary,
  agreement_by_type: byType, recall: recall, recall_overall: report.recall_overall,
  conflicts_count: conflicts.length
}, null, 2));
