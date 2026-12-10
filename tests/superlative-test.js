/* Superlative + ranking battery (2026-12-10 Amr defect: «اغلى نظام فاتوره»
   answered Indigo Open). أغلى/أرخص/أكبر/أسرع must COMPUTE over current
   sellable packages; grandfather packages appear only in explicitly
   old/grandfather-scoped asks, reference-only. Expectations are derived
   from the KB at runtime (no hardcoded winners except Amr's Gold table
   ground truth: 2300 Standalone 2,847 / staff 1,697).
   Run: node tests/superlative-test.js */
const fs = require('fs'); const path = require('path'); const ROOT = path.join(__dirname, '..');
const storeMap = {};
global.localStorage = { getItem: k => (k in storeMap ? storeMap[k] : null), setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
const Search = require(path.join(ROOT, 'vercel-site/js/search.js'));
const Adv = require(path.join(ROOT, 'vercel-site/js/advisor.js'));

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + extra : ''); }
}
function strip(h) { return String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
const GF_NAMES = ['Indigo', 'انديجو', 'تيليفونت', 'أهلاوي', 'اهلاوي', 'كيكس القديم', 'تظبيط القديم', 'Grandfather', '12 قرش'];
function noGF(txt) { return !GF_NAMES.some(n => txt.includes(n)); }
function eff(p) { const pr = S.priceOf(p); if (pr != null) return pr; const ex = S.priceExclOf ? S.priceExclOf(p) : null; if (ex == null) return null; const s = S.systemOfPackage(p.id); if (s && s.division === 'Mobile') return null; return Math.round(ex * 1.14 * 100) / 100; }
function mEq(x) { const pr = eff(x.p); if (pr == null) return null; return x.p.period === 'annual' ? Math.round(pr / 12 * 100) / 100 : x.p.period === 'quarterly' ? Math.round(pr / 3 * 100) / 100 : pr; }
function pool(filterFn) {
  return S.allPackages(true).map(p => ({ p, sys: S.systemOfPackage(p.id) })).filter(x => x.sys && filterFn(x));
}
function sellableData(x) { return !S.isGrandfather(x.p) && x.p.category !== 'addon' && x.p.category !== 'device' && x.p.category !== 'recharge' && !/add-?on/i.test(x.p.name) && mEq(x) != null && mEq(x) > 0; }
function quotaOk(x) { const q = S.quotaGB(x.p, x.sys.division === 'Mobile' ? 'mobile' : undefined); return q != null && q >= (x.sys.division === 'Mobile' ? 0.5 : 1); }
function headline(r) { const id = r && r.ctx && r.ctx.lastPackages && r.ctx.lastPackages[0]; return id ? S.getPackage(id) : null; }

(async () => {
  await S.loadKnowledge();
  const ask = (q, ctx) => Chat.answer(S, q, ctx || {});

  /* ---- Amr's exact defect, permanent golden case ---- */
  let r = ask('اغلى نظام فاتوره');
  let t = strip(r.html);
  check('AMR اغلى نظام فاتوره → Gold Standalone 2300 headline', headline(r) && headline(r).id === 'gold-standalone-2300', t.slice(0, 200));
  check('AMR figures 2,847 + staff 1,697', t.includes('2,847') && t.includes('1,697'), t.slice(0, 240));
  check('AMR no grandfather anywhere', noGF(t) && !t.includes('موقوفة'), t.slice(0, 240));
  check('AMR home-internet labeled too (Life bill + ELITE disclosure)', t.includes('WE Life 2850') && t.includes('ELITE'), t.slice(0, 400));

  /* dialect / phrasing variants of the same ask */
  ['أغلى نظام فاتورة', 'ايه اغلى نظام فاتوره', 'مين أغلى باقة فاتورة', 'أعلى سعر باقة فاتورة', 'أكبر سعر نظام فاتورة', 'أغلي نظام فاتوره', 'اغللى نظام فاتوره'].forEach(q => {
    const rr = ask(q); const tt = strip(rr.html);
    check('variant «' + q + '» → Gold 2300, no GF', headline(rr) && headline(rr).id === 'gold-standalone-2300' && noGF(tt), tt.slice(0, 160));
  });

  /* ---- billing scopes ---- */
  r = ask('ارخص نظام كارت'); t = strip(r.html);
  check('ارخص نظام كارت → Nitro 15, no GF', headline(r) && headline(r).id === 'nitro-15' && noGF(t), t.slice(0, 160));
  const cardTop = pool(x => sellableData(x) && quotaOk(x) && x.sys.division === 'Mobile' && S.groupOfPackage(x.p, x.sys) === 'card').sort((a, b) => mEq(b) - mEq(a))[0];
  r = ask('اغلى نظام كارت'); t = strip(r.html);
  check('اغلى نظام كارت → computed card winner, no GF', headline(r) && headline(r).id === cardTop.p.id && noGF(t), (headline(r) || {}).id + ' vs ' + cardTop.p.id);
  r = ask('ارخص نظام فاتوره'); t = strip(r.html);
  check('ارخص نظام فاتوره → labeled dual, mobile bill winner 383, no GF', t.includes('383') && t.includes('موبايل') && t.includes('نت بيت') && noGF(t), t.slice(0, 200));

  /* ---- categories ---- */
  r = ask('اغلى انترنت منزلى'); t = strip(r.html);
  check('اغلى انترنت منزلى → ELITE 3TB 3,990', headline(r) && headline(r).id === 'space-elite-3000' && t.includes('3,990'), t.slice(0, 160));
  r = ask('أغلى باقة موبايل'); t = strip(r.html);
  check('أغلى باقة موبايل → Gold 2300', headline(r) && headline(r).id === 'gold-standalone-2300' && noGF(t), t.slice(0, 160));
  r = ask('أرخص باقة موبايل'); t = strip(r.html);
  check('أرخص باقة موبايل → Nitro 15, no GF', headline(r) && headline(r).id === 'nitro-15' && noGF(t), t.slice(0, 160));
  r = ask('أغلى WE Gold'); t = strip(r.html);
  check('أغلى WE Gold → Standalone 2300', headline(r) && headline(r).id === 'gold-standalone-2300' && t.includes('1,697'), t.slice(0, 160));
  r = ask('أرخص باقة في جولد'); t = strip(r.html);
  check('أرخص باقة في جولد → 383', t.includes('383') && noGF(t), t.slice(0, 160));
  r = ask('أكبر سعة نت بيت'); t = strip(r.html);
  check('أكبر سعة نت بيت → ELITE 3000GB', headline(r) && headline(r).id === 'space-elite-3000' && t.includes('3000'), t.slice(0, 160));
  r = ask('أسرع نت بيت'); t = strip(r.html);
  check('أسرع نت بيت → ELITE 1000Mbps', headline(r) && headline(r).id === 'space-elite-3000' && t.includes('1000'), t.slice(0, 160));
  const mobBig = pool(x => sellableData(x) && quotaOk(x) && x.sys.division === 'Mobile').sort((a, b) => (S.quotaGB(b.p, 'mobile') || 0) - (S.quotaGB(a.p, 'mobile') || 0))[0];
  r = ask('أكبر سعة موبايل'); t = strip(r.html);
  check('أكبر سعة موبايل → computed quota winner', headline(r) && S.quotaGB(headline(r), 'mobile') === S.quotaGB(mobBig.p, 'mobile') && noGF(t), (headline(r) || {}).id + ' vs ' + mobBig.p.id);
  r = ask('أغلى باقة شركات'); t = strip(r.html);
  check('أغلى باقة شركات → corporate winner, no GF', headline(r) && S.groupOfPackage(headline(r), S.systemOfPackage(headline(r).id)) === 'corp' && noGF(t), t.slice(0, 160));
  r = ask('أرخص باقة شركات'); t = strip(r.html);
  check('أرخص باقة شركات → corporate, no GF', headline(r) && S.groupOfPackage(headline(r), S.systemOfPackage(headline(r).id)) === 'corp' && noGF(t), t.slice(0, 160));
  r = ask('أغلى باقة خط ارضي'); t = strip(r.html);
  check('أغلى باقة خط ارضي → Ardy 80 (annual sticker, monthly-equiv 94.39 disclosed)', headline(r) && /ardy.*80/.test(headline(r).id) && t.includes('94.39') && t.includes('1,132.70'), t.slice(0, 200));
  r = ask('أرخص باقة خط ارضي'); t = strip(r.html);
  check('أرخص باقة خط ارضي → Ardy 40 45.60', t.includes('45.60') && noGF(t), t.slice(0, 160));
  r = ask('أغلى باقة مكالمات'); t = strip(r.html);
  check('أغلى باقة مكالمات → voice winner with minutes, no GF', headline(r) && /دقيقة/.test(t) && noGF(t), t.slice(0, 200));
  r = ask('most expensive mobile package'); t = strip(r.html);
  check('most expensive mobile package → Gold 2300', headline(r) && headline(r).id === 'gold-standalone-2300', t.slice(0, 160));

  /* ---- ambiguous superlative: labeled per-category winners ---- */
  r = ask('اغلى باقة'); t = strip(r.html);
  check('اغلى باقة (ambiguous) → labeled categories', t.includes('موبايل') && t.includes('إنترنت منزلي') && t.includes('خط أرضي') && noGF(t), t.slice(0, 240));
  check('اغلى باقة (ambiguous) → ELITE + Gold both shown', t.includes('ELITE') && t.includes('WE Gold'), t.slice(0, 300));

  /* ---- grandfather scope: reference-only ---- */
  const gfTop = pool(x => S.isGrandfather(x.p) && x.p.category !== 'device' && x.p.category !== 'addon' && mEq(x) != null).sort((a, b) => mEq(b) - mEq(a))[0];
  r = ask('اغلى باقة قديمة'); t = strip(r.html);
  check('اغلى باقة قديمة → computed GF winner + موقوفة + successor', headline(r) && headline(r).id === gfTop.p.id && t.includes('موقوفة') && t.includes('البديل الحالي'), t.slice(0, 240));
  const gfCheap = pool(x => S.isGrandfather(x.p) && x.p.category !== 'device' && x.p.category !== 'addon' && mEq(x) != null).sort((a, b) => mEq(a) - mEq(b))[0];
  r = ask('أرخص باقة قديمة'); t = strip(r.html);
  check('أرخص باقة قديمة → computed GF cheapest + موقوفة', headline(r) && headline(r).id === gfCheap.p.id && t.includes('موقوفة'), t.slice(0, 240));
  r = ask('أغلى باقة في انديجو'); t = strip(r.html);
  check('أغلى باقة في انديجو → Indigo 860 reference-only', t.includes('Indigo 860') && t.includes('موقوفة') && t.includes('البديل الحالي'), t.slice(0, 240));
  r = ask('عاوز اشترى انديجو اوبن'); t = strip(r.html);
  check('sell Indigo → refused with successor', t.includes('موقوفة') && t.includes('البديل'), t.slice(0, 200));

  /* ---- follow-ups ---- */
  const r1 = ask('اغلى نظام فاتوره');
  const r2 = ask('طب وارخص واحد؟', r1.ctx); t = strip(r2.html);
  check('follow-up طب وارخص واحد؟ → cheapest bill mobile 383', headline(r2) && Math.abs(mEq({ p: headline(r2), sys: S.systemOfPackage(headline(r2).id) }) - 383) < 0.01 && noGF(t), t.slice(0, 200));
  const r3 = ask('طب واكبر سعة؟', r2.ctx); t = strip(r3.html);
  check('follow-up طب واكبر سعة؟ → Gold 2300 200GB in scope', t.includes('200 جيجا') && noGF(t), t.slice(0, 240));
  const rc = ask('قارن جولد 600 مع جولد 890');
  const rp = ask('مين اغلى فيهم؟', rc.ctx); t = strip(rp.html);
  check('مين اغلى فيهم؟ → 890 wins the pair', headline(rp) && /890/.test(headline(rp).name) && t.includes('الأغلى فيهم'), t.slice(0, 200));
  const rp2 = ask('مين ارخص فيهم؟', rc.ctx); t = strip(rp2.html);
  check('مين ارخص فيهم؟ → 600 wins the pair', headline(rp2) && /600/.test(headline(rp2).name), t.slice(0, 200));

  /* ---- sibling paths: search ranking + advisor never leak GF ---- */
  check('parseIntent priciest', Search.parseIntent('اغلى نظام فاتوره').type === 'priciest');
  const sr = Search.searchAll(S, 'اغلى نظام فاتوره');
  const topPkg = sr.packages && sr.packages[0];
  check('searchAll priciest top is sellable current', !!topPkg && !S.isGrandfather(topPkg.item), topPkg ? topPkg.item.id : 'none');
  const advH = Adv.recommend(S, { need: 'home', users: 4, profileId: 'video', budget: 3000, hasLandline: 'yes', tech: 'vdsl', billing: 'any', calls: 'mid', familyLines: 1, gaming: false, tv: false, intl: false });
  const advItems = [advH.top].concat(advH.alternatives || []).filter(Boolean);
  check('advisor home picks all sellable (no GF)', advItems.length > 0 && advItems.every(x => !S.isGrandfather(x.p)), advItems.map(x => x.p.id).join(','));
  const advM = Adv.recommend(S, { need: 'mobile', users: 1, profileId: 'social', budget: 500, hasLandline: 'no', tech: 'vdsl', billing: 'any', calls: 'mid', familyLines: 1, gaming: false, tv: false, intl: false });
  const advMItems = [advM.top].concat(advM.alternatives || []).filter(Boolean);
  check('advisor mobile picks all sellable (no GF)', advMItems.length > 0 && advMItems.every(x => !S.isGrandfather(x.p)), advMItems.map(x => x.p.id).join(','));

  /* ---- 2026-12-10 live spot-check battery (8 verbatim questions) ---- */
  r = ask('عاوز باقة انترنت منزلى فى حدود 500 جنيه واحنا 4 افراد بنتفرج فيديو كتير'); t = strip(r.html);
  check('Q1 budget honesty 500/720GB', t.includes('مفيش باقة في الميزانية دي') && t.includes('480.70') && t.includes('42%'), t.slice(0, 240));
  r = ask('سعر WE Gold 600 كام قبل وبعد خصم الموظفين'); t = strip(r.html);
  check('Q2 Gold 600 both prices labeled', t.includes('751.86') && t.includes('752.40') && t.includes('452.41') && t.includes('قبل الخصم') && t.includes('بعد خصم الموظفين'), t.slice(0, 240));
  r = ask('عاوز اشترى باقة انترنت منزلى بدون خط ارضى'); t = strip(r.html);
  const airNames = (t.match(/WE Air \d+/g) || []).filter((v, i, a) => a.indexOf(v) === i);
  check('Q3 no-landline shows Air range ≥3', airNames.length >= 3 && t.includes('باقات WE Air المتاحة'), airNames.join(','));
  r = ask('قارن بين Space SUPER 250 و OneHome SUPER 2400'); t = strip(r.html);
  check('Q4 comparison monthly-equivalent verdict', t.includes('المكافئ الشهري') && t.includes('421.83') && t.includes('أوفر شهريًا') && !t.includes('4,611.70'), t.slice(0, 320));
  check('Q4 annual quota normalized (200GB/mo)', t.includes('200 جيجا/شهر'), t.slice(0, 320));
  r = ask('قارن بين SUPER 250 و SUPER 3600 سنوي'); t = strip(r.html);
  check('Q4b mixed monthly/annual never subtracts raw', !/أرخص بـ[0-9,]+\.[0-9]{2} ج،/.test(t.replace('أوفر شهريًا', '')) && t.includes('المكافئ الشهري'), t.slice(0, 320));
  r = ask('سعر باقة WE Ultra Mega 9999 كام'); t = strip(r.html);
  check('Q5 fake name honest not-found first', t.startsWith('📌 مفيش باقة بالاسم') && !t.includes('أقرب باقة لطلبك'), t.slice(0, 240));
  check('Q5 lists real ULTRA tiers, no MEGA headline', t.includes('ULTRA 250GB') && !t.includes('MEGA 250GB'), t.slice(0, 300));
  r = ask('سعر باقة ULTRA 9999 كام'); t = strip(r.html);
  check('Q5b fake tier not-found + real tiers', t.includes('برقم 9999') && t.includes('ULTRA 250GB'), t.slice(0, 240));
  r = ask('عاوز ابيع باقة تيليفونت لعميل'); t = strip(r.html);
  check('Q6 sell Telephonet refused + OneHome successor', t.includes('موقوفة') && t.includes('البديل الحالي') && t.includes('OneHome'), t.slice(0, 240));
  /* every GF system, Arabic + English sell phrasings */
  const GF_SELL = [
    ['تيليفونت', 'OneHome'], ['تليفونت', 'OneHome'], ['Telephonet', 'OneHome'],
    ['انديجو اوبن', 'WE Gold'], ['Indigo Open', 'WE Gold'], ['انديجو بلس', 'WE Gold'], ['انديجو هوم', 'OneHome'], ['انديجو سي ال', 'WE Gold'],
    ['اهلاوي', 'Super Kix'], ['Ahlawy', 'Super Kix'],
    ['كيكس القديم', 'Super Kix'], ['اولد كيكس', 'Super Kix'], ['Old Kix', 'Super Kix'], ['نيو كيكس', ''],
    ['تظبيط القديم', ''], ['كنترول القديم', ''], ['جراندفاذر كنترول', ''], ['12 قرش', 'Super Kix'], ['اتناشر قرش', 'Super Kix']
  ];
  GF_SELL.forEach(([name, suc]) => {
    const rr = ask('عاوز ابيع باقة ' + name + ' لعميل'); const tt = strip(rr.html);
    check('GF sell refused «' + name + '»', tt.includes('موقوفة') && tt.includes('البديل') && (!suc || tt.includes(suc)), tt.slice(0, 160));
    const rr2 = ask('عايز اشترك في ' + name); const tt2 = strip(rr2.html);
    check('GF subscribe refused «' + name + '»', tt2.includes('موقوفة'), tt2.slice(0, 160));
  });
  r = ask('كود الغاء Nitro X ايه'); t = strip(r.html);
  check('Q7 Nitro X both codes + conflict warning', t.includes('*990*21#') && t.includes('*990*51#') && t.includes('اختلاف'), t.slice(0, 240));
  r = ask('ازاى افتح محفظة WE Pay وايه الرسوم'); t = strip(r.html);
  check('Q8 WE Pay honest admission, no invented fees', t.includes('مش مسجلة عندي') && !/رسوم الفتح\s*\d/.test(t), t.slice(0, 240));

  console.log('\nSUPERLATIVE: ' + pass + '/' + (pass + fail));
  if (fail) process.exit(1);
})();
