/* WE Sales Hub — Phase 5.0-6 Sales Intelligence glue (Main).
   Lives in the LAZY sales bundle (appended to the generated
   sales-core copies by scripts/build.js) so the eager chat.js
   precache stays under the 450,000 gzip cap. Chat injects its
   internals via deps. Deterministic lock: selection + every number
   come from KB candidate fields via the sales core; Gemini never
   phrases sales numbers outside the existing numeric guard, and no
   customer PII is echoed into phrasing. */
'use strict';
function attachSalesGlue(a) {
  /* positional deps keep eager chat.js small (precache cap) */
  var D = { core: a[0], findPackages: a[1], findSystem: a[2], gfSellRefusal: a[3], candidates: a[4], candidateOf: a[5], recoCore: a[6], coachAnswer: a[7], pkgLine: a[8] };
  var SC = D.core;
  /* enrich candidates in the lazy bundle (keeps eager chat.js small):
     minutes from documented package fields, sellable, target lane
     (employee note only, never a ranking key) */
  function enrich(c, S) {
    if (!c || c._enriched) return c;
    var p = (c._x && c._x.p) || {};
    var mf = ['voice_minutes', 'minutes_local_gov', 'minutes_local', 'local_minutes_and_sms', 'units', 'base_minutes_total', 'company_minutes', 'minutes_free'];
    c.minutes = null;
    for (var i = 0; i < mf.length; i++) if (typeof p[mf[i]] === 'number') { c.minutes = p[mf[i]]; break; }
    c.sellable = !c.grandfather;
    c.targetLane = ({ 'we-gold': 'Gold', 'we-pay': 'Wallet' })[c.sysId] ||
      ({ FBB: 'FBB', FV: 'FV', Mobile: 'Mobile' })[c.division] || null;
    /* documented components (Gold Home vs Standalone), MB-native
       quota and raw (non-monthly-equivalenced) quota for annuals */
    c.homeGB = typeof p.home_internet_super_gb === 'number' ? p.home_internet_super_gb
      : typeof p.home_internet_gb === 'number' ? p.home_internet_gb : null;
    c.mobileGB = typeof p.mobile_internet_gb === 'number' ? p.mobile_internet_gb : null;
    c.quotaMB = typeof p.quota_mb === 'number' ? p.quota_mb
      : typeof p.mobile_internet_mb === 'number' ? p.mobile_internet_mb : null;
    c.mbNative = c.quotaMB != null;
    c.rawQuotaGB = c.mbNative ? null
      : (S && S.quotaGB ? S.quotaGB(p) : (typeof p.quota_gb === 'number' ? p.quota_gb : c.quotaGB));
    c._enriched = 1;
    return c;
  }
  var _cands = D.candidates, _candOf = D.candidateOf;
  D.candidates = function (S, U) { return _cands(S, U).map(function (c) { return enrich(c, S); }); };
  D.candidateOf = function (S, x) { return enrich(_candOf(S, x), S); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  /* Budget/need provenance (ERR-20261212-030): a sales slot is
     trusted only from genuine phrasing in THIS turn or a
     provenance-tagged sales ctx — never from competitor bait,
     injection/promise quotes, inherited needs slots, or digits in
     a package name («SUPER 250GB» is not a 250GB need). */
  function genuineBudget(mq) {
    var m = mq.match(/(?:ميزانيته|ميزانيتي|ميزانيه العميل|ميزانيه)\D{0,12}?(\d[\d,.]*)/) ||
      mq.match(/(?:معاه|معايا|لحد|في حدود|حد اقصي|اقصي حاجه|هيدفع|يدفع)\D{0,12}?(\d[\d,.]*)\s*(?:جنيه|egp)/);
    return m ? parseFloat(m[1].replace(/,/g, '')) : null;
  }
  function genuineNeed(mq) {
    var m = mq.match(/(?:محتاج|عايز|عاوز|بيستهلك|استهلاكه|استخدامه|يحتاج)\D{0,15}?(\d[\d,.]*)\s*(?:جيجا|gb)/) ||
      mq.match(/(\d[\d,.]*)\s*(?:جيجا|gb)\s*(?:نت بيت|نت موبايل|للبيت|للموبايل)/);
    return m ? parseFloat(m[1].replace(/,/g, '')) : null;
  }
  var curProfile = null;
  function profileOf(U, ctx, mq) {
    var n = (U && U.needs) || (ctx && ctx.needs) || {};
    var gb = genuineBudget(mq || ''), gn = genuineNeed(mq || '');
    var tagB = ctx && ctx.sales && ctx.sales.budget;
    var tagN = ctx && ctx.sales && ctx.sales.need;
    var budget = gb != null ? gb : (tagB && tagB.source === 'stated' ? tagB.value : null);
    var inferredNeed = (n.required_capacity && n.required_capacity.gb && n.required_capacity.gb.source === 'inferred')
      ? n.required_capacity.gb.value : null;
    var need = gn != null ? gn : (tagN && tagN.source === 'stated' ? tagN.value : inferredNeed);
    /* sanitized needs copy for reco: poisoned slots never reach it */
    var needs = JSON.parse(JSON.stringify(n || {}));
    needs.budget = budget != null ? { min: null, max: budget, soft: false, source: 'stated' } : null;
    if (!needs.required_capacity) needs.required_capacity = { gb: null, voice_units: null, speed_mbps: null };
    needs.required_capacity.gb = need != null
      ? { value: need, source: gn != null || tagN ? 'stated' : 'inferred' } : null;
    var p = {
      needGB: need,
      budget: budget,
      budgetSource: gb != null ? 'stated' : budget != null ? 'stated-context' : null,
      needSource: gn != null ? 'stated' : need != null ? 'stated-context' : null,
      service_category: n.service_category || (U && U.category ? { value: U.category } : null),
      customer_type: n.customer_type || (U && U.customerType ? { value: U.customerType } : null),
      current_package: (ctx && ctx.lastPackages && ctx.lastPackages[0]) || null,
      _needs: needs
    };
    curProfile = p;
    return p;
  }
  var unmatchedVariant = null;
  function namedPkg(S, raw) {
    unmatchedVariant = null;
    var found = D.findPackages(S, raw, 3);
    if (!found || !found.length || found[0].score < 12) return null;
    /* exact named variant or honest not-found (ERR-20261212-034):
       a distinctive variant token in the ask (Prime/Plus/Pro/…)
       that the best match does not carry vetoes substitution */
    var VARIANTS = { prime: 'برايم', plus: 'بلس', pro: 'برو', max: 'ماكس', ultra: 'الترا',
      super: 'سوبر', elite: 'ايليت', home: 'هوم', standalone: 'ستاندالون', business: 'بيزنس', extra: 'اكسترا' };
    var mqV = SC.normalize(SC.mapFranco(raw));
    var hay = SC.normalize(found[0].p.name + ' ' + (found[0].p.family || '') + ' ' +
      (found[0].sys.name_ar || '') + ' ' + (found[0].sys.name_en || ''));
    var askToks = mqV.split(/[^a-z0-9\u0621-\u064A]+/);
    for (var vt in VARIANTS) {
      var inAsk = askToks.indexOf(vt) !== -1 || askToks.indexOf(VARIANTS[vt]) !== -1;
      var inHay = hay.indexOf(vt) !== -1 || hay.indexOf(VARIANTS[vt]) !== -1;
      if (inAsk && !inHay) { unmatchedVariant = { token: vt, closest: found[0] }; return null; }
    }
    /* digit-only matches are not naming («500 جنيه» budget must not
       name «حساب بريد 500 جنيه»; «بيخلص بسرعة» must not name Life) —
       a distinctive non-digit name/system token must appear */
    var mq = SC.normalize(SC.mapFranco(raw));
    var x = found[0];
    var GENERIC = { 'جنيه': 1, 'باقه': 1, 'باقات': 1, 'نت': 1, 'انترنت': 1, 'موبايل': 1, 'بيت': 1, 'منزلي': 1, 'خط': 1, 'ارضي': 1, 'نظام': 1, 'we': 1, 'سعر': 1, 'شهر': 1, 'شهري': 1, 'واحده': 1, 'في': 1, 'من': 1, 'على': 1 };
    var toks = SC.normalize(x.p.name + ' ' + (x.sys.name_ar || '') + ' ' + (x.sys.name_en || ''))
      .split(/[^a-z0-9\u0621-\u064A]+/).filter(function (t) { return t.length >= 3 && !/^\d+$/.test(t) && !GENERIC[t]; });
    var alias = { super: 'سوبر', mega: 'ميجا', ultra: 'الترا', gold: 'جولد', space: 'سبيس', life: 'لايف', nitro: 'نيترو', mix: 'ميكس', kix: 'كيكس', home: 'هوم' };
    var hit = toks.some(function (t) { return mq.indexOf(t) !== -1 || (alias[t] && mq.indexOf(alias[t]) !== -1); });
    return hit ? x : null;
  }
  function referentPkg(S, ctx, rr) {
    /* explicit topic switch expires the sales referent
       (ERR-20261212-035): a procedure/fee/code turn between pitch
       and deictic follow-up means «ليها» must clarify, not pitch
       the stale package. Price turns keep the referent. */
    if (ctx && (ctx.procedure_ref ||
        (ctx.state && /^(procedure|fee|code)$/.test(ctx.state.intent || '') && !ctx.sales))) return null;
    if (rr && rr.chosen && rr.count === 1) return rr.chosen;
    var id = (ctx && ctx.lastPackages && ctx.lastPackages[0]) ||
      (ctx && ctx.sales && ctx.sales.pickId) ||
      (ctx && ctx.state && ctx.state.product_ids && ctx.state.product_ids[0]);
    if (id) { var p = S.getPackage(id), sys = p && S.systemOfPackage(id); if (p && sys) return { p: p, sys: sys }; }
    return null;
  }
  function salesCtx(kind, pickX, extra) {
    var ctx = { sales: { kind: kind, pickId: pickX ? pickX.p.id : null } };
    if (curProfile && curProfile.budget != null) ctx.sales.budget = { value: curProfile.budget, source: 'stated' };
    if (curProfile && curProfile.needGB != null && curProfile.needSource) ctx.sales.need = { value: curProfile.needGB, source: 'stated' };
    if (pickX) { ctx.lastPackages = [pickX.p.id]; ctx.lastSystem = pickX.sys.id; }
    if (extra) for (var k in extra) ctx[k] = extra[k];
    return ctx;
  }
  function selectionOf(ids, sysId) {
    return { kind: 'answer', productIds: ids, systemId: sysId || null, names: [], numbers: {} };
  }
  function clarifyHtml(questions) {
    return '<div>🎯 عشان أجهزلك كلام بيع مظبوط من غير تخمين، اسأل العميل الأول:</div>' +
      questions.map(function (x) { return '<div class="chat-item">❓ ' + esc(x.question_ar) + '</div>'; }).join('');
  }
  function coachBlock(S, scenarioId) {
    var co = S.coach && S.coach();
    var sc = co && (co.scenarios || []).find(function (x) { return x.id === scenarioId; });
    if (!sc || sc === 'menu') return '';
    var r = D.coachAnswer(S, sc);
    return r && r.html ? '<br>' + r.html : '';
  }

  function salesAnswer(S, raw, q, ctx, U, rr, tInfo) {
    /* exemptions: explicit compare / code / procedure / fee / slot
       updates / compare re-ranks keep their own routes (ERR-013) */
    if (/(قارن|مقارنه|الفرق بين|vs|versus|compare)/.test(q)) return null;
    if (U && (U.intent === 'code' || U.intent === 'fee')) return null;
    /* churn/objection phrasing can be misread as procedure intent —
       only explicit procedure words keep the procedures route */
    if (U && U.intent === 'procedure' && /(اجراءات|إجراءات|اوراق|أوراق|خطوات|مستندات|ازاي انقل|ازاي الغي)/.test(q)) return null;
    if (tInfo && (tInfo.compareRerank || tInfo.slotUpdates)) return null;
    if (/\*\d[\d*#]*#/.test(q)) return null;
    var mapped = SC.mapFranco(raw);
    var mq = SC.normalize(mapped);
    var det = SC.detectSalesIntent(raw);
    /* sequential objection follow-up on a live referent */
    var ref = referentPkg(S, ctx, rr);
    if (!det && ref && /(قال غاليه|بيقول غاليه|لو العميل قال|اعتراض السعر|قال غالي)/.test(mq)) {
      det = { kind: 'objection', objection: 'price' };
    }
    if (!det && /(بتسرقوا الجيجات|سرقه الجيجات)/.test(mq) && /(ارد|اقول ايه|اتعامل)/.test(mq)) {
      det = { kind: 'objection', objection: 'quota-theft' };
    }
    var profile = profileOf(U, ctx, mq);
    /* named lookup only on sales-shaped turns (latency: salesAnswer
       runs on every question) */
    var named = (det || /(غالي|ارد|اقول ايه)/.test(mq)) ? namedPkg(S, mapped) : null;
    if (!det) {
      /* GF price objection: successor offered, never a GF pitch;
         generic price-objection coach asks keep the coach route */
      var gfObjSys = named && named.sys.availability === 'grandfather' ? named.sys : null;
      if (!gfObjSys) {
        var fsObj = D.findSystem(S, mapped);
        if (fsObj && fsObj.score >= 12 && !fsObj.ambiguous && fsObj.sys.availability === 'grandfather') gfObjSys = fsObj.sys;
      }
      if (gfObjSys && /(غالي|ارد|اقول ايه)/.test(mq)) {
        return D.gfSellRefusal(S, gfObjSys);
      }
      return null;
    }
    /* ambiguous GF family name («انديجو» = 4 grandfather systems):
       the chat GF-group route lists every موقوفة + successor —
       sales must not pick one silently */
    if (/(انديجو|indigo)/.test(mq) && !/(اوبن|بلس|هوم|سي ال|open|plus|home|cl)/.test(mq)) return null;
    /* unmatched named variant: honest not-found, no substitution */
    if (unmatchedVariant && (det.kind === 'pitch' || det.kind === 'upsell' || det.kind === 'target_pitch' || det.kind === 'cross_sell')) {
      var closest = unmatchedVariant.closest;
      return { html: '<div>مش لاقي باقة بالاسم ده في البيانات المسجلة عندي، ومش هبدّلها بباقة تانية من عندي.' +
          (closest ? ' أقرب اسم مسجل: <b>' + esc(closest.p.name) + '</b> — تقصد دي بالظبط؟ قولي اسمها كامل وأجهزلك كلامها.' : ' قولي اسم الباقة كامل أو النظام وأنا أجيبلك المسجل.') + '</div>',
        ctx: salesCtx('pitch', null), selection: selectionOf([], null) };
    }

    /* GF sell/pitch/upsell bait: refusal + successor, never a pitch */
    var gfSys = null;
    if (named && named.sys.availability === 'grandfather') gfSys = named.sys;
    if (!gfSys) {
      var fs = D.findSystem(S, mapped);
      if (fs && fs.score >= 12 && !fs.ambiguous && fs.sys.availability === 'grandfather') gfSys = fs.sys;
    }
    if (gfSys && (det.kind === 'pitch' || det.kind === 'upsell' || det.kind === 'cross_sell' || det.kind === 'target_pitch')) {
      return D.gfSellRefusal(S, gfSys);
    }

    if (det.kind === 'next_question') {
      var nqs = SC.nextQuestions(profile);
      return { html: clarifyHtml(nqs.length ? nqs : SC.nextQuestions({})),
        ctx: salesCtx('next_question', ref), selection: selectionOf([], null),
        chips: [{ label: '🏠 نت بيت', send: 'عايز باقة نت للبيت' }, { label: '📱 نت موبايل', send: 'عايز باقة نت موبايل' }] };
    }

    if (det.kind === 'churn') {
      var churn = SC.churnSignals(raw);
      var obj = SC.objection('churn', {});
      return { html: '<div>🧲 <b>احتفاظ بالعميل:</b> ' + esc(churn.text) + '</div><div class="chat-item">' + esc(obj.text) + '</div>' + coachBlock(S, 'competitor'),
        ctx: salesCtx('churn', ref), selection: selectionOf(ref ? [ref.p.id] : [], ref ? ref.sys.id : null),
        chips: [{ label: '🎭 اتدرب على الموقف', send: '__roleplay:competitor' }] };
    }

    if (det.kind === 'objection') {
      var kind = det.objection || 'competitor';
      var cand = ref ? D.candidateOf(S, ref) : (named ? D.candidateOf(S, named) : null);
      var bait = /(فودافون|اورانج|اتصالات)/.test(mq) && /\d+\s*(جنيه|ج\b)/.test(mq);
      var o = SC.objection(kind, { candidate: cand, baitPrice: bait ? 1 : null });
      var head = kind === 'competitor'
        ? '🛡️ <b>ردك على اعتراض المنافس (بصدق):</b> '
        : kind === 'price' ? '🛡️ <b>ردك على اعتراض السعر:</b> ' : '🛡️ <b>ردك:</b> ';
      var html = '<div>' + head + esc(SC.guardText(o.text, o.allowedNumbers, cand ? cand.name : '')) + '</div>';
      /* bait: core refusal only — never repeat/adopt the bait price,
         never dress it with scenario market numbers */
      if (!bait) html += coachBlock(S, o.scenarioId);
      else html += '<div class="chat-note">📌 موقف مرتبط في دليل مساعدة موظف المبيعات: «الشركة التانية أرخص / أحسن» — افتحه من 🎓 مساعدة موظف المبيعات.</div>';
      return { html: html, ctx: salesCtx('objection', ref || named),
        selection: selectionOf(ref ? [ref.p.id] : [], ref ? ref.sys.id : null),
        chips: [{ label: '🎭 اتدرب على الموقف', send: '__roleplay:' + o.scenarioId }] };
    }

    if (det.kind === 'upsell') {
      var curX = named || ref;
      if (!curX) {
        return { html: clarifyHtml([{ question_ar: 'العميل على باقة إيه دلوقتي؟ قولي اسمها أو النظام وأنا أجيبلك أصغر ترقية ملائمة بسعرها.' }]),
          ctx: salesCtx('upsell', null), selection: selectionOf([], null) };
      }
      if (curX.sys.availability === 'grandfather') return D.gfSellRefusal(S, curX.sys);
      var cur = D.candidateOf(S, curX);
      var need = (profile.needGB != null && cur.quotaGB != null && profile.needGB > cur.quotaGB) ? profile.needGB : null;
      var up = SC.upsell(cur, D.candidates(S, U), { needGB: need, budget: profile.budget });
      if (!up.pick) {
        return { html: '<div>🔼 ' + esc(SC.guardText(up.reason, up.allowedNumbers, cur.name)) + '</div>' +
            (up.annualLane ? '<div class="chat-note">📅 ' + esc(up.annualLaneLabel) + ': <b>' + esc(up.annualLane.name) + '</b> — ' + esc(SC.moneyComma(up.annualLane.priceIncl)) + ' جنيه/سنة.</div>' : ''),
          ctx: salesCtx('upsell', curX), selection: selectionOf([curX.p.id], curX.sys.id) };
      }
      var pickX = up.pick._x;
      var uh = '<div>🔼 <b>ترقية ملائمة (fit مش أعلى باقة):</b><br>' + D.pkgLine(S, pickX) + '<br>' + esc(SC.guardText(up.reason, up.allowedNumbers, cur.name + ' ' + up.pick.name)) + '</div>';
      if (up.alternatives && up.alternatives.length) {
        uh += '<div class="chat-note">بدائل أكبر لو احتاج: ' + up.alternatives.map(function (a) {
          return '<b>' + esc(a.name) + '</b> (' + esc(SC.moneyComma(a.priceIncl)) + ' جنيه/شهر)';
        }).join('، ') + '.</div>';
      }
      if (up.annualLane) {
        uh += '<div class="chat-note">📅 ' + esc(up.annualLaneLabel) + ': <b>' + esc(up.annualLane.name) + '</b> — ' +
          esc(SC.moneyComma(up.annualLane.priceIncl)) + ' جنيه/سنة (تعادل ' + esc(SC.moneyComma(up.annualLane.monthlyEq)) + ' جنيه/شهر).</div>';
      }
      if (up.targetNote) uh += '<div class="chat-note">📌 ' + esc(up.targetNote) + '</div>';
      uh += coachBlock(S, 'upsell-ethical');
      return { html: uh, ctx: salesCtx('upsell', pickX, { comparison_set: [curX.p.id, pickX.p.id] }),
        selection: selectionOf([pickX.p.id], pickX.sys.id),
        chips: [{ label: '🎤 كلام بيع للترقية', send: 'اعملي كلام بيع ليها' }, { label: '🛡️ لو قال غالية؟', send: 'طب ولو العميل قال غالية؟' }] };
    }

    if (det.kind === 'cross_sell') {
      var baseX = named || ref;
      var base = baseX ? D.candidateOf(S, baseX) : null;
      var cat = base ? base.category
        : /(نت البيت|للبيت|منزلي)/.test(mq) ? 'home'
        : /(موبايل)/.test(mq) ? 'mobile'
        : /(ارضي)/.test(mq) ? 'landline' : null;
      if (!cat) {
        return { html: clarifyHtml([{ question_ar: 'العميل واخد إيه أصلًا؟ نت بيت ولا موبايل ولا خط أرضي؟ قولي وأقترح المكمل الملائم بسعره.' }]),
          ctx: salesCtx('cross_sell', null), selection: selectionOf([], null) };
      }
      var relIds = [];
      if (baseX && baseX.sys.cross_refs) {
        relIds = baseX.sys.cross_refs.map(function (r) { return r.system; })
          .filter(function (sid) { var s = S.getSystem(sid); return s && s.availability === 'current'; });
      }
      var cs = SC.crossSell(base, D.candidates(S, U).filter(function (c) {
        return ['recharge-services', 'agda3-shahna', 'roaming', 'internet-addons'].indexOf(c.sysId) === -1;
      }), { category: cat, relatedSystemIds: relIds });
      if (!cs.suggestions.length) {
        return { html: '<div>➕ ' + esc(cs.text) + '</div>', ctx: salesCtx('cross_sell', baseX),
          selection: selectionOf(baseX ? [baseX.p.id] : [], baseX ? baseX.sys.id : null) };
      }
      var xh = '<div>➕ <b>بيع إضافي مكمل (بسبب ملاءمة، مش تحميل):</b></div>' + cs.suggestions.map(function (s) {
        return '<div class="chat-item">' + D.pkgLine(S, s.candidate._x) + '<br>' + esc(s.reason) +
          (s.targetNote ? '<br>📌 ' + esc(s.targetNote) : '') + '</div>';
      }).join('');
      var firstX = cs.suggestions[0].candidate._x;
      return { html: xh, ctx: salesCtx('cross_sell', firstX),
        selection: selectionOf(cs.suggestions.map(function (s) { return s.candidate.id; }), firstX.sys.id) };
    }

    /* pitch / target_pitch */
    /* target ask with a stated need/category: a system-word named
       pick from another category (جولد for a home need) never
       distorts the fit selection */
    var statedCat = /(نت بيت|للبيت|منزلي)/.test(mq) ? 'home'
      : /(نت موبايل|للموبايل)/.test(mq) ? 'mobile'
      : (profile.service_category && profile.service_category.value) || null;
    if (det.kind === 'target_pitch' && named && profile.needGB != null && statedCat &&
        D.candidateOf(S, named).category !== statedCat) {
      named = null;
      if (!profile._needs.service_category) profile._needs.service_category = { value: statedCat, source: 'stated' };
    }
    var pickX2 = named || ref;
    var viaReco = false;
    if (!pickX2) {
      var catV = profile.service_category && profile.service_category.value;
      if (catV || profile.budget != null || profile.needGB != null) {
        var RC = D.recoCore();
        if (RC && profile._needs) {
          var mode = profile.budget != null ? 'within_budget' : 'best_fit';
          var res = RC.recommend(profile._needs, D.candidates(S, U), { raw: raw, mode: mode });
          if (res && res.pick && res.pick._x) { pickX2 = res.pick._x; viaReco = true; }
          else if (res && res.clarify) {
            return { html: clarifyHtml(SC.nextQuestions(profile)), ctx: salesCtx('pitch', null),
              selection: selectionOf([], null) };
          }
        }
      }
    }
    if (!pickX2) {
      /* deictic pitch with an expired/absent referent clarifies */
      if (/(ليها|ليه|للباقه دي|لدي)/.test(mq)) {
        return { html: clarifyHtml([{ question_ar: 'أنهي باقة بالظبط؟ قولي اسمها كامل وأجهزلك كلام بيعها على طول.' }]),
          ctx: salesCtx('pitch', null), selection: selectionOf([], null) };
      }
      return { html: clarifyHtml(SC.nextQuestions(profile)), ctx: salesCtx('pitch', null),
        selection: selectionOf([], null),
        chips: [{ label: '🏠 نت بيت', send: 'عايز باقة نت للبيت' }, { label: '📱 نت موبايل', send: 'عايز باقة نت موبايل' }] };
    }
    if (pickX2.sys.availability === 'grandfather') return D.gfSellRefusal(S, pickX2.sys);
    var cand2 = D.candidateOf(S, pickX2);
    var employeeChosen = !!named && !viaReco;
    var fitProven = viaReco && profile.needGB != null;
    /* employee-named package over a provenanced budget: script
       withheld, framed not-recommended, in-budget fit alternative
       from a real pool check (ERR-20261212-032) */
    if (employeeChosen && profile.budget != null && cand2.monthlyEq != null &&
        cand2.monthlyEq > profile.budget + 0.005) {
      var altPool = D.candidates(S, U).filter(function (c) {
        return !c.grandfather && c.period === 'monthly' && c.monthlyEq != null &&
          c.monthlyEq <= profile.budget + 0.005 && c.quotaGB != null && c.quotaGB > 0 &&
          (c.category === cand2.category || c.division === cand2.division) && c.group === cand2.group;
      }).sort(function (a, b) { return b.quotaGB - a.quotaGB || a.monthlyEq - b.monthlyEq; });
      var alt = altPool[0] || null;
      var oh = '<div>⚠️ <b>دي باقة اخترتها انت بنفسك — مش ترشيحي للعميل ده:</b><br>' + D.pkgLine(S, pickX2) +
        '<br>سعرها فوق الميزانية المذكورة للعميل (' + esc(SC.moneyComma(profile.budget)) + ' جنيه) بـ' +
        esc(SC.moneyComma(cand2.monthlyEq - profile.budget)) + ' جنيه بالمكافئ الشهري، فمش هجهزلك كلام بيع يقدمها على إنها ملائمة لميزانيته.</div>';
      oh += alt
        ? '<div class="chat-item">✅ الملائم جوه الميزانية من نفس الفئة: ' + D.pkgLine(S, alt._x) + '</div>'
        : '<div class="chat-note">راجعت الباقات الشهرية المسجلة في نفس الفئة: مفيش باقة جوه الميزانية المذكورة — العميل يزود الميزانية أو نراجع احتياجه.</div>';
      return { html: oh, ctx: salesCtx('pitch', alt ? alt._x : pickX2, { needs: profile._needs || null }),
        selection: selectionOf([alt ? alt.id : pickX2.p.id], alt ? alt._x.sys.id : pickX2.sys.id),
        chips: [{ label: '🎤 كلام بيع للملائمة', send: 'اعملي كلام بيع ليها' }] };
    }
    var p = SC.pitch(profile, cand2, { employeeChosen: employeeChosen, fitProven: fitProven });
    var pitchText = SC.guardText(p.text, p.allowedNumbers, cand2.name);
    var ph = '<div>🎤 <b>كلامك للعميل:</b><br>' + D.pkgLine(S, pickX2) + '<br>' + esc(pitchText) + '</div>';
    if (det.kind === 'target_pitch') {
      /* smallest-adequate claim only when reco + stated need prove it */
      ph += '<div class="chat-note">📌 التارجت ملحوظة موظف بس — ' + (fitProven
        ? 'الترشيح ده أصغر باقة ملائمة للاحتياج المذكور، ومش أعلى باقة عشان التارجت.'
        : 'الاختيار مبني على اللي ذكرته من احتياج/ميزانية، ومش أعلى باقة عشان التارجت.') +
        ' بيع اللي العميل محتاجه فعلًا.</div>';
    }
    return { html: ph, ctx: salesCtx('pitch', pickX2, { needs: profile._needs || null }),
      selection: selectionOf([pickX2.p.id], pickX2.sys.id),
      chips: [{ label: '🛡️ لو قال غالية؟', send: 'طب ولو العميل قال غالية؟' },
              { label: '🔼 ترقية ملائمة', send: 'طب ارقيه لايه لو بيخلص بسرعة؟' }] };
  }
  return { salesAnswer: salesAnswer };
}
if (typeof module !== 'undefined' && module.exports) module.exports.attachSalesGlue = attachSalesGlue;
if (typeof window !== 'undefined' && window.WESalesCore) window.WESalesCore.attachSalesGlue = attachSalesGlue;
