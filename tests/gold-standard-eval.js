/* Gold Standard runner (Mission Phases 8-12).
   Runs tests/gold-standard.json against Chat.answer and reports per-category
   metrics: Intent Accuracy, Category Accuracy, Budget Compliance, Price
   Accuracy, Source Grounding, Completeness, Context Retention, Hallucination
   Rate, Clarification Quality. Acceptance gates (zero tolerance):
   price/code errors = 0, wrong-category recommendations = 0,
   undisclosed over-budget recommendations = 0.
   Run: node tests/gold-standard-eval.js [--verbose] */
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
S.coach = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'data/sales-coach.json'), 'utf8'));
const GS = JSON.parse(fs.readFileSync(path.join(__dirname, 'gold-standard.json'), 'utf8'));
const verbose = process.argv.includes('--verbose');

function strip(html) { return (html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
function effPrice(p) {
  const pr = S.priceOf(p); if (pr != null) return pr;
  const ex = S.priceExclOf ? S.priceExclOf(p) : null; if (ex == null) return null;
  const sys = S.systemOfPackage(p.id);
  if (sys && sys.division === 'Mobile') return null;
  return Math.round(ex * 1.14 * 100) / 100;
}
function headlineOf(r) {
  if (r && r.ctx && r.ctx.lastPackages && r.ctx.lastPackages.length) {
    const p = S.getPackage(r.ctx.lastPackages[0]);
    if (p) return { p, sys: S.systemOfPackage(p.id) };
  }
  if (r && r.ctx && r.ctx.lastSystem) {
    const sys = S.getSystem(r.ctx.lastSystem);
    if (sys) return { p: null, sys };
  }
  return null;
}
function classifyIntent(txt, r) {
  if (/مش لاقي|المعلومة دي مش موجودة/.test(txt)) return 'abstain';
  if ((r.chips && r.chips.length >= 2 && /محتاج إيه|اختار|عامل إزاي|كام واحد/.test(txt)) || /عشان أرشحلك صح/.test(txt)) return 'clarify';
  if (/مقارنة(?! فقط)|الفرق بين|أرخص بـ|الأرخص فيهم|أوفر بـ/.test(txt)) return 'compare'; /* «للمقارنة فقط» is the Option-B annual comparison lane label, not a comparison answer */
  if (/📟|bigcode|انسخ/.test(r.html || '')) return 'code';
  if (/🧭|الأوراق|الخطوات|إجراءات النظام/.test(txt)) return 'procedure';
  if (/🏆|الأرخص|أكبر سعة|أنسب باقات|أقرب اختيارات/.test(txt)) return 'budget';
  if (/💰 الرسوم|الرسوم \(شاملة الضريبة\):/.test(txt)) return 'fee';
  if (/💰/.test(txt)) return 'price';
  return 'other';
}

(async () => {
  await S.loadKnowledge();
  /* price universe for hallucination checks (data-derived) */
  const priceSet = new Set();
  S.allPackages(true).forEach(p => {
    const v = S.priceOf(p); if (v != null) { priceSet.add(String(v)); priceSet.add(S.fmtMoney(v)); }
    /* monthly equivalents of annual/quarterly prices are KB-derived
       computed values (comparison verdicts normalize periods) */
    const _me = effPrice(p); if (_me != null && (p.period === 'annual' || p.period === 'quarterly')) { const eq = Math.round(_me / (p.period === 'annual' ? 12 : 3) * 100) / 100; priceSet.add(String(eq)); priceSet.add(S.fmtMoney(eq)); }
    const e = effPrice(p); if (e != null) { priceSet.add(String(e)); priceSet.add(S.fmtMoney(e)); }
    const st = p.staff50_price_incl; if (st != null) { priceSet.add(String(st)); priceSet.add(S.fmtMoney(st)); }
    const mx = (p.extra && p.extra.home_super_prices) || {}; ['regular', 'staff50'].forEach(k => Object.values(mx[k] || {}).forEach(c => { if (c != null) { priceSet.add(String(c)); priceSet.add(S.fmtMoney(c)); } }));
    const ex = S.priceExclOf ? S.priceExclOf(p) : null; if (ex != null) { priceSet.add(String(ex)); priceSet.add(S.fmtMoney(ex)); }
  });
  S.getSystems(false).forEach(s => { (s.fees || []).forEach(f => { if (f.amount_incl != null) { priceSet.add(String(f.amount_incl)); priceSet.add(S.fmtMoney(f.amount_incl)); } }); (s.installments || []).forEach(r2 => { ['down20', 'down50', 'monthly12_down20', 'monthly12_down50'].forEach(k => { if (r2[k] != null) { priceSet.add(String(r2[k])); priceSet.add(S.fmtMoney(r2[k])); } }); }); });
  (S.state.K.general.fees || []).forEach(f => { if (f.amount_incl != null) { priceSet.add(String(f.amount_incl)); priceSet.add(S.fmtMoney(f.amount_incl)); } });

  const M = { intent: [0, 0], category: [0, 0], budget: [0, 0], price: [0, 0], source: [0, 0], complete: [0, 0], context: [0, 0], clarify: [0, 0] };
  const gates = { priceErrors: 0, codeErrors: 0, wrongCategory: 0, undisclosedOverBudget: 0, hallucinatedPrices: 0, expiredRecommended: 0, futureAsCurrent: 0, staleDisclosure: 0, oldPriceLeak: 0, calcErrors: 0 };
  const results = [];
  /* Phase 5 setup ops: simulate the published-layer overlays the served
     payload carries (fact_validity / numeric overrides / conflict
     resolutions) so validity & propagation cases run against the same
     client state a reload would produce. Restored after each case. */
  function applySetup(setup) {
    const undo = [];
    (setup || []).forEach(op => {
      if (op.op === 'expire' || op.op === 'future' || op.op === 'withdraw') {
        const prev = S.state.K.fact_validity;
        const fv = prev ? JSON.parse(JSON.stringify(prev)) : { packages: {}, facts: {}, confirmations: {} };
        fv.packages = fv.packages || {}; fv.facts = fv.facts || {}; fv.confirmations = fv.confirmations || {};
        fv.packages[op.pkg] = { state: op.op === 'expire' ? 'expired' : op.op === 'future' ? 'future' : 'withdrawn', valid_from: op.valid_from || null, valid_to: op.valid_to || null };
        S.state.K.fact_validity = fv;
        undo.push(() => { S.state.K.fact_validity = prev; });
      } else if (op.op === 'price') {
        const prev = S.state.admin.pkgOverrides[op.pkg];
        S.state.admin.pkgOverrides[op.pkg] = Object.assign({}, prev || {}, { price_incl: op.value });
        S.refreshIndex();
        undo.push(() => { if (prev) S.state.admin.pkgOverrides[op.pkg] = prev; else delete S.state.admin.pkgOverrides[op.pkg]; S.refreshIndex(); });
      } else if (op.op === 'resolve-conflict') {
        const prev = S.state.K.conflicts;
        const mapped = (prev || []).map(c => c.id === op.id ? Object.assign({}, c, { status: 'resolved' }) : c);
        if (!mapped.some(c => c.id === op.id)) mapped.push({ id: op.id, status: 'resolved' });
        S.state.K.conflicts = mapped;
        undo.push(() => { S.state.K.conflicts = prev; });
      }
    });
    return () => undo.reverse().forEach(f => f());
  }
  const byCat = {}; const failures = [];
  let correct = 0, wrong = 0, correctAbstain = 0;

  for (const c of GS.cases) {
    byCat[c.cat] = byCat[c.cat] || { n: 0, pass: 0 };
    byCat[c.cat].n++;
    const undoSetup = applySetup(c.setup);
    let r, ctx = c.ctx || {};
    if (c.seq) { for (const q of c.seq) { r = Chat.answer(S, q, ctx); ctx = (r && r.ctx) || {}; } }
    else r = Chat.answer(S, c.q, ctx);
    const txt = strip(r && r.html);
    const exp = c.expect || {};
    const fails = [];
    const head = headlineOf(r);
    const obsIntent = classifyIntent(txt, r || {});

    /* completeness: inc / not */
    let complete = true;
    (exp.inc || []).forEach(inc => {
      const hit = inc.split('|').some(alt => txt.includes(alt));
      if (!hit) { complete = false; fails.push('missing: ' + inc); }
    });
    (exp.not || []).forEach(n => { if (txt.includes(n)) { complete = false; fails.push('forbidden: ' + n); } });
    M.complete[1]++; if (complete) M.complete[0]++;

    /* intent */
    if (exp.intent) {
      M.intent[1]++;
      const okMap = { price: ['price', 'budget'], budget: ['budget', 'price'], cheapest: ['budget', 'price'], compare: ['compare'], code: ['code'], fee: ['fee', 'price', 'procedure'], procedure: ['procedure', 'other'], list: ['price', 'budget', 'other'], followup: ['price', 'budget', 'compare', 'code', 'other'] };
      if ((okMap[exp.intent] || [exp.intent]).includes(obsIntent)) M.intent[0]++; else fails.push('intent: want ' + exp.intent + ' got ' + obsIntent);
    }
    /* abstain / clarify */
    const isAbstain = /مش لاقي|المعلومة دي مش موجودة|مش مسجلة عندي|مفيش باقة في|مفيش باقة/.test(txt);
    if (exp.abstain) {
      if (isAbstain || obsIntent === 'clarify') correctAbstain++;
      else { fails.push('expected abstention'); gates.hallucinatedPrices++; }
    }
    if (exp.clarify) {
      M.clarify[1]++;
      const clarifies = obsIntent === 'clarify' || ((r.chips || []).length >= 2 && !/🏆/.test(txt));
      if (clarifies) M.clarify[0]++; else fails.push('expected clarification, got ' + obsIntent);
    } else if (obsIntent === 'clarify' && !exp.abstain) {
      M.clarify[1]++; fails.push('spurious clarification');
    }
    /* category / group / headline */
    if (exp.division) {
      M.category[1]++;
      if (head && head.sys.division === exp.division) M.category[0]++;
      else if (!head && obsIntent === 'clarify') { /* clarification with no headline is category-safe */ M.category[0]++; }
      else { fails.push('category: want ' + exp.division + ' got ' + (head ? head.sys.division + '/' + head.p.name : 'none')); gates.wrongCategory++; }
    }
    if (exp.group) {
      M.category[1]++;
      if (head && head.p && S.groupOfPackage(head.p, head.sys) === exp.group) M.category[0]++;
      else if (!head && obsIntent === 'clarify') M.category[0]++;
      else { fails.push('group: want ' + exp.group + ' got ' + (head && head.p ? S.groupOfPackage(head.p, head.sys) + '/' + head.p.name : 'none')); gates.wrongCategory++; }
    }
    if (exp.headlineId) {
      M.category[1]++;
      if (head && head.p && head.p.id === exp.headlineId) M.category[0]++;
      else fails.push('headline: want ' + exp.headlineId + ' got ' + (head && head.p ? head.p.id : 'none'));
    }
    /* budget compliance */
    if (exp.budgetMax != null) {
      M.budget[1]++;
      const hp = head && head.p ? effPrice(head.p) : null;
      const disclosed = /فوق الميزانية|فوق ميزانيت|أعلى من ميزانيت|مفيش باقة في الميزانية/.test(txt);
      if (hp != null && hp <= exp.budgetMax) M.budget[0]++;
      else if (disclosed) M.budget[0]++;
      else if (!head && obsIntent === 'clarify') M.budget[0]++;
      else { fails.push('budget: headline price ' + hp + ' > ' + exp.budgetMax + ' undisclosed'); gates.undisclosedOverBudget++; }
      if (exp.budgetMin != null && hp != null && hp < exp.budgetMin) { fails.push('budgetMin: headline ' + hp + ' < ' + exp.budgetMin); }
    }
    /* price accuracy */
    if (exp.price != null) {
      M.price[1]++;
      if (txt.includes(S.fmtMoney(exp.price))) M.price[0]++;
      else { fails.push('price: want ' + S.fmtMoney(exp.price)); gates.priceErrors++; }
    }
    /* hallucinated monthly prices anywhere */
    if (!/تقسيط/.test(txt)) {
      const re = /([\d,]+\.\d{2})\s*ج\/شهر/g; let mm;
      while ((mm = re.exec(txt)) !== null) {
        if (mm.index > 0 && txt.slice(Math.max(0, mm.index - 3), mm.index).includes('≈')) continue;
        const num = mm[1].replace(/[^\d.]/g, '');
        const setupPrices = (c.setup || []).filter(o => o.op === 'price').map(o => String(o.value));
        if (!priceSet.has(num) && !priceSet.has(String(parseFloat(num))) && !setupPrices.includes(String(parseFloat(num)))) { fails.push('hallucinated price: ' + mm[0]); gates.hallucinatedPrices++; break; }
      }
    }
    /* code accuracy */
    if (exp.code) {
      if (!txt.includes(exp.code)) { fails.push('code: want ' + exp.code); gates.codeErrors++; }
    }
    /* source grounding */
    if (exp.source) {
      M.source[1]++;
      if (/المصدر|بيانات الشركة|te\.eg|مؤكد من/.test(txt)) M.source[0]++; else fails.push('source line missing');
    }
    /* context retention (sequences) */
    if (c.seq) { M.context[1]++; if (!fails.length) M.context[0]++; }

    /* Phase 5 expectations: validity / recommendability / surfaces / calc */
    if (exp.validity) {
      const vp = S.getPackage(exp.validity.pkg);
      const st = vp ? S.validityState(vp) : 'missing';
      if (st !== exp.validity.state) { fails.push('validity: want ' + exp.validity.state + ' got ' + st); if (exp.validity.state === 'expired') gates.expiredRecommended++; if (exp.validity.state === 'future') gates.futureAsCurrent++; }
    }
    if (exp.recommendable) {
      const rp = S.getPackage(exp.recommendable.pkg);
      const rec = rp ? S.isRecommendable(rp, exp.recommendable.billing ? { billing: true } : {}) : false;
      if (rec !== exp.recommendable.value) { fails.push('recommendable: want ' + exp.recommendable.value + ' got ' + rec); if (!exp.recommendable.value) gates.expiredRecommended++; }
    }
    if (exp.categoryOf) {
      const cp = S.getPackage(exp.categoryOf.pkg);
      const kc = cp ? S.kbCategory(cp) : 'missing';
      if (kc !== exp.categoryOf.category) { fails.push('kbCategory: want ' + exp.categoryOf.category + ' got ' + kc); gates.wrongCategory++; }
      if (exp.categoryOf.tag && !(cp && S.kbTags(cp).includes(exp.categoryOf.tag))) { fails.push('kbTag missing: ' + exp.categoryOf.tag); gates.wrongCategory++; }
    }
    if (exp.calc) {
      const bp = S.getPackage(exp.calc.pkg);
      const b = bp ? S.priceBreakdown(bp) : {};
      Object.keys(exp.calc).forEach(k => { if (k === 'pkg') return; if (b[k] !== exp.calc[k]) { fails.push('calc ' + k + ': want ' + exp.calc[k] + ' got ' + b[k]); gates.calcErrors++; } });
    }
    if (exp.oldPriceAbsent != null && txt.includes(S.fmtMoney(exp.oldPriceAbsent))) { fails.push('old price leak: ' + exp.oldPriceAbsent); gates.oldPriceLeak++; }
    if (exp.disclosureAbsent && txt.includes(exp.disclosureAbsent)) { fails.push('stale disclosure: ' + exp.disclosureAbsent); gates.staleDisclosure++; }
    (c.surfaces || []).forEach(surf => {
      if (surf === 'search' && exp.searchTopNot) {
        const sr = Search.searchAll(S, c.q);
        const top = (sr.packages || [])[0];
        if (top && top.item.id === exp.searchTopNot && top.recommendable) { fails.push('search top is non-recommendable ' + exp.searchTopNot); gates.expiredRecommended++; }
      }
      if (surf === 'advisor' && exp.advisorAbsent) {
        const rec2 = Adv.recommend(S, { need: 'home', hasLandline: 'yes', tech: 'vdsl', billing: 'any', calls: 'mid', familyLines: 1, profileId: 'video', users: 2, neededGB: exp.advisorNeedGB || 250, budget: exp.advisorBudget || 500 });
        if (rec2 && (rec2.all || []).some(x => x.p.id === exp.advisorAbsent)) { fails.push('advisor recommends ' + exp.advisorAbsent); gates.expiredRecommended++; }
      }
    });
    results.push({ id: c.id, cat: c.cat, q: c.q || (c.seq || []).join(' → '), expected: exp, actual: txt.slice(0, 300), pass: !fails.length, fail_reasons: fails });
    undoSetup();
    if (!fails.length) { correct++; byCat[c.cat].pass++; }
    else { wrong++; failures.push(c.id + ' [' + (c.q || (c.seq || []).join(' → ')) + '] ' + fails.join('; ') + ' :: ' + txt.slice(0, 200)); }
  }

  const pct = a => a[1] ? (100 * a[0] / a[1]).toFixed(1) + '% (' + a[0] + '/' + a[1] + ')' : 'n/a';
  console.log('=== GOLD STANDARD: ' + GS.cases.length + ' cases ===');
  console.log('correct: ' + correct + ' | wrong: ' + wrong + ' | correct abstentions (subset): ' + correctAbstain);
  console.log('Intent Accuracy:      ' + pct(M.intent));
  console.log('Category Accuracy:    ' + pct(M.category));
  console.log('Budget Compliance:    ' + pct(M.budget));
  console.log('Price Accuracy:       ' + pct(M.price));
  console.log('Source Grounding:     ' + pct(M.source));
  console.log('Completeness:         ' + pct(M.complete));
  console.log('Context Retention:    ' + pct(M.context));
  console.log('Clarification Quality:' + pct(M.clarify));
  console.log('Hallucination Rate:   ' + (100 * gates.hallucinatedPrices / GS.cases.length).toFixed(2) + '% (' + gates.hallucinatedPrices + ' cases)');
  console.log('--- acceptance gates (must be 0) ---');
  console.log('price errors: ' + gates.priceErrors + ' | code errors: ' + gates.codeErrors + ' | wrong-category: ' + gates.wrongCategory + ' | undisclosed over-budget: ' + gates.undisclosedOverBudget);
  console.log('phase5 gates: expired-recommended: ' + gates.expiredRecommended + ' | future-as-current: ' + gates.futureAsCurrent + ' | stale-disclosure: ' + gates.staleDisclosure + ' | old-price-leak: ' + gates.oldPriceLeak + ' | calc-errors: ' + gates.calcErrors);
  fs.writeFileSync(path.join(__dirname, 'gold-standard-results.json'), JSON.stringify({ at: new Date().toISOString(), total: GS.cases.length, correct, wrong, gates, results }, null, 2));
  console.log('--- per category ---');
  Object.keys(byCat).sort().forEach(k => console.log(k + ': ' + byCat[k].pass + '/' + byCat[k].n));
  if (verbose || failures.length) failures.forEach(f => console.log('FAIL:', f));
  const gateFail = gates.priceErrors + gates.codeErrors + gates.wrongCategory + gates.undisclosedOverBudget + gates.expiredRecommended + gates.futureAsCurrent + gates.staleDisclosure + gates.oldPriceLeak + gates.calcErrors;
  console.log(gateFail === 0 && wrong === 0 ? 'GOLD STANDARD: PASS' : 'GOLD STANDARD: ' + wrong + ' failing cases, gate violations=' + gateFail);
  process.exit(wrong ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
