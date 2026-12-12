/* WE Sales Hub — Phase 5.0-5 Benchmark procedures bucket generator.
   Derivation: every case is generated deterministically FROM the
   canonical procedure records (client-KB projection of
   data/merged-v4.json) via scripts/procedures-core-source.js:
   - system-list cases: procedure_of sets for we-gold / we-space /
     telephonet (GF reference-only);
   - specific-procedure cases: exact recorded titles (ownership,
     number change, move line, home-to-commercial, Gold staff
     discount, deceased-owner, MNP, SIM replacement);
   - sequential follow-up cases: documents -> fees -> code on the
     typed procedure referent (ownership, Gold list -> fees);
   - gap/unknown cases: WE Pay opening, internal Space->OneHome
     transfer, invented golden-SIM procedure (honest admission);
   - Franco variants: ownership documents, Gold procedures->fees.
   Expected numbers/codes are read from the canonical fee/code
   records through the procedures-core exact links — never copied
   from an answer. The frozen Holdout is never read.
   Output: tests/benchmark-4.0/procedures-bucket.json + merged into
   benchmark-dev.json (append-only; count + counts_by_bucket).
   Run: node tests/benchmark-4.0/scripts/generate-procedures-bucket.js */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..', '..');
const K = JSON.parse(JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel-site/api/_client-kb.json'), 'utf8')).text);
const codeDb = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/code-db.json'), 'utf8'));
const PC = require(path.join(ROOT, 'scripts/procedures-core-source.js'));
const idx = PC.buildIndex({ systems: K.systems, general: K.general, codeEntities: codeDb.entities, conflicts: K.conflicts || [] });
const ADMISSION = PC.ADMISSION;
const cases = [];
let n = 0;
const nid = () => 'BM-PROC-' + String(++n).padStart(4, '0');
function push(c) {
  c.id = nid(); c.bucket = 'procedures'; c.meaning_id = null;
  c.scoring = { layers: c._layers || ['intent', 'entity', 'answer', 'grounded'], pass_rule: 'all_required_layers', tolerance_egp: 0.01, note: null }; delete c._layers;
  c.provenance = { kb_file: 'data/merged-v4.json', derivation: '5.0-5 procedures bucket: generated from canonical procedure records via procedures-core exact links by generate-procedures-bucket.js', inputs: c._inputs || [] };
  delete c._inputs;
  cases.push(c);
}
function eq(intent, systemId) {
  return { intent, service_line: null, category: null, payment_type: null, system_id: systemId || null, product_id: null, operation: null, metric: null };
}
function ea(o) {
  return Object.assign({ type: 'abstain' /* reference answer, no product headline */, product_ids: [], numbers: [], codes: [], must_include: [], must_not_include: [], subtype: 'procedures', successor_system_id: null }, o || {});
}
function procBy(systemId, re) { return idx.procedures.find(p => p.system_id === systemId && re.test(p.title)); }
function feeNum(p) {
  const f = (p.linked_fees || [])[0];
  return f && f.amount_incl != null ? [{ value: f.amount_incl, unit: 'EGP', role: 'price_incl', product_id: null, formula: null }] : [];
}
/* system lists */
[['we-gold', 'اجراءات WE Gold'], ['we-space', 'اجراءات WE Space'], ['telephonet', 'اجراءات التيليفونت']].forEach(([sid, q]) => {
  const list = idx.procsBySystem[sid] || [];
  const sys = idx.sysById[sid];
  push({
    tags: ['5.0-5:procedures', 'procedures:system_list'],
    turns: [q],
    expected_query: eq('procedure', sid),
    expected_answer: ea({
      must_include: [list[0].title].concat(sys.availability === 'grandfather' ? ['موقوف', 'OneHome'] : []),
      must_not_include: sid === 'telephonet' ? ['تغيير الخط من منزلي إلى تجاري'] : [],
      subtype: 'procedures_system_list'
    }),
    source: { origin: '5.0-5-procedures', date: '2026-12-12' },
    _inputs: ['procedure_of set sys:' + sid + ' (' + list.length + ' procedures)']
  });
});
/* specific procedures by recorded title/intent */
const landOwn = procBy('fv-line-services', /نقل ملكية الخط/);
const numChange = procBy('fv-line-services', /تغيير الرقم/);
const moveLine = procBy('fv-line-services', /نقل الخط \(داخل/);
const homeBiz = procBy('fv-line-services', /بطلب العميل/);
const goldStaff = procBy('we-gold', /خصم الموظفين/);
const dec = idx.byId['proc-deceased-line'];
const mnp = procBy('mnp', /نقل الرقم/);
const sim = procBy('mobile-sim-services', /استبدال شريحة/);
[
  ['ازاي انقل ملكية الخط؟', landOwn, ['نقل ملكية خط موبايل', '60.31']],
  ['إجراءات تغيير الرقم', numChange, [numChange.title, '60.31']],
  ['اجراءات نقل الخط داخل وخارج العقار', moveLine, ['115.65', '231.31']],
  ['اجراءات تغيير الخط من منزلي إلى تجاري بطلب العميل', homeBiz, ['506']],
  ['اجراءات طلب خصم الموظفين WE Gold', goldStaff, ['*1555#', 'قيد التأكيد']],
  ['اجراءات نقل ملكية خط متوفى', dec, ['55', 'NTRA_Death_Suspension', 'نقاط البيع المعتمدة']],
  ['ازاي انقل رقمي لشبكة WE؟', mnp, [mnp.title]],
  ['شريحتي ضاعت، ازاي استبدلها؟', sim, [sim.title]]
].forEach(([q, p, inc]) => {
  push({
    tags: ['5.0-5:procedures', 'procedures:specific'],
    turns: [q],
    expected_query: eq(p.system_id === 'mnp' ? 'mnp' : 'procedure', /WE Gold/.test(q) ? p.system_id : null),
    expected_answer: ea({
      numbers: feeNum(p),
      codes: (p.linked_codes || []).map(c => c.code),
      must_include: inc,
      subtype: 'procedures_specific', type: (p.linked_codes || []).length ? 'code' : 'abstain'
    }),
    source: { origin: '5.0-5-procedures', date: '2026-12-12' },
    _inputs: ['procedure ' + p.id + ' steps=' + p.steps.length + ' docs=' + p.documents.length]
  });
});
/* sequential follow-ups on the typed referent */
push({
  tags: ['5.0-5:procedures', 'procedures:sequential'],
  turns: ['ازاي انقل ملكية الخط؟', 'ايه الورق المطلوب؟', 'طب والرسوم؟', 'والكود؟'],
  expected_query: eq('code', null),
  expected_answer: ea({ must_include: ['مفيش كود مسجل'], must_not_include: ['Enterprise'], subtype: 'procedures_sequential' }),
  source: { origin: '5.0-5-procedures', date: '2026-12-12' },
  _inputs: ['typed procedure_ref ownership ids; final turn = code follow-up']
});
push({
  tags: ['5.0-5:procedures', 'procedures:sequential'],
  turns: ['اجراءات WE Gold', 'طب والرسوم؟'],
  expected_query: eq('price', null),
  expected_answer: ea({ must_include: ['المبلغ التأميني WE Gold'], must_not_include: ['Enterprise'], subtype: 'procedures_sequential_fees' }),
  source: { origin: '5.0-5-procedures', date: '2026-12-12' },
  _inputs: ['system-list referent we-gold; bare fees follow-up']
});
/* gaps + unknown: honest admission, no substitution */
[
  ['اجراءات فتح محفظة WE Pay خطوة بخطوة', 'we-pay', ['مش مسجل', 'إغلاق محفظة', 'إعادة تفعيل']],
  ['انقل العميل من WE Space لـ OneHome، الإجراءات؟', null, ['مش مسجل', 'OneHome']],
  ['اجراءات تفعيل الشريحة الذهبية', null, [ADMISSION]]
].forEach(([q, sid, inc]) => {
  push({
    tags: ['5.0-5:procedures', 'procedures:gap_unknown'],
    turns: [q],
    expected_query: eq('procedure', sid),
    expected_answer: ea({ must_include: inc, must_not_include: ['DEX'], subtype: 'procedures_gap_unknown' }),
    source: { origin: '5.0-5-procedures', date: '2026-12-12' },
    _inputs: ['recorded data gap / unknown subject — admission expected']
  });
});
/* Franco variants */
push({
  tags: ['5.0-5:procedures', 'procedures:franco'],
  turns: ['eh el wara2 el matloub le na2l melkeyet el khat?'],
  expected_query: eq(null, null), _layers: ['entity', 'answer', 'grounded'],
  expected_answer: ea({ must_include: ['مستند تحقيق الشخصية للطرفين'], must_not_include: ['مش لاقي باقة'], subtype: 'procedures_franco' }),
  source: { origin: '5.0-5-procedures', date: '2026-12-12' },
  _inputs: ['Franco ownership documents']
});
push({
  tags: ['5.0-5:procedures', 'procedures:franco'],
  turns: ['egra2at WE Gold', 'tab wel rosom?'],
  expected_query: eq(null, null), _layers: ['entity', 'answer', 'grounded'],
  expected_answer: ea({ must_include: ['المبلغ التأميني WE Gold'], must_not_include: ['Enterprise', 'مش لاقي باقة'], subtype: 'procedures_franco_fees' }),
  source: { origin: '5.0-5-procedures', date: '2026-12-12' },
  _inputs: ['Franco Gold procedures -> bare fees']
});
/* cancel clarify (never reco clarify) */
push({
  tags: ['5.0-5:procedures', 'procedures:cancel_clarify'],
  turns: ['عايز الغي الباقة'],
  expected_query: eq(null, null), _layers: ['entity', 'answer', 'grounded'],
  expected_answer: ea({ type: 'clarify', must_include: ['إلغاء أنهي خدمة'], must_not_include: ['العميل محتاج إيه'], subtype: 'procedures_cancel_clarify' }),
  source: { origin: '5.0-5-procedures', date: '2026-12-12' },
  _inputs: ['bare cancel-package clarify by service']
});

const bucketFile = {
  _header: {
    bucket: 'procedures',
    phase: '5.0-5 Procedures Assistant',
    generated: '2026-12-12',
    derivation: 'Every case is generated deterministically from the canonical procedure records via scripts/procedures-core-source.js exact fee/code links by tests/benchmark-4.0/scripts/generate-procedures-bucket.js: system lists from procedure_of sets, specific procedures by recorded title/intent, sequential typed-referent follow-ups, recorded gaps/unknown admission, Franco variants, cancel clarify. No Holdout access.'
  },
  count: cases.length,
  cases
};
fs.writeFileSync(path.join(ROOT, 'tests/benchmark-4.0/procedures-bucket.json'), JSON.stringify(bucketFile, null, 1));
const devPath = path.join(ROOT, 'tests/benchmark-4.0/benchmark-dev.json');
const dev = JSON.parse(fs.readFileSync(devPath, 'utf8'));
dev.cases = dev.cases.filter(c => c.bucket !== 'procedures');
dev.cases = dev.cases.concat(cases);
dev.count = dev.cases.length;
dev.counts_by_bucket = dev.counts_by_bucket || {};
dev.counts_by_bucket.procedures = cases.length;
fs.writeFileSync(devPath, JSON.stringify(dev, null, 1));
console.log('procedures bucket:', cases.length, 'cases; benchmark-dev total:', dev.count);
