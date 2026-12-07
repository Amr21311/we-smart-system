/* dialect-eval (Phase 3c): realistic Egyptian-dialect employee phrasings scored
   against source knowledge. Every miss is fixed at root cause and stays here
   as a permanent regression case. Run: node tests/dialect-eval.js */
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
const QS = JSON.parse(fs.readFileSync(path.join(__dirname, 'dialect-questions.json'), 'utf8'));
let pass = 0, fail = 0; const failures = [];
(async () => {
  await S.loadKnowledge();
  for (const item of QS) {
    /* seq items (context-leak fix 2026-12-07): chain ctx through the turns,
       assert on the last answer — multi-turn regressions live here permanently */
    let r;
    if (item.seq) {
      let c = item.ctx || {};
      for (const qq of item.seq) { r = Chat.answer(S, qq, c); c = (r && r.ctx) || {}; }
    } else {
      r = Chat.answer(S, item.q, item.ctx || {});
    }
    const txt = ((r && r.html) || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    let ok = true, why = '';
    for (const c of (item.inc || [])) {
      const hit = c.split('|').some(alt => txt.includes(alt));
      if (!hit) { ok = false; why = 'missing one of: ' + c; break; }
    }
    if (ok) for (const c of (item.not || [])) {
      if (txt.includes(c)) { ok = false; why = 'forbidden present: ' + c; break; }
    }
    /* global invariant: any ج/شهر price in the answer must exist in the data
       (labeled computations exempt: ≈ monthly equivalents of annual prices, installment math) */
    if (ok && !/تقسيط/.test(txt)) {
      const prices = new Set();
      S.allPackages(true).forEach(p => { const v = S.priceOf(p); if (v != null) { prices.add(String(v)); prices.add(S.fmtMoney(v)); } const st = (p.extra && (p.extra.staff50_price_incl ?? p.extra.discount50_incl)) ?? p.staff50_price_incl; if (st != null) { prices.add(String(st)); prices.add(S.fmtMoney(st)); } const mx = (p.extra && p.extra.home_super_prices) || {}; ['regular', 'staff50'].forEach(k => Object.values(mx[k] || {}).forEach(c => { if (c != null) { prices.add(String(c)); prices.add(S.fmtMoney(c)); } })); });
      const m = txt.match(/([\d,]+\.\d{2})\s*ج\/شهر/g) || [];
      for (const x of m) {
        const at = txt.indexOf(x);
        if (at > 0 && txt.slice(Math.max(0, at - 3), at).includes('≈')) continue;
        const num = x.replace(/[^\d.]/g, ''); if (!prices.has(num) && !prices.has(String(parseFloat(num)))) { ok = false; why = 'price not in data: ' + x; break; }
      }
    }
    if (ok) pass++; else { fail++; failures.push(item.id + ' [' + item.q + '] ' + why + ' :: ' + txt.slice(0, 220)); }
  }
  failures.forEach(f => console.log('FAIL:', f));
  console.log('dialect-eval: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
