/* editability-test (2026-12-10): universal admin editability + manual
   billing classification, in Amr's scenario — edit anything, then ask
   the assistant / search / compare and see the new value everywhere.
   Drives the real API handlers (apply-layer + kb-admin + text store)
   through the Phase 5 harness. */
'use strict';
const path = require('path');
const { boot } = require('./helpers/phase5-harness');

let pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + String(extra).slice(0, 400) : ''); }
}
function has(txt, s) { return String(txt || '').includes(s); }
function clone(x) { return JSON.parse(JSON.stringify(x)); }

(async () => {
  const H = await boot();
  const { S, Search, Adv, Chat, KB, factstore } = H;
  const Admin = require(path.join(H.ROOT, 'vercel-site/js/admin.js'));
  const WEText = global.WEText || require(path.join(H.ROOT, 'vercel-site/js/textedit.js'));

  async function applyLayer(layer, why) {
    const r = await H.factsPost({ action: 'apply-layer', layer, numSynced: true, why: why || 'editability-test' });
    if (!r.body || !r.body.ok) throw new Error('apply-layer failed: ' + JSON.stringify(r.body));
    return r.body;
  }
  async function reload() {
    await H.reloadOnce();
    const textMap = await factstore.textProjection();
    if (WEText && WEText.setOverrides) WEText.setOverrides(textMap);
    S.applyTextDataOverrides(textMap);
  }
  function layerWith(mut) {
    const l = clone(S.state.admin);
    mut(l);
    return l;
  }

  await reload();

  /* ---------- 1. editor field coverage: every data field is editable ---------- */
  const DENIED = { id: 1, source_page: 1, source_pages: 1, source_ref: 1, source_notes: 1, billing_uncertain: 1, billing_basis: 1 };
  let uncovered = [];
  S.getSystems(true).forEach(s => {
    (s.packages || []).concat(s.devices || []).forEach(p => {
      const e = S.effectivePackage(p);
      const keys = Admin.collectPackageFieldKeys(e);
      Object.keys(e).forEach(k => {
        if (k.charAt(0) === '_' || DENIED[k]) return;
        if (keys.indexOf(k) === -1) uncovered.push(p.id + ':' + k);
      });
    });
  });
  t('package editor covers every scalar/object field in the data', uncovered.length === 0, uncovered.slice(0, 10).join(','));

  /* ---------- 2. manual billing classification (Amr's scenario) ---------- */
  const mixSys = S.getSystem('we-mix');
  const mixPkg = (mixSys.packages || [])[0];
  const before = S.systemBillingState(mixSys);
  t('WE Mix starts unconfirmed in bill section', before.confirmed === false && S.groupOfPackage(mixPkg, mixSys) === 'bill', JSON.stringify(before));
  const searchBefore = Search.searchAll(S, 'ميكس كارت', {});
  const mixInCardBefore = JSON.stringify(searchBefore.packages || []).includes(mixPkg.id);
  await applyLayer(layerWith(l => {
    l.sysOverrides['we-mix'] = { billing_group: 'card', billing_confirmed: true };
  }), 'billing_classify');
  await reload();
  const mixSys2 = S.getSystem('we-mix');
  const st2 = S.systemBillingState(mixSys2);
  t('manual set: system confirmed + manual', st2.confirmed === true && st2.manual === true, JSON.stringify(st2));
  t('manual set: system moved to card section only', JSON.stringify(S.systemGroups(mixSys2)) === '["card"]', JSON.stringify(S.systemGroups(mixSys2)));
  t('manual set: package group follows system', S.groupOfPackage(S.getPackage(mixPkg.id), mixSys2) === 'card');
  t('manual set: basis is «تصنيف يدوي — عمرو»', S.groupBasis(S.getPackage(mixPkg.id), mixSys2).basis === 'تصنيف يدوي — عمرو');
  const srvMix = KB._loadKb().systems.find(s => s.id === 'we-mix');
  t('manual set: server group agrees', KB._groupOfPackage(srvMix.packages.find(p => p.id === mixPkg.id), srvMix) === 'card');
  const searchAfter = Search.searchAll(S, 'ميكس كارت', {});
  t('manual set: card search now finds the moved package', JSON.stringify(searchAfter.packages || []).includes(mixPkg.id) && !mixInCardBefore, JSON.stringify((searchAfter.packages || []).map(p => p.item && p.item.id)));
  const searchBill = Search.searchAll(S, 'ميكس فاتورة', {});
  t('manual set: bill search excludes the moved package', !JSON.stringify(searchBill.packages || []).includes(mixPkg.id));

  /* re-import preservation: materialized base change cannot clobber manual */
  const baseMix = S.state.K.systems.find(s => s.id === 'we-mix');
  const baseMixPkg = baseMix.packages.find(p => p.id === mixPkg.id);
  const savedGroup = baseMixPkg.billing_group;
  baseMixPkg.billing_group = 'bill';
  t('re-import simulation: manual classification survives materialized change', S.groupOfPackage(S.getPackage(mixPkg.id), S.getSystem('we-mix')) === 'card');
  baseMixPkg.billing_group = savedGroup;

  /* package exception beats system classification */
  await applyLayer(layerWith(l => {
    l.pkgOverrides[mixPkg.id] = { billing_group: 'bill' };
  }), 'billing_classify');
  await reload();
  t('package exception: this package is bill, siblings stay card',
    S.groupOfPackage(S.getPackage(mixPkg.id), S.getSystem('we-mix')) === 'bill' &&
    S.groupOfPackage(S.getPackage(mixSys2.packages[1].id), S.getSystem('we-mix')) === 'card');
  const serverMixSys = KB._loadKb().systems.find(s => s.id === 'we-mix');
  const serverMixPkg = serverMixSys.packages.find(p => p.id === mixPkg.id);
  t('package exception: server agrees', KB._groupOfPackage(serverMixPkg, serverMixSys) === 'bill');
  await applyLayer(layerWith(l => { delete l.pkgOverrides[mixPkg.id]; }), 'billing_classify');
  await reload();

  /* confirm-current clears the unconfirmed state */
  const roaming = S.getSystem('roaming');
  t('roaming starts unconfirmed', S.systemBillingState(roaming).confirmed === false);
  await applyLayer(layerWith(l => {
    l.sysOverrides['roaming'] = { billing_group: S.systemBillingState(roaming).group, billing_confirmed: true };
  }), 'billing_classify');
  await reload();
  t('confirm-current: badge state confirmed', S.systemBillingState(S.getSystem('roaming')).confirmed === true);

  /* ---------- 3. price edit → assistant sees it ---------- */
  await applyLayer(layerWith(l => { l.pkgOverrides['gold-home-600'] = { price_incl: 700 }; }), 'price_edit');
  await reload();
  let a = H.answer('سعر WE Gold 600');
  t('price edit: assistant answers edited 700', has(a.text, '700'), a.text);
  t('price edit: comparison data uses edited price', S.priceOf(S.getPackage('gold-home-600')) === 700);
  const par = H.parity('سعر WE Gold 600');
  t('price edit: client/server facts parity', par.equal);

  /* ---------- 4. rename package + system (IDs/deep links intact) ---------- */
  await applyLayer(layerWith(l => {
    l.pkgOverrides['gold-home-600'] = { price_incl: 700, name: 'WE Gold 600 المعدلة' };
    l.sysOverrides['we-gold'] = { name_ar: 'WE Gold المعدل' };
  }), 'price_edit');
  await reload();
  t('rename: package still addressable by id (deep link intact)', !!S.getPackage('gold-home-600'));
  t('rename: search finds new package name', JSON.stringify(Search.searchAll(S, 'المعدلة', {})).includes('gold-home-600'));
  a = H.answer('سعر WE Gold 600 المعدلة');
  t('rename: assistant answers with new name + edited price', has(a.text, 'المعدلة') && has(a.text, '700'), a.text);
  t('rename: system name edited everywhere', S.getSystem('we-gold').name_ar === 'WE Gold المعدل');
  t('rename: facts parity after renames', H.parity('سعر WE Gold 600').equal);

  /* ---------- 5. structural edits: codes / fees / procedures ---------- */
  const ardy = S.getSystem('we-ardy-home');
  const codesNew = clone(ardy.codes || []);
  codesNew.push({ code: '*999*1#', service: 'خدمة اختبار التعديل' });
  const feesNew = clone(ardy.fees || []);
  feesNew.push({ name: 'رسم اختبار التعديل', amount_incl: 33.5 });
  const procsNew = clone(ardy.procedures || []);
  procsNew.push({ title: 'إجراء اختبار التعديل', steps: ['خطوة الاختبار الأولى المعدلة'], documents: [] });
  await applyLayer(layerWith(l => {
    l.sysOverrides['we-ardy-home'] = { codes: codesNew, fees: feesNew, procedures: procsNew };
  }), 'system_edit');
  await reload();
  a = H.answer('كود خدمة اختبار التعديل');
  t('codes edit: assistant answers new code', has(a.text, '*999*1#'), a.text);
  a = H.answer('رسم اختبار التعديل كام؟');
  t('fees edit: assistant answers new fee 33.5', has(a.text, '33.5'), a.text);
  a = H.answer('إجراء اختبار التعديل');
  t('procedures edit: assistant answers new procedure step', has(a.text, 'خطوة الاختبار الأولى المعدلة'), a.text);
  t('structural edits: server facts parity', H.parity('كود خدمة اختبار التعديل').equal);

  /* ---------- 6. text overlay: procedure step + spec text reach the assistant ---------- */
  const ow = S.getSystem('ownership-transfer') || S.getSystems(true).find(s => (s.procedures || []).length);
  const owId = ow.id;
  await factstore.setFact('text:proc:' + owId + ':0:step:0', { value: { text: 'خطوة معدلة نصيًا للاختبار' }, source_type: 'admin-manual', why: 'editability-test' }, 'admin');
  await factstore.setFact('text:pkg:space-super-100:spec:throttling_note', { value: { text: 'ملحوظة سرعة معدلة للاختبار' }, source_type: 'admin-manual', why: 'editability-test' }, 'admin');
  await KB.refreshFactOverrides(true);
  await reload();
  const owAfter = S.getSystem(owId);
  t('text overlay: procedure step edited in effective data', owAfter.procedures[0].steps[0] === 'خطوة معدلة نصيًا للاختبار', JSON.stringify(owAfter.procedures[0].steps[0]));
  t('text overlay: spec text edited in effective data', S.effectivePackage(S.getPackage('space-super-100')).throttling_note === 'ملحوظة سرعة معدلة للاختبار');
  t('text overlay: server facts carry edited step', KB.renderFacts(KB.sanitizeMeta(Chat.factsMeta(S, 'إجراءات ' + owAfter.name_ar).meta)).includes('خطوة معدلة نصيًا') || H.parity('إجراءات ' + owAfter.name_ar).equal);

  /* ---------- 7. kb_tags + official edits ---------- */
  await applyLayer(layerWith(l => {
    l.pkgOverrides['space-super-100'] = { kb_tags: ['offers'], official: { excl: 150, incl: 171, checked: '2026-12-10' } };
  }), 'price_edit');
  await reload();
  t('kb_tags edit: tags updated', S.kbTags(S.getPackage('space-super-100')).includes('offers'));
  t('official edit: official price updated', S.getPackage('space-super-100').official.incl === 171);
  a = H.answer('سعر WE Space SUPER 100');
  t('official edit: assistant facts carry edited official price', has(a.text, '171'), a.text);

  /* ---------- 8. general content + division + VAT + synonyms + profile + coach ---------- */
  const genCodes = clone(S.state.K.general.codes || []);
  genCodes.push({ code: '*888#', service: 'كود عام للاختبار' });
  const genForms = clone(S.state.K.general.forms || []);
  if (genForms.length) genForms[0].title = 'نموذج معدل للاختبار';
  await applyLayer(layerWith(l => {
    l.generalOverrides = { codes: genCodes, forms: genForms };
    l.divisionOverrides = { Mobile: { name_ar: 'قسم الموبايل المعدل' } };
    l.kbmetaOverrides = { vat_rate: 0.10 };
    l.synonymOverrides = { 'جولد': ['الذهبي المعدل'] };
    l.profileOverrides = { video: { gb_per_user_month: 999 } };
    l.coachOverrides = { 'angry-customer:title': 'عنوان مدرب معدل' };
  }), 'kb_settings_edit');
  await reload();
  a = H.answer('كود عام للاختبار');
  t('general codes edit: assistant answers new general code', has(a.text, '*888#'), a.text);
  t('general forms edit: form title updated', (S.state.K.general.forms || [])[0].title === 'نموذج معدل للاختبار');
  t('division rename: divisionOf shows new name', S.divisionOf(S.getSystem('we-gold')).name_ar === 'قسم الموبايل المعدل');
  const exclOnly = S.getPackage('feat-silver');
  const bd = S.priceBreakdown(exclOnly);
  const exclVal = S.priceExclOf(exclOnly);
  t('VAT edit: derived incl uses 10% rate', exclVal == null || bd.incl === Math.round(exclVal * 1.10 * 100) / 100, JSON.stringify(bd));
  t('VAT edit: server breakdown parity', H.parity('سعر WE Gold 600').equal);
  t('synonym edit: search finds Gold by new alias', JSON.stringify(Search.searchAll(S, 'الذهبي المعدل', {})).includes('we-gold'));
  t('profile edit: usage profile updated', (S.state.K.usage_profiles || []).find(p => p.id === 'video').gb_per_user_month === 999);
  t('coach edit: scenario title updated', S.coach().scenarios.find(x => x.id === 'angry-customer').title === 'عنوان مدرب معدل');

  /* ---------- 9. package move ---------- */
  const movePkg = S.getPackage('space-super-100');
  const fromSys = S.systemOfPackage('space-super-100').id;
  await applyLayer(layerWith(l => { l.pkgMoves['space-super-100'] = 'we-sonic'; }), 'package_move');
  await reload();
  t('move: package now under target system', S.systemOfPackage('space-super-100').id === 'we-sonic');
  const srvSonic = KB._loadKb().systems.find(s => s.id === 'we-sonic');
  const srvSpace = KB._loadKb().systems.find(s => s.id === 'we-space');
  t('move: server index agrees', (srvSonic.packages || []).some(p => p.id === 'space-super-100') && !(srvSpace.packages || []).some(p => p.id === 'space-super-100'));
  a = H.answer('سعر WE Space SUPER 100');
  t('move: assistant still finds the package by name', has(a.text, '171'), a.text);
  await applyLayer(layerWith(l => { delete l.pkgMoves['space-super-100']; }), 'package_move');
  await reload();
  t('move back: package returns to origin', S.systemOfPackage('space-super-100').id === fromSys);

  /* ---------- 10. add/delete system + package, availability/division ---------- */
  await applyLayer(layerWith(l => {
    l.addedSystems.push({ id: 'adm-test-sys', name_ar: 'نظام اختبار التعديل', name_en: 'Editability Test', division: 'Mobile', description: 'نظام للاختبار', packages: [], system_features: [], conditions: [], codes: [], procedures: [], fees: [], faqs: [], cross_refs: [] });
    l.addedPackages['adm-test-sys'] = [{ id: 'adm-test-pkg', name: 'باقة اختبار التعديل', price_incl: 123, tags: [] }];
    l.sysOverrides['adm-test-sys'] = { availability: 'grandfather', division: 'FBB', successor: 'we-space', billing_group: 'bill', billing_confirmed: true };
  }), 'system_add');
  await reload();
  const ts = S.getSystem('adm-test-sys');
  t('add system+package: visible with edited division/availability', !!ts && ts.division === 'FBB' && S.availabilityOf(S.getPackage('adm-test-pkg')) === 'grandfather');
  a = H.answer('سعر باقة اختبار التعديل');
  t('add package: assistant answers its price as GF reference', has(a.text, '123'), a.text);
  await applyLayer(layerWith(l => {
    l.addedSystems = l.addedSystems.filter(s => s.id !== 'adm-test-sys');
    delete l.addedPackages['adm-test-sys'];
    delete l.sysOverrides['adm-test-sys'];
  }), 'system_delete');
  await reload();
  t('delete system: gone from employee data', !S.getSystem('adm-test-sys'));

  /* ---------- 11. validation rejects bad edits ---------- */
  async function expectReject(name, layer) {
    const r = await H.factsPost({ action: 'apply-layer', layer, numSynced: true, why: 'editability-test' });
    t(name, !(r.body && r.body.ok), JSON.stringify(r.body).slice(0, 200));
  }
  await expectReject('validation: billing_group enum enforced', layerWith(l => { l.sysOverrides['we-mix'] = { billing_group: 'xyz' }; }));
  await expectReject('validation: negative fee amount rejected', layerWith(l => { l.sysOverrides['we-ardy-home'] = { fees: [{ name: 'x', amount_incl: -5 }] }; }));
  await expectReject('validation: kb_tags enum enforced', layerWith(l => { l.pkgOverrides['gold-home-600'] = { kb_tags: ['nope'] }; }));
  await expectReject('validation: official negative rejected', layerWith(l => { l.pkgOverrides['gold-home-600'] = { official: { excl: -1 } }; }));
  await expectReject('validation: vat_rate range enforced', layerWith(l => { l.kbmetaOverrides = { vat_rate: 1.5 }; }));
  await expectReject('validation: move to missing system rejected', layerWith(l => { l.pkgMoves['gold-home-600'] = 'no-such-system'; }));
  await reload();
  t('validation: rejected edits left data intact', S.groupOfPackage(S.getPackage(mixPkg.id), S.getSystem('we-mix')) === 'card');

  /* ---------- 12. history + restore + audit ---------- */
  const rec = (await factstore.getAllRecords())['sys:we-mix:billing_group'];
  t('history: billing fact has version history', !!rec && Array.isArray(rec.history) && rec.history.length >= 1, JSON.stringify(rec && rec.history && rec.history.length));
  const kbRes = await H.kb('POST', {}, { op: 'set-fact', fact_key: 'sys:we-mix:billing_group', value: 'corp', why: 'اختبار إدارة المعرفة' });
  t('kb-admin set-fact: billing-system editable', kbRes.statusCode === 200, JSON.stringify(kbRes.body).slice(0, 200));
  await reload();
  t('kb-admin set-fact: system moved to corp + confirmed', S.systemBillingState(S.getSystem('we-mix')).group === 'corp' && S.systemBillingState(S.getSystem('we-mix')).confirmed === true);
  const rec2 = (await factstore.getAllRecords())['sys:we-mix:billing_group'];
  const histIdx = rec2.history.length - 2; /* previous published value */
  const kbRes2 = await H.kb('POST', {}, { op: 'restore', fact_key: 'sys:we-mix:billing_group', source: 'value', history_index: histIdx, why: 'اختبار الاستعادة' });
  t('kb-admin restore: accepted', kbRes2.statusCode === 200, JSON.stringify(kbRes2.body).slice(0, 200));
  await reload();
  t('kb-admin restore: previous classification back', S.systemBillingState(S.getSystem('we-mix')).group === 'card');
  const auditApi = require(path.join(H.API, 'audit.js'));
  const ares = { statusCode: 0, body: null, setHeader() {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await auditApi({ method: 'GET', headers: { authorization: 'Bearer ' + H.AT }, query: { action: 'fact_override_set', limit: '200' } }, ares);
  t('audit: billing edits logged old→new', ares.statusCode === 200 && JSON.stringify(ares.body).includes('sys:we-mix:billing_group'), JSON.stringify(ares.body).slice(0, 200));

  /* ---------- 13. text registry covers doc-engine surfaces ---------- */
  require(path.join(H.ROOT, 'vercel-site/js/text-registry.js'));
  const reg = globalThis.WETextRegistry || {};
  const regKeys = Object.keys(reg);
  t('registry: expanded beyond pre-audit 1665 keys', regKeys.length > 2000, String(regKeys.length));

  /* ---------- 14. billing review UI surface ---------- */
  await reload();
  global.WEUI = { esc: s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), $: () => null, $all: () => [] };
  const bh = Admin.billingHtml();
  const segCount = (bh.match(/data-billseg=/g) || []).length;
  t('billing UI: segmented control for every system (63×3)', segCount === 63 * 3, String(segCount));
  t('billing UI: confirmed badge after manual set', bh.includes('✅ مؤكد يدويًا'));
  t('billing UI: unconfirmed systems listed before confirmed', bh.indexOf('⚠️ غير مؤكد') < bh.indexOf('✅ مؤكد يدويًا'));
  t('billing UI: confirm-current buttons present', bh.includes('data-billconfirm='));
  const seg = Admin.billingSegmented('we-mix', 'card');
  t('billing UI: segmented labels Postpaid/Prepaid/شركات', seg.includes('فاتورة Postpaid') && seg.includes('كارت Prepaid') && seg.includes('شركات'));
  const fs = require('fs');
  const css = fs.readFileSync(path.join(H.ROOT, 'vercel-site/css/style.css'), 'utf8');
  const segCss = css.match(/\.adm-seg \.btn\{[^}]*\}/);
  t('billing UI: segmented buttons ≥44px touch target', !!segCss && /min-height:44px/.test(segCss[0]), segCss && segCss[0]);
  const newCss = css.slice(css.indexOf('.adm-seg'));
  t('billing UI: no font below 11px in new admin CSS', !/font-size:(?:[0-9]|10)px/.test(newCss.slice(0, 2000)));

  console.log('editability-test: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
