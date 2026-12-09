'use strict';
/* health-ui-test (WE Smart 3.0 Phase 7): kbadmin Phase 7 renderers
   (Data Health Center + AI Error & Feedback Center) with stubbed
   WEUI/fetch — renders real _health payloads, checks score/components/
   issue lists/export controls, feedback queue rendering, role-only
   identity display, and zero provenance leakage into admin HTML. */
const path = require('path');
const ROOT = path.join(__dirname, '..');
const health = require(path.join(ROOT, 'vercel-site/api/_health.js'));

function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function stubEl() { return { innerHTML: '', onclick: null, value: '180', addEventListener() {}, querySelector() { return null; }, dataset: {} }; }
const els = {};
global.WEUI = {
  esc: esc,
  $: (s, el) => (els[s] || (els[s] = stubEl())),
  $all: () => [],
  toast() {}, openModal() {}, closeModal() {}, confirmModal: () => Promise.resolve(true), copyText() {}
};
global.WEStore = { fmtNum: (n) => String(n), loadKnowledge: () => Promise.resolve() };
global.WEAuth = { authHeaders: (h) => h };

const KB = JSON.parse(require('fs').readFileSync(path.join(ROOT, 'vercel-site/api/_kb-data.json'), 'utf8'));
const META = JSON.parse(require('fs').readFileSync(path.join(ROOT, 'vercel-site/api/_kb-metadata.json'), 'utf8'));
const rows = META.metadata.facts.map(f => ({
  fact_key: f.fact_key, kind: f.kind, entity_type: f.entity_type, entity_id: f.entity_id, entity_name: f.entity_id,
  system_name: f.system, status: 'Published', state: 'current', value: 1, last_reviewed: f.last_reviewed,
  low_confidence: f.confidence != null && f.confidence < 0.75, conflicted: false, has_override: false, valid_to: null
}));
const payload = health.buildHealth({
  rows, conflicts: META.registry.conflicts.map(c => Object.assign({}, c, { group: c.id.indexOf('gold-staff-') === 0 ? 'gold-staff' : (c.id.indexOf('billing-') === 0 ? 'billing' : 'bss') })),
  systems: KB.systems, priceOf: p => (p.price_incl != null ? p.price_incl : (p.price_egp != null ? p.price_egp : null)),
  teeg: [{ pkg_id: 'x', name: 'X' }], docCounts: { pending: 3, low_confidence: 1, conflicts: 0 }, docs: [{ status: 'extracted' }],
  today: '2026-12-09', kb_version: 'kb-test', staleDays: 180,
  feedbackSummary: { feedback_open: 2, abstentions_7d: 5, possible_false_abstentions_7d: 1, injections_7d: 2 }
});

global.fetch = (url) => {
  let body = { ok: true };
  if (String(url).includes('api/health')) body = { ok: true, health: payload };
  else if (String(url).includes('view=digest')) body = { ok: true, digest: { generated_at: '2026-12-09T10:00:00Z', feedback_total: 3, by_status: {}, by_class: { 'wrong-price': { total: 2, open: 1, new_7d: 2, resolved_7d: 1 } }, new_7d: 3, new_prev_7d: 0, resolved_7d: 1, resolved_prev_7d: 0, cases_exported: 1, repeated_open_questions: [{ question: 'سعر جولد 600', count: 2 }], events: { abstentions_7d: 5, abstentions_prev_7d: 0, possible_false_abstentions_7d: 1, injections_7d: 2, injections_prev_7d: 0, total: 7 } } };
  else if (String(url).includes('view=events')) body = { ok: true, total: 1, events: [{ type: 'abstention', question: 'سعر جولد 600', at: '2026-12-09T09:00:00Z', role: 'viewer', possible_false_abstention: true, retrieval_top: { title: 'WE Gold Home 600' } }] };
  else if (String(url).includes('api/feedback')) body = { ok: true, total: 1, open_by_class: { 'wrong-price': 1 }, feedback: [{ id: 'fb-1', question: 'سعر جولد 600 كام؟', answer_excerpt: 'السعر 50 جنيه', note: 'غلط', at: '2026-12-09T09:00:00Z', role: 'viewer', status: 'confirmed', defect_class: 'wrong-price', class_hint: 'wrong-price', pii_redacted: false, case_id: null, resolution_note: null }] };
  return Promise.resolve({ ok: true, json: () => Promise.resolve(body), blob: () => Promise.resolve({}) });
};

const KBA = require(path.join(ROOT, 'vercel-site/js/kbadmin.js'));
let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra || ''); } }

(async () => {
  const el = stubEl();
  KBA.renderHealth(el, { goSection() {} });
  await new Promise(r => setTimeout(r, 50));
  const box = els['#hlBox'];
  t('health renders score', box.innerHTML.includes('درجة صحة البيانات'));
  t('health renders components with counts', box.innerHTML.includes('402') && box.innerHTML.includes('اكتمال الأسعار'));
  t('health renders missing price 58', box.innerHTML.includes('باقات بدون سعر شامل الضريبة') && box.innerHTML.includes('(58)'));
  t('health renders conflicts severity', box.innerHTML.includes('عالية الخطورة'));
  t('health renders definitions', box.innerHTML.includes('تعريفات القياس'));
  t('health renders feedback summary', box.innerHTML.includes('أخطاء المساعد'));
  t('health has export buttons', el.innerHTML.includes('hlJson') && el.innerHTML.includes('hlCsv'));
  t('no provenance leak in health html', !/source_page|صفحة \d|All In One/.test(box.innerHTML));

  const el2 = stubEl();
  KBA.renderAiFeedback(el2, { goSection() {} });
  await new Promise(r => setTimeout(r, 50));
  const fbBox = els['#fbBox'];
  t('feedback renders tabs', el2.innerHTML.includes('الملخص الأسبوعي') && el2.innerHTML.includes('سجل الامتناع والحقن'));
  const list = els['#fbList'];
  t('feedback list renders item', list.innerHTML.includes('سعر جولد 600 كام؟') && list.innerHTML.includes('عيب مؤكد'));
  t('feedback item has export button (confirmed)', list.innerHTML.includes('تصدير حالة اختبار'));
  t('feedback shows role only', list.innerHTML.includes('المُبلّغ: موظف'));
  console.log('health-ui-test: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('health-ui-test crashed:', e); process.exit(1); });
