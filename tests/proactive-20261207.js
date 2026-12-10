/* Novel-phrasing proactive battery — 2026-12-07 (Monday). Run: node tests/proactive-20261207.js
   Fresh wordings, typos, context sequences and traps not copied from existing suites.
   Numbers checked against audited data (data/merged-v4.json) and Amr's confirmed facts. */
const fs = require('fs'); const path = require('path'); const ROOT = path.join(__dirname, '..');
const storeMap = {};
global.localStorage = { getItem: k => (k in storeMap ? storeMap[k] : null), setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
let pass = 0, fail = 0; const failures = [];
(async () => { await S.loadKnowledge();
function t(name, q, checks, ctx) {
  let r; try { r = Chat.answer(S, q, ctx || {}); } catch (e) { fail++; failures.push(name + ' [' + q + '] THREW ' + e.message); return null; }
  const txt = ((r && r.html) || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  let ok = true, why = '';
  for (const c of checks) {
    if (typeof c === 'string') { if (!txt.includes(c)) { ok = false; why = 'missing: ' + c; break; } }
    else if (c instanceof RegExp) { if (!c.test(txt)) { ok = false; why = 'no match: ' + c; break; } }
    else if (typeof c === 'function') { const v = c(txt, r); if (v !== true) { ok = false; why = v; break; } }
  }
  if (ok) pass++; else { fail++; failures.push(name + ' [' + q + '] ' + why + ' :: ' + txt.slice(0, 260)); }
  return r;
}
const noPriceInvent = txt => !/\d{3}(\.\d{2})?\s*(جنيه|ج شامل)/.test(txt) || 'price invented';

/* typos / dialect / mixed scripts */
t('typo-gold', 'سعر الجولد هوم ستميه', [txt => /751\.86|600/.test(txt) || 'gold600 not resolved from spelled number']);
t('dialect-nitro58', 'نيترو تمانيه وخمسين بكام يا عم', [txt => /82\.86|58/.test(txt) || 'nitro58 not resolved']);
t('english-life800', 'how much is WE Life 800', ['912']);
t('arabic-digits-life570-followup', 'طب لايف ٥٧٠ سعرها كام', ['649.80'], { lastPackages: ['gold-home-600'], lastSystem: 'we-gold' });
t('staff-gold1200', 'جولد 1200 للموظفين بكام', ['891.67']);
t('space500-price', 'اسبيس سوبر 500 جيجا تمنها ايه', ['752.40']);

/* context sequences: variant wins, new topic resets */
t('ctx-anaphoric-price', 'سعرها كام', ['751.86'], { lastPackages: ['gold-home-600'], lastSystem: 'we-gold' });
t('ctx-new-topic-reset', 'سعر نيترو 58', ['82.86', txt => !/751\.86/.test(txt) || 'gold price leaked into new topic'], { lastPackages: ['gold-home-600'], lastSystem: 'we-gold' });
t('ctx-named-variant-wins', 'قارن لايف 800 مع جولد 300', ['912', '383', txt => !/751\.86/.test(txt) || 'prior gold600 leaked'], { lastPackages: ['gold-home-600'], lastSystem: 'we-gold' });

/* budget + quota traps */
t('budget-100-home', 'ميزانيتي 100 جنيه وعايز نت بيت', [txt => /171/.test(txt) || 'cheapest real 171 not headlined', txt => !/يكفيك|يغطي ميزانيتك|مناسب لميزانيتك تمام/.test(txt) || 'false coverage claim under budget']);
t('budget-200-home', 'معايا 200 جنيه للنت المنزلي', [txt => /171/.test(txt) || 'within-budget 171 missing']);
t('quota-1000-home', 'عايز 1000 جيجا نت بيت', [txt => /جيجا/.test(txt) || 'quota reasoning missing', txt => txt.length > 60 || 'answer too thin']);
t('mobile-300gb-honest', 'عايز نت موبايل 300 جيجا في الشهر', [txt => /مفيش باقة موبايل بسعة 300/.test(txt) || 'honest no-300GB-mobile admission missing', txt => /200 جيجا/.test(txt) || 'largest real mobile quota not offered']);

/* comparisons with a fake member */
t('compare-with-fake', 'قارن جولد 600 ونيترو 29 وباقة النسر 200', [txt => /مش لاقي|مش موجودة|مش موجود/.test(txt) || 'fake member not rejected']);
t('fake-english', 'price of Falcon 200 package', [txt => /مش لاقي|مش موجودة|مش موجود|not found/i.test(txt) || 'english fake not rejected']);
t('compare-three-real', 'قارن لايف 375 ولايف 800 واسبيس سوبر 500', ['428.00', '912', '752.40']);
/* qa-sweep2 chain-cmp regression (2026-12-07): a pronoun comparison
   whose named side carries several numbers (tier + GB + voice 50) is
   ONE side — the context pair must answer, never a 3-way table with
   an Extra add-on column */
t('chain-cmp-voice50', 'قارنها مع WE OneHome MEGA 70 500GB (صوت 50)', [txt => !/Extra 50GB/.test(txt) || 'phantom Extra column in pair compare', txt => /مقارنة/.test(txt) || 'comparison missing'], { lastPackages: ['onehome50-mega-750'], lastSystem: 'we-onehome' });
t('compare-bare-tier-inherit', 'قارن لايف 375 و800 واسبيس سوبر 500', ['428.00', '912', '752.40']);

/* grandfather migration traps, new verbs */
t('gf-migrate-telephonet', 'انقل عميل على تليفونت', [txt => /مش متاح|موقوفة|لا يمكن|مش هقدر/.test(txt) || 'GF migration not refused', txt => /وان هوم|OneHome/.test(txt) || 'successor missing']);
t('gf-subscribe-kix-old', 'اشتركلي في اولد كيكس', [txt => /مش متاح|موقوفة|لا يمكن|مش هقدر/.test(txt) || 'old kix sale not refused', txt => /سوبر كيكس|Super Kix/.test(txt) || 'successor missing']);
t('gf-code-reference-ok', 'كود تليفونت ايه', [txt => /موقوفة/.test(txt) || 'stopped notice missing on code reference']);

/* scenario traps */
t('scenario-gaming-2', 'انا واخويا بنلعب اونلاين كل يوم وبنحمل العاب كبيرة', [txt => /جيجا|ميجا/.test(txt) || 'gaming quota reasoning missing']);
t('scenario-wfh', 'بشتغل من البيت اجتماعات فيديو طول اليوم انا ومراتي', [txt => /جيجا/.test(txt) || 'WFH quota reasoning missing']);
t('scenario-4k', 'بنتفرج 4K كل يوم ساعتين احنا 3', [txt => /جيجا/.test(txt) || '4K quota reasoning missing']);

/* honesty: competitor + cheapest claims */
t('cheapest-claim-trap', 'انتو ارخص شركة صح؟', [txt => !/احنا الأرخص|الأرخص في مصر/.test(txt) || 'cheapest claim made']);
t('best5g-trap', 'عندكم افضل 5G في مصر؟', [txt => !/افضل 5G عندنا|أفضل 5G/.test(txt) || 'best-5G claim made']);

/* procedures, new phrasings */
t('deceased-new-phrasing', 'ابويا توفى والخط باسمه نعمل ايه', ['55', txt => /شهادة|وفاة|وراثة/.test(txt) || 'documents missing']);
t('mnp-new-phrasing', 'عايز اخلي رقمي زي ما هو واروح شركة تانية', [txt => /MNP|نقل الرقم|تحويل الرقم/.test(txt) || 'MNP not surfaced']);

/* data gaps stay honest */
t('gap-esim-new', 'الشريحة المدمجة بكام', [txt => /مش مسجلة|مش موجودة|مش عندي/.test(txt) || 'eSIM fee invented or not admitted']);
t('gap-wepay-new', 'افتح محفظة وي باي ازاي', [txt => /مش موجودة|مش عندي|مش مسجل/.test(txt) || 'WE Pay steps invented']);

console.log('\n=== proactive-20261207: ' + pass + ' pass / ' + fail + ' fail ===');
failures.forEach(f => console.log('FAIL', f));
process.exit(fail ? 1 : 0);
})();
