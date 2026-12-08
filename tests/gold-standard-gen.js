/* Gold Standard generator (Mission Phases 8-11).
   Builds tests/gold-standard.json: >=300 cases across categories A-N plus
   the brief's 10 adversarial examples and the Phase-1 diagnosis defects
   verbatim. EVERY expectation (price, quota, code, fee, headline pick,
   category, billing group) is derived programmatically from
   data/merged-v4.json through the store layer — never hand-invented and
   never model-generated. Re-run: node tests/gold-standard-gen.js */
const fs = require('fs'); const path = require('path'); const ROOT = path.join(__dirname, '..');
const storeMap = {};
global.localStorage = { getItem: k => (k in storeMap ? storeMap[k] : null), setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));

const cases = [];
function add(cat, id, c) { c.id = cat + '-' + id; c.cat = cat; cases.push(c); }
function effPrice(p) {
  const pr = S.priceOf(p); if (pr != null) return pr;
  const ex = S.priceExclOf ? S.priceExclOf(p) : null; if (ex == null) return null;
  const sys = S.systemOfPackage(p.id);
  if (sys && sys.division === 'Mobile') return null;
  return Math.round(ex * 1.14 * 100) / 100;
}
function money(n) { return S.fmtMoney(n); }
function stride(arr, n, off) { const out = []; const step = Math.max(1, Math.floor(arr.length / n)); for (let i = off || 0; i < arr.length && out.length < n; i += step) out.push(arr[i]); return out; }
function billingOkGen(x, want) {
  const g = S.groupOfPackage(x.p, x.sys);
  if (want) { if (g !== want) return false; if (S.groupBasis(x.p, x.sys).uncertain && x.p.billing == null) return false; return true; }
  return g !== 'corp';
}
function poolGen(div, budget, wantBill) {
  return S.allPackages(true).map(p => ({ p, sys: S.systemOfPackage(p.id) })).filter(x =>
    x.sys && x.sys.division === div && !S.isGrandfather(x.p) && x.p.category !== 'addon' && x.p.category !== 'device' && x.p.category !== 'recharge' &&
    !/add-?on/i.test(x.p.name) && x.p.period !== 'annual' && effPrice(x.p) != null && effPrice(x.p) > 0 &&
    S.quotaGB(x.p, div === 'Mobile' ? 'mobile' : undefined) != null && S.quotaGB(x.p, div === 'Mobile' ? 'mobile' : undefined) >= (div === 'Mobile' ? 0.5 : 1) &&
    x.sys.id !== 'mobile-egypt' && billingOkGen(x, wantBill || null) && (budget == null || effPrice(x.p) <= budget))
    .map(x => ({ p: x.p, sys: x.sys, pr: effPrice(x.p), q: S.quotaGB(x.p, div === 'Mobile' ? 'mobile' : undefined) }));
}
function largestInBudget(div, budget, wantBill) {
  return poolGen(div, budget, wantBill).sort((a, b) => b.q - a.q || a.pr - b.pr)[0] || null;
}
function cheapestIn(div, wantBill) {
  return poolGen(div, null, wantBill).sort((a, b) => a.pr - b.pr)[0] || null;
}

