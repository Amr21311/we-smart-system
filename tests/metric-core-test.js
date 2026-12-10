/* AI CORE 4.0 Phase ج — ONE metric contract tests.
   Parity: scripts/metric-core-source.js, vercel-site/js/metric-core.js
   and vercel-site/api/_metric-core.js must be byte-identical (modulo
   the generated header), and browser/server copies must agree.
   Battery = TEST-BATTERY-SPEC A–I: Gold staff table-only (452.41,
   never ×1.14 / ×0.5 recomputation), null discipline (once,
   excl-only Mobile/Gold never derive an incl. price), yearly→annual
   documented mapping, quarterly, derived-incl labeling, dual-quota
   service lines (Gold Home mobile 5.5GB vs home 150GB), MB-native
   per-1000MB, voice monthly equivalents (annual 42,000 → 3,500/mo),
   pricePerGB one basis, rank tie-breaks + tie announcement, fastest
   abstention/coverage, budget partition states + monthlyOnly,
   comparePair RCA-19 numbers, typed pools (Extra add-ons and
   corporate packages never enter consumer sellable pools).
   Run: node tests/metric-core-test.js */
const fs = require('fs'); const path = require('path'); const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + extra : ''); }
}
function near(a, b, tol) { return a != null && b != null && Math.abs(a - b) <= (tol == null ? 0.011 : tol); }

/* ---- source parity ---- */
const src = fs.readFileSync(path.join(ROOT, 'scripts/metric-core-source.js'), 'utf8');
const browserCopy = fs.readFileSync(path.join(ROOT, 'vercel-site/js/metric-core.js'), 'utf8');
const serverCopy = fs.readFileSync(path.join(ROOT, 'vercel-site/api/_metric-core.js'), 'utf8');
check('browser/server copies byte-identical', browserCopy === serverCopy);
check('copies generated from canonical source', browserCopy.endsWith(src) && serverCopy.endsWith(src));

const M = require(path.join(ROOT, 'vercel-site/js/metric-core.js'));
const MS = require(path.join(ROOT, 'vercel-site/api/_metric-core.js'));
check('contract version', M.VERSION === '4.0-c' && MS.VERSION === M.VERSION);

/* ---- KB fixtures ---- */
const KB = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8'));
const SYS = {}; const PKG = {};
KB.systems.forEach(s => { SYS[s.id] = s; (s.packages || []).forEach(p => { PKG[p.id] = { p, sys: s }; }); });
function X(id) { const x = PKG[id]; if (!x) throw new Error('missing fixture ' + id); return x; }
const VAT = 0.14;
const gold600 = X('gold-home-600'), gold300 = X('gold-home-300'), goldStand300 = X('gold-standalone-300');
const gold2300 = X('gold-standalone-2300');
const super250 = X('space-super-250'), onehome2400 = X('onehome-a-super-2400');
const super100 = X('space-super-100'), nitro15 = X('nitro-15'), nitro58 = X('nitro-58');
const extra5 = X('extra-we-mobile-5'), biznitro = X('biznitro-15');
const super3600 = X('space-a-super-3600'), super6000 = X('space-a-super-6000');
const elite = X('space-elite-3000');

/* ---- A. price truth: Gold staff table-only ---- */
check('A1 Gold 600 staff = 452.41 from table', M.staffMonthlyIncl(gold600.p) === 452.41, String(M.staffMonthlyIncl(gold600.p)));
check('A1 Gold 600 staff never recomputed (not 375.93/376.20)', !near(M.staffMonthlyIncl(gold600.p), 375.93) && !near(M.staffMonthlyIncl(gold600.p), 376.20));
check('A2 Gold Home 300 has no staff price (starts at 600)', M.staffMonthlyIncl(gold300.p) == null);
check('A3 Gold 600 base monthly eq = recorded incl', near(M.monthlyEquivalentIncl(gold600.p, gold600.sys, VAT), gold600.p.price_incl));
check('A4 staff first invoice = staff + setup', near(M.staffFirstInvoiceIncl(gold600.p, VAT), 452.41 + (M.setupIncl(gold600.p, VAT) || 0)));
check('A5 staff basis per-GB uses staff price', near(M.pricePerGB(gold2300.p, gold2300.sys, VAT, 'mobile', 'staff'), Math.round((1697 / 200) * 100) / 100));

