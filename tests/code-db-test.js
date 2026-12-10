/* code-db-test (AI CORE 4.0 Phase هـ — Code Intelligence DB data layer):
   parity vs phase-e-design/code-inventory.json (456 rows, 262
   confirmed-from-text / 194 قيد التأكيد, per-operation counts, per-row
   operation/candidates/confidence/evidence), mirror merge (192 aliases,
   264 entities, no duplicate entities, every retrieval id accounted for
   exactly once), product links (47 unique / 8 multi-candidate), Nitro X
   conflict (both codes, no silent preference), GF 51 reference-only with
   successors, RCA-08 renewal-without-service payload, review batches
   T0-T3, a generated ≥60-question set with Unconfirmed-as-Fact Rate == 0
   and the verbatim code-exists guard, merged-v4 SHA unchanged, and
   generator determinism (in-memory rebuild == emitted files). */
'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra ? '— ' + extra : ''); } }

const gen = require(path.join(ROOT, 'scripts', 'build-code-db.js'));
const core = require(path.join(ROOT, 'scripts', 'code-db-core-source.js'));
const mergedRaw = fs.readFileSync(path.join(ROOT, 'data', 'merged-v4.json'));
const mergedSha = crypto.createHash('sha256').update(mergedRaw).digest('hex');
const K = JSON.parse(mergedRaw.toString('utf8'));
const db = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'code-db.json'), 'utf8'));
const apiDbText = fs.readFileSync(path.join(ROOT, 'vercel-site', 'api', '_code-db.json'), 'utf8');
const batches = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'code-review-batches.json'), 'utf8'));
const cdb = core.create(db);
const entities = db.entities;
const byId = {};
entities.forEach(e => { byId[e.code_id] = e; });

/* ---------- merged-v4 untouched ---------- */
t('code-db meta source_sha256 == merged-v4 sha256', db.meta.source_sha256 === mergedSha);
const baselinePath = [path.join(ROOT, '..', 'baseline-sha256.txt'), path.join(ROOT, '.brief-staging', 'ai-core-4.0', 'baseline-sha256.txt')].find(p => fs.existsSync(p)) || path.join(ROOT, '..', 'baseline-sha256.txt');
if (fs.existsSync(baselinePath)) {
  const line = fs.readFileSync(baselinePath, 'utf8').split('\n').find(l => l.includes('data/merged-v4.json'));
  t('merged-v4 SHA unchanged vs baseline-sha256.txt', !!line && line.trim().startsWith(mergedSha), line);
} else {
  t('merged-v4 SHA unchanged vs baseline-sha256.txt', false, 'baseline file missing');
}

/* ---------- row parity vs inventory ---------- */
const rows = gen.collectRows(K);
const parity = gen.rowParity(rows);
t('parity total rows 456', parity.total_rows === 456, String(parity.total_rows));
t('parity system 254 / general 202', parity.system_rows === 254 && parity.general_rows === 202);
t('parity 262 confirmed-from-text / 194 قيد التأكيد', parity.confirmed_from_text === 262 && parity.qayd_altaqid === 194, parity.confirmed_from_text + '/' + parity.qayd_altaqid);
const EXPECT_OPS = { activation: 85, cancellation: 35, renewal: 18, inquiry: 63, modification: 16, migration: 0, other: 93, unclassified: 146 };
Object.keys(EXPECT_OPS).forEach(op => t('parity op ' + op + ' = ' + EXPECT_OPS[op], parity.by_operation[op] === EXPECT_OPS[op], String(parity.by_operation[op])));
t('db meta row_parity matches recomputed parity', JSON.stringify(db.meta.row_parity) === JSON.stringify(parity));

