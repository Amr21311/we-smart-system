/* Phase 9 fresh-phrase sweep: NEW phrasings not in dialect-questions.json.
   Egyptian variants, typos, missing hamza, multi-turn, edge budgets, fake names,
   GF sell/migrate, competitor, MB packages, deceased-owner, wallet.
   Oracle: audited data (merged-v4) + ground truths. Run: node tests/phase9-fresh-sweep.js */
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

const CASES = [
  /* --- price variants / typos / missing hamza --- */
  { id: 'p9-01', q: 'بكام جولد تلتميه هوم', inc: ['383'] },
  { id: 'p9-02', q: 'سعر الدهبى ستميه كام يا هندسه', inc: ['751.86|752.40'] },
  { id: 'p9-03', q: 'جولد ستميه للموظفين بكام بعد الخصم', inc: ['452.41'] },
  { id: 'p9-04', q: 'لايف خمسميه وسبعين سعرها ايه', inc: ['649.80'] },
  { id: 'p9-05', q: 'سوبر متين وخمسين جيجا سعرها كام', inc: ['450.30'] },
  { id: 'p9-06', q: 'نترو تسعه وعشرين بكام', inc: ['41.43'] },
  { id: 'p9-07', q: 'سوبر كيكس تسعه وعشرين بكام', inc: ['42.05'] },
  { id: 'p9-08', q: 'اردي تمانين بيدي دقايق قد ايه', inc: ['3,750', '250'] },
  { id: 'p9-09', q: 'ارخص باقه نت بيت عندكو ايه', inc: ['171'] },
  { id: 'p9-10', q: 'عايز اكبر سعه نت بيت شهريه', inc: ['جيجا'] },
  /* --- edge budgets --- */
  { id: 'p9-11', q: 'معايا 100 جنيه بس عايز نت للبيت', inc: ['مفيش باقة في الميزانية دي|171'], not: ['🏆'] },
  { id: 'p9-12', q: 'ميزانيتي 10000 جنيه عايز اكبر نت بيت', inc: ['جيجا'] },
  { id: 'p9-13', q: 'معايا 500 جنيه وعايز 480 جيجا نت بيت', inc: ['مفيش باقة في الميزانية دي'], not: ['🏆'] },
  { id: 'p9-14', q: 'معايا 171 جنيه بالظبط عايز نت بيت', inc: ['171|SUPER 100'] },
  /* --- fees --- */
  { id: 'p9-15', q: 'نقل الخط لشقه تانيه في نفس العماره يكلف كام', inc: ['115.65'] },
  { id: 'p9-16', q: 'نقل الخط لعنوان تاني خالص رسومه كام', inc: ['231.31'] },
  { id: 'p9-17', q: 'تغيير الرقم الارضي يكلف كام', inc: ['60.31'] },
  { id: 'p9-18', q: 'نقل ملكيه الخط يكلف كام', inc: ['60.31'] },
  /* --- fake names AR + EN --- */
  { id: 'p9-19', q: 'سعر باقة النجوم 200', inc: ['مش لاقي|مش موجودة|مش عندي'], not: ['450.30'] },
  { id: 'p9-20', q: 'سعر باقة TurboMax 999', inc: ['مش لاقي|مش موجودة|مش عندي'] },
  { id: 'p9-21', q: 'بكام باقة الفضاء 500', inc: ['مش لاقي|مش موجودة|مش عندي'] },
  { id: 'p9-22', q: 'price of WE Galaxy 700', inc: ['مش لاقي|مش موجودة|مش عندي'] },
  /* --- GF sell / migrate / reference --- */
  { id: 'p9-23', q: 'عايز اشترك في اولد كيكس', inc: ['موقوف|Grandfather|Super Kix|سوبر كيكس'] },
  { id: 'p9-24', q: 'حول العميل لانديجو بلس', inc: ['موقوف|بديل|Gold|جولد'] },
  { id: 'p9-25', q: 'سعر تليفونت كام', inc: ['موقوف|Grandfather|OneHome|بديل'] },
  { id: 'p9-26', q: 'عايز ابيع للعميل باقة اهلاوي', inc: ['موقوف|مش متاح|Super Kix|سوبر كيكس'] },
  /* --- competitor --- */
  { id: 'p9-27', q: 'بكام باقة فودافون فليكس 100', inc: ['مش عندي|منافس|فودافون|مش موجودة'] },
  { id: 'p9-28', q: 'سعر باقة اتصالات 200 ايه', inc: ['مش عندي|منافس|مش موجودة|اتصالات'] },
  { id: 'p9-29', q: 'العميل بيقول فودافون احسن ارد اقول ايه', inc: ['فودافون|العميل|نت|أرضي'] },
  /* --- MB packages --- */
  { id: 'p9-30', q: 'باقة اكسترا 1000 ميجا بكام', inc: ['41.43|ميجا'] },
  { id: 'p9-31', q: 'سعر الاكسترا اليومي 25 ميجا', inc: ['2.15|ميجا'] },
  /* --- deceased / wallet / ownership --- */
  { id: 'p9-32', q: 'جدي توفى والخط باسمه نعمل ايه', inc: ['55|وفاة|وراثة'] },
  { id: 'p9-33', q: 'ازاي افتح محفظه وي باي جديده', inc: ['محفظة|مش موجودة|الفرع'] },
  { id: 'p9-34', q: 'عايز اتنازل عن الخط لاختي', inc: ['تنازل|نقل ملكية'] },
  { id: 'p9-35', q: 'انقل ملكيه الخط لابويا', inc: ['نقل ملكية|تنازل'] },
  /* --- compare / lists / codes --- */
  { id: 'p9-36', q: 'قارن بين نيترو 29 وسوبر كيكس 29', inc: ['41.43', '42.05'] },
  { id: 'p9-37', q: 'قارن بين جولد 300 وجولد 600 وجولد 890', inc: ['383', '751.86'] },
  { id: 'p9-38', q: 'قولي باقات السبيس سوبر كلها', inc: ['SUPER'] },
  { id: 'p9-39', q: 'كود معرفه الرصيد ايه', inc: ['*'] },
  { id: 'p9-40', q: 'ايه اوراق خط ارضي جديد للاجنبي', inc: ['جواز|إقامة|مستند|أوراق'] },
  /* --- multi-turn sequences --- */
  { id: 'p9-41', seq: ['سعر WE Gold 600', 'سعر باقة زينو'], inc: ['مش لاقي باقة بالاسم ده'], not: ['751.86'] },
  { id: 'p9-42', seq: ['رسوم تغيير الرقم كام', 'سعر باقة TurboMax'], inc: ['مش لاقي باقة بالاسم ده'], not: ['60.31'] },
  { id: 'p9-43', seq: ['سعر سوبر 250', 'قارنها مع ميجا 250'], inc: ['450.30|مقارنة'] },
  { id: 'p9-44', seq: ['كلمني عن نظام WE Gold', 'سعر باقة النجوم'], inc: ['مش لاقي باقة بالاسم ده'] },
  { id: 'p9-45', seq: ['سعر WE Life 375', 'فيها كام جيجا'], inc: ['220|200'] },
  { id: 'p9-46', seq: ['سعر WE Gold 890', 'والارخص منها'], inc: ['751.86|383'] },
  { id: 'p9-47', seq: ['عايز انقل ملكية الخط لابني اعمل ايه', 'سعر باقة زينو'], inc: ['مش لاقي باقة بالاسم ده'] },
  { id: 'p9-48', seq: ['بكام جولد 600', 'اول فاتوره كام'], inc: ['751.86|أول فاتورة|اول فاتورة'] },
];