/* ---- B. null discipline ---- */
const oncePkg = { id: 'x-once', name: 'Once', period: 'once', price_incl: 500 };
check('B1 once has no monthly equivalent', M.monthlyEquivalentIncl(oncePkg, null, VAT) == null && M.annualTotalIncl(oncePkg, null, VAT) == null);
const exclMobile = { id: 'x-excl-m', name: 'ExclMobile', period: 'monthly', price_excl: 100 };
check('B2 excl-only Mobile never derives incl', M.monthlyEquivalentIncl(exclMobile, { id: 'nitro', division: 'Mobile' }, VAT) == null);
const exclGold = { id: 'x-excl-g', name: 'ExclGold', period: 'monthly', price_excl: 600 };
check('B3 excl-only Gold never derives incl', M.monthlyEquivalentIncl(exclGold, { id: 'we-gold', division: 'Mobile' }, VAT) == null);
const exclHome = { id: 'x-excl-h', name: 'ExclHome', period: 'monthly', price_excl: 100, quota_gb: 100 };
const dHome = M.inclPrice(exclHome, { id: 'we-space', division: 'FBB' }, VAT);
check('B4 non-Mobile excl derives incl ×1.14 labeled derived', dHome && near(dHome.value, 114) && dHome.derived === true);
check('B5 missing price -> null monthly eq', M.monthlyEquivalentIncl({ id: 'x-none', name: 'None' }, null, VAT) == null);
check('B6 speed null-safe', M.speedMbps({ id: 'x-s', name: 'S' }) == null && M.speedMbps(elite.p) === 1000);

/* ---- C. periods ---- */
check('C1 yearly maps to annual (documented)', M.periodOf({ period: 'yearly' }) === 'annual' && M.periodMonths({ period: 'yearly' }) === 12);
check('C2 missing period = monthly', M.periodOf({}) === 'monthly' && M.periodMonths({}) === 1);
const quarterly = { id: 'x-q', name: 'Q', period: 'quarterly', price_incl: 300, quota_gb: 300 };
check('C3 quarterly monthly eq = /3', near(M.monthlyEquivalentIncl(quarterly, null, VAT), 100) && near(M.quotaMonthlyGB(quarterly), 100));
check('C4 annual total = sticker', near(M.annualTotalIncl(onehome2400.p, onehome2400.sys, VAT), 5062));
check('C5 annual monthly eq 421.83', near(M.monthlyEquivalentIncl(onehome2400.p, onehome2400.sys, VAT), 421.83));
check('C6 monthly annual total = ×12', near(M.annualTotalIncl(super250.p, super250.sys, VAT), 5403.60));

/* ---- D. quotas / service lines ---- */
check('D1 Gold Home 300 mobile quota = 5.5GB', near(M.quotaMonthlyGB(gold300.p, 'mobile'), 5.5));
check('D2 Gold Home 300 home quota = 150GB', near(M.quotaMonthlyGB(gold300.p), 150));
check('D3 annual quota monthly eq', near(M.quotaMonthlyGB(onehome2400.p), 200) && near(M.quotaTotalGB(onehome2400.p), 2400));
check('D4 MB-native monthly MB', near(M.quotaMonthlyMB(nitro15.p, 'mobile'), 625));
check('D5 MB-native per-1000MB', near(M.pricePer1000MB(nitro15.p, nitro15.sys, VAT, 'mobile'), 34.29));
check('D6 per-GB one basis (mEq/qM)', near(M.pricePerGB(onehome2400.p, onehome2400.sys, VAT), 2.11) && near(M.pricePerGB(super250.p, super250.sys, VAT), 1.80));

/* ---- E. voice ---- */
const ardyAnnual = Object.values(PKG).find(x => x.sys.id === 'we-ardy-home' && (x.p.voice_minutes === 42000 || x.p.minutes_local_gov === 42000));
if (ardyAnnual) check('E1 Ardy annual 42,000 -> 3,500/mo', near(M.voiceUnitsMonthly(ardyAnnual.p), 3500), JSON.stringify(ardyAnnual.p.id));
else check('E1 Ardy annual fixture present', false, 'no 42000-minute Ardy package in KB');
check('E2 synthetic annual voice', near(M.voiceUnitsMonthly({ period: 'annual', voice_minutes: 42000 }), 3500));
check('E3 synthetic quarterly voice', near(M.voiceUnitsMonthly({ period: 'quarterly', voice_minutes: 11250 }), 3750));

