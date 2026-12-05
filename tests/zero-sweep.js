/* ZERO-ERROR package sweep — oracle-driven verification of every package question form.
   Run: node tests/zero-sweep.js [--json] [--only <substr>]
   Oracle = data/merged-v4.json via store helpers. Prints failures grouped by class. */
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

const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const money = v => S.fmtMoney(v);
const AI = s => String(s).replace(/[0-9]/g, c => '٠١٢٣٤٥٦٧٨٩'[+c]);
const N = s => String(s || '').toLowerCase().replace(/[ً-ٰٟ]/g, '').replace(/[إأآا]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/[٠-٩]/g, c => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(/[^a-z0-9؀-ۿ+ ]/g, ' ').replace(/\s+/g, ' ').trim();

let attempts = 0; const failures = []; const byClass = {};
function fail(cls, pkgId, q, why, txt) {
  failures.push({ cls, pkgId, q, why, txt: (txt || '').slice(0, 200) });
  byClass[cls] = (byClass[cls] || 0) + 1;
}
function ask(q, ctx) {
  attempts++;
  const t0 = Date.now();
  const r = Chat.answer(S, q, ctx || {});
  const dt = Date.now() - t0;
  if (dt > 1500) console.error('SLOW ' + dt + 'ms :: ' + q);
  return r;
}

/* allowed «ج/شهر» figures: every price/firstpay/annual-equiv/staff/matrix figure in data */
let allowed = new Set();
function buildAllowed(raw) {
  JSON.stringify(raw).replace(/:\s*(\d+\.\d{2})\b/g, (m, v) => { allowed.add(parseFloat(v)); return m; });
  S.getSystems(false).forEach(sys => S.visiblePackages(sys).forEach(p => {
    const pr = S.priceOf(p); if (pr != null) { allowed.add(pr); allowed.add(S.firstPayment(p)); allowed.add(S.twelveMonth(p)); }
    const ex = S.priceExclOf(p); if (ex != null) { allowed.add(ex); allowed.add(Math.round(ex * 1.14 * 100) / 100); }
    const eff = pr != null ? pr : (ex != null && sys.division !== 'Mobile' ? Math.round(ex * 1.14 * 100) / 100 : null);
    if (eff != null) {
      allowed.add(Math.round(((S.setupOf(p) || 0) + eff) * 100) / 100);
      const mult = p.period === 'annual' ? 1 : p.period === 'quarterly' ? 4 : p.period === 'once' ? 1 : 12;
      allowed.add(Math.round(((S.setupOf(p) || 0) + eff * mult) * 100) / 100);
      if (p.period === 'annual') allowed.add(Math.round(eff / 12 * 100) / 100);
    }
    if (p.period === 'annual' && pr != null) allowed.add(Math.round(pr / 12 * 100) / 100);
  }));
}
function invariants(cls, pkgId, q, r) {
  const txt = strip(r.html);
  if (/undefined|NaN|\[object/.test(txt)) fail('INVARIANT', pkgId, q, 'undefined/NaN', txt);
  if (txt.trim().length <= 3) fail('INVARIANT', pkgId, q, 'empty', txt);
  if (/PDF|All In One|ملف الشركة|صفحة \d|source_page|ص\d{2,3}\b/.test(txt)) fail('PROVENANCE', pkgId, q, 'provenance leak', txt);
  (txt.match(/([\d,]+\.\d{2}) ج\/شهر/g) || []).forEach(s => {
    const v = parseFloat(s.replace(/,/g, ''));
    let ok = false; allowed.forEach(a => { if (Math.abs(a - v) < 0.02) ok = true; });
    if (!ok) fail('INVENTED-PRICE', pkgId, q, 'figure ' + v + ' not in data', txt);
  });
  return txt;
}

function ctxIds(r) { return (r.ctx && r.ctx.lastPackages) || []; }
function identified(r, txt, p) { return ctxIds(r).includes(p.id) || txt.toLowerCase().includes(p.name.toLowerCase()); }
function headline(r, p) { return ctxIds(r)[0] === p.id; }

function minutesFigures(p) {
  const out = [];
  ['minutes_local_gov', 'minutes_we_mobile', 'minutes_other_mobile', 'minutes_local', 'minutes_gov', 'minutes_free', 'voice_minutes', 'local_minutes_and_sms', 'units', 'base_minutes_total', 'company_minutes', 'group_minutes', 'international_minutes'].forEach(k => { if (typeof p[k] === 'number') out.push(p[k]); });
  return out;
}
function mbOf(p) { return p.quota_mb != null ? p.quota_mb : (p.mobile_internet_mb != null ? p.mobile_internet_mb : null); }
function typoName(name) {
  const toks = name.split(/\s+/);
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (/^[A-Za-z]{4,}$/.test(t)) { toks[i] = t + t.slice(-1); return toks.join(' '); }
  }
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (/^[؀-ۿ]{4,}$/.test(t)) { toks[i] = t.slice(0, 2) + t.slice(3); return toks.join(' '); }
  }
  return null;
}
function gluedName(name) {
  const g = name.replace(/\s+(\d)/g, '$1');
  return g !== name ? g : null;
}

