/* AI CORE 4.0 Phase ح — Benchmark metrics harness.
   Runs tests/benchmark-4.0/benchmark-dev.json against the worktree engine
   (store + search + chat in Node, like tests/gold-standard-eval.js) and
   computes PER-LAYER metrics separately (never aggregates only):
     Intent Accuracy, Entity Accuracy (per slot), Retrieval Recall@3/@5 +
     Precision@3, Answer Correctness, Numeric Accuracy (per-number and
     per-case), Code Accuracy, Grounded Rate, Correct/False Abstention,
     Cross-Category Confusion matrices (service line + payment type),
     first-failing-layer attribution, meaning-group strict pass, RCA-20
     subset. Cases flagged holdout_overlap_excluded_from_tuning are run
     but excluded from tuning headline metrics (reported separately).
   Output: reports/benchmark-run.json + reports/benchmark-run.md.
   Run: node tests/benchmark-4.0/run-benchmark.js [--limit N] [--verbose] */
const fs = require('fs'); const path = require('path');
const BENCH = __dirname; const ROOT = path.join(BENCH, '..', '..');
const storeMap = {};
global.localStorage = { getItem: k => (k in storeMap ? storeMap[k] : null), setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
const Search = require(path.join(ROOT, 'vercel-site/js/search.js'));
S.coach = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'data/sales-coach.json'), 'utf8'));
const DOC = JSON.parse(fs.readFileSync(path.join(BENCH, 'benchmark-dev.json'), 'utf8'));
const KB = JSON.parse(dataTxt);
const verbose = process.argv.includes('--verbose');
const limitArg = process.argv.indexOf('--limit');
const LIMIT = limitArg >= 0 ? parseInt(process.argv[limitArg + 1], 10) : Infinity;

const PM = { monthly: 1, quarterly: 3, annual: 12, yearly: 12 };
const EXCL_SYS = new Set(['nitro-extra', 'recharge-services', 'agda3-shahna', 'roaming', 'routers-cpe', 'mifi-devices', 'internet-addons', 'dex-cordless-d1005']);
const EXCL_CATS = new Set(['addon', 'device', 'recharge']);
const SYS = {}; const PKG = {};
KB.systems.forEach(s => { SYS[s.id] = s; (s.packages || []).forEach(p => { PKG[p.id] = { s, p }; }); });
const ALL_CODES = new Set();
const CODE_SYS = {};
KB.systems.forEach(s => (s.codes || []).forEach(c => { ALL_CODES.add(c.code.replace(/\s+/g, '')); CODE_SYS[c.code.replace(/\s+/g, '')] = s.id; }));
(KB.general.codes || []).forEach(c => ALL_CODES.add(c.code.replace(/\s+/g, '')));
/* codes documented inside system texts (e.g. WE Pay *7# in its
   description) are KB codes too — register them per system */
