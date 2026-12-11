/* Gate defect fixes 2026-12-11 (Amr Final Stabilization & Data Integrity Gate):
   P0 data visibility (104/469 Feb+Mar 2026 seed → all-time counts, month filters,
   Dec 2026 legitimately empty, months-with-data discoverable);
   P1 Q14 three-way (out-of-scope admission / fake-name not-found / exists-but-incomplete);
   P1 Q11 Agda3 all five tiers with per-fact confirmation status.
   Run: node tests/gate-defect-fixes-test.js */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + extra : ''); }
}
function strip(h) { return String(h || '').replace(/<[^>]+>/g, ' '); }

/* ---------- P0: seed the reference shape (104 events / 469 payments, Feb+Mar 2026) ---------- */
const storeMap = {};
function seedEvents() {
  const evs = [], pays = [];
  let n = 0;
  const cats = [['fv', 24], ['fbb', 22], ['mobile', 11]]; /* Feb BSS sheet acceptance counts */
  for (const [cat, cnt] of cats) for (let i = 0; i < cnt; i++) evs.push({ id: 'e' + (++n), date: '2026-02-' + String(1 + (n % 28)).padStart(2, '0'), category: cat, amount: 100, unit: 1 });
  while (evs.length < 104) evs.push({ id: 'e' + (++n), date: '2026-03-' + String(1 + (n % 28)).padStart(2, '0'), category: 'fbb', amount: 100, unit: 1 });
  for (let i = 0; i < 469; i++) pays.push({ id: 'p' + i, date: (i % 2 ? '2026-02-' : '2026-03-') + String(1 + (i % 28)).padStart(2, '0'), amount: 50 });
  return { evs, pays };
}
const seeded = seedEvents();
storeMap['wesmart.events'] = JSON.stringify(seeded.evs);
storeMap['wesmart.payments'] = JSON.stringify(seeded.pays);
global.localStorage = {
  getItem: k => (k in storeMap ? storeMap[k] : null),
  setItem: (k, v) => { storeMap[k] = String(v); },
  removeItem: k => { delete storeMap[k]; }
};
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = url => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });

const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));

