/* Advisor budget-honesty tests (Amr phone review 2026-12-07) — run: node tests/advisor-budget-test.js
   Permanent regression for the defect Amr found: budget 500 + need 480GB headlined
   WE OneHome SUPER 30 400GB at 706.80 (41% over budget) with a trophy and «تطابق 49%».
   Rules locked here: the budget reality leads («مفيش باقة في الميزانية دي»), only an
   in-budget pick that covers the need may carry trophy/recommendation framing, and
   over-budget options are labeled with the overage in money and percent. */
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
const Adv = require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + extra : ''); }
}
function strip(h) { return String(h || '').replace(/<[^>]+>/g, ' '); }
const HOME = { need: 'home', hasLandline: 'yes', tech: 'vdsl', billing: 'any', calls: 'mid', familyLines: 1, profileId: 'video' };

(async () => {
  await S.loadKnowledge();

  /* ---- Amr's exact scenario: budget 500, need 480GB ---- */
  const r = Adv.recommend(S, Object.assign({}, HOME, { users: 4, neededGB: 480, budget: 500 }));
  check('amr500/480: budgetState shortfall', r.budgetState === 'shortfall', r.budgetState);
  check('amr500/480: headline «مفيش باقة في الميزانية دي»', !!r.budgetHeadline && r.budgetHeadline.includes('مفيش باقة في الميزانية دي'), r.budgetHeadline);
  check('amr500/480: top is in-budget (no over-budget headline)', r.top && r.top.withinBudget && r.top.price <= 500, r.top && (r.top.p.name + ' ' + r.top.price));
  check('amr500/480: top is largest in-budget quota 250GB', r.top && r.top.quota === 250, r.top && String(r.top.quota));
  check('amr500/480: top does not falsely cover need', r.top && r.top.coversNeed === false, '');
  const over706 = r.overBudget.find(x => Math.abs(x.price - 706.8) < 0.01);
  check('amr500/480: 706.80 in over-budget list', !!over706, r.overBudget.map(x => x.price).join(','));
  check('amr500/480: 706.80 labeled over by 206.80 (41%)', !!over706 && Math.abs(over706.overAmount - 206.8) < 0.01 && over706.overPct === 41, over706 && (over706.overAmount + '/' + over706.overPct));
  check('amr500/480: over-budget reason states overage, no «أعلى شوية» softening', !!over706 && over706.reasons.some(x => x.includes('فوق ميزانيتك') && x.includes('206.80')) && !over706.reasons.some(x => x.includes('أعلى شوية')), over706 && over706.reasons.join(' | '));
  check('amr500/480: cheapest adequate is pool-wide covering pick', r.cheapestAdequate && r.cheapestAdequate.quota >= 480 && r.cheapestAdequate.price > 500, r.cheapestAdequate && (r.cheapestAdequate.p.name + ' ' + r.cheapestAdequate.price));
  check('amr500/480: no in-budget alternative exceeds budget', r.alternatives.every(x => x.price <= 500), r.alternatives.map(x => x.price).join(','));
  check('amr500/480: in-budget ranks before over-budget in all[]', (() => { const iOver = r.all.findIndex(x => !x.withinBudget); const iInLast = r.all.map((x, i) => x.withinBudget ? i : -1).reduce((a, b) => Math.max(a, b), -1); return iOver === -1 || iInLast < iOver; })(), r.all.map(x => x.price).join(','));

  /* pitch honesty for the shortfall + over-budget picks */
  const pitchTop = Adv.pitchFor(S, r.top, { budget: 500, _neededGB: 480 });
  check('amr500/480: pitch never claims full coverage for 250GB pick', !pitchTop.includes('بيغطي احتياجك الشهري التقديري.'), pitchTop.slice(0, 220));
  const pitchOver = Adv.pitchFor(S, over706, { budget: 500, _neededGB: 480 });
  check('amr500/480: over-budget pitch opens with budget reality', pitchOver.includes('مفيش باقة في حدود ميزانيتك') && pitchOver.includes('206.80'), pitchOver.slice(0, 220));
  const wa = Adv.whatsappSummary(S, over706, { budget: 500 }, r.math);
  check('amr500/480: whatsapp summary labels overage', wa.includes('فوق الميزانية') && wa.includes('206.80'), wa.slice(0, 260));

  /* ---- variant: in-budget covering option exists → trophy belongs to it ---- */
  const rOk = Adv.recommend(S, Object.assign({}, HOME, { users: 2, neededGB: 200, budget: 500 }));
  check('ok 500/200: budgetState ok', rOk.budgetState === 'ok', rOk.budgetState);
  check('ok 500/200: no budget headline', !rOk.budgetHeadline, String(rOk.budgetHeadline));
  check('ok 500/200: top in-budget and covers need', rOk.top && rOk.top.withinBudget && rOk.top.coversNeed, rOk.top && (rOk.top.p.name + ' ' + rOk.top.price + ' q' + rOk.top.quota));
  check('ok 500/200: over-budget list labeled with overage', rOk.overBudget.every(x => x.overAmount > 0 && x.overPct > 0), rOk.overBudget.map(x => x.price).join(','));

  /* ---- variant: budget exactly equals the price ---- */
  const rEq = Adv.recommend(S, Object.assign({}, HOME, { users: 2, neededGB: 250, budget: 450.3 }));
  check('exact 450.30/250: budgetState ok', rEq.budgetState === 'ok', rEq.budgetState);
  check('exact 450.30/250: SUPER 250GB top at exactly budget', rEq.top && Math.abs(rEq.top.price - 450.3) < 0.01 && rEq.top.withinBudget && rEq.top.coversNeed, rEq.top && (rEq.top.p.name + ' ' + rEq.top.price));

  /* ---- variant: need met comfortably in budget ---- */
  const rMet = Adv.recommend(S, Object.assign({}, HOME, { users: 4, neededGB: 480, budget: 1000 }));
  check('met 1000/480: budgetState ok, top covers within budget', rMet.budgetState === 'ok' && rMet.top && rMet.top.withinBudget && rMet.top.quota >= 480, rMet.top && (rMet.top.p.name + ' ' + rMet.top.price + ' q' + rMet.top.quota));

  /* ---- variant: nothing within budget at all ---- */
  const rNone = Adv.recommend(S, Object.assign({}, HOME, { users: 4, neededGB: 480, budget: 100 }));
  check('none 100/480: budgetState none', rNone.budgetState === 'none', rNone.budgetState);
  check('none 100/480: headline «مفيش باقة في الميزانية دي»', !!rNone.budgetHeadline && rNone.budgetHeadline.includes('مفيش باقة في الميزانية دي'), rNone.budgetHeadline);
  check('none 100/480: no top recommendation', rNone.top === null, rNone.top && rNone.top.p.name);
  check('none 100/480: closest is cheapest covering, labeled', rNone.overBudget.length > 0 && rNone.overBudget[0].coversNeed && rNone.overBudget[0].overAmount > 0, rNone.overBudget.map(x => x.p.name + ' ' + x.price).join(' | '));
  check('none 100/480: add-on top-ups never pose as in-budget packages', !rNone.withinBest, rNone.withinBest && rNone.withinBest.p.name);

  /* ---- chat surfaces: wizard flow + home quota answer ---- */
  let ctx = {}; let f = Chat.answer(S, 'رشحلي باقة', ctx); ctx = f.ctx;
  f = Chat.answer(S, '__need:home', ctx); ctx = f.ctx;
  f = Chat.answer(S, '__users:4', ctx); ctx = f.ctx;
  f = Chat.answer(S, '__budget:500', ctx);
  const ft = strip(f.html);
  check('chat flow 500/480: headline first', ft.indexOf('مفيش باقة في الميزانية دي') !== -1 && ft.indexOf('مفيش باقة في الميزانية دي') < ft.indexOf('أكبر سعة جوه ميزانيتك'), ft.slice(0, 300));
  check('chat flow 500/480: no trophy anywhere', !f.html.includes('🏆'), ft.slice(0, 300));
  check('chat flow 500/480: 706.80 labeled 206.80/41%', ft.includes('706.80') && ft.includes('206.80') && ft.includes('41%'), ft.slice(0, 500));
  check('chat flow 500/480: main pick in ctx is in-budget', (() => { const mp = f.ctx.lastPackages && S.getPackage(f.ctx.lastPackages[0]); return mp && S.priceOf(mp) <= 500; })(), JSON.stringify(f.ctx.lastPackages));

  let ctx2 = {}; let f2 = Chat.answer(S, 'رشحلي باقة', ctx2); ctx2 = f2.ctx;
  f2 = Chat.answer(S, '__need:home', ctx2); ctx2 = f2.ctx;
  f2 = Chat.answer(S, '__users:2', ctx2); ctx2 = f2.ctx;
  f2 = Chat.answer(S, '__budget:1000', ctx2);
  check('chat flow ok: trophy only on in-budget covering pick', f2.html.includes('🏆 ترشيحي') && (() => { const mp = f2.ctx.lastPackages && S.getPackage(f2.ctx.lastPackages[0]); return mp && S.priceOf(mp) <= 1000 && S.quotaGB(mp) >= 240; })(), strip(f2.html).slice(0, 300));

  const hq = Chat.answer(S, 'عايز نت بيت 480 جيجا ميزانيتي 500', {});
  const hqt = strip(hq.html);
  check('homeQuota 500/480: headline + no trophy', hqt.includes('مفيش باقة في الميزانية دي') && !hq.html.includes('🏆'), hqt.slice(0, 300));
  check('homeQuota 500/480: overage percent shown', /فوق الميزانية بـ[\d,]+\.\d+ ج — \d+%/.test(hqt), hqt.slice(0, 400));

  const sc = Chat.answer(S, 'احنا 4 اشخاص بنتفرج على يوتيوب كتير ميزانيتي 500', {});
  const sct = strip(sc.html);
  check('scenario 500: shortfall headline present', sct.includes('مفيش باقة في الميزانية دي') || sct.includes('🏆 الترشيح'), sct.slice(0, 300));
  if (sct.includes('مفيش باقة في الميزانية دي')) check('scenario 500: no trophy on shortfall', !sc.html.includes('🏆'), sct.slice(0, 300));

  console.log('\nadvisor-budget-test: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})();
