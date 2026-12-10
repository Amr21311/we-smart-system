/* WE Smart V2 — customer-needs recommender over systems (transparent scoring). */
(function (root) {
  'use strict';

  var POOLS = {
    home: ['we-space', 'we-life', 'we-sonic', 'we-onehome', 'telephonet', 'we-air'],
    mobile: ['we-gold', 'indigo-open', 'indigo-cl', 'indigo-plus', 'indigo-home', 'super-kix', 'new-kix', 'old-kix',
      'tazbeet-new', 'tazbeet-old', 'we-club', 'ahlawy', 'mobile-egypt', 'nitro', 'nitro-x', 'we-mix'],
    landline: ['we-ardy-home'],
    bundle: ['we-onehome', 'we-gold', 'indigo-plus', 'indigo-home', 'we-life', 'telephonet'],
    business: ['we-ardy-business', 'onehome-enterprise', 'we-business-air', 'we-business-value', 'we-business', 'we-business-prepaid', 'we-business-internet']
  };
  function poolMatch(S, p, sys, need) {
    var kc = S.kbCategory ? S.kbCategory(p, sys) : null; var tags = S.kbTags ? S.kbTags(p, sys) : [];
    var grp = S.groupOfPackage ? S.groupOfPackage(p, sys) : null;
    if (need === 'business') return grp === 'corp' || (POOLS.business.indexOf(sys.id) !== -1);
    if (need === 'landline') return kc === 'landline';
    if (need === 'mobile') return kc === 'mobile' || kc === 'gold';
    if (need === 'bundle') return kc === 'gold' || ((kc === 'home' || kc === 'mobile') && (tags.indexOf('landline') !== -1 || p.landline_included || p.we_ardy || POOLS.bundle.indexOf(sys.id) !== -1));
    return kc === 'home' || kc === 'air';
  }

  function recommend(S, a) {
    var K = S.state.K;
    var profile = (K.usage_profiles || []).find(function (u) { return u.id === a.profileId; }) || { gb_per_user_month: 100, speed_mbps: 30, label: '' };
    var neededGB = a.neededGB != null ? a.neededGB : Math.round((a.users || 1) * profile.gb_per_user_month);
    /* mobile lines: cap the per-line estimate — a phone line never needs home-style quotas */
    if (a.need === 'mobile') neededGB = Math.min(neededGB, (a.users || 1) * 60);
    var neededSpeed = Math.max(profile.speed_mbps || 30, a.gaming ? 70 : 0, a.tv ? 70 : 0);
    var ctx = a.need === 'mobile' ? 'mobile' : 'home';

    var pool = [];
    S.getSystems(false).forEach(function (s) {
      S.visiblePackages(s).forEach(function (p) {
        if (!poolMatch(S, p, s, a.need)) return;
        if (p.period === 'once' || p.category === 'device') return;
        if (p.category === 'addon' || /add-?on/i.test(p.name)) return; /* top-ups are never a standalone recommendation */
        /* billing is a hard filter via the shared store classifier (Mission
           Phase 3): كارت choices never surface فاتورة packages (and vice
           versa), corporate stays out of consumer recommendations */
        var _grp = S.groupOfPackage ? S.groupOfPackage(p, s) : null;
        if (a.billing === 'prepaid' && _grp !== 'card') return;
        if (a.billing === 'postpaid' && _grp !== 'bill') return;
        if (_grp === 'corp' && a.need !== 'business') return;
        if (a.billing && S.groupBasis && S.groupBasis(p, s).uncertain && p.billing == null) return;
        var _b = S.priceBreakdown ? S.priceBreakdown(p) : null;
        var price = _b ? _b.incl : S.priceOf(p);
        if (price == null) return;
        if (S.isGrandfather(p)) return;
        if (S.isRecommendable ? !S.isRecommendable(p, { billing: !!a.billing }) : (S.isSellable && !S.isSellable(p))) return;
        pool.push({ p: p, system: s, price: price, breakdown: _b });
      });
    });

    function hardFilter(list, quotaFloor, budgetMult) {
      return list.filter(function (x) {
        var q = S.quotaGB(x.p, ctx);
        if (budgetMult && a.budget && x.price > a.budget * budgetMult) return false;
        if (quotaFloor && neededGB > 0 && q != null && q < neededGB * quotaFloor) return false;
        /* data-driven need: calls/social bundles with no declared data quota can never satisfy it */
        if (neededGB >= 50 && q == null) return false;
        if (a.hasLandline === 'no' && (a.tech === 'none' || a.tech === 'unsure') && a.need === 'home' && (S.kbCategory ? S.kbCategory(x.p, x.system) : null) !== 'air') return false;
        return true;
      });
    }
    var cand = hardFilter(pool, 0.7, 1.25);
    if (cand.length < 3) cand = hardFilter(pool, 0.7, 1.5);
    if (cand.length < 3) cand = hardFilter(pool, 0.5, 1.25);
    if (cand.length < 3) cand = hardFilter(pool, 0, 0);
    if (!cand.length) cand = pool.filter(function (x) { return neededGB < 50 || S.quotaGB(x.p, ctx) != null; }).slice(0, 10);
    if (!cand.length) cand = pool.slice(0, 10);

    var egpVals = cand.map(function (x) { return S.egpPerGB(x.p, x.price, ctx); }).filter(function (v) { return v != null; });
    var egpMin = Math.min.apply(null, egpVals.concat([0])), egpMax = Math.max.apply(null, egpVals.concat([1]));

    function scoreItem(x) {
      var p = x.p, price = x.price, q = S.quotaGB(p, ctx);
      var reasons = [], score = 0;
      if (q != null && neededGB > 0) {
        var ratio = q / neededGB;
        if (ratio >= 1 && ratio <= 1.5) { score += 40; reasons.push('سعتها ' + S.quotaLabel(p) + ' بتغطي احتياجك التقديري (' + S.fmtQuota(neededGB) + ') بهامش مريح'); }
        else if (ratio > 1.5 && ratio <= 2.5) { score += 30; reasons.push('سعتها ' + S.quotaLabel(p) + ' أكبر من احتياجك (' + S.fmtQuota(neededGB) + ') ففيه مساحة للنمو'); }
        else if (ratio > 2.5) { score += 20; reasons.push('سعتها ' + S.quotaLabel(p) + ' كبيرة جدًا مقارنة باحتياجك (' + S.fmtQuota(neededGB) + ')'); }
        else if (ratio >= 0.7) { score += Math.round(18 + (ratio - 0.7) * 40); reasons.push('سعتها ' + S.quotaLabel(p) + ' قريبة من احتياجك التقديري (' + S.fmtQuota(neededGB) + ')'); }
        else if (ratio >= 0.5) { score += Math.round(ratio * 12) - 12; reasons.push('سعتها ' + S.quotaLabel(p) + ' أقل من احتياجك التقديري (' + S.fmtQuota(neededGB) + ') — ممكن تحتاج باقة إضافية'); }
        else { score += Math.round(ratio * 12) - 25; reasons.push('⚠️ سعتها ' + S.quotaLabel(p) + ' أقل بكتير من احتياجك التقديري (' + S.fmtQuota(neededGB) + ') — مش هتكفي استخدامك'); }
      } else if (neededGB > 0) {
        score -= 30; reasons.push('⚠️ باقة مكالمات/سوشيال أساسًا من غير سعة إنترنت معلنة — مش مناسبة لاحتياج بيانات');
      } else if (p.minutes_local_gov || p.minutes_local || p.units || p.local_minutes_and_sms) {
        score += 25; reasons.push('باقة مكالمات/وحدات مناسبة لاستخدامك');
      }
      if (p.speed_mbps) {
        if (p.speed_mbps >= neededSpeed) { score += 15; reasons.push('سرعتها ' + p.speed_mbps + ' ميجا مناسبة لاستخدامك'); }
        else { score += 6; reasons.push('سرعتها ' + p.speed_mbps + ' ميجا أقل من المثالي لاستخدامك (' + neededSpeed + ' ميجا)'); }
      }
      var eg = S.egpPerGB(p, price, ctx);
      if (eg != null && egpMax > egpMin) {
        var eff = 20 * (1 - (eg - egpMin) / (egpMax - egpMin));
        score += eff;
        if (eff >= 16) reasons.push('سعر الوحدة فيها ' + S.unitPriceLabel(p, price, ctx) + ' — من الأوفر في فئتها');
      }
      /* Amr Option B: a monthly budget contains monthly packages only;
         non-monthly periods are comparison-only, never «جوه ميزانيتك» */
      var _isMonthlyP = x.breakdown ? x.breakdown.period_normalized === 'monthly' : ((p.period || 'monthly') === 'monthly');
      if (a.budget) {
        if (!_isMonthlyP) { reasons.push('📅 باقة غير شهرية — خارج الميزانية الشهرية (للمقارنة فقط بمكافئها الشهري، وتُدفع مقدمًا عن فترتها)'); }
        else if (price <= a.budget) { score += 15; reasons.push('سعرها ' + S.fmtMoney(price) + ' جنيه جوه ميزانيتك (' + a.budget + ' جنيه)'); }
        else { score += Math.max(0, Math.round(15 - (price / a.budget - 1) * 30)); reasons.push('⚠️ سعرها ' + S.fmtMoney(price) + ' جنيه — فوق ميزانيتك (' + a.budget + ' جنيه) بـ' + S.fmtMoney(Math.round((price - a.budget) * 100) / 100) + ' جنيه (' + Math.round((price / a.budget - 1) * 100) + '%)'); }
      } else score += 10;
      var feats = ((p.features || []).join(' ') + ' ' + (p.tags || []).join(' ') + ' ' + (p.family || '') + ' ' + p.name + ' ' + x.system.name_en).toLowerCase();
      if (a.gaming && (/sonic|gamerz|جيمينج|العاب/.test(feats))) { score += 18; reasons.push('مصممة للجيمينج بسرعة رفع عالية وزمن استجابة منخفض'); }
      if (a.tv && (/life|bein|osn|تلفزيون|كوره|كورة|iptv/.test(feats) || x.system.id === 'we-onehome' || x.system.id === 'we-life')) { score += 12; reasons.push('تشمل محتوى تلفزيوني/كورة يناسب طلبك'); }
      if (a.intl && (/دولي/.test(feats) || p.international_minutes)) { score += 10; reasons.push('فيها دقائق/مزايا دولية'); }
      if ((a.familyLines || 1) > 1 && (/gold|عيله|عائلة|مجموعة|مشاركة/.test(feats) || x.system.id === 'we-gold' || x.system.id === 'we-mix')) { score += 10; reasons.push('مناسبة لمشاركة العيلة على أكتر من خط'); }
      if (a.calls === 'high' && ((p.minutes_local_gov || 0) >= 1000 || (p.units || 0) >= 3000 || (p.local_minutes_and_sms || 0) >= 3000)) { score += 8; reasons.push('دقائقها/وحداتها كبيرة للي بيكلم كتير'); }
      if (a.hasLandline === 'no' && (S.kbCategory ? S.kbCategory(p, x.system) : null) === 'air') { score += 12; reasons.push('هوائية — مش محتاجة خط أرضي ولا تركيب'); }
      if (a.hasLandline === 'yes' && (S.kbCategory ? S.kbCategory(p, x.system) : null) === 'air') score -= 8;
      if (x.system.id === 'we-onehome' || x.system.id === 'onehome-enterprise') { score += 5; reasons.push('باقة شاملة: إنترنت + خط أرضي في فاتورة واحدة'); }
      var _over = a.budget && price > a.budget ? Math.round((price - a.budget) * 100) / 100 : 0;
      return {
        p: p, system: x.system, price: price, score: Math.round(score), reasons: reasons,
        first: x.breakdown ? x.breakdown.first_invoice : S.firstPayment(p), due: x.breakdown ? x.breakdown.due_at_contracting : S.firstPayment(p), breakdown: x.breakdown, year: x.breakdown ? x.breakdown.twelve_month_total : S.twelveMonth(p), egpGB: eg, quota: q,
        targets: S.targetCats(p), withinBudget: a.budget ? (_isMonthlyP && price <= a.budget) : true, annualComparison: !!(a.budget && !_isMonthlyP),
        overAmount: _over, overPct: _over ? Math.round((price / a.budget - 1) * 100) : 0,
        coversNeed: neededGB <= 0 || (q != null && q >= neededGB)
      };
    }
    var scored = cand.map(scoreItem).sort(function (x, y) { return y.score - x.score || x.price - y.price; });

    /* BUDGET HONESTY (Amr 2026-12-07): an over-budget package must never headline
       as the recommendation. In-budget options always rank first; the trophy/top
       treatment belongs only to an in-budget pick that covers the need. When no
       in-budget pick covers the need, the result leads with that fact and the
       closest over-budget options follow, labeled with the overage — never as
       a «ترشيح». States: ok (in-budget covers) | shortfall (in-budget exists,
       none covers) | none (nothing within budget) | nobudget. */
    function byScore(x, y) { return y.score - x.score || x.price - y.price; }
    var inB = scored.filter(function (s) { return s.withinBudget; }).sort(byScore);
    var overB = scored.filter(function (s) { return !s.withinBudget; }).sort(byScore);
    /* the hardFilter may have excluded every in-budget option — recover them
       from the full pool so the budget partition is never empty by accident */
    if (a.budget && !inB.length) {
      var _seenB = {};
      scored.forEach(function (s) { _seenB[s.p.id] = true; });
      inB = pool.filter(function (x) { return x.price <= a.budget && !_seenB[x.p.id]; }).map(scoreItem).sort(byScore);
    }
    var budgetState = 'nobudget';
    if (a.budget) {
      if (!inB.length) budgetState = 'none';
      else if (inB.some(function (s) { return s.coversNeed; })) budgetState = 'ok';
      else budgetState = 'shortfall';
    }
    /* largest in-budget quota (the shortfall headline pick), pool-wide —
       the candidate filter may exclude it, the headline must not */
    var _wbAll = a.budget ? pool.map(scoreItem).filter(function (s) { return s.withinBudget && s.quota != null && s.quota > 0; }).sort(function (x, y) { return (y.quota - x.quota) || byScore(x, y); })[0] : null;
    if (_wbAll && !inB.some(function (s) { return s.p.id === _wbAll.p.id; })) inB.push(_wbAll);
    if (a.budget && budgetState === 'none' && inB.length) budgetState = inB.some(function (s) { return s.coversNeed; }) ? 'ok' : 'shortfall';
    /* cheapest package that actually covers the need, pool-wide (the honest
       «closest» reference even when the candidate filter excluded it) */
    var _adqAll = pool.map(scoreItem).filter(function (s) { return s.coversNeed && s.quota != null; }).sort(function (x, y) { return x.price - y.price; })[0] || null;
    if (_adqAll && _adqAll.withinBudget) budgetState = a.budget ? 'ok' : budgetState;
    /* display order: in-budget first (covering picks first, then score; in
       shortfall the largest in-budget quota leads), over-budget after */
    var inOrdered;
    if (budgetState === 'shortfall' && _wbAll) inOrdered = [_wbAll].concat(inB.filter(function (s) { return s.p.id !== _wbAll.p.id; }));
    else inOrdered = inB.slice().sort(function (x, y) { return ((y.coversNeed ? 1 : 0) - (x.coversNeed ? 1 : 0)) || byScore(x, y); });
    /* over-budget display: the cheapest covering option first (the honest
       «closest that actually covers»), then the highest-scored near-misses —
       so the pick an employee might have quoted (e.g. 706.80 at +41%) is
       always visible WITH its overage label, never hidden or headlined */
    var _covOver = overB.filter(function (s) { return s.coversNeed; }).sort(function (x, y) { return x.price - y.price; })[0] || null;
    if (_adqAll && !_adqAll.withinBudget && (!_covOver || _adqAll.price < _covOver.price)) _covOver = _adqAll;
    var _nearMiss = overB.filter(function (s) { return !s.coversNeed; }).sort(byScore)[0] || null;
    var overOrdered = (_covOver ? [_covOver] : []).concat(_nearMiss ? [_nearMiss] : []).concat(overB.filter(function (s) { return (!_covOver || s.p.id !== _covOver.p.id) && (!_nearMiss || s.p.id !== _nearMiss.p.id); }));
    var top3;
    if (budgetState === 'nobudget') top3 = scored.slice(0, 3);
    else if (budgetState === 'none') top3 = [];
    else top3 = inOrdered.slice(0, 3);
    var overTop = budgetState === 'nobudget' ? [] : overOrdered.slice(0, 3);

    /* bundle savings vs separate (OneHome) */
    var ardySys = S.getSystem('we-ardy-home');
    var ardy = ardySys ? S.visiblePackages(ardySys).find(function (p) { return p.id === 'ardy-40-m' && (!S.isRecommendable || S.isRecommendable(p)); }) : null;
    var spaceSys = S.getSystem('we-space');
    scored.forEach(function (s) {
      if ((s.system.id === 'we-onehome') && ardy && s.quota && spaceSys) {
        var nearest = S.visiblePackages(spaceSys).filter(function (p) { return (!S.isRecommendable || S.isRecommendable(p)) && S.quotaGB(p) === s.quota && p.period === 'monthly'; })
          .sort(function (x, y) { return S.priceOf(x) - S.priceOf(y); })[0];
        if (nearest) {
          var separate = (S.priceBreakdown ? S.priceBreakdown(ardy).incl : S.priceOf(ardy)) + (S.priceBreakdown ? S.priceBreakdown(nearest).incl : S.priceOf(nearest));
          s.savingVsSeparate = Math.round((separate - s.price) * 100) / 100;
          s.separateNote = 'منفصل: ' + nearest.name + ' (' + S.fmtMoney(S.priceBreakdown ? S.priceBreakdown(nearest).incl : S.priceOf(nearest)) + ') + WE Ardy 40 (' + S.fmtMoney(S.priceBreakdown ? S.priceBreakdown(ardy).incl : S.priceOf(ardy)) + ') = ' + S.fmtMoney(separate);
        }
      }
    });

    var docs = ['بطاقة رقم قومي سارية (الاطلاع على الأصل)'];
    if (a.need === 'home' || a.need === 'landline' || a.need === 'bundle') docs.push('إثبات عنوان التركيب عند الطلب', 'استعلام إمكانية فنية على العنوان قبل التعاقد');
    if (a.need === 'business') docs.push('سجل تجاري وبطاقة ضريبية', 'بطاقة المفوض بالتوقيع');
    if (a.billing === 'postpaid') docs.push('إثبات قدرة على الدفع (ATP) أو مبلغ تأمين حسب الباقة');

    var _wb = _wbAll || null;
    var _adequate = _adqAll || null;
    /* the one-line budget reality every surface leads with (null when fine) */
    var budgetHeadline = null;
    if (budgetState === 'none') budgetHeadline = 'مفيش باقة في الميزانية دي (' + a.budget + ' جنيه) — الأقرب فوق الميزانية ومعروض تحت للمقارنة بس، مش ترشيح.';
    else if (budgetState === 'shortfall') budgetHeadline = 'مفيش باقة في الميزانية دي (' + a.budget + ' جنيه) بتغطي احتياج ' + S.fmtQuota(neededGB) + ' بالكامل — أكبر سعة جوه الميزانية ' + (_wb ? S.quotaLabel(_wb.p) : '') + '، والعميل يختار: يزوّد الميزانية أو يقبل سعة أقل مع باقة إضافية عند الحاجة.';
    return {
      neededGB: neededGB, neededSpeed: neededSpeed, profile: profile, withinBest: _wb, cheapestAdequate: _adequate,
      budgetState: budgetState, budgetHeadline: budgetHeadline, overBudget: overTop,
      math: (a.users || 1) + ' مستخدم × ' + profile.gb_per_user_month + ' جيجا (' + profile.label + ')' + (a.need === 'mobile' && (a.users || 1) * profile.gb_per_user_month > neededGB ? ' = ' + ((a.users || 1) * profile.gb_per_user_month) + '، وبحد تقديري 60 جيجا للخط الواحد = ' : ' = ') + neededGB + ' جيجا/شهر',
      top: top3[0] || null, alternatives: top3.slice(1), all: (budgetState === 'nobudget' ? scored : inOrdered.concat(overOrdered)).slice(0, 8), documents: docs
    };
  }

  function pitchFor(S, rec, a) {
    if (!rec) return '';
    var p = rec.p, lines = [];
    /* budget honesty in the sales script itself: an over-budget pick is never
       pitched as «أنسب باقة» without the budget reality first (Amr 2026-12-07) */
    if (a && a.budget && rec.price > a.budget) {
      lines.push('بصراحة معاك: مفيش باقة في حدود ميزانيتك (' + a.budget + ' جنيه) بتغطي احتياجك بالكامل، وأقرب باقة بتغطيه هي ' + p.name + ' من نظام ' + rec.system.name_ar + ' بسعر ' + S.fmtMoney(rec.price) + ' جنيه شهريًا شامل الضريبة — فوق الميزانية بـ' + S.fmtMoney(Math.round((rec.price - a.budget) * 100) / 100) + ' جنيه (' + Math.round((rec.price / a.budget - 1) * 100) + '%). القرار ليك: تزود الميزانية أو تاخد سعة أقل وتكمل بباقة إضافية عند الحاجة.');
    } else {
      lines.push('بناءً على استخدامك، أنسب باقة ليك هي ' + p.name + ' من نظام ' + rec.system.name_ar + ' بسعر ' + S.fmtMoney(rec.price) + ' جنيه شهريًا شامل الضريبة.');
    }
    if (rec.quota) {
      var _need = a && a._neededGB, _ratio = _need ? rec.quota / _need : 1;
      var _covTxt = !_need || _ratio >= 1 ? '، وده بيغطي احتياجك الشهري التقديري.' : _ratio >= 0.7 ? '، وهي قريبة من احتياجك التقديري بس أقل منه شوية، فخلي بالك من استهلاك آخر الشهر.' : '، وخلي بالك إن سعتها أقل من احتياجك التقديري فممكن تحتاج باقة إضافية آخر الشهر.';
      lines.push('سعتها ' + S.quotaLabel(p) + (p.speed_mbps ? ' بسرعة ' + p.speed_mbps + ' ميجا' : '') + _covTxt);
    }
    lines.push('أول فاتورة ' + S.fmtMoney(rec.first) + ' جنيه' + (rec.due != null && rec.due !== rec.first ? '، والمستحق عند التعاقد ' + S.fmtMoney(rec.due) + ' جنيه شامل التأمين/سعر الخط إن وجد' : '') + '، وبعد كده ' + S.fmtMoney(rec.price) + ' جنيه كل شهر.');
    if (p.staff50_price_incl) lines.push('ملحوظة للموظف (مش للعميل): السعر المعروض قبل الخصم، وبعد خصم الموظفين 50% بيكون ' + S.fmtMoney(p.staff50_price_incl) + ' جنيه شامل الضريبة.');
    else if (rec.system && rec.system.id === 'we-gold') lines.push('ملحوظة للموظف (مش للعميل): خصم الموظفين 50% يبدأ من باقة 600 — الباقة دي بسعر واحد مفيهوش خصم موظفين.');
    if (rec.savingVsSeparate > 0) lines.push('وكمان هتوفر ' + S.fmtMoney(rec.savingVsSeparate) + ' جنيه شهريًا مقارنة بشراء الخدمات منفصلة.');
    lines.push('تحب أبدأ إجراءات التعاقد دلوقتي؟');
    return lines.join(' ');
  }

  function objectionsFor(S, rec) {
    if (!rec) return [];
    return [
      { q: 'غالية عليّا', a: 'أفهمك، بس خليني أوضح: سعر الوحدة فيها ' + (S.unitPriceLabel(rec.p, rec.price) || '—') + '، ولو قارنتها بباقة أصغر هتلاقي نفسك بتشتري باقات إضافية آخر الشهر وتدفع أكتر. دي بتغطيك الشهر كله من غير مفاجآت.' },
      { q: 'هفكر وأرجعلك', a: 'خد وقتك طبعًا. بس خليك فاكر إن الأسعار والعروض بتتغير، وأنا أقدر أبدأ الاستعلام الفني دلوقتي من غير أي التزام عشان نعرف الإمكانية المتاحة عندك.' },
      { q: 'عندي عرض من شركة تانية', a: 'قارن دايمًا السعر النهائي شامل الضريبة وسعر الجيجا الفعلي وسرعة الرفع. باقة ' + rec.p.name + ' بـ' + S.fmtMoney(rec.price) + ' جنيه شامل الضريبة، وأول فاتورة ' + S.fmtMoney(rec.first) + ' جنيه' + (rec.due != null && rec.due !== rec.first ? ' والمستحق عند التعاقد ' + S.fmtMoney(rec.due) + ' جنيه' : '') + '. لو جبتلي العرض التاني أقدر أقارنهولك رقم برقم.' }
    ];
  }

  function whatsappSummary(S, rec, a, math) {
    if (!rec) return '';
    var p = rec.p, L = [];
    L.push('🌐 ترشيح باقة WE');
    L.push('النظام: ' + rec.system.name_ar);
    L.push('الباقة: ' + p.name);
    if (rec.quota) L.push('السعة: ' + S.quotaLabel(p) + (p.speed_mbps ? ' — سرعة ' + p.speed_mbps + ' ميجا' : ''));
    L.push('السعر الشهري شامل الضريبة: ' + S.fmtMoney(rec.price) + ' جنيه' + (p.staff50_price_incl ? ' (قبل الخصم)' : ''));
    if (p.staff50_price_incl) L.push('👔 السعر بعد خصم الموظفين 50%: ' + S.fmtMoney(p.staff50_price_incl) + ' جنيه شامل الضريبة');
    else if (rec.system && rec.system.id === 'we-gold') L.push('👔 خصم الموظفين 50% يبدأ من باقة 600');
    if (a && a.budget && rec.price > a.budget) L.push('⚠️ فوق الميزانية (' + a.budget + ' جنيه) بـ' + S.fmtMoney(Math.round((rec.price - a.budget) * 100) / 100) + ' جنيه (' + Math.round((rec.price / a.budget - 1) * 100) + '%) — أقرب اختيار بيغطي الاحتياج، مش ترشيح جوه الميزانية');
    L.push('أول فاتورة: ' + S.fmtMoney(rec.first) + ' جنيه' + (p.staff50_price_incl ? ' (على السعر قبل الخصم)' : '')); if (rec.due != null && rec.due !== rec.first) L.push('المستحق عند التعاقد: ' + S.fmtMoney(rec.due) + ' جنيه (يشمل التأمين/سعر الخط إن وجد، والتأمين ليس اشتراكًا شهريًا)'); if (rec.breakdown && rec.breakdown.deposit) L.push('المبلغ التأميني: ' + S.fmtMoney(rec.breakdown.deposit) + ' جنيه');
    if (math) L.push('حساب الاحتياج: ' + math);
    rec.reasons.slice(0, 3).forEach(function (r) { L.push('• ' + r); });
    if (p.code) L.push('كود الاشتراك: ' + p.code);
    L.push((S.sourceLine ? S.sourceLine(p, rec.system) + ' — ' : '') + S.SOURCE_NOTE);
    return L.join('\n');
  }

  var api = { recommend: recommend, pitchFor: pitchFor, objectionsFor: objectionsFor, whatsappSummary: whatsappSummary, POOLS: POOLS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WEAdvisor = api;
})(typeof window !== 'undefined' ? window : globalThis);