const invPath = [path.join(ROOT, '..', 'phase-e-design', 'code-inventory.json'), path.join(ROOT, '.brief-staging', 'ai-core-4.0', 'phase-e-design', 'code-inventory.json')].find(p => fs.existsSync(p)) || path.join(ROOT, '..', 'phase-e-design', 'code-inventory.json');
t('code-inventory.json present for per-row parity', fs.existsSync(invPath));
if (fs.existsSync(invPath)) {
  const inv = JSON.parse(fs.readFileSync(invPath, 'utf8'));
  const invById = {};
  inv.rows.forEach(r => { invById[r.code_id] = r; });
  let mismatches = 0, first = '';
  rows.forEach(r => {
    const i = invById[r.code_id];
    const same = i && i.code === r.code && i.service === r.service &&
      i.proposed_operation === r.proposed_operation &&
      JSON.stringify(i.operation_candidates) === JSON.stringify(r.operation_candidates) &&
      i.confidence === r.confidence && i.proposed_status === r.proposed_status &&
      JSON.stringify(i.evidence) === JSON.stringify(r.evidence) &&
      i.product_id === r.product_id &&
      JSON.stringify(i.product_link_candidates) === JSON.stringify(r.product_link_candidates) &&
      i.kb_key === r.kb_key;
    if (!same) { mismatches++; if (!first) first = r.code_id; }
  });
  t('per-row parity vs inventory: 0 mismatches over 456 rows (op/candidates/confidence/status/evidence/product/kb_key)', mismatches === 0, mismatches + ' first=' + first);
  t('inventory counts agree (456/262/194)', inv.counts.total_rows === 456 && inv.by_status['confirmed-from-text'] === 262 && inv.by_status['قيد التأكيد'] === 194);
}

/* ---------- determinism + server copy ---------- */
const rebuilt = gen.buildCodeDb(K, mergedSha).db;
t('generator deterministic: in-memory rebuild == data/code-db.json', JSON.stringify(rebuilt, null, 1) + '\n' === fs.readFileSync(path.join(ROOT, 'data', 'code-db.json'), 'utf8'));
t('vercel-site/api/_code-db.json byte-identical to data/code-db.json', apiDbText === fs.readFileSync(path.join(ROOT, 'data', 'code-db.json'), 'utf8'));
const rebuiltBatches = gen.buildBatches(rebuilt, K);
t('batches deterministic: rebuild == data/code-review-batches.json', JSON.stringify(rebuiltBatches, null, 1) + '\n' === fs.readFileSync(path.join(ROOT, 'data', 'code-review-batches.json'), 'utf8'));

/* ---------- mirror merge ---------- */
t('entities == 264 (254 system + 10 general-only)', entities.length === 264, String(entities.length));
t('general-only entities == 10', entities.filter(e => e.system_id === null).length === 10);
const aliasIds = [];
entities.forEach(e => (e.aliases || []).forEach(a => aliasIds.push(a)));
t('aliases == 192 mirror pairs', aliasIds.length === 192, String(aliasIds.length));
t('alias ids unique', new Set(aliasIds).size === aliasIds.length);
t('entity code_ids unique (no duplicate entities)', new Set(entities.map(e => e.code_id)).size === entities.length);
const accounted = new Set([...entities.map(e => e.code_id), ...aliasIds]);
t('every one of 456 retrieval ids accounted for exactly once', accounted.size === 456 && rows.every(r => accounted.has(r.code_id)));
t('aliases are all gencode ids merged into system entities', aliasIds.every(a => a.startsWith('gencode:')) && entities.every(e => !e.aliases.length || e.system_id !== null));
t('10 multi-system mirrors record mirror_system_ids', entities.filter(e => (e.mirror_system_ids || []).length > 1).length === 10, String(entities.filter(e => (e.mirror_system_ids || []).length > 1).length));
t('alias resolution: findById(gencode:155) -> code:nitro-x:4', (cdb.findById('gencode:155') || {}).code_id === 'code:nitro-x:4');

/* ---------- schema + verbatim codes ---------- */
const mergedCodes = new Set();
const mergedServices = new Set();
K.systems.forEach(s => (s.codes || []).forEach(c => { mergedCodes.add(c.code); mergedServices.add(c.service); }));
K.general.codes.forEach(c => { mergedCodes.add(c.code); mergedServices.add(c.service); });
const REQ = ['code_id', 'code', 'service_line', 'system_id', 'product_id', 'operation', 'operation_candidates', 'usage', 'conditions', 'source', 'approval_status', 'last_reviewed', 'validity', 'evidence', 'confidence', 'aliases', 'kb_key'];
t('schema: every entity carries all design fields', entities.every(e => REQ.every(k => k in e)));
t('schema: conditions null + last_reviewed null everywhere (no invented data)', entities.every(e => e.conditions === null && e.last_reviewed === null));
t('verbatim: every entity code exists in merged-v4 codes', entities.every(e => mergedCodes.has(e.code)));
t('verbatim: every entity usage exists in merged-v4 services', entities.every(e => mergedServices.has(e.usage)));
t('approval enum closed', entities.every(e => ['approved', 'قيد التأكيد', 'conflict', 'reference-only'].includes(e.approval_status)));
t('approval counts 130 approved / 81 قيد التأكيد / 2 conflict / 51 reference-only',
  db.meta.entity_counts.by_approval_status['approved'] === 130 &&
  db.meta.entity_counts.by_approval_status['قيد التأكيد'] === 81 &&
  db.meta.entity_counts.by_approval_status['conflict'] === 2 &&
  db.meta.entity_counts.by_approval_status['reference-only'] === 51,
  JSON.stringify(db.meta.entity_counts.by_approval_status));
