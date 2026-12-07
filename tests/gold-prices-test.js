/* WE Gold prices — Amr 2026-12-07 (screenshot 153853): Gold selling prices
   come from his adopted official Gold tables (152557 Home / 152558
   Standalone), never from a self-computed excl×1.14. Every Gold price
   presentation shows BOTH labeled prices: قبل الخصم (regular) and
   بعد خصم الموظفين 50% (staff), with deposits/totals stating their base.
   Run: node tests/gold-prices-test.js */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const storeMap = {};
global.localStorage = {
  getItem: k => (k in storeMap ? storeMap[k] : null),
  setItem: (k, v) => { storeMap[k] = String(v); },
  removeItem: k => { delete storeMap[k]; }
};
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = url => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });

const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
const Advisor = require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
const KB = require(path.join(ROOT, 'vercel-site/api/_kb.js'));

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + extra : ''); }
}
function strip(h) { return String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); }
function money(v) { return S.fmtMoney(v); }

/* Image-extracted ground truth (152557 top table = Home, 152558 = Standalone):
   [price_incl قبل الخصم, staff50 بعد خصم 50%, deposit المبلغ التأميني] */
const IMG = {
  'gold-home-300': [383, null, 300], 'gold-home-600': [751.86, 452.41, 600],
  'gold-home-890': [1108.90, 664.72, 890], 'gold-home-1200': [1490.58, 891.67, 1200],
  'gold-home-1500': [1859.94, 1111.30, 1500], 'gold-home-2300': [2844.90, 1697, 2300],
  'gold-standalone-300': [383, null, 300], 'gold-standalone-600': [752.40, 452.41, 600],
  'gold-standalone-890': [1110, 664.72, 890], 'gold-standalone-1200': [1492, 891.67, 1200],
  'gold-standalone-1500': [1861.30, 1111.30, 1500], 'gold-standalone-2300': [2847, 1697, 2300]
};
/* Home matrix (152557 lower tables) spot cells */
const MATRIX_REG = { '150': { '300': 383, '600': 751.86 }, '250': { '890': 1108.90, '1200': 1490.58 }, '750': { '2300': 2844.90 }, '1500': { '2300': 3768 } };
const MATRIX_STAFF = { '150': { '600': 451.86 }, '250': { '890': 663.90, '1200': 890.58 }, '750': { '2300': 1695 }, '1500': { '2300': 2243.41 } };

