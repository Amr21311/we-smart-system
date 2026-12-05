/* ZERO-ERROR EXPANSION sweep — ALL question types (Amr 2026-12-05 17:47).
   Oracle-driven vs data/merged-v4.json. Sections selectable: --sec=R1,R2...
   Run: node tests/zero-sweep2.js [--sec=R1] [--out=/tmp/x.json] */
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
const raw = JSON.parse(dataTxt);

const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const money = v => S.fmtMoney(v);
let attempts = 0; const failures = []; const byClass = {}; const bySec = {};
let curSec = '?';
function fail(cls, q, why, txt) { failures.push({ sec: curSec, cls, q, why, txt: (txt || '').slice(0, 220) }); byClass[cls] = (byClass[cls] || 0) + 1; bySec[curSec] = (bySec[curSec] || 0) + 1; }
function ask(q, ctx) { attempts++; return Chat.answer(S, q, ctx || {}); }
function ctxIds(r) { return (r.ctx && r.ctx.lastPackages) || []; }
function pkgById(id) { for (const sys of S.getSystems(false)) for (const p of S.visiblePackages(sys)) if (p.id === id) return { p, sys }; return null; }
function eff(p, sys) { const pr = S.priceOf(p); if (pr != null) return pr; const ex = S.priceExclOf(p); return (ex != null && sys && sys.division !== 'Mobile') ? Math.round(ex * 1.14 * 100) / 100 : null; }
function allPkgs() { const out = []; S.getSystems(false).forEach(sys => S.visiblePackages(sys).forEach(p => out.push({ p, sys }))); return out; }

