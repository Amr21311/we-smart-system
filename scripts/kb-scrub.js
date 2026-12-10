/* WE Smart 3.0 Phase 2 — employee-payload provenance scrub (closes L1).
   The employee KB payload must carry ZERO internal provenance: no
   source_page/source_pages/source_ref/source_notes keys, no PDF page
   references, no internal file names, no billing_basis/confidence
   internals. Admin-only metadata lives in api/_kb-metadata.json (served
   only by the admin-gated /api/kb-meta) and data/kb-metadata.json.
   scrubKb() transforms the merged-v4 base into the employee base:
   - strips provenance keys recursively,
   - reduces meta to employee-safe fields,
   - replaces conflicts with the registry employee projection,
   - bakes the stored billing_group onto every package/device.
   leakCheck() FAILS (throws) when a provenance marker survives — wired
   into scripts/build.js so a leak can never ship silently. */
'use strict';

var STRIP_KEYS = {
  source_page: 1, source_pages: 1, source_ref: 1,
  /* source_notes are employee-facing warnings («أكّد من السيستم الحي»),
     provenance-safe by wording — editability audit (2026-12-10) restored
     them to the payload so employees see them and Amr can audit/edit them */
  billing_basis: 1, confidence: 1, source_type: 1,
  last_reviewed: 1, approval_status: 1, valid_from: 1, valid_to: 1,
  fact_type: 1, duplicate_of: 1, confirmation_status: 1, conflict_ids: 1
};

function stripDeep(node) {
  if (Array.isArray(node)) { node.forEach(stripDeep); return; }
  if (!node || typeof node !== 'object') return;
  Object.keys(node).forEach(function (k) {
    if (STRIP_KEYS[k]) { delete node[k]; return; }
    if (k === 'pages' && Array.isArray(node[k])) {
      /* page arrays are PDF page references (provenance); the forms UI
         only displays the page COUNT — keep the count, drop the refs */
      if (typeof node.id === 'string' && node.id.indexOf('form-') === 0) node[k] = node[k].length;
      else delete node[k];
      return;
    }
    stripDeep(node[k]);
  });
}

/* opts: {billingByPkg, categoryByPkg, systemCategories, conflicts} */
function scrubKb(K, opts) {
  opts = opts || {};
  var out = JSON.parse(JSON.stringify(K));
  stripDeep(out);
  /* meta: employee-safe fields only (internal build notes stay out) */
  var meta = out.meta || {};
  out.meta = {
    title: meta.title || '',
    source: meta.source || '',
    source_note: meta.source_note || '',
    vat_rate: meta.vat_rate != null ? meta.vat_rate : 0.14
  };
  /* conflicts: registry employee projection (no pages, no internal values) */
  if (Array.isArray(opts.conflicts)) out.conflicts = JSON.parse(JSON.stringify(opts.conflicts));
  /* bake stored billing_group (M1) + Phase 5 taxonomy/review date */
  var billing = opts.billingByPkg || {}; var cats = opts.categoryByPkg || {}; var sysCats = opts.systemCategories || {};
  var uncertain = opts.uncertainByPkg || {};
  (out.systems || []).forEach(function (s) {
    if (sysCats[s.id]) { s.kb_category = sysCats[s.id].kb_category; s.reviewed_at = sysCats[s.id].reviewed_at; }
    (s.packages || []).concat(s.devices || []).forEach(function (p) {
      if (billing[p.id]) p.billing_group = billing[p.id];
      /* classification-confidence flag (not provenance): Amr's billing
         review list + assistant uncertain-exclusion read it client-side */
      if (uncertain[p.id]) p.billing_uncertain = true; else delete p.billing_uncertain;
      if (cats[p.id]) { p.kb_category = cats[p.id].kb_category; p.kb_tags = cats[p.id].kb_tags; p.reviewed_at = cats[p.id].reviewed_at; }
    });
    ['fees','codes','procedures'].forEach(function (k) { (s[k] || []).forEach(function (x) { if (x && typeof x === 'object') x.reviewed_at = s.reviewed_at || '2026-12-05'; }); });
  });
  ['fees','codes','procedures'].forEach(function (k) { ((out.general || {})[k] || []).forEach(function (x) { if (x && typeof x === 'object') x.reviewed_at = '2026-12-05'; }); });
  return out;
}

/* Provenance markers that must never appear in an employee-facing payload.
   Text markers are deliberately precise (page-number references, internal
   file names) so legitimate employee text («صفحة النظام», form .pdf file
   names, form page counts) never false-positives. */
var TEXT_MARKERS = [
  { re: /"source_page"\s*:/, label: 'source_page key' },
  { re: /"source_pages"\s*:/, label: 'source_pages key' },
  { re: /"source_ref"\s*:/, label: 'source_ref key' },
  { re: /"billing_basis"\s*:/, label: 'billing_basis key' },
  { re: /"confidence"\s*:/, label: 'confidence key' },
  { re: /"pages"\s*:\s*\[/, label: 'conflict pages array' },
  { re: /صفحة\s*\d/, label: 'Arabic page-number reference' },
  { re: /صفحات\s*\d/, label: 'Arabic pages-number reference' },
  { re: /All In One/, label: 'source PDF name All In One' },
  { re: /merged-v4/, label: 'internal file name merged-v4' },
  { re: /kb-metadata/, label: 'internal file name kb-metadata' },
  { re: /conflict-registry/, label: 'internal file name conflict-registry' },
  { re: /knowledge\.json/, label: 'internal file name knowledge.json' }
];

/* Returns an array of marker labels found in `text` (empty = clean). */
function findLeaks(text) {
  var s = String(text == null ? '' : text);
  var hits = [];
  TEXT_MARKERS.forEach(function (m) { if (m.re.test(s)) hits.push(m.label); });
  return hits;
}

/* Throws when provenance markers are present. Used by the build so a leak
   fails the build instead of shipping. */
function leakCheck(text, label) {
  var hits = findLeaks(text);
  if (hits.length) {
    throw new Error('PROVENANCE LEAK in ' + (label || 'employee payload') + ': ' + hits.join(', ') +
      ' — employee payloads must carry zero internal provenance (source/page/confidence). Fix the scrub before shipping.');
  }
  return true;
}

module.exports = { scrubKb: scrubKb, leakCheck: leakCheck, findLeaks: findLeaks, STRIP_KEYS: STRIP_KEYS, TEXT_MARKERS: TEXT_MARKERS };