t('unavailable validity == 9 (— غير متاح rows)', entities.filter(e => e.validity === 'unavailable').length === 9);
t('service_line enum closed', entities.every(e => ['mobile', 'fixed', 'wallet', 'general'].includes(e.service_line)));

/* ---------- product links ---------- */
t('product unique links == 47', entities.filter(e => e.product_id).length === 47);
const multi = entities.filter(e => !e.product_id && e.product_link_candidates.length > 1);
t('product multi-candidate == 8 with product_id null', multi.length === 8, String(multi.length));
t('multi-candidate ids match inventory set', JSON.stringify(multi.map(e => e.code_id).sort()) === JSON.stringify(['code:ahlawy:0', 'code:mobile-egypt:0', 'code:new-kix:0', 'code:nitro-x:4', 'code:old-kix:0', 'code:recharge-services:10', 'code:tazbeet-old:2', 'code:we-club:0'].sort()));

/* ---------- Nitro X conflict ---------- */
const n4 = byId['code:nitro-x:4'], n5 = byId['code:nitro-x:5'];
t('Nitro X code:nitro-x:4 == *990*21# conflict', n4 && n4.code === '*990*21#' && n4.approval_status === 'conflict');
t('Nitro X code:nitro-x:5 == *990*51# conflict', n5 && n5.code === '*990*51#' && n5.approval_status === 'conflict');
const nitroCancel = cdb.findCodes({ system_id: 'nitro-x', operation: 'cancellation' });
t('Nitro cancellation query -> action conflict', nitroCancel.action === 'conflict', nitroCancel.action);
t('Nitro conflict payload carries BOTH codes', JSON.stringify(nitroCancel.conflicts.map(c => c.code).sort()) === JSON.stringify(['*990*21#', '*990*51#']));
t('Nitro conflict: no silent preference (confirmed empty, BSS disclosure present)', nitroCancel.confirmed.length === 0 && /BSS/.test(nitroCancel.disclosure_ar || ''));
const nitroProduct = cdb.findCodes({ product_id: 'nitrox-social-29', operation: 'cancellation' });
t('Nitro product-scoped cancellation never confirmed-as-fact', nitroProduct.confirmed.length === 0 && nitroProduct.action === 'conflict', nitroProduct.action);

/* ---------- GF reference-only ---------- */
const gf = entities.filter(e => e.approval_status === 'reference-only');
t('GF reference-only entities == 51', gf.length === 51, String(gf.length));
t('GF entities all grandfather validity + successor present', gf.every(e => (e.validity === 'grandfather' || e.validity === 'unavailable') && e.successor && e.successor.system_id));
t('GF successors match merged-v4 successor fields', gf.every(e => { const s = K.systems.find(x => x.id === e.system_id); return s && s.successor === e.successor.system_id; }));
['indigo-open', 'old-control-kix', 'ahlawy', 'tazbeet-old', 'system-12pt'].forEach(sys => {
  const p = cdb.findCodes({ system_id: sys, operation: 'activation' });
  t('GF query ' + sys + ' -> reference_only + successor + zero confirmed', p.action === 'reference_only' && p.confirmed.length === 0 && !!p.successor && p.reference_only.length > 0, p.action);
});