/* ---- F. comparePair (RCA-19) ---- */
const cp = M.comparePair(super250, onehome2400, { vatRate: VAT });
check('F1 RCA-19 price winner = OneHome annual', cp.priceWinner === 'b');
check('F2 RCA-19 monthly diff = 28.47', near(cp.priceDiffMonthly, 28.47));
check('F3 RCA-19 annual totals 5403.60 vs 5062', near(cp.a.annualTotal, 5403.60) && near(cp.b.annualTotal, 5062));
check('F4 RCA-19 quotas 250 vs 200 monthly', near(cp.a.quotaMonthly, 250) && near(cp.b.quotaMonthly, 200));
check('F5 RCA-19 per-GB 1.80 vs 2.11 (Space better value)', near(cp.a.pricePerGB, 1.80) && near(cp.b.pricePerGB, 2.11) && cp.valueWinner === 'a');
check('F6 mixed period flagged', cp.mixedPeriod === true);
const cpTie = M.comparePair(gold300, goldStand300, { vatRate: VAT });
check('F7 Gold Home 300 vs Standalone 300 price tie at 383', cpTie.priceWinner === 'tie' && near(cpTie.a.monthlyEq, 383) && near(cpTie.b.monthlyEq, 383), JSON.stringify({ a: cpTie.a.monthlyEq, b: cpTie.b.monthlyEq, w: cpTie.priceWinner }));

/* ---- G. rank: tie-breaks, ties, abstention ---- */
const mobPool = [nitro15, X('nitro-29'), extra5, biznitro];
const rCheapest = M.rank(M.pool(mobPool, {}, { vatRate: VAT, serviceLine: 'mobile' }), 'cheapest', { vatRate: VAT, serviceLine: 'mobile' });
/* BizNitro 15 ties Nitro 15 at 21.43 — the corporate exclusion that
   keeps it out of consumer pools is the chat billing filter's job;
   the contract must at least surface the tie, never hide it */
check('G1 cheapest mobile = 21.43 with Nitro 15 in the tie set', rCheapest.winner && near(M.monthlyEquivalentIncl(rCheapest.winner.p, rCheapest.winner.sys, VAT), 21.43) && rCheapest.ties.some(x => x.p.id === 'nitro-15'));
const rCheapestConsumer = M.rank([nitro15, X('nitro-29')], 'cheapest', { vatRate: VAT, serviceLine: 'mobile' });
check('G1b consumer pool winner = Nitro 15', rCheapestConsumer.winner && rCheapestConsumer.winner.p.id === 'nitro-15');
check('G2 Extra add-on kind = addon', M.kindOf(extra5.p, extra5.sys) === 'addon');
const rFastMob = M.rank([nitro15, nitro58, gold2300], 'fastest', { vatRate: VAT, serviceLine: 'mobile' });
check('G3 fastest mobile abstains (speeds unrecorded)', rFastMob.abstain === true && rFastMob.winner === null && rFastMob.coverage.withMetric === 0);
const rFastHome = M.rank([super250, elite, super100], 'fastest', { vatRate: VAT });
check('G4 fastest home winner = ELITE 1000', rFastHome.winner && rFastHome.winner.p.id === 'space-elite-3000' && !rFastHome.abstain);
const rTie = M.rank([gold300, goldStand300], 'cheapest', { vatRate: VAT });
check('G5 equal mEq -> tie announced', rTie.ties.length === 2, 'ties=' + rTie.ties.length);
const rBest = M.rank([nitro15, nitro58, X('nitro-300'), gold2300], 'bestValue', { vatRate: VAT, serviceLine: 'mobile' });
check('G6 best-value mobile = Gold Standalone 2300 (14.23/GB)', rBest.winner && rBest.winner.p.id === 'gold-standalone-2300', rBest.winner && rBest.winner.p.id);
const rBig = M.rank([super250, super3600, super100], 'biggest', { vatRate: VAT });
check('G7 biggest by monthly quota (annual 3600 -> 300/mo)', rBig.winner && rBig.winner.p.id === 'space-a-super-3600');

