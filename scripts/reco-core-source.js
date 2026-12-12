/* WE Sales Hub — AI 5.0-2: Intelligent Recommendation Engine.
   Consumes the 5.0-1 NeedsProfile (ten slots with confidence +
   evidence) and a candidate list normalized by the chat layer from
   the approved KB, and produces a deterministic recommendation in
   one of seven explicit modes: best_fit, cheapest,
   highest_capacity, best_value, within_budget, usage_fit,
   alternatives (Architecture Review 5.0 §2.2-ب).

   Hard rules (Amr's 5.0 brief):
   - selection is arithmetic over candidate fields; every number in
     the justification card comes from a candidate field — this
     module invents no product, price, quota or speed;
   - fit over maximum: the pick is the smallest adequate option
     that satisfies the need, never the most expensive by default;
   - budget honesty (Amr Option B): a monthly budget ranks monthly
     packages only; annuals appear in a labelled comparison-only
     lane with monthly equivalent + upfront disclosed; over-budget
     options are labelled with the overage and never carry a
     trophy or a match percentage;
   - grandfather packages are never recommended (candidates with
     grandfather=true are excluded unconditionally);
   - completeness guard: «الأفضل» wording is forbidden when the
     data needed to prove it is missing (unknown quota/speed on
     the pick or on a material share of the pool) — the card then
     states what is missing instead;
   - low-confidence profiles clarify instead of guessing: when a
     critical slot (category for fit modes, budget for
     within_budget) is absent, recommend() returns a clarify
     verdict with one question.
   SINGLE SOURCE: scripts/build.js copies this file byte-identically
   to vercel-site/js/reco-core.js (window.WERecoCore) and
   vercel-site/api/_reco-core.js (require). Pure + deterministic. */