/* ---------- RCA-08: renewal without service ---------- */
const rca08 = cdb.findCodes({ operation: 'renewal' });
t('RCA-08 action == clarify_service', rca08.action === 'clarify_service', rca08.action);
t('RCA-08 clarify kind service + options labeled', rca08.clarify && rca08.clarify.kind === 'service' && rca08.clarify.options.length > 0);
const approvedRenewal = entities.filter(e => e.approval_status === 'approved' && e.operation === 'renewal');
t('RCA-08 confirmed list == all 7 approved renewal entities (18 rows -> 12 entities -> 7 approved + 5 GF reference)',
  rca08.confirmed.length === 7 && approvedRenewal.length === 7 &&
  JSON.stringify(rca08.confirmed.map(c => c.code_id).sort()) === JSON.stringify(approvedRenewal.map(e => e.code_id).sort()),
  String(rca08.confirmed.length));
t('RCA-08 confirmed all labeled by system/category', rca08.confirmed.every(c => c.label_ar && (c.system_name_ar || c.general_category)));
t('RCA-08 GF renewals in reference lane only (5)', rca08.reference_only.length === 5 && rca08.reference_only.every(c => c.approval_status === 'reference-only'), String(rca08.reference_only.length));
t('RCA-08 row parity: renewal rows == 18 in meta', db.meta.row_parity.by_operation.renewal === 18);

/* ---------- review batches ---------- */
t('batches tiers T0=2 T1=27 T2=28 T3=54 (entities)', batches.meta.tiers['T0-conflict'] === 2 && batches.meta.tiers['T1-medium-confirm'] === 27 && batches.meta.tiers['T2-dual-or-menu'] === 28 && batches.meta.tiers['T3-no-evidence'] === 54, JSON.stringify(batches.meta.tiers));
t('batches total pending entities == 111 covering 196 rows', batches.meta.total_pending_entities === 111 && batches.meta.total_pending_rows_covered === 196);
t('batch cap 25 respected', batches.batches.every(b => b.entity_count <= 25 && b.entity_count === b.code_ids.length));
const batched = batches.batches.flatMap(b => b.code_ids);
t('every pending entity batched exactly once', batched.length === 111 && new Set(batched).size === 111 &&
  entities.filter(e => gen.tierOf(e)).every(e => batched.includes(e.code_id)));
t('T0 batch holds both Nitro codes', batches.batches[0].tier === 'T0-conflict' && JSON.stringify(batches.batches[0].code_ids.slice().sort()) === JSON.stringify(['code:nitro-x:4', 'code:nitro-x:5']));

/* ---------- generated question set: policy invariants ---------- */
const questions = [];
const systemsWithOp = op => Array.from(new Set(entities.filter(e => e.system_id && (e.operation === op || e.operation_candidates.includes(op))).map(e => e.system_id)));
core.OPERATIONS.forEach(op => {
  systemsWithOp(op).slice(0, 5).forEach(sys => questions.push({ system_id: sys, operation: op }));
  questions.push({ operation: op }); /* no-service pattern */
});
['mobile', 'fixed', 'wallet', 'general'].forEach(line => ['activation', 'cancellation', 'inquiry', 'other'].forEach(op => questions.push({ service_line: line, operation: op })));
K.systems.filter(s => s.availability === 'grandfather' && (s.codes || []).length).forEach(s => { questions.push({ system_id: s.id }); questions.push({ system_id: s.id, operation: 'cancellation' }); });
entities.filter(e => e.product_id).slice(0, 5).forEach(e => questions.push({ product_id: e.product_id, operation: e.operation || 'activation' }));
multi.slice(0, 3).forEach(e => questions.push({ product_id: e.product_link_candidates[0].product_id, operation: 'activation' }));
questions.push({ system_id: 'nitro-x', operation: 'cancellation' });
questions.push({ system_id: 'nitro-x', operation: 'activation' });
questions.push({ system_id: 'nitro-x', operation: 'renewal' }); /* dual اشتراك/تجديد */
questions.push({ system_id: 'old-control-kix', operation: 'activation' }); /* dual اشتراك/تحويل */
questions.push({ system_id: 'old-control-kix', operation: 'migration' });
questions.push({ system_id: 'tazbeet-new', operation: 'modification' }); /* master/menu area */
questions.push({ system_id: 'we-gold', operation: 'inquiry' });
questions.push({ system_id: 'no-such-system', operation: 'activation' });
questions.push({ system_id: 'nitro-x', operation: 'migration' });
questions.push({ product_id: 'no-such-product', operation: 'cancellation' });
questions.push({ system_id: 'recharge-services', operation: 'renewal' });
questions.push({ system_id: 'we-pay', operation: 'other' });
t('generated question set >= 60', questions.length >= 60, String(questions.length));

