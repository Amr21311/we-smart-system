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

  function recommend(S, a) {
    var K = S.state.K;
    var profile = (K.usage_profiles || []).find(function (u) { return u.id === a.profileId; }) || { gb_per_user_month: 100, speed_mbps: 30, label: '' };
    var neededGB = a.neededGB != null ? a.neededGB : Math.round((a.users || 1) * profile.gb_per_user_month);
    /* mobile lines: cap the per-line estimate — a phone line never needs home-style quotas */
    if (a.need === 'mobile') neededGB = Math.min(neededGB, (a.users || 1) * 60);
    var neededSpeed = Math.max(profile.speed_mbps || 30, a.gaming ? 70 : 0, a.tv ? 70 : 0);
    var ctx = a.need === 'mobile' ? 'mobile' : 'home';

    var poolIds = POOLS[a.need] || POOLS.home;
    var pool = [];
    S.getSystems(false).forEach(function (s) {
      if (poolIds.indexOf(s.id) === -1) return;
      S.visiblePackages(s).forEach(function (p) {
        if (p.period === 'once' || p.category === 'device') return;
        if (a.billing === 'prepaid' && p.billing === 'postpaid') return;
        if (a.billing === 'postpaid' && p.billing === 'prepaid') return;
        var price = S.priceOf(p);
        if (price == null) return;
        if (S.isGrandfather(p)) return; /* grandfather/check packages are never recommended */
        pool.push({ p: p, system: s, price: price });
      });
    });

    function hardFilter(list, quotaFloor, budgetMult) {
      return list.filter(function (x) {
        var q = S.quotaGB(x.p, ctx);
        if (budgetMult && a.budget && x.price > a.budget * budgetMult) return false;
        if (quotaFloor && neededGB > 0 && q != null && q < neededGB * quotaFloor) return false;
        /* data-driven need: calls/social bundles with no declared data quota can never satisfy it */
        if (neededGB >= 50 && q == null) return false;
        if (a.hasLandline === 'no' && (a.tech === 'none' || a.tech === 'unsure') && a.need === 'home' && x.system.id !== 'we-air') return false;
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
      if (a.budget) {
        if (price <= a.budget) { score += 15; reasons.push('سعرها ' + S.fmtMoney(price) + ' جنيه جوه ميزانيتك (' + a.budget + ' جنيه)'); }
        else { score += Math.max(0, Math.round(15 - (price / a.budget - 1) * 30)); reasons.push('سعرها ' + S.fmtMoney(price) + ' جنيه أعلى شوية من ميزانيتك (' + a.budget + ' جنيه)'); }
      } else score += 10;
      var feats = ((p.features || []).join(' ') + ' ' + (p.tags || []).join(' ') + ' ' + (p.family || '') + ' ' + p.name + ' ' + x.system.name_en).toLowerCase();
      if (a.gaming && (/sonic|gamerz|جيمينج|العاب/.test(feats))) { score += 18; reasons.push('مصممة للجيمينج بسرعة رفع عالية وزمن استجابة منخفض'); }
      if (a.tv && (/life|bein|osn|تلفزيون|كوره|كورة|iptv/.test(feats) || x.system.id === 'we-onehome' || x.system.id === 'we-life')) { score += 12; reasons.push('تشمل محتوى تلفزيوني/كورة يناسب طلبك'); }
      if (a.intl && (/دولي/.test(feats) || p.international_minutes)) { score += 10; reasons.push('فيها دقائق/مزايا دولية'); }
      if ((a.familyLines || 1) > 1 && (/gold|عيله|عائلة|مجموعة|مشاركة/.test(feats) || x.system.id === 'we-gold' || x.system.id === 'we-mix')) { score += 10; reasons.push('مناسبة لمشاركة العيلة على أكتر من خط'); }
      if (a.calls === 'high' && ((p.minutes_local_gov || 0) >= 1000 || (p.units || 0) >= 3000 || (p.local_minutes_and_sms || 0) >= 3000)) { score += 8; reasons.push('دقائقها/وحداتها كبيرة للي بيكلم كتير'); }
      if (a.hasLandline === 'no' && x.system.id === 'we-air') { score += 12; reasons.push('هوائية — مش محتاجة خط أرضي ولا تركيب'); }
      if (a.hasLandline === 'yes' && x.system.id === 'we-air') score -= 8;
      if (x.system.id === 'we-onehome' || x.system.id === 'onehome-enterprise') { score += 5; reasons.push('باقة شاملة: إنترنت + خط أرضي في فاتورة واحدة'); }
      return {
        p: p, system: x.system, price: price, score: Math.round(score), reasons: reasons,
        first: S.firstPayment(p), year: S.twelveMonth(p), egpGB: eg, quota: q,
        targets: S.targetCats(p), withinBudget: a.budget ? price <= a.budget : true
      };
    }
    var scored = cand.map(scoreItem).sort(function (x, y) { return y.score - x.score || x.price - y.price; });

    /* within-budget guarantee: top 3 must include a within-budget option when one
       exists anywhere in the pool (hardFilter may have excluded them all). */
    var top3 = scored.slice(0, 3);
    if (a.budget && top3.length && !top3.some(function (s) { return s.withinBudget; })) {
      var inTop = {};
      top3.forEach(function (s) { inTop[s.p.id] = true; });
      var wbPool = pool.filter(function (x) { return x.price <= a.budget && !inTop[x.p.id]; }).map(scoreItem);
      /* only promote a within-budget pick that actually covers the data need */
      var wb = wbPool.filter(function (s) { return neededGB < 50 || (s.quota != null && s.quota >= neededGB * 0.7); })
        .sort(function (x, y) { return y.score - x.score || x.price - y.price; })[0];
      if (wb) {
        wb.reasons.unshift('✅ اختيار جوه ميزانيتك (' + a.budget + ' جنيه)');
        top3 = [top3[0], top3[1], wb].filter(Boolean);
      }
    }

    /* bundle savings vs separate (OneHome) */
    var ardySys = S.getSystem('we-ardy-home');
    var ardy = ardySys ? S.visiblePackages(ardySys).find(function (p) { return p.id === 'ardy-40-m'; }) : null;
    var spaceSys = S.getSystem('we-space');
    scored.forEach(function (s) {
      if ((s.system.id === 'we-onehome') && ardy && s.quota && spaceSys) {
        var nearest = S.visiblePackages(spaceSys).filter(function (p) { return S.quotaGB(p) === s.quota && p.period === 'monthly'; })
          .sort(function (x, y) { return S.priceOf(x) - S.priceOf(y); })[0];
        if (nearest) {
          var separate = S.priceOf(ardy) + S.priceOf(nearest);
          s.savingVsSeparate = Math.round((separate - s.price) * 100) / 100;
          s.separateNote = 'منفصل: ' + nearest.name + ' (' + S.fmtMoney(S.priceOf(nearest)) + ') + WE Ardy 40 (' + S.fmtMoney(S.priceOf(ardy)) + ') = ' + S.fmtMoney(separate);
        }
      }
    });

    var docs = ['بطاقة رقم قومي سارية (الاطلاع على الأصل)'];
    if (a.need === 'home' || a.need === 'landline' || a.need === 'bundle') docs.push('إثبات عنوان التركيب عند الطلب', 'استعلام إمكانية فنية على العنوان قبل التعاقد');
    if (a.need === 'business') docs.push('سجل تجاري وبطاقة ضريبية', 'بطاقة المفوض بالتوقيع');
    if (a.billing === 'postpaid') docs.push('إثبات قدرة على الدفع (ATP) أو مبلغ تأمين حسب الباقة');

    var _wb = a.budget ? pool.filter(function (x) { return x.price <= a.budget; }).map(scoreItem).filter(function (s) { return s.quota != null && s.quota > 0; }).sort(function (x, y) { return (y.quota - x.quota) || (y.score - x.score); })[0] : null;
    var _adequate = scored.filter(function (s) { return s.quota != null && neededGB > 0 && s.quota >= neededGB; }).sort(function (x, y) { return x.price - y.price; })[0] || null;
    return {
      neededGB: neededGB, neededSpeed: neededSpeed, profile: profile, withinBest: _wb || null, cheapestAdequate: _adequate,
      math: (a.users || 1) + ' مستخدم × ' + profile.gb_per_user_month + ' جيجا (' + profile.label + ')' + (a.need === 'mobile' && (a.users || 1) * profile.gb_per_user_month > neededGB ? ' = ' + ((a.users || 1) * profile.gb_per_user_month) + '، وبحد تقديري 60 جيجا للخط الواحد = ' : ' = ') + neededGB + ' جيجا/شهر',
      top: top3[0] || null, alternatives: top3.slice(1), all: scored.slice(0, 8), documents: docs
    };
  }

  function pitchFor(S, rec, a) {
    if (!rec) return '';
    var p = rec.p, lines = [];
    lines.push('بناءً على استخدامك، أنسب باقة ليك هي ' + p.name + ' من نظام ' + rec.system.name_ar + ' بسعر ' + S.fmtMoney(rec.price) + ' جنيه شهريًا شامل الضريبة.');
    if (rec.quota) {
      var _need = a && a._neededGB, _ratio = _need ? rec.quota / _need : 1;
      var _covTxt = !_need || _ratio >= 1 ? '، وده بيغطي احتياجك الشهري التقديري.' : _ratio >= 0.7 ? '، وهي قريبة من احتياجك التقديري بس أقل منه شوية، فخلي بالك من استهلاك آخر الشهر.' : '، وخلي بالك إن سعتها أقل من احتياجك التقديري فممكن تحتاج باقة إضافية آخر الشهر.';
      lines.push('سعتها ' + S.quotaLabel(p) + (p.speed_mbps ? ' بسرعة ' + p.speed_mbps + ' ميجا' : '') + _covTxt);
    }
    lines.push('أول دفعة عند التعاقد ' + S.fmtMoney(rec.first) + ' جنيه، وبعد كده ' + S.fmtMoney(rec.price) + ' جنيه كل شهر.');
    if (rec.savingVsSeparate > 0) lines.push('وكمان هتوفر ' + S.fmtMoney(rec.savingVsSeparate) + ' جنيه شهريًا مقارنة بشراء الخدمات منفصلة.');
    lines.push('تحب أبدأ إجراءات التعاقد دلوقتي؟');
    return lines.join(' ');
  }

  function objectionsFor(S, rec) {
    if (!rec) return [];
    return [
      { q: 'غالية عليّا', a: 'أفهمك، بس خليني أوضح: سعر الوحدة فيها ' + (S.unitPriceLabel(rec.p, rec.price) || '—') + '، ولو قارنتها بباقة أصغر هتلاقي نفسك بتشتري باقات إضافية آخر الشهر وتدفع أكتر. دي بتغطيك الشهر كله من غير مفاجآت.' },
      { q: 'هفكر وأرجعلك', a: 'خد وقتك طبعًا. بس خليك فاكر إن الأسعار والعروض بتتغير، وأنا أقدر أبدأ الاستعلام الفني دلوقتي من غير أي التزام عشان نعرف الإمكانية المتاحة عندك.' },
      { q: 'عندي عرض من شركة تانية', a: 'قارن دايمًا السعر النهائي شامل الضريبة وسعر الجيجا الفعلي وسرعة الرفع. باقة ' + rec.p.name + ' بـ' + S.fmtMoney(rec.price) + ' جنيه شامل الضريبة، وأول دفعة ' + S.fmtMoney(rec.first) + ' جنيه بس. لو جبتلي العرض التاني أقدر أقارنهولك رقم برقم.' }
    ];
  }

  function whatsappSummary(S, rec, a, math) {
    if (!rec) return '';
    var p = rec.p, L = [];
    L.push('🌐 ترشيح باقة WE');
    L.push('النظام: ' + rec.system.name_ar);
    L.push('الباقة: ' + p.name);
    if (rec.quota) L.push('السعة: ' + S.quotaLabel(p) + (p.speed_mbps ? ' — سرعة ' + p.speed_mbps + ' ميجا' : ''));
    L.push('السعر الشهري شامل الضريبة: ' + S.fmtMoney(rec.price) + ' جنيه');
    L.push('أول دفعة عند التعاقد: ' + S.fmtMoney(rec.first) + ' جنيه');
    if (math) L.push('حساب الاحتياج: ' + math);
    rec.reasons.slice(0, 3).forEach(function (r) { L.push('• ' + r); });
    if (p.code) L.push('كود الاشتراك: ' + p.code);
    L.push('الأسعار من ملف All In One (نوفمبر 2026) — التأكيد النهائي عند التعاقد في الفرع.');
    return L.join('\n');
  }

  var api = { recommend: recommend, pitchFor: pitchFor, objectionsFor: objectionsFor, whatsappSummary: whatsappSummary, POOLS: POOLS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WEAdvisor = api;
})(typeof window !== 'undefined' ? window : globalThis);