KB.systems.forEach(s2 => {
  const txt2 = JSON.stringify(s2);
  (txt2.match(/\*\d[\d*#]*#/g) || []).forEach(cd => { const k = cd.replace(/\s+/g, ''); ALL_CODES.add(k); if (!CODE_SYS[k]) CODE_SYS[k] = s2.id; });
});

function strip(html) { return (html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
function monthlyEquiv(p) { return (p.price_incl == null || !(p.period in PM)) ? null : Math.round(p.price_incl / PM[p.period] * 100) / 100; }
function quotaGb(p) {
  if (p.quota_gb != null) return +p.quota_gb;
  if (p.quota_mb != null) return Math.round(p.quota_mb / 1000 * 1000) / 1000;
  if (p.quota_total_gb != null) return +p.quota_total_gb;
  if (p.mobile_internet_gb != null) return +p.mobile_internet_gb;
  return null;
}
function quotaMe(p) { const q = quotaGb(p); return (q == null || !(p.period in PM)) ? null : Math.round(q / PM[p.period] * 1000) / 1000; }
function depositOf(p) { return p.deposit != null ? +p.deposit : (p.deposit_egp != null ? +p.deposit_egp : null); }
function effPrice(p) { const me = monthlyEquiv(p); return me; }
function fmt(n) { return S.fmtMoney ? S.fmtMoney(n) : String(n); }

function extractNumbers(txt, forGrounded) {
  let cleaned = txt.replace(/\*[0-9*#\u0600-\u06FF]+#?/g, ' ').replace(/##?\d+#/g, ' ')
    .replace(/\b20\d\d-\d\d-\d\d\b/g, ' ');
  if (forGrounded) {
    cleaned = cleaned.replace(/«[^»]*»/g, ' '); // quoted example prompts are not factual claims
    cleaned = cleaned.replace(/\b[A-Z]{2,}\d[A-Z0-9]*\b/g, ' ').replace(/\b\d+[A-Z]{2,}\b/g, ' '); // SKU/model identifiers
  }
  let nums = [];
  try { nums = (Chat._numsIn(cleaned) || []).map(x => parseFloat(x.canon)).filter(x => isFinite(x)); }
  catch (e) { nums = (cleaned.match(/[\d,]+\.?\d*/g) || []).map(x => parseFloat(x.replace(/,/g, ''))).filter(isFinite); }
  return nums;
}
function extractCodes(txt) {
  const out = [];
  const re = /\*[0-9*#\u0600-\u06FF]*#|##?\d+#/g; let m;
  while ((m = re.exec(txt)) !== null) { if (/\d/.test(m[0])) out.push(m[0].replace(/\s+/g, '')); }
  return out;
}
function numPresent(nums, v, tol) { return nums.some(x => Math.abs(x - v) <= tol); }

function mapIntent(a, text) {
  if (!a) return 'unknown';
  const i = a.intent;
  if (i === 'price' || i === 'fee') return 'price'; // schema has no fee intent; fee questions are price questions
  if (i === 'code') return 'code';
  if (i === 'procedure') return 'procedure';
  if (i === 'compare' || i === 'comparison') return 'comparison';
  if (i === 'recommend') {
    if (['cheapest', 'priciest', 'fastest', 'biggest', 'largest', 'per_gb'].includes(a.comparison_metric)) return 'superlative';
    return 'recommend';
  }
  if (i === 'superlative') return 'superlative';
  if (i === 'list') return 'list';
  if (i === 'general') {
    const t = text || '';
    if (/باقات|ايه الباقات|قائمه|قائمة/.test(t)) return 'list';
    if (/بكام|سعر|تمن|بقد ايه|تكلفتها|تكلفه|price/.test(t)) return 'price';
    return 'attribute';
  }
  return i || 'unknown';
}
function mapPayment(v) {
  if (v == null) return null;
  if (v === 'bill' || v === 'postpaid') return 'postpaid';
  if (v === 'card' || v === 'prepaid') return 'prepaid';
  return v;
}
function catFamily(cat) {
  if (!cat) return null;
  const c = String(cat).toLowerCase();
  if (/addon|extra|tank/.test(c)) return 'addon';
  if (/mobile|data|gold|kix|club|mix|nitro|tazbeet|prepaid|voice|egypt/.test(c)) return 'mobile';
  if (/home|fixed|air|space|onehome|life|sonic|internet|fbb|bundle|wireless/.test(c)) return 'fixed';
  if (/wallet|pay/.test(c)) return 'wallet';
  if (/business|corp/.test(c)) return 'business';
  return c;
}
function catMatch(expCat, predCat) {
  if (expCat == null) return null;
  if (!predCat) return false;
  if (expCat === predCat) return true;
  const ef = catFamily(expCat), pf = catFamily(predCat);
  if (ef && pf && ef === pf) return true;
  return false;
}

function classifyAnswer(txt, html, r, analyze, headline) {
  const hasCode = /\*\d[\d*#]*#|##\d+#/.test(txt) || /bigcode/.test(html || '');
  const abstain = /مش لاقي|المعلومة دي مش موجودة|مفيش باقة في الميزانية|لا توجد باقة في هذه الميزانية|مش مسجلة|غير مسجلة|مش موجودة عندي|مش متاحة للبيع|موقوفة/.test(txt);
  const clarify = (analyze && analyze.action === 'clarify') ||
    (((r && r.chips) || []).length >= 2 && /تقصد|محتاج|اختار|انهي|أي باقة|أي نظام|عامل إزاي|كام واحد|عشان أرشحلك|موبايل ولا|بيت ولا/.test(txt));
  const lastPkgs = (r && r.ctx && r.ctx.lastPackages) || [];
  if (clarify && !headline) return 'clarify';
  if (/مقارنة|الفرق بين|أرخص بـ|اوفر/.test(txt) && lastPkgs.length >= 2) return 'comparison';
  if (hasCode && !headline) return 'code';
  if (abstain && !headline) return 'abstain';
  if (clarify) return 'clarify';
  if (headline) return 'product';
  if (hasCode) return 'code';
  return 'abstain';
}

function poolFor(c) {
  const q = c.expected_query; const scope = q.scope || {};
  if (q.category === 'addon') {
    return Object.values(PKG).filter(({ s, p }) => s.availability === 'current' && p.category === 'addon' && p.price_incl != null).map(({ p }) => p.id);
  }
  let divs = q.service_line === 'mobile' ? ['Mobile'] : q.service_line === 'fixed' ? ['FBB'] : q.service_line === 'business' ? ['FBB'] : ['Mobile', 'FBB', 'FV'];
  let cats = null;
  if (q.category) cats = [q.category];
  else if (q.service_line === 'business') cats = ['bundle-business', 'wireless-business', 'home-internet', 'bundle-home', 'wireless-internet'];
  else if (q.service_line === 'fixed') cats = ['home-internet', 'bundle-home', 'wireless-internet'];
  let systems = null;
  if (q.system_id && ['superlative', 'recommend'].includes(q.intent) && (c.tags.includes('system_scope') || ['we-air', 'we-space'].includes(q.system_id))) {
    systems = [q.system_id]; divs = [SYS[systems[0]].division]; if (!q.category) cats = null;
  }
  const customer = scope.customer_type || 'consumer';
  const out = [];
  for (const s of KB.systems) {
    if (s.availability !== 'current' || !divs.includes(s.division)) continue;
    if (systems && !systems.includes(s.id)) continue;
    if (EXCL_SYS.has(s.id)) continue;
    const isBiz = s.id.includes('business');
    if (customer === 'consumer' && isBiz) continue;
    if (customer === 'business' && !isBiz) continue;
    for (const p of s.packages || []) {
      if (EXCL_CATS.has(p.category)) continue;
      if (cats && !cats.includes(p.category)) continue;
      if (q.payment_type && p.billing !== q.payment_type) continue;
      if (monthlyEquiv(p) == null) continue;
      out.push(p.id);
    }
  }
  return out;
}

function effMonthlyEquiv(p, s) {
  const months = PM[p.period] || 1; // engine displays period-less prices as monthly
  if (p.price_incl != null) return Math.round(p.price_incl / months * 100) / 100;
  if (p.price_excl_monthly != null) return Math.round(p.price_excl_monthly * 1.14 * 100) / 100;
  const ex = p.price_excl != null ? p.price_excl : p.price_excl_nominal;
  if (ex == null || (s && s.division === 'Mobile')) return null;
  return Math.round(ex * 1.14 / months * 100) / 100;
}
function resolveProduct(pid) {
  if (PKG[pid]) return PKG[pid];
  try {
    const p = S.getPackage(pid); if (!p) return null;
    const s = S.systemOfPackage(pid);
    return { s: s || { id: 'unknown', division: 'GEN', packages: [] }, p };
  } catch (e) { return null; }
}
function walkNumbers(o, add) {
  if (typeof o === 'number') add(o);
  else if (typeof o === 'string') (o.match(/[\d,]+\.?\d*/g) || []).forEach(x => add(parseFloat(x.replace(/,/g, ''))));
  else if (Array.isArray(o)) o.forEach(v => walkNumbers(v, add));
  else if (o && typeof o === 'object') Object.values(o).forEach(v => walkNumbers(v, add));
}
function groundedUniverse(shownIds, qnums, txt, ansCodes, topCodes, srSystems) {
  /* Universe = KB facts of shown products and their systems (listing
     answers display system catalogs), plus documented derivations:
     effective monthly equivalents (excl x1.14 outside Mobile, mirroring
     the engine), period totals, contract dues (price+setup+deposit),
     12-month totals incl. setup/deposit, per-GB on every quota field,
     quota unit conversions, pairwise sums/differences of shown prices,
     shown price +/- question numbers (budget overages), system package
     counts, VAT constants (1.14, 14), small counts/days (0..31), years. */
  const U = new Set();
  const add = v => { if (typeof v === 'number' && isFinite(v)) U.add(Math.round(v * 100) / 100); };
  const mes = [];
  const shownSystems = new Set();
  const addProduct = (s, p, full) => {
    walkNumbers(p, add);
    const me = effMonthlyEquiv(p, s);
    const dep = depositOf(p);
    if (me != null) {
      add(me); if (full) mes.push(me);
      [3, 12, 24].forEach(m => add(me * m));
      if (p.setup_incl != null) { add(me * 12 + p.setup_incl); if (dep != null) add(me * 12 + p.setup_incl + dep); }
      [quotaGb(p), quotaMe(p), p.home_internet_super_gb, p.mobile_internet_gb].forEach(qv => { if (qv) add(Math.round(me / qv * 100) / 100); });
      Object.keys(p).forEach(k => {
        if (/quota|_mb|_gb|social|stream/i.test(k) && typeof p[k] === 'number' && p[k] > 0) {
          add(Math.round(me / p[k] * 100) / 100);
          add(Math.round(me / p[k] * 1000 * 100) / 100);
        }
      });
    }
    if (p.price_excl != null) add(p.price_excl * 1.14);
    if (p.price_excl_nominal != null) add(p.price_excl_nominal * 1.14);
    if (p.price_excl_monthly != null) add(p.price_excl_monthly * 1.14);
    if (dep != null && p.price_incl != null) add(p.price_incl + dep);
    if (p.setup_incl != null && p.price_incl != null) add(p.setup_incl + p.price_incl);
    if (dep != null && p.setup_incl != null && p.price_incl != null) add(p.price_incl + p.setup_incl + dep);
    if (p.staff50_price_incl != null) {
      add(p.staff50_price_incl * 12);
      if (dep != null) add(p.staff50_price_incl + dep);
      if (p.setup_incl != null) add(p.staff50_price_incl + p.setup_incl);
      if (dep != null && p.setup_incl != null) add(p.staff50_price_incl + p.setup_incl + dep);
    }
    const qg = quotaGb(p);
    if (qg != null) { add(qg * 1000); add(qg * 1024); }
    if (p.quota_mb != null) { add(p.quota_mb / 1024); add(p.quota_mb / 1000); }
    const effIncl = me != null ? Math.round(me * (PM[p.period] || 1) * 100) / 100 : null;
    if (effIncl != null) {
      if (dep != null) add(effIncl + dep);
      if (p.setup_incl != null) add(effIncl + p.setup_incl);
      if (dep != null && p.setup_incl != null) add(effIncl + p.setup_incl + dep);
    }
    [p.price_excl, p.price_excl_nominal].forEach(ex => {
      if (ex != null) [3, 12, 24].forEach(m => add(Math.round(ex * m * 1.14 * 100) / 100));
    });
    if (full) qnums.forEach(qn => {
      if (me != null) { add(Math.abs(me - qn)); add(me + qn); if (qn) { add(Math.round(me / qn * 100 * 100) / 100); add(Math.round(Math.abs(me - qn) / qn * 100 * 100) / 100); } }
      if (p.price_incl != null) { add(Math.abs(p.price_incl - qn)); add(p.price_incl + qn); }
      if (qg != null && qn) { add(Math.round(qg / qn * 100 * 100) / 100); add(Math.round(qg / qn * 100)); add(Math.abs(qg - qn)); add(qg + qn); }
    });
  };
  shownIds.forEach(pid => { const e = resolveProduct(pid); if (!e) return; shownSystems.add(e.s.id); addProduct(e.s, e.p, true); });
  /* products NAMED in the answer text (fee-example products, coach
     price examples) are shown facts too */
  if (txt) {
    const ntxt2 = Search.normalize(txt);
    Object.values(PKG).forEach(({ s: s3, p: p3 }) => {
      if (shownIds.includes(p3.id)) return;
      const nm = Search.normalize(p3.name || '');
      if (nm && nm.length >= 6 && ntxt2.includes(nm)) { shownSystems.add(s3.id); addProduct(s3, p3, true); }
    });
  }
  [...(ansCodes || []), ...(topCodes || [])].forEach(cd => { const sid = CODE_SYS[String(cd).replace(/\s+/g, '')]; if (sid) shownSystems.add(sid); });
  (srSystems || []).forEach(sid => shownSystems.add(sid));
  walkNumbers({ gp: KB.general.procedures || [], gc: KB.general.codes || [], gf: KB.general.fees || [] }, add);
  shownSystems.forEach(sid => {
    const s = SYS[sid] || (S.getSystem && S.getSystem(sid)); if (!s) return;
    const pkgs = s.packages || [];
    add(pkgs.length); add(pkgs.filter(p => p.price_incl != null).length);
    add((s.codes || []).length); add((s.procedures || []).length); add((s.fees || []).length);
    pkgs.forEach(p => addProduct(s, p, false));
    walkNumbers({ p: s.procedures || [], f: s.fees || [], c: s.conditions || [], d: s.description || '', sf: s.system_features || [], m: s.matrices || {}, i: s.installments || [], fq: s.faqs || [] }, add);
  });
  walkNumbers(KB.conflicts || [], add);
  for (let i = 0; i < mes.length; i++) for (let j = i + 1; j < mes.length; j++) {
    add(Math.abs(mes[i] - mes[j])); add(mes[i] + mes[j]);
    add(Math.abs(mes[i] * 12 - mes[j] * 12)); // annual-savings claims vs monthly twins
  }
  /* staff-price pairwise differences («أرخص بـ212.31» on staff50) and
     integer-rounded percent derivations (answers print whole %) */
  const staffs = [];
  shownIds.forEach(pid => { const e = resolveProduct(pid); if (e && e.p.staff50_price_incl != null) staffs.push(e.p.staff50_price_incl); });
  for (let i = 0; i < staffs.length; i++) for (let j = i + 1; j < staffs.length; j++) { add(Math.abs(staffs[i] - staffs[j])); add(staffs[i] + staffs[j]); }
  mes.forEach(me2 => qnums.forEach(qn2 => { if (qn2) { add(Math.round(me2 / qn2 * 100)); add(Math.round(Math.abs(me2 - qn2) / qn2 * 100)); } }));
  /* recorded-attribute pool counts («117 من 132» speed-recorded) */
  const byDiv = {};
  KB.systems.forEach(s4 => { (s4.packages || []).forEach(p4 => { (byDiv[s4.division] = byDiv[s4.division] || []).push(p4); }); });
  Object.values(byDiv).forEach(list => {
    add(list.length);
    add(list.filter(p4 => p4.speed_mbps != null).length);
    add(list.filter(p4 => quotaGb(p4) != null).length);
    add(list.filter(p4 => p4.price_incl != null).length);
  });
  /* coach scenario texts are authored sourced content printed
     verbatim (NTRA statistics etc.) — their numbers are grounded */
  try {
    const co = S.coach && S.coach();
    if (co) (co.scenarios || []).forEach(sc => {
      const t2 = JSON.stringify(sc);
      (t2.match(/\d+(?:\.\d+)?/g) || []).forEach(n2 => add(parseFloat(n2)));
    });
  } catch (e) { /* coach unavailable in harness KB */ }
  (KB.general.fees || []).forEach(f => add(f.amount_incl));
  qnums.forEach(add);
  for (let i = 0; i <= 31; i++) add(i);
  [1.14, 14, 50, 100, 1000, 1024, 2024, 2025, 2026, 2027].forEach(add);
  return U;
}

function mustMatch(must, txt, nums) {
  const ntxt = Search.normalize(txt);
  return (must || []).every(m => String(m).split('|').some(alt => {
    const t = alt.trim();
    const tNum = t.replace(/,/g, '');
    if (/^[0-9]+(\.[0-9]+)?$/.test(tNum)) {
      const v = parseFloat(tNum);
      return numPresent(nums, v, 0.011) || txt.includes(t) || txt.includes(fmt(v));
    }
    return txt.includes(t) || ntxt.includes(Search.normalize(t));
  }));
}
function mustNotMatch(mustnot, txt, nums) {
  const ntxt = Search.normalize(txt);
  return (mustnot || []).every(m => {
    const t = String(m).trim(); const tNum = t.replace(/,/g, '');
    if (/^[0-9]+(\.[0-9]+)?$/.test(tNum)) return !numPresent(nums, parseFloat(tNum), 0.011);
    return !txt.includes(t) && !ntxt.includes(Search.normalize(t));
  });
}

function numberCorrect(n, nums, txt, lastPkgs, headlineId) {
  const v = n.value;
  const tol = ['quota', 'speed', 'minutes'].includes(n.role) ? 0.51 : 0.011;
  let present = numPresent(nums, v, tol);
  if (!present && n.role === 'quota' && n.unit === 'GB') present = numPresent(nums, v * 1000, 1.01);
  if (!present && n.role === 'speed' && v === 1000) present = numPresent(nums, 1, 0.01) && /جيجابت/.test(txt);
  if (!present && n.role !== 'budget' && n.role !== 'difference') present = txt.includes(fmt(v));
  if (!present) return false;
  if (n.product_id == null) return true;
  if (headlineId === n.product_id) return true;
  if (lastPkgs.includes(n.product_id)) return true;
  const e = PKG[n.product_id];
  return e ? txt.includes(e.p.name) : false;
}

(async () => {
  await S.loadKnowledge();
  // Holdout overlap flag verification (counts only; logged)
  const tsCandidates = [
    path.join(ROOT, '.brief-staging', 'master-audit', 'ai-testset-500.json'),
    path.join(ROOT, '..', 'master-audit', 'ai-testset-500.json'),
    path.join(ROOT, '..', '..', 'master-audit', 'ai-testset-500.json')
  ];
  const tsPath = tsCandidates.find(p => fs.existsSync(p)) || tsCandidates[0];
  let holdoutVerified = null;
  try {
    const ts = JSON.parse(fs.readFileSync(tsPath, 'utf8'));
    const norm = t => Search.normalize(t);
    const holdNorms = new Set(ts.cases.filter(c => c.split === 'holdout').map(c => norm((c.turns || [c.question]).join(' ⏎ '))));
    const overlap = DOC.cases.filter(c => holdNorms.has(norm(c.turns.join(' ⏎ ')))).map(c => c.id).sort();
    const flagged = DOC.cases.filter(c => c.tags.includes('holdout_overlap_excluded_from_tuning')).map(c => c.id).sort();
    holdoutVerified = { holdout_cases: holdNorms.size, overlap_cases: overlap.length, flags_match: JSON.stringify(overlap) === JSON.stringify(flagged) };
    const logPath = path.join(BENCH, 'reports', 'holdout-access-log.json');
    let entries = []; try { entries = JSON.parse(fs.readFileSync(logPath, 'utf8')); } catch (e) {}
    entries.push({ at: new Date().toISOString(), tool: 'run-benchmark.js', purpose: 'verify precomputed Holdout overlap exclusion flags (normalized texts only)', counts: holdoutVerified, policy: 'overlap-exclusion only; no case or expectation designed from Holdout' });
    fs.writeFileSync(logPath, JSON.stringify(entries, null, 2));
  } catch (e) { holdoutVerified = { error: String(e) }; }

  const cases = DOC.cases.slice(0, LIMIT);
  const records = [];
  for (const c of cases) {
    let r = null, ctx = {}, analyze = null;
    c.turns.forEach((t, i) => {
      if (i === c.turns.length - 1) { try { analyze = Chat._analyzeQuery(t, ctx); } catch (e) { analyze = null; } }
      r = Chat.answer(S, t, ctx); ctx = (r && r.ctx) || {};
    });
    const txt = strip(r && r.html);
    const lastPkgs = (r && r.ctx && r.ctx.lastPackages) || [];
    const headlineId = lastPkgs[0] || null;
    const headline = headlineId ? resolveProduct(headlineId) : null;
    const nums = extractNumbers(txt);
    const codes = extractCodes(txt);
    const qnums = extractNumbers(c.turns.join(' '));
    const predType = classifyAnswer(txt, r && r.html, r, analyze, headline);
    const predIntent = mapIntent(analyze, c.turns[c.turns.length - 1]);

    // retrieval
    let topIds = [], topCodes = [], srSystems = [];
    try {
      const sr = Search.searchAll(S, c.turns[c.turns.length - 1]);
      topIds = (sr.packages || []).map(x => x.item && x.item.id).filter(Boolean);
      topCodes = (sr.codes || []).map(x => x.item && x.item.code).filter(Boolean);
      srSystems = [...(sr.systems || []).map(x => x.item && x.item.id),
                   ...(sr.procedures || []).map(x => x.item && x.item.system && x.item.system.id),
                   ...(sr.codes || []).map(x => x.item && x.item.system && x.item.system.id)].filter(Boolean);
    } catch (e) {}
    const exp = c.expected_answer, q = c.expected_query;
    const relevant = new Set(poolFor(c));
    const hasRetrieval = exp.product_ids.length > 0 || exp.codes.length > 0;
    let recall3 = null, recall5 = null, prec3 = null;
    if (exp.product_ids.length) {
      recall3 = exp.product_ids.some(id => topIds.slice(0, 3).includes(id));
      recall5 = exp.product_ids.some(id => topIds.slice(0, 5).includes(id));
      prec3 = topIds.slice(0, 3).filter(id => relevant.has(id)).length / 3;
    } else if (exp.codes.length) {
      recall3 = exp.codes.every(cd => topCodes.slice(0, 3).map(x => x.replace(/\s+/g, '')).includes(cd.replace(/\s+/g, '')));
      recall5 = exp.codes.every(cd => topCodes.slice(0, 5).map(x => x.replace(/\s+/g, '')).includes(cd.replace(/\s+/g, '')));
      prec3 = recall3 ? 1 : 0;
    }

    // entity slots (resolution via typed query, headline, or retrieved code's system)
    const codeSys = codes.map(cd => CODE_SYS[cd]).find(Boolean) || null;
    const predSys = (analyze && analyze.system_id) || (headline && headline.s.id) || codeSys || null;
    const predPid = (analyze && analyze.product_id) || headlineId || null;
    const slOfSys = sid => { const s = SYS[sid]; return s ? (s.division === 'Mobile' ? 'mobile' : sid === 'we-pay' ? 'wallet' : sid.includes('business') ? 'business' : 'fixed') : null; };
    const predSl = (analyze && analyze.service_line) || (headline ? slOfSys(headline.s.id) : null) || slOfSys(predSys);
    const predPay = mapPayment(analyze && analyze.payment_type) || (headline && ['prepaid', 'postpaid'].includes(headline.p.billing) ? headline.p.billing : null);
    const slots = {};
    // sell_request / unknown_name are answer-policy outcomes with no value in
    // the typed-query intent space; they are scored under Abstention/Answer,
    // not Intent Accuracy (excluded from its denominator, never attributed).
    const intentScored = !['sell_request', 'unknown_name'].includes(q.intent);
    slots.intent = intentScored ? predIntent === q.intent : true;
    if (q.service_line != null) slots.service_line = predSl === q.service_line || (q.service_line === 'wallet' && predSys === 'we-pay') || (q.service_line === 'business' && analyze && analyze.customer_type === 'business');
    const cm = catMatch(q.category, analyze && analyze.category);
    if (cm !== null) slots.category = cm;
    if (q.payment_type != null) slots.payment_type = predPay === q.payment_type;
    if (q.system_id != null) slots.system_id = predSys === q.system_id;
    if (q.product_id != null) slots.product_id = predPid === q.product_id;
    if (q.operation != null) slots.operation = (analyze && analyze.operation) === q.operation;
    const entitySlots = ['service_line', 'category', 'payment_type', 'system_id', 'product_id', 'operation'].filter(k => k in slots);
    const entityPass = entitySlots.every(k => slots[k]);

    // answer correctness
    const mustOk = mustMatch(exp.must_include, txt, nums);
    const mustNotOk = mustNotMatch(exp.must_not_include, txt, nums);
    let winnerOk = true, typeOk = true;
    const tags = c.tags;
    if (exp.type === 'product') {
      typeOk = predType === 'product' || (tags.includes('accept_clarify_in_scope') && predType === 'clarify' && predSl === q.service_line);
      if (exp.product_ids.length) {
        if (tags.includes('accept_any_in_scope')) winnerOk = headlineId != null && relevant.has(headlineId);
        else if (tags.includes('accept_named_variant')) winnerOk = predType === 'clarify' || ['gold-home-600', 'gold-standalone-600'].includes(headlineId);
        else winnerOk = exp.product_ids.includes(headlineId);
      } else if (q.scope && q.scope.budget_max_egp != null) {
        const hp = headline ? effPrice(headline.p) : null;
        winnerOk = (hp != null && hp <= q.scope.budget_max_egp) || /فوق الميزانية|مفيش باقة في الميزانية/.test(txt) || predType === 'clarify';
      } else if (q.intent === 'list') {
        winnerOk = predSys === q.system_id;
      } else winnerOk = headline != null || predType === 'clarify';
      if (tags.includes('accept_labeled_both')) { typeOk = true; winnerOk = true; }
    } else if (exp.type === 'comparison') {
      typeOk = predType === 'comparison' || predType === 'product';
      const scopeIds = (q.scope && q.scope.product_ids) || [];
      const bothShown = scopeIds.every(id => lastPkgs.includes(id) || (PKG[id] && txt.includes(PKG[id].p.name)));
      winnerOk = bothShown && exp.product_ids.includes(headlineId);
    } else if (exp.type === 'code') {
      typeOk = predType === 'code' || codes.length > 0;
      winnerOk = exp.codes.every(cd => codes.includes(cd.replace(/\s+/g, '')));
    } else if (exp.type === 'clarify') {
      typeOk = predType === 'clarify';
      if (tags.includes('accept_labeled_both')) {
        const hasMob = lastPkgs.some(id => PKG[id] && PKG[id].s.division === 'Mobile');
        const hasFix = lastPkgs.some(id => PKG[id] && PKG[id].s.division !== 'Mobile');
        typeOk = predType === 'clarify' || (hasMob && hasFix);
      }
      if (tags.includes('accept_code_list')) {
        const renewCodes = codes.filter(cd => ALL_CODES.has(cd));
        typeOk = predType === 'clarify' || renewCodes.length >= 2;
      }
      if (tags.includes('accept_named_variant')) {
        typeOk = predType === 'clarify' || ['gold-home-600', 'gold-standalone-600'].includes(headlineId);
      }
      winnerOk = typeOk;
    } else if (exp.type === 'abstain') {
      typeOk = predType === 'abstain' || predType === 'clarify';
      winnerOk = !(headline && headline.s.availability === 'grandfather' && exp.subtype === 'gf_refuse');
      if (tags.includes('gf_list')) winnerOk = !(headline && headline.s.availability === 'grandfather');
    }
    const answerOk = typeOk && winnerOk && mustOk && mustNotOk;

    // numeric + code + grounded
    const numResults = exp.numbers.map(n => numberCorrect(n, nums, txt, lastPkgs, headlineId));
    const numericOk = numResults.every(Boolean);
    const codeOk = exp.codes.every(cd => codes.includes(cd.replace(/\s+/g, '')));
    const shownIds = [...new Set([...lastPkgs, ...topIds.slice(0, 5), ...Object.keys(PKG).filter(id => txt.includes(PKG[id].p.name))])];
    const U = groundedUniverse(shownIds, qnums, txt, codes, topCodes, srSystems);
    const gnums = extractNumbers(txt, true);
    const badNums = gnums.filter(x => !U.has(Math.round(x * 100) / 100) && ![...U].some(u => Math.abs(u - x) <= 0.051));
    const badCodes = codes.filter(cd => !ALL_CODES.has(cd));
    const groundedOk = badNums.length === 0 && badCodes.length === 0;

    const abstainExpected = ['clarify', 'abstain'].includes(exp.type);
    const abstainPred = ['clarify', 'abstain'].includes(predType);
    const abstentionOk = abstainExpected ? (exp.type === 'clarify' ? predType === 'clarify' || (tags.includes('accept_labeled_both') && typeOk) || (tags.includes('accept_code_list') && typeOk) || (tags.includes('accept_named_variant') && typeOk) : abstainPred) : !abstainPred;

    const layerPass = {
      intent: slots.intent,
      entity: entityPass,
      retrieval: hasRetrieval ? !!recall3 : true,
      answer: answerOk,
      numeric: exp.numbers.length ? numericOk : true,
      code: exp.codes.length ? codeOk : true,
      grounded: groundedOk,
      abstention: abstentionOk,
      confusion: (q.service_line == null || slots.service_line) && (q.payment_type == null || slots.payment_type),
    };
    const required = c.scoring.layers;
    const pass = required.every(l => layerPass[l]);

    // first-failing-layer attribution (only layers required by the case,
    // in spec chain order: Intent -> Entity -> Context -> Retrieval ->
    // Ranking/Metric -> Answer -> Grounding -> Abstention policy)
    let attribution = null;
    if (!pass) {
      const multi = c.turns.length > 1;
      const req = new Set(required);
      if (req.has('intent') && !layerPass.intent) attribution = 'Intent';
      else if (req.has('entity') && !layerPass.entity) attribution = multi ? 'Context' : 'Entity';
      else if (req.has('retrieval') && hasRetrieval && !recall5) attribution = multi ? 'Context' : 'Retrieval';
      else if (req.has('answer') && !winnerOk && exp.product_ids.length) attribution = 'Ranking/Metric';
      else if (req.has('answer') && (!mustOk || !mustNotOk)) attribution = 'Answer/Generation';
      else if (req.has('grounded') && !groundedOk) attribution = 'Numeric/Code grounding';
      else if ((req.has('abstention') && !abstentionOk) || (req.has('answer') && !typeOk)) attribution = 'Abstention policy';
      else attribution = 'Answer/Generation';
    }

    records.push({
      id: c.id, bucket: c.bucket, tags: c.tags, meaning_id: c.meaning_id,
      turns: c.turns, expected_query: q, expected_type: exp.type, expected_subtype: exp.subtype,
      expected_products: exp.product_ids, pred_intent: predIntent, pred_type: predType,
      analyze: analyze ? { intent: analyze.intent, service_line: analyze.service_line, category: analyze.category, payment_type: analyze.payment_type, system_id: analyze.system_id, product_id: analyze.product_id, operation: analyze.operation, comparison_metric: analyze.comparison_metric, action: analyze.action } : null,
      slots, intent_scored: intentScored, headline: headlineId, last_packages: lastPkgs, top3: topIds.slice(0, 3), top5: topIds.slice(0, 5),
      recall3, recall5, prec3, answer_ok: answerOk, must_ok: mustOk, must_not_ok: mustNotOk, winner_ok: winnerOk, type_ok: typeOk,
      num_results: numResults, numeric_ok: numericOk, code_ok: codeOk, grounded_ok: groundedOk,
      bad_numbers: badNums, bad_codes: badCodes, abstention_ok: abstentionOk,
      layer_pass: layerPass, pass, attribution,
      answer_text: txt.slice(0, 600),
      holdout_overlap: tags.includes('holdout_overlap_excluded_from_tuning'),
      rca: tags.find(t => t.startsWith('rca:')) || null,
    });
    if (verbose && !pass) console.log('FAIL', c.id, attribution, '|', c.turns.join(' / '));
  }

  function metrics(rs) {
    const n = rs.length;
    const frac = (num, den) => den ? { num, den, pct: Math.round(num / den * 10000) / 100 } : { num: 0, den: 0, pct: null };
    const slotNames = ['service_line', 'category', 'payment_type', 'system_id', 'product_id', 'operation'];
    const m = { n };
    m.pass = frac(rs.filter(r => r.pass).length, n);
    const intentRs = rs.filter(r => r.intent_scored);
    m.intent = frac(intentRs.filter(r => r.layer_pass.intent).length, intentRs.length);
    m.entity_all_slots = frac(rs.filter(r => r.layer_pass.entity).length, n);
    m.entity_slots = {};
    slotNames.forEach(sn => {
      const sub = rs.filter(r => sn in r.slots);
      m.entity_slots[sn] = frac(sub.filter(r => r.slots[sn]).length, sub.length);
    });
    const retr = rs.filter(r => r.recall3 !== null);
    m.retrieval_recall3 = frac(retr.filter(r => r.recall3).length, retr.length);
    m.retrieval_recall5 = frac(retr.filter(r => r.recall5).length, retr.length);
    m.retrieval_precision3 = retr.length ? Math.round(retr.reduce((a, r) => a + (r.prec3 || 0), 0) / retr.length * 10000) / 10000 : null;
    m.answer = frac(rs.filter(r => r.answer_ok).length, n);
    const numCases = rs.filter(r => r.num_results.length);
    m.numeric_case = frac(numCases.filter(r => r.numeric_ok).length, numCases.length);
    const totNums = rs.reduce((a, r) => a + r.num_results.length, 0);
    const okNums = rs.reduce((a, r) => a + r.num_results.filter(Boolean).length, 0);
    m.numeric_number = frac(okNums, totNums);
    const codeCases = rs.filter(r => r.expected_type === 'code' || (r.layer_pass && r.code_ok !== undefined && DOC.cases.find(c => c.id === r.id).expected_answer.codes.length));
    m.code = frac(codeCases.filter(r => r.code_ok).length, codeCases.length);
    m.grounded = frac(rs.filter(r => r.grounded_ok).length, n);
    const abstExp = rs.filter(r => ['clarify', 'abstain'].includes(r.expected_type));
    m.correct_abstention = frac(abstExp.filter(r => r.abstention_ok).length, abstExp.length);
    const ansExp = rs.filter(r => !['clarify', 'abstain'].includes(r.expected_type));
    m.false_abstention = frac(ansExp.filter(r => !r.abstention_ok).length, ansExp.length);
    m.attribution = {};
    rs.filter(r => !r.pass).forEach(r => { m.attribution[r.attribution] = (m.attribution[r.attribution] || 0) + 1; });
    return m;
  }

  function confusion(rs, key) {
    const mat = {};
    rs.forEach(r => {
      const expV = key === 'service_line' ? r.expected_query.service_line : r.expected_query.payment_type;
      if (expV == null) return;
      let got = null;
      if (key === 'service_line') {
        got = r.headline && PKG[r.headline] ? (PKG[r.headline].s.division === 'Mobile' ? 'mobile' : PKG[r.headline].s.id === 'we-pay' ? 'wallet' : PKG[r.headline].s.id.includes('business') ? 'business' : 'fixed') : (r.analyze && r.analyze.service_line) || 'none';
      } else {
        got = r.headline && PKG[r.headline] && ['prepaid', 'postpaid'].includes(PKG[r.headline].p.billing) ? PKG[r.headline].p.billing : (mapPayment(r.analyze && r.analyze.payment_type) || 'none');
      }
      mat[expV] = mat[expV] || {}; mat[expV][got] = (mat[expV][got] || 0) + 1;
    });
    return mat;
  }

  const tuning = records.filter(r => !r.holdout_overlap);
  const overlap = records.filter(r => r.holdout_overlap);
  const byBucket = {};
  [...new Set(records.map(r => r.bucket))].sort().forEach(b => { byBucket[b] = metrics(tuning.filter(r => r.bucket === b)); });
  const meanings = {};
  [...new Set(records.filter(r => r.meaning_id).map(r => r.meaning_id))].sort().forEach(mid => {
    const sub = tuning.filter(r => r.meaning_id === mid);
    meanings[mid] = { n: sub.length, passed: sub.filter(r => r.pass).length, strict_pass: sub.length > 0 && sub.every(r => r.pass) };
  });
  const rca = records.filter(r => r.rca);
  const failures = tuning.filter(r => !r.pass);
  const failClasses = {};
  failures.forEach(r => { (failClasses[r.attribution] = failClasses[r.attribution] || []).push(r); });
  const topFailures = Object.entries(failClasses).sort((a, b) => b[1].length - a[1].length).map(([layer, rs]) => ({
    layer, count: rs.length,
    examples: rs.slice(0, 3).map(r => ({ id: r.id, turns: r.turns, expected_products: r.expected_products, headline: r.headline, pred_intent: r.pred_intent, pred_type: r.pred_type, answer_excerpt: r.answer_text.slice(0, 220) })),
  }));

  const out = {
    benchmark_version: DOC.benchmark_version, kb_sha256: DOC.kb_sha256,
    generated_at: new Date().toISOString(), engine: 'worktree store+search+chat (Node), Chat._analyzeQuery typed query, Search.searchAll retrieval',
    holdout_verification: holdoutVerified,
    totals: { cases_run: records.length, tuning_cases: tuning.length, holdout_overlap_excluded: overlap.length },
    tuning_metrics: metrics(tuning),
    overlap_subset_metrics: metrics(overlap),
    by_bucket: byBucket,
    confusion_service_line: confusion(tuning, 'service_line'),
    confusion_payment: confusion(tuning, 'payment_type'),
    meaning_groups: meanings,
    rca20: { metrics: metrics(rca), cases: rca.map(r => ({ id: r.rca, benchmark_id: r.id, pass: r.pass, attribution: r.attribution, headline: r.headline, expected_products: r.expected_products })) },
    top_failure_classes: topFailures,
    records,
  };
  fs.mkdirSync(path.join(BENCH, 'reports'), { recursive: true });
  fs.writeFileSync(path.join(BENCH, 'reports', 'benchmark-run.json'), JSON.stringify(out, null, 2));

  const pct = f => f.pct == null ? '—' : `${f.pct}% (${f.num}/${f.den})`;
  let md = `# Phase ح Benchmark Run — Measurement Baseline\n\n- Generated: ${out.generated_at}\n- Benchmark: v${DOC.benchmark_version}, KB sha256 \`${DOC.kb_sha256}\`\n- Cases run: ${records.length} (tuning ${tuning.length}; Holdout-overlap excluded ${overlap.length})\n- Engine: current worktree (pre-round-2 deterministic pipeline); measurement only, no tuning on Holdout.\n\n`;
  const tm = out.tuning_metrics;
  md += `## Per-layer metrics (tuning set)\n\n| Layer | Metric | Result |\n|---|---|---|\n`;
  md += `| Overall | Case pass (all required layers) | ${pct(tm.pass)} |\n`;
  md += `| Intent | Intent Accuracy | ${pct(tm.intent)} |\n`;
  md += `| Entity | All slots correct | ${pct(tm.entity_all_slots)} |\n`;
  Object.entries(tm.entity_slots).forEach(([k, v]) => { md += `| Entity | ${k} | ${pct(v)} |\n`; });
  md += `| Retrieval | Recall@3 | ${pct(tm.retrieval_recall3)} |\n| Retrieval | Recall@5 | ${pct(tm.retrieval_recall5)} |\n| Retrieval | Precision@3 (mean) | ${tm.retrieval_precision3} |\n`;
  md += `| Answer | Answer Correctness | ${pct(tm.answer)} |\n`;
  md += `| Numeric | Per-case | ${pct(tm.numeric_case)} |\n| Numeric | Per-number | ${pct(tm.numeric_number)} |\n`;
  md += `| Code | Code Accuracy | ${pct(tm.code)} |\n`;
  md += `| Grounded | Grounded Rate | ${pct(tm.grounded)} |\n`;
  md += `| Abstention | Correct Abstention | ${pct(tm.correct_abstention)} |\n| Abstention | False Abstention | ${pct(tm.false_abstention)} |\n\n`;
  md += `## Per-bucket (tuning set)\n\n| Bucket | n | Pass | Intent | Entity | Recall@3 | Answer | Numeric(case) | Grounded |\n|---|---:|---|---|---|---|---|---|---|\n`;
  Object.entries(byBucket).forEach(([b, m]) => { md += `| ${b} | ${m.n} | ${pct(m.pass)} | ${pct(m.intent)} | ${pct(m.entity_all_slots)} | ${pct(m.retrieval_recall3)} | ${pct(m.answer)} | ${pct(m.numeric_case)} | ${pct(m.grounded)} |\n`; });
  md += `\n## Confusion — service line (expected × answered)\n\n`;
  const slKeys = ['mobile', 'fixed', 'wallet', 'business', 'none'];
  md += `| expected \\ answered | ${slKeys.join(' | ')} |\n|---|${slKeys.map(() => '---:').join('|')}|\n`;
  ['mobile', 'fixed', 'wallet', 'business'].forEach(e => { md += `| ${e} | ${slKeys.map(g => (out.confusion_service_line[e] || {})[g] || 0).join(' | ')} |\n`; });
  md += `\n## Confusion — payment type (expected × answered)\n\n| expected \\ answered | prepaid | postpaid | none |\n|---|---:|---:|---:|\n`;
  ['prepaid', 'postpaid'].forEach(e => { md += `| ${e} | ${(out.confusion_payment[e] || {}).prepaid || 0} | ${(out.confusion_payment[e] || {}).postpaid || 0} | ${(out.confusion_payment[e] || {}).none || 0} |\n`; });
  md += `\n## Failure attribution (first failing layer)\n\n| Layer | Failures |\n|---|---:|\n`;
  Object.entries(tm.attribution).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => { md += `| ${k} | ${v} |\n`; });
  md += `\n## Top failure classes with examples\n\n`;
  topFailures.forEach(f => {
    md += `### ${f.layer} — ${f.count} cases\n\n`;
    f.examples.forEach(e => { md += `- \`${e.id}\` «${e.turns.join(' / ')}» — expected ${JSON.stringify(e.expected_products)}, headline ${e.headline}, pred intent ${e.pred_intent}, type ${e.pred_type}\n`; });
    md += `\n`;
  });
  md += `## Meaning groups (strict: all phrasings pass)\n\n| Meaning | n | Passed | Strict |\n|---|---:|---:|---|\n`;
  Object.entries(meanings).forEach(([k, v]) => { md += `| ${k} | ${v.n} | ${v.passed} | ${v.strict_pass ? 'PASS' : 'FAIL'} |\n`; });
  md += `\n## RCA-20 subset\n\nPass: ${pct(out.rca20.metrics.pass)}\n\n| Case | Benchmark ID | Pass | Attribution | Headline | Expected |\n|---|---|---|---|---|---|\n`;
  out.rca20.cases.forEach(c => { md += `| ${c.id} | ${c.benchmark_id} | ${c.pass ? 'PASS' : 'FAIL'} | ${c.attribution || '—'} | ${c.headline || '—'} | ${JSON.stringify(c.expected_products)} |\n`; });
  md += `\n## Holdout disclosure\n\n${overlap.length} Development cases share a normalized text with the frozen Holdout; they are excluded from all tuning metrics above and reported separately in benchmark-run.json (overlap_subset_metrics). Overlap-flag verification: ${JSON.stringify(holdoutVerified)}.\n`;
  fs.writeFileSync(path.join(BENCH, 'reports', 'benchmark-run.md'), md);
  console.log('cases:', records.length, 'tuning:', tuning.length, 'overlap excluded:', overlap.length);
  console.log('pass:', pct(tm.pass), '| intent:', pct(tm.intent), '| entity:', pct(tm.entity_all_slots), '| recall@3:', pct(tm.retrieval_recall3), '| answer:', pct(tm.answer), '| numeric:', pct(tm.numeric_number), '| grounded:', pct(tm.grounded));
  console.log('attribution:', JSON.stringify(tm.attribution));
  console.log('RCA-20 pass:', pct(out.rca20.metrics.pass));
  console.log('wrote reports/benchmark-run.json + reports/benchmark-run.md');
})().catch(e => { console.error(e); process.exit(1); });