/* ---- H. budget partition ---- */
const homePool = [super100, super250, super3600, super6000, X('space-super-500')];
const part = M.budgetPartition(homePool, { max: 500 }, 480, { vatRate: VAT });
check('H1 shortfall state', part.state === 'shortfall', part.state);
check('H2 Option B: largest within 500 = SUPER 250 monthly (annual never in-budget)', part.largestWithin && part.largestWithin.item.p.id === 'space-super-250');
check('H3 cheapest MONTHLY covering 480 = SUPER 500', part.cheapestCovering && part.cheapestCovering.item.p.id === 'space-super-500');
check('H3b annual lane: 3600 annual comparison-only (480.70/mo, upfront 5768.40)', part.annualLargestEqWithin && part.annualLargestEqWithin.item.p.id === 'space-a-super-3600' && near(part.annualLargestEqWithin.monthlyEq, 480.70) && near(part.annualLargestEqWithin.annualTotal, 5768.40));
check('H3c annual covering 480 = SUPER 6000 annual (658.35/mo)', part.annualCovering && part.annualCovering.item.p.id === 'space-a-super-6000' && near(part.annualCovering.monthlyEq, 658.35));
check('H3d within contains monthly periods only', part.within.every(r => r.period === 'monthly'));
const partA = M.budgetPartition(homePool, { max: 8000 }, 480, { vatRate: VAT, budgetPeriod: 'annual' });
check('H4 annual budget contains by annual total (6000 annual within 8000/yr covers 480)', partA.state === 'ok' && partA.cheapestCoveringWithin && partA.cheapestCoveringWithin.item.p.id === 'space-a-super-6000');
const partA2 = M.budgetPartition(homePool, { max: 6000 }, 480, { vatRate: VAT, budgetPeriod: 'annual' });
check('H4b annual budget 6000: 3600 within but shortfall (300/mo < 480)', partA2.state === 'shortfall' && partA2.largestWithin && partA2.largestWithin.item.p.id === 'space-a-super-3600');
const partOk = M.budgetPartition(homePool, { max: 500 }, 200, { vatRate: VAT });
check('H5 ok state with cheapest covering within', partOk.state === 'ok' && partOk.cheapestCoveringWithin && partOk.cheapestCoveringWithin.item.p.id === 'space-super-250');
const partNone = M.budgetPartition(homePool, { max: 100 }, null, { vatRate: VAT });
check('H6 none state below every package', partNone.state === 'none' && partNone.nearestOver && partNone.nearestOver.item.p.id === 'space-super-100' && partNone.nearestOver.period === 'monthly');

/* ---- I. typed pools ---- */
const typed = M.pool([nitro15, extra5, biznitro, nitro58], {}, { vatRate: VAT, serviceLine: 'mobile' });
check('I1 typed pool excludes addons by kind', typed.every(x => M.kindOf(x.p, x.sys) === 'package') && !typed.some(x => x.p.id === 'extra-we-mobile-5'));
check('I2 device kind detected', M.kindOf({ id: 'd1', name: 'Router', category: 'device' }, { id: 'we-air' }) === 'device');
check('I3 recharge kind detected', M.kindOf({ id: 'r1', name: 'Recharge', category: 'recharge' }, null) === 'recharge');
const typedOnce = M.pool([nitro15, { p: oncePkg, sys: nitro15.sys }], { metric: 'cheapest' }, { vatRate: VAT });
check('I4 once packages excluded from price ranking pool', !typedOnce.some(x => x.p.id === 'x-once'));

/* ---- breakdown shape (store delegation contract) ---- */
const bd = M.breakdown(onehome2400.p, onehome2400.sys, VAT);
check('J1 breakdown carries monthly equivalent + 12-month total', near(bd.monthly_equivalent, 421.83) && near(bd.twelve_month_subscription, 5062));
check('J2 breakdown carries monthly quota', near(bd.quota_monthly_gb, 200));
const bdG = M.breakdown(gold600.p, gold600.sys, VAT);
check('J3 breakdown staff from table', bdG.staff_incl === 452.41 && near(bdG.staff_monthly_equivalent, 452.41));

console.log('\nmetric-core: ' + pass + '/' + (pass + fail) + ' passed');
process.exit(fail ? 1 : 0);
