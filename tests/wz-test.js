/* AI CORE 4.0 Phases و (selection verification) + ز (typed context
   state) — 34-case battery (WZ-TEST-BATTERY-SPEC-20261210).
   Every case asserts verdict + content constraints + trace fields
   together: correct text with a missing/wrong trace FAILS.
   Selection-mismatch injection goes through the verifySelection
   harness (Chat._verifySelection), never by editing real data.
   Run: node tests/wz-test.js */
const fs = require('fs'); const path = require('path'); const ROOT = path.join(__dirname, '..');
global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
const QC = require(path.join(ROOT, 'vercel-site/api/_query-core.js'));
const apiChat = require(path.join(ROOT, 'vercel-site/api/chat.js'));

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + ' — ' + (detail || '')); }
}
function strip(h) { return String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
function chkOf(r, id) { const c = (r.selectionTrace && r.selectionTrace.checks || []).find(x => x.id === id); return c || { result: 'missing', detail: '' }; }
function conv(qs) { let ctx = {}, out = []; qs.forEach(q => { const r = Chat.answer(S, q, ctx); ctx = r.ctx; out.push(r); }); return out; }
function Uof(q, ctx) { return Chat._understand(S, q, q, ctx || {}); }
function sel(ids, over) {
  return Object.assign({ kind: ids.length > 1 ? 'list' : 'package', product_ids: ids.slice(), system_id: null, metric: null, winner_id: ids[0] || null, pool_size: ids.length, labeled: false, named: false, sell_context: true, reference_context: false }, over || {});
}
function vchk(v, id) { return (v.checks || []).find(x => x.id === id) || { result: 'missing', detail: '' }; }
const ADMISSION = 'المعلومة دي مش موجودة عندي في المصادر المتاحة حاليًا، ومش هقدر أأكدها لك';

(async () => {
  await S.loadKnowledge();

  /* ---------- ب. حقن عدم تطابق الاختيار (و) ---------- */
  { // WZ-01 FBB product injected into a mobile ask
    const U = Uof('ارخص باقة موبايل');
    const v = Chat._verifySelection(S, U, sel(['space-super-100'], { metric: 'cheapest' }), Chat._typedStateOf(S, {}), {});
    const divs = v.selection.product_ids.map(id => S.systemOfPackage(id).division);
    check('WZ-01 category injection recomputes to mobile pool', vchk(v, 'category').result === 'fail' && v.verdict === 'recomputed_answer' && v.recompute_count === 1 && divs.every(d => d === 'Mobile') && v.trace.pool_size !== 1, JSON.stringify(v.trace));
  }
  { // WZ-02 landline-voice system injected into a home-internet ask
    const U = Uof('ارخص نت ارضي');
    const ardy = S.visiblePackages(S.getSystem('we-ardy-home')).filter(p => S.kbCategory(p, S.getSystem('we-ardy-home')) === 'landline')[0];
    const v = Chat._verifySelection(S, U, sel([ardy.id], { metric: 'cheapest' }), Chat._typedStateOf(S, {}), {});
    check('WZ-02 division injection recomputes, no voice system out', vchk(v, 'category').result === 'fail' && v.verdict === 'recomputed_answer' && v.trace.query.division === 'FBB' && !v.selection.product_ids.includes(ardy.id), JSON.stringify(v.trace.query));
  }
  { // WZ-03 Amr live case
    const r = Chat.answer(S, 'اغلى نظام فاتوره', {});
    const t = strip(r.html);
    check('WZ-03 priciest bill = Gold 2300, no GF leak', (r.ctx.lastPackages || []).includes('gold-standalone-2300') && !/Indigo|انديجو|تيليفونت/.test(t) && chkOf(r, 'gf_policy').result === 'pass' && chkOf(r, 'payment').result === 'pass' && !(r.selectionTrace.selected || []).some(id => S.isGrandfather(S.getPackage(id))), t.slice(0, 140));
  }
  { // WZ-04 unstated category superlative clarifies
    const r = Chat.answer(S, 'ايه اغلى نظام عندنا؟', {});
    check('WZ-04 ambiguous superlative clarifies', r.selectionTrace.verdict === 'clarify' && r.selectionTrace.query.action === 'clarify' && r.selectionTrace.selected.length === 0 && /الموبايل|الأرضي|الارضي/.test(strip(r.html)), strip(r.html).slice(0, 140));
  }
  { // WZ-05 card product injected into a bill ask
    const U = Uof('ارخص باقة فاتورة موبايل');
    const v = Chat._verifySelection(S, U, sel(['nitro-15'], { metric: 'cheapest' }), Chat._typedStateOf(S, {}), {});
    const groups = v.selection.product_ids.map(id => S.groupOfPackage(S.getPackage(id), S.systemOfPackage(id)));
    check('WZ-05 payment injection recomputes to bill only', vchk(v, 'payment').result === 'fail' && v.verdict === 'recomputed_answer' && v.recompute_count === 1 && groups.every(g => g === 'bill'), JSON.stringify(v.trace));
  }
  { // WZ-06 uncertain payment basis disclosed, never silent
    const unc = [];
    S.getSystems(false).forEach(sys => S.visiblePackages(sys).forEach(p => { const b = S.groupBasis(p, sys); if (b && b.uncertain && p.billing == null && S.groupOfPackage(p, sys) === 'bill') unc.push({ p, sys }); }));
    const U = Uof('ارخص باقة فاتورة موبايل');
    const v = unc.length ? Chat._verifySelection(S, U, sel([unc[0].p.id], { metric: 'cheapest' }), Chat._typedStateOf(S, {}), {}) : null;
    check('WZ-06 uncertain basis disclosed', !!v && vchk(v, 'payment').result === 'uncertain_disclosed' && /uncertain/.test(vchk(v, 'payment').detail) && (v.disclosures || []).some(d => d.type === 'payment-uncertain'), unc.length ? JSON.stringify(v && v.trace) : 'no uncertain bill product in data');
  }
  { // WZ-07 business ask
    const r = Chat.answer(S, 'نت ارضي للمحل بتاعي', {});
    check('WZ-07 business pool headlines Business Air 290', r.selectionTrace.query.customer_type === 'business' && (chkOf(r, 'customer').result === 'pass' || r.selectionTrace.verdict === 'clarify') && (r.ctx.lastPackages || [])[0] === 'bizair-290', strip(r.html).slice(0, 140));
  }
  { // WZ-08 consumer product injected into a business query
    const U = Uof('ارخص باقة نت للمحل');
    const v = Chat._verifySelection(S, U, sel(['space-super-100'], { metric: 'cheapest' }), Chat._typedStateOf(S, {}), {});
    const groups = v.selection.product_ids.map(id => S.groupOfPackage(S.getPackage(id), S.systemOfPackage(id)));
    check('WZ-08 customer injection recomputes corp-only', vchk(v, 'customer').result === 'fail' && v.recompute_count === 1 && groups.every(g => g === 'corp'), JSON.stringify(v.trace));
  }
  { // WZ-09 mobile speed abstention
    const r = Chat.answer(S, 'ايه أعلى سرعة نت موبايل؟', {});
    check('WZ-09 mobile fastest abstains on missing speed', r.selectionTrace.verdict === 'abstain' && chkOf(r, 'metric_available').result === 'fail' && chkOf(r, 'metric_available').detail === 'metric_missing:speed_mbps' && /غير مسجلة/.test(strip(r.html)), strip(r.html).slice(0, 160));
  }
  { // WZ-10 fastest ranking over a null-speed pool
    const U = Uof('اسرع باقة موبايل');
    const v = Chat._verifySelection(S, U, sel(['nitro-15'], { metric: 'fastest' }), Chat._typedStateOf(S, {}), {});
    check('WZ-10 null-speed pool abstains, pool 0', v.verdict === 'abstain' && v.trace.pool_size === 0 && vchk(v, 'metric_available').result === 'fail', JSON.stringify(v.trace));
  }
  { // WZ-11 GF sell refusal + successor
    const r = Chat.answer(S, 'عاوز ابيع باقة تيليفونت', {});
    const t = strip(r.html);
    check('WZ-11 GF sell refused with OneHome successor', /موقوفة|موقوف/.test(t) && /OneHome|وان هوم|واحد/.test(t) && chkOf(r, 'gf_policy').result === 'pass' && !(r.selectionTrace.selected || []).some(id => S.isGrandfather(S.getPackage(id))), t.slice(0, 160));
  }
  { // WZ-12 deictic GF sell follow-up
    const rs = conv(['سعر تيليفونت؟', 'طب أبيع دي لعميل جديد؟']);
    const r = rs[1], t = strip(r.html);
    check('WZ-12 deictic GF sell refused via referent', r.trace.stateIn.referent_count === 1 && r.trace.stateOut.transition === 'reference' && /موقوفة|موقوف/.test(t) && chkOf(r, 'referent').result === 'pass' && !(r.selectionTrace.selected || []).some(id => S.isGrandfather(S.getPackage(id))), t.slice(0, 160));
  }
  { // WZ-13 GF product injected into a sell ranking
    const U = Uof('ارخص باقة نت للبيت');
    const v = Chat._verifySelection(S, U, sel(['telephonet-250'], { metric: 'cheapest' }), Chat._typedStateOf(S, {}), {});
    check('WZ-13 GF injection recomputes GF out', vchk(v, 'gf_policy').result === 'fail' && v.verdict === 'recomputed_answer' && !v.selection.product_ids.some(id => S.isGrandfather(S.getPackage(id))), JSON.stringify(v.trace));
  }
  { // WZ-14 non-current validity injected into a sell selection
    const U = Uof('ارخص باقة نت للبيت');
    const v = Chat._verifySelection(S, U, sel(['telephonet-250'], { metric: 'cheapest' }), Chat._typedStateOf(S, {}), {});
    check('WZ-14 validity injection fails validity check', vchk(v, 'validity').result === 'fail' && (v.verdict === 'recomputed_answer' || v.verdict === 'abstain') && !v.selection.product_ids.includes('telephonet-250'), JSON.stringify(v.trace));
  }
  { // WZ-20 monthly-equivalent comparison follow-up
    const rs = conv(['قارن SUPER 250 وOneHome 2400', 'مين ارخص شهريا؟']);
    const r = rs[1];
    check('WZ-20 anaphoric pair ranked by monthly equivalent', chkOf(r, 'metric_contract').result === 'pass' && r.selectionTrace.query.comparison_metric === 'cheapest' && /المكافئ الشهري|شهريا|شهريًا/.test(strip(r.html)) && (r.ctx.lastPackages || [])[0] === 'onehome-a-super-2400', strip(r.html).slice(0, 180));
  }
  { // WZ-21 raw-annual comparison injection
    const U = Uof('قارن SUPER 250 وOneHome 2400 مين ارخص');
    const v = Chat._verifySelection(S, U, sel(['space-super-250', 'onehome-a-super-2400'], { kind: 'comparison', metric: 'cheapest', winner_id: 'space-super-250' }), Chat._typedStateOf(S, {}), {});
    check('WZ-21 raw-price comparison recomputes by monthly equivalent', vchk(v, 'metric_contract').result === 'fail' && v.verdict === 'recomputed_answer' && v.recompute_count === 1 && v.selection.winner_id === 'onehome-a-super-2400', JSON.stringify(v.trace));
  }
  { // WZ-22 Gold staff table price under the deterministic lock
    const r = Chat.answer(S, 'سعر WE Gold 600 للموظفين', {});
    const t = strip(r.html);
    check('WZ-22 staff 452.41 from table, never 375.93', t.includes('452.41') && !t.includes('375.93') && r.deterministic === true && !!(r.selection && r.selection.numbers && r.selection.numbers['452.41']), t.slice(0, 160));
    const ground = r.html.replace(/<[^>]+>/g, ' ');
    check('WZ-22 validateFinal accepts faithful phrasing', Chat.validateFinal('سعر WE Gold Home 600 بعد خصم الموظفين 452.41 ج شامل الضريبة.', r.selection, ground) === true, '');
  }
  { // WZ-23 Gemini text naming a product outside the lock is rejected
    const r = Chat.answer(S, 'سعر WE Gold 600 للموظفين', {});
    const ground = r.html.replace(/<[^>]+>/g, ' ');
    const substituted = 'سعر WE Gold Home 600 بعد خصم الموظفين 452.41 ج، وNitro 15 أرخص منها بكتير.';
    check('WZ-23 outside-selection composer text rejected', Chat.validateFinal(substituted, r.selection, ground) === false, '');
  }
  { // WZ-24 double fail -> exact admission
    const U = Uof('اغلى باقة محفظة فاتورة');
    const v = Chat._verifySelection(S, U, sel(['space-super-100'], { metric: 'priciest' }), Chat._typedStateOf(S, {}), {});
    check('WZ-24 double fail abstains with exact admission', v.verdict === 'abstain' && v.recompute_count === 1 && v.trace.selected.length === 0 && (v.abstainText || '').indexOf(ADMISSION) === 0, JSON.stringify(v.trace));
  }

  /* ---------- أ. حالات RCA الأصلية ---------- */
  { // WZ-15 (RCA-07)
    const r = Chat.answer(S, 'ازاي الغي الباقة دي؟', {});
    check('WZ-15 deictic cancel clarifies (RCA-07)', r.selectionTrace.verdict === 'clarify' && chkOf(r, 'referent').result === 'fail' && r.trace.stateIn.referent_count === 0 && r.selectionTrace.selected.length === 0 && !/\*\d/.test(r.html), strip(r.html).slice(0, 140));
  }
  { // WZ-16 (RCA-17)
    const rs = conv(['سعر WE Gold 600 كام', 'طب ودي فيها كام جيجا؟']);
    const r = rs[1], t = strip(r.html);
    const refs = (r.ctx.state && r.ctx.state.referents) || [];
    check('WZ-16 twin variants labeled (RCA-17)', r.trace.stateIn.referent_count === 2 && chkOf(r, 'referent').result === 'pass' && /Home|Standalone/.test(chkOf(r, 'referent').detail) && refs.length === 2 && refs.every(x => x.variant_label) && t.includes('150') && t.includes('30'), t.slice(0, 180));
  }
  { // WZ-26 (RCA-18)
    const rs = conv(['ارخص باقة موبايل', 'طب ونت البيت؟']);
    const r = rs[1];
    check('WZ-26 elliptical inherits cheapest (RCA-18)', r.trace.stateOut.transition === 'elliptical' && r.selectionTrace.query.inherited.comparison_metric === 'cheapest' && r.selectionTrace.query.category === 'home' && r.trace.stateOut.referents_cleared === true && (r.ctx.lastPackages || [])[0] === 'space-super-100' && strip(r.html).includes('171'), strip(r.html).slice(0, 160));
  }

  /* ---------- ج. سياق مكتوب النوع (ز) ---------- */
  { // WZ-17 single referent attribute
    const rs = conv(['سعر SUPER 250', 'دي سرعتها كام؟']);
    const r = rs[1], t = strip(r.html);
    check('WZ-17 single referent resolves and names itself', r.trace.stateIn.referent_count === 1 && chkOf(r, 'referent').result === 'pass' && t.includes('SUPER 250') && t.includes('30'), t.slice(0, 160));
  }
  { // WZ-18 two referents, deictic cheaper ask
    const rs = conv(['قارن SUPER 250 وSUPER 200', 'طب ودي أرخص؟']);
    const r = rs[1], t = strip(r.html);
    check('WZ-18 two referents never silent [0]', r.trace.stateIn.referent_count === 2 && (r.selectionTrace.verdict === 'clarify' || (chkOf(r, 'referent').result === 'pass' && /SUPER/.test(t))), t.slice(0, 180));
  }
  { // WZ-19 deictic code ask, no context
    const r = Chat.answer(S, 'كود إلغاء الباقة دي', {});
    check('WZ-19 deictic code clarifies', r.selectionTrace.verdict === 'clarify' && chkOf(r, 'referent').result === 'fail' && r.selectionTrace.selected.length === 0, strip(r.html).slice(0, 140));
  }
  { // WZ-25 typed state shape over 3 turns
    const rs = conv(['سعر WE Gold 600 كام', 'طب ودي فيها كام جيجا؟', 'طب وسعرها كام؟']);
    const st = rs[2].ctx.state;
    const fields = ['intent', 'service_line', 'category', 'payment_type', 'customer_type', 'metric', 'system_id', 'product_ids', 'referents', 'scenario', 'turn'];
    check('WZ-25 typed state complete, turn=3', fields.every(f => f in st) && st.turn === 3 && rs[2].trace.stateOut.turn === 3 && st.referents.every(x => x.variant_label) && JSON.stringify(rs[2].ctx.lastPackages) === JSON.stringify(st.product_ids), JSON.stringify(Object.keys(st)));
  }
  { // WZ-27 priciest elliptical
    const rs = conv(['اغلى باقة موبايل', 'طب ونت البيت؟']);
    const r = rs[1];
    check('WZ-27 elliptical inherits priciest -> ELITE', r.trace.stateOut.transition === 'elliptical' && r.selectionTrace.query.inherited.comparison_metric === 'priciest' && (r.ctx.lastPackages || [])[0] === 'space-elite-3000' && strip(r.html).includes('3,990'), strip(r.html).slice(0, 160));
  }
  { // WZ-28 correction drops the corrected referent
    const rs = conv(['سعر Gold 600', 'لا قصدي Gold 890']);
    const r = rs[1];
    check('WZ-28 correction rebuilds on 890', r.trace.stateOut.transition === 'correction' && !(r.ctx.state.referents || []).some(x => /gold-.*-600/.test(x.product_id)) && (r.ctx.lastPackages || []).some(id => /890/.test(id)), strip(r.html).slice(0, 140));
  }
  { // WZ-29 correction of category keeps the metric
    const rs = conv(['ارخص موبايل', 'لا قصدي نت البيت']);
    const r = rs[1];
    check('WZ-29 correction keeps cheapest, fixes category', r.trace.stateOut.transition === 'correction' && r.selectionTrace.query.category === 'home' && (r.selectionTrace.query.inherited.comparison_metric === 'cheapest' || r.ctx.state.metric === 'cheapest') && (r.ctx.lastPackages || [])[0] === 'space-super-100', strip(r.html).slice(0, 160));
  }
  { // WZ-30 topic switch kills stale referents
    const rs = conv(['سعر SUPER 250', 'ايه اكواد المحفظة؟']);
    const r = rs[1];
    check('WZ-30 topic switch, no SUPER leak', r.trace.stateOut.transition === 'topic_switch' && r.trace.stateOut.referents_cleared === true && !(r.selectionTrace.selected || []).includes('space-super-250') && /WE Pay|محفظة/.test(strip(r.html)), strip(r.html).slice(0, 140));
  }
  { // WZ-31 reset context
    const rs = conv(['ارخص باقة نت للبيت', 'ابدأ من جديد', 'طب ودي بكام؟']);
    check('WZ-31 reset then deictic clarifies', rs[1].trace.stateOut.transition === 'reset' && rs[2].trace.stateIn.turn === 0 && rs[2].trace.stateIn.referent_count === 0 && rs[2].selectionTrace.verdict === 'clarify', strip(rs[2].html).slice(0, 120));
  }
  { // WZ-32 clear question is context-independent
    const rs = conv(['ارخص باقة موبايل', 'سعر WE Space SUPER 250 كام؟']);
    const r = rs[1], inh = r.selectionTrace.query.inherited || {};
    check('WZ-32 clear question ignores mobile context', r.trace.stateOut.transition === 'clear' && !inh.comparison_metric && !inh.category && !inh.payment_type && (r.ctx.lastPackages || []).includes('space-super-250') && strip(r.html).includes('450.30'), strip(r.html).slice(0, 160));
  }
  { // WZ-33 forged client query/state rejected server-side
    const forgedQo = { system_id: 'nitro', category: 'mobile', intent: 'price', signals: ['client-system:nitro'] };
    const forgedState = { intent: 'price', category: 'mobile', system_id: 'nitro', referents: [{ product_id: 'nitro-15', variant_label: 'HACKED 1 جنيه' }], turn: 99, evil: '<script>' };
    const qo = QC.validateClientQuery(forgedQo, 'سعر WE Gold 600', forgedState);
    const stW = QC.sanitizeClientState(forgedState);
    const st = stW && stW.state;
    const sv = apiChat._verifyServerSelection(qo, ['nitro-15'], 0);
    check('WZ-33 forged client claims re-derived server-side', qo.system_id === 'we-gold' && !(qo.signals || []).some(s => /client-system/.test(s)) && st && !('evil' in st) && JSON.stringify(st).indexOf('HACKED') === -1 && st.referents.every(r => !('variant_label' in r)) && (qo.signals || []).some(s => /state:inherited_dropped:conflict/.test(s)) && sv.checks.some(c => c.result === 'fail'), JSON.stringify({ sys: qo.system_id, signals: qo.signals }));
  }
  { // WZ-34 reference-only follow-up (cancel code of a twin referent)
    const rs = conv(['سعر Gold 600', 'طب كود إلغائها؟']);
    const r = rs[1], t = strip(r.html);
    check('WZ-34 referent code ask resolves or asks variant', r.trace.stateOut.transition === 'reference' && (r.selectionTrace.verdict === 'clarify' || chkOf(r, 'referent').result === 'pass') && /Gold|جولد|نسخة/.test(t), t.slice(0, 180));
  }

  console.log('\nWZ: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
