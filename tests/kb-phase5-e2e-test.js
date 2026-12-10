/* kb-phase5-e2e-test (WE Smart 3.0 Phase 5): assistant bound to the
   Central Knowledge Base + update-without-retraining proof.
   Drives the real API handlers in process, reloads the client store
   exactly once per approved edit through the manifest/chunk path, and
   checks every surface: chat answer, search, advisor, comparison,
   WhatsApp copy, server facts parity, taxonomy, calculations. */
'use strict';
const fs = require('fs');
const path = require('path');
const { boot } = require('./helpers/phase5-harness');

let pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + String(extra).slice(0, 400) : ''); }
}
function has(txt, s) { return String(txt || '').includes(s); }

(async () => {
  const H = await boot();
  const { S, Search, Adv, Chat, KB } = H;
  const HOME = { need: 'home', hasLandline: 'yes', tech: 'vdsl', billing: 'any', calls: 'mid', familyLines: 1, profileId: 'video' };

  /* ---------- baseline load: single-response part=all (Phase 9 P10)
     or the manifest/chunk path with kb_version keys ---------- */
  const urls0 = await H.reloadOnce();
  t('knowledge load path: part=all envelope or manifest+versioned chunks',
    urls0.some(u => u.includes('part=all')) || (urls0.some(u => u.includes('part=manifest')) && urls0.some(u => /part=0&v=/.test(u))),
    urls0.join(','));
  const base = await H.served();
  t('served payload carries fact_validity + confirmations', !!(base.data.fact_validity && base.data.fact_validity.confirmations));
  t('served payload carries kb_category on packages', base.data.systems.every(s => (s.packages || []).every(p => !!p.kb_category)));
  t('served payload strips internal confirmation_status', !JSON.stringify(base.data).includes('"confirmation_status"'));
  t('served payload strips source_ref provenance', !JSON.stringify(base.data).includes('"source_ref"'));

  /* ---------- taxonomy: 11 explicit categories ---------- */
  const cats = new Set();
  S.allPackages(true).forEach(p => cats.add(S.kbCategory(p)));
  S.getSystems(true).forEach(s => cats.add(S.systemCategory(s)));
  ['mobile', 'home', 'air', 'landline', 'wallet', 'gold', 'devices', 'addons', 'international', 'offers', 'systems'].forEach(c => t('taxonomy category present: ' + c, cats.has(c), [...cats].join(',')));
  const airPkg = S.getPackage('air-290-postpaid') || S.allPackages(true).find(p => S.kbCategory(p) === 'air');
  const spacePkg = S.getPackage('space-super-250');
  t('WE Air package categorized air (not home)', airPkg && S.kbCategory(airPkg) === 'air');
  t('WE Space categorized home FBB (not air)', spacePkg && S.kbCategory(spacePkg) === 'home');
  const mixPlus = S.getPackage('mixplus-250');
  t('Mix Plus primary home with air tag (bundle, never pure Air)', mixPlus && S.kbCategory(mixPlus) === 'home' && S.kbTags(mixPlus).includes('air'));
  const paySys = S.getSystem('we-pay');
  t('WE Pay system categorized wallet', paySys && S.systemCategory(paySys) === 'wallet');
  let a = H.answer('عايز نت للبيت بس من غير خط ارضي');
  t('no-landline home ask routes WE Air, never Ardy', has(a.text, 'WE Air') && !has(a.text, 'Ardy 40'), a.text);
  a = H.answer('عايز محفظة WE Pay، إيه الرسوم؟');
  t('WE Pay ask stays wallet (no package prices invented)', has(a.text, 'WE Pay') || has(a.text, 'محفظة'), a.text);
  a = H.answer('قارنلي بين باقة موبايل وباقة إنترنت منزلي');
  t('category compare separates mobile and home sides', has(a.text, 'موبايل') && (has(a.text, 'منزلي') || has(a.text, 'بيت')), a.text);

  /* ---------- calculation integrity ---------- */
  const gold600 = S.getPackage('gold-home-600');
  const gb = S.priceBreakdown(gold600);
  t('Gold 600 breakdown: incl 751.86 staff 452.41 deposit 600', gb.incl === 751.86 && gb.staff_incl === 452.41 && gb.deposit === 600, JSON.stringify(gb));
  t('Gold 600 first invoice excludes deposit, due includes it', gb.first_invoice === 751.86 && gb.due_at_contracting === 1351.86, JSON.stringify(gb));
  t('Gold 600 staff due itemized', gb.staff_due_at_contracting === 1052.41, String(gb.staff_due_at_contracting));
  const life375 = S.getPackage('life-375');
  const lb = S.priceBreakdown(life375);
  t('Life 375 breakdown incl from KB', lb.incl != null && lb.first_invoice === Math.round((lb.incl + lb.setup) * 100) / 100, JSON.stringify(lb));
  const annual = S.allPackages(true).find(p => p.period === 'annual' && S.priceBreakdown(p).incl != null && S.isRecommendable(p));
  if (annual) {
    const ab = S.priceBreakdown(annual);
    t('annual monthly equivalent is annual/12 (labeled equivalent)', Math.abs(ab.monthly_equivalent - Math.round(ab.incl / 12 * 100) / 100) < 0.01 && ab.twelve_month_total === Math.round((ab.setup + ab.incl) * 100) / 100, JSON.stringify(ab));
  } else t('annual package exists for calculation test', false);
  const dex = S.allPackages(true).find(p => p.id === 'dex-d1005') || S.allPackages(true).find(p => S.installmentPlans(p).length);
  t('installment plans derive monthly from KB total/down/count', !!dex && S.installmentPlans(dex).every(pl => Math.abs(pl.computed_total - pl.total_incl) < 0.05), dex && JSON.stringify(S.installmentPlans(dex)));
  const fee = S.getSystems(true).flatMap(s => s.fees || []).concat(S.state.K.general.fees || []).find(f => f.amount_incl != null && f.amount_excl != null) || (S.state.K.general.fees || [])[0];
  const fb = S.feeBreakdown(fee);
  t('fee breakdown itemizes incl/excl/VAT from KB', !!fb && fb.incl != null && (fb.excl == null || Math.abs(fb.vat_amount - Math.round((fb.incl - fb.excl) * 100) / 100) < 0.01), JSON.stringify(fb));
  a = H.answer('رسوم نقل الخط داخل العقار كام؟');
  t('fee answer itemizes 115.65 from KB fees', has(a.text, '115.65'), a.text);
  a = H.answer('سعر WE Gold 600');
  t('Gold answer carries source line with review date', has(a.text, 'بيانات الشركة الرسمية') && has(a.text, 'آخر مراجعة'), a.text);
  t('Gold answer discloses staff conflict while open', has(a.text, '452.41') && has(a.text, '451.86'), a.text);
  t('no PDF/page provenance in employee answer', !/\.pdf|صفحة \d+|source_ref/.test(a.html), a.text);
  a = H.answer('سعر باقة زينو 999');
  t('unknown package abstains with exact admission', has(a.text, 'المعلومة دي مش موجودة عندي في المصادر المتاحة حاليًا، ومش هقدر أأكدها لك') || has(a.text, 'مش لاقي'), a.text);

  /* ---------- P5-1: price edit propagates within one reload ---------- */
  const v0 = (await H.served()).manifest.kb_version;
  let r = await H.kb('POST', {}, { op: 'set-fact', fact_key: 'pkg:nitro-29:price', value: 47.77, why: 'phase5 propagation test' });
  t('P5-1 price edit accepted', r.statusCode === 200, JSON.stringify(r.body).slice(0, 200));
  const urls1 = await H.reloadOnce();
  const v1 = (await H.served()).manifest.kb_version;
  t('P5-1 kb_version bumped after edit', v1 !== v0, v0 + ' -> ' + v1);
  /* part=all carries kb_version in the envelope (no chunk keys);
     the invariant is: reload re-fetched knowledge AND the store now
     runs the new version (no stale cache served the edit away). */
  t('P5-1 reload fetched fresh knowledge at new version',
    (urls1.some(u => u.includes('part=all')) || urls1.some(u => u.includes('v=' + encodeURIComponent(v1))))
      && String(S.state.kbVersion) === String(v1),
    urls1.join(',') + ' storeKb=' + S.state.kbVersion + ' v1=' + v1);
  const nitro = S.getPackage('nitro-29');
  t('P5-1 store price updated', S.priceBreakdown(nitro).incl === 47.77, String(S.priceBreakdown(nitro).incl));
  a = H.answer('سعر نيترو 29');
  t('P5-1 chat answer uses new price, old price gone', has(a.text, '47.77') && !has(a.text, '41.43'), a.text);
  const sr = Search.searchAll(S, 'نيترو 29');
  const srHit = (sr.packages || []).find(x => x.item.id === 'nitro-29');
  t('P5-1 search result uses new price', !!srHit && srHit.price === 47.77, srHit && String(srHit.price));
  a = H.answer('قارن Nitro 29 مع Nitro 58');
  t('P5-1 comparison uses new price', has(a.text, '47.77'), a.text);
  const par = H.parity('سعر نيترو 29');
  t('P5-1 client/server facts parity after edit', par.equal && has(par.server, '47.77'), par.server.slice(0, 200));
  /* draft edit must stay invisible */
  r = await H.factsPost({ key: 'pkg:nitro-58:price_incl', value: 99.99, approval_status: 'Draft', why: 'phase5 draft test' });
  await H.reloadOnce();
  a = H.answer('سعر نيترو 58');
  t('P5-1 draft price never surfaces', !has(a.text, '99.99'), a.text);
  /* restore */
  r = await H.kb('POST', {}, { op: 'set-fact', fact_key: 'pkg:nitro-29:price', value: 41.43, why: 'phase5 restore' });
  await H.reloadOnce();
  a = H.answer('سعر نيترو 29');
  t('P5-1 restore propagates back', has(a.text, '41.43'), a.text);

  /* ---------- P5-2: new package appears in recommendations ---------- */
  r = await H.kb('POST', {}, { op: 'add-package', system_id: 'we-space', package: { name: 'Phase5 Test 777GB', period: 'monthly', price_incl: 499.99, quota_gb: 777, speed_mbps: 100, kb_category: 'home', billing_group: 'card' } });
  t('P5-2 draft package added', r.statusCode === 200 && r.body.status === 'Draft', JSON.stringify(r.body).slice(0, 200));
  const draftKey = r.body.key;
  const draftId = draftKey.split(':')[2];
  await H.reloadOnce();
  t('P5-2 draft package absent from store', !S.getPackage(draftId));
  a = H.answer('عايز نت بيت 777 جيجا');
  t('P5-2 draft package not recommended', !has(a.text, '777GB'), a.text);
  r = await H.kb('POST', {}, { op: 'transition', fact_key: draftKey, to_status: 'Published', publish_direct: true, why: 'phase5 publish test package' });
  t('P5-2 publish accepted', r.statusCode === 200, JSON.stringify(r.body).slice(0, 200));
  await H.reloadOnce();
  const newPkg = S.getPackage(draftId);
  t('P5-2 published package in store after one reload', !!newPkg && S.priceBreakdown(newPkg).incl === 499.99);
  const rec = Adv.recommend(S, Object.assign({}, HOME, { users: 4, neededGB: 700, budget: 600 }));
  t('P5-2 new package recommendable by advisor', !!rec && (rec.all || []).some(x => x.p.id === draftId), rec && (rec.all || []).map(x => x.p.id).join(','));
  a = H.answer('عايز نت بيت 777 جيجا بميزانية 600');
  t('P5-2 new package surfaces in chat recommendation', has(a.text, '777GB') || has(a.text, '499.99'), a.text);
  const sr2 = Search.searchAll(S, 'Phase5 Test 777');
  t('P5-2 new package searchable', (sr2.packages || []).some(x => x.item.id === draftId));
  const par2 = H.parity('سعر Phase5 Test 777GB');
  t('P5-2 server facts parity for new package', par2.equal, par2.server.slice(0, 200));

  /* ---------- P5-3: expired offer excluded + disclosed ---------- */
  const EK = 'pkg:space-super-250:price';
  r = await H.kb('POST', {}, { op: 'set-validity', fact_key: EK, valid_to: H.addDays(H.today, -1), why: 'phase5 expiry test' });
  t('P5-3 expiry set', r.statusCode === 200 && r.body.fact.state === 'expired', JSON.stringify(r.body.fact && r.body.fact.state));
  await H.reloadOnce();
  const expPkg = S.getPackage('space-super-250');
  t('P5-3 client validity expired + not recommendable', S.validityState(expPkg) === 'expired' && S.isRecommendable(expPkg) === false);
  const rec2 = Adv.recommend(S, Object.assign({}, HOME, { users: 2, neededGB: 250, budget: 500 }));
  t('P5-3 advisor excludes expired SUPER 250', !!rec2 && !(rec2.all || []).some(x => x.p.id === 'space-super-250'), rec2 && (rec2.all || []).map(x => x.p.id).join(','));
  a = H.answer('سعر WE Space SUPER 250');
  t('P5-3 direct ask discloses expired with alternative', has(a.text, 'منتهي'), a.text);
  a = H.answer('أرخص باقة نت للبيت 250 جيجا');
  t('P5-3 expired never headlines cheapest', !has(a.text, 'SUPER 250') || has(a.text, 'منتهي'), a.text);
  const sr3 = Search.searchAll(S, 'أرخص نت بيت 250 جيجا');
  t('P5-3 search cheapest pick excludes expired', !(sr3.packages || []).slice(0, 1).some(x => x.item.id === 'space-super-250' && x.recommendable), JSON.stringify((sr3.packages || []).slice(0, 2).map(x => x.item.id)));
  const par3 = H.parity('سعر WE Space SUPER 250');
  t('P5-3 server facts parity + expired disclosure', par3.equal && has(par3.server, 'منتهي'), par3.server.slice(0, 200));
  /* boundary: valid_to = today is current; valid_from tomorrow is future.
     The expiry above materialized status=Expired, so republish first —
     boundary windows are then judged on a Published fact. */
  r = await H.kb('POST', {}, { op: 'transition', fact_key: EK, to_status: 'Draft', why: 'phase5 boundary republish' });
  r = await H.kb('POST', {}, { op: 'set-validity', fact_key: EK, valid_from: null, valid_to: null, why: 'phase5 boundary republish' });
  r = await H.kb('POST', {}, { op: 'transition', fact_key: EK, to_status: 'Published', publish_direct: true, why: 'phase5 boundary republish' });
  r = await H.kb('POST', {}, { op: 'set-validity', fact_key: EK, valid_from: null, valid_to: H.today, why: 'phase5 boundary today' });
  await H.reloadOnce();
  t('P5-3 boundary valid_to=today stays current', S.validityState(S.getPackage('space-super-250')) === 'current');
  r = await H.kb('POST', {}, { op: 'set-validity', fact_key: EK, valid_from: H.addDays(H.today, 1), valid_to: null, why: 'phase5 future test' });
  await H.reloadOnce();
  t('P5-3 boundary valid_from=tomorrow is future', S.validityState(S.getPackage('space-super-250')) === 'future');
  a = H.answer('سعر WE Space SUPER 250');
  t('P5-3 future offer disclosed with start date, not current', has(a.text, 'مستقبلي') || has(a.text, 'يبدأ'), a.text);
  r = await H.kb('POST', {}, { op: 'set-validity', fact_key: EK, valid_from: null, valid_to: null, why: 'phase5 cleanup' });
  await H.reloadOnce();
  t('P5-3 cleanup restores current', S.validityState(S.getPackage('space-super-250')) === 'current');

  /* ---------- P5-4: conflict resolution stops disclosure ---------- */
  a = H.answer('سعر WE Gold 600');
  t('P5-4 staff conflict disclosed before resolution', has(a.text, '451.86'), a.text);
  r = await H.kb('POST', {}, { op: 'resolve-conflict', conflict_id: 'gold-staff-600', choice: { mode: 'field' }, evidence: 'BSS phase5 test confirmation' });
  t('P5-4 resolve accepted with evidence', r.statusCode === 200, JSON.stringify(r.body).slice(0, 200));
  await H.reloadOnce();
  a = H.answer('سعر WE Gold 600');
  t('P5-4 disclosure stops after resolution', !has(a.text, '451.86') && has(a.text, '452.41'), a.text);
  const par4 = H.parity('سعر WE Gold 600');
  t('P5-4 server parity after resolution', par4.equal && !has(par4.server, '451.86'), par4.server.slice(0, 200));
  r = await H.kb('POST', {}, { op: 'reopen-conflict', conflict_id: 'gold-staff-600', why: 'phase5 reopen test' });
  await H.reloadOnce();
  a = H.answer('سعر WE Gold 600');
  t('P5-4 disclosure returns after reopen', has(a.text, '451.86'), a.text);

  /* ---------- coach guard + WhatsApp copy ---------- */
  const coach = S.coach();
  t('coach payload versioned with KB', !!coach && !!coach.kb_version && !!coach.phase5_note);
  const rec3 = Adv.recommend(S, Object.assign({}, HOME, { users: 2, neededGB: 250, budget: 500 }));
  const wa = Adv.whatsappSummary(S, rec3.top, { budget: 500 }, rec3.math);
  t('WhatsApp copy carries source line', has(wa, 'بيانات الشركة الرسمية'), wa);
  t('WhatsApp copy separates first invoice from due at contracting', has(wa, 'أول فاتورة'), wa);

  /* ---------- regression hook structure ---------- */
  const reg = require('../scripts/kb-regression.js');
  const suites = reg.DEFAULT_SUITES || reg.suitesFromEnv();
  t('regression hook includes phase5 e2e + core batteries', suites.includes('tests/kb-phase5-e2e-test.js') && suites.includes('tests/gold-standard-eval.js') && suites.includes('tests/server-facts-test.js'), suites.join(','));
  t('regression hook suites all exist, no duplicates', new Set(suites).size === suites.length && suites.every(s => fs.existsSync(path.join(H.ROOT, s))));

  console.log('\nkb-phase5-e2e-test: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
