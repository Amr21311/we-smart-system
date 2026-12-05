/* FRESH fuzz round for the zero-error package sweep (2026-12-05).
   60+ phrasings NOT in any other battery: dialect, glued/typo, chains, budget edges, traps.
   Oracle-driven where possible (effPrice / cheapest-adequate from data).
   Run: node tests/fuzz-zero.js */
const fs = require('fs'); const path = require('path'); const ROOT = path.join(__dirname, '..');
const storeMap = {};
global.localStorage = { getItem: k => (k in storeMap ? storeMap[k] : null), setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
const coachData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/sales-coach.json'), 'utf8'));
S.coach = () => coachData;

const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const money = v => S.fmtMoney(v);
let attempts = 0, pass = 0; const failures = [];
function ask(q, ctx) { attempts++; return Chat.answer(S, q, ctx || {}); }
function check(name, cond, extra) { if (cond) pass++; else failures.push(name + ' :: ' + String(extra || '').slice(0, 220)); }
function hid(r) { return (r.ctx && r.ctx.lastPackages && r.ctx.lastPackages[0]) || null; }

(async () => {
  await S.loadKnowledge();
  const systems = S.getSystems(false);
  const all = []; systems.forEach(sys => S.visiblePackages(sys).forEach(p => all.push({ p, sys })));
  const byId = {}; all.forEach(e => { byId[e.p.id] = e; });
  function eff(p, sys) { const pr = S.priceOf(p); if (pr != null) return pr; const ex = S.priceExclOf(p); return (ex != null && sys.division !== 'Mobile') ? Math.round(ex * 1.14 * 100) / 100 : null; }
  function expectPkg(name, q, id, ctx) {
    const e = byId[id]; const r = ask(q, ctx); const txt = strip(r.html);
    check(name + ' headline', hid(r) === id, 'want ' + id + ' got ' + hid(r) + ' :: ' + txt.slice(0, 160));
    const ef = eff(e.p, e.sys);
    if (ef != null) check(name + ' price', txt.includes(money(ef)), 'want ' + money(ef) + ' :: ' + txt.slice(0, 160));
    return r;
  }

  /* A. dialect / glued / typo named prices */
  expectPkg('fz-a01', 'سوبر 250 هتكلفني كام', 'space-super-250');
  expectPkg('fz-a02', 'جولد هوم ٦٠٠ بكام يا عم', 'gold-home-600');
  expectPkg('fz-a03', 'لايف٥٧٠ سعرها ايه', 'life-570');
  expectPkg('fz-a04', 'نيترو٢٩ بكام', 'nitro-29');
  expectPkg('fz-a05', 'ميكس 250 هتكلفني كام', 'mix-250');
  expectPkg('fz-a06', 'اير 290 فاتورة بكام', 'air-post-290');
  expectPkg('fz-a07', 'وان هوم ٢٥٠ سعرها ايه', 'onehome-super-250');
  expectPkg('fz-a08', 'ميجا500 بكام', 'space-mega-500');
  expectPkg('fz-a09', 'جولد ستاندالون ٨٩٠ بكام', 'gold-standalone-890');
  expectPkg('fz-a10', 'اكسترا ١٠٠ بكام', 'addon-extra-100gb');
  expectPkg('fz-a11', 'اردي 80 بكام', 'ardy-80-m');
  expectPkg('fz-a12', 'سوبر250 سعرها ايه', 'space-super-250');
  expectPkg('fz-a13', 'بكام الايليت 3 تيرا', 'space-elite-3000');
  expectPkg('fz-a14', 'سعر جولدد 300', 'gold-home-300');

  /* B. home-quota oracle, fresh numbers + phrasings */
  const homePool = all.filter(({ p, sys }) => sys.division === 'FBB' && !S.isGrandfather(p) && p.category !== 'addon' && p.category !== 'device' && p.period === 'monthly' && eff(p, sys) != null && eff(p, sys) > 0 && S.quotaGB(p));
  const homeCases = [
    ['عاوز باقة للبيت 25 جيجا', 25], ['نت بيت 75 جيجا بكام يا عم', 75], ['باقة بيت 125 جيجا سعرها ايه', 125],
    ['محتاج نت منزلي 350 جيجا', 350], ['باقة بيت 600 جيجا بكام', 600], ['عايز نت بيت 2000 جيجا', 2000],
    ['باقة بيت 2500 جيجا بكام', 2500], ['باقة بيت 10000 جيجا بكام', 10000]
  ];
  homeCases.forEach(([q, Nq], i) => {
    const r = ask(q); const txt = strip(r.html);
    const adq = homePool.filter(({ p }) => S.quotaGB(p) >= Nq).sort((a, b) => eff(a.p, a.sys) - eff(b.p, b.sys))[0];
    if (adq) check('fz-b' + i + ' home-' + Nq, hid(r) === adq.p.id, 'want ' + adq.p.id + ' got ' + hid(r) + ' :: ' + txt.slice(0, 160));
    else {
      const biggest = homePool.slice().sort((a, b) => S.quotaGB(b.p) - S.quotaGB(a.p))[0];
      check('fz-b' + i + ' home-' + Nq + '-honest', hid(r) === biggest.p.id && /مفيش/.test(txt), 'want biggest ' + biggest.p.id + ' + honesty :: ' + txt.slice(0, 160));
    }
  });

  /* C. budget+quota edges */
  const budgetCases = [
    ['باقة بيت 250 جيجا ميزانيتي 449', 250, 449], ['باقة بيت 250 جيجا ميزانيتي 450', 250, 450],
    ['باقة بيت 250 جيجا ميزانيتي 451', 250, 451], ['باقة بيت 100 جيجا معايا 170 جنيه', 100, 170],
    ['باقة بيت 100 جيجا معايا 171 جنيه', 100, 171], ['باقة بيت 400 جيجا ميزانيتي 700', 400, 700],
    ['باقة بيت 400 جيجا ميزانيتي 707', 400, 707]
  ];
  budgetCases.forEach(([q, Nq, B], i) => {
    const r = ask(q); const txt = strip(r.html);
    const adq = homePool.filter(({ p }) => S.quotaGB(p) >= Nq).sort((a, b) => eff(a.p, a.sys) - eff(b.p, b.sys))[0];
    if (eff(adq.p, adq.sys) <= B) check('fz-c' + i, hid(r) === adq.p.id, 'want adequate ' + adq.p.id + ' got ' + hid(r) + ' :: ' + txt.slice(0, 160));
    else {
      const within = homePool.filter(({ p, sys }) => eff(p, sys) <= B).sort((a, b) => S.quotaGB(b.p) - S.quotaGB(a.p) || eff(a.p, a.sys) - eff(b.p, b.sys))[0];
      if (within) check('fz-c' + i, hid(r) === within.p.id && /مش هتغطي/.test(txt) && txt.includes(adq.p.name), 'want within ' + within.p.id + ' + warning + adequate named :: ' + txt.slice(0, 180));
      else check('fz-c' + i, hid(r) === adq.p.id && /مش هتغطي|أقل من أرخص/.test(txt), 'want adequate + below-cheapest warning :: ' + txt.slice(0, 180));
    }
  });

  /* D. chains */
  (function () {
    const r1 = expectPkg('fz-d01', 'سعر سوبر 250', 'space-super-250');
    const r2 = ask('واول فاتورة كام؟', r1.ctx); const t2 = strip(r2.html);
    check('fz-d02 firstpay-chain', t2.includes(money(Math.round(((S.setupOf(byId['space-super-250'].p) || 0) + 450.30) * 100) / 100)), t2.slice(0, 160));
    const r3 = ask('طب واللي بعدها؟', r2.ctx);
    check('fz-d03 next-tier', hid(r3) === 'space-super-300', 'got ' + hid(r3) + ' :: ' + strip(r3.html).slice(0, 160));
    const r4 = ask('قارنها مع ميجا 500', r3.ctx); const t4 = strip(r4.html);
    check('fz-d04 anaphoric-compare', t4.includes('524.40') && t4.includes(money(eff(byId['space-mega-500'].p, byId['space-mega-500'].sys))), t4.slice(0, 200));
  })();
  (function () {
    const r1 = ask('سعر سوبر 100'); const r2 = ask('ميجا 250 سرعتها كام', r1.ctx); const t2 = strip(r2.html);
    check('fz-d05 spec-after-price', hid(r2) === 'space-mega-250' && t2.includes('70 ميجا'), t2.slice(0, 160));
    const r3 = ask('وسعرها كام؟', r2.ctx);
    check('fz-d06 anaphoric-price', strip(r3.html).includes('672.60'), strip(r3.html).slice(0, 160));
  })();
  (function () {
    const r1 = ask('سعر سبيس 250 سنوي');
    check('fz-d07 annual-chain-head', hid(r1) === 'space-a-super-3000', 'got ' + hid(r1));
    const r2 = ask('طب والشهري؟', r1.ctx);
    check('fz-d08 annual-to-monthly', strip(r2.html).includes('450.30'), strip(r2.html).slice(0, 160));
  })();

  /* E. variant traps */
  (function () {
    const r = ask('سعر سوبر 100 سنوي'); const txt = strip(r.html);
    check('fz-e01 annual-none-honest', hid(r) === 'space-super-100' && /مفيش نسخة سنوية/.test(txt), txt.slice(0, 200));
  })();
  expectPkg('fz-e02', 'سعر وان هوم 250 سنوي صوت 50', 'onehome50-a-super-3000');
  (function () {
    const r = ask('سعر وان هوم 250 صوت 45'); const txt = strip(r.html);
    check('fz-e03 voice45-honest', !txt.includes('495.90') || /مفيش|مش موجود|صوت 40|صوت 50/.test(txt), txt.slice(0, 200));
  })();
  expectPkg('fz-e04', 'سعر اير 290 كارت', 'air-pre-290');
  (function () {
    const r = ask('جولد 600 هوم ولا ستاندالون أرخص'); const txt = strip(r.html);
    check('fz-e05 gold-variant-compare', txt.includes('751.86') && txt.includes('752.40'), txt.slice(0, 200));
  })();

  /* F. grandfather traps */
  (function () {
    const r = ask('ابيع للعميل انديجو اوبن'); const txt = strip(r.html);
    check('fz-f01 gf-sell-refusal', /مش متاح|موقوفة/.test(txt) && /Gold|جولد/.test(txt), txt.slice(0, 200));
    const r2 = ask('حول العميل لكيكس القديم'); const t2 = strip(r2.html);
    check('fz-f02 gf-migrate-refusal', /مش متاح|موقوفة/.test(t2) && /Super Kix|سوبر كيكس/.test(t2), t2.slice(0, 200));
    const r3 = ask('سعر اهلاوي 30'); const t3 = strip(r3.html);
    check('fz-f03 gf-tier-honesty', /مفيش باقة.*برقم 30|موقوفة/.test(t3), t3.slice(0, 200));
  })();

  /* G. MB / mobile traps */
  (function () {
    const r = ask('نيترو 10000 ميجا بكام'); const txt = strip(r.html);
    check('fz-g01 mb-exact', hid(r) === 'nitro-150' && txt.includes('10,000 ميجا') && txt.includes('214.29'), txt.slice(0, 180));
    const r2 = ask('عاوز باقة موبايل 5000 ميجا'); const t2 = strip(r2.html);
    check('fz-g02 mb-adequate', hid(r2) === 'nitro-105' && t2.includes('6,250 ميجا'), t2.slice(0, 180));
    const r3 = ask('باقة موبايل 25 جيجا بكام'); const t3 = strip(r3.html);
    check('fz-g03 mob-25', hid(r3) === 'gold-standalone-600' && t3.includes('752.40'), t3.slice(0, 180));
  })();

  /* H. unknown / honesty traps */
  (function () {
    const r = ask('سعر باقة فودافون 100'); const txt = strip(r.html);
    check('fz-h01 competitor-notfound', /مش لاقي|مش موجودة|الشركة التانية|فودافون/.test(txt) && hid(r) !== 'space-super-100', txt.slice(0, 200));
    const r2 = ask('سعر سبيس 999'); const t2 = strip(r2.html);
    check('fz-h02 tier-999', /مفيش باقة.*برقم 999/.test(t2), t2.slice(0, 200));
    const r3 = ask('سعر جولد 450'); const t3 = strip(r3.html);
    check('fz-h03 tier-450', /مفيش باقة.*برقم 450/.test(t3), t3.slice(0, 200));
    const r4 = ask('سعر باقة النت الخارقة 500'); const t4 = strip(r4.html);
    check('fz-h04 fake-brand', /مش لاقي|مش موجودة/.test(t4), t4.slice(0, 200));
  })();

  /* I. list / compare / firstpay traps */
  (function () {
    const r = ask('اسعار النيترو كلها'); const txt = strip(r.html);
    check('fz-i01 nitro-list', txt.includes('50,000 ميجا') && txt.includes('625 ميجا'), txt.slice(0, 180));
    const r2 = ask('قارن بين سوبر 250 وميجا 250 وسبيس 400'); const t2 = strip(r2.html);
    check('fz-i02 compare', t2.includes('450.30') && t2.includes('672.60'), t2.slice(0, 200));
    const r3 = ask('جولد هوم 300 اول فاتورة كام'); const t3 = strip(r3.html);
    check('fz-i03 gold300-firstpay', t3.includes('683'), t3.slice(0, 200));
    const r4 = ask('اير 290 فاتورة اول فاتورة كام'); const t4 = strip(r4.html);
    const fp4 = Math.round(((S.setupOf(byId['air-post-290'].p) || 0) + 370.18) * 100) / 100;
    check('fz-i04 air-firstpay', t4.includes(money(fp4)), 'want ' + money(fp4) + ' :: ' + t4.slice(0, 180));
    const r5 = ask('سعر راوتر الاير الهوائي'); const t5 = strip(r5.html);
    check('fz-i05 air-device', /مرة واحدة/.test(t5), t5.slice(0, 200));
  })();

  /* J. spec traps */
  (function () {
    const r = ask('جولد 600 دقائقها كام'); const txt = strip(r.html);
    check('fz-j01 gold-minutes', txt.includes('3,700') || txt.includes('3700'), txt.slice(0, 200));
    const r2 = ask('لايف 570 فيها كام جيجا'); const t2 = strip(r2.html);
    check('fz-j02 life-quota', hid(r2) === 'life-570' && /250 جيجا/.test(t2), t2.slice(0, 180));
    const r3 = ask('سرعة الايليت كام'); const t3 = strip(r3.html);
    check('fz-j03 elite-speed', t3.includes('1000 ميجا') || t3.includes('1,000 ميجا'), t3.slice(0, 180));
    const r4 = ask('ميكس 250 دقائقها كام'); const t4 = strip(r4.html);
    check('fz-j04 mix-minutes', hid(r4) === 'mix-250' && /دقيقة/.test(t4), t4.slice(0, 180));
  })();

  console.log('FUZZ-ZERO: attempts ' + attempts + ', passed ' + pass + ', failed ' + failures.length);
  failures.forEach(f => console.log('FAIL ' + f));
  process.exit(failures.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