(async () => {
  await S.loadKnowledge();
  const raw = JSON.parse(dataTxt);
  buildAllowed(raw);
  const systems = S.getSystems(false);
  const all = [];
  systems.forEach(sys => S.visiblePackages(sys).forEach(p => all.push({ p, sys })));
  /* ambiguous name groups: same spoken name across systems («اكسترا 100» voice vs «Extra 100GB» data) —
     alias-folded tokens minus unit/filler words; the engine headlines one and shows the twin */
  const ambKey = nm => N(nm).split(/[^a-z0-9\u0600-\u06FF+]+/).filter(Boolean).map(t => t === 'اكسترا' ? 'extra' : t.replace(/^(\d+)(gb|mb)$/, '$1')).filter(t => ['gb', 'mb', 'we', 'monthly', 'ارضي', 'ardy'].indexOf(t) === -1).sort().join(' ');
  const byName = {};
  all.forEach(({ p }) => { const k = ambKey(p.name); (byName[k] = byName[k] || []).push(p.id); });
  const amb = new Set(Object.values(byName).filter(v => v.length > 1).flat());

  const ONLY = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7);
  const want = id => !ONLY || id.includes(ONLY);
  const RANGE = (process.argv.find(a => a.startsWith('--range=')) || '').slice(8);
  const [rFrom, rTo] = RANGE ? RANGE.split('-').map(Number) : [0, 1e9];
  const OUT = (process.argv.find(a => a.startsWith('--out=')) || '').slice(6);
  const PART = process.argv.includes('--partA') ? 'A' : process.argv.includes('--partBC') ? 'BC' : 'ALL';

  /* ============ A. EVERY package: question forms ============ */
  let pkgIdx = 0;
  for (const { p, sys } of all) {
    const myIdx = pkgIdx++;
    if (PART === 'BC') break;
    if (myIdx < rFrom || myIdx >= rTo) continue;
    if (!want(p.id)) continue;
    if (myIdx % 25 === 0) console.error('...pkg ' + myIdx + '/' + all.length + ' attempts=' + attempts + ' failures=' + failures.length + ' next=' + p.id);
    const pr = S.priceOf(p), ex = S.priceExclOf(p), gf = S.isGrandfather(p);
    const isDevice = p.period === 'once' || p.category === 'device';
    const derived = (pr == null && ex != null && sys.division !== 'Mobile') ? Math.round(ex * 1.14 * 100) / 100 : null;
    const effPrice = pr != null ? pr : derived;

    function checkPriceForm(form, q, r) {
      const txt = invariants('A', p.id, q, r);
      if (!identified(r, txt, p)) { fail('IDENTIFY', p.id, q, form + ': package not identified (ctx=' + JSON.stringify(ctxIds(r)) + ')', txt); return txt; }
      if (!amb.has(p.id) && ctxIds(r).length && !headline(r, p)) fail('HEADLINE', p.id, q, form + ': headline=' + ctxIds(r)[0], txt);
      if (effPrice != null) {
        if (!txt.includes(money(effPrice))) fail('PRICE', p.id, q, form + ': missing ' + money(effPrice), txt);
      } else if (ex != null) {
        /* mobile excl-only: excl figure must show, no fake incl headline */
        if (!txt.includes(money(ex))) fail('EXCL', p.id, q, form + ': excl ' + money(ex) + ' not shown', txt);
        if (/—\s*ج\/شهر|—\/شهر/.test(txt)) fail('EXCL', p.id, q, form + ': dash price headline', txt);
      } else {
        if (/(?<![\d,])0\.00 ج/.test(txt)) fail('UNPRICED', p.id, q, form + ': 0.00 figure shown', txt);
        if (!/غير مسجل|مش مسجل|لا يوجد سعر|بدون سعر|السعر غير/.test(txt)) fail('UNPRICED', p.id, q, form + ': no honest no-price wording', txt);
      }
      if (gf) {
        if (!/موقوفة|Grandfather|غير متاحة للاشتراك/.test(txt)) fail('GF-FRAME', p.id, q, form + ': no موقوفة framing', txt);
        if (!/البديل الحالي/.test(txt)) fail('GF-SUCCESSOR', p.id, q, form + ': no successor', txt);
      }
      if (isDevice && effPrice != null && !/مرة واحدة/.test(txt)) fail('DEVICE', p.id, q, form + ': not labeled one-time', txt);
      if (p.period === 'annual' && effPrice != null) {
        const me = Math.round(effPrice / 12 * 100) / 100;
        if (!txt.includes(money(me)) && !/\/سنة|سنوي/.test(txt)) fail('ANNUAL', p.id, q, form + ': no monthly-equivalent/annual label', txt);
      }
      return txt;
    }

    checkPriceForm('s3r', 'سعر ' + p.name, ask('سعر ' + p.name));
    checkPriceForm('bkam', p.name + ' بكام', ask(p.name + ' بكام'));
    checkPriceForm('s3rha', p.name + ' سعرها كام', ask(p.name + ' سعرها كام'));
    checkPriceForm('arabic-digits', 'سعر ' + AI(p.name), ask('سعر ' + AI(p.name)));
    const gl = gluedName(p.name); if (gl) checkPriceForm('glued', 'سعر ' + gl, ask('سعر ' + gl));
    const ty = typoName(p.name); if (ty) checkPriceForm('typo', 'سعر ' + ty, ask('سعر ' + ty));

    /* first payment */
    {
      const q = p.name + ' اول فاتورة كام'; const r = ask(q); const txt = invariants('A', p.id, q, r);
      if (!identified(r, txt, p)) fail('IDENTIFY', p.id, q, 'firstpay: not identified', txt);
      else if (effPrice != null) {
        const fp = Math.round(((S.setupOf(p) || 0) + effPrice) * 100) / 100;
        if (!txt.includes(money(fp))) fail('FIRSTPAY', p.id, q, 'missing first payment ' + money(fp), txt);
      } else if (/(?<![\d,])0\.00 ج/.test(txt)) fail('UNPRICED', p.id, q, 'firstpay: 0.00 figure', txt);
    }
    /* quota spec */
    const mb = mbOf(p), qGB = S.quotaGB(p);
    if (mb != null || qGB != null) {
      const q = p.name + (mb != null ? ' فيها كام ميجا' : ' فيها كام جيجا');
      const r = ask(q); const txt = invariants('A', p.id, q, r);
      if (!identified(r, txt, p)) fail('IDENTIFY', p.id, q, 'quota: not identified', txt);
      else if (mb != null) { if (!txt.includes(S.fmtNum(mb) + ' ميجا')) fail('QUOTA-MB', p.id, q, 'missing ' + S.fmtNum(mb) + ' ميجا', txt); }
      else if (!txt.includes(S.quotaLabel(p))) fail('QUOTA', p.id, q, 'missing quota label ' + S.quotaLabel(p), txt);
    }
    /* speed spec */
    if (p.speed_mbps) {
      const q = 'سرعة ' + p.name + ' كام'; const r = ask(q); const txt = invariants('A', p.id, q, r);
      if (!identified(r, txt, p)) fail('IDENTIFY', p.id, q, 'speed: not identified', txt);
      else if (!txt.includes(S.fmtNum(p.speed_mbps) + ' ميجا') && !txt.includes(p.speed_mbps + ' ميجا')) fail('SPEED', p.id, q, 'missing speed ' + p.speed_mbps, txt);
    }
    /* minutes spec */
    const mins = minutesFigures(p);
    if (mins.length) {
      const q = p.name + ' دقائقها كام'; const r = ask(q); const txt = invariants('A', p.id, q, r);
      if (!identified(r, txt, p)) fail('IDENTIFY', p.id, q, 'minutes: not identified', txt);
      else if (!mins.some(m => txt.includes(S.fmtNum(m)))) fail('MINUTES', p.id, q, 'none of minutes ' + mins.join('/') + ' shown', txt);
    }
    /* ctx-leak: unrelated question first */
    {
      const r0 = ask('سعر SUPER 100GB'); const q = 'سعر ' + p.name;
      const r = ask(q, r0.ctx || {}); const txt = invariants('A', p.id, q, r);
      if (!identified(r, txt, p)) fail('CTX-LEAK', p.id, q, 'after SUPER 100GB: not identified', txt);
      else if (!amb.has(p.id) && ctxIds(r).length && !headline(r, p)) fail('CTX-LEAK', p.id, q, 'after SUPER 100GB: headline=' + ctxIds(r)[0], txt);
      else if (effPrice != null && !txt.includes(money(effPrice))) fail('CTX-LEAK', p.id, q, 'after SUPER 100GB: missing ' + money(effPrice), txt);
    }
    /* anaphoric follow-ups */
    {
      const r1 = ask('سعر ' + p.name);
      /* ambiguous-name packages: the follow-up legitimately prices the headlined twin */
      const headP = amb.has(p.id) ? S.getPackage(((r1.ctx && r1.ctx.lastPackages) || [])[0]) : null;
      const headEff = headP ? S.priceOf(headP) : null;
      const q = 'واول فاتورة كام؟'; const r = ask(q, r1.ctx || {}); const txt = invariants('A', p.id, q, r);
      if (effPrice != null) {
        const fp = Math.round(((S.setupOf(p) || 0) + effPrice) * 100) / 100;
        const headFp = headEff != null ? Math.round(((S.setupOf(headP) || 0) + headEff) * 100) / 100 : null;
        if (!txt.includes(money(fp)) && !(headFp != null && txt.includes(money(headFp)))) fail('ANAPHORIC', p.id, q, 'after price of ' + p.id + ': missing firstpay ' + money(fp), txt);
      }
      const q2 = 'سعرها كام؟'; const r2 = ask(q2, r1.ctx || {}); const txt2 = invariants('A', p.id, q2, r2);
      if (effPrice != null && !txt2.includes(money(effPrice)) && !(headEff != null && txt2.includes(money(headEff)))) fail('ANAPHORIC', p.id, q2, 'after price of ' + p.id + ': missing ' + money(effPrice), txt2);
    }
  }

  /* ============ B. EVERY system: list / cheapest / biggest / fastest ============ */
  for (const sys of (PART === 'A' ? [] : systems)) {
    if (!want(sys.id)) continue;
    const vis = S.visiblePackages(sys);
    const priced = vis.filter(p => S.priceOf(p) != null);
    const gfSys = sys.availability === 'grandfather';
    /* list */
    {
      const q = 'باقات ' + sys.name_ar; const r = ask(q); const txt = invariants('B', sys.id, q, r);
      const shown = vis.filter(p => txt.includes(p.name)).length;
      const countM = txt.match(/(\d+) باقة/);
      if (vis.length && shown < Math.min(vis.length, 3) && !countM) fail('LIST', sys.id, q, 'list shows ' + shown + '/' + vis.length + ' packages, no count', txt);
      if (countM && +countM[1] !== vis.length && shown < vis.length) fail('LIST-COUNT', sys.id, q, 'count says ' + countM[1] + ' but system has ' + vis.length + ' (shown ' + shown + ')', txt);
      if (gfSys && !/موقوفة|Grandfather/.test(txt)) fail('GF-LIST', sys.id, q, 'GF system list without موقوفة framing', txt);
    }
    const sellable = priced.filter(p => p.category !== 'addon' && p.category !== 'device' && !/add-?on/i.test(p.name));
    if (sellable.length) {
      const cheap = sellable.slice().sort((a, b) => S.priceOf(a) - S.priceOf(b))[0];
      const q = 'ارخص باقة في ' + sys.name_ar; const r = ask(q); const txt = invariants('B', sys.id, q, r);
      if (sellable.every(p => S.priceOf(p) === 0)) { if (!/بدون رسوم|مجان/.test(txt)) fail('CHEAPEST', sys.id, q, 'free system not framed free', txt); }
      else {
        if (!txt.includes(cheap.name) || !txt.includes(money(S.priceOf(cheap)))) fail('CHEAPEST', sys.id, q, 'expected ' + cheap.id + ' ' + money(S.priceOf(cheap)), txt);
        if (gfSys && !/موقوفة|Grandfather|غير متاحة/.test(txt)) fail('GF-CHEAPEST', sys.id, q, 'GF cheapest without warning', txt);
      }
      const withQ = sellable.filter(p => S.quotaGB(p));
      if (withQ.length) {
        const mEq = p => p.period === 'annual' ? S.quotaGB(p) / 12 : S.quotaGB(p);
        const maxQ = Math.max.apply(null, withQ.map(mEq));
        const tops = withQ.filter(p => Math.abs(mEq(p) - maxQ) < 0.01);
        const q2 = 'اكبر باقة في ' + sys.name_ar; const r2 = ask(q2); const txt2 = invariants('B', sys.id, q2, r2);
        if (!tops.some(p => txt2.includes(p.name))) fail('BIGGEST', sys.id, q2, 'expected one of ' + tops.map(p => p.id).join(','), txt2);
      }
      const withS = sellable.filter(p => p.speed_mbps);
      if (withS.length) {
        const fast = withS.slice().sort((a, b) => b.speed_mbps - a.speed_mbps)[0];
        const q3 = 'اسرع باقة في ' + sys.name_ar; const r3 = ask(q3); const txt3 = invariants('B', sys.id, q3, r3);
        if (!txt3.includes(fast.name)) fail('FASTEST', sys.id, q3, 'expected ' + fast.id, txt3);
      }
    }
  }

  /* ============ C. Cross-package: quota / budget / twins / variants ============ */
  if (PART !== 'A') {
  const homePool = all.filter(({ p, sys }) => sys.division === 'FBB' && !S.isGrandfather(p) && p.category !== 'addon' && p.category !== 'device' && p.period === 'monthly' && S.priceOf(p) != null && S.quotaGB(p));
  for (const Nq of [50, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1500, 3000]) {
    const q = 'باقة بيت ' + Nq + ' جيجا بكام'; const r = ask(q); const txt = invariants('C', 'quota-home-' + Nq, q, r);
    const adequate = homePool.filter(({ p }) => S.quotaGB(p) >= Nq).sort((a, b) => S.priceOf(a.p) - S.priceOf(b.p));
    const hid = ctxIds(r)[0];
    const hp = hid ? all.find(x => x.p.id === hid) : null;
    if (!adequate.length) { if (!/مفيش|أقرب|أكبر/.test(txt)) fail('QUOTA-HOME', 'quota-home-' + Nq, q, 'no adequate exists but no honesty note', txt); continue; }
    if (!hp) { fail('QUOTA-HOME', 'quota-home-' + Nq, q, 'no headline ctx', txt); continue; }
    if (S.quotaGB(hp.p) < Nq) fail('QUOTA-HOME', 'quota-home-' + Nq, q, 'headline ' + hp.p.id + ' quota ' + S.quotaGB(hp.p) + ' < ' + Nq, txt);
    else if (Math.abs(S.priceOf(hp.p) - S.priceOf(adequate[0].p)) > 0.01) fail('QUOTA-HOME', 'quota-home-' + Nq, q, 'headline ' + hp.p.id + ' ' + S.priceOf(hp.p) + ' != cheapest adequate ' + adequate[0].p.id + ' ' + S.priceOf(adequate[0].p), txt);
  }
  const mobPool = all.filter(({ p, sys }) => sys.division === 'Mobile' && !S.isGrandfather(p) && p.category !== 'addon' && p.category !== 'device' && S.priceOf(p) != null && (S.quotaGB(p, 'mobile') || mbOf(p)));
  for (const Nq of [10, 20, 50, 100, 200, 300]) {
    const q = 'باقة موبايل ' + Nq + ' جيجا بكام'; const r = ask(q); const txt = invariants('C', 'quota-mob-' + Nq, q, r);
    const hid = ctxIds(r)[0]; const hp = hid ? all.find(x => x.p.id === hid) : null;
    if (!hp) { fail('QUOTA-MOB', 'quota-mob-' + Nq, q, 'no headline ctx', txt); continue; }
    const hq = S.quotaGB(hp.p, 'mobile');
    if (hq == null || hq < Nq) {
      if (!/أقصى|مفيش|مش هيغطي|أقرب|مش هتكفي|أكبر باقة/.test(txt)) fail('QUOTA-MOB', 'quota-mob-' + Nq, q, 'headline ' + hp.p.id + ' mobile-quota ' + hq + ' < ' + Nq + ' without honesty note', txt);
    }
  }
  /* budget edges around Space monthly price points */
  const spacePrices = [...new Set(homePool.filter(({ sys }) => sys.id === 'we-space').map(({ p }) => S.priceOf(p)))].sort((a, b) => a - b);
  for (const P of spacePrices.slice(0, 8)) {
    for (const B of [Math.floor(P) - 1, Math.ceil(P) + 1]) {
      if (B <= 0) continue;
      const q = 'ميزانيتي ' + B + ' عاوز نت بيت'; const r = ask(q); const txt = invariants('C', 'budget-' + B, q, r);
      const hid = ctxIds(r)[0]; const hp = hid ? all.find(x => x.p.id === hid) : null;
      if (!hp) { fail('BUDGET', 'budget-' + B, q, 'no headline ctx', txt); continue; }
      if (S.priceOf(hp.p) > B && !/فوق الميزانية|مش هتغطي|أقرب/.test(txt)) fail('BUDGET', 'budget-' + B, q, 'headline ' + hp.p.id + ' ' + S.priceOf(hp.p) + ' > budget ' + B + ' without honesty note', txt);
      if (S.priceOf(hp.p) > B) {
        const inB = homePool.filter(({ p }) => S.priceOf(p) <= B);
        if (inB.length && !inB.some(({ p }) => txt.includes(p.name))) fail('BUDGET', 'budget-' + B, q, 'over-budget headline but no in-budget option shown', txt);
      }
    }
  }
  /* twins + variants */
  const variantCases = [
    ['سعر جولد هوم 600', 'gold-home-600', ['751.86'], ['752.40']],
    ['سعر جولد ستاندالون 600', 'gold-standalone-600', ['752.40'], []],
    ['سعر اير 290 كارت', 'air-pre-290', ['414.28'], []],
    ['سعر اير 290 فاتورة', 'air-post-290', ['370.18'], []],
    ['سعر سبيس 250 سنوي', null, [], []],
    ['سعر ميجا 250', 'space-mega-250', ['672.60'], []],
    ['قارن بين SUPER 250 وMEGA 250', null, ['450.30', '672.60'], []],
    ['قارن بين MEGA 400 وSUPER 400', null, [], []],
  ];
  for (const [q, expectId, must, mustNot] of variantCases) {
    const r = ask(q); const txt = invariants('C', 'variant', q, r);
    if (expectId && !ctxIds(r).includes(expectId)) fail('VARIANT', expectId, q, 'ctx=' + JSON.stringify(ctxIds(r)), txt);
    must.forEach(m => { if (!txt.includes(m)) fail('VARIANT', expectId || q, q, 'missing ' + m, txt); });
    mustNot.forEach(m => { if (txt.includes(m)) fail('VARIANT', expectId || q, q, 'must not contain ' + m, txt); });
    if (q.includes('سنوي')) {
      const ann = all.find(({ p }) => p.period === 'annual' && S.quotaGB(p) / 12 === 250 && /super/i.test(p.name));
      if (ann && ctxIds(r)[0] !== ann.p.id) fail('VARIANT', ann.p.id, q, 'annual must headline, ctx=' + JSON.stringify(ctxIds(r)), txt);
      if (ann && !txt.includes(money(S.priceOf(ann.p)))) fail('VARIANT', ann.p.id, q, 'annual price ' + money(S.priceOf(ann.p)) + ' missing', txt);
    }
    if (q.includes('MEGA 400')) {
      const mg = all.find(({ p }) => /mega/i.test(p.name) && S.quotaGB(p) === 400 && p.period === 'monthly');
      const sp = all.find(({ p }) => /super/i.test(p.name) && S.quotaGB(p) === 400 && p.period === 'monthly');
      if (mg && !txt.includes(money(S.priceOf(mg.p)))) fail('VARIANT', mg.p.id, q, 'missing MEGA 400 price', txt);
      if (sp && !txt.includes(money(S.priceOf(sp.p)))) fail('VARIANT', sp.p.id, q, 'missing SUPER 400 price', txt);
    }
  }
  /* OneHome voice variants */
  for (const v of ['40', '50']) {
    const q = 'سعر وان هوم 250 صوت ' + v; const r = ask(q); const txt = invariants('C', 'voice' + v, q, r);
    const cand = all.filter(({ p }) => S.quotaGB(p) === 250 && p.period === 'monthly' && p.voice_variant === 'voice' + v);
    if (cand.length && !cand.some(({ p }) => txt.includes(money(S.priceOf(p))))) fail('VARIANT', 'voice' + v, q, 'expected one of ' + cand.map(c => c.p.id + ':' + S.priceOf(c.p)).join(','), txt);
  }

  }
  /* ============ report ============ */
  if (OUT) fs.writeFileSync(OUT, JSON.stringify({ attempts, failures }, null, 1));
  console.log('attempts:', attempts, 'failures:', failures.length);
  console.log('by class:', JSON.stringify(byClass));
  if (process.argv.includes('--json')) { console.log(JSON.stringify(failures, null, 1)); }
  else {
    const seen = {};
    failures.forEach(f => {
      const key = f.cls + '|' + f.why.split(':')[0];
      seen[key] = (seen[key] || 0) + 1;
      if (seen[key] <= 3) console.log('[' + f.cls + '] ' + f.pkgId + ' :: ' + f.q + ' :: ' + f.why + ' :: ' + f.txt.slice(0, 150));
    });
    console.log('--- distinct failure patterns:', Object.keys(seen).length);
    Object.entries(seen).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log(' ', v, k));
  }
  process.exit(failures.length ? 1 : 0);
})();
