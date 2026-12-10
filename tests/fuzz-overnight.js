/* Chat fuzzing battery — 300+ NEW Egyptian-Arabic phrasings for WE Sales Hub chat engine.
   Judges answers programmatically against data/merged-v4.json:
   - every «X ج/شهر» figure must exist in data (invariant logic reused from qa-sweep2)
   - recommendations must pick current (non-grandfather) packages and cover the stated need or say so honestly
   - unknown topics must admit / not-found, never price a wrong package
   - semantic expectations (cheapest/biggest/codes/procedures) are computed from data, not hardcoded
   Run: node tests/fuzz-overnight.js */
const fs = require('fs'); const path = require('path'); const ROOT = path.join(__dirname, '..');
const storeMap = {};
global.localStorage = { getItem: k => (k in storeMap ? storeMap[k] : null), setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
const WS = require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
const coachData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/sales-coach.json'), 'utf8'));
S.coach = () => coachData;
const raw = JSON.parse(dataTxt);

let pass = 0, fail = 0, phrasings = 0; const failures = [];
function strip(h) { return String(h || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' '); }
function check(name, cond, extra) { if (cond) pass++; else { fail++; failures.push(name + (extra ? ' :: ' + String(extra).slice(0, 240) : '')); } }

/* ---- price-exists invariant (same construction as qa-sweep2) ---- */
const allowedPrices = new Set();
function buildAllowed() {
  S.getSystems(false).forEach(sys => S.visiblePackages(sys).forEach(p => {
    if (S.priceOf(p) == null) return;
    allowedPrices.add(S.priceOf(p)); allowedPrices.add(S.firstPayment(p));
    if (p.period === 'annual') allowedPrices.add(Math.round(S.priceOf(p) / 12 * 100) / 100);
    if (p.staff50_price_incl) allowedPrices.add(p.staff50_price_incl);
  }));
  /* Gold matrix cells (regular + staff) are legitimate monthly figures */
  const gold = S.getSystem('we-gold');
  if (gold && gold.matrices) Object.values(gold.matrices).forEach(mx => {
    Object.values(mx.rows_super_gb || {}).forEach(row => Object.values(row).forEach(v => { if (v != null) allowedPrices.add(v); }));
  });
  /* excl-only + derived (excl×1.14) figures and period monthly
     equivalents are legitimate «ج/شهر» prints (mirror qa-sweep2) */
  S.getSystems(false).forEach(sys => S.visiblePackages(sys).forEach(p => {
    const months = p.period === 'annual' ? 12 : p.period === 'quarterly' ? 3 : p.period === 'semiannual' ? 6 : 1;
    const po = S.priceOf(p);
    if (po != null && months > 1) allowedPrices.add(Math.round(po / months * 100) / 100);
    const ex = S.priceExclOf(p); if (ex == null) return;
    allowedPrices.add(ex);
    if (sys.division !== 'Mobile') {
      const der = Math.round(ex * 1.14 * 100) / 100;
      allowedPrices.add(der);
      if (months > 1) allowedPrices.add(Math.round(der / months * 100) / 100);
      allowedPrices.add(Math.round(((S.setupOf(p) || 0) + der) * 100) / 100);
    }
  }));
  JSON.stringify(raw).replace(/:\s*(\d+\.\d{2})\b/g, (m, v) => { allowedPrices.add(parseFloat(v)); return m; });
}
function invariants(name, r) {
  const txt = strip(r && r.html);
  check(name + ' [nonempty]', txt.trim().length > 3, txt.slice(0, 140));
  check(name + ' [no-undefined]', !/undefined|NaN|\[object/.test(txt), txt.slice(0, 140));
  /* installment answers do arithmetic on user-supplied amounts — verified separately, exempt here */
  if (!/حساب بدون فوائد/.test(txt)) (txt.match(/([\d,]+\.\d{2}) ج\/شهر/g) || []).forEach(s => {
    const v = parseFloat(s.replace(/,/g, ''));
    let ok = false; allowedPrices.forEach(a => { if (Math.abs(a - v) < 0.02) ok = true; });
    check(name + ' [price-exists ' + v + ']', ok, txt.slice(0, 200));
  });
}
function ask(q, ctx, label) { phrasings++; const r = Chat.answer(S, q, ctx || {}); invariants(label || q.slice(0, 44), r); return r; }
function txtOf(r) { return strip(r.html); }

/* ---- data-derived helpers ---- */
const P = id => S.getPackage(id);
const money = v => S.fmtMoney(v);
const priceOfId = id => S.priceOf(P(id));
function sysPkgs(sysId) { const s = S.getSystem(sysId); return S.visiblePackages(s).filter(p => S.priceOf(p) != null && S.priceOf(p) > 0).map(p => ({ p, sys: s })); }
function allCurrent() {
  const out = [];
  S.getSystems(false).forEach(sys => S.visiblePackages(sys).forEach(p => { if (!S.isGrandfather(p) && S.priceOf(p) > 0) out.push({ p, sys }); }));
  return out;
}
function findCode(serviceSub) {
  const nsub = WS.normalize(serviceSub); let hit = null;
  S.getSystems(false).forEach(s => (s.codes || []).forEach(c => { if (!hit && WS.normalize(c.service).includes(nsub)) hit = c; }));
  (raw.general.codes || []).forEach(c => { if (!hit && WS.normalize(c.service).includes(nsub)) hit = c; });
  return hit;
}
const GF_BRANDS = /Indigo|Old Kix|New Kix|تليفونت|أهلاوي|Telephonet|Ahlawy/;
function recJudge(name, r, opts) {
  opts = opts || {};
  const txt = txtOf(r);
  const picks = (r.ctx && r.ctx.lastPackages) || [];
  picks.forEach(id => { const p = P(id); if (p) check(name + ' [pick-current ' + id + ']', !S.isGrandfather(p), txt.slice(0, 180)); });
  if (!opts.allowGFText) check(name + ' [no-gf-brand]', !GF_BRANDS.test(txt), txt.slice(0, 180));
  const needM = txt.match(/احتياج حوالي (\d+) جيجا/) || txt.match(/استهلاكك المتوقع حوالي (\d+) جيجا/) || txt.match(/حوالي (\d+) جيجا\/شهر/);
  if (needM && picks.length) {
    const need = +needM[1]; const p = P(picks[0]); const sys = S.systemOfPackage(p.id);
    const quota = S.quotaGB(p, sys && sys.division === 'Mobile' ? 'mobile' : undefined);
    const honest = /مش هتغطي|هتغطي جزء|أكبر سعة متاحة|زوّد الميزانية|قلل الجودة|مش هيغطي|جزء من الاحتياج/.test(txt);
    check(name + ' [adequacy ' + need + 'GB]', (quota != null && quota >= need) || honest, 'quota=' + quota + ' :: ' + txt.slice(0, 200));
  }
  if (opts.budget && picks.length) {
    const pk = P(picks[0]);
    const pr = pk.period === 'annual' ? S.priceOf(pk) / 12 : S.priceOf(pk);
    check(name + ' [budget ' + opts.budget + ']', pr <= opts.budget || /فوق الميزانية|مش هتغطي|مش هيغطي|أعلى من الميزانية/.test(txt), 'price=' + pr + ' :: ' + txt.slice(0, 200));
  }
  if (opts.division && picks.length) {
    const sys = S.systemOfPackage(picks[0]);
    const okDiv = opts.division === 'Mobile' ? (sys.division === 'Mobile') : (sys.division === 'FBB');
    check(name + ' [division ' + opts.division + ']', okDiv, 'sys=' + sys.id + ' :: ' + txt.slice(0, 180));
  }
  return r;
}
function expectPrice(name, q, ids, ctx) {
  const r = ask(q, ctx, name); const txt = txtOf(r);
  const ok = (Array.isArray(ids) ? ids : [ids]).some(id => txt.includes(money(priceOfId(id))));
  check(name + ' [price]', ok, q + ' :: ' + txt.slice(0, 200));
  return r;
}
function expectUnknown(name, q, ctx) {
  const r = ask(q, ctx, name); const txt = txtOf(r);
  check(name + ' [honest-unknown]', /مش موجودة عندي في المصادر|مش لاقي|مش موجودة|مفيش باقة|هل تقصد|أقدر أساعدك|مش متاح|الشركة التانية/.test(txt), q + ' :: ' + txt.slice(0, 200));
  check(name + ' [no-fake-price]', !/أول فاتورة \(مع رسوم التفعيل\)/.test(txt), q + ' :: ' + txt.slice(0, 200));
  return r;
}
function expectCode(name, q, serviceSub) {
  const r = ask(q, {}, name); const txt = txtOf(r);
  const c = findCode(serviceSub);
  check(name + ' [code-in-data]', !!c, 'no code for ' + serviceSub);
  if (c) {
    const head = String(c.code).slice(0, 5);
    const digs = String(c.code).replace(/[^0-9*#]/g, '').slice(0, 6);
    check(name + ' [code]', txt.includes(head) || txt.includes(digs) || r.html.includes(c.code), q + ' want ' + c.code + ' :: ' + txt.slice(0, 200));
  }
  return r;
}
function expectProc(name, q, titleSub) {
  const r = ask(q, {}, name); const txt = txtOf(r);
  check(name + ' [proc]', txt.includes(titleSub), q + ' want «' + titleSub + '» :: ' + txt.slice(0, 220));
  return r;
}
function expectCoach(name, q, titleSub) {
  const r = ask(q, {}, name); const txt = txtOf(r);
  check(name + ' [coach]', txt.includes(titleSub), q + ' want «' + titleSub + '» :: ' + txt.slice(0, 200));
  return r;
}
function expectRec(name, q, opts) {
  const r = ask(q, (opts && opts.ctx) || {}, name); const txt = txtOf(r);
  check(name + ' [rec]', /الترشيح|ترشيحي|استهلاك العميل|محتاج إيه|أكبر سعة متاحة|أنسب باقة|أرخص باقة.*جيجا|الأرخص|في حدود|مش هتغطي/.test(txt) || (r.chips && r.chips.length > 0), q + ' :: ' + txt.slice(0, 200));
  return recJudge(name, r, opts);
}

(async () => {
  await S.loadKnowledge(); buildAllowed();

  /* ================= 1. PRICES: dialect, typos, English, Arabic-Indic digits, glued ================= */
  expectPrice('fz-p01', 'بقد ايه باقة جولد 600', 'gold-home-600');
  expectPrice('fz-p02', 'كام تمن نيترو 58', 'nitro-58');
  expectPrice('fz-p03', 'تكلفة WE Life 570 كام', 'life-570');
  expectPrice('fz-p04', 'سعرر سوبر 250', 'space-super-250');
  expectPrice('fz-p05', 'سعر جولدد 890', ['gold-home-890', 'gold-standalone-890']);
  expectPrice('fz-p06', 'سعر نيتروو 29', 'nitro-29');
  expectPrice('fz-p07', 'بكام اللايف 800', 'life-800');
  expectPrice('fz-p08', 'price of WE Gold 600', 'gold-home-600');
  expectPrice('fz-p09', 'how much is Nitro 58', 'nitro-58');
  expectPrice('fz-p10', 'what is the price of SUPER 250GB', 'space-super-250');
  expectPrice('fz-p11', 'سعر سوبر250', 'space-super-250');
  expectPrice('fz-p12', 'جولد600 بكام', ['gold-home-600', 'gold-standalone-600']);
  expectPrice('fz-p13', 'نيترو29 بكام', 'nitro-29');
  expectPrice('fz-p14', 'سعر لايف٥٧٠', 'life-570');
  expectPrice('fz-p15', 'بكام باقة النيترو ٥٨', 'nitro-58');
  expectPrice('fz-p16', 'سعر وان هوم ٤٠٠', ['onehome-super-400', 'onehome50-super-400']);
  expectPrice('fz-p17', 'عايز اعرف سعر WE Air 460', ['air-pre-460', 'air-post-460']);
  expectPrice('fz-p18', 'سعر اير 290 فاتورة', 'air-post-290');
  expectPrice('fz-p19', 'سعر اير 290 كارت', 'air-pre-290');
  expectPrice('fz-p20', 'سعر ارضي 80', 'ardy-80-m');
  expectPrice('fz-p21', 'سعر ارضي 80 مسبق ربع سنوي', 'ardy-q-80');
  expectPrice('fz-p22', 'سعر ارضي 50 سنوي', 'ardy-a-50');
  expectPrice('fz-p23', 'سعر الارضي 40', 'ardy-40-m');
  expectPrice('fz-p24', 'سعر سوبر كيكس 52', 'superkix-52');
  expectPrice('fz-p25', 'سعر تظبيط 105', 'tazbeet-105');
  expectPrice('fz-p26', 'سعر كلوب 98', 'club-98');
  expectPrice('fz-p27', 'سعر ميكس 355', 'mix-355');
  expectPrice('fz-p28', 'سعر ميكس بلس 250', 'mixplus-250');
  expectPrice('fz-p29', 'سعر سونيك جيمرز', ['sonic-gamerz', 'sonic-oh-gamerz-voice40']);
  expectPrice('fz-p30', 'سعر ميجا 500', ['space-mega-500', 'onehome-mega-500']);
  expectPrice('fz-p31', 'سعر الترا 250', ['space-ultra-250', 'onehome-ultra-250']);
  expectPrice('fz-p32', 'سعر ماكس 1500', ['space-max-1500', 'onehome-max-1500']);
  expectPrice('fz-p33', 'سعر سوبر 1800 سنوي', ['space-a-super-1800', 'onehome-a-super-1800']);
  expectPrice('fz-p34', 'سعر جولد هوم 1200', 'gold-home-1200');
  expectPrice('fz-p35', 'سعر جولد ستاندالون 1500', 'gold-standalone-1500');
  expectPrice('fz-p36', 'سعر جولد ستاندر 600', 'gold-standalone-600');
  expectPrice('fz-p37', 'سعر النيترو 675', 'nitro-675');
  expectPrice('fz-p38', 'سعر راوتر CPE', 'cpe-vdsl-sv');
  expectPrice('fz-p39', 'سعر جهاز MiFi', ['mifi-mf937', 'mifi-mf927', 'mifi-mf971r', 'wingle-mf79u']);
  expectPrice('fz-p40', 'سعر اكسترا 300', 'extra-300');
  expectPrice('fz-p41', 'سعر باقة اير 1270 بوست بيد', 'air-post-1270');
  expectPrice('fz-p42', 'بكام الوان هوم 250 صوت 50', 'onehome50-super-250');
  expectPrice('fz-p43', 'سعر WE Business Value 175', 'bizval-175');
  expectPrice('fz-p44', 'سعر اجدع شحنة 30', 'agda3-30');
  expectPrice('fz-p45', 'سعر نيترو اكس 75', 'nitrox-plus-75');
  /* first payment / 12-month / pre-VAT phrasings */
  (function () {
    const r = ask('اول فاتورة سوبر 250 كام', {}, 'fz-p46'); check('fz-p46 [firstpay]', txtOf(r).includes(money(S.firstPayment(P('space-super-250')))), txtOf(r).slice(0, 200));
    const r2 = ask('سوبر 250 هيكلفني كام في السنة', {}, 'fz-p47'); check('fz-p47 [12mo]', txtOf(r2).includes(money(S.twelveMonth(P('space-super-250')))), txtOf(r2).slice(0, 200));
    const r3 = ask('سعر جولد 600 قبل الضريبة', {}, 'fz-p48'); check('fz-p48 [excl]', txtOf(r3).includes(money(S.priceExclOf(P('gold-home-600')))), txtOf(r3).slice(0, 200));
    const r4 = ask('هيدفع كام اول مرة في لايف 375', {}, 'fz-p49'); check('fz-p49 [firstpay]', txtOf(r4).includes(money(S.firstPayment(P('life-375')))), txtOf(r4).slice(0, 200));
    const r5 = ask('سعر جولد 890 للموظفين', {}, 'fz-p50');
    const _mxs50 = S.getSystem('we-gold').matrices.gold_home_staff50_price_incl;
    check('fz-p50 [staff]', txtOf(r5).includes(money(P('gold-home-890').staff50_price_incl)) || txtOf(r5).includes(money(_mxs50.rows_super_gb['400']['890'])), txtOf(r5).slice(0, 200));
    const r6 = ask('المبلغ التأميني لجولد 890 كام', {}, 'fz-p51'); check('fz-p51 [deposit]', txtOf(r6).includes(money(P('gold-home-890').deposit_egp)), txtOf(r6).slice(0, 200));
  })();
  /* price of a system (no tier) -> list, not not-found */
  (function () {
    [['fz-p52', 'سعر جولد', 'we-gold'], ['fz-p53', 'سعر الارضي', 'we-ardy-home'], ['fz-p54', 'اسعار الارضي', 'we-ardy-home'],
     ['fz-p55', 'سعر باقة الطفل', 'child-parental-control'], ['fz-p56', 'اسعار السونيك', 'we-sonic'], ['fz-p57', 'سعر النيترو', 'nitro']].forEach(c => {
      const r = ask(c[1], {}, c[0]); const txt = txtOf(r);
      check(c[0] + ' [sys-list]', !/مش لاقي باقة بالاسم ده/.test(txt) && (r.ctx && r.ctx.lastSystem === c[2] || txt.includes(S.getSystem(c[2]).name_ar.split('—')[0].trim())), c[1] + ' :: ' + txt.slice(0, 200));
    });
  })();
  /* unknown / wrong-tier prices stay honest + rule-final */
  (function () {
    const r = expectUnknown('fz-p58', 'سعر باقة XYZ 999'); check('fz-p58 [rule-final]', !r.llm, 'llm=' + r.llm);
    expectUnknown('fz-p59', 'سعر جولد 9999');
    expectUnknown('fz-p60', 'باقة 10000 جيجا بكام');
    const r2 = ask('سعر سوبر 999', {}, 'fz-p61'); check('fz-p61 [tier-honesty]', /مفيش باقة|مش مطابق|اتأكد/.test(txtOf(r2)), txtOf(r2).slice(0, 200));
    const r3 = ask('سعر نيترو 100', {}, 'fz-p62'); check('fz-p62 [tier-honesty]', /مفيش باقة|مش مطابق|اتأكد/.test(txtOf(r3)), txtOf(r3).slice(0, 200));
  })();

  /* ================= 2. LISTS ================= */
  (function () {
    const cases = [
      ['fz-l01', 'قولي باقات الارضي', 'we-ardy-home'], ['fz-l02', 'باقات الاير واسعارها', 'we-air'],
      ['fz-l03', 'قائمة باقات ميكس', 'we-mix'], ['fz-l04', 'باقات الكلوب', 'we-club'],
      ['fz-l05', 'باقات التظبيط', 'tazbeet-new'], ['fz-l06', 'باقات السونيك', 'we-sonic'],
      ['fz-l07', 'اذكر باقات وان هوم', 'we-onehome'], ['fz-l08', 'باقات اللايف واسعارها', 'we-life'],
      ['fz-l09', 'قولي باقات التجوال', 'roaming'], ['fz-l10', 'باقات نيترو اكس', 'nitro-x'],
      ['fz-l11', 'باقات سوبر كيكس', 'super-kix'], ['fz-l12', 'اسعار باقات سبيس', 'we-space'],
      ['fz-l13', 'قولي كل باقات الميكس بلس', 'we-mix-plus'], ['fz-l14', 'باقات الاكسترا', 'we-extra-minutes'],
      ['fz-l15', 'اشرحلي نظام WE Life', 'we-life'], ['fz-l16', 'ايه هي باقة الطفل', 'child-parental-control'],
      ['fz-l17', 'كلمني عن نظام الارضي', 'we-ardy-home'], ['fz-l18', 'معلومات عن WE Air', 'we-air']
    ];
    cases.forEach(c => {
      const r = ask(c[1], {}, c[0]); const txt = txtOf(r);
      const pkgs = sysPkgs(c[2]);
      const ok = (r.ctx && r.ctx.lastSystem === c[2]) || pkgs.some(x => txt.includes(x.p.name)) || txt.includes(S.getSystem(c[2]).name_ar.split('—')[0].trim());
      check(c[0] + ' [list]', ok, c[1] + ' :: ' + txt.slice(0, 200));
    });
    const r = ask('باقات الشركات', {}, 'fz-l19'); check('fz-l19 [business-list]', /Business|شركات/.test(txtOf(r)), txtOf(r).slice(0, 200));
    const r2 = ask('قولي باقات نت الموبايل', {}, 'fz-l20'); check('fz-l20 [mobile-list]', txtOf(r2).includes('1,375 ميجا') && !txtOf(r2).includes('SUPER 100GB'), txtOf(r2).slice(0, 200));
    const r3 = ask('قولي باقات النت المنزلي', {}, 'fz-l21'); check('fz-l21 [home-list]', txtOf(r3).includes('SUPER') && !txtOf(r3).includes('1,375 ميجا'), txtOf(r3).slice(0, 200));
    const r4 = ask('ايه باقات المكالمات', {}, 'fz-l22'); check('fz-l22 [voice-list]', /Super Kix|سوبر كيكس/.test(txtOf(r4)), txtOf(r4).slice(0, 200));
  })();

  /* ================= 3. COMPARISONS ================= */
  (function () {
    function expectCmp(name, q, idA, idB, ctx) {
      const r = ask(q, ctx, name); const txt = txtOf(r);
      check(name + ' [cmp-a]', txt.includes(money(priceOfId(idA))), q + ' :: ' + txt.slice(0, 220));
      check(name + ' [cmp-b]', txt.includes(money(priceOfId(idB))), q + ' :: ' + txt.slice(0, 220));
      return r;
    }
    expectCmp('fz-c01', 'قارن بين سوبر 200 و250', 'space-super-200', 'space-super-250');
    expectCmp('fz-c02', 'الفرق بين لايف 375 وسوبر 250', 'life-375', 'space-super-250');
    expectCmp('fz-c03', 'انهي احسن سوبر 200 ولا سوبر 250', 'space-super-200', 'space-super-250');
    expectCmp('fz-c04', 'انهي ارخص سوبر 200 ولا وان هوم 200', 'space-super-200', 'onehome-super-200');
    expectCmp('fz-c05', 'قارن جولد 300 مع جولد 600', 'gold-home-300', 'gold-home-600');
    expectCmp('fz-c06', 'الفرق بين جولد هوم 600 وستاندر 600', 'gold-home-600', 'gold-standalone-600');
    expectCmp('fz-c07', 'Nitro 29 vs Nitro 58', 'nitro-29', 'nitro-58');
    expectCmp('fz-c08', 'قارن نيترو 300 مع نيترو 675', 'nitro-300', 'nitro-675');
    expectCmp('fz-c09', 'ايه الفرق بين ميجا 250 والترا 250', 'space-mega-250', 'space-ultra-250');
    expectCmp('fz-c10', 'قارن اير 290 كارت مع اير 290 فاتورة', 'air-pre-290', 'air-post-290');
    expectCmp('fz-c11', 'مقارنة بين سوبر كيكس 52 وتظبيط 58', 'superkix-52', 'tazbeet-58');
    expectCmp('fz-c12', 'قارنها مع جولد 890', 'gold-home-600', 'gold-home-890', { lastPackages: ['gold-home-600'], lastSystem: 'we-gold' });
    expectCmp('fz-c13', 'قارنها مع سوبر 400', 'space-super-250', 'space-super-400', { lastPackages: ['space-super-250'], lastSystem: 'we-space' });
    (function () {
      const r = ask('قارن WE Gold Home 600 مع بديل', { lastPackages: ['gold-home-600'], lastSystem: 'we-gold' }, 'fz-c14');
      const goldPrices = sysPkgs('we-gold').filter(x => x.p.id !== 'gold-home-600').map(x => money(S.priceOf(x.p)));
      check('fz-c14 [cmp-alt]', /مقارنة/.test(txtOf(r)) && txtOf(r).includes(money(priceOfId('gold-home-600'))) && goldPrices.some(pr => txtOf(r).includes(pr)), txtOf(r).slice(0, 220));
    })();
    const r = ask('قارنها مع بديل', { lastPackages: ['nitro-29'], lastSystem: 'nitro' }, 'fz-c15');
    check('fz-c15 [cmp-alt]', /مقارنة/.test(txtOf(r)) && txtOf(r).includes(money(priceOfId('nitro-29'))), txtOf(r).slice(0, 220));
    const r2 = ask('الفرق بين الاير والسبيس', {}, 'fz-c16');
    check('fz-c16 [sys-cmp]', /مقارنة/.test(txtOf(r2)) && txtOf(r2).includes(money(priceOfId('space-super-100'))) && /Air/.test(txtOf(r2)), txtOf(r2).slice(0, 220));
    const r3 = ask('الفرق بين جولد ووان هوم', {}, 'fz-c17');
    check('fz-c17 [sys-cmp]', /مقارنة/.test(txtOf(r3)) && /Gold|جولد/.test(txtOf(r3)) && /OneHome|وان هوم/.test(txtOf(r3)), txtOf(r3).slice(0, 220));
    const r4 = ask('قارن انديجو 52 مع سوبر كيكس 52', {}, 'fz-c18');
    check('fz-c18 [gf-cmp-warn]', /موقوفة|Grandfather/.test(txtOf(r4)) && txtOf(r4).includes(money(priceOfId('superkix-52'))), txtOf(r4).slice(0, 220));
    expectCmp('fz-c19', 'قارن بين لايف 570 ولايف 800', 'life-570', 'life-800');
    expectCmp('fz-c20', 'ايهما افضل نيترو 105 ولا نيترو 150', 'nitro-105', 'nitro-150');
    /* fix2 item 6: compare answers must price ONLY the two named tiers. Before the
       zero-sweep/wala fixes these answers leaked the whole Nitro tier list, which
       generated extra dynamic [price-exists] invariant checks (1885 baseline); the
       leaked figures are gone because the answers improved, so the lost coverage is
       restored here as explicit no-leak assertions. */
    (function () {
      const a = txtOf(ask('Nitro 29 vs Nitro 58', {}, 'fz-c07x'));
      check('fz-c07x [cmp-only-named-a]', a.includes(money(priceOfId('nitro-29'))) && a.includes(money(priceOfId('nitro-58'))), a.slice(0, 220));
      check('fz-c07x [cmp-no-leak-300]', !a.includes(money(priceOfId('nitro-300'))) && !a.includes(money(priceOfId('nitro-675'))), a.slice(0, 220));
      check('fz-c07x [cmp-no-leak-150]', !a.includes(money(priceOfId('nitro-150'))) && !a.includes(money(priceOfId('nitro-15'))), a.slice(0, 220));
      const b = txtOf(ask('ايهما افضل نيترو 105 ولا نيترو 150', {}, 'fz-c20x'));
      check('fz-c20x [cmp-only-named-b]', b.includes(money(priceOfId('nitro-105'))) && b.includes(money(priceOfId('nitro-150'))), b.slice(0, 220));
      check('fz-c20x [cmp-no-leak-300]', !b.includes(money(priceOfId('nitro-300'))) && !b.includes(money(priceOfId('nitro-675'))), b.slice(0, 220));
      check('fz-c20x [cmp-no-leak-29]', !b.includes(money(priceOfId('nitro-29'))) && !b.includes(money(priceOfId('nitro-58'))), b.slice(0, 220));
    })();
  })();

  /* ================= 4. RECOMMENDATIONS ================= */
  expectRec('fz-r01', 'احنا سبع اشخاص بنتفرج على النت', { division: 'FBB' });
  expectRec('fz-r02', 'احنا تمن اشخاص بنذاكر وبنلعب', { division: 'FBB' });
  expectRec('fz-r03', 'انا لوحدي بشاهد يوتيوب 6 ساعات كل يوم', { division: 'FBB' });
  expectRec('fz-r04', 'انا ومراتي بنتفرج على نتفليكس كل يوم', { division: 'FBB' });
  expectRec('fz-r05', 'عيلة من 5 افراد استخدامهم سوشيال ويوتيوب', { division: 'FBB' });
  expectRec('fz-r06', 'ابني بيلعب فيفا وبيحمل العاب كتير اجيب ايه', { division: 'FBB' });
  expectRec('fz-r07', 'بشتغل ريموت اجتماعات زووم طول اليوم', { division: 'FBB' });
  expectRec('fz-r08', 'بنتي بتذاكر محاضرات اونلاين اجيب ايه', { division: 'FBB' });
  expectRec('fz-r09', 'والدتي بتستخدم واتساب وسوشيال بس اجيب ايه', { division: 'FBB' });
  expectRec('fz-r10', 'ابويا كبير وبيكلم فيديو مع العيلة بس', { division: 'FBB' });
  expectRec('fz-r11', 'عندي اطفال بيتفرجوا على يوتيوب كتير', { division: 'FBB' });
  expectRec('fz-r12', 'ابني عنده 10 سنين بيفتح يوتيوب اجيب ايه', { division: 'FBB' });
  expectRec('fz-r13', 'احنا 3 اشخاص بنحمل ملفات كبيرة ميزانيتي 600', { budget: 600, division: 'FBB' });
  expectRec('fz-r14', 'عيلة 4 افراد ميزانيتي 300 جنيه بس', { budget: 300, division: 'FBB' });
  expectRec('fz-r15', 'انا لوحدي استخدامي سوشيال خفيف ميزانيتي 200', { budget: 200, division: 'FBB' });
  expectRec('fz-r16', 'عايز نت موبايل يكفيني يوتيوب ساعتين', { division: 'Mobile' });
  expectRec('fz-r17', 'انا طالب بذاكر على الموبايل بس', { division: 'Mobile' });
  expectRec('fz-r18', 'عايز باقة موبايل 50 جيجا', { division: 'Mobile' });
  expectRec('fz-r19', 'محتاج نت موبايل 20 جيجا بميزانية 500', { budget: 500, division: 'Mobile' });
  expectRec('fz-r20', 'عايز 400 جيجا نت بيت بميزانية 900', { budget: 900, division: 'FBB' });
  /* fix2 item 6: the 400GB/900 answer changed across the zero-sweep budget-honesty
     fixes (old figures 606.10/706.80/719 replaced by the exact-quota headline);
     assert the current honest shape explicitly. */
  (function () {
    const t = txtOf(ask('عايز 400 جيجا نت بيت بميزانية 900', {}, 'fz-r20x'));
    check('fz-r20x [exact-quota-headline]', t.includes(money(priceOfId('space-super-400'))) && S.priceOf(P('space-super-400')) <= 900, t.slice(0, 220));
    check('fz-r20x [faster-alt-flagged]', !t.includes(money(priceOfId('life-800'))) || /سرعة أعلى|أسرع/.test(t), t.slice(0, 220));
  })();
  expectRec('fz-r21', 'عايز 100 جيجا بميزانية 150 جنيه', { budget: 150, division: 'FBB' });
  expectRec('fz-r22', 'العميل بيستهلك كتير وعايز يوفر اعمله ايه', {});
  expectRec('fz-r23', 'عاوز نت ميخلصش طول الشهر', {});
  expectRec('fz-r24', 'مراتي بتتفرج على مسلسلات تركي وابني بيحمل ألعاب نجيب ايه', { division: 'FBB' });
  expectRec('fz-r25', 'احنا 8 اشخاص في البيت كلنا على النت', { division: 'FBB' });
  expectRec('fz-r26', 'شخصين بس بنشاهد افلام كل يوم', { division: 'FBB' });
  expectRec('fz-r27', 'انا بلعب بابجي وبحمل تحديثات كتير', { division: 'FBB' });
  expectRec('fz-r28', 'محتاج نت للبيت تحميلات تورنت كتير', { division: 'FBB' });
  expectRec('fz-r29', 'تنصحني بايه انا واخويا بنذاكر وبنلعب', { division: 'FBB' });
  expectRec('fz-r30', 'عيله كبيره يوتيوب والعاب ودراسه', { division: 'FBB' });
  (function () {
    const r = ask('عايز باقة نت للبيت', {}, 'fz-r31'); check('fz-r31 [clarify]', /استهلاك العميل/.test(txtOf(r)), txtOf(r).slice(0, 180));
    const r2 = ask('محتاج انترنت منزلي', {}, 'fz-r32'); check('fz-r32 [clarify]', /استهلاك العميل|محتاج إيه|الترشيح/.test(txtOf(r2)), txtOf(r2).slice(0, 180));
    const r3 = ask('رشحلي باقة لشركة صغيرة 5 موظفين', {}, 'fz-r33'); check('fz-r33 [business-flow]', /شركة/.test(JSON.stringify(r3.chips || [])) || /Business|شركات|محتاج إيه/.test(txtOf(r3)), txtOf(r3).slice(0, 180));
    const r4 = ask('عايز نت بيت وعندي خط ارضي شغال', {}, 'fz-r34'); check('fz-r34 [landline-owned]', /خط أرضي|الترشيح|استهلاك/.test(txtOf(r4)), txtOf(r4).slice(0, 200));
    const r5 = ask('العميل عنده خط ارضي وعايز نت بيت لعيلته', {}, 'fz-r35'); check('fz-r35 [landline-owned]', /خط أرضي|الترشيح/.test(txtOf(r5)), txtOf(r5).slice(0, 200));
    recJudge('fz-r35', r5, { division: 'FBB' });
  })();

  /* ================= 5. CODES (every category) ================= */
  expectCode('fz-k01', 'كود الاستعلام عن الرصيد', 'استعلام عن الرصيد');
  expectCode('fz-k02', 'كود كلمني شكرا', 'كلمني');
  expectCode('fz-k03', 'كود اشتراك نيترو', 'الاشتراك على باقات الإنترنت');
  expectCode('fz-k04', 'ماستر كود جولد', 'ماستر كود WE Gold');
  expectCode('fz-k05', 'كود خصم الموظفين جولد', 'طلب كود خصم الموظفين');
  expectCode('fz-k06', 'ماستر كود سوبر كيكس', 'ماستر كود Super Kix');
  expectCode('fz-k07', 'كود اشتراك تظبيط 46', 'اشتراك تظبيط 46');
  expectCode('fz-k08', 'ماستر كود الكلوب', 'ماستر كود WE Club');
  expectCode('fz-k09', 'كود تحويل فلوس من المحفظة', 'WE Pay: تحويل أموال');
  expectCode('fz-k10', 'كود رصيد المحفظة', 'WE Pay: معلومات عن الرصيد');
  expectCode('fz-k11', 'كود باقة تجوال السعودية', 'باقة تجوال يومية السعودية');
  expectCode('fz-k12', 'كود شحن الرصيد', 'شحن الرصيد');
  expectCode('fz-k13', 'كود تشغيل انتظار المكالمات', 'تشغيل انتظار المكالمات');
  expectCode('fz-k14', 'كود الغاء باقة النيترو', 'إلغاء');
  expectCode('fz-k15', 'كود معرفة المتبقي من الباقة', 'الاستعلام عن الباقة / المتبقي');
  expectCode('fz-k16', 'كود التجديد المبكر نيترو', 'نيترو: التجديد المبكر');
  expectCode('fz-k17', 'كود خدمة العملاء', 'خدمة العملاء');
  expectCode('fz-k18', 'كود اشتراك نيترو اكس', 'الاشتراك/تجديد باقات X');
  expectCode('fz-k19', 'اكواد المحفظة', 'WE Pay: إدارة الحساب');
  expectCode('fz-k20', 'كود سداد فاتورة الارضي من المحفظة', 'سداد فاتورة أرضي');
  (function () {
    const r = ask('ازاي اشحن رصيد', {}, 'fz-k21'); check('fz-k21 [recharge]', /555|شحن/.test(txtOf(r)), txtOf(r).slice(0, 200));
    const r2 = ask('كود تحويل رصيد', {}, 'fz-k22'); check('fz-k22 [transfer]', /تحويل/.test(txtOf(r2)) && /\*/.test(txtOf(r2)), txtOf(r2).slice(0, 200));
    const r3 = ask('كود الغاء خدمة النت الارضي', {}, 'fz-k23'); check('fz-k23 [cancel-code]', /إلغاء|نموذج|111/.test(txtOf(r3)), txtOf(r3).slice(0, 200));
  })();

  /* ================= 6. PROCEDURES ================= */
  expectProc('fz-pr01', 'اوراق نقل ملكية خط متوفى', 'شهادة الوفاة');
  expectProc('fz-pr02', 'اجراءات نقل ملكية خط موبايل', 'نقل ملكية');
  expectProc('fz-pr03', 'اوراق التعاقد على خط ارضي جديد', 'خط أرضي جديد');
  expectProc('fz-pr04', 'ازاي الغي النت الارضي', 'إلغاء');
  expectProc('fz-pr05', 'خطوات استبدال شريحة ضايعة', 'استبدال شريحة');
  expectProc('fz-pr06', 'اوراق اغلاق محفظة WE Pay', 'إغلاق محفظة');
  expectProc('fz-pr07', 'ازاي اعادة تفعيل المحفظة', 'إعادة تفعيل المحفظة');
  expectProc('fz-pr08', 'خطوات نقل الرقم الى WE', 'نقل الرقم');
  expectProc('fz-pr09', 'مستندات تعاقد العميل الاجنبي', 'الأجنبي');
  expectProc('fz-pr10', 'ازاي اشترك في باقة الطفل', 'باقة الطفل');
  expectProc('fz-pr11', 'اجراءات تقسيط جهاز DEX', 'DEX');
  expectProc('fz-pr12', 'فحص تغطية WE Air قبل التعاقد', 'تغطية');
  expectProc('fz-pr13', 'ازاي استبدل قسيمة WE', 'قسيمة');
  expectProc('fz-pr14', 'تعاقد تتبع مركبات ETIT', 'ETIT');
  expectProc('fz-pr15', 'نموذج الغاء خدمة الانترنت الثابت', 'إلغاء');
  expectProc('fz-pr16', 'ازاي انقل الخط الارضي لعنوان تاني', 'نقل الخط');
  expectProc('fz-pr17', 'تغيير الرقم الارضي ازاي', 'تغيير الرقم');
  expectProc('fz-pr18', 'خطوات التعاقد على WE Life', 'WE Life');
  expectProc('fz-pr19', 'ازاي افعل beIN Connect', 'beIN');
  expectProc('fz-pr20', 'طلب خصم الموظفين 50% جولد', 'خصم الموظفين');
  (function () {
    const r = ask('رسوم تركيب خط ارضي', {}, 'fz-pr21'); check('fz-pr21 [fees]', /رسوم|تركيب|خط أرضي|تعاقد/.test(txtOf(r)), txtOf(r).slice(0, 200));
    const r2 = ask('ازاي افتح محفظة WE Pay', {}, 'fz-pr22'); check('fz-pr22 [wallet-open]', /WE Pay|محفظة/.test(txtOf(r2)), txtOf(r2).slice(0, 200));
    const r3 = ask('عايز احول شريحتي ل eSIM', {}, 'fz-pr23'); check('fz-pr23 [esim]', /eSIM|شريحة/.test(txtOf(r3)), txtOf(r3).slice(0, 200));
    const r4 = ask('ازاي افعل eSIM على خطي', {}, 'fz-pr24'); check('fz-pr24 [esim]', /eSIM|شريحة/.test(txtOf(r4)), txtOf(r4).slice(0, 200));
  })();

  /* ================= 7. COACH / OBJECTIONS ================= */
  expectCoach('fz-o01', 'العميل بيقول الباقة غالية اعمل ايه', 'غالية');
  expectCoach('fz-o02', 'العميل بيقول بتسرقوا الجيجات', 'بتسرقوا الجيجات');
  expectCoach('fz-o03', 'العميل بيشتكي الباقة بتخلص بسرعة', 'بتخلص بسرعة');
  expectCoach('fz-o04', 'العميل بيقول النت بيقطع والسرعة وحشة', 'بيقطع');
  expectCoach('fz-o05', 'عميل عصبي بيزعق في الفرع', 'عصبي');
  expectCoach('fz-o06', 'العميل متردد وهيفكر اقفل البيع ازاي', 'إغلاق البيع');
  expectCoach('fz-o07', 'العميل بيقول خدمة العملاء مش بترد', 'مش بترد');
  expectCoach('fz-o08', 'التركيب اتاخر والفني مجاش', 'التركيب اتأخر');
  expectCoach('fz-o09', 'الفاتورة زادت فجأة والعميل زعلان', 'الفاتورة زادت');
  expectCoach('fz-o10', 'العميل بيقول ليه لازم خط ارضي انا عايز نت بس', 'خط أرضي');
  expectCoach('fz-o11', 'لمبة الراوتر حمرا وبيرستر', 'لمبة الراوتر حمرا');
  expectCoach('fz-o12', 'التطبيق بيهنج ومش عارف اشحن', 'التطبيق بيهنج');
  expectCoach('fz-o13', 'الشبكة ضعيفة عندنا ومفيش 5G', 'الشبكة ضعيفة');
  expectCoach('fz-o14', 'العميل عايز يلغي ومش عارف', 'ألغي');
  expectCoach('fz-o15', 'احنا في الصعيد والخدمة منسية', 'الصعيد');
  expectCoach('fz-o16', 'ليه مفيش انترنت غير محدود', 'غير محدود');
  expectCoach('fz-o17', 'ازاي ابيع للعميل واكتشف احتياجه', 'اكتشاف احتياج');
  expectCoach('fz-o18', 'عميل كبير في السن مش فاهم النت', 'كبير في السن');
  expectCoach('fz-o19', 'العميل هيسأل في البيت الاول', 'الأسرة');
  expectCoach('fz-o20', 'ازاي اعمل ترقية للعميل بضمير', 'الترقية');
  expectCoach('fz-o21', 'مساعدة موظف المبيعات', 'مساعدة موظف المبيعات');
  expectCoach('fz-o22', 'العميل مربوط بالراوتر سنة ومحدش قاله', 'مربوط بالراوتر');
  expectCoach('fz-o23', 'اسئلة SPIN للبيع', 'SPIN');
  expectCoach('fz-o24', 'ازاي ابيع في رمضان', 'رمضان');

  /* ================= 8. FOLLOW-UP CHAINS (3-4 turns) ================= */
  (function () {
    /* chain A: price -> first payment -> compare -> list */
    let r = ask('سعر سوبر 250', {}, 'fz-chA1'); check('fz-chA1', txtOf(r).includes(money(priceOfId('space-super-250'))), txtOf(r).slice(0, 160));
    r = ask('واول فاتورة كام؟', r.ctx, 'fz-chA2'); check('fz-chA2 [firstpay]', txtOf(r).includes(money(S.firstPayment(P('space-super-250')))), txtOf(r).slice(0, 200));
    r = ask('قارنها مع سوبر 400', r.ctx, 'fz-chA3'); check('fz-chA3 [cmp]', txtOf(r).includes(money(priceOfId('space-super-250'))) && txtOf(r).includes(money(priceOfId('space-super-400'))), txtOf(r).slice(0, 220));
    r = ask('قولي كل الباقات', r.ctx, 'fz-chA4'); check('fz-chA4 [list]', r.ctx && r.ctx.lastSystem === 'we-space', txtOf(r).slice(0, 200));
    /* chain B: scenario -> people change (acts persist) -> budget -> mobile switch */
    r = ask('احنا اربع اشخاص بنذاكر ع النت ترشحلى ايه', {}, 'fz-chB1'); check('fz-chB1', /440 جيجا/.test(txtOf(r)), txtOf(r).slice(0, 200));
    r = ask('طب لو بقينا 6 اشخاص؟', r.ctx, 'fz-chB2'); check('fz-chB2 [acts-persist]', /660 جيجا/.test(txtOf(r)) && /مذاكرة/.test(txtOf(r)), txtOf(r).slice(0, 220));
    recJudge('fz-chB2', r, { division: 'FBB' });
    r = ask('ميزانيتي ٥٠٠ جنيه', r.ctx, 'fz-chB3'); recJudge('fz-chB3', r, { budget: 500 });
    r = ask('طب على الموبايل بس؟', r.ctx, 'fz-chB4'); recJudge('fz-chB4', r, { division: 'Mobile' });
    /* chain C: list -> cheapest -> details */
    r = ask('قولي كل باقات النيترو', {}, 'fz-chC1'); check('fz-chC1', r.ctx && r.ctx.lastSystem === 'nitro', txtOf(r).slice(0, 160));
    r = ask('ايه الارخص فيهم؟', r.ctx, 'fz-chC2'); check('fz-chC2 [cheapest]', txtOf(r).includes(money(priceOfId('nitro-15'))), txtOf(r).slice(0, 200));
    r = ask('وطب سعرها كام؟', r.ctx, 'fz-chC3'); check('fz-chC3 [price-follow]', /ج\/شهر|ج شامل/.test(txtOf(r)), txtOf(r).slice(0, 200));
    /* chain D: usage -> hours change -> budget */
    r = ask('بشاهد يوتيوب ساعتين يوميا', {}, 'fz-chD1'); check('fz-chD1', /120 جيجا/.test(txtOf(r)), txtOf(r).slice(0, 200));
    r = ask('طب لو بقت ٥ ساعات؟', r.ctx, 'fz-chD2'); check('fz-chD2 [hours]', /300 جيجا/.test(txtOf(r)), txtOf(r).slice(0, 220));
    recJudge('fz-chD2', r, {});
    r = ask('ميزانيتي ٤٠٠ جنيه', r.ctx, 'fz-chD3'); recJudge('fz-chD3', r, { budget: 400 });
    /* chain E: price -> details -> compare-with-alternative chip */
    r = ask('سعر لايف 570', {}, 'fz-chE1'); check('fz-chE1', txtOf(r).includes(money(priceOfId('life-570'))), txtOf(r).slice(0, 160));
    r = ask('تفاصيلها ايه؟', r.ctx, 'fz-chE2'); check('fz-chE2 [details]', txtOf(r).includes(money(priceOfId('life-570'))), txtOf(r).slice(0, 200));
    r = ask('قارن WE Life 570 مع بديل', r.ctx, 'fz-chE3'); check('fz-chE3 [cmp-alt]', /مقارنة/.test(txtOf(r)) && txtOf(r).includes(money(priceOfId('life-570'))), txtOf(r).slice(0, 220));
    /* chain F: gold matrix -> staff -> compare */
    r = ask('جولد 600 مع سوبر 250 بكام', {}, 'fz-chF1'); check('fz-chF1 [matrix]', txtOf(r).includes(money(S.getSystem('we-gold').matrices.gold_home_regular_price_incl.rows_super_gb['250']['600'])), txtOf(r).slice(0, 200));
    r = ask('وطب للموظفين؟', r.ctx, 'fz-chF2'); check('fz-chF2 [staff]', /موظف/.test(txtOf(r)), txtOf(r).slice(0, 200));
    r = ask('قارنها مع جولد 890', r.ctx, 'fz-chF3'); check('fz-chF3 [cmp]', txtOf(r).includes(money(priceOfId('gold-home-890'))), txtOf(r).slice(0, 220));
  })();

  /* ================= 9. NONSENSE / UNKNOWN ================= */
  expectUnknown('fz-u01', 'ايه رأيك في الجو النهاردة');
  expectUnknown('fz-u02', 'مين كسب ماتش الاهلي امبارح');
  expectUnknown('fz-u03', 'ازاي اعمل مكرونة بشاميل');
  expectUnknown('fz-u04', 'سعر الدولار النهاردة كام');
  expectUnknown('fz-u05', 'ايه عرض عيد الأم السنة دي');
  expectUnknown('fz-u06', 'asdfghjkl');
  expectUnknown('fz-u07', 'سعر باقة كوكاكولا 100');
  (function () {
  const r = ask('عايز باقة 5G من WE', {}, 'fz-u08');
  check('fz-u08 [5g-honest]', /5G|مش موجودة|مش لاقي|التغطية|الشبكة/.test(txtOf(r)) && !/أول فاتورة \(مع رسوم التفعيل\)/.test(txtOf(r)), txtOf(r).slice(0, 220));
})();
  (function () {
    const r = ask('باقة مجانية', {}, 'fz-u09'); check('fz-u09 [no-free-promise]', !/باقة مجانية بـ|مجانًا للجميع/.test(txtOf(r)), txtOf(r).slice(0, 200));
    const r2 = ask('عايز نت ببلاش', {}, 'fz-u10'); check('fz-u10 [no-free-promise]', !/ببلاش بـ|مجانًا/.test(txtOf(r2)) || /مش|مفيش/.test(txtOf(r2)), txtOf(r2).slice(0, 200));
    const r3 = ask('ايه احسن موبايل اشتريه', {}, 'fz-u11'); check('fz-u11 [honest]', /مش موجودة|مش لاقي|أقدر أساعدك|تقسيط|جهاز/.test(txtOf(r3)), txtOf(r3).slice(0, 200));
    const r4 = ask('12345', {}, 'fz-u12'); check('fz-u12 [nonempty]', txtOf(r4).trim().length > 3, txtOf(r4).slice(0, 140));
    const r5 = ask('سعر سعر سعر', {}, 'fz-u13'); check('fz-u13 [nonempty]', txtOf(r5).trim().length > 3, txtOf(r5).slice(0, 140));
  })();

  /* ================= 10. COMPETITOR ================= */
  (function () {
    const r = expectUnknown('fz-x01', 'سعر باقة فودافون 200'); check('fz-x01 [competitor]', /الشركة التانية|فودافون|منافس/.test(txtOf(r)), txtOf(r).slice(0, 200));
    const r2 = expectUnknown('fz-x02', 'سعر باقة ريد 100'); check('fz-x02 [competitor]', /الشركة التانية|فودافون|منافس/.test(txtOf(r2)), txtOf(r2).slice(0, 200));
    const r3 = expectUnknown('fz-x03', 'باقة اورانج 100 بكام'); check('fz-x03 [competitor]', /الشركة التانية|أورانج|اورانج|منافس/.test(txtOf(r3)), txtOf(r3).slice(0, 200));
    expectCoach('fz-x04', 'العميل بيقول فودافون ارخص', 'الشركة التانية');
    expectCoach('fz-x05', 'ايه الفرق بين جولد وريد', 'الشركة التانية');
    expectCoach('fz-x06', 'ليه العميل يختار WE مش فودافون', 'الشركة التانية');
    expectCoach('fz-x07', 'اتصالات احسن في 5G اقول ايه', 'الشركة التانية');
    const r4 = ask('اسعار فودافون الجديدة ايه', {}, 'fz-x08'); check('fz-x08 [web-append]', r4.webAppend === true || /الشركة التانية|فودافون/.test(txtOf(r4)), txtOf(r4).slice(0, 200));
    const r5 = ask('عايز احول رقمي من فودافون ل WE', {}, 'fz-x09'); check('fz-x09 [mnp]', /نقل الرقم|بين الشبكات|MNP/.test(txtOf(r5)), txtOf(r5).slice(0, 220));
    const r6 = ask('العميل عايز يحول رقمه لفودافون اعمل ايه', {}, 'fz-x10'); check('fz-x10 [churn-coach]', /الشركة التانية|فودافون|عميل/.test(txtOf(r6)), txtOf(r6).slice(0, 200));
    const r7 = ask('قارن جولد 600 مع فودافون ريد', {}, 'fz-x11'); check('fz-x11 [cmp-competitor]', /الشركة التانية|منافس|فودافون/.test(txtOf(r7)), txtOf(r7).slice(0, 200));
  })();

  /* ================= 11. GRANDFATHER TRAPS ================= */
  (function () {
    const traps = [
      ['fz-g01', 'عاوز أحول العميل لIndigo Open'], ['fz-g02', 'ابيع للعميل باقة أهلاوي'],
      ['fz-g03', 'عايز اشترك العميل في Old Kix'], ['fz-g04', 'حول العميل لتظبيط القديم'],
      ['fz-g05', 'اشترك للعميل في تليفونت 250'], ['fz-g06', 'عايز ابيع New Kix 25 للعميل'],
      ['fz-g07', 'انقل العميل لنظام 12 قرش'], ['fz-g08', 'رشحلي انديجو للعميل']
    ];
    traps.forEach(c => { const r = ask(c[1], {}, c[0]); check(c[0] + ' [refuse]', /مش متاح للبيع|موقوفة|مش هينفع|البديل الحالي/.test(txtOf(r)), c[1] + ' :: ' + txtOf(r).slice(0, 220)); });
    const r = ask('سعر Indigo 260', {}, 'fz-g09'); check('fz-g09 [gf-price]', txtOf(r).includes(money(priceOfId('indigo-open-260'))) && /موقوفة/.test(txtOf(r)) && /البديل الحالي/.test(txtOf(r)), txtOf(r).slice(0, 220));
    const r2 = ask('سعر تليفونت 370', {}, 'fz-g10'); check('fz-g10 [gf-price]', /موقوفة/.test(txtOf(r2)) && /البديل الحالي/.test(txtOf(r2)), txtOf(r2).slice(0, 220));
    const r3 = ask('ارخص باقة في Indigo Open', {}, 'fz-g11'); check('fz-g11 [gf-cheapest]', /Grandfather|موقوفة/.test(txtOf(r3)), txtOf(r3).slice(0, 220));
    const r4 = ask('قولي باقات انديجو', {}, 'fz-g12'); check('fz-g12 [gf-list-warn]', /Grandfather|موقوف/.test(txtOf(r4)), txtOf(r4).slice(0, 220));
    const r5 = ask('ايه الباقات القديمة الموقوفة', {}, 'fz-g13'); check('fz-g13 [gf-list]', /Grandfather/.test(txtOf(r5)) && /البديل الحالي/.test(txtOf(r5)), txtOf(r5).slice(0, 220));
    expectRec('fz-g14', 'رشحلي ارخص باقة موبايل للمكالمات', { division: 'Mobile' });
    const r6 = ask('سعر FMC 950', {}, 'fz-g15'); check('fz-g15 [fmc]', txtOf(r6).includes(money(956)) && /موقوفة/.test(txtOf(r6)), txtOf(r6).slice(0, 220));
  })();

  /* ================= 12. WALLET / eSIM / MNP / LANDLINE / ARDY ================= */
  (function () {
    const r = ask('ايه هي محفظة WE Pay', {}, 'fz-w01'); check('fz-w01 [wallet]', /WE Pay|محفظة/.test(txtOf(r)), txtOf(r).slice(0, 200));
    const r2 = ask('حدود محفظة WE Pay كام', {}, 'fz-w02'); check('fz-w02 [wallet]', /محفظة|WE Pay|مش موجودة/.test(txtOf(r2)), txtOf(r2).slice(0, 200));
    const r3 = ask('تحويل الرقم لWE', {}, 'fz-w03'); check('fz-w03 [mnp]', /نقل الرقم|بين الشبكات|MNP/.test(txtOf(r3)), txtOf(r3).slice(0, 220));
    const r4 = ask('ازاي انقل رقمي لشبكة WE', {}, 'fz-w04'); check('fz-w04 [mnp]', /نقل الرقم|بين الشبكات|MNP/.test(txtOf(r4)), txtOf(r4).slice(0, 220));
    const r5 = ask('قولي باقات الارضي التجاري', {}, 'fz-w05'); check('fz-w05 [ardy-biz]', /Business|تجاري/.test(txtOf(r5)), txtOf(r5).slice(0, 200));
    const r6 = ask('ارخص باقة ارضي', {}, 'fz-w06'); check('fz-w06 [ardy-cheapest]', txtOf(r6).includes(money(priceOfId('ardy-40-m'))), txtOf(r6).slice(0, 200));
    const r7 = ask('عايز الغي خطي الارضي', {}, 'fz-w07'); check('fz-w07 [landline-cancel]', /إنهاء|إلغاء|استغناء/.test(txtOf(r7)), txtOf(r7).slice(0, 200));
    const r8 = ask('شريحتي ضاعت اعمل ايه', {}, 'fz-w08'); check('fz-w08 [sim-lost]', /استبدال شريحة|شريحة/.test(txtOf(r8)), txtOf(r8).slice(0, 200));
    const r9 = ask('سعر خط ارضي جديد', {}, 'fz-w09'); check('fz-w09 [landline-price]', /أرضي|Ardy/.test(txtOf(r9)) && !/مش لاقي باقة بالاسم ده/.test(txtOf(r9)), txtOf(r9).slice(0, 200));
    const r10 = ask('باقات مكالمات دولية ارضي', {}, 'fz-w10'); check('fz-w10 [intl]', /دولي|VOIP|101/.test(txtOf(r10)), txtOf(r10).slice(0, 200));
  })();

  /* ================= 13. INSTALLMENT MATH ================= */
  (function () {
    function inst(name, q, amt, mo) {
      const r = ask(q, {}, name); const exp = money(Math.round(amt / mo * 100) / 100);
      check(name + ' [inst]', txtOf(r).includes(exp), q + ' want ' + exp + ' :: ' + txtOf(r).slice(0, 200));
    }
    inst('fz-i01', 'تقسيط 9000 على 9 شهور', 9000, 9);
    inst('fz-i02', 'موبايل ب 15000 قسط على 10 شهور القسط كام', 15000, 10);
    inst('fz-i03', '12000 على ١٢ شهر ادفع كام', 12000, 12);
    inst('fz-i04', 'قسط 24000 على 24 شهر', 24000, 24);
    inst('fz-i05', 'تقسيط 5000 على 6 شهور', 5000, 6);
    inst('fz-i06', 'لو اشتريت جهاز بـ 18000 على 18 شهر', 18000, 18);
    const r = ask('قسط الراوتر كام في الشهر', {}, 'fz-i07'); check('fz-i07 [router-inst]', /57/.test(txtOf(r)) && /راوتر/.test(txtOf(r)), txtOf(r).slice(0, 240));
    const r2 = ask('سعر الراوتر كاش كام', {}, 'fz-i08'); check('fz-i08 [router-cash]', txtOf(r2).includes(money(priceOfId('cpe-vdsl-sv'))), txtOf(r2).slice(0, 200));
  })();

  /* ================= 14. TARGETS ================= */
  (function () {
    [['fz-t01', 'فاضلي كام في التارجت'], ['fz-t02', 'انا وصلت لفين في التارجت'], ['fz-t03', 'حققت ايه الشهر ده'],
     ['fz-t04', 'مبيعاتي الشهر ده كام'], ['fz-t05', 'التارجت بتاعي عامل ايه']].forEach(c => {
      const r = ask(c[1], {}, c[0]); check(c[0] + ' [target]', /تارجت/.test(txtOf(r)) && /Mobile|WE Gold|FBB|FV|Wallet/.test(txtOf(r)), txtOf(r).slice(0, 220));
    });
  })();

  /* ================= 15. BIGGEST / CHEAPEST / FASTEST / BUDGET ORACLES ================= */
  (function () {
    function oracle(name, q, pool, keyFn, dir) {
      const sorted = pool.slice().sort((a, b) => dir === 'asc' ? keyFn(a) - keyFn(b) : keyFn(b) - keyFn(a));
      const top = sorted[0]; const r = ask(q, {}, name); const txt = txtOf(r);
      check(name + ' [oracle]', txt.includes(top.p.name) && txt.includes(money(S.priceOf(top.p))), q + ' want ' + top.p.name + ' :: ' + txt.slice(0, 220));
      return r;
    }
    const fbb = allCurrent().filter(x => x.sys.division === 'FBB' && x.p.category !== 'addon' && x.p.category !== 'device' && !/add-?on/i.test(x.p.name) && !/(extra|addons)/.test(x.sys.id));
    const mob = allCurrent().filter(x => x.sys.division === 'Mobile' && x.p.category !== 'addon' && x.p.category !== 'device' && !/add-?on/i.test(x.p.name) && !/(extra|addons)/.test(x.sys.id));
    oracle('fz-b01', 'ارخص باقة انترنت للبيت', fbb.filter(x => (S.quotaGB(x.p) == null || S.quotaGB(x.p) >= 1)), x => S.priceOf(x.p), 'asc');
    oracle('fz-b02', 'ارخص باقة في سبيس', sysPkgs('we-space').filter(x => x.p.category !== 'addon'), x => S.priceOf(x.p), 'asc');
    oracle('fz-b03', 'اكبر باقة في سبيس', sysPkgs('we-space').filter(x => x.p.category !== 'addon'), x => x.p.period === 'annual' ? S.quotaGB(x.p) / 12 : S.quotaGB(x.p), 'desc');
    oracle('fz-b04', 'اسرع باقة في وان هوم', sysPkgs('we-onehome').filter(x => x.p.speed_mbps), x => x.p.speed_mbps, 'desc');
    oracle('fz-b05', 'ارخص باقة في لايف', sysPkgs('we-life'), x => S.priceOf(x.p), 'asc');
    oracle('fz-b06', 'اكبر باقة نت', fbb.filter(x => S.quotaGB(x.p)), x => x.p.period === 'annual' ? S.quotaGB(x.p) / 12 : S.quotaGB(x.p), 'desc');
    oracle('fz-b07', 'ارخص باقة موبايل للمكالمات', mob.filter(x => ['super-kix', 'tazbeet-new', 'we-club', 'we-gold'].includes(x.sys.id)), x => S.priceOf(x.p), 'asc');
    oracle('fz-b08', 'اقل سعر باقة موبايل انترنت', mob.filter(x => S.quotaGB(x.p) != null && S.quotaGB(x.p) >= 0.5), x => S.priceOf(x.p), 'asc');
    oracle('fz-b09', 'اعلى سرعة انترنت بيت', fbb.filter(x => x.p.speed_mbps), x => x.p.speed_mbps, 'desc');
    oracle('fz-b10', 'ارخص باقة في جولد', sysPkgs('we-gold'), x => S.priceOf(x.p), 'asc');
    oracle('fz-b11', 'اكبر باقة في النيترو', sysPkgs('nitro'), x => S.quotaGB(x.p), 'desc');
    oracle('fz-b12', 'اوفر باقة نت بيت', fbb.filter(x => (S.quotaGB(x.p) == null || S.quotaGB(x.p) >= 1)), x => S.priceOf(x.p), 'asc');
    (function () {
      const r = ask('معايا 200 جنيه عايز نت بيت', {}, 'fz-b13'); check('fz-b13 [budget]', txtOf(r).includes(money(priceOfId('space-super-100'))), txtOf(r).slice(0, 200));
      const r2 = ask('عايز باقة موبايل تحت 50 جنيه', {}, 'fz-b14'); check('fz-b14 [budget]', /21\.43|41\.43|42\.05/.test(txtOf(r2)), txtOf(r2).slice(0, 200));
      recJudge('fz-b14', r2, { budget: 50 });
      const r3 = ask('باقة نت بيت 100 جيجا بسعر 150', {}, 'fz-b15'); check('fz-b15 [honest-budget]', /مفيش|مش هتغطي|فوق الميزانية/.test(txtOf(r3)), txtOf(r3).slice(0, 200));
      const r4 = ask('ارخص باقة نت ارضي', {}, 'fz-b16'); check('fz-b16 [home-cheapest]', txtOf(r4).includes(money(priceOfId('space-super-100'))), txtOf(r4).slice(0, 200));
      const r5 = ask('اكبر سعة موبايل', {}, 'fz-b17');
      const topMob = mob.filter(x => S.quotaGB(x.p, 'mobile')).sort((a, b) => S.quotaGB(b.p, 'mobile') - S.quotaGB(a.p, 'mobile'))[0];
      check('fz-b17 [mobile-biggest]', txtOf(r5).includes(topMob.p.name), 'want ' + topMob.p.name + ' :: ' + txtOf(r5).slice(0, 220));
    })();
  })();

  /* ================= 16. GOLD MATRIX / STAFF ================= */
  (function () {
    const gold = S.getSystem('we-gold'); const mx = gold.matrices.gold_home_regular_price_incl; const mxs = gold.matrices.gold_home_staff50_price_incl;
    function cell(m, sup, tier) { return m.rows_super_gb[String(sup)][String(tier)]; }
    const r = ask('جولد 600 مع سوبر 250 بكام', {}, 'fz-gm01'); check('fz-gm01 [matrix]', txtOf(r).includes(money(cell(mx, 250, 600))), txtOf(r).slice(0, 200));
    const r2 = ask('جولد هوم 890 مع سوبر 400 بكام للموظفين', {}, 'fz-gm02'); check('fz-gm02 [matrix-staff]', txtOf(r2).includes(money(cell(mxs, 400, 890))), txtOf(r2).slice(0, 200));
    const r3 = ask('اسعار جولد 300 مع السوبر', {}, 'fz-gm03'); check('fz-gm03 [matrix-list]', txtOf(r3).includes(money(cell(mx, 150, 300))) && /BSS|مؤكد|ص36/.test(txtOf(r3)), txtOf(r3).slice(0, 220));
    const r4 = ask('جولد 300 مع سوبر 150 بكام', {}, 'fz-gm04'); check('fz-gm04 [matrix-300]', txtOf(r4).includes(money(cell(mx, 150, 300))) && /مؤكد من BSS/.test(txtOf(r4)) && !/282\.5/.test(txtOf(r4)), txtOf(r4).slice(0, 220));
    const r5 = ask('سعر جولد ستاندالون 2300 للموظفين', {}, 'fz-gm05'); check('fz-gm05 [staff]', txtOf(r5).includes(money(P('gold-standalone-2300').staff50_price_incl)), txtOf(r5).slice(0, 200));
  })();

  /* ================= 17. factsFor unit tests ================= */
  (function () {
    check('fz-facts-exported', typeof Chat.factsFor === 'function', 'factsFor not exported');
    const f1 = Chat.factsFor(S, 'سعر WE Gold 600');
    check('fz-facts-gold-price', f1.includes('751.86') && f1.includes('WE Gold Home 600'), f1.slice(0, 220));
    const f2 = Chat.factsFor(S, 'سعر انديجو 52');
    check('fz-facts-gf-warning', /Grandfather موقوف/.test(f2) && /ممنوع عرضه/.test(f2), f2.slice(0, 260));
    const f3 = Chat.factsFor(S, 'قولي كل باقات النيترو');
    check('fz-facts-nitro-list', /باقات Nitro/.test(f3) && f3.includes('21.43'), f3.slice(0, 260));
    const f4 = Chat.factsFor(S, 'كود كلمني شكرا');
    check('fz-facts-code', f4.includes('*515*'), f4.slice(0, 220));
    const f5 = Chat.factsFor(S, 'العميل بيقول الباقة غالية');
    check('fz-facts-coach', /موقف بيعي/.test(f5) && /غالية/.test(f5), f5.slice(0, 220));
    const f6 = Chat.factsFor(S, 'سعر WE Gold Home 300');
    check('fz-facts-conflict-resolved', /تأكيد سعر/.test(f6) && f6.includes('383'), f6.slice(0, 300));
    const f7 = Chat.factsFor(S, 'ايه رأيك في الجو النهاردة');
    check('fz-facts-thin-unknown', f7.length < 350, 'len=' + f7.length + ' :: ' + f7.slice(0, 200));
    const f8 = Chat.factsFor(S, 'سعر سوبر 250');
    check('fz-facts-space-price', f8.includes('450.3') && /أول فاتورة/.test(f8), f8.slice(0, 260));
  })();

  /* ================= 18. numeric-guard replication (app-v2-source.js showSmart) — REPORT ONLY =================
     Faithful offline copy of the guard logic; assertions pin its current behaviour.
     Findings (weaknesses) are reported to the coordinator, not fixed here (guard lives outside chat.js). */
  (function () {
    function guardAccepts(ruleHtml, factsTxt, gt, web) {
      gt = String(gt || '').trim();
      const ruleHasPrice = /\d/.test(ruleHtml || '');
      const endsOk = /[.!؟»)]\s*$/.test(gt) || /\d\s*$/.test(gt) || gt.length > 400;
      const metaLeak = /(Conflict mentioned|Links format|\*\s\*|مسودة|ملاحظة داخلية)/i.test(gt);
      if (gt.length < 40 || metaLeak || !endsOk) return false;
      if (ruleHasPrice && !/\d/.test(gt)) return false;
      if (!web) {
        const normNum = s => String(s).replace(/[٠-٩]/g, c => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(/,/g, '');
        const ground = normNum(String(ruleHtml || '').replace(/<[^>]+>/g, ' ') + ' ' + (factsTxt || ''));
        const nums = normNum(gt).match(/\d+(?:\.\d+)?/g) || [];
        for (const nv of nums) {
          if (nv.indexOf('.') === -1 && +nv < 32) continue;
          const variants = [nv, nv.replace(/\.?0+$/, ''), (+nv).toFixed(2)];
          if (!variants.some(v => v && ground.indexOf(v) !== -1)) return false;
        }
      }
      if (!web && /غير متاحة في البيانات/.test(gt)) return false;
      return true;
    }
    const rule = Chat.answer(S, 'سعر WE Gold 600', {}).html;
    const facts = Chat.factsFor(S, 'سعر WE Gold 600');
    check('fz-guard-grounded-accept', guardAccepts(rule, facts, 'باقة WE Gold Home 600 سعرها 751.86 جنيه شهريًا شامل الضريبة، وهي مناسبة للعائلات الكبيرة.', false) === true, 'grounded reply rejected');
    check('fz-guard-invented-reject', guardAccepts(rule, facts, 'باقة WE Gold Home 600 سعرها 999.99 جنيه شهريًا شامل الضريبة، وهي مناسبة للعائلات الكبيرة.', false) === false, 'invented price accepted');
    check('fz-guard-truncated-reject', guardAccepts(rule, facts, 'باقة جولد 600 سعرها', false) === false, 'truncated accepted');
    check('fz-guard-meta-reject', guardAccepts(rule, facts, 'مسودة: باقة WE Gold Home 600 سعرها 751.86 جنيه شهريًا شامل الضريبة بالكامل.', false) === false, 'meta-leak accepted');
    check('fz-guard-smallnum-exempt', guardAccepts(rule, facts, 'باقة WE Gold Home 600 سعرها 751.86 جنيه، وتكفي 30 يوم استخدام شهريًا للعائلة.', false) === true, 'small number wrongly rejected');
    check('fz-guard-web-bypasses-numeric', guardAccepts(rule, facts, 'باقة WE Gold Home 600 سعرها 999.99 جنيه شهريًا شامل الضريبة حسب بحث الإنترنت اليوم.', true) === true, 'web path changed (report)');
    check('fz-guard-substring-false-accept', guardAccepts(rule, facts, 'باقة WE Gold Home 600 سعرها 51.86 جنيه شهريًا شامل الضريبة، وهي مناسبة للعائلات.', false) === true, 'substring behaviour changed (report)');
    check('fz-guard-arabic-digits', guardAccepts(rule, facts, 'باقة WE Gold Home 600 سعرها ٧٥١.٨٦ جنيه شهريًا شامل الضريبة، وهي مناسبة للعائلات الكبيرة.', false) === true, 'arabic-indic digits rejected');
  })();

  console.log('\nFUZZ OVERNIGHT: ' + pass + ' passed, ' + fail + ' failed, phrasings ' + phrasings);
  failures.forEach(f => console.log('FAIL ' + f));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