(function (root) {
  'use strict';

  var VERSION = '5.0-2';
  var MODES = ['best_fit', 'cheapest', 'highest_capacity', 'best_value', 'within_budget', 'usage_fit', 'alternatives'];

  function normalize(s) {
    return String(s == null ? '' : s)
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
      .replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); })
      .toLowerCase().replace(/\s+/g, ' ').trim();
  }
  function money(v) { return v == null ? '—' : (Math.round(v * 100) / 100).toFixed(2); }
  function pct(part, whole) { return whole > 0 ? Math.round(part / whole * 100) : null; }

  /* ---------- mode detection from phrasing + profile ---------- */
  function detectMode(raw, qo, profile) {
    var q = normalize(raw);
    qo = qo || {}; profile = profile || {};
    var budget = (profile.budget && profile.budget.max != null) ? profile.budget.max : (qo.budget && qo.budget.max != null ? qo.budget.max : null);
    var needGB = profile.required_capacity && profile.required_capacity.gb ? profile.required_capacity.gb.value : null;
    var hasRef = !!(qo._hasReference);
    if (/(قيمه مقابل|قيمه قصاد|احسن قيمه|افضل قيمه|احسن قيمه مقابل|افضل قيمه مقابل|اوفر قيمه|value for money|best value|(a7san|ahsan|afdal)\s*(qima|qeema|value))/.test(q)) return { mode: 'best_value', signal: 'value-phrase' };
    if (/(اعلي سعه|اعلى سعه|اكبر سعه|اكتر سعه|اعلي كوتا|اكبر كوتا|highest capacity|biggest quota|(a3la|akbar)\s*(sa3a|quota))/.test(q)) return { mode: 'highest_capacity', signal: 'capacity-phrase' };
    if (/(بديل ارخص|ارخص بديل|بديل اوفر|بدايل|بدائل|alternatives|cheaper alternative|(badeel|badil)\s*(arkhas|ar5as))/.test(q)) return { mode: 'alternatives', signal: 'alternatives-phrase' };
    if (/(بديل)/.test(q) && hasRef) return { mode: 'alternatives', signal: 'alternatives-ref' };
    if (budget != null && /(في حدود|ميزانيه|ميزانيتي|معايا|لحد|اقصي|أقصى|سقف|within budget)/.test(q)) return { mode: 'within_budget', signal: 'budget-phrase' };
    if (budget != null && needGB != null) return { mode: 'within_budget', signal: 'budget+need' };
    if (/(ارخص حاجه|ارخص باقه|ارخص نت|اقل سعر|ارخص سعر|cheapest)/.test(q) && (needGB != null || profile.customer_type || /(للمحل|للبيت|للموبايل|للشركه|للشركة)/.test(q))) return { mode: 'cheapest', signal: 'cheapest+need' };
    if (needGB != null && profile.capacity_evidence) return { mode: 'usage_fit', signal: 'capacity-evidence' };
    if (/(رشح|اقترح|انسب|تنصح|عايز نت|محتاج نت|عايز باقه|محتاج باقه)/.test(q)) return { mode: 'best_fit', signal: 'recommend-verb' };
    if (qo.intent === 'recommend') return { mode: 'best_fit', signal: 'intent' };
    return null;
  }

  /* ---------- constraint filtering ---------- */
  function slotVal(profile, key) { return profile && profile[key] ? profile[key].value : null; }
  function hasConstraint(profile, type) { return !!(profile && profile.constraints && profile.constraints.some(function (c) { return c.type === type; })); }

  function filterPool(profile, candidates) {
    var cat = slotVal(profile, 'service_category');
    var biz = slotVal(profile, 'customer_type') === 'business';
    var pay = slotVal(profile, 'payment_type');
    var noLand = hasConstraint(profile, 'no_landline') || cat === 'air';
    var noContract = hasConstraint(profile, 'no_contract') || slotVal(profile, 'contract_preference') === 'no_contract';
    var purpose = slotVal(profile, 'usage_purpose');
    var appOk = purpose === 'social' || purpose === 'streaming' || purpose === 'gaming';
    var out = [], excluded = { grandfather: 0, category: 0, billing: 0, landline: 0, contract: 0, appRestricted: 0, noPrice: 0 };
    (candidates || []).forEach(function (c) {
      if (!c || c.sellable === false) return;
      if (c.grandfather) { excluded.grandfather++; return; }
      if (c.monthlyEq == null || !(c.monthlyEq > 0)) { excluded.noPrice++; return; }
      if (biz ? c.group !== 'corp' : c.group === 'corp') { excluded.category++; return; }
      if (cat === 'mobile' && !(c.division === 'Mobile' && !c.variantHome)) { excluded.category++; return; }
      /* bundled systems (WE Gold) are not pure-mobile selections:
         a mobile ask ranks mobile-category products; Gold enters
         via bundled asks (selection-verification category contract) */
      if (cat === 'mobile' && (c.category === 'bundled' || c.category === 'gold')) { excluded.category++; return; }
      if (cat === 'home' && !(c.division === 'FBB' || c.sysId === 'we-life' || c.sysId === 'we-onehome')) { excluded.category++; return; }
      /* WE Air is the no-landline route: a plain home ask ranks the
         landline-based pool; Air enters via no_landline/air asks */
      if (cat === 'home' && c.category === 'air' && !noLand) { excluded.category++; return; }
      if (cat === 'air' && c.category !== 'air') { excluded.category++; return; }
      if (cat === 'landline' && c.division !== 'FV') { excluded.category++; return; }
      if (cat === 'bundled' && !(c.sysId === 'we-gold' || c.sysId === 'we-onehome')) { excluded.category++; return; }
      if (cat === 'wallet' && c.category !== 'wallet') { excluded.category++; return; }
      if (noLand && c.landlineRequired) { excluded.landline++; return; }
      if (noContract && c.period === 'annual') { excluded.contract++; return; }
      if (pay && c.billing && c.billing !== pay) { excluded.billing++; return; }
      if (c.appRestricted && !appOk) { excluded.appRestricted++; return; }
      out.push(c);
    });
    return { pool: out, excluded: excluded };
  }

  function monthlyFirst(a, b) { return ((a.period === 'monthly' ? 0 : 1) - (b.period === 'monthly' ? 0 : 1)); }
  function byPrice(a, b) { return monthlyFirst(a, b) || a.monthlyEq - b.monthlyEq || (a.periodRank || 0) - (b.periodRank || 0); }
  function adequate(pool, needGB) { return pool.filter(function (c) { return c.quotaGB != null && c.quotaGB >= needGB; }).sort(byPrice); }
  function largestQuota(pool) { return pool.filter(function (c) { return c.quotaGB != null; }).sort(function (a, b) { return monthlyFirst(a, b) || b.quotaGB - a.quotaGB || a.monthlyEq - b.monthlyEq; })[0] || null; }

  /* ---------- justification card ---------- */
  function justify(profile, mode, pick, alts, ctx) {
    var reasons = [], limits = [], diffs = [];
    var needGB = profile.required_capacity && profile.required_capacity.gb ? profile.required_capacity.gb.value : null;
    var speedNeed = profile.required_capacity && profile.required_capacity.speed_mbps ? profile.required_capacity.speed_mbps.value : null;
    var budget = profile.budget && profile.budget.max != null ? profile.budget.max : null;
    var cat = slotVal(profile, 'service_category');
    var pay = slotVal(profile, 'payment_type');
    if (cat === 'mobile') reasons.push('باقة موبايل زي ما طلبت');
    if (cat === 'home') reasons.push('نت منزلي للبيت');
    if (cat === 'air' || hasConstraint(profile, 'no_landline')) reasons.push('من غير خط أرضي (WE Air)');
    if (slotVal(profile, 'customer_type') === 'business') reasons.push('باقة شركات مناسبة لنشاط تجاري');
    if (needGB != null && pick.quotaGB != null) {
      var cov = pct(pick.quotaGB, needGB);
      if (cov >= 100) reasons.push('بتغطي الاحتياج المحسوب (' + needGB + ' جيجا) بنسبة ' + cov + '%');
      else limits.push('بتغطي ' + cov + '% بس من الاحتياج المحسوب (' + needGB + ' جيجا) — السعة أقل من الاحتياج');
    }
    if (speedNeed != null) {
      if (pick.speedMbps != null && pick.speedMbps >= speedNeed) reasons.push('سرعتها ' + pick.speedMbps + ' ميجا — مناسبة للاستخدام المتزامن المطلوب (' + speedNeed + ' ميجا)');
      else if (pick.speedMbps != null) limits.push('سرعتها المسجلة ' + pick.speedMbps + ' ميجا — أقل من السرعة المناسبة للاستخدام (' + speedNeed + ' ميجا)');
      else limits.push('سرعة الباقة دي غير مسجلة في البيانات — ما أقدرش أكد ملاءمتها للاستخدام المتزامن');
    }
    if (budget != null && pick.period === 'monthly') {
      if (pick.monthlyEq <= budget) reasons.push('جوه ميزانيتك الشهرية (' + budget + ' جنيه)');
      else limits.push('فوق ميزانيتك بـ' + money(pick.monthlyEq - budget) + ' ج (' + pct(pick.monthlyEq - budget, budget) + '%)');
    }
    if (pay && pick.billing === pay) reasons.push(pay === 'bill' ? 'نظام فاتورة — الدفع آخر الشهر' : 'نظام كارت مسبق الدفع');
    if (pay && !pick.billing) limits.push('نوع دفع الباقة دي قيد التأكيد في البيانات');
    if (pick.quotaGB == null) limits.push('سعة الباقة دي غير مسجلة في البيانات — الترشيح مبني على السعر والفئة بس');
    if (pick.landlineRequired) limits.push('بيحتاج خط أرضي WE شغال');
    if (pick.period === 'annual') limits.push('باقة سنوية — الدفع مرة واحدة في السنة (' + money(pick.priceIncl) + ' ج)');
    if (pick.priceConfirmed === false) limits.push('السعر قيد التأكيد من السيستم الحي قبل التعاقد');
    if (ctx && ctx.shortfallNote) limits.push(ctx.shortfallNote);
    (alts || []).slice(0, 2).forEach(function (a) {
      var d = [];
      var pd = Math.round((a.monthlyEq - pick.monthlyEq) * 100) / 100;
      d.push(pd > 0 ? 'الترشيح أقل سعرًا بمقدار ' + money(pd) + ' جنيه' : pd < 0 ? 'البديل أقل سعرًا بمقدار ' + money(-pd) + ' جنيه' : 'نفس السعر الشهري');
      if (a.quotaGB != null && pick.quotaGB != null && a.quotaGB !== pick.quotaGB) d.push('البديل ' + (a.quotaGB > pick.quotaGB ? 'بيدي +' + Math.round((a.quotaGB - pick.quotaGB) * 100) / 100 + ' جيجا زيادة' : 'سعته أقل بـ' + Math.round((pick.quotaGB - a.quotaGB) * 100) / 100 + ' جيجا'));
      if (a.speedMbps != null && pick.speedMbps != null && a.speedMbps !== pick.speedMbps) d.push('سرعة البديل ' + a.speedMbps + ' مقابل ' + pick.speedMbps + ' ميجا');
      diffs.push({ id: a.id, name: a.name, text: d.join('، ') });
    });
    return { reasons: reasons, limits: limits, diffs: diffs };
  }

  function completenessOf(profile, pool, pick) {
    var missing = [];
    if (!pick) return { complete: false, missing: ['no-candidate'] };
    if (pick.quotaGB == null) missing.push('pick-quota');
    var needGB = profile.required_capacity && profile.required_capacity.gb ? profile.required_capacity.gb.value : null;
    var speedNeed = profile.required_capacity && profile.required_capacity.speed_mbps ? profile.required_capacity.speed_mbps.value : null;
    if (speedNeed != null && pick.speedMbps == null) missing.push('pick-speed');
    var quotaKnown = pool.filter(function (c) { return c.quotaGB != null; }).length;
    if (pool.length && quotaKnown / pool.length < 0.6) missing.push('pool-quota-coverage');
    if (needGB == null && speedNeed == null) missing.push('need-unknown');
    return { complete: missing.length === 0, missing: missing };
  }

  /* ---------- main recommend ---------- */
  function recommend(profile, candidates, opts) {
    opts = opts || {};
    profile = profile || {};
    var det = opts.mode ? { mode: opts.mode, signal: 'explicit' } : detectMode(opts.raw || '', opts.qo || {}, profile);
    var mode = det ? det.mode : 'best_fit';
    var budget = profile.budget && profile.budget.max != null ? profile.budget.max : null;
    var needGB = profile.required_capacity && profile.required_capacity.gb ? profile.required_capacity.gb.value : null;
    var cat = slotVal(profile, 'service_category');

    /* clarify policy: never guess a critical slot */
    if (mode === 'within_budget' && budget == null) {
      return { mode: mode, clarify: { slot: 'budget', question_ar: 'تمام — ميزانيتك الشهرية في حدود كام جنيه؟ قولي الرقم وأنا أرشحلك أكبر سعة جوه الميزانية.' }, pick: null, alternatives: [], annualLane: null, justification: null, completeness: { complete: false, missing: ['budget'] } };
    }
    /* unstated category is clarified, never assumed — even when a
       budget or a quota was stated (Amr's 5.0 rule) */
    if (mode !== 'alternatives' && !cat && !slotVal(profile, 'customer_type')) {
      return { mode: mode, clarify: { slot: 'service_category', question_ar: 'تمام، هرشحلك أنسب باقة. العميل محتاج إيه بالظبط؟', options: [{ label: '📱 نت موبايل', send: 'عايز باقة نت موبايل' }, { label: '🌐 نت البيت', send: 'عايز باقة نت للبيت' }, { label: '📞 مكالمات ووحدات', send: 'عايز باقة مكالمات ووحدات' }, { label: '⭐ فاتورة شاملة (Gold)', send: 'عايز نظام فاتورة شاملة' }] }, pick: null, alternatives: [], annualLane: null, justification: null, completeness: { complete: false, missing: ['service_category'] } };
    }

    var f = filterPool(profile, candidates);
    var pool = f.pool;
    var monthlyPool = pool.filter(function (c) { return c.period === 'monthly'; });
    var annualPool = pool.filter(function (c) { return c.period === 'annual'; });
    var pick = null, alts = [], annualLane = null, shortfallNote = null, overBudget = false;

    function annualComparison(minQuota) {
      var inB = annualPool.filter(function (c) { return c.quotaGB != null && (budget == null || c.monthlyEq <= budget); });
      var covering = inB.filter(function (c) { return minQuota == null || c.quotaGB >= minQuota; }).sort(byPrice);
      if (covering.length) return covering[0];
      /* no annual fully covers the monthly need: the largest annual
         in budget still belongs in the comparison lane, with its
         coverage stated honestly by the card */
      return inB.sort(function (a, b) { return b.quotaGB - a.quotaGB || a.monthlyEq - b.monthlyEq; })[0] || null;
    }

    if (mode === 'cheapest') {
      /* frame-division scope (5.0-4 live T15): a cheapest follow-up
         inside a business fixed frame ranks the comparable corp
         pool of THAT division (FBB shop internet → Business Air /
         Enterprise), never mobile corp add-ons and never the
         closest-cheaper same-system alternative */
      var cpPool = monthlyPool.filter(c => !opts.division || c.division === opts.division);
      var cp = needGB != null ? adequate(cpPool, needGB) : cpPool.filter(function (c) { return c.quotaGB != null && c.quotaGB > 0; }).sort(byPrice);
      pick = cp[0] || cpPool.slice().sort(byPrice)[0] || null;
      if (pick && needGB != null && (pick.quotaGB == null || pick.quotaGB < needGB)) shortfallNote = 'أرخص باقة متاحة مش بتغطي الاحتياج المحسوب بالكامل';
      alts = cp.slice(1, 3);
    } else if (mode === 'highest_capacity') {
      var scope = budget != null ? monthlyPool.filter(function (c) { return c.monthlyEq <= budget; }) : monthlyPool;
      pick = largestQuota(scope);
      if (budget != null && pick && needGB != null && pick.quotaGB < needGB) { shortfallNote = 'أكبر سعة جوه ميزانيتك بتغطي ' + pct(pick.quotaGB, needGB) + '% بس من الاحتياج'; }
      if (budget != null && !pick) { pick = largestQuota(monthlyPool); overBudget = !!pick; }
      alts = scope.filter(function (c) { return pick && c.id !== pick.id && c.quotaGB != null; }).sort(function (a, b) { return b.quotaGB - a.quotaGB || a.monthlyEq - b.monthlyEq; }).slice(0, 2);
      annualLane = annualComparison(pick ? pick.quotaGB + 1 : null);
    } else if (mode === 'best_value') {
      var vp = monthlyPool.filter(function (c) { return c.quotaGB != null && c.quotaGB > 0 && (budget == null || c.monthlyEq <= budget) && (needGB == null || c.quotaGB >= needGB * 0.5); })
        .sort(function (a, b) { return (a.monthlyEq / a.quotaGB) - (b.monthlyEq / b.quotaGB) || a.monthlyEq - b.monthlyEq; });
      pick = vp[0] || null;
      if (pick && needGB != null && pick.quotaGB < needGB) shortfallNote = 'أحسن قيمة للجيجا، بس سعتها أقل من الاحتياج المحسوب (' + pct(pick.quotaGB, needGB) + '%)';
      alts = vp.slice(1, 3);
      /* no package reaches even half the stated need (mobile 300GB):
         the honest value answer is the largest recorded quota with
         its coverage stated — never a silent no-pick abstention */
      if (!pick && needGB != null) {
        pick = largestQuota(monthlyPool.filter(function (c) { return c.quotaGB != null && c.quotaGB > 0 && (budget == null || c.monthlyEq <= budget); }));
        if (pick) {
          shortfallNote = 'مفيش باقة بتغطي الاحتياج المحسوب (' + needGB + ' جيجا) — دي أكبر سعة متاحة وبتغطي ' + pct(pick.quotaGB, needGB) + '% بس منه';
          alts = monthlyPool.filter(function (c) { return c.id !== pick.id && c.quotaGB != null && c.quotaGB > 0; }).sort(function (a, b) { return (a.monthlyEq / a.quotaGB) - (b.monthlyEq / b.quotaGB) || a.monthlyEq - b.monthlyEq; }).slice(0, 2);
        }
      }
    } else if (mode === 'within_budget') {
      var budgetMin = profile.budget && profile.budget.min != null ? profile.budget.min : null;
      var inB = monthlyPool.filter(function (c) { return c.monthlyEq <= budget; });
      /* a stated range («من 200 ل400») ranks inside the range first */
      var inRange = budgetMin != null ? inB.filter(function (c) { return c.monthlyEq >= budgetMin; }) : [];
      var scopeB = inRange.length ? inRange : inB;
      var cov = needGB != null ? adequate(scopeB, needGB) : [];
      if (cov.length) { pick = cov[0]; alts = cov.slice(1, 3); }
      else if (scopeB.length) {
        pick = largestQuota(scopeB) || scopeB.slice().sort(byPrice)[0];
        if (needGB != null && pick && pick.quotaGB != null) shortfallNote = 'مفيش باقة في الميزانية دي (' + budget + ' جنيه) بتغطي ' + needGB + ' جيجا بالكامل — دي أكبر سعة جوه ميزانيتك';
        var over = needGB != null ? adequate(monthlyPool.filter(function (c) { return c.monthlyEq > budget; }), needGB)[0] : null;
        if (over) {
          alts = [over];
          shortfallNote = (shortfallNote ? shortfallNote + '؛ ' : '') + 'الباقة اللي بتغطي ' + needGB + ' جيجا هي ' + over.name + ' بـ' + money(over.monthlyEq) + ' ج/شهر — فوق الميزانية بـ' + money(over.monthlyEq - budget) + ' ج — ' + pct(over.monthlyEq - budget, budget) + '%';
        }
      } else {
        pick = needGB != null ? adequate(monthlyPool, needGB)[0] : monthlyPool.slice().sort(byPrice)[0];
        overBudget = !!pick;
        if (pick) shortfallNote = 'مفيش باقة شهرية في الميزانية دي (' + budget + ' جنيه) — دي أقرب باقة فوقها للمقارنة، مش ترشيح جوه الميزانية';
      }
      annualLane = annualComparison(needGB);
    } else if (mode === 'alternatives') {
      var ref = null;
      if (opts.referenceId) ref = pool.filter(function (c) { return c.id === opts.referenceId; })[0] || (candidates || []).filter(function (c) { return c.id === opts.referenceId; })[0] || null;
      if (!ref && needGB != null) ref = adequate(monthlyPool, needGB)[0] || null;
      if (!ref) ref = monthlyPool.slice().sort(byPrice)[0] || null;
      if (ref) {
        var cheaper = monthlyPool.filter(function (c) { return c.id !== ref.id && c.monthlyEq < ref.monthlyEq - 0.005 && (needGB == null || (c.quotaGB != null && c.quotaGB >= needGB * 0.5)); }).sort(function (a, b) { return b.monthlyEq - a.monthlyEq; })[0];
        /* «بديل أرخص» against a named referent prefers the cheaper
           tier of the SAME system first (the established behavior);
           cross-system options follow as alternatives */
        var sameSysCheaper = monthlyPool.filter(function (c) { return c.id !== ref.id && c.sysId === ref.sysId && c.monthlyEq < ref.monthlyEq - 0.005; }).sort(function (a, b) { return b.monthlyEq - a.monthlyEq; })[0];
        var bigger = monthlyPool.filter(function (c) { return c.id !== ref.id && c.quotaGB != null && ref.quotaGB != null && c.quotaGB > ref.quotaGB; }).sort(byPrice)[0];
        var otherSys = monthlyPool.filter(function (c) { return c.id !== ref.id && c.sysId !== ref.sysId && c.quotaGB != null && ref.quotaGB != null && Math.abs(c.quotaGB - ref.quotaGB) / ref.quotaGB <= 0.25; }).sort(byPrice)[0];
        pick = sameSysCheaper || cheaper || bigger || otherSys || ref;
        alts = [cheaper, bigger, otherSys].filter(function (x, i, arr) { return x && x.id !== pick.id && arr.indexOf(x) === i; }).slice(0, 2);
        if (pick.id === ref.id) shortfallNote = 'مفيش بديل أرخص أو أكبر سعة بنفس الشروط في البيانات الحالية';
      }
    } else { /* best_fit / usage_fit */
      var adq = needGB != null ? adequate(monthlyPool, needGB) : [];
      if (adq.length) {
        pick = adq[0];
        /* usage_fit speed promotion: gaming/concurrent use prefers a
           fast adequate pick when the cheapest adequate is slow and
           the fast one costs ≤1.4× (fit, not maximum) */
        var speedNeed = profile.required_capacity && profile.required_capacity.speed_mbps ? profile.required_capacity.speed_mbps.value : null;
        if (mode === 'usage_fit' && speedNeed != null && (pick.speedMbps == null || pick.speedMbps < speedNeed)) {
          var fast = adq.filter(function (c) { return c.speedMbps != null && c.speedMbps >= speedNeed && c.monthlyEq <= pick.monthlyEq * 1.4; })[0];
          if (fast) pick = fast;
        }
        alts = adq.filter(function (c) { return c.id !== pick.id; }).slice(0, 2);
      } else if (monthlyPool.length) {
        /* no stated need: the entry pick is the cheapest monthly
           option with recorded quota (fit, not maximum); with a
           stated need nothing covers, fall back to largest quota */
        pick = needGB != null ? (largestQuota(monthlyPool) || monthlyPool.slice().sort(byPrice)[0]) : (monthlyPool.filter(function (c) { return c.quotaGB != null && c.quotaGB > 0; }).sort(byPrice)[0] || monthlyPool.slice().sort(byPrice)[0]);
        if (needGB != null && pick && pick.quotaGB != null && pick.quotaGB < needGB) shortfallNote = 'أكبر سعة شهرية متاحة بتغطي ' + pct(pick.quotaGB, needGB) + '% بس من الاحتياج المحسوب';
        /* alternatives must be comparable packages with recorded
           quota — quota-less add-ons (extend-line, roaming) are
           never presented as recommendation alternatives */
        alts = monthlyPool.filter(function (c) { return pick && c.id !== pick.id && c.quotaGB != null; }).sort(byPrice).slice(0, 2);
      }
      if (budget != null && pick && pick.monthlyEq > budget) {
        var inFit = adequate(monthlyPool.filter(function (c) { return c.monthlyEq <= budget; }), needGB || 0);
        if (inFit.length) { alts = [pick].concat(alts).slice(0, 2); pick = inFit[0]; }
        else overBudget = true;
      }
      annualLane = annualComparison(needGB);
      if (annualLane && pick && annualLane.monthlyEq >= pick.monthlyEq) annualLane = null;
    }

    if (!pick) {
      return { mode: mode, signal: det ? det.signal : null, pick: null, alternatives: [], annualLane: null, justification: null, completeness: { complete: false, missing: ['no-candidate'] }, excluded: f.excluded, poolSize: pool.length };
    }
    var comp = completenessOf(profile, pool, pick);
    var just = justify(profile, mode, pick, alts, { shortfallNote: shortfallNote });
    return {
      mode: mode, signal: det ? det.signal : null,
      pick: pick, alternatives: alts, annualLane: annualLane,
      overBudget: overBudget, justification: just, completeness: comp,
      excluded: f.excluded, poolSize: pool.length,
      /* «الأفضل» is only lawful on complete data */
      bestWordingAllowed: comp.complete && (mode === 'best_value' || mode === 'best_fit')
    };
  }

  var api = { VERSION: VERSION, MODES: MODES, detectMode: detectMode, recommend: recommend, filterPool: filterPool, normalize: normalize };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WERecoCore = api;
})(typeof window !== 'undefined' ? window : this);