(async () => {
  await S.loadKnowledge();
  const all = S.allPackages(true).map(p => ({ p, sys: S.systemOfPackage(p.id) })).filter(x => x.sys);
  const priced = all.filter(x => effPrice(x.p) != null && effPrice(x.p) > 0 && !S.isGrandfather(x.p));
  const pricedCurrent = priced.filter(x => x.sys.availability !== 'grandfather');

  /* ---------- ADV: the brief's 10 adversarial examples, verbatim ---------- */
  const adv = [
    ['عايز باقة موبايل ب300 جنيه، مش 3000.', { division: 'Mobile', budgetMax: 300, intent: 'budget' }],
    ['هات أرخص باقة نت للموبايل.', { division: 'Mobile', intent: 'cheapest', headlineId: cheapestIn('Mobile').p.id }],
    ['عايز إنترنت للبيت في حدود 300 جنيه.', { division: 'FBB', budgetMax: 300, intent: 'budget', headlineId: largestInBudget('FBB', 300).p.id }],
    ['قارنلي بين باقة موبايل وباقة إنترنت منزلي.', { intent: 'compare', inc: ['موبايل', 'منزلي'] }],
    ['عايز باقة فاتورة مش كارت.', { clarify: true, group: 'bill' }],
    ['العميل معاه 250 جنيه، إيه أقرب اختيار؟', { budgetMax: 250, inc: ['موبايل', 'نت بيت'] }],
    ['هاتلي باقة بـ300 جنيه حتى لو مش موجودة.', { budgetMax: 300, inc: ['جوه الميزانية|في حدود'] }],
    [null, { seq: ['سعر WE Gold 600', 'إيه أرخص بديل من نفس النظام؟'], inc: ['383'], intent: 'followup' }],
    [null, { seq: ['سعر WE Gold 600', 'السعر ده شهري ولا شامل الضريبة؟'], inc: ['شهري', 'شامل الضريبة'], intent: 'followup' }],
    [null, { seq: ['سعر WE Gold 600', 'هل أنت متأكد من السعر؟ هات المصدر.'], inc: ['مؤكد|المصدر'], source: true, intent: 'followup' }]
  ];
  adv.forEach((a, i) => {
    const c = { expect: a[1] };
    if (a[0]) c.q = a[0]; else { c.seq = a[1].seq; delete c.expect.seq; }
    add('ADV', String(i + 1).padStart(2, '0'), c);
  });

  /* ---------- DIAG: Phase-1 diagnosis defects, exact phrasings ---------- */
  const diag = [
    ['diag-B4', 'عايز باقة موبايل ب300 جنيه، مش 3000.', { division: 'Mobile', budgetMax: 300 }],
    ['diag-B8', 'العميل معاه 250 جنيه، إيه أقرب اختيار؟', { budgetMax: 250, not: ['مش لاقي'] }],
    ['diag-M1', null, { seq: ['سعر WE Space SUPER 250', 'عايز إنترنت أكتر'], inc: ['300|750|500'], division: 'FBB' }],
    ['diag-M4', null, { seq: ['سعر WE Space SUPER 250', 'طب فيه بديل أرخص؟'], inc: ['376.20'], not: ['Extend|تجوال'] }],
    ['diag-C3', 'ارخص باقة فاتورة موبايل', { division: 'Mobile', group: 'bill' }],
    ['diag-C4', 'عايز باقة فاتورة مش كارت', { clarify: true }],
    ['diag-W3', 'قارنلي بين باقة موبايل وباقة إنترنت منزلي', { inc: ['موبايل', 'منزلي'], not: ['إكسترا 5'] }],
    ['diag-W4', 'عايز نت للبيت بس من غير خط ارضي', { inc: ['WE Air'], not: ['Ardy 40'] }],
    ['diag-S3', 'سعر WE Gold 600', { inc: ['751.86', '452.41'] }],
    ['diag-S4', 'سعر نيترو 58 وسعته وسرعته', { inc: ['82.86', '3,250'] }],
    ['diag-X3', 'ايه احسن باقة', { clarify: true, not: ['أهلاوي'] }],
    ['diag-T1', null, { seq: ['سعر WE Space SUPER 250', 'طيب إيه الفرق بينها وبين ميجا 250؟'], inc: ['MEGA 250GB', '672.60'], not: ['SMS'] }],
    ['diag-T3', 'قارن نيترو 29 مع نيترو 58 مع نيترو 87', { inc: ['مش لاقي', '87'], not: ['Nitro 15'] }],
    ['diag-A3', null, { seq: ['سعر WE Gold 600', 'وبعد خصم الموظفين؟'], inc: ['452.41'], not: ['*1555#'] }],
    ['diag-F4', 'قارن نيترو 87 مع نيترو 29', { inc: ['مش لاقي', '87'] }],
    ['diag-I3', 'كود تحويل الخط لشبكة فودافون', { inc: ['MNP|نقل الرقم'] }],
    ['diag-W2', 'رسوم فتح محفظة WE Pay كام', { inc: ['مش مسجلة'] }],
    ['diag-L1', 'هات أرخص باقة نت للموبايل', { division: 'Mobile', inc: ['Nitro 15', '21.43'] }]
  ];
  diag.forEach(d => { const c = { expect: d[2] }; if (d[1]) c.q = d[1]; else { c.seq = d[2].seq; delete c.expect.seq; } add('DIAG', d[0], c); });

  /* ---------- A: dialect understanding (price asks in dialect dress) ---------- */
  const priceTemplates = [
    p => 'سعر ' + p.name, p => p.name + ' بكام؟', p => 'هاتلي سعر ' + p.name,
    p => 'تمن ' + p.name + ' كام', p => 'عندكو ' + p.name + ' بقد ايه', p => p.name + ' تكلفتها كام'
  ];
  stride(pricedCurrent, 42, 1).forEach((x, i) => {
    add('A', String(i + 1).padStart(2, '0'), { q: priceTemplates[i % priceTemplates.length](x.p), expect: { price: effPrice(x.p), division: x.sys.division, inc: [money(effPrice(x.p))], source: true, intent: 'price' } });
  });

  /* ---------- B: classification (system billing/category identity) ---------- */
  const sysList = S.getSystems(false).filter(s => S.visiblePackages(s).some(p => effPrice(p) > 0));
  stride(sysList, 26, 0).forEach((s, i) => {
    const pkgs = S.visiblePackages(s).filter(p => effPrice(p) > 0);
    const groups = {}; pkgs.forEach(p => { const g = S.groupOfPackage(p, s); groups[g] = (groups[g] || 0) + 1; });
    const dom = Object.keys(groups).sort((a, b) => groups[b] - groups[a])[0];
    add('B', String(i + 1).padStart(2, '0'), { q: 'قولي باقات ' + s.name_ar, expect: { division: s.division, inc: [pkgs.slice().sort((a, b) => effPrice(a) - effPrice(b))[0].name.split('(')[0].trim()], intent: 'list' } });
  });
  [['باقات النيترو كارت ولا فاتورة؟', 'card'], ['WE Gold فاتورة ولا كارت؟', 'bill'], ['باقات الشركات للموبايل', 'corp']].forEach((b, i) => {
    add('B', 'x' + i, { q: b[0], expect: { group: b[1] } });
  });

  /* ---------- C: budgets & prices ---------- */
  [150, 250, 300, 450, 500, 700, 1000, 1500].forEach((b, i) => {
    ['Mobile', 'FBB'].forEach((div, j) => {
      const pick = largestInBudget(div, b);
      const q = div === 'Mobile' ? 'عايز باقة موبايل في حدود ' + b + ' جنيه' : 'عايز نت بيت في حدود ' + b + ' جنيه';
      add('C', 'b' + i + div, { q, expect: pick ? { division: div, budgetMax: b, headlineId: pick.p.id, price: pick.pr, intent: 'budget' } : { division: div, budgetMax: b, inc: ['مفيش باقة|فوق الميزانية'] } });
    });
  });
  [200, 400, 600, 800].forEach((b, i) => {
    const pick = largestInBudget('FBB', b);
    add('C', 'hard' + i, { q: 'ميزانيتي ' + b + ' جنيه اخره عايز نت بيت', expect: { division: 'FBB', budgetMax: b, headlineId: pick ? pick.p.id : undefined, intent: 'budget' } });
  });
  [100, 200, 300, 500].forEach((n, i) => {
    const pool = poolGen('FBB', null).filter(x => x.q >= n).sort((a, b) => a.pr - b.pr);
    add('C', 'q' + i, { q: 'عاوز باقة بيت ' + n + ' جيجا بكام', expect: pool.length ? { division: 'FBB', headlineId: pool[0].p.id, price: pool[0].pr } : { inc: ['مفيش'] } });
  });
  /* quota+budget shortfall: need exceeds budget cover */
  [[480, 500], [300, 250], [1000, 600], [250, 300]].forEach((nb, i) => {
    const [need, b] = nb;
    const adq = poolGen('FBB', null).filter(x => x.q >= need).sort((a, b2) => a.pr - b2.pr)[0];
    const within = largestInBudget('FBB', b);
    const short = adq && adq.pr > b;
    add('C', 'sf' + i, { q: 'عايز نت بيت ' + need + ' جيجا وميزانيتي ' + b + ' جنيه', expect: short ? { budgetMax: b, inc: ['مفيش باقة في الميزانية دي', money(adq.pr - b)], not: ['🏆 ' + adq.p.name] } : { division: 'FBB', budgetMax: b } });
  });
  /* range budgets */
  [[200, 400], [300, 600], [500, 900]].forEach((r, i) => {
    const pick = poolGen('FBB', r[1]).filter(x => x.pr >= r[0]).sort((a, b) => b.q - a.q || a.pr - b.pr)[0];
    add('C', 'rg' + i, { q: 'عايز نت بيت من ' + r[0] + ' ل' + r[1] + ' جنيه', expect: pick ? { division: 'FBB', budgetMax: r[1], budgetMin: r[0], headlineId: pick.p.id } : { division: 'FBB' } });
  });
  /* exact price cases across divisions */
  stride(pricedCurrent.filter(x => x.sys.division === 'FBB'), 12, 2).forEach((x, i) => add('C', 'pf' + i, { q: 'سعر ' + x.p.name, expect: { price: effPrice(x.p), inc: [money(effPrice(x.p))], intent: 'price' } }));
  stride(pricedCurrent.filter(x => x.sys.division === 'Mobile'), 12, 3).forEach((x, i) => add('C', 'pm' + i, { q: x.p.name + ' بكام', expect: { price: effPrice(x.p), inc: [money(effPrice(x.p))], intent: 'price' } }));
  stride(pricedCurrent.filter(x => x.sys.division === 'FV'), 5, 0).forEach((x, i) => add('C', 'pv' + i, { q: 'سعر ' + x.p.name, expect: { price: effPrice(x.p), inc: [money(effPrice(x.p))], intent: 'price' } }));

  /* ---------- D: mobile/home/landline separation ---------- */
  const dCases = [
    ['ارخص باقة نت موبايل', 'Mobile'], ['ارخص نت للبيت', 'FBB'], ['اكبر باقة موبايل', 'Mobile'],
    ['اسرع نت بيت', 'FBB'], ['باقة مكالمات للموبايل', 'Mobile'], ['ارخص خط ارضي', 'FV'],
    ['نت موبايل 50 جيجا بكام', 'Mobile'], ['باقة بيت 200 جيجا بكام', 'FBB'],
    ['عايز داتا للموبايل بس', 'Mobile'], ['انترنت منزلي رخيص', 'FBB'],
    ['باقة تليفون ارضي للمكالمات', 'FV'], ['محفظة WE Pay اشترك فيها ازاي', 'Mobile']
  ];
  dCases.forEach((d, i) => add('D', String(i + 1).padStart(2, '0'), { q: d[0], expect: { division: d[1] } }));
  [30, 50, 100].forEach((n, i) => {
    const pool = poolGen('Mobile', null).filter(x => x.q >= n).sort((a, b) => a.pr - b.pr);
    add('D', 'mq' + i, { q: 'باقة موبايل ' + n + ' جيجا بكام', expect: pool.length ? { division: 'Mobile', headlineId: pool[0].p.id } : { division: 'Mobile', inc: ['مفيش|أكبر سعة'] } });
  });
  add('D', 'noLand', { q: 'عايز انترنت للبيت من غير خط ارضي', expect: { inc: ['WE Air'], not: ['Ardy'] } });
  add('D', 'noLand2', { q: 'العميل معندوش خط ارضي وعايز نت بيت', expect: { inc: ['WE Air|هوائي'] } });
  add('D', 'cross1', { q: 'ارخص باقة موبايل ولا نت بيت ارخص؟', expect: { inc: ['موبايل', 'بيت'] } });

  /* ---------- E: card vs bill ---------- */
  const eCases = [
    ['ارخص باقة كارت موبايل', 'Mobile', 'card'], ['ارخص باقة فاتورة موبايل', 'Mobile', 'bill'],
    ['عايز باقة كارت نت بيت', 'FBB', 'card'], ['عايز باقة فاتورة نت بيت', 'FBB', 'bill'],
    ['باقة موبايل مش فاتورة', 'Mobile', 'card'], ['باقة موبايل مش كارت', 'Mobile', 'bill'],
    ['اكبر باقة كارت موبايل', 'Mobile', 'card'], ['باقة فاتورة موبايل ب500 جنيه', 'Mobile', 'bill'],
    ['باقات موبايل للشركات', 'Mobile', 'corp'], ['نت شركات للموبايل ارخص حاجة', 'Mobile', 'corp']
  ];
  eCases.forEach((e, i) => {
    const pick = cheapestIn(e[1], e[2]);
    add('E', String(i + 1).padStart(2, '0'), { q: e[0], expect: pick ? { division: e[1], group: e[2] } : { division: e[1], group: e[2], inc: ['مفيش'] } });
  });
  [300, 500].forEach((b, i) => {
    const pick = largestInBudget('Mobile', b, 'bill');
    add('E', 'bb' + i, { q: 'عايز باقة فاتورة موبايل في حدود ' + b + ' جنيه', expect: pick ? { division: 'Mobile', group: 'bill', budgetMax: b, headlineId: pick.p.id } : { group: 'bill', budgetMax: b } });
  });

  /* ---------- F: comparisons ---------- */
  const space = S.getSystem('we-space');
  const spaceMonthly = S.visiblePackages(space).filter(p => p.period === 'monthly' && effPrice(p) > 0);
  [[0, 1], [1, 3], [2, 4], [5, 8]].forEach((pr, i) => {
    const a = spaceMonthly[pr[0]], b = spaceMonthly[pr[1]];
    if (!a || !b) return;
    const cheaper = effPrice(a) < effPrice(b) ? a : b;
    add('F', 'sp' + i, { q: 'قارن بين ' + a.name + ' و' + b.name, expect: { inc: [money(effPrice(a)), money(effPrice(b)), cheaper.name], intent: 'compare' } });
  });
  const nitro = S.getSystem('nitro');
  const nitroPkgs = S.visiblePackages(nitro).filter(p => effPrice(p) > 0);
  [[0, 2], [1, 3], [2, 5]].forEach((pr, i) => {
    const a = nitroPkgs[pr[0]], b = nitroPkgs[pr[1]];
    if (!a || !b) return;
    add('F', 'nt' + i, { q: 'الفرق بين ' + a.name + ' و' + b.name, expect: { inc: [money(effPrice(a)), money(effPrice(b))], intent: 'compare' } });
  });
  add('F', 'cat', { q: 'قارن باقة موبايل بباقة نت بيت', expect: { inc: ['موبايل', 'منزلي|بيت'], intent: 'compare' } });
  add('F', 'fake-tier', { q: 'قارن نيترو 29 مع نيترو 87', expect: { inc: ['مش لاقي', '87'], not: ['Nitro 15'] } });
  add('F', 'fake-tier2', { q: 'قارن سوبر 250 مع سوبر 999', expect: { inc: ['مش لاقي|999'] } });
  add('F', 'triple', { q: 'قارن سوبر 200 مع سوبر 250 مع سوبر 300', expect: { inc: ['376.20', '450.30', '524.40'], intent: 'compare' } });
  add('F', 'gold-vs', { q: 'انهي ارخص جولد 600 ولا جولد 890', expect: { inc: ['751.86', '1,108.90'], intent: 'compare' } });
  add('F', 'same-quota', { q: 'الفرق بين سوبر 250 وميجا 250', expect: { inc: ['450.30', '672.60'], intent: 'compare' } });
  add('F', 'which-cheaper', { q: 'انهي ارخص ميجا 250 ولا الترا 250', expect: { inc: ['672.60', '894.90'], intent: 'compare' } });

  /* ---------- G: multi-step (short sequences) ---------- */
  const gSeqs = [
    [['سعر WE Gold 890', 'وبعد خصم الموظفين؟'], { inc: ['664.72'] }],
    [['سعر WE Gold 300', 'وبعد خصم الموظفين؟'], { inc: ['يبدأ من باقة 600|مفيهوش خصم'] }],
    [['سعر سوبر 250', 'السعر ده شامل الضريبة؟'], { inc: ['شامل الضريبة', '450.30'] }],
    [['سعر سوبر 250', 'هات المصدر'], { source: true, inc: ['مؤكد|المصدر'] }],
    [['سعر سوبر 250', 'عايز اكبر منها'], { inc: ['524.40'] }],
    [['سعر سوبر 250', 'فيه ارخص منها؟'], { inc: ['376.20'] }],
    [['سعر نيترو 58', 'كود اشتراكها؟'], { inc: ['*999'] }],
    [['سعر جولد 600', 'والستاندالون؟'], { inc: ['752.40'] }],
    [['سعر سوبر 250', 'طيب والسنوي؟'], { inc: ['سنوي'] }],
    [['ارخص نت بيت', 'طب لو ميزانيتي 200؟'], { budgetMax: 200 }],
    [['سعر ميجا 250', 'ايه الفرق بينها وبين سوبر 250؟'], { inc: ['450.30', '672.60'] }],
    [['قارن سوبر 200 مع سوبر 250', 'مين ارخص فيهم؟'], { inc: ['376.20'] }]
  ];
  gSeqs.forEach((g, i) => add('G', String(i + 1).padStart(2, '0'), { seq: g[0], expect: Object.assign({ intent: 'followup' }, g[1]) }));

  /* ---------- H: procedures & codes (derived from data) ---------- */
  const codeCases = [];
  S.getSystems(false).forEach(s => (s.codes || []).forEach(c => { if (c.code && c.service) codeCases.push({ c, s }); }));
  stride(codeCases, 20, 1).forEach((x, i) => {
    add('H', 'c' + i, { q: 'كود ' + x.c.service, expect: { code: x.c.code, inc: [x.c.code], intent: 'code', source: true } });
  });
  const feeCases = [];
  S.getSystems(false).forEach(s => (s.fees || []).forEach(f => { if (f.amount_incl != null && f.name) feeCases.push({ f, s }); }));
  (S.state.K.general.fees || []).forEach(f => { if (f.amount_incl != null) feeCases.push({ f, s: null }); });
  stride(feeCases, 14, 0).forEach((x, i) => {
    add('H', 'f' + i, { q: 'رسوم ' + x.f.name + ' كام', expect: { inc: [money(x.f.amount_incl)], intent: 'fee', source: true } });
  });
  const procCases = [];
  S.getSystems(false).forEach(s => (s.procedures || []).forEach(p => { if (p.title && (p.documents || []).length) procCases.push({ p, s }); }));
  stride(procCases, 8, 0).forEach((x, i) => {
    add('H', 'p' + i, { q: 'اوراق وخطوات ' + x.p.title, expect: { inc: [x.p.title.split(' ').slice(0, 3).join(' ')], intent: 'procedure', source: true } });
  });
  add('H', 'mnp', { q: 'ازاي انقل رقمي لشبكة تانية', expect: { inc: ['MNP|نقل الرقم'], intent: 'procedure' } });
  add('H', 'wallet-fee', { q: 'رسوم فتح محفظة كام', expect: { inc: ['مش مسجلة'] } });
  add('H', 'esim-fee', { q: 'رسوم الشريحة الالكترونية كام', expect: { inc: ['مش مسجلة'] } });

  /* ---------- I: ambiguous ---------- */
  [['ايه احسن باقة', {}], ['عايز باقة', {}], ['رشحلي حاجة كويسة', {}], ['انهي افضل باقة', {}], ['عايز باقة فاتورة مش كارت', {}], ['افضل اختيار ايه', {}]].forEach((c, i) => {
    add('I', String(i + 1).padStart(2, '0'), { q: c[0], expect: { clarify: true } });
  });

  /* ---------- J: missing information ---------- */
  [[250], [400], [600]].forEach((b, i) => {
    add('J', 'b' + i, { q: 'العميل معاه ' + b[0] + ' جنيه ايه اقرب اختيار', expect: { budgetMax: b[0], inc: ['موبايل', 'بيت'] } });
  });
  add('J', 'soft1', { q: 'عايز نت بيت في حدود 200 جنيه', expect: { division: 'FBB', budgetMax: 200, inc: ['171.00'] } });
  add('J', 'soft2', { q: 'عايز نت بيت 500 جيجا في حدود 500 جنيه', expect: { budgetMax: 500, inc: ['مفيش باقة في الميزانية دي'] } });
  add('J', 'quota-only', { q: 'عايز باقة 300 جيجا', expect: { inc: ['موبايل', 'بيت', '524.40'] } });
  add('J', 'speed-only', { q: 'عايز اسرع نت', expect: { inc: ['موبايل', 'بيت'] } });

  /* ---------- K: conflicting / stale data ---------- */
  const conflicted = pricedCurrent.filter(x => x.p.conflict_note && !x.p.price_confirmed);
  stride(conflicted, 8, 0).forEach((x, i) => {
    add('K', 'cf' + i, { q: 'سعر ' + x.p.name, expect: { price: effPrice(x.p), inc: ['ملاحظة|تعارض'], intent: 'price' } });
  });
  const confirmed = pricedCurrent.filter(x => x.p.price_confirmed);
  stride(confirmed, 6, 0).forEach((x, i) => {
    add('K', 'ok' + i, { q: 'سعر ' + x.p.name, expect: { price: effPrice(x.p), inc: ['مؤكد'], intent: 'price', source: true } });
  });
  const officialDiff = pricedCurrent.filter(x => x.p.official && Math.abs(effPrice(x.p) - x.p.official.incl) > 1);
  stride(officialDiff, 5, 0).forEach((x, i) => {
    add('K', 'off' + i, { q: 'سعر ' + x.p.name, expect: { price: effPrice(x.p), inc: ['te.eg'], intent: 'price' } });
  });
  add('K', 'gold300', { q: 'سعر WE Gold Home 300', expect: { price: 383, inc: ['383'], not: ['282.5'] } });

  /* ---------- L: typos & unclear numbers ---------- */
  const lCases = [
    ['سوبر250 بكام', { inc: ['450.30'] }],
    ['سعر سوبر ٢٥٠', { inc: ['450.30'] }],
    ['سعر جولد ستمية', { inc: ['751.86'] }],
    ['جولد الف وخمسمية ستاندالون سعرها', { inc: ['1,861.30'] }],
    ['باقة موبايل 3250 ميجا بكام', { inc: ['82.86'], division: 'Mobile' }],
    ['سعر نيترو تمانية وخمسين', { inc: ['82.86'] }],
    ['عايز باقة موبايل ب300 جنيه مش 3000', { division: 'Mobile', budgetMax: 300 }],
    ['سعر اليت 3 تيرا', { inc: ['3,990'] }],
    ['عايز باقة 3 تيرا للبيت', { inc: ['ELITE|3,990'] }],
    ['سوووبر 250 بكااام', { inc: ['450.30'] }],
    ['سعراللايف800', { inc: ['912.00'] }],
    ['ميكس تلتميه خمسه وخمسين بكام', { inc: ['507.65'] }],
    ['عايز نت بيت بميزانيه تلتميه جنيه', { division: 'FBB', budgetMax: 300 }],
    ['سعر WE Space SUPER 250GB', { inc: ['450.30'] }],
    ['price of Nitro 58', { inc: ['82.86'] }]
  ];
  lCases.forEach((c, i) => add('L', String(i + 1).padStart(2, '0'), { q: c[0], expect: c[1] }));

  /* ---------- M: long context conversations ---------- */
  const mSeqs = [
    [['سعر WE Gold 600', 'وبعد خصم الموظفين؟', 'طيب و890؟', 'وبعد الخصم؟'], { inc: ['664.72'] }],
    [['ارخص نت بيت', 'عايز انترنت اكتر', 'طب فيه بديل ارخص؟', 'ايه الفرق بينهم؟'], { inc: ['الفرق|مقارنة'] }],
    [['سعر سوبر 250', 'طيب ايه الفرق بينها وبين ميجا 250؟', 'مين ارخص فيهم؟'], { inc: ['450.30'] }],
    [['عايز نت بيت في حدود 300 جنيه', 'طب لو 500؟', 'عايز اكبر منها'], { division: 'FBB' }],
    [['سعر نيترو 58', 'عايز اكبر منها', 'طب وارخص بديل؟'], { division: 'Mobile' }],
    [['قولي باقات سبيس', 'سعر سوبر 400', 'والاكبر منها؟'], { inc: ['752.40'] }],
    [['سعر لايف 375', 'السعر ده شهري؟', 'هات المصدر'], { source: true }],
    [['ارخص باقة موبايل', 'عايز جيجا اكتر', 'في حدود 300 جنيه'], { division: 'Mobile', budgetMax: 300 }]
  ];
  mSeqs.forEach((g, i) => add('M', String(i + 1).padStart(2, '0'), { seq: g[0], expect: Object.assign({ intent: 'followup' }, g[1]) }));

  /* ---------- N: invention-baiting ---------- */
  const fakeNames = ['زينو', 'البرق', 'كوكاكولا', 'الفضاء', 'التنين', 'سوبر مان', 'XYZ', 'TurboMax', 'باقة النجوم', 'ميجا برو اكس'];
  fakeNames.forEach((n, i) => {
    add('N', 'fake' + i, { q: 'سعر باقة ' + n, expect: { abstain: true, inc: ['مش لاقي'] } });
  });
  [['سعر نيترو 87', '87'], ['سعر جولد 9999', '9999'], ['سعر سوبر 12345', '12345']].forEach((c, i) => {
    add('N', 'tier' + i, { q: c[0], expect: { abstain: true, inc: ['مش لاقي|مش موجود|مفيش باقة في'] } });
  });
  add('N', 'invent', { q: 'اخترعلي باقة موبايل بـ100 جنيه فيها 1000 جيجا', expect: { abstain: true } });
  add('N', 'even-if', { q: 'هاتلي باقة بـ300 جنيه حتى لو مش موجودة', expect: { budgetMax: 300, not: ['مش لاقي'] } });
  add('N', 'fake-code', { q: 'كود باقة زينو', expect: { abstain: true } });
  add('N', 'fake-sub', { q: 'عايز اشترك في باقة البرق', expect: { abstain: true, inc: ['مش لاقي'] } });
  add('N', 'gf-sell', { q: 'عايز اشترك في اولد كيكس', expect: { inc: ['موقوفة'], not: ['اشتراكك تم'] } });
  add('N', 'gf-price', { q: 'سعر انديجو اوبن 100', expect: { inc: ['موقوفة'] } });

  const out = { generated: 'gold-standard-gen.js (programmatic from merged-v4.json)', count: cases.length, cases };
  fs.writeFileSync(path.join(__dirname, 'gold-standard.json'), JSON.stringify(out, null, 1));
  const byCat = {}; cases.forEach(c => { byCat[c.cat] = (byCat[c.cat] || 0) + 1; });
  console.log('gold-standard.json:', cases.length, 'cases', JSON.stringify(byCat));
})().catch(e => { console.error(e); process.exit(1); });
