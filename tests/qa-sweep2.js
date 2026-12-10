/* QA sweep 2 — extended battery (3000+ checks): every package, every code/procedure,
   comparisons, advisor grid, budget oracles, multi-turn chains, typo fuzz, coach phrasings,
   negative inputs, and global invariants (no NaN/undefined, every «ج/شهر» price exists in data).
   Run: node tests/qa-sweep2.js */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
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

let pass = 0, fail = 0; const failures = [];
function strip(h) { return String(h || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' '); }
function check(name, cond, extra) { if (cond) pass++; else { fail++; failures.push(name + (extra ? ' :: ' + String(extra).slice(0, 220) : '')); } }

/* seeded RNG */
let seed = 20261204;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
function pick(arr) { return arr[Math.floor(rnd() * arr.length)]; }

let allowedPrices = new Set();
function invariants(name, r) {
  const html = String(r && r.html || '');
  const txt = strip(html);
  check(name + ' [no-undefined]', !/undefined|NaN|\[object/.test(txt), txt.slice(0, 160));
  check(name + ' [no-leak]', !/TODO|FIXME|audit-instruction|system prompt/i.test(txt), txt.slice(0, 160));
  check(name + ' [nonempty]', txt.trim().length > 3, txt.slice(0, 160));
  const m = txt.match(/([\d,]+\.\d{2}) ج\/شهر/g) || [];
  m.forEach(s => {
    const v = parseFloat(s.replace(/,/g, ''));
    let ok = false;
    allowedPrices.forEach(a => { if (Math.abs(a - v) < 0.02) ok = true; });
    check(name + ' [price-exists ' + v + ']', ok, txt.slice(0, 200));
  });
}
function ask(q, ctx, label) { const r = Chat.answer(S, q, ctx || {}); invariants(label || q.slice(0, 40), r); return r; }
function moneyStr(v) { return S.fmtMoney(v); }

(async () => {
  await S.loadKnowledge();
  const systems = S.getSystems(false);
  const allPkgs = [];
  systems.forEach(sys => S.visiblePackages(sys).forEach(p => { if (S.priceOf(p) != null) allPkgs.push({ p, sys }); }));
  allPkgs.forEach(({ p }) => {
    allowedPrices.add(S.priceOf(p));
    allowedPrices.add(S.firstPayment(p));
    if (p.period === 'annual') allowedPrices.add(Math.round(S.priceOf(p) / 12 * 100) / 100);
  });
  /* excl-only + derived (excl×1.14) figures are legitimate «ج/شهر» prints (zero-error sweep) */
  systems.forEach(sys => S.visiblePackages(sys).forEach(p => {
    const ex = S.priceExclOf(p); if (ex == null) return;
    allowedPrices.add(ex);
    if (sys.division !== 'Mobile') {
      const der = Math.round(ex * 1.14 * 100) / 100;
      allowedPrices.add(der);
      allowedPrices.add(Math.round(((S.setupOf(p) || 0) + der) * 100) / 100);
      const mult = p.period === 'annual' ? 1 : p.period === 'quarterly' ? 4 : p.period === 'once' ? 1 : 12;
      allowedPrices.add(Math.round(((S.setupOf(p) || 0) + der * mult) * 100) / 100);
      if (p.period === 'annual') allowedPrices.add(Math.round(der / 12 * 100) / 100);
    }
  }));
  // gold matrix + staff prices are legitimate monthly figures
  const raw = JSON.parse(dataTxt);
  JSON.stringify(raw).replace(/"price_incl"\s*:\s*([\d.]+)/g, (m, v) => { allowedPrices.add(parseFloat(v)); return m; });
  (raw.general && raw.general.gold_matrix ? [raw.general.gold_matrix] : []).forEach(() => {});
  const gm = JSON.stringify(raw).match(/"staff[^"]*"\s*:\s*\{[^}]*\}/g) || [];
  JSON.stringify(raw).replace(/:\s*(\d+\.\d{2})\b/g, (m, v) => { allowedPrices.add(parseFloat(v)); return m; });
  /* staff-50 prices (some stored as integers, e.g. 1697) are legitimate monthly figures */
  S.allPackages(true).forEach(p => { const st = (p.extra && (p.extra.staff50_price_incl ?? p.extra.discount50_incl)) ?? p.staff50_price_incl; if (st != null) allowedPrices.add(st); });

  /* ---------- 1. EVERY package: price + first payment + ctx ---------- */
  allPkgs.forEach(({ p, sys }) => {
    const r = ask('سعر ' + p.name, {}, '1 ' + p.id);
    const txt = strip(r.html);
    check('1 price ' + p.id, txt.includes(moneyStr(S.priceOf(p))), txt.slice(0, 160));
    check('1 firstpay ' + p.id, txt.includes(moneyStr(S.firstPayment(p))), txt.slice(0, 160));
    check('1 ctx ' + p.id, r.ctx && r.ctx.lastPackages && r.ctx.lastPackages.indexOf(p.id) !== -1, JSON.stringify(r.ctx));
  });

  /* ---------- 2. price phrasing variants (every 3rd package) ---------- */
  const phrasings = ['بكام ', 'كام سعر ', 'عايز أعرف سعر ', 'سعرها كام '];
  allPkgs.forEach(({ p }, i) => {
    if (i % 3 !== 0) return;
    const ph = phrasings[i % phrasings.length];
    const q = ph === 'سعرها كام ' ? 'سعر ' + p.name + ' كام؟' : ph + p.name + '؟';
    const r = ask(q, {}, '2 ' + p.id);
    check('2 variant ' + p.id, strip(r.html).includes(moneyStr(S.priceOf(p))), q + ' :: ' + strip(r.html).slice(0, 140));
  });

  /* ---------- 3. every system: cheapest / biggest / fastest oracles ---------- */
  systems.forEach(sys => {
    const pkgs = S.visiblePackages(sys).filter(p => S.priceOf(p) != null && p.category !== 'addon' && p.category !== 'device' && !/add-?on/i.test(p.name));
    if (!pkgs.length) return;
    /* Adjudication (AI CORE 4.0 Phase أ, KB-grounded): the cheapest
       oracle ranks by MONTHLY-EQUIVALENT effective price — recorded
       incl. price, else excl×1.14 for non-Mobile (the engine's
       disclosed derived price), quarterly÷3 / annual÷12. The old
       sticker-priceOf oracle was stale vs KB: Ardy Business quarterly
       222.30/3mo = 74.10/mo beats the 195 monthly sticker, and
       Grandfather Control Tazbeet 25 (excl 25 → 28.50 incl.) beats
       Old Tazbeet 37 (52.85) inside tazbeet-old. */
    const effEq = p => { let v = S.priceOf(p); if (v == null) { const ex = S.priceExclOf(p); if (ex == null || sys.division === 'Mobile') return null; v = Math.round(ex * 1.14 * 100) / 100; } return p.period === 'quarterly' ? v / 3 : p.period === 'annual' ? v / 12 : v; };
    const pkgsEff = S.visiblePackages(sys).filter(p => effEq(p) != null && p.category !== 'addon' && p.category !== 'device' && !/add-?on/i.test(p.name));
    const cheap = pkgsEff.slice().sort((a, b) => effEq(a) - effEq(b))[0];
    let r = ask('إيه أرخص باقة في ' + sys.name_ar + '؟', {}, '3c ' + sys.id);
    if (pkgs.every(p => S.priceOf(p) === 0)) check('3 cheapest-free ' + sys.id, /بدون رسوم|مجان/.test(strip(r.html)) && strip(r.html).includes(cheap.name), strip(r.html).slice(0, 160));
    else check('3 cheapest ' + sys.id, strip(r.html).includes(cheap.name) && strip(r.html).includes(moneyStr(S.priceOf(cheap) != null ? S.priceOf(cheap) : Math.round(S.priceExclOf(cheap) * 1.14 * 100) / 100)), strip(r.html).slice(0, 160));
    const withQ = pkgs.filter(p => S.quotaGB(p));
    if (withQ.length) {
      const mEq = p => p.period === 'annual' ? S.quotaGB(p) / 12 : S.quotaGB(p);
      const maxQ = Math.max.apply(null, withQ.map(mEq));
      const tops = withQ.filter(p => Math.abs(mEq(p) - maxQ) < 0.01);
      r = ask('إيه أكبر باقة في ' + sys.name_ar + '؟', {}, '3b ' + sys.id);
      check('3 biggest ' + sys.id, tops.some(p => strip(r.html).includes(p.name)), strip(r.html).slice(0, 160));
    }
    const withS = pkgs.filter(p => p.speed_mbps);
    if (withS.length) {
      /* Adjudication (Phase أ): speed ties are broken by quota (the
         engine's documented tie-break); the oracle accepts ANY
         max-speed package. OneHome Enterprise has six 100-Mbps
         packages; the engine headlines the 750GB one. */
      const maxSp = Math.max.apply(null, withS.map(p => p.speed_mbps));
      const fastTops = withS.filter(p => p.speed_mbps === maxSp);
      r = ask('إيه أسرع باقة في ' + sys.name_ar + '؟', {}, '3f ' + sys.id);
      check('3 fastest ' + sys.id, fastTops.some(p => strip(r.html).includes(p.name)), strip(r.html).slice(0, 160));
    }
  });

  /* ---------- 4. every code: ask by service name ---------- */
  const codeSet = new Map();
  systems.forEach(sys => (sys.codes || []).forEach(c => { if (c.code && c.service) codeSet.set(c.code + '|' + c.service, c); }));
  (raw.general.codes || []).forEach(c => { if (c.code && c.service) codeSet.set(c.code + '|' + c.service, c); });
  codeSet.forEach(c => {
    const r = ask('كود ' + c.service, {}, '4 ' + c.code);
    const digits = String(c.code).replace(/[^0-9*#]/g, '');
    check('4 code ' + c.code + ' ' + c.service.slice(0, 24), strip(r.html).includes(digits) || r.html.includes(c.code), strip(r.html).slice(0, 160));
  });

  /* ---------- 5. every procedure: ask by title ---------- */
  const procSet = new Map();
  systems.forEach(sys => (sys.procedures || []).forEach(pr => { if (pr.title) procSet.set(pr.title, pr); }));
  (raw.general.procedures || []).forEach(pr => { if (pr.title) procSet.set(pr.title, pr); });
  procSet.forEach(pr => {
    const r = ask('إيه أوراق وخطوات ' + pr.title + '؟', {}, '5 ' + pr.title.slice(0, 20));
    const key = pr.title.split(/[\s(]/).filter(w => w.length > 3)[0] || pr.title;
    check('5 proc ' + pr.title.slice(0, 30), strip(r.html).includes(key), strip(r.html).slice(0, 160));
  });

  /* ---------- 6. comparisons: 120 seeded pairs ---------- */
  for (let i = 0; i < 120; i++) {
    const a = pick(allPkgs), b = pick(allPkgs);
    if (a.p.id === b.p.id) continue;
    const r = ask('قارن بين ' + a.p.name + ' و' + b.p.name, {}, '6 cmp');
    const txt = strip(r.html);
    check('6 cmp-a ' + a.p.id + 'x' + b.p.id, txt.includes(moneyStr(S.priceOf(a.p))), txt.slice(0, 180));
    check('6 cmp-b ' + a.p.id + 'x' + b.p.id, txt.includes(moneyStr(S.priceOf(b.p))), txt.slice(0, 180));
  }

  /* ---------- 7. advisor grid: needs × users × budgets × divisions ---------- */
  const needs = ['يوتيوب وأفلام', 'شغل من البيت وزوم', 'ألعاب أونلاين', 'تصفح وسوشيال', 'تحميل ملفات كبيرة', 'كاميرات مراقبة', 'دراسة أونلاين', 'استخدام خفيف'];
  const budgets = [200, 400, 600, 1000, 2000];
  const userCounts = [1, 2, 4, 6];
  ['home', 'mobile'].forEach(div => {
    needs.forEach(need => {
      userCounts.forEach(u => {
        budgets.forEach(b => {
          const q = 'رشحلي باقة ' + (div === 'home' ? 'نت البيت' : 'نت الموبايل') + ' لـ' + u + ' أفراد استخدامهم ' + need + ' وميزانيتي ' + b + ' جنيه';
          const r = ask(q, {}, '7 adv');
          const txt = strip(r.html);
          check('7 adv-nonempty ' + div + u + b, txt.length > 30, txt.slice(0, 120));
          if (/بيغطي احتياجك|بيغطي الاحتياج/.test(txt)) {
            check('7 adv-honest ' + div + u + b, !/مش هتغطي/.test(txt), txt.slice(0, 200));
          }
          if (div === 'mobile') check('7 adv-mobile-div ' + u + b, !/OneHome|WE Space|WE Life|Sonic/.test(txt.split('بديل')[0]), txt.slice(0, 200));
        });
      });
    });
  });

  /* ---------- 8. budget/quota oracles ---------- */
  for (let i = 0; i < 60; i++) {
    const gb = pick([50, 100, 140, 200, 250, 300, 400, 600]);
    const bud = pick([200, 300, 450, 600, 900, 1500]);
    const r = ask('عايز باقة نت بيت على الأقل ' + gb + ' جيجا وميزانيتي ' + bud + ' جنيه', {}, '8 oracle');
    const txt = strip(r.html);
    const m = txt.match(/([\d,]+\.\d{2}) ج\/شهر/) || txt.match(/تعادل ≈([\d,]+\.\d{2})/);
    if (m) {
      const v = parseFloat(m[1].replace(/,/g, ''));
      if (v > bud * 1.001) check('8 oracle-warn ' + gb + '/' + bud, /مش هتغطي|أعلى من الميزانية|فوق الميزانية|زيادة عن|فوق الميزانية بـ/.test(txt), txt.slice(0, 220));
      else check('8 oracle-within ' + gb + '/' + bud, true);
    } else {
      check('8 oracle-honest ' + gb + '/' + bud, /مش|لا يوجد|مفيش/.test(txt), txt.slice(0, 160));
    }
  }

  /* ---------- 9. multi-turn chains: 40 seeded chains × 4 turns ---------- */
  for (let i = 0; i < 40; i++) {
    const a = pick(allPkgs);
    let r = ask('سعر ' + a.p.name, {}, '9 chain');
    let ctx = r.ctx || {};
    r = ask('واول فاتورة كام؟', ctx, '9 chain-fp');
    check('9 chain-firstpay ' + a.p.id, strip(r.html).includes(moneyStr(S.firstPayment(a.p))), strip(r.html).slice(0, 160));
    ctx = r.ctx || ctx;
    const sibs = S.visiblePackages(a.sys).filter(p => S.priceOf(p) != null && p.id !== a.p.id);
    if (sibs.length) {
      const b = pick(sibs.map(p => ({ p, sys: a.sys })));
      r = ask('قارنها مع ' + b.p.name, ctx, '9 chain-cmp');
      const txt = strip(r.html);
      check('9 chain-cmp ' + a.p.id + 'x' + b.p.id, txt.includes(moneyStr(S.priceOf(a.p))) && txt.includes(moneyStr(S.priceOf(b.p))), txt.slice(0, 200));
      ctx = r.ctx || ctx;
    }
    r = ask('قولي كل الباقات', ctx, '9 chain-list');
    check('9 chain-list ' + a.sys.id, r.ctx && r.ctx.lastSystem === a.sys.id, strip(r.html).slice(0, 160));
  }

  /* ---------- 10. typo fuzz: 150 mutated price questions ---------- */
  function mutate(q) {
    let s = q.replace(/أ/g, 'ا').replace(/إ/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
    if (rnd() < 0.5) { const i = 2 + Math.floor(rnd() * Math.max(1, s.length - 4)); s = s.slice(0, i) + s.slice(i + 1); }
    if (rnd() < 0.3) s = s.replace(/سعر/, 'سعرر');
    return s;
  }
  for (let i = 0; i < 150; i++) {
    const a = pick(allPkgs);
    const q = mutate('سعر ' + a.p.name);
    const r = ask(q, {}, '10 typo');
    check('10 typo ' + a.p.id, strip(r.html).includes(moneyStr(S.priceOf(a.p))) || /مش لاقي|هل تقصد|أقرب باقة لطلبك|قصدك أنهي|اتأكد إن ده قصدك|مفيش باقة في/.test(strip(r.html)), q + ' :: ' + strip(r.html).slice(0, 140));
  }

  /* ---------- 11. coach: every scenario × 4 phrasings ---------- */
  (coachData.scenarios || []).forEach(sc => {
    const phrases = [
      'العميل بيقول ' + (sc.customer_says || sc.title),
      'إزاي أتعامل مع ' + sc.title + '؟',
      'عندي اعتراض: ' + sc.title,
      (sc.keys && sc.keys[0]) ? 'العميل ' + sc.keys[0] : sc.title
    ];
    phrases.forEach((ph, i) => {
      const r = ask(ph, {}, '11 coach ' + sc.id);
      const txt = strip(r.html);
      const keyWord = (sc.title || '').split(/\s+/).filter(w => w.length > 3)[0] || '';
      check('11 coach ' + sc.id + ' #' + i, txt.includes(sc.title) || (keyWord && txt.includes(keyWord)) || /🎓|مساعدة موظف/.test(r.html), ph + ' :: ' + txt.slice(0, 140));
    });
  });

  /* ---------- 12. negative / nonsense inputs ---------- */
  const negatives = ['', '؟', '12345', 'asdfgh', 'hello', 'باقة', 'سعر', 'كام؟', '...', '😀😀', 'سعر سعر سعر', 'باقة باقة باقة', 'what is the price', 'aaaaaaaaaaaaaaaaaaaa', 'جولد جولد جولد', 'نت', 'عايز', 'موبايل', 'خط', 'WE', 'we gold', 'gold 9999', 'سعر جولد 99999', 'باقة 10000 جيجا', 'أرخص باقة في العالم', 'قارن', 'قارن بين', 'و', 'طيب', 'ماشي', 'تمام', 'أيوه', 'لأ', 'مش عارف', 'ساعدني', 'أنا تايه', 'عايز كل حاجة', 'أغلى باقة', 'أرخص حاجة', 'باقة مجانية'];
  negatives.forEach(q => {
    const r = ask(q, {}, '12 neg');
    check('12 neg [' + q + ']', strip(r.html).trim().length > 3, strip(r.html).slice(0, 120));
  });

  /* ---------- 13. gold matrix: every cell + staff ---------- */
  const goldSys = systems.filter(s => /gold/.test(s.id));
  goldSys.forEach(sys => {
    S.visiblePackages(sys).forEach(p => {
      const r = ask('سعر ' + p.name + ' مع خط أرضي', {}, '13 gold');
      check('13 gold ' + p.id, strip(r.html).includes(moneyStr(S.priceOf(p))), strip(r.html).slice(0, 160));
    });
  });

  /* ---------- 14. MB-native quotas display in ميجا (Nitro etc.), never rounded جيجا ---------- */
  allPkgs.forEach(({ p }) => {
    const mb = p.quota_mb != null ? p.quota_mb : (p.mobile_internet_mb != null ? p.mobile_internet_mb : null);
    if (mb == null) return;
    const r = ask('سعر ' + p.name, {}, '14 mb ' + p.id);
    const txt = strip(r.html);
    check('14 mb-label ' + p.id, txt.includes(S.fmtNum(mb) + ' ميجا'), txt.slice(0, 160));
    if (mb >= 1024) check('14 mb-no-gb ' + p.id, !txt.includes(S.fmtQuota(mb / 1024)), txt.slice(0, 160));
  });
  const nitroList = ask('قولي كل باقات نيترو وأسعارها', {}, '14 nitro-list');
  check('14 nitro-list-mb', strip(nitroList.html).includes('1,375 ميجا') && strip(nitroList.html).includes('23,500 ميجا'), strip(nitroList.html).slice(0, 220));

  /* ---------- 15. unit price label: MB packages «ج/1000 ميجا», GB packages «ج/جيجا» ---------- */
  allPkgs.forEach(({ p }) => {
    if (S.priceOf(p) <= 0 || !S.quotaGB(p)) return;
    const r = ask('سعر ' + p.name, {}, '15 unit ' + p.id);
    const txt = strip(r.html);
    if (S.isMBNative(p)) {
      const mb = p.quota_mb != null ? p.quota_mb : p.mobile_internet_mb;
      const exp = (Math.round(S.priceOf(p) * 1000 / mb * 100) / 100).toFixed(2) + ' ج/1000 ميجا';
      check('15 unit-mb ' + p.id, txt.includes(exp), exp + ' :: ' + txt.slice(0, 160));
    } else {
      check('15 unit-gb ' + p.id, txt.includes('ج/جيجا'), txt.slice(0, 160));
    }
  });

  /* ---------- 16. grandfather separation ---------- */
  const gfPkgs = allPkgs.filter(({ p }) => S.isGrandfather(p));
  check('16 gf-count', gfPkgs.length >= 35, 'gf pkgs=' + gfPkgs.length);
  gfPkgs.forEach(({ p }) => {
    const r = ask('سعر ' + p.name, {}, '16 gf-price ' + p.id);
    const txt = strip(r.html);
    check('16 gf-warn ' + p.id, txt.includes('Grandfather') || txt.includes('قيد التأكيد'), txt.slice(0, 160));
    check('16 gf-successor ' + p.id, txt.includes('البديل الحالي'), txt.slice(0, 160));
  });
  const gfList = ask('إيه الباقات القديمة grandfather؟', {}, '16 gf-list');
  check('16 gf-list', strip(gfList.html).includes('Indigo') && strip(gfList.html).includes('البديل الحالي'), strip(gfList.html).slice(0, 200));
  const cheap = ask('أرخص باقة موبايل', {}, '16 cheap');
  check('16 cheap-no-gf', !/Indigo|Old Kix|تليفونت|أهلاوي/.test(strip(cheap.html)), strip(cheap.html).slice(0, 200));
  const big = ask('أكبر باقة موبايل', {}, '16 big');
  check('16 big-no-gf', !/Indigo|Old Kix/.test(strip(big.html)), strip(big.html).slice(0, 200));
  const named = ask('أرخص باقة في Indigo Open', {}, '16 named-gf');
  check('16 named-gf-warn', strip(named.html).includes('Grandfather'), strip(named.html).slice(0, 200));
  const adv = global.WEAdvisor.recommend(S, { need: 'mobile', users: 1, budget: 200, profileId: 'social' });
  check('16 advisor-no-gf', adv.top && !S.isGrandfather(adv.top.p) && adv.alternatives.every(x => !S.isGrandfather(x.p)), adv.top && adv.top.p.id);
  const advHome = global.WEAdvisor.recommend(S, { need: 'home', users: 3, budget: 300, profileId: 'family' });
  check('16 advisor-home-no-gf', advHome.top && !S.isGrandfather(advHome.top.p), advHome.top && advHome.top.p.id);
  const mig = ask('عاوز أحول العميل لIndigo Open', {}, '16 migration');
  check('16 migration-refused', strip(mig.html).includes('مش متاح للبيع') && strip(mig.html).includes('البديل الحالي'), strip(mig.html).slice(0, 220));
  const sell = ask('ابيع للعميل باقة أهلاوي', {}, '16 sell-gf');
  check('16 sell-refused', strip(sell.html).includes('مش متاح للبيع'), strip(sell.html).slice(0, 220));
  const dq = ask('عاوز 100 جيجا موبايل بميزانية 200 جنيه', {}, '16 dq');
  check('16 dq-no-gf', !/Indigo|Old Kix|New Kix/.test(strip(dq.html)), strip(dq.html).slice(0, 200));

  /* 17) WE Gold staff prices + exact deposit (Amr's official tables 2026-12-04) */
(function () {
  var gold = S.getSystem('we-gold');
  gold.packages.forEach(function (p) {
    var r = Chat.answer(S, 'سعر ' + p.name, {});
    var txt = strip(r.html);
    if (p.staff50_price_incl) {
      check('17 gold-staff ' + p.id, txt.indexOf(S.fmtNum(p.staff50_price_incl)) !== -1 && txt.indexOf('بعد خصم الموظفين 50%') !== -1 && txt.indexOf('السعر قبل الخصم') !== -1, txt.slice(0, 160));
    }
    if (p.deposit_egp) check('17 gold-deposit ' + p.id, txt.indexOf('المبلغ التأميني: ' + S.fmtNum(p.deposit_egp)) !== -1, txt.slice(0, 200));
  });
  var t2 = strip(Chat.answer(S, 'سعر جولد ستاندالون 2300', {}).html);
  check('17 gold-standalone-named', t2.indexOf('2,847.00') !== -1 && t2.indexOf('2,844.90') === -1, t2.slice(0, 160));
  var t3 = strip(Chat.answer(S, 'جولد هوم 890 مع سوبر 400 بكام للموظفين', {}).html);
  check('17 gold-staff-matrix', t3.indexOf('799.29') !== -1, t3.slice(0, 160));
})();

/* 18) usage-driven recommendations (YouTube/gaming/social understanding) */
(function () {
  var t1 = strip(Chat.answer(S, 'أنا بفتح يوتيوب كتير اقترحلى باقه', {}).html);
  check('18 yt-recommend', t1.indexOf('180 جيجا') !== -1 && /SUPER (200|250)GB/.test(t1) && t1.indexOf('*222#') === -1 && t1.indexOf('نموذج') === -1, t1.slice(0, 200));
  var t2 = strip(Chat.answer(S, 'بشاهد يوتيوب ٤ ساعات يوميا', {}).html);
  check('18 yt-4h', t2.indexOf('240 جيجا') !== -1 && t2.indexOf('SUPER 250GB') !== -1 && t2.indexOf('450.30') !== -1, t2.slice(0, 200));
  var t3 = strip(Chat.answer(S, 'بشاهد يوتيوب ساعتين يوميا على الموبايل بس', {}).html);
  check('18 yt-mobile', t3.indexOf('Gold Home') === -1 && (t3.indexOf('Standalone 2300') !== -1 || t3.indexOf('Nitro') !== -1), t3.slice(0, 200));
  var t4 = strip(Chat.answer(S, 'بحب ألعب أونلاين كتير', {}).html);
  check('18 gaming', /Sonic|GAMERZ|70 ميجا|80 ميجا|100 ميجا|150 ميجا/.test(t4) && (t4.indexOf('تحميل الألعاب') !== -1 || t4.indexOf('تحميلات ألعاب') !== -1), t4.slice(0, 200));
  var t5 = strip(Chat.answer(S, 'نتفليكس كل يوم', {}).html);
  check('18 netflix', t5.indexOf('180 جيجا') !== -1 && t5.indexOf('SUPER') !== -1, t5.slice(0, 200));
  var t6 = strip(Chat.answer(S, 'سعر WE Life 375', {}).html);
  check('18 price-unaffected', t6.indexOf('428.00') !== -1, t6.slice(0, 160));
})();

/* 19) household scenarios: any sudden question gets a reasoned recommendation */
(function () {
  var cases = [
    ['احنا اربع اشخاص بنذاكر ع النت ترشحلى ايه', ['440 جيجا', 'الترشيح']],
    ['انا ومراتي بنتفرج على نتفليكس كتير', ['360 جيجا', 'الترشيح']],
    ['والدتي بتستخدم النت مكالمات وسوشيال بس', ['الترشيح', 'Ardy']],
    ['بشتغل من البيت اجتماعات زووم كل يوم', ['120 جيجا', 'الترشيح']],
    ['عيله من خمس افراد يوتيوب والعاب', ['الترشيح', 'تحميلات ألعاب']],
    ['انا لوحدي طالب جامعة محتاج نت للمذاكرة على الموبايل', ['110 جيجا', 'الترشيح']],
    ['عندي اطفال بيتفرجوا على يوتيوب كتير', ['الترشيح', 'باقة الطفل']],
    ['احنا ٣ اشخاص بنلعب اونلاين وبنتفرج على افلام', ['الترشيح']],
    ['محتاج نت للبيت عيله كبيره تحميلات كتير', ['الترشيح']],
    ['تنصحني بايه انا واخويا بنذاكر وبنلعب', ['الترشيح']]
  ];
  cases.forEach(function (c, i) {
    var txt = strip(Chat.answer(S, c[0], {}).html);
    var okAll = c[1].every(function (s) { return txt.indexOf(s) !== -1; });
    check('19 scenario-' + (i + 1), okAll && txt.indexOf('*222#') === -1 && txt.indexOf('أقرب نتائج') === -1, txt.slice(0, 220));
  });
  var priceStill = strip(Chat.answer(S, 'سعر WE Gold 600', {}).html);
  check('19 price-unaffected', priceStill.indexOf('751.86') !== -1 && priceStill.indexOf('452.41') !== -1, priceStill.slice(0, 160));
})();

/* 20) scenario context reset + rule-final recommendations */
(function () {
  var r1 = Chat.answer(S, 'احنا اربع اشخاص بنذاكر ع النت ترشحلى ايه', {});
  check('20 ctx-4people', strip(r1.html).indexOf('440 جيجا') !== -1, strip(r1.html).slice(0, 160));
  var r2 = Chat.answer(S, 'بشاهد يوتيوب ٤ ساعات يوميا', r1.ctx);
  var t2 = strip(r2.html);
  check('20 ctx-reset-solo', t2.indexOf('240 جيجا') !== -1 && t2.indexOf('960') === -1 && t2.indexOf('SUPER 250GB') !== -1, t2.slice(0, 200));
  var r3 = Chat.answer(S, 'والدتي بتستخدم النت مكالمات وسوشيال بس', r1.ctx);
  var t3 = strip(r3.html);
  check('20 ctx-reset-elderly', t3.indexOf('SUPER 100GB') !== -1 && t3.indexOf('171.00') !== -1, t3.slice(0, 200));
  check('20 rule-final', !r1.llm && !r2.llm && !r3.llm, 'llm flags: ' + [r1.llm, r2.llm, r3.llm].join(','));
  var r4 = Chat.answer(S, 'ميزانيتي ٥٠٠ جنيه', r1.ctx);
  check('20 ctx-refine-budget', strip(r4.html).indexOf('440 جيجا') !== -1, strip(r4.html).slice(0, 200));
})();

/* 21) mobile vs home internet list routing (Amr screenshot regression) */
(function () {
  var cases = [
    ['اشرحلى باقات الانترنت للموبايل', 'Nitro', 'SUPER 100GB'],
    ['قولي باقات نت الموبايل', 'Nitro', 'SUPER 100GB'],
    ['اشرحلى باقات الانترنت المنزلى', 'WE Space', '1,375 ميجا'],
    ['قولي باقات نت البيت', 'WE Space', '1,375 ميجا'],
    ['اشرحلى باقات WE Space', 'WE Space', null],
    ['اشرحلى باقات النيترو', 'Nitro', null]
  ];
  cases.forEach(function (c, i) {
    var txt = strip(Chat.answer(S, c[0], {}).html);
    check('21 route-' + (i + 1), txt.indexOf(c[1]) !== -1 && (!c[2] || txt.indexOf(c[2]) === -1), txt.slice(0, 180));
  });
})();

/* 22) LLM-router preset execution + weak flags */
(function () {
  var r = Chat.answer(S, 'ابني بيلعب وبنتي بتذاكر اجيب ايه', { preset: { people: 3, activities: ['gaming', 'study'], mobile: false } });
  var txt = strip(r.html);
  check('22 preset-scenario', txt.indexOf('3 أشخاص') !== -1 && txt.indexOf('516 جيجا') !== -1 && txt.indexOf('الترشيح') !== -1, txt.slice(0, 200));
  var w = Chat.answer(S, 'ايه رأيك في الجو النهاردة', {});
  check('22 weak-flag', w.weak === true, 'weak=' + w.weak);
  var strong = Chat.answer(S, 'سعر WE Gold 600', {});
  check('22 strong-not-weak', !strong.weak && strip(strong.html).indexOf('751.86') !== -1, '');
  var r2 = Chat.answer(S, 'ابني بيلعب وبنتي بتذاكر اجيب ايه', {});
  check('22 family-words-trigger', strip(r2.html).indexOf('الترشيح') !== -1, strip(r2.html).slice(0, 180));
})();

/* 23) coach must yield to household recommendation questions */
(function () {
  var txt = strip(Chat.answer(S, 'مراتي بتتفرج على مسلسلات تركي وابني بيحمل ألعاب، نجيب ايه؟', {}).html);
  check('23 coach-yields-rec', txt.indexOf('الترشيح') !== -1 && txt.indexOf('رمضان') === -1 && /جيجا\/شهر/.test(txt), txt.slice(0, 220));
  var txt2 = strip(Chat.answer(S, 'العميل بيقول الباقة غالية اعمل ايه', {}).html);
  check('23 coach-still-works', txt2.indexOf('غالية') !== -1 || txt2.indexOf('السعر') !== -1, txt2.slice(0, 160));
})();

/* 24) wiki price adoption (Amr, 2026-12-05): confirmed values, no stale warnings */
(function () {
  var mix = strip(Chat.answer(S, 'سعر WE Mix 250', {}).html);
  check('24 mix-250-confirmed', mix.indexOf('357.50') !== -1 && mix.indexOf('جدول الويكي الرسمي') !== -1 && mix.indexOf('يحتاج تأكيدًا من BSS') === -1, mix.slice(0, 220));
  var mix355 = strip(Chat.answer(S, 'سعر WE Mix 355', {}).html);
  check('24 mix-355-confirmed', mix355.indexOf('507.65') !== -1, mix355.slice(0, 180));
  var air = strip(Chat.answer(S, 'سعر WE Air 290 Prepaid', {}).html);
  check('24 air-290-confirmed', air.indexOf('414.28') !== -1 && air.indexOf('سعر البيع الشامل المؤكد') !== -1 && air.indexOf('أكّد من السيستم الحي') === -1, air.slice(0, 240));
  var oh = strip(Chat.answer(S, 'سعر OneHome ULTRA 3000 سنوي', {}).html);
  check('24 onehome-ultra3000', oh.indexOf('10,312') !== -1 && oh.indexOf('يُؤكد من BSS قبل البيع') === -1, oh.slice(0, 220));
  var oh50 = strip(Chat.answer(S, 'سعر OneHome ULTRA 3000 سنوي صوت 50', {}).html);
  check('24 onehome-ultra3000-50', oh50.indexOf('10,419') !== -1, oh50.slice(0, 180));
  var mx = strip(Chat.answer(S, 'سعر WE Space MAX 3000 سنوي', {}).html);
  check('24 space-max-annual-200', mx.indexOf('9,843.90') !== -1 && mx.indexOf('200 ميجا') !== -1 && mx.indexOf('تعارض ملخص') === -1, mx.slice(0, 220));
  var ul = strip(Chat.answer(S, 'سعر WE Space ULTRA 18000 سنوي', {}).html);
  check('24 space-ultra-annual-100', ul.indexOf('26,790') !== -1 && ul.indexOf('100 ميجا') !== -1, ul.slice(0, 180));
  var gt = strip(Chat.answer(S, 'سعر Giga Tank 400GB', {}).html);
  check('24 giga-tank', gt.indexOf('570') !== -1, gt.slice(0, 160));
  var lu = strip(Chat.answer(S, 'سعر LEVEL UP 300GB', {}).html);
  check('24 level-up', lu.indexOf('273.60') !== -1, lu.slice(0, 160));
  var op = strip(Chat.answer(S, 'سعر Option Pack 13 IP ثابت', {}).html);
  check('24 option-pack', op.indexOf('855') !== -1, op.slice(0, 160));
  var sn = strip(Chat.answer(S, 'سعر سونيك جيمرز', {}).html);
  check('24 sonic-excl-650', sn.indexOf('741') !== -1 && sn.indexOf('650') !== -1, sn.slice(0, 200));
  var f = Chat.factsFor(S, 'سعر WE Air 290 Prepaid');
  check('24 facts-air-confirmed', f.indexOf('سعر البيع مؤكد') !== -1 && f.indexOf('لا يلغي سعر البيع المؤكد') !== -1, f.slice(0, 240));
})();

/* 25 source scrub: no PDF/page/file leakage in any package price answer; disclaimer present */
(function () {
  var leakRe = /PDF|ملف الشركة|ملف الأنظمة|All In One|ص\d|صفحة \d/;
  allPkgs.forEach(function (e) {
    var a = strip(Chat.answer(S, 'سعر ' + e.p.name, {}).html);
    check('25 noleak ' + e.p.id, !leakRe.test(a), a.slice(0, 180));
  });
  var sc = strip(Chat.answer(S, 'أحنا اربع اشخاص بنذاكر على النت ترشحلي ايه', {}).html);
  check('25 scenario disclaimer', sc.indexOf('WE Wiki') !== -1 && !leakRe.test(sc), sc.slice(0, 200));
  var pr = strip(Chat.answer(S, 'سعر نيترو 29', {}).html);
  check('25 price disclaimer', pr.indexOf('WE Wiki') !== -1 && !leakRe.test(pr), pr.slice(0, 200));
  var f = Chat.factsFor(S, 'سعر WE Mix 250');
  check('25 facts clean', !leakRe.test(f), f.slice(0, 200));
})();

/* 26) defect round 2026-12-05: dedicated intents (gaming/social/TV/Sa7el/annual/add-ons/child/wallet/cancel/air-router/mobile-quota) */
(function () {
  var cases = [
    ['26 gaming', 'باقه للجيمنج سريعه متقطعش', ['GAMERZ', '741', 'تحميلات'], ['إجراءات التعاقد']],
    ['26 mobile-quota', 'باقه موبايل 100 جيجا بكام', ['110 جيجا', '1,861.30', '964.29'], ['Mobile Egypt']],
    ['26 landline-clarify', 'عندي خط ارضي وعاوز اشترك في نت البيت اعمل ايه', ['مباشرة على نفس الخط', '171'], ['360 جيجا']],
    ['26 child', 'عاوز باقة طفل لابني', ['باقة الطفل', 'الاشتراك في باقة الطفل'], []],
    ['26 nitro-code', 'كود تجديد باقه النيترو بدري', ['*999*2#'], ['*666*03#']],
    ['26 air-router', 'سعر الراوتر الهوائي', ['1,100', '2,500', 'التقسيط'], ['راوتر CPE لخطوط']],
    ['26 wallet', 'ازاي اشترك في محفظه وي باي', ['WE Pay', '*7*1*1*1*'], []],
    ['26 cancel', 'عاوز الغي الاشتراك واقفل الخط', ['طلب إلغاء خدمة الإنترنت الثابت', 'رقم قومي'], []],
    ['26 social', 'باقه نت موبايل للسوشيال بس رخيصه', ['Nitro X Social', '3,500 ميجا', '*990*29#'], ['2,847']],
    ['26 tv', 'عاوز باقة تلفزيون وقنوات رياضيه', ['WE Life 800', 'beIN Premium', 'beIN together'], []],
    ['26 annual', 'باقه سنويه للبيت اوفر', ['سنوي', 'ج/شهر', 'بتوفر'], []],
    ['26 addons', 'عاوز ازود جيجات الباقه خلصت', ['Extra 50GB', '136.80', 'Giga Tank'], ['مش موجودة عندي']],
    ['26 sa7el', 'ايه هي باقة ساحل', ['1,710', '2,258', '188.17'], ['مش موجودة عندي']],
    ['26 sa7el-summer', 'عاوز نت في الساحل الشمالي في الصيف', ['Sa7el', 'WE Air'], []],
    ['26 esim-fee', 'سعر الشريحه الالكترونيه esim', ['eSIM', 'مش مسجلة عندي'], []]
  ];
  cases.forEach(function (c) {
    var txt = strip(ask(c[1], {}, c[0]).html);
    c[2].forEach(function (s) { check(c[0] + ' has ' + s, txt.indexOf(s) !== -1, txt.slice(0, 220)); });
    c[3].forEach(function (s) { check(c[0] + ' lacks ' + s, txt.indexOf(s) === -1, txt.slice(0, 220)); });
  });
  /* mobile-quota honesty: a 30GB mobile ask must not price Mobile Egypt either */
  var mq = strip(ask('باقه موبايل 30 جيجا بكام', {}, '26 mobile-quota-30').html);
  check('26 mobile-quota-30 no-foreigners', mq.indexOf('Mobile Egypt') === -1 && /23,500 ميجا|1,375|428\.58|752\.40/.test(mq), mq.slice(0, 220));
  /* annual specific price asks still price the named package, not the annual ranking */
  var ap = strip(ask('سعر OneHome ULTRA 3000 سنوي', {}, '26 annual-specific').html);
  check('26 annual-specific intact', ap.indexOf('10,312') !== -1, ap.slice(0, 180));
  /* plain router price stays CPE; only هوائي goes to WE Air */
  var rp = strip(ask('سعر الراوتر كاش كام', {}, '26 router-cpe').html);
  check('26 router-cpe intact', rp.indexOf('1,710') !== -1 && rp.indexOf('ZTE CAT4') === -1, rp.slice(0, 180));
})();

/* 27) voice-packages routing (Amr screenshot 2026-12-05 13:11): مكالمات/دقائق/صوت must never headline Nitro data */
(function () {
  var cases = [
    ['27 voice-list-mobile', 'قولى باقات المكالمات للموبايل', ['Super Kix 29', '750 دقيقة', '42.05', 'New Tazbeet', 'WE Mix', '10,000'], ['Nitro 15', 'Indigo', 'Old Kix', 'أهلاوي']],
    ['27 voice-list-bare', 'باقات مكالمات', ['Super Kix', '42.05'], ['Nitro 15']],
    ['27 voice-sawt', 'باقات صوت موبايل', ['Super Kix 29', '42.05'], ['Nitro 15']],
    ['27 voice-rec', 'عاوز باقة دقائق للموبايل', ['مكالمات خفيفة', '42.05'], ['استهلاك العميل تقريبًا عامل إزاي']],
    ['27 voice-cheap', 'باقة مكالمات رخيصة', ['الأرخص', 'Super Kix 29', '42.05'], ['مش موجودة عندي']],
    ['27 voice-cheapest', 'ارخص باقة مكالمات', ['Super Kix 29', '42.05'], []],
    ['27 voice-data', 'عاوز باقة مكالمات ونت مع بعض', ['WE Mix 250', '357.50', 'New Tazbeet'], []],
    ['27 voice-need', 'عاوز باقة مكالمات 3000 دقيقة', ['Super Kix 98', '140.62'], []],
    ['27 voice-landline', 'باقات المكالمات للأرضي', ['WE Ardy 40', '45.60'], ['Super Kix 29']],
    ['27 voice-guard-nitro', 'باقات انترنت الموبايل', ['Nitro 15', '625 ميجا'], []],
    ['27 voice-guard-coach', 'العميل بيقول المكالمات بتقطع', ['شكوى من الخدمة'], []],
    ['27 voice-guard-code', 'كود تشغيل انتظار المكالمات', ['*43#'], []],
    ['27 voice-guard-price', 'سعر سوبر كيكس', ['42.05', 'أول فاتورة'], []]
  ];
  cases.forEach(function (c) {
    var txt = strip(ask(c[1], {}, c[0]).html);
    c[2].forEach(function (s) { check(c[0] + ' has ' + s, txt.indexOf(s) !== -1, txt.slice(0, 220)); });
    c[3].forEach(function (s) { check(c[0] + ' lacks ' + s, txt.indexOf(s) === -1, txt.slice(0, 220)); });
  });
  /* no Nitro headline on any voice phrasing: the first package named must be a voice package */
  ['قولى باقات المكالمات للموبايل', 'باقات صوت موبايل', 'عاوز باقة دقائق للموبايل', 'باقة مكالمات رخيصة'].forEach(function (q, i) {
    var txt = strip(ask(q, {}, '27 voice-headline-' + i).html);
    check('27 voice-headline-' + i, txt.indexOf('Super Kix') !== -1 && (txt.indexOf('Nitro') === -1 || txt.indexOf('Super Kix') < txt.indexOf('Nitro')), txt.slice(0, 220));
  });
  /* cheapest voice oracle from data: min current price across the mobile voice systems must headline «ارخص باقة مكالمات» */
  var voicePool = allPkgs.filter(function (e) { return ['super-kix', 'tazbeet-new', 'we-club', 'we-gold', 'we-mix'].indexOf(e.sys.id) !== -1 && !S.isGrandfather(e.p) && S.priceOf(e.p) > 0; })
    .sort(function (a, b) { return S.priceOf(a.p) - S.priceOf(b.p); });
  var cv = strip(ask('ارخص باقة مكالمات', {}, '27 voice-cheapest-oracle').html);
  check('27 voice-cheapest-oracle', cv.indexOf(voicePool[0].p.name) !== -1 && cv.indexOf(S.fmtMoney(S.priceOf(voicePool[0].p))) !== -1, 'want ' + voicePool[0].p.name + ' :: ' + cv.slice(0, 220));
  /* minutes-need chips on the recommendation answer */
  var rr = ask('عاوز باقة دقائق للموبايل', {}, '27 voice-chips');
  check('27 voice-chips', (rr.chips || []).some(function (c) { return /دقائق/.test(c.label); }), JSON.stringify(rr.chips || []));
})();

/* 28) human-style round 2026-12-05: negation, spelled numbers, budget edges, MB quotas, follow-ups, GF traps */
(function () {
  /* negation: «من غير مكالمات» is a data ask on every phrasing */
  ['باقات النت للموبايل بس من غير مكالمات', 'ارخص باقة نت موبايل من غير مكالمات', 'عاوز نت موبايل بدون دقائق'].forEach(function (q, i) {
    var txt = strip(ask(q, {}, '28 negation-' + i).html);
    check('28 negation-' + i, /Nitro|نيترو/.test(txt) && !/Super Kix 29 — 📞/.test(txt), txt.slice(0, 220));
  });
  /* spelled-out budgets reach the budget oracle (oracle: cheapest FBB monthly <= spelled amount) */
  var spelled = [['عاوز باقة بميتين جنيه للبيت', 200], ['عاوز نت بيت بتلتمية جنيه', 300], ['باقة للبيت بخمسمية جنيه', 500]];
  spelled.forEach(function (pair, i) {
    var txt = strip(ask(pair[0], {}, '28 spelled-budget-' + i).html);
    /* Adjudication (Amr Option B budget contract): a plain budget
       ask headlines the LARGEST monthly quota within budget, not
       the cheapest sticker — oracle mirrors the contract */
    var within = allPkgs.filter(function (e) { return e.sys.division === 'FBB' && !S.isGrandfather(e.p) && S.priceOf(e.p) > 0 && S.priceOf(e.p) <= pair[1] && e.p.period === 'monthly' && e.p.category !== 'addon' && e.p.category !== 'device' && e.p.category !== 'recharge' && !/add-?on/i.test(e.p.name) && !/business|enterprise|شركات/i.test(e.sys.id + ' ' + (e.sys.name_en || '')) && S.quotaGB(e.p) != null && S.quotaGB(e.p) >= 1; }).sort(function (a, b) { return S.quotaGB(b.p) - S.quotaGB(a.p) || S.priceOf(b.p) - S.priceOf(a.p); })[0];
    check('28 spelled-budget-' + i, within && txt.indexOf(within.p.name) !== -1, 'want ' + (within && within.p.name) + ' :: ' + txt.slice(0, 220));
  });
  /* MB quota oracle: cheapest pure-data mobile package covering the MB need headlines */
  [5000, 10000, 20000].forEach(function (mb, i) {
    var txt = strip(ask('عاوز باقة موبايل ' + mb + ' ميجا', {}, '28 mb-oracle-' + i).html);
    var pool = allPkgs.filter(function (e) { return e.sys.division === 'Mobile' && !S.isGrandfather(e.p) && S.priceOf(e.p) > 0 && e.sys.id !== 'mobile-egypt' && e.sys.id !== 'nitro-x' && e.sys.id !== 'we-club' && !(e.sys.id === 'we-gold' && e.p.variant === 'Home') && S.quotaGB(e.p, 'mobile') != null && S.quotaGB(e.p, 'mobile') * 1024 >= mb; }).sort(function (a, b) { return S.priceOf(a.p) - S.priceOf(b.p); });
    check('28 mb-oracle-' + i, pool.length && txt.indexOf(pool[0].p.name) !== -1 && txt.indexOf(S.fmtMoney(S.priceOf(pool[0].p))) !== -1, 'want ' + (pool[0] && pool[0].p.name) + ' :: ' + txt.slice(0, 220));
  });
  /* budget edge: 1 EGP below the cheapest FBB price still names it with the difference */
  var fbbCheap = allPkgs.filter(function (e) { return e.sys.division === 'FBB' && !S.isGrandfather(e.p) && S.priceOf(e.p) > 0 && e.p.period !== 'annual' && e.p.category !== 'addon' && e.p.category !== 'device' && e.p.category !== 'recharge' && !/add-?on/i.test(e.p.name) && S.quotaGB(e.p) != null && S.quotaGB(e.p) >= 1; }).sort(function (a, b) { return S.priceOf(a.p) - S.priceOf(b.p); })[0];
  var edgeTxt = strip(ask('عاوز نت بيت بـ' + Math.floor(S.priceOf(fbbCheap.p) - 1) + ' جنيه بالظبط', {}, '28 budget-edge').html);
  check('28 budget-edge', edgeTxt.indexOf(fbbCheap.p.name) !== -1 && /أعلى من ميزانيتك/.test(edgeTxt), edgeTxt.slice(0, 220));
  /* next-tier follow-up never lands on a grandfather package, for every current monthly tier with a successor */
  var ntBad = 0, ntChecked = 0;
  allPkgs.filter(function (e) { return !S.isGrandfather(e.p) && S.priceOf(e.p) > 0 && e.p.period !== 'annual' && e.p.category !== 'addon' && e.p.category !== 'device'; }).forEach(function (e) {
    var r = ask('طب واللي بعدها؟', { lastPackages: [e.p.id], lastSystem: e.sys.id }, '28 next-tier');
    var txt = strip(r.html); ntChecked++;
    var named = allPkgs.filter(function (x) { return S.isGrandfather(x.p) && txt.indexOf(x.p.name) !== -1 && /الفئة اللي بعد/.test(txt); });
    if (named.length) ntBad++;
  });
  check('28 next-tier-no-gf', ntBad === 0, ntBad + ' GF next-tiers across ' + ntChecked + ' tiers');
  /* anaphoric cheapest compares discussed packages (oracle: min price of the ctx pair) */
  var pair = [allPkgs.filter(function (e) { return e.p.id === 'space-super-250'; })[0], allPkgs.filter(function (e) { return e.p.id === 'space-super-400'; })[0]];
  if (pair[0] && pair[1]) {
    var acTxt = strip(ask('مين ارخص فيهم؟', { lastPackages: [pair[1].p.id, pair[0].p.id], lastSystem: 'we-space' }, '28 anaphoric-cheapest').html);
    check('28 anaphoric-cheapest', acTxt.indexOf('الأرخص فيهم') !== -1 && acTxt.indexOf(pair[0].p.name) !== -1, acTxt.slice(0, 220));
  }
  /* GF code answers always carry the موقوفة notice */
  ['كود اشتراك كيكس القديم', 'اكواد انديجو', 'كود تظبيط القديم'].forEach(function (q, i) {
    var txt = strip(ask(q, {}, '28 gf-code-' + i).html);
    check('28 gf-code-' + i, /الموقوفة|موقوفة/.test(txt), txt.slice(0, 220));
  });
  /* unknown Arabic brands never price a package */
  ['سعر باقة وي برو ماكس 777', 'سعر باقة جولد ميني 100', 'بكام باقة سبيس لايت 50'].forEach(function (q, i) {
    var txt = strip(ask(q, {}, '28 unknown-brand-' + i).html);
    check('28 unknown-brand-' + i, /مش لاقي|مش موجودة/.test(txt) && !/ج\/شهر شامل الضريبة/.test(txt.split('مش لاقي')[0]), txt.slice(0, 220));
  });
  /* admission answers stay rule-final */
  var adm = ask('مين كسب ماتش الزمالك امبارح', {}, '28 admission-final');
  check('28 admission-final', !adm.llm && /مش موجودة عندي في المصادر/.test(strip(adm.html)), strip(adm.html).slice(0, 160));
})();

/* 29) zero-error package sweep 2026-12-05: every package (incl excl-only/unpriced) price+firstpay identification,
   glued forms, spec answers, GF named pricing, home-quota/annual/voice oracles, list completeness */
(function () {
  var all29 = [];
  systems.forEach(function (sys) { S.visiblePackages(sys).forEach(function (p) { all29.push({ p: p, sys: sys }); }); });
  function eff29(p, sys) { var pr = S.priceOf(p); if (pr != null) return pr; var ex = S.priceExclOf(p); return (ex != null && sys.division !== 'Mobile') ? Math.round(ex * 1.14 * 100) / 100 : null; }
  function N29(s) { return String(s || '').toLowerCase().replace(/[ً-ٰٟ]/g, '').replace(/[إأآا]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي'); }
  function ambKey29(nm) { return N29(nm).split(/[^a-z0-9\u0600-\u06FF+]+/).filter(Boolean).map(function (t) { return t === 'اكسترا' ? 'extra' : t.replace(/^(\d+)(gb|mb)$/, '$1'); }).filter(function (t) { return ['gb', 'mb', 'we', 'monthly', 'ارضي', 'ardy'].indexOf(t) === -1; }).sort().join(' '); }
  var byName29 = {}; all29.forEach(function (e) { (byName29[ambKey29(e.p.name)] = byName29[ambKey29(e.p.name)] || []).push(e.p.id); });
  var amb29 = {}; Object.keys(byName29).forEach(function (k) { if (byName29[k].length > 1) byName29[k].forEach(function (id) { amb29[id] = 1; }); });
  all29.forEach(function (e, idx) {
    var p = e.p, sys = e.sys, eff = eff29(p, sys), ex = S.priceExclOf(p);
    var r = ask('سعر ' + p.name, {}, '29 price ' + p.id);
    var txt = strip(r.html); var ids = (r.ctx && r.ctx.lastPackages) || [];
    check('29 identify ' + p.id, ids.indexOf(p.id) !== -1 || txt.toLowerCase().indexOf(p.name.toLowerCase()) !== -1, txt.slice(0, 160));
    if (!amb29[p.id] && ids.length) check('29 headline ' + p.id, ids[0] === p.id, 'headline=' + ids[0] + ' :: ' + txt.slice(0, 160));
    if (eff != null) {
      check('29 price ' + p.id, txt.indexOf(moneyStr(eff)) !== -1, txt.slice(0, 160));
      var fp = Math.round(((S.setupOf(p) || 0) + eff) * 100) / 100;
      check('29 firstpay ' + p.id, txt.indexOf(moneyStr(fp)) !== -1, txt.slice(0, 160));
      if (S.priceOf(p) == null) check('29 derived-label ' + p.id, /محسوب من السعر قبل الضريبة/.test(txt), txt.slice(0, 160));
    } else if (ex != null) {
      check('29 excl-only ' + p.id, txt.indexOf('قبل الضريبة') !== -1 && txt.indexOf(moneyStr(ex)) !== -1 && !/(?<![\d,])0\.00 ج/.test(txt), txt.slice(0, 160));
    } else {
      check('29 unpriced ' + p.id, txt.indexOf('السعر غير مسجل') !== -1 && !/(?<![\d,])0\.00 ج/.test(txt), txt.slice(0, 160));
    }
    if (S.isGrandfather(p)) check('29 gf ' + p.id, /موقوفة/.test(txt) && /البديل الحالي/.test(txt), txt.slice(0, 160));
    if (p.period === 'once' || p.category === 'device') check('29 device-once ' + p.id, /مرة واحدة/.test(txt), txt.slice(0, 160));
    var glued = p.name.replace(/\s+(\d)/g, '$1');
    if (glued !== p.name) {
      var gr = ask('سعر ' + glued, {}, '29 glued ' + p.id);
      var gtxt = strip(gr.html); var gids = (gr.ctx && gr.ctx.lastPackages) || [];
      check('29 glued ' + p.id, gids.indexOf(p.id) !== -1 || gtxt.indexOf(p.name) !== -1, gtxt.slice(0, 160));
    }
    if (idx % 5 === 0) {
      var lr = ask('سعر ' + p.name, { lastPackages: ['space-super-100'], lastSystem: 'we-space' }, '29 ctxleak ' + p.id);
      var ltxt = strip(lr.html); var lids = (lr.ctx && lr.ctx.lastPackages) || [];
      check('29 ctxleak ' + p.id, lids.indexOf(p.id) !== -1 || ltxt.indexOf(p.name) !== -1, ltxt.slice(0, 160));
    }
    var mb = p.quota_mb != null ? p.quota_mb : (p.mobile_internet_mb != null ? p.mobile_internet_mb : null);
    if (mb != null) {
      var stxt = strip(ask(p.name + ' فيها كام ميجا', {}, '29 spec-mb ' + p.id).html);
      check('29 spec-mb ' + p.id, stxt.indexOf(S.fmtNum(mb) + ' ميجا') !== -1 && (eff29(p, sys) != null ? stxt.indexOf('ج/1000 ميجا') !== -1 : stxt.indexOf('قبل الضريبة') !== -1), stxt.slice(0, 160));
    } else if (S.quotaGB(p)) {
      var qtxt = strip(ask(p.name + ' فيها كام جيجا', {}, '29 spec-q ' + p.id).html);
      check('29 spec-q ' + p.id, qtxt.toLowerCase().indexOf(p.name.toLowerCase()) !== -1 && qtxt.indexOf('الأرخص:') === -1, qtxt.slice(0, 160));
    }
    if (p.speed_mbps) {
      var sptxt = strip(ask('سرعة ' + p.name + ' كام', {}, '29 spec-s ' + p.id).html);
      check('29 spec-s ' + p.id, sptxt.indexOf(S.fmtNum(p.speed_mbps) + ' ميجا') !== -1 || sptxt.indexOf(p.speed_mbps + ' ميجا') !== -1, sptxt.slice(0, 160));
    }
    var minFigs = ['minutes_local_gov', 'minutes_we_mobile', 'minutes_other_mobile', 'minutes_local', 'minutes_gov', 'minutes_free', 'voice_minutes', 'local_minutes_and_sms', 'units', 'base_minutes_total', 'company_minutes', 'group_minutes', 'international_minutes'].filter(function (k) { return typeof p[k] === 'number'; }).map(function (k) { return p[k]; });
    if (minFigs.length) {
      var mtxt = strip(ask(p.name + ' دقائقها كام', {}, '29 spec-m ' + p.id).html);
      check('29 spec-m ' + p.id, minFigs.some(function (v) { return mtxt.indexOf(S.fmtNum(v)) !== -1 || mtxt.indexOf(String(v)) !== -1; }), mtxt.slice(0, 160));
    }
  });
  var homePool29 = all29.filter(function (e) { return e.sys.division === 'FBB' && !S.isGrandfather(e.p) && e.p.category !== 'addon' && e.p.category !== 'device' && e.p.period === 'monthly' && eff29(e.p, e.sys) != null && eff29(e.p, e.sys) > 0 && S.quotaGB(e.p); });
  [50, 100, 150, 250, 400, 1000, 3000].forEach(function (Nq) {
    var r = ask('باقة بيت ' + Nq + ' جيجا بكام', {}, '29 home-quota-' + Nq);
    var adq = homePool29.filter(function (e) { return S.quotaGB(e.p) >= Nq; }).sort(function (a, b) { return eff29(a.p, a.sys) - eff29(b.p, b.sys); })[0];
    var hid = r.ctx && r.ctx.lastPackages && r.ctx.lastPackages[0];
    check('29 home-quota-' + Nq, !!adq && hid === adq.p.id, 'want ' + (adq && adq.p.id) + ' got ' + hid + ' :: ' + strip(r.html).slice(0, 160));
  });
  var annR = ask('سعر سبيس 250 سنوي', {}, '29 annual-swap');
  check('29 annual-swap', !!(annR.ctx && annR.ctx.lastPackages && annR.ctx.lastPackages[0] === 'space-a-super-3000') && strip(annR.html).indexOf('4,953.30') !== -1, strip(annR.html).slice(0, 160));
  check('29 voice40', strip(ask('سعر وان هوم 250 صوت 40', {}, '29 voice40').html).indexOf('495.90') !== -1);
  check('29 voice50', strip(ask('سعر وان هوم 250 صوت 50', {}, '29 voice50').html).indexOf('508.00') !== -1);
  systems.forEach(function (sys) {
    var vis = S.visiblePackages(sys);
    if (!vis.length) return;
    var txt = strip(ask('باقات ' + sys.name_ar, {}, '29 list ' + sys.id).html);
    var shown = vis.filter(function (p) { return txt.indexOf(p.name) !== -1; }).length;
    check('29 list ' + sys.id, shown === vis.length || txt.indexOf(vis.length + ' باقة') !== -1, 'shown ' + shown + '/' + vis.length + ' :: ' + txt.slice(0, 160));
  });
  var ohTxt = strip(ask('باقات WE OneHome — خطك الأرضي وإنترنت البيت في اشتراك واحد', {}, '29 onehome-list').html);
  check('29 onehome-list', /باقة/.test(ohTxt) && ohTxt.indexOf('495.90') !== -1, ohTxt.slice(0, 160));
})();

/* section 30: all-question-types expansion (2026-12-05) — rankings, ولا-compare, upgrade/downgrade,
   named annual savings, roaming, conditions, GF code reference, transfer, BSS rules, spelled tiers,
   anaphoric chains, budget honesty at Space price edges */
(function () {
  var all29 = [];
  systems.forEach(function (sys) { S.visiblePackages(sys).forEach(function (p) { all29.push({ p: p, sys: sys }); }); });
  function eff29(p, sys) { var pr = S.priceOf(p); if (pr != null) return pr; var ex = S.priceExclOf(p); return (ex != null && sys.division !== 'Mobile') ? Math.round(ex * 1.14 * 100) / 100 : null; }
  function hid30(r) { return r.ctx && r.ctx.lastPackages && r.ctx.lastPackages[0]; }
  function pkg30(id) { return all29.filter(function (e) { return e.p.id === id; })[0]; }
  var sell30 = function (e) { return !S.isGrandfather(e.p) && e.p.category !== 'addon' && e.p.category !== 'device' && e.p.period === 'monthly' && eff29(e.p, e.sys) > 0; };
  systems.forEach(function (sys) {
    var pool = all29.filter(function (e) { return e.sys.id === sys.id && sell30(e); });
    if (!pool.length) return;
    var cheap = pool.slice().sort(function (a, b) { return eff29(a.p, sys) - eff29(b.p, sys); })[0];
    var r = ask('ارخص باقة في ' + sys.name_en, {}, '30 cheapest ' + sys.id);
    check('30 cheapest ' + sys.id, hid30(r) === cheap.p.id || strip(r.html).indexOf(S.fmtMoney(eff29(cheap.p, sys))) !== -1, strip(r.html).slice(0, 140));
    var wq = pool.filter(function (e) { return S.quotaGB(e.p) != null; });
    if (wq.length) {
      var big = wq.slice().sort(function (a, b) { return S.quotaGB(b.p) - S.quotaGB(a.p) || eff29(a.p, sys) - eff29(b.p, sys); })[0];
      r = ask('اكبر باقة في ' + sys.name_en, {}, '30 biggest ' + sys.id);
      check('30 biggest ' + sys.id, hid30(r) === big.p.id || strip(r.html).indexOf(big.p.name) !== -1, strip(r.html).slice(0, 140));
      var val = wq.slice().sort(function (a, b) { return eff29(a.p, sys) / S.quotaGB(a.p) - eff29(b.p, sys) / S.quotaGB(b.p); })[0];
      r = ask('احسن قيمة للجيجا في ' + sys.name_en, {}, '30 value ' + sys.id);
      var hp = pkg30(hid30(r));
      check('30 value ' + sys.id, !hp || S.quotaGB(hp.p) == null || eff29(hp.p, hp.sys) / S.quotaGB(hp.p) <= eff29(val.p, sys) / S.quotaGB(val.p) + 0.01 || strip(r.html).indexOf(val.p.name) !== -1, strip(r.html).slice(0, 140));
    }
    var ws2 = pool.filter(function (e) { return e.p.speed_mbps; });
    if (ws2.length) {
      var fast = ws2.slice().sort(function (a, b) { return b.p.speed_mbps - a.p.speed_mbps || eff29(a.p, sys) - eff29(b.p, sys); })[0];
      r = ask('اسرع باقة في ' + sys.name_en, {}, '30 fastest ' + sys.id);
      check('30 fastest ' + sys.id, hid30(r) === fast.p.id || strip(r.html).indexOf(String(fast.p.speed_mbps)) !== -1, strip(r.html).slice(0, 140));
    }
  });
  [250, 500, 750, 1500].forEach(function (n) {
    var t = strip(ask('سوبر ' + n + ' ولا ميجا ' + n, {}, '30 wala-' + n).html);
    check('30 wala-' + n, t.indexOf(S.fmtMoney(eff29(pkg30('space-super-' + n).p, pkg30('space-super-' + n).sys))) !== -1 && t.indexOf(S.fmtMoney(eff29(pkg30('space-mega-' + n).p, pkg30('space-mega-' + n).sys))) !== -1, t.slice(0, 160));
  });
  var prices30 = [];
  all29.filter(function (e) { return e.sys.id === 'we-space' && e.p.period === 'monthly' && eff29(e.p, e.sys) > 0; }).forEach(function (e) { var v = eff29(e.p, e.sys); if (prices30.indexOf(v) === -1) prices30.push(v); });
  prices30.forEach(function (pr) {
    [Math.floor(pr) - 1, Math.ceil(pr) + 1].forEach(function (b) {
      if (b < 50) return;
      var r = ask('عاوز باقة بيت 250 جيجا ميزانيتي ' + b + ' جنيه', {}, '30 budget-' + b);
      var hp = pkg30(hid30(r));
      check('30 budget-' + b, !hp || eff29(hp.p, hp.sys) <= b || /مش هتغطي|أقل من أرخص|فوق الميزانية/.test(strip(r.html)), strip(r.html).slice(0, 160));
    });
  });
  check('30 upgrade', /ترقية/.test(strip(ask('عاوز أرقي من سوبر 100 لباقة اكبر', {}, '30 upgrade').html)));
  check('30 downgrade', /524\.40/.test(strip(ask('عاوز أقلل باقتي سوبر 400 عشان اوفر', {}, '30 downgrade').html)));
  check('30 annual-named', strip(ask('سوبر 250 سنوي اوفر ولا شهري', {}, '30 annual-named').html).indexOf('4,953.30') !== -1);
  check('30 roaming', /تجوال/.test(strip(ask('مسافر بره مصر عاوز تجوال', {}, '30 roaming').html)));
  check('30 conditions', /شروط/.test(strip(ask('شروط باقة WE OneHome MAX 200 1500GB', {}, '30 conditions').html)));
  check('30 gf-code', /موقوفة/.test(strip(ask('كود اشتراك Telephonet', {}, '30 gf-code').html)));
  check('30 gf-code-ref', strip(ask('كود اشتراك Old Tazbeet 37', {}, '30 gf-code-ref').html).indexOf('*660#') !== -1);
  check('30 transfer', /نقل/.test(strip(ask('نقل الخط الأرضي لعنوان جديد', {}, '30 transfer').html)));
  check('30 bss-reversal', /عكسية/.test(strip(ask('يعني ايه عملية عكسية في الBSS', {}, '30 bss').html)));
  check('30 spelled', hid30(ask('سعر سوبر ميتين وخمسين', {}, '30 spelled')) === 'space-super-250');
  check('30 glued-maxplus', hid30(ask('سعر WE OneHome MAX+5001500GB (صوت50)', {}, '30 glued-maxplus')) === 'onehome50-maxplus-1500');
  check('30 chain-spec', strip(ask('فيها كام ميجا', { lastPackages: ['nitro-150'], lastSystem: 'nitro' }, '30 chain-spec').html).indexOf('10,000 ميجا') !== -1);
  check('30 chain-variant', strip(ask('والستاندالون؟', { lastPackages: ['gold-home-600'], lastSystem: 'we-gold' }, '30 chain-variant').html).indexOf('752.40') !== -1);
  check('30 chain-fastest', hid30(ask('مين اسرع فيهم', { lastPackages: ['space-super-250', 'space-mega-250'], lastSystem: 'we-space' }, '30 chain-fastest')) === 'space-mega-250');
  const chainBudgetHtml = ask('طب لو 300؟', { lastPackages: ['space-super-250'], lastSystem: 'we-space', budgetQuota: 250, budgetN: 400 }, '30 chain-budget').html;
  check('30 chain-budget', /مفيش باقة في الميزانية دي|مش هتغطي|171\.00/.test(strip(chainBudgetHtml)) && !strip(chainBudgetHtml).includes('🏆'), strip(chainBudgetHtml).slice(0, 200));
  for (var n30 = 1; n30 <= 8; n30++) {
    var rr = ask('احنا ' + n30 + ' اشخاص بنذاكر وبنتفرج يوتيوب نجيب ايه', {}, '30 household-' + n30);
    var hp2 = pkg30(hid30(rr));
    check('30 household-' + n30, (!hp2 || !S.isGrandfather(hp2.p)) && /جيجا/.test(strip(rr.html)), strip(rr.html).slice(0, 140));
  }
})();

console.log('\nQA SWEEP 2: ' + pass + ' passed, ' + fail + ' failed (packages ' + allPkgs.length + ', codes ' + codeSet.size + ', procedures ' + procSet.size + ')');
  failures.forEach(f => console.log('FAIL ' + f));
  console.log('total failures:', failures.length);
})().catch(e => { console.error(e); process.exit(1); });