(async () => {
  await S.loadKnowledge();
  const ask = (q, ctx) => Chat.answer(S, q, ctx || {});

  /* 1) KB equals the image tables exactly, every Gold package confirmed */
  const gold = S.getSystem('we-gold');
  check('gold system exists', !!gold);
  Object.keys(IMG).forEach(id => {
    const p = S.getPackage(id);
    const [incl, staff, dep] = IMG[id];
    check(id + ' price_incl = image', p && p.price_incl === incl, p && String(p.price_incl));
    check(id + ' staff50 = image', p && (p.staff50_price_incl || null) === staff, p && String(p.staff50_price_incl));
    check(id + ' deposit = image', p && p.deposit_egp === dep, p && String(p.deposit_egp));
    check(id + ' price_confirmed set', !!(p && p.price_confirmed), p && String(p.price_confirmed));
    check(id + ' selling price is not nominal×1.14', p && Math.abs(p.price_incl - Math.round(p.price_excl_nominal * 1.14 * 100) / 100) > 1);
  });
  Object.keys(MATRIX_REG).forEach(gb => Object.keys(MATRIX_REG[gb]).forEach(t =>
    check('matrix reg ' + t + 'x' + gb, gold.matrices.gold_home_regular_price_incl.rows_super_gb[gb][t] === MATRIX_REG[gb][t])));
  Object.keys(MATRIX_STAFF).forEach(gb => Object.keys(MATRIX_STAFF[gb]).forEach(t =>
    check('matrix staff ' + t + 'x' + gb, gold.matrices.gold_home_staff50_price_incl.rows_super_gb[gb][t] === MATRIX_STAFF[gb][t])));

  /* 2) Every Gold tier chat price answer: both labeled prices, image values */
  const tiers = [300, 600, 890, 1200, 1500, 2300];
  tiers.forEach(t => {
    ['home', 'standalone'].forEach(v => {
      const id = 'gold-' + v + '-' + t;
      const [incl, staff] = IMG[id];
      const r = ask(v === 'home' ? 'سعر جولد هوم ' + t : 'سعر جولد ستاندالون ' + t);
      const txt = strip(r.html);
      check(id + ' answer shows image price ' + money(incl), txt.includes(money(incl)), txt.slice(0, 200));
      if (staff) {
        check(id + ' labeled قبل الخصم', txt.includes('قبل الخصم'), txt.slice(0, 200));
        check(id + ' labeled بعد خصم الموظفين 50% = ' + money(staff), txt.includes('بعد خصم الموظفين 50%') && txt.includes(money(staff)), txt.slice(0, 240));
        check(id + ' totals state base قبل الخصم', txt.includes('على السعر قبل الخصم'), txt.slice(0, 300));
      } else {
        check(id + ' notes staff discount starts at 600', txt.includes('خصم الموظفين 50% يبدأ من باقة 600'), txt.slice(0, 240));
      }
      /* te.eg computed equivalent must never be presented as the selling price */
      const off = S.getPackage(id).official;
      if (off) {
        check(id + ' te.eg line is review-only', txt.includes('للمراجعة فقط') && txt.includes('مش سعر البيع'), txt.slice(0, 300));
        check(id + ' no «الرسمي على te.eg: ' + money(off.incl) + ' شامل الضريبة» as price', !txt.includes('الرسمي على te.eg: ' + money(off.incl) + ' شامل الضريبة — أكّد'), txt.slice(0, 300));
      }
    });
  });

  /* 3) The exact screenshot case: Standalone 600 */
  let r = ask('سعر WE Gold Standalone 600');
  let txt = strip(r.html);
  check('screenshot case: 752.40 is the labeled قبل الخصم selling price', txt.includes('قبل الخصم') && txt.includes('752.40'), txt.slice(0, 240));
  check('screenshot case: 684 only as computed review reference', txt.includes('684.00') && txt.includes('حسابيًا') && txt.includes('مش سعر البيع'), txt.slice(0, 320));
  check('screenshot case: staff 452.41 labeled', txt.includes('بعد خصم الموظفين 50%') && txt.includes('452.41'), txt.slice(0, 240));

  /* 4) Comparison cells show both prices */
  r = ask('قارن جولد هوم 600 مع جولد ستاندالون 600');
  txt = strip(r.html);
  check('compare: قبل الخصم row', txt.includes('السعر قبل الخصم'), txt.slice(0, 240));
  check('compare: بعد خصم الموظفين 50% row with 452.41', txt.includes('بعد خصم الموظفين 50%') && txt.includes('452.41'), txt.slice(0, 300));
  check('compare: both selling prices', txt.includes('751.86') && txt.includes('752.40'), txt.slice(0, 240));

  /* 5) Matrix answers label both bases */
  r = ask('جولد هوم 890 مع سوبر 400 بكام');
  txt = strip(r.html);
  check('matrix: regular 1,337 labeled قبل الخصم', txt.includes('1,337') && txt.includes('قبل الخصم'), txt.slice(0, 240));
  check('matrix: staff counterpart 799.29 labeled', txt.includes('بعد خصم الموظفين 50%') && txt.includes('799.29'), txt.slice(0, 300));
  r = ask('سعر الموظفين جولد 600 مع سوبر 250');
  txt = strip(r.html);
  check('matrix staff: 557.99 labeled بعد الخصم', txt.includes('557.99') && txt.includes('بعد خصم الموظفين 50%'), txt.slice(0, 240));
  check('matrix staff: regular counterpart 930 labeled قبل الخصم', txt.includes('930') && txt.includes('قبل الخصم'), txt.slice(0, 300));

  /* 6) Server facts carry both prices + review-only te.eg (Gemini grounding) */
  const facts = KB.factsForRequest('سعر جولد ستاندالون 600', { packages: ['gold-standalone-600'], systems: [], listSystem: null, codes: [], procedures: [], fees: [], usage: false });
  check('server facts: قبل الخصم 752.4', facts.includes('قبل الخصم') && facts.includes('752.4'), facts.slice(0, 300));
  check('server facts: بعد خصم الموظفين 50% 452.41', facts.includes('بعد خصم الموظفين 50%') && facts.includes('452.41'), facts.slice(0, 300));
  check('server facts: te.eg computed is review-only, not selling price', facts.includes('حسابيًا للمراجعة فقط') && facts.includes('مش سعر البيع'), facts.slice(0, 400));

  /* 7) Advisor WhatsApp summary labels both prices for a Gold rec */
  const p600 = S.getPackage('gold-standalone-600');
  const rec = { p: p600, system: gold, price: p600.price_incl, first: S.firstPayment(p600), quota: S.quotaGB(p600), reasons: [] };
  const wa = Advisor.whatsappSummary(S, rec, {}, '');
  check('advisor whatsapp: قبل الخصم label', wa.includes('قبل الخصم') && wa.includes('752.40'), wa.slice(0, 240));
  check('advisor whatsapp: بعد خصم الموظفين 50% 452.41', wa.includes('بعد خصم الموظفين 50%') && wa.includes('452.41'), wa.slice(0, 300));
  const pitch = Advisor.pitchFor(S, rec, {});
  check('advisor pitch: staff note labeled', pitch.includes('بعد خصم الموظفين 50%') && pitch.includes('452.41'), pitch.slice(0, 240));

  /* 8) App surfaces (source-level): cards/compare/whatsapp label both prices */
  const appSrc = fs.readFileSync(path.join(ROOT, 'app-v2-source.js'), 'utf8');
  check('app priceBlock labels قبل الخصم', appSrc.includes('السعر قبل الخصم'));
  check('app staff box labeled بعد خصم الموظفين 50%', appSrc.includes('بعد خصم الموظفين 50%'));
  check('app compare has staff row', appSrc.includes("row('بعد خصم الموظفين 50%'"));
  check('app whatsapp labels قبل الخصم', appSrc.includes('قبل الخصم') && appSrc.includes('السعر بعد خصم الموظفين 50%'));
  check('app officialLine states selling price', appSrc.includes('مش سعر البيع؛ سعر البيع الشامل المؤكد هو المعروض عندنا'));

  /* 9) Gold strip + tier-300 surfaces state where the staff discount starts
     (Space publish audit nit, 2026-12-07): the strip pairing «من 383» with
     «خصم 50% — من 452.41» read as contradictory because the staff discount
     starts at tier 600, not 300. No price values changed. */
  check('strip: banner states discount starts at 600 with from-price', appSrc.includes('خصم الموظفين 50% يبدأ من باقة 600: من 452.41 ج/شهر'));
  check('strip: no contradictory bare «خصم 50% للموظفين من باقة 600» pairing', !appSrc.includes('وخصم 50% للموظفين من باقة 600'));
  check('card/detail: priceStrip Gold-300 box «يبدأ من باقة 600»', appSrc.includes("label: 'خصم الموظفين 50%', value: 'يبدأ من باقة 600'"));
  check('card: compact first-line carries the starts-at-600 note', appSrc.includes('· خصم الموظفين 50% يبدأ من باقة 600'));
  check('whatsapp: Gold-300 note line', appSrc.includes("L.push('👔 خصم الموظفين 50% يبدأ من باقة 600')"));
  check('compare: Gold-300 staff cell says يبدأ من باقة 600', appSrc.includes("(goldNoStaff(p) ? 'يبدأ من باقة 600' : '—')"));
  r = ask('قارن جولد هوم 300 مع جولد هوم 600');
  txt = strip(r.html);
  check('chat compare 300v600: 300 cell يبدأ من باقة 600', txt.includes('يبدأ من باقة 600'), txt.slice(0, 320));
  check('chat compare 300v600: 600 staff 452.41 labeled', txt.includes('بعد خصم الموظفين 50%') && txt.includes('452.41'), txt.slice(0, 320));
  check('chat compare 300v600: both selling prices 383/751.86', txt.includes('383') && txt.includes('751.86'), txt.slice(0, 320));
  const p300 = S.getPackage('gold-home-300');
  const rec300 = { p: p300, system: gold, price: p300.price_incl, first: S.firstPayment(p300), quota: S.quotaGB(p300), reasons: [] };
  check('advisor pitch 300: starts-at-600 note', Advisor.pitchFor(S, rec300, {}).includes('خصم الموظفين 50% يبدأ من باقة 600'));
  check('advisor whatsapp 300: starts-at-600 note', Advisor.whatsappSummary(S, rec300, {}, '').includes('خصم الموظفين 50% يبدأ من باقة 600'));
  check('advisor pitch 600: still both labeled prices', Advisor.pitchFor(S, rec, {}).includes('بعد خصم الموظفين 50%') && Advisor.pitchFor(S, rec, {}).includes('452.41'));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
