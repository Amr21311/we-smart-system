/* Budget policy tests — Amr Option B (2026-12-10): «الميزانية شهرية فقط —
   السنوية تظهر مقارنة خارج الميزانية». A monthly budget contains monthly
   packages only; annuals appear labeled comparison-only with monthly
   equivalent + upfront disclosed, no trophy/match-%. An explicitly annual
   budget contains by annual total. Run: node tests/budget-policy-test.js */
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
function annualLaneIdx(txt) { var i = txt.indexOf('بديل سنوي للمقارنة فقط'); return i === -1 ? txt.indexOf('للمقارنة فقط') : i; }

(async () => {
  await S.loadKnowledge();
  const ask = (q, ctx) => Chat.answer(S, q, ctx || {});

  /* 1. Amr's 500 EGP / 480GB scenario: monthly shortfall leads, annual
        SUPER 3600 is comparison-only, never the in-budget headline */
  let r = ask('عايز نت بيت 480 جيجا وميزانيتي 500 جنيه');
  let t = strip(r.html);
  check('B1 500/480 leads with shortfall honesty', t.includes('مفيش باقة في الميزانية دي'), t.slice(0, 220));
  check('B1 largest in-budget is monthly SUPER 250 (450.30)', t.includes('450.30') && (t.indexOf('450.30') < annualLaneIdx(t) || annualLaneIdx(t) === -1), t.slice(0, 300));
  check('B1 annual lane labeled comparison-only', annualLaneIdx(t) !== -1 && t.includes('خارج الميزانية الشهرية'), t.slice(0, 300));
  check('B1 annual upfront disclosed (5,768.40)', t.includes('5,768.40'), t.slice(0, 320));
  check('B1 no trophy in shortfall answer', !r.html.includes('🏆'), t.slice(0, 200));
  const lanePart = annualLaneIdx(t) === -1 ? '' : t.slice(annualLaneIdx(t));
  const headPart = annualLaneIdx(t) === -1 ? t : t.slice(0, annualLaneIdx(t));
  check('B1 annual 3600 not in headline part', !/3600/.test(headPart) && /3600/.test(lanePart), headPart.slice(0, 200));

  /* 2. Biggest-within-budget: monthly headline, annual comparison lane */
  r = ask('اكبر سعة نت بيت في حدود 500 جنيه');
  t = strip(r.html);
  const h2 = annualLaneIdx(t) === -1 ? t : t.slice(0, annualLaneIdx(t));
  check('B2 biggest-in-500 headlines monthly SUPER 250', h2.includes('250') && h2.includes('450.30'), h2.slice(0, 240));
  check('B2 annual 3600 only in comparison lane', !/3600/.test(h2) && annualLaneIdx(t) !== -1 && /3600/.test(t.slice(annualLaneIdx(t))), t.slice(0, 320));

  /* 3. Plain monthly budget ask: in-budget monthly headline */
  r = ask('ميزانيتي 500 جنيه عايز نت بيت');
  t = strip(r.html);
  const h3 = annualLaneIdx(t) === -1 ? t : t.slice(0, annualLaneIdx(t));
  check('B3 budget-500 headline is monthly within budget', h3.includes('450.30') || h3.includes('342'), h3.slice(0, 240));
  check('B3 no annual package headlined as in-budget', !/3600|6000GB سنوي|سنوي/.test(h3.replace('للمقارنة', '')), h3.slice(0, 240));

  /* 4. Explicit annual budget: annual packages may headline */
  r = ask('ميزانيتي السنوية 8000 جنيه وعايز نت بيت 480 جيجا');
  t = strip(r.html);
  check('B4 annual budget 8000 covers 480 (6000 annual 7,900.20)', t.includes('7,900.20') || t.includes('7900.20'), t.slice(0, 300));
  check('B4 annual budget does not lead with monthly shortfall', !t.includes('مفيش باقة في الميزانية دي'), t.slice(0, 200));

  /* 5. OneHome annual must NOT headline as in-budget on a monthly budget */
  r = ask('عايز نت بيت 2400 جيجا وميزانيتي 500 جنيه');
  t = strip(r.html);
  const h5 = annualLaneIdx(t) === -1 ? t : t.slice(0, annualLaneIdx(t));
  check('B5 OneHome annual 2400 not in-budget headline', !/OneHome[^.]*2400/.test(h5) && !h5.includes('5,062'), h5.slice(0, 260));
  check('B5 shortfall honesty leads', t.includes('مفيش باقة في الميزانية دي'), t.slice(0, 200));

  /* 6. Advisor: withinBudget is monthly-only; annuals flagged comparison */
  const adv = Adv.recommend(S, { need: 'home', customer: 'new', users: 4, profileId: 'video', hasLandline: 'yes', tech: 'vdsl', budget: 500, billing: 'any', calls: 'mid', familyLines: 1, gaming: false, tv: false, intl: false });
  const topPeriod = adv.top && adv.top.breakdown ? adv.top.breakdown.period_normalized : (adv.top && adv.top.p ? (adv.top.p.period || 'monthly') : null);
  check('B6 advisor top is monthly within budget', !!adv.top && adv.top.withinBudget === true && topPeriod === 'monthly', adv.top && (adv.top.p.name + ' period=' + topPeriod));
  const allItems = [].concat(adv.top ? [adv.top] : [], adv.alternatives || [], adv.overBudget || []);
  check('B6 no non-monthly item marked withinBudget', allItems.every(x => !x.withinBudget || (x.breakdown ? x.breakdown.period_normalized === 'monthly' : ((x.p.period || 'monthly') === 'monthly'))), allItems.map(x => x.p.id).join(','));

  console.log('\nBUDGET-POLICY: ' + pass + '/' + (pass + fail));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