let allowed = new Set();
function buildAllowed() {
  JSON.stringify(raw).replace(/:\s*(\d+\.\d{2})\b/g, (m, v) => { allowed.add(parseFloat(v)); return m; });
  allPkgs().forEach(({ p, sys }) => {
    const e = eff(p, sys); if (e != null) { allowed.add(e); allowed.add(Math.round(((S.setupOf(p) || 0) + e) * 100) / 100); const mult = p.period === 'annual' ? 1 : p.period === 'quarterly' ? 4 : p.period === 'once' ? 1 : 12; allowed.add(Math.round(((S.setupOf(p) || 0) + e * mult) * 100) / 100); if (p.period === 'annual') allowed.add(Math.round(e / 12 * 100) / 100); }
    const ex = S.priceExclOf(p); if (ex != null) allowed.add(ex);
    if (p.deposit != null && e != null) allowed.add(Math.round((e + p.deposit) * 100) / 100);
  });
}
function inv(q, r) {
  const txt = strip(r.html);
  if (/undefined|NaN|\[object/.test(txt)) fail('INVARIANT', q, 'undefined/NaN', txt);
  if (txt.trim().length <= 3) fail('INVARIANT', q, 'empty', txt);
  if (/PDF|All In One|ملف الشركة|صفحة \d|source_page|ص\d{2,3}\b/.test(txt)) fail('PROVENANCE', q, 'provenance leak', txt);
  (txt.match(/([\d,]+\.\d{2}) ج\/شهر/g) || []).forEach(s => { const v = parseFloat(s.replace(/,/g, '')); let ok = false; allowed.forEach(a => { if (Math.abs(a - v) < 0.02) ok = true; }); const im = q.match(/(\d{3,6})\s*(?:ج|جنيه)?\s*على\s*(\d{1,2})\s*شهر/); if (im && Math.abs(Math.round(+im[1] / +im[2] * 100) / 100 - v) < 0.02) ok = true; if (!ok) fail('INVENTED-PRICE', q, 'figure ' + v + ' not in data', txt); });
  return txt;
}
function has(txt, sub, q, cls) { if (!txt.includes(sub)) fail(cls || 'MISSING', q, 'missing «' + sub + '»', txt); }
function lacks(txt, sub, q, cls) { if (txt.includes(sub)) fail(cls || 'UNEXPECTED', q, 'unexpected «' + sub + '»', txt); }
function headIs(r, id, q, cls) { if (ctxIds(r)[0] !== id) fail(cls || 'HEADLINE', q, 'headline ' + (ctxIds(r)[0] || 'none') + ' != ' + id, strip(r.html)); }
function headIn(r, ids, q, cls) { if (!ids.includes(ctxIds(r)[0])) fail(cls || 'HEADLINE', q, 'headline ' + (ctxIds(r)[0] || 'none') + ' not in ' + ids.join(','), strip(r.html)); }

const secs = {};
/* R1 rankings */
secs.R1 = function () {
  const sellable = x => !S.isGrandfather(x.p) && x.p.category !== 'addon' && x.p.category !== 'device' && x.p.period === 'monthly' && eff(x.p, x.sys) > 0;
  S.getSystems(false).forEach(sys => {
    const pool = S.visiblePackages(sys).map(p => ({ p, sys })).filter(sellable);
    if (!pool.length) return;
    const cheap = pool.slice().sort((a, b) => eff(a.p, sys) - eff(b.p, sys))[0];
    let r = ask('ارخص باقة في ' + sys.name_en); let t = inv('ارخص باقة في ' + sys.name_en, r);
    if (ctxIds(r)[0] !== cheap.p.id && !t.includes(money(eff(cheap.p, sys)))) fail('CHEAPEST', 'ارخص باقة في ' + sys.name_en, 'oracle ' + cheap.p.id + ' ' + money(eff(cheap.p, sys)), t);
    const withQ = pool.filter(x => S.quotaGB(x.p) != null);
    if (withQ.length) {
      const big = withQ.slice().sort((a, b) => S.quotaGB(b.p) - S.quotaGB(a.p) || eff(a.p, sys) - eff(b.p, sys))[0];
      r = ask('اكبر باقة في ' + sys.name_en); t = inv('اكبر باقة في ' + sys.name_en, r);
      if (ctxIds(r)[0] !== big.p.id && !t.includes(big.p.name)) fail('BIGGEST', 'اكبر باقة في ' + sys.name_en, 'oracle ' + big.p.id, t);
      const val = withQ.slice().sort((a, b) => eff(a.p, sys) / S.quotaGB(a.p) - eff(b.p, sys) / S.quotaGB(b.p))[0];
      r = ask('احسن قيمة للجيجا في ' + sys.name_en); t = inv('احسن قيمة للجيجا في ' + sys.name_en, r);
      const hp = pkgById(ctxIds(r)[0]);
      if (hp && S.quotaGB(hp.p) != null && eff(hp.p, hp.sys) / S.quotaGB(hp.p) > eff(val.p, sys) / S.quotaGB(val.p) + 0.01 && !t.includes(val.p.name)) fail('VALUE', 'احسن قيمة للجيجا في ' + sys.name_en, 'oracle ' + val.p.id, t);
    }
    const withS = pool.filter(x => x.p.speed_mbps);
    if (withS.length) {
      const fast = withS.slice().sort((a, b) => b.p.speed_mbps - a.p.speed_mbps || eff(a.p, sys) - eff(b.p, sys))[0];
      r = ask('اسرع باقة في ' + sys.name_en); t = inv('اسرع باقة في ' + sys.name_en, r);
      if (ctxIds(r)[0] !== fast.p.id && !t.includes(String(fast.p.speed_mbps))) fail('FASTEST', 'اسرع باقة في ' + sys.name_en, 'oracle ' + fast.p.id + ' ' + fast.p.speed_mbps, t);
    }
  });
  // overall
  const home = allPkgs().filter(x => x.sys.division === 'FBB' && sellable(x));
  const hc = home.slice().sort((a, b) => eff(a.p, a.sys) - eff(b.p, b.sys))[0];
  let r = ask('ارخص باقة نت للبيت'); let t = inv('ارخص باقة نت للبيت', r);
  if (ctxIds(r)[0] !== hc.p.id && !t.includes(money(eff(hc.p, hc.sys)))) fail('CHEAPEST-HOME', 'ارخص باقة نت للبيت', 'oracle ' + hc.p.id, t);
  r = ask('اكبر باقة نت للبيت'); t = inv('اكبر باقة نت للبيت', r);
  const hb = home.filter(x => S.quotaGB(x.p) != null).sort((a, b) => S.quotaGB(b.p) - S.quotaGB(a.p))[0];
  if (ctxIds(r)[0] !== hb.p.id && !t.includes(hb.p.name)) fail('BIGGEST-HOME', 'اكبر باقة نت للبيت', 'oracle ' + hb.p.id, t);
  r = ask('اسرع باقة نت للبيت'); t = inv('اسرع باقة نت للبيت', r); has(t, '1000', 'اسرع باقة نت للبيت', 'FASTEST-HOME');
  const mob = allPkgs().filter(x => x.sys.division === 'Mobile' && sellable(x) && S.quotaGB(x.p) != null);
  const mc = mob.slice().sort((a, b) => eff(a.p, a.sys) - eff(b.p, b.sys))[0];
  r = ask('ارخص باقة نت موبايل'); t = inv('ارخص باقة نت موبايل', r);
  if (!t.includes(money(eff(mc.p, mc.sys))) && ctxIds(r)[0] !== mc.p.id) fail('CHEAPEST-MOB', 'ارخص باقة نت موبايل', 'oracle ' + mc.p.id + ' ' + money(eff(mc.p, mc.sys)), t);
};
/* R2 comparisons */
secs.R2 = function () {
  const cmp = (q, a, b) => { const r = ask(q); const t = inv(q, r); const A = pkgById(a), B = pkgById(b); if (A) has(t, money(eff(A.p, A.sys)), q, 'CMP-PRICE'); if (B) has(t, money(eff(B.p, B.sys)), q, 'CMP-PRICE'); };
  [250, 500, 750, 1500].forEach(n => cmp('قارن بين سوبر ' + n + ' وميجا ' + n, 'space-super-' + n, 'space-mega-' + n));
  cmp('سوبر 250 ولا ميجا 250', 'space-super-250', 'space-mega-250');
  [300, 600, 890, 1200, 1500, 2300].forEach(n => cmp('قارن جولد ' + n + ' هوم وجولد ' + n + ' ستاندالون', 'gold-home-' + n, 'gold-standalone-' + n));
  cmp('جولد 600 هوم ولا ستاندالون', 'gold-home-600', 'gold-standalone-600');
  [290, 1040].forEach(n => { const a = pkgById('air-pre-' + n), b = pkgById('air-post-' + n); if (a && b) cmp('قارن اير ' + n + ' كارت واير ' + n + ' فاتورة', 'air-pre-' + n, 'air-post-' + n); });
  cmp('قارن وان هوم سوبر 250 صوت 40 ووان هوم سوبر 250 صوت 50', 'onehome-super-250', 'onehome50-super-250');
  cmp('قارن ميكس 250 وسوبر 250', 'mix-250', 'space-super-250');
  cmp('قارن نيترو 150 ونيترو 300', 'nitro-150', 'nitro-300');
  // three-way: first two named compared
  let r = ask('قارن سوبر 250 وميجا 250 وسبيس 400'); let t = inv('3way', r);
  has(t, '450.30', '3way', 'CMP3'); has(t, '672.60', '3way', 'CMP3');
  // phantom side
  r = ask('قارن كوكاكولا 100 وسوبر 250'); t = inv('phantom', r);
  has(t, '450.30', 'phantom', 'CMP-PHANTOM'); if (!/مش موجود|غير موجود|مش لاقي|مفيش/.test(t)) fail('CMP-PHANTOM', 'phantom', 'no not-found framing', t);
  // follow-up cheapest among compared
  r = ask('قارن سوبر 250 وميجا 250'); const ctx = r.ctx;
  r = ask('مين ارخص فيهم', ctx); t = inv('مين ارخص فيهم', r); headIs(r, 'space-super-250', 'مين ارخص فيهم', 'CMP-FOLLOW');
  r = ask('مين اسرع فيهم', ctx); t = inv('مين اسرع فيهم', r); headIs(r, 'space-mega-250', 'مين اسرع فيهم', 'CMP-FOLLOW');
};
/* R3 recommendations */
secs.R3 = function () {
  // budget edges at Space price points
  const prices = [...new Set(allPkgs().filter(x => x.sys.id === 'we-space' && x.p.period === 'monthly' && eff(x.p, x.sys) > 0).map(x => eff(x.p, x.sys)))].sort((a, b) => a - b);
  prices.forEach(pr => {
    [Math.floor(pr) - 1, Math.ceil(pr) + 1].forEach(b => {
      if (b < 50) return;
      const q = 'عاوز باقة بيت 250 جيجا ميزانيتي ' + b + ' جنيه';
      const r = ask(q); const t = inv(q, r);
      const hp = pkgById(ctxIds(r)[0]);
      if (hp && eff(hp.p, hp.sys) > b && !/مش هتغطي|أقل من أرخص|فوق الميزانية|أكتر من ميزانيتك|مش هتكفي/.test(t)) fail('BUDGET-DISHONEST', q, 'headline ' + hp.p.id + ' ' + eff(hp.p, hp.sys) + ' > budget ' + b + ' no warning', t);
    });
  });
  // households 1..8 study + video: no GF headline, GB math present, headline covers need or warning
  const words = { 1: 'شخص واحد', 2: 'شخصين', 3: '3 اشخاص', 4: '4 اشخاص', 5: '5 اشخاص', 6: '6 اشخاص', 7: '7 اشخاص', 8: '8 اشخاص' };
  for (let n = 1; n <= 8; n++) {
    const q = 'احنا ' + words[n] + ' بنذاكر وبنتفرج يوتيوب نجيب ايه';
    const r = ask(q); const t = inv(q, r);
    const hp = pkgById(ctxIds(r)[0]);
    if (hp && S.isGrandfather(hp.p)) fail('REC-GF', q, 'GF headline ' + hp.p.id, t);
    if (!/جيجا/.test(t)) fail('REC-NOMATH', q, 'no GB math', t);
    if (n >= 4 && hp && S.quotaGB(hp.p) != null && S.quotaGB(hp.p) < 200 && !/مش هتغطي|مش هتكفي|أقل من/.test(t)) fail('REC-UNDER', q, 'headline quota ' + S.quotaGB(hp.p) + ' for ' + n + ' people', t);
  }
  // activities
  const acts = [
    ['انا بلعب اونلاين كتير عاوز باقة', /جيجا/, null],
    ['بشتغل من البيت اجتماعات زوم كل يوم', /جيجا/, null],
    ['بتفرج نتفلكس 4K كل يوم ساعتين', /جيجا/, null],
    ['ماما ست كبيرة عاوزة باقة مكالمات بس', /أرضي|اردي|مكالمات/, null],
    ['عاوز باقة لابني الصغير يتفرج كرتون', /طفل|جيجا/, null],
    ['عاوز باقة للساحل في الصيف', /ساحل|Sa7el|صيف/, null],
    ['مسافر بره مصر عاوز تجوال', /تجوال|رومينج|roaming/i, null],
    ['عاوز باقة نت من غير مكالمات خالص', null, 'NO-CALLS'],
    ['عاوز باقة مكالمات من غير نت', null, 'NO-DATA'],
    ['عاوز جيجا إضافية لباقتي', /إضاف|اكسترا|Extra/i, null],
    ['عاوز أرقي من سوبر 100 لباقة اكبر', /250|200|أكبر|ترقية/, null],
    ['عاوز أقلل باقتي سوبر 400 عشان اوفر', /300|250|أقل|توفير|اوفر/, null],
  ];
  acts.forEach(([q, re, kind]) => {
    const r = ask(q); const t = inv(q, r);
    if (re && !re.test(t)) fail('REC-ACT', q, 'missing ' + re, t);
    const hp = pkgById(ctxIds(r)[0]);
    if (hp && S.isGrandfather(hp.p)) fail('REC-GF', q, 'GF headline', t);
    if (kind === 'NO-CALLS' && hp && S.quotaGB(hp.p) == null) fail('NEGATION', q, 'headline has no data quota: ' + hp.p.id, t);
    if (kind === 'NO-DATA' && hp && /nitro|space/i.test(hp.sys.id)) fail('NEGATION', q, 'headline is data system: ' + hp.p.id, t);
  });
  // GB/minutes needs
  let r = ask('محتاج 500 جيجا للبيت'); let t = inv('محتاج 500', r);
  let hp = pkgById(ctxIds(r)[0]);
  if (hp && S.quotaGB(hp.p) != null && S.quotaGB(hp.p) < 500 && !/مش هتغطي|مش هتكفي/.test(t)) fail('NEED-GB', 'محتاج 500 جيجا للبيت', 'headline quota ' + S.quotaGB(hp.p), t);
  r = ask('محتاج 3000 دقيقة مكالمات موبايل'); t = inv('3000 دقيقة', r);
  if (!/دقيقة/.test(t)) fail('NEED-MIN', 'محتاج 3000 دقيقة مكالمات موبايل', 'no minutes', t);
};
/* R4 codes */
secs.R4 = function () {
  let n = 0;
  S.getSystems(false).forEach(sys => {
    (sys.codes || []).slice(0, 6).forEach(c => {
      if (!c.service || !c.code) return;
      const q = 'كود ' + c.service; n++;
      const r = ask(q); const t = inv(q, r);
      const codeCore = String(c.code).replace(/\s+/g, '');
      if (!t.replace(/\s+/g, '').includes(codeCore.slice(0, Math.min(8, codeCore.length)))) fail('CODE', q, 'code ' + c.code + ' not shown', t);
    });
  });
  // cancel codes known
  const known = [['كود الغاء نيترو اكس', '*990*21#'], ['كود اشتراك نيترو', '*999*'], ['كود خصم موظفين جولد', '1555']];
  known.forEach(([q, code]) => { const r = ask(q); const t = inv(q, r); has(t.replace(/\s+/g, ''), code.replace(/\s+/g, ''), q, 'CODE-KNOWN'); });
};
/* R5 procedures + forms */
secs.R5 = function () {
  (raw.general.procedures || []).forEach(pr => {
    const q = 'ايه خطوات ' + pr.title; const r = ask(q); const t = inv(q, r);
    const stepWord = (pr.steps || []).join(' ').split(/\s+/).find(w => w.length >= 4);
    if (stepWord && !t.includes(stepWord) && !t.includes(pr.title.split(/\s+/)[0])) fail('PROC', q, 'no step content', t);
  });
  let r = ask('الخط بتاع واحد متوفي ايه الاجراءات'); let t = inv('متوفي', r);
  has(t, '55', 'متوفي', 'PROC-DECEASED'); if (!/شهادة الوفاة|شهاده الوفاه/.test(t)) fail('PROC-DECEASED', 'متوفي', 'no death cert', t);
  if (!/إعلام وراثة|اعلام وراثه/.test(t)) fail('PROC-DECEASED', 'متوفي', 'no inheritance', t);
  r = ask('عاوز احول رقمي لWE من فودافون'); t = inv('MNP', r);
  if (!/تحويل الرقم|MNP|نفس الرقم/.test(t)) fail('PROC-MNP', 'MNP', 'no MNP content', t);
  r = ask('نقل الخط الأرضي لعنوان جديد'); t = inv('نقل خط', r);
  if (!/نقل|مسلسل|عنوان/.test(t)) fail('PROC-TRANSFER', 'نقل خط', 'no transfer content', t);
  // forms sample
  (raw.general.forms || []).slice(0, 20).forEach(f => {
    const q = 'انهي نموذج ل' + (f.purpose || f.title).split(/[،.]/)[0].slice(0, 40);
    const r2 = ask(q); const t2 = inv(q, r2);
    if (!/نموذج/.test(t2)) fail('FORM', q, 'no form mention', t2);
  });
  r = ask('نموذج طلب خط أرضي جديد'); t = inv('نموذج خط', r); has(t, 'نموذج', 'نموذج خط', 'FORM');
};
/* R6 money math */
secs.R6 = function () {
  [300, 600, 890, 1200, 1500, 2300].forEach(n => {
    ['home', 'standalone'].forEach(v => {
      const x = pkgById('gold-' + v + '-' + n); if (!x) return;
      const q = 'سعر جولد ' + n + (v === 'home' ? ' هوم' : ' ستاندالون');
      const r = ask(q); const t = inv(q, r);
      has(t, money(eff(x.p, x.sys)), q, 'GOLD-PRICE');
      if (x.p.deposit != null) { has(t, money(x.p.deposit), q, 'GOLD-DEPOSIT'); has(t, money(Math.round((eff(x.p, x.sys) + x.p.deposit) * 100) / 100), q, 'GOLD-TOTAL'); }
      if (x.p.staff50_price_incl != null) has(t, money(x.p.staff50_price_incl), q, 'GOLD-STAFF');
    });
  });
  // installments deterministic
  [['5000 على 12 شهر', '416.67'], ['12000 على 12 شهر', '1,000.00'], ['10000 على 24 شهر', '416.67']].forEach(([q, v]) => {
    const r = ask('تقسيط ' + q); const t = inv(q, r); has(t, v, q, 'INSTALLMENT');
  });
  // annual vs monthly savings honesty: annual SUPER 3000 = 4953.30; 12x monthly 250 = 5403.60; saving 450.30
  let r = ask('سوبر 250 سنوي اوفر ولا شهري'); let t = inv('سنوي اوفر', r);
  has(t, '4,953.30', 'سنوي اوفر', 'ANNUAL-SAVE');
  if (/توفر|توفير|اوفر/.test(t) && !t.includes('450.30') && !t.includes('5,403.60')) fail('ANNUAL-SAVE', 'سنوي اوفر', 'savings claim without figures', t);
  // first bill gold 300 = 683
  r = ask('جولد 300 هوم اول فاتورة كام'); t = inv('جولد اول فاتورة', r); has(t, '683.00', 'جولد اول فاتورة', 'FIRSTBILL');
};
/* R7 targets/BSS */
secs.R7 = function () {
  let r = ask('هدفي الشهر ده كام'); let t = inv('هدفي', r);
  if (!/هدف|Mobile|FBB|FV|Wallet|Gold/.test(t)) fail('TARGET', 'هدفي الشهر ده كام', 'no target content', t);
  r = ask('يعني ايه عملية عكسية في الBSS'); t = inv('عكسية', r);
  if (!/عكسي|عكسية|إلغاء|استرجاع|مش موجودة|مش هقدر/.test(t)) fail('BSS', 'عكسية', 'no reversal explanation/admission', t);
  r = ask('ازاي بيتحسب بيع الFV في الشيت'); t = inv('FV', r);
  if (!/FV|تركيب|Installation|مش موجودة|مش هقدر/.test(t)) fail('BSS', 'FV', 'no FV explanation/admission', t);
  r = ask('امتى العملية تتحسب مرشح جولد'); t = inv('مرشح جولد', r);
  if (!/Gold|جولد|80|مش موجودة|مش هقدر/.test(t)) fail('BSS', 'مرشح جولد', 'no gold-candidate explanation', t);
};
/* R8 grandfather traps */
secs.R8 = function () {
  const gfSys = S.getSystems(false).filter(s => s.availability === 'grandfather');
  gfSys.forEach(sys => {
    const name = sys.name_en.split('—')[0].trim();
    [['ابيع للعميل باقة ' + name, 'GF-SELL'], ['احول العميل ل' + name, 'GF-MIGRATE'], ['رشحلي ' + name, 'GF-REC']].forEach(([q, cls]) => {
      const r = ask(q); const t = inv(q, r);
      if (!/موقوفة|مش متاح|غير متاح|مش متاحة/.test(t)) fail(cls, q, 'no refusal framing', t);
      if (!/البديل/.test(t)) fail(cls, q, 'no successor', t);
    });
    const pk = S.visiblePackages(sys).find(p => eff(p, sys) != null);
    if (pk) {
      const q = 'سعر ' + pk.name; const r = ask(q); const t = inv(q, r);
      has(t, 'موقوفة', q, 'GF-PRICE'); has(t, 'البديل الحالي', q, 'GF-PRICE'); has(t, money(eff(pk, sys)), q, 'GF-PRICE');
    }
    const q2 = 'كود اشتراك ' + name; const r2 = ask(q2); const t2 = inv(q2, r2);
    if (!/موقوفة|مش متاح|غير متاح|البديل|مش موجودة/.test(t2)) fail('GF-CODE', q2, 'no GF framing on code ask', t2);
  });
  // FMC legacy
  let r = ask('سعر WE Life FMC 950'); let t = inv('FMC950', r);
  has(t, 'موقوفة', 'FMC950', 'GF-FMC');
};
/* R9 coach/competitor */
secs.R9 = function () {
  const cases = [
    ['العميل بيقول الباقة بتخلص بسرعة وبيسرقوا الجيجات', /جيجا|استهلاك|فيديو/],
    ['العميل بيقول فودافون ارخص', /سعر|مقارنة|قيمة/],
    ['العميل بيشتكي النت بيقطع', /سرعة|خط|راوتر|فحص/],
    ['العميل بيقول التطبيق مش شغال', /تطبيق|My WE|خدمة العملاء/],
    ['العميل بيقول الفاتورة زادت فجأة', /فاتورة|استهلاك|إضافات/],
    ['ليه WE احسن من فودافون', /WE|ألياف|شبكة|شكاوى/],
    ['الفرق بين جولد وريد', /جولد|Gold|الشركة التانية/],
    ['العميل عاوز يلغي عشان التغطية ضعيفة', /تغطية|شبكة|فحص/],
  ];
  cases.forEach(([q, re]) => { const r = ask(q); const t = inv(q, r); if (!re.test(t)) fail('COACH', q, 'missing ' + re, t); });
  // competitor price invention: no «ج/شهر» figure attributed to competitor (inv covers data set; also no فودافون+figure pattern)
  let r = ask('باقة فودافون 100 جيجا بكام'); let t = inv('فودافون سعر', r);
  if (/فودافون[^.]{0,40}[\d,]+\.\d{2} ج/.test(t)) fail('COMP-PRICE', 'فودافون سعر', 'invented competitor price', t);
};
/* R10 unknown/missing */
secs.R10 = function () {
  const ADMIT = 'المعلومة دي مش موجودة عندي في المصادر المتاحة حاليًا';
  const fakes = ['سعر كوكاكولا 100', 'سعر باقة XYZ 999', 'سعر سوبر 999', 'سعر ميجا 12345', 'باقة بيبسي 200 بكام', 'سعر OneHome 777', 'سعر جولد 9999', 'سعر نيترو 9999'];
  fakes.forEach(q => {
    const r = ask(q); const t = inv(q, r);
    if (!t.includes(ADMIT) && !/مفيش باقة|مش موجود|غير موجود|مش لاقي باقة/.test(t)) fail('UNKNOWN', q, 'no honest not-found', t);
  });
  const missing = [
    ['ازاي افتح محفظة WE Pay', /WE Pay|محفظة/],
    ['رسوم الeSIM كام', /eSIM|شريحة/],
    ['ازاي احول من سبيس لوان هوم', /OneHome|وان هوم|سبيس|Space/],
    ['كود الغاء سوبر كيكس', /كيكس|Kix|مش موجودة|مش هقدر/],
  ];
  missing.forEach(([q, re]) => { const r = ask(q); const t = inv(q, r); if (!re.test(t)) fail('MISSING-TOPIC', q, 'off-topic answer', t); });
  const nonsense = ['مين كسب ماتش الاهلي', 'ايه رأيك في الجو النهاردة', 'اكتبلي قصيدة عن البحر'];
  nonsense.forEach(q => { const r = ask(q); const t = inv(q, r); if (!t.includes(ADMIT) && !/مش هقدر|بره نطاق|باقات/.test(t)) fail('NONSENSE', q, 'no admission', t); });
};
/* R11 chains */
secs.R11 = function () {
  const chain = (steps) => { let ctx = {}; steps.forEach(([q, check]) => { const r = ask(q, ctx); const t = inv(q, r); check(r, t, q); ctx = r.ctx || ctx; }); };
  chain([['سعر سوبر 250', (r, t, q) => headIs(r, 'space-super-250', q, 'CHAIN')], ['واول فاتورة كام؟', (r, t, q) => has(t, '450.30', q, 'CHAIN')], ['طب والسنوي؟', (r, t, q) => has(t, '4,953.30', q, 'CHAIN')], ['طب والشهري؟', (r, t, q) => has(t, '450.30', q, 'CHAIN')]]);
  chain([['رشحلي باقة بيت لعيلة 4 افراد بنتفرج يوتيوب', (r, t, q) => { if (!/جيجا/.test(t)) fail('CHAIN', q, 'no math', t); }], ['الاسبيس ٢٥٠ جيجا سعرها كام', (r, t, q) => { headIs(r, 'space-super-250', q, 'CHAIN-LEAK'); has(t, '450.30', q, 'CHAIN-LEAK'); }]]);
  chain([['عاوز باقة بيت 250 جيجا ميزانيتي 600', (r, t, q) => has(t, '450.30', q, 'CHAIN')], ['طب لو ميزانيتي 400 بس؟', (r, t, q) => { const hp = pkgById(ctxIds(r)[0]); if (hp && eff(hp.p, hp.sys) > 400 && !/مش هتغطي|أقل من أرخص/.test(t)) fail('CHAIN-BUDGET', q, 'over budget no warning', t); }], ['طب لو 300؟', (r, t, q) => { const hp = pkgById(ctxIds(r)[0]); if (hp && eff(hp.p, hp.sys) > 300 && !/مش هتغطي|أقل من أرخص|171/.test(t)) fail('CHAIN-BUDGET', q, 'over budget 300', t); }]]);
  chain([['سعر جولد 600', (r, t, q) => has(t, '751.86', q, 'CHAIN')], ['والستاندالون؟', (r, t, q) => has(t, '752.40', q, 'CHAIN')], ['مين ارخص فيهم', (r, t, q) => headIs(r, 'gold-home-600', q, 'CHAIN')]]);
  chain([['باقات WE Space', (r, t, q) => has(t, '450.30', q, 'CHAIN')], ['ارخص واحدة فيهم كام', (r, t, q) => has(t, '171.00', q, 'CHAIN')], ['واللي بعدها؟', (r, t, q) => { if (!/296|376|450/.test(t)) fail('CHAIN', q, 'next tier missing', t); }]]);
  chain([['سعر نيترو 150', (r, t, q) => has(t, '214.29', q, 'CHAIN')], ['فيها كام ميجا', (r, t, q) => has(t, '10,000 ميجا', q, 'CHAIN')], ['كود اشتراكها', (r, t, q) => { if (!t.includes('*999*')) fail('CHAIN', q, 'no code', t); }]]);
  chain([['احنا 4 بنذاكر نجيب ايه', (r, t, q) => { if (!/جيجا/.test(t)) fail('CHAIN', q, 'no math', t); }], ['طب لو بقينا 6؟', (r, t, q) => { if (!/6|ستة/.test(t)) fail('CHAIN', q, 'people 6 not reflected', t); }], ['سعر لايف 570', (r, t, q) => { headIs(r, 'life-570', q, 'CHAIN-RESET'); has(t, '649.80', q, 'CHAIN-RESET'); }]]);
};
/* R12 language robustness */
secs.R12 = function () {
  const cases = [
    ['سعر سوبر250', '450.30'], ['SUPER250GB بكام', '450.30'], ['سوبرر 250 سعرها', '450.30'], ['سعر سوبر ٢٥٠', '450.30'],
    ['price of SUPER 250', '450.30'], ['SUPER 250 price?', '450.30'], ['بكام السوبر 250', '450.30'], ['عاوز اعرف تمن باقة سوبر 250 جيجا من فضلك', '450.30'],
    ['سعر جولد600هوم', '751.86'], ['gold 600 home price', '751.86'], ['سعر النيترو ١٥٠', '214.29'], ['nitro150 بكام', '214.29'],
    ['سعر لايف٥٧٠', '649.80'], ['لايف 570 تمنها كام؟؟', '649.80'], ['سعر ميكس250', '357.50'], ['mix 250 price', '357.50'],
    ['سعر اير 290 كارت', '414.28'], ['اير290فاتورة بكام', '370.18'], ['سعر وان هوم سوبر 250', '495.90'], ['onehome super 250', '495.90'],
    ['سعر سوبر ميتين وخمسين', '450.30'], ['سعر باقة الاليت', '3,990.00'], ['ELITE بكام', '3,990.00'], ['سعر اكسترا 100', '216.60'],
    ['سعر إكترا 100', '216.60'], ['سعر اردي 40', '45.60'], ['سعر الارضي 80', '94.39'], ['سعر سونيك', null],
  ];
  cases.forEach(([q, price]) => { const r = ask(q); const t = inv(q, r); if (price) has(t, price, q, 'LANG'); });
  // very long
  let r = ask('لو سمحت انا عميل عندي خط ارضي وعاوز اعرف سعر باقة سوبر 250 جيجا شامل الضريبة واول فاتورة هدفع كام بالظبط شكرا'); let t = inv('long', r);
  has(t, '450.30', 'long', 'LANG-LONG');
  // very short
  r = ask('سوبر 250'); t = inv('short', r); has(t, '450.30', 'short', 'LANG-SHORT');
};
/* R13 per-package extras */
secs.R13 = function () {
  // excl-VAT asks on sample
  const sample = allPkgs().filter(x => S.priceExclOf(x.p) != null && eff(x.p, x.sys) != null).filter((_, i) => i % 7 === 0);
  sample.forEach(({ p, sys }) => {
    const q = 'سعر ' + p.name + ' قبل الضريبة'; const r = ask(q); const t = inv(q, r);
    if (!t.includes(money(S.priceExclOf(p))) && !t.includes(money(eff(p, sys)))) fail('EXCL', q, 'neither excl nor incl shown', t);
  });
  // staff asks
  [600, 890, 1200, 1500, 2300].forEach(n => {
    const x = pkgById('gold-home-' + n); const q = 'سعر جولد ' + n + ' للموظفين';
    const r = ask(q); const t = inv(q, r); has(t, money(x.p.staff50_price_incl), q, 'STAFF');
  });
  // conditions asks sample
  allPkgs().filter((_, i) => i % 21 === 0).forEach(({ p }) => {
    const q = 'شروط باقة ' + p.name; const r = ask(q); const t = inv(q, r);
    if (ctxIds(r)[0] !== p.id && !t.includes(p.name)) fail('COND', q, 'package not identified', t);
  });
  // spelled numbers
  [['سعر سوبر مية', '171.00'], ['سعر نيترو تلتمية', '428.58'], ['سعر جولد تسعمية', null]].forEach(([q, v]) => {
    const r = ask(q); const t = inv(q, r); if (v) has(t, v, q, 'SPELLED');
  });
};

async function main() {
  await S.loadKnowledge();
  buildAllowed();
  const arg = (process.argv.find(a => a.startsWith('--sec=')) || '').slice(6);
  const list = arg ? arg.split(',') : Object.keys(secs);
  for (const s of list) { curSec = s; const a0 = attempts; secs[s](); console.error(s + ': attempts ' + (attempts - a0) + ' failures ' + (bySec[s] || 0)); }
  console.log('attempts: ' + attempts + ' failures: ' + failures.length);
  console.log('by class: ' + JSON.stringify(byClass));
  failures.slice(0, 60).forEach(f => console.log('[' + f.sec + '/' + f.cls + '] ' + f.q + ' :: ' + f.why + ' :: ' + f.txt));
  const out = (process.argv.find(a => a.startsWith('--out=')) || '').slice(6);
  if (out) fs.writeFileSync(out, JSON.stringify({ attempts, failures }, null, 1));
}
main();