const dbCodeSet = new Set(entities.map(e => e.code));
let unconfirmedAsFact = 0, guardViolations = 0, laneErrors = 0, answerWithoutConfirmed = 0;
questions.forEach(q => {
  const p = cdb.findCodes(q);
  if (p.guard.violations.length) guardViolations++;
  ['confirmed', 'unconfirmed', 'conflicts', 'reference_only'].forEach(lane => {
    p[lane].forEach(c => { if (!dbCodeSet.has(c.code) || !cdb.verifyCodeExists(c.code)) guardViolations++; });
  });
  p.confirmed.forEach(c => {
    if (c.approval_status !== 'approved') unconfirmedAsFact++;
    if (q.operation && c.operation !== q.operation) unconfirmedAsFact++;
    if (q.system_id && c.system_id !== q.system_id) unconfirmedAsFact++;
  });
  if (p.action === 'answer' && !p.confirmed.length) answerWithoutConfirmed++;
  const laneIds = ['confirmed', 'unconfirmed', 'conflicts', 'reference_only'].flatMap(l => p[l].map(c => c.code_id));
  if (new Set(laneIds).size !== laneIds.length) laneErrors++;
  if (p.unconfirmed.some(c => c.approval_status === 'approved' && c.via !== 'product-candidate')) laneErrors++;
  if (p.conflicts.some(c => c.approval_status !== 'conflict')) laneErrors++;
  if (p.reference_only.some(c => c.approval_status !== 'reference-only')) laneErrors++;
});
t('Unconfirmed-as-Fact Rate == 0 over ' + questions.length + ' questions', unconfirmedAsFact === 0, String(unconfirmedAsFact));
t('code-exists guard: 0 violations over question set', guardViolations === 0, String(guardViolations));
t('lane discipline: disjoint lanes, conflicts/reference correctly laned', laneErrors === 0, String(laneErrors));
t('action answer always backed by confirmed codes', answerWithoutConfirmed === 0);

/* dual-operation + unconfirmed disclosure shapes */
const dual = cdb.findCodes({ system_id: 'old-control-kix', operation: 'activation' });
t('dual اشتراك/تحويل never confirmed as activation fact', dual.action === 'reference_only' && dual.confirmed.length === 0);
const dualCurrent = cdb.findCodes({ system_id: 'nitro-x', operation: 'renewal' });
t('dual اشتراك/تجديد (nitro-x) -> disclose_clarify, never confirmed', dualCurrent.action === 'disclose_clarify' && dualCurrent.confirmed.length === 0 && dualCurrent.unconfirmed.some(c => c.code_id === 'code:nitro-x:0'), dualCurrent.action);
t('disclose_clarify carries قيد التأكيد disclosure + operation clarify', /قيد التأكيد/.test(dualCurrent.disclosure_ar || '') && dualCurrent.clarify && dualCurrent.clarify.kind === 'operation');
const fake = cdb.findCodes({ system_id: 'no-such-system', operation: 'activation' });
t('fake system -> not_found with zero codes', fake.action === 'not_found' && fake.confirmed.length === 0 && fake.unconfirmed.length === 0 && fake.conflicts.length === 0 && fake.reference_only.length === 0);
const migOnly = cdb.findCodes({ operation: 'migration' });
t('migration-only (0 confirmed in data) -> clarify_service, zero confirmed, dual candidates disclosed', migOnly.action === 'clarify_service' && migOnly.confirmed.length === 0 && migOnly.unconfirmed.length > 0, migOnly.action + '/' + migOnly.unconfirmed.length);
const goldInquiry = cdb.findCodes({ system_id: 'we-gold', operation: 'inquiry' });
t('confirmed match answers (we-gold inquiry)', goldInquiry.action === 'answer' && goldInquiry.confirmed.length > 0 && goldInquiry.confirmed.every(c => c.operation === 'inquiry'), goldInquiry.action);

console.log('\ncode-db-test: ' + pass + ' passed, ' + fail + ' failed (' + questions.length + ' generated questions)');
process.exit(fail ? 1 : 0);