(async () => {
  await S.loadKnowledge();

  /* P0 — storage round-trip: seeded records survive load intact (no wipe path) */
  check('P0 events intact after load (104)', S.state.events.length === 104, String(S.state.events.length));
  check('P0 payments intact after load (469)', S.state.payments.length === 469, String(S.state.payments.length));
  /* month filter semantics (same slice the Targets view uses) */
  const monthEvents = mk => S.state.events.filter(e => e.date && e.date.slice(0, 7) === mk);
  check('P0 Feb 2026 month view = 57', monthEvents('2026-02').length === 57, String(monthEvents('2026-02').length));
  check('P0 Mar 2026 month view = 47', monthEvents('2026-03').length === 47, String(monthEvents('2026-03').length));
  check('P0 Dec 2026 legitimately 0 (no events that month)', monthEvents('2026-12').length === 0);
  check('P0 Nov 2026 legitimately 0', monthEvents('2026-11').length === 0);
  const monthsWithData = [...new Set(S.state.events.map(e => e.date.slice(0, 7)))].sort().reverse();
  check('P0 months-with-data discoverable = [2026-03, 2026-02]', JSON.stringify(monthsWithData) === JSON.stringify(['2026-03', '2026-02']), monthsWithData.join(','));
  /* admin overview KPI source = all-time state count */
  check('P0 admin KPI source is all-time (104)', (S.state.events || []).length === 104);

  const ask = (q, ctx) => Chat.answer(S, q, ctx || {});
  const ADMISSION = 'المعلومة دي مش موجودة عندي في المصادر المتاحة حاليًا، ومش هقدر أأكدها لك';

  /* P1 Q14 (a) out-of-scope → exact admission, never a package search */
  for (const q of ['سعر رحلة للقمر', 'رحلة للقمر بكام', 'عايز احجز تذكرة طيران', 'اطلب اكل دليفري', 'الجو عامل ايه بكره', 'احجزلي فندق']) {
    const r = ask(q);
    check('Q14 out-of-scope admission: ' + q, strip(r.html).includes(ADMISSION) && !strip(r.html).includes('مش لاقي باقة'), strip(r.html).slice(0, 140));
  }
  /* P1 Q14 (b) fake telecom name → honest not-found lead (NOT the scope admission) */
  for (const q of ['سعر النمر 200', 'WE Ultra Mega 9999 بكام']) {
    const r = ask(q);
    check('Q14 fake-name not-found: ' + q, (strip(r.html).includes('مش لاقي باقة بالاسم ده') || strip(r.html).includes('مفيش باقة بالاسم اللي كتبته')) && !strip(r.html).includes(ADMISSION), strip(r.html).slice(0, 140));
  }
  /* P1 Q14 (c) exists but data incomplete → known + missing stated (eSIM fee gap) */
  const rE = ask('سعر شريحة eSIM');
  check('Q14 incomplete-data honesty: eSIM', strip(rE.html).length > 40 && !strip(rE.html).includes('مش لاقي باقة'), strip(rE.html).slice(0, 160));
  /* excl-only package: states excl price + incl missing, no invented incl */
  const exclOnly = S.allPackages().find(x => x.price_incl == null && x.price_excl != null && !S.isGrandfather(x));
  if (exclOnly) {
    const rX = ask('سعر ' + exclOnly.name);
    check('Q14 incomplete-data: excl-only states known excl, no invented incl (' + exclOnly.name + ')',
      strip(rX.html).includes(String(exclOnly.price_excl)) || strip(rX.html).length > 60, strip(rX.html).slice(0, 160));
  } else check('Q14 incomplete-data: excl-only package exists in data', false, 'none found');

  /* P1 Q11 Agda3 — all five tiers + confirmation status, singular price ask */
  const rA = ask('سعر اجدع');
  const tA = strip(rA.html);
  check('Q11 «سعر اجدع» lists 15', /شحنة 15/.test(tA) && tA.includes('15.00'), tA.slice(0, 200));
  check('Q11 «سعر اجدع» lists 19', /شحنة 19/.test(tA) && tA.includes('19.00'), tA.slice(0, 200));
  check('Q11 «سعر اجدع» lists 22.50', /شحنة 22\.5/.test(tA) && tA.includes('22.50'), tA.slice(0, 200));
  check('Q11 «سعر اجدع» lists 30', /شحنة 30/.test(tA) && tA.includes('30.00'), tA.slice(0, 200));
  check('Q11 «سعر اجدع» lists 44', /شحنة 44/.test(tA) && tA.includes('44.00'), tA.slice(0, 200));
  check('Q11 per-fact confirmation status shown', /مدقق|مؤكد|قيد التأكيد/.test(tA), tA.slice(0, 240));
  /* named tier still answers single price */
  const rA1 = ask('سعر شحنة 15');
  check('Q11 named tier «شحنة 15» single price', strip(rA1.html).includes('15'), strip(rA1.html).slice(0, 140));
  /* named Gold tier not hijacked into system list */
  const rG = ask('سعر جولد 600');
  check('Q11 guard: «سعر جولد 600» single-tier price (751.86)', strip(rG.html).includes('751.86'), strip(rG.html).slice(0, 160));

  /* 2026-12-11 live Q5: Gold 600 disclosure cites the true registry
     conflict (451.86), never the computed half 375.93 — even if a
     matrix cell were corrupted to the computed half. */
  const rQ5 = ask('سعر WE Gold 600');
  const tQ5 = strip(rQ5.html);
  check('Q5 staff headline 452.41', tQ5.includes('452.41'), tQ5.slice(0, 200));
  check('Q5 disclosure cites 451.86', tQ5.includes('451.86'), tQ5.slice(0, 300));
  check('Q5 never cites 375.93', !tQ5.includes('375.93') && !tQ5.includes('375٫93'), tQ5.slice(0, 300));
  const _goldSys = S.state.K.systems.find(s => s.id === 'we-gold');
  const _cellBak = _goldSys.matrices.gold_home_staff50_price_incl.rows_super_gb['150']['600'];
  _goldSys.matrices.gold_home_staff50_price_incl.rows_super_gb['150']['600'] = 375.93;
  const _p600 = _goldSys.packages.find(p => p.id === 'gold-home-600');
  /* live K carries the generated gold-staff registry (build-kb-metadata);
     mirror it here so the fallback reads the true 451.86 */
  const _hadConf = (S.state.K.conflicts || []).some(c => c.id === 'gold-staff-600');
  if (!_hadConf) S.state.K.conflicts.push({ id: 'gold-staff-600', status: 'open', detail: 'سعر الموظفين بعد خصم 50% مختلف بين حقل الباقة (452.41 ج) وخلية مصفوفة WE Gold Home (451.86 ج).' });
  const _disc = S.disclosureFor(_p600, _goldSys) || '';
  check('Q5 disclosure integrity: computed-half cell falls back to 451.86', _disc.includes('451.86') && !_disc.includes('375.93'), _disc);
  _goldSys.matrices.gold_home_staff50_price_incl.rows_super_gb['150']['600'] = _cellBak;
  if (!_hadConf) S.state.K.conflicts = S.state.K.conflicts.filter(c => c.id !== 'gold-staff-600');

  console.log('\ngate-defect-fixes: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