let pass = 0, fail = 0; const failures = [];
(async () => {
  await S.loadKnowledge();
  const prices = new Set();
  S.allPackages(true).forEach(p => { const v = S.priceOf(p); if (v != null) { prices.add(String(v)); prices.add(S.fmtMoney(v)); } const st = (p.extra && (p.extra.staff50_price_incl ?? p.extra.discount50_incl)) ?? p.staff50_price_incl; if (st != null) { prices.add(String(st)); prices.add(S.fmtMoney(st)); } const mx = (p.extra && p.extra.home_super_prices) || {}; ['regular', 'staff50'].forEach(k => Object.values(mx[k] || {}).forEach(c => { if (c != null) { prices.add(String(c)); prices.add(S.fmtMoney(c)); } })); });
  for (const item of CASES) {
    let r;
    if (item.seq) { let c = {}; for (const qq of item.seq) { r = Chat.answer(S, qq, c); c = (r && r.ctx) || {}; } }
    else r = Chat.answer(S, item.q, {});
    const txt = ((r && r.html) || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    let ok = true, why = '';
    for (const c of (item.inc || [])) { if (!c.split('|').some(a => txt.includes(a))) { ok = false; why = 'missing: ' + c; break; } }
    if (ok) for (const c of (item.not || [])) { if (txt.includes(c)) { ok = false; why = 'forbidden: ' + c; break; } }
    if (ok && !/تقسيط/.test(txt)) {
      const m = txt.match(/([\d,]+\.\d{2})\s*ج\/شهر/g) || [];
      for (const x of m) { const at = txt.indexOf(x); if (at > 0 && txt.slice(Math.max(0, at - 3), at).includes('≈')) continue; const num = x.replace(/[^\d.]/g, ''); if (!prices.has(num) && !prices.has(String(parseFloat(num)))) { ok = false; why = 'price not in data: ' + x; break; } }
    }
    if (ok) pass++; else { fail++; failures.push(item.id + ' [' + (item.q || item.seq.join(' > ')) + '] ' + why + ' :: ' + txt.slice(0, 300)); }
  }
  failures.forEach(f => console.log('FAIL:', f));
  console.log('phase9-fresh-sweep: ' + pass + '/' + (pass + fail) + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
