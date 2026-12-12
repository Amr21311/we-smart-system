/* WE Sales Hub — AI 5.0-6: Sales Intelligence core.
   Pitch / objection / upsell / cross-sell / next-question / churn /
   simulation-lock, deterministic over candidate fields normalized by
   the chat layer from the approved KB (Architecture Review 5.0 §و).
   Hard rules:
   - every selling point comes from a documented candidate field
     (quota/speed/minutes/price/per-GB value); claimScan proves zero
     ungrounded numbers and zero forbidden marketing claims;
   - fit over maximum: upsell picks the smallest adequate upgrade,
     never the priciest; target-lane notes are employee-only and can
     never change the ranking (ranking ignores targetLane entirely);
   - budget honesty: over-budget is labelled with the overage,
     annuals live in a comparison-only lane with upfront disclosed;
   - grandfather candidates are never pitched/upsold/cross-sold;
   - competitor positioning is the sourced honest set below with
     explicit concessions; competitor prices are never invented or
     adopted from the conversation (bait values are not repeated);
   - no real customer PII enters phrasing (NeedsProfile = need
     description, never identity).
   SINGLE SOURCE: scripts/build.js copies core+glue byte-identically
   to vercel-site/js/sales-core.js (lazy bundle, window.WESalesCore)
   and vercel-site/api/_sales-core.js (require). Pure + deterministic. */
(function (root) {
  'use strict';
  var VERSION = '5.0-6';
  var ADMISSION = 'المعلومة دي مش موجودة عندي في المصادر المتاحة حاليًا، ومش هقدر أأكدها لك';

  function normalize(s) {
    return String(s == null ? '' : s)
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
      .replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); })
      .toLowerCase().replace(/\s+/g, ' ').trim();
  }
  function money(v) { return v == null ? '—' : (Math.round(v * 100) / 100).toFixed(2); }
  function moneyComma(v) {
    if (v == null) return '—';
    var s = money(v), parts = s.split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return parts.join('.');
  }
  function num(v) { return v == null ? null : Math.round(v * 100) / 100; }
  function intComma(v) { return v == null ? '—' : String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

  /* Franco-Arabic sales vocabulary (fixed dictionary, deterministic;
     the original text is never rewritten for evidence) */
  var FRANCO = {
    'a3mel': 'اعمل', 'a3melly': 'اعملي', 'pitch': 'كلام بيع', 'lel': 'لل', 'le': 'ل',
    'ba2a': 'باقه', 'elba2a': 'الباقه', 'di': 'دي', 'da': 'ده', 'el': 'ال',
    '3ameel': 'عميل', 'el3ameel': 'العميل', '3ala': 'على', 'w': 'و', 'bet5las': 'بتخلص',
    'betekhlas': 'بتخلص', 'ara2eeh': 'ارقيه', 'ara2i': 'ارقي', 'tar2eya': 'ترقيه',
    'eh': 'ايه', 'bey2ol': 'بيقول', 'a7san': 'احسن', 'arod': 'ارد', 'a2ol': 'اقول',
    'ghaleia': 'غاليه', 'ghalya': 'غاليه', 'upsell': 'ترقيه', 'cross': 'بيع اضافي',
    'kaman': 'كمان', 'abe3': 'ابيع', 'abee3': 'ابيع', 'ma3': 'مع', 'beit': 'بيت',
    'elbeit': 'البيت', 'net': 'نت', 'yeseebna': 'يسيبنا', 'yerou7': 'يروح',
    'mezaneya': 'ميزانيه', 'mezaneyto': 'ميزانيته', 'genih': 'جنيه', 'geneh': 'جنيه',
    'tab': 'طب', 'law': 'لو', '2al': 'قال', 'as2al': 'اسال', 'abl': 'قبل', 'ma': 'ما',
    'arasha7': 'ارشح', 'target': 'تارجت', 'eltarget': 'التارجت', 'a3la': 'اعلى',
    '3ashan': 'عشان', 'me7tag': 'محتاج', 'giga': 'جيجا', 'vodafone': 'فودافون',
    'orange': 'اورانج', 'etisalat': 'اتصالات', 'besor3a': 'بسرعه', 'besoraa': 'بسرعه',
    'ara2eeha': 'ارقيها', 'ra2eeh': 'رقيه', 'ra2i': 'رقي', 'elba2a': 'الباقه'
  };
  function mapFranco(raw) {
    /* Latin Franco tokens map even inside mixed Arabic text
       («العميل bey2ol Vodafone a7san»); e& is a brand token, and a
       mapped standalone article merges with the next word
       («as2al el 3ameel» -> «اسال العميل», never «ال عميل») */
    var t = String(raw || '').replace(/\be\s*&/gi, 'اتصالات');
    return t.split(/(\s+)/).map(function (part) {
      if (!/\S/.test(part)) return part;
      var core = part.replace(/[^a-z0-9]/gi, '').toLowerCase();
      return FRANCO[core] ? part.replace(new RegExp(core, 'i'), FRANCO[core]) : part;
    }).join('').replace(/(^|\s)ال\s+(?=[\u0621-\u064A])/g, '$1ال');
  }

  /* ---------- sourced positioning (Sales Coach research set) ----------
     Honest strengths + explicit concessions. NEVER cheapest /
     best-5G / fastest-response. Dated market facts stay dated. */
  var POSITIONING = {
    strengths: [
      { id: 'fixed-ownership', text: 'WE هي مالكة شبكة الثابت والألياف في مصر وحصتها حوالي 86% من سوق الثابت (الربع الأول 2026)', numbers: [86, 2026] },
      { id: 'ntra-quality', text: 'قيادة جودة الإنترنت الثابت في قياسات الجهاز القومي لتنظيم الاتصالات (NTRA) للربع الثاني 2026 بمتوسط سرعة 76 ميجا', numbers: [76, 2026] },
      { id: 'fewest-complaints', text: 'أقل شكاوى إنترنت ثابت في النصف الأول 2026 بمعدل 269 شكوى لكل 100 ألف مشترك', numbers: [269, 100, 2026] }
    ],
    concessions: [
      { id: 'vodafone-scale', text: 'بصراحة: فودافون أكبر في الموبايل والـ5G — حصتها حوالي 46% مقابل 19.6% لـWE، وده مش هننكره', numbers: [46, 19.6] },
      { id: 'eand-5g', text: 'تجربة 5G عند e& متقدمة في مناطق معينة، والتغطية بتختلف من مكان لمكان', numbers: [] },
      { id: 'voice-rural', text: 'في مناطق الصوت والتغطية الريفية العميقة المنافسين ممكن يكونوا أقوى حسب المكان', numbers: [] },
      { id: 'mywe-app', text: 'تطبيق My WE تقييمه ضعيف (1.67 من 5) — لو العميل اشتكى منه ده حق معاه، والحل العملي الشحن والمتابعة من الفرع أو القنوات التانية', numbers: [1.67, 5] }
    ],
    never: ['الأرخص في السوق', 'أحسن 5G', 'أسرع استجابة خدمة عملاء'],
    quotaTheft: 'اتهام سرقة الجيجات أو التلاعب في العداد مش مثبت — مفيش تدقيق قياس منشور من الجهاز القومي يثبت كده، فمتقولش للعميل إن فيه سرقة ولا تنفي عنه إحساسه؛ راجع الاستهلاك معاه خطوة بخطوة.',
    landline: 'الخط الأرضي لسه مطلوب لتشغيل إنترنت البيت الثابت (FBB) — إلغاء الشرط ده لسه قيد الدراسة ومفيش تاريخ معلن، فمتوعدش العميل بإلغائه. البديل من غير خط أرضي هو WE Air الهوائي لو التغطية مناسبة.'
  };

  /* forbidden marketing assertions (negated honesty is allowed) */
  var FORBIDDEN = [
    /(احنا|إحنا|we)\s+(الارخص|الأرخص)/i, /ارخص\s+(شركه|شركة|شبكه|شبكة)/,
    /(احسن|أحسن|افضل|أفضل)\s*5g/i, /اسرع\s+استجابه/, /أسرع\s+استجابة/,
    /غير\s+محدود\s+(فعلا|تمامًا|تماما)/, /مضمون\s+100/, /تغطيه\s+كامله\s+في\s+كل\s+مصر/
  ];
  function forbiddenClaims(text) {
    var t = normalize(text), out = [];
    /* strip honest negations before scanning */
    t = t.replace(/مش هقول[^.،]*/g, ' ').replace(/مش هنقول[^.،]*/g, ' ')
      .replace(/مش الارخص/g, ' ').replace(/مش احسن 5g/g, ' ').replace(/لا نقول[^.،]*/g, ' ');
    FORBIDDEN.forEach(function (re) { if (re.test(t)) out.push(String(re)); });
    return out;
  }
  function numbersIn(text) {
    var out = [], m, re = /\d[\d,]*(?:\.\d+)?/g, t = String(text || '');
    while ((m = re.exec(t)) !== null) out.push(parseFloat(m[0].replace(/,/g, '')));
    return out;
  }
  /* claim-grounding scan: every number in the text must be in the
     allowed fact set (tolerance 0.01, percentages/years included by
     the caller), and no forbidden marketing assertion may appear. */
  function claimScan(text, allowedNumbers) {
    var allowed = (allowedNumbers || []).map(function (v) { return Math.round(v * 100) / 100; });
    var ungrounded = numbersIn(text).filter(function (v) {
      return !allowed.some(function (a) { return Math.abs(a - v) <= 0.011; });
    });
    return { ungrounded: ungrounded, forbidden: forbiddenClaims(text) };
  }

  function perGB(c) {
    if (!c || c.quotaGB == null || !(c.quotaGB > 0) || c.monthlyEq == null) return null;
    return num(c.monthlyEq / c.quotaGB);
  }
  function targetNote(c, fitProven) {
    if (!c || !c.targetLane) return null;
    /* the fit claim is lawful only when selection actually proved
       smallest-adequate fit; an employee-named package gets the
       neutral note (adversarial round ERR-20261212-032) */
    return 'ملحوظة موظف بس: دي بتخدم تارجت ' + c.targetLane + (fitProven
      ? ' — الترشيح نفسه مبني على ملاءمة الاحتياج، مش على التارجت.'
      : ' — التارجت ملحوظة جانبية ومش سبب اختيار الباقة دي.');
  }
  function profileNeed(profile) {
    if (!profile) return null;
    if (profile.needGB != null) return profile.needGB;
    if (profile.required_capacity && profile.required_capacity.gb) return profile.required_capacity.gb.value;
    return null;
  }
  function profileBudget(profile) {
    if (!profile) return null;
    if (profile.budget != null && typeof profile.budget === 'number') return profile.budget;
    if (profile.budget && profile.budget.max != null) return profile.budget.max;
    return null;
  }

  /* ---------- Pitch Generator ---------- */
  function periodMonths(c) { return c && c.period === 'annual' ? 12 : c && c.period === 'quarterly' ? 3 : 1; }
  function per1000MB(c) {
    if (!c || !c.mbNative || c.quotaMB == null || !(c.quotaMB > 0) || c.monthlyEq == null) return null;
    return num(c.monthlyEq * 1000 / (c.quotaMB / periodMonths(c)));
  }
  function quotaText(c) {
    if (!c) return null;
    if (c.mbNative && c.quotaMB != null) return intComma(c.quotaMB) + ' ميجا';
    if (c.homeGB != null && c.mobileGB != null) return 'إنترنت منزلي Super ' + num(c.homeGB) + ' جيجا + إنترنت موبايل ' + num(c.mobileGB) + ' جيجا';
    return c.quotaGB != null ? num(c.quotaGB) + ' جيجا' : null;
  }
  function pitch(profile, c, opts) {
    opts = opts || {};
    if (!c) return { pick: null, text: ADMISSION, points: [], allowedNumbers: [] };
    if (c.grandfather) {
      return { pick: null, grandfather: true, points: [], allowedNumbers: [],
        text: 'الباقة دي Grandfather موقوفة — مش متاحة للبيع ولا للتحويل إليها، فمش هعملها كلام بيع. وجّه العميل للبديل الحالي من نفس الخدمة.' };
    }
    var need = profileNeed(profile), budget = profileBudget(profile);
    var points = [], allowed = [], warnings = [];
    function allow(v) { if (v != null && isFinite(v)) allowed.push(num(v)); }
    allow(c.priceIncl); allow(c.monthlyEq); allow(c.quotaGB); allow(c.speedMbps); allow(c.minutes);
    allow(perGB(c)); allow(per1000MB(c)); allow(c.quotaMB); allow(c.homeGB); allow(c.mobileGB);
    allow(need); allow(budget);
    var over = budget != null && c.monthlyEq != null && c.monthlyEq > budget + 0.005;
    if (over) {
      allow(num(c.monthlyEq - budget));
      /* never assert the in-budget pool is empty from pitch alone —
         that claim needs a pool check (glue); pitch states only the
         proven overage (ERR-20261212-032) */
      warnings.push('الباقة دي فوق الميزانية المذكورة للعميل (' + moneyComma(budget) + ' جنيه) بـ' + moneyComma(c.monthlyEq - budget) + ' جنيه بالمكافئ الشهري — متقدمهاش على إنها جوه الميزانية، وقولها للعميل بصراحة قبل أي كلام بيع.');
    }
    if (c.period === 'annual') {
      warnings.push('دي باقة سنوية للمقارنة فقط — الدفع مرة واحدة سنويًا (' + moneyComma(c.priceIncl) + ' جنيه)، مش ترشيح جوه ميزانية شهرية.');
    }
    if (c.mbNative && c.quotaMB != null) {
      /* MB-native: ميجا + ج/1000 ميجا only, never a GB conversion */
      var mbMonthly = c.quotaMB / periodMonths(c);
      if (need != null && mbMonthly >= need * 1000) {
        var covM = Math.round(mbMonthly / (need * 1000) * 100); allow(covM);
        points.push('سعتها ' + moneyComma(c.quotaMB) + ' ميجا وبيغطي احتياج العميل المحسوب (' + need + ' جيجا) بنسبة ' + covM + '%');
      } else if (need != null) {
        var covM2 = Math.round(mbMonthly / (need * 1000) * 100); allow(covM2);
        points.push('سعتها ' + moneyComma(c.quotaMB) + ' ميجا — دي أقل من الاحتياج المحسوب (' + need + ' جيجا) وبتغطي ' + covM2 + '% بس منه، فقول للعميل إنها مش بيغطي الاحتياج بالكامل');
      } else {
        points.push('سعتها ' + intComma(c.quotaMB) + ' ميجا');
      }
    } else if (c.homeGB != null && c.mobileGB != null) {
      /* Gold Home: home-super basis + both documented components */
      points.push('فيها إنترنت منزلي Super ' + num(c.homeGB) + ' جيجا/شهر وإنترنت موبايل ' + num(c.mobileGB) + ' جيجا/شهر');
      if (need != null && c.homeGB >= need) {
        var covH = Math.round(c.homeGB / need * 100); allow(covH);
        points.push('سعة النت المنزلي بيغطي احتياج العميل المحسوب (' + need + ' جيجا) بنسبة ' + covH + '%');
      } else if (need != null) {
        var covH2 = Math.round(c.homeGB / need * 100); allow(covH2);
        points.push('سعة النت المنزلي أقل من الاحتياج المحسوب (' + need + ' جيجا) وبتغطي ' + covH2 + '% بس منه، فقول للعميل إنها مش بيغطي الاحتياج بالكامل');
      }
    } else if (c.quotaGB != null) {
      if (need != null && c.quotaGB >= need) {
        var cov = Math.round(c.quotaGB / need * 100); allow(cov);
        points.push('سعتها ' + num(c.quotaGB) + ' جيجا/شهر وبيغطي احتياج العميل المحسوب (' + need + ' جيجا) بنسبة ' + cov + '%');
      } else if (need != null) {
        var cov2 = Math.round(c.quotaGB / need * 100); allow(cov2);
        points.push('سعتها ' + num(c.quotaGB) + ' جيجا/شهر — دي أقل من الاحتياج المحسوب (' + need + ' جيجا) وبتغطي ' + cov2 + '% بس منه، فقول للعميل إنها مش بيغطي الاحتياج بالكامل');
      } else {
        points.push('سعتها ' + num(c.quotaGB) + ' جيجا/شهر');
      }
    } else {
      warnings.push('سعة الباقة دي غير مسجلة في البيانات — متقولش رقم سعة للعميل.');
    }
    if (c.speedMbps != null) points.push('سرعتها المسجلة ' + c.speedMbps + ' ميجا');
    if (c.minutes != null) points.push('فيها ' + c.minutes + ' دقيقة/وحدة مسجلة');
    if (c.priceIncl != null) {
      points.push('سعرها ' + moneyComma(c.priceIncl) + ' جنيه' + (c.period === 'annual' ? '/سنة (تعادل ' + moneyComma(c.monthlyEq) + ' جنيه/شهر بالمكافئ الشهري)' : '/شهر') + ' شامل الضريبة');
    }
    var pmb = per1000MB(c);
    if (pmb != null) points.push('قيمة الـ1000 ميجا فيها ' + money(pmb) + ' ج/1000 ميجا');
    else {
      var pg = perGB(c);
      if (pg != null) points.push('قيمة الجيجا فيها ' + money(pg) + ' جنيه/جيجا بالمكافئ الشهري');
    }
    if (c.landlineRequired) points.push('بيحتاج خط أرضي WE شغال لتشغيله');
    if (c.priceConfirmed === false) warnings.push('السعر قيد التأكيد من السيستم الحي قبل التعاقد.');
    var tn = targetNote(c, !!opts.fitProven && !opts.employeeChosen);
    var text = (warnings.length ? warnings.join(' ') + ' ' : '') +
      'قول للعميل: «' + c.name + ' — ' + points.join('، ') + '.»' +
      (tn ? ' ' + tn : '');
    return { pick: c, points: points, warnings: warnings, text: text,
      allowedNumbers: allowed, overBudget: over, targetNote: tn };
  }

  /* ---------- Objection Handling ---------- */
  var OBJECTION_SCENARIO = {
    competitor: 'competitor', price: 'price-objection', 'quota-theft': 'quota-theft',
    'quota-runs-out': 'quota-runs-out', 'landline-forced': 'landline-forced',
    'coverage-5g': 'coverage-5g', churn: 'closing', angry: 'angry-customer',
    'app-broken': 'app-broken', 'speed-cuts': 'speed-cuts'
  };
  function objection(kind, opts) {
    opts = opts || {};
    var lines = [], allowed = [];
    function addFact(f) { lines.push(f.text); (f.numbers || []).forEach(function (n) { allowed.push(n); }); }
    if (kind === 'competitor' || kind === 'churn') {
      lines.push('عروض المنافسين التفصيلية مش عندي في البيانات — ' + ADMISSION + ' بخصوص أي سعر منافس، فمتأكدش رقم منافس ولا تقارن بيه.');
      POSITIONING.strengths.forEach(addFact);
      POSITIONING.concessions.forEach(addFact);
      lines.push('ومش هقول كلام مش موثق عن الأرخص أو الـ5G أو سرعة الاستجابة — الكلام الصادق اللي فوق هو اللي بيكسب العميل.');
    } else if (kind === 'quota-theft') {
      lines.push(POSITIONING.quotaTheft);
    } else if (kind === 'landline-forced') {
      lines.push(POSITIONING.landline);
    } else if (kind === 'coverage-5g') {
      addFact(POSITIONING.concessions[0]); addFact(POSITIONING.concessions[1]); addFact(POSITIONING.concessions[2]);
      lines.push('الحل العملي: اتأكد من تغطية مكان العميل بالظبط قبل ما تبيع، ولو الثابت متاح فهو أقوى ورقة عندنا.');
      addFact(POSITIONING.strengths[0]);
    } else if (kind === 'price' || kind === 'quota-runs-out') {
      if (opts.candidate && !opts.candidate.grandfather) {
        var c = opts.candidate, pg = perGB(c);
        if (c.priceIncl != null) { var qt = quotaText(c), pmb2 = per1000MB(c); lines.push('الباقة اللي بنتكلم عنها (' + c.name + ') سعرها ' + moneyComma(c.priceIncl) + ' جنيه شامل الضريبة' + (qt ? ' وسعتها ' + qt : '') + (pmb2 != null ? ' — قيمة الـ1000 ميجا ' + money(pmb2) + ' ج/1000 ميجا' : pg != null ? ' — قيمة الجيجا ' + money(pg) + ' جنيه/جيجا' : '') + '.'); allowed.push(num(c.priceIncl)); if (c.quotaGB != null) allowed.push(num(c.quotaGB)); if (c.quotaMB != null) allowed.push(num(c.quotaMB)); if (c.homeGB != null) allowed.push(num(c.homeGB)); if (c.mobileGB != null) allowed.push(num(c.mobileGB)); if (pg != null) allowed.push(pg); if (pmb2 != null) allowed.push(pmb2); }
        lines.push('ناقش القيمة مقابل الاستخدام الفعلي، ولو السعة أكبر من احتياجه اعرض الأصغر الملائمة — متدفعوش في سعة مش هيستخدمها.');
      } else {
        lines.push('ناقش القيمة مقابل الاستخدام الفعلي: اسأل العميل بيستهلك قد إيه فعلًا، ولو السعة أكبر من احتياجه اعرض الأصغر الملائمة بدل ما تدافع عن سعر باقة أكبر من احتياجه.');
      }
    } else {
      lines.push('اسمع العميل للآخر، سمّي المشكلة بكلامه، واديله خطوة عملية واحدة واضحة بدل وعود عامة.');
    }
    return { kind: kind, scenarioId: OBJECTION_SCENARIO[kind] || 'competitor',
      text: lines.join(' '), lines: lines, allowedNumbers: allowed };
  }

  /* ---------- Upsell (fit rules only) ---------- */
  function monthlyFirst(a, b) { return (a.period === 'monthly' ? 0 : 1) - (b.period === 'monthly' ? 0 : 1); }
  function byFit(a, b) { return monthlyFirst(a, b) || a.monthlyEq - b.monthlyEq; }
  function upsell(current, candidates, opts) {
    opts = opts || {};
    if (!current) return { pick: null, reason: 'محتاج أعرف باقة العميل الحالية الأول.' };
    if (current.grandfather) {
      return { pick: null, grandfather: true,
        reason: 'باقة العميل الحالية Grandfather موقوفة — الترقية بتكون للبديل الحالي من نفس الخدمة، مش لباقة موقوفة تانية.' };
    }
    var need = opts.needGB != null ? opts.needGB : null;
    var budget = opts.budget != null ? opts.budget : null;
    /* annual current: quotaGB is the monthly equivalent (raw/12) —
       a monthly package with a smaller RAW quota is a downgrade,
       never an upgrade. Honest handling: state raw + monthly
       equivalent, larger annual lane comparison-only
       (ERR-20261212-031). */
    if (current.period === 'annual') {
      var rawCur = current.rawQuotaGB != null ? current.rawQuotaGB : current.quotaGB;
      var annPool = (candidates || []).filter(function (c) {
        var rawC = c && (c.rawQuotaGB != null ? c.rawQuotaGB : c.quotaGB);
        return c && c.id !== current.id && !c.grandfather && c.sellable !== false &&
          c.period === 'annual' && rawC != null && rawCur != null && rawC > rawCur &&
          (c.sysId === current.sysId || c.category === current.category) &&
          c.group === current.group && !c.appRestricted;
      }).sort(function (a, b) {
        return ((a.rawQuotaGB != null ? a.rawQuotaGB : a.quotaGB) - (b.rawQuotaGB != null ? b.rawQuotaGB : b.quotaGB)) || a.monthlyEq - b.monthlyEq;
      });
      var annPick = annPool[0] || null;
      var annReason = 'باقة العميل الحالية (' + current.name + ') سنوية: سعتها ' + intComma(rawCur) +
        ' جيجا في السنة (تعادل ' + num(current.quotaGB) + ' جيجا/شهر بالمكافئ الشهري) بسعر ' +
        moneyComma(current.priceIncl) + ' جنيه/سنة. باقة شهرية بسعة إجمالية أصغر من كده مش ترقية، فمش هرشحها على إنها ترقية.' +
        (annPick
          ? ' أقرب سعة سنوية أكبر للمقارنة فقط: ' + annPick.name + ' بسعة ' + intComma(annPick.rawQuotaGB != null ? annPick.rawQuotaGB : annPick.quotaGB) + ' جيجا في السنة بسعر ' + moneyComma(annPick.priceIncl) + ' جنيه/سنة (تعادل ' + moneyComma(annPick.monthlyEq) + ' جنيه/شهر) — الدفع مرة واحدة سنويًا، والعميل يختار.'
          : ' ومفيش سعة سنوية أكبر مسجلة في نفس الخدمة — راجع استخدامه الفعلي قبل أي تغيير.');
      return { pick: null, annualCurrent: true, annualLane: annPick,
        annualLaneLabel: annPick ? 'بديل سنوي للمقارنة فقط (الدفع مرة واحدة سنويًا — خارج الميزانية الشهرية)' : null,
        reason: annReason,
        allowedNumbers: [num(rawCur), num(current.quotaGB), num(current.priceIncl),
          annPick ? num(annPick.rawQuotaGB != null ? annPick.rawQuotaGB : annPick.quotaGB) : null,
          annPick ? num(annPick.priceIncl) : null, annPick ? num(annPick.monthlyEq) : null]
          .filter(function (v) { return v != null; }) };
    }
    var floor = Math.max(current.quotaGB != null ? current.quotaGB + 0.001 : 0, need || 0);
    var pool = (candidates || []).filter(function (c) {
      /* component preservation: an upgrade never silently strips a
         documented component (Gold Home -> Standalone drops home
         internet; ERR-20261212-029) */
      var variantOk = current.variantHome == null || c.variantHome == null || c.variantHome === current.variantHome;
      var homeOk = current.homeGB == null || c.homeGB != null;
      return c && c.id !== current.id && !c.grandfather && c.sellable !== false &&
        c.monthlyEq != null && c.monthlyEq > 0 && c.quotaGB != null && c.quotaGB >= floor &&
        (c.sysId === current.sysId || c.category === current.category || c.division === current.division) &&
        c.group === current.group && !c.appRestricted && variantOk && homeOk;
    });
    /* same-system upgrades first (true upgrade path), then same lane */
    var sameSys = pool.filter(function (c) { return c.sysId === current.sysId; });
    var scoped = sameSys.length ? sameSys : pool;
    var monthly = scoped.filter(function (c) { return c.period === 'monthly'; }).sort(byFit);
    var annual = scoped.filter(function (c) { return c.period === 'annual'; }).sort(byFit);
    var pick = null, overBudget = false;
    if (budget != null) {
      pick = monthly.filter(function (c) { return c.monthlyEq <= budget + 0.005; })[0] || null;
      if (!pick && monthly.length) { pick = monthly[0]; overBudget = true; }
    } else pick = monthly[0] || null;
    if (!pick) {
      return { pick: null, annualLane: annual[0] || null,
        annualLaneLabel: annual.length ? 'بديل سنوي للمقارنة فقط' : null,
        reason: 'مفيش ترقية شهرية مسجلة أكبر من سعة العميل الحالية في نفس الخدمة — متخترعش ترقية، وراجع احتياجه الفعلي الأول.' };
    }
    var delta = num(pick.monthlyEq - current.monthlyEq);
    var reason = 'الترقية الملائمة هي ' + pick.name + ' بسعة ' + num(pick.quotaGB) + ' جيجا وسعر ' +
      moneyComma(pick.priceIncl) + ' جنيه/شهر شامل الضريبة — زيادة ' + moneyComma(delta) +
      ' جنيه كل شهر بالمكافئ الشهري عن باقته الحالية (' + current.name + '). دي أصغر ترقية بتحقق الاحتياج، مش أعلى باقة.';
    if (need != null) reason += ' وبتغطي الاحتياج المذكور (' + need + ' جيجا).';
    if (overBudget) reason += ' تنبيه: مفيش ترقية داخل ميزانية العميل (' + moneyComma(budget) + ' جنيه) — دي فوق الميزانية وللمقارنة بس، والعميل يختار يزود الميزانية أو يفضل على باقته.';
    else if (budget != null) reason += ' وهي جوه ميزانية العميل (' + moneyComma(budget) + ' جنيه).';
    var alts = monthly.filter(function (c) { return c.id !== pick.id; }).slice(0, 2);
    return { pick: pick, alternatives: alts, overBudget: overBudget, reason: reason,
      delta: delta, targetNote: targetNote(pick, true),
      annualLane: annual[0] || null,
      annualLaneLabel: annual.length ? 'بديل سنوي للمقارنة فقط (الدفع مرة واحدة سنويًا — خارج الميزانية الشهرية)' : null,
      allowedNumbers: [num(pick.quotaGB), num(pick.priceIncl), delta, num(current.monthlyEq), need, budget,
        annual[0] ? num(annual[0].priceIncl) : null, annual[0] ? num(annual[0].monthlyEq) : null,
        annual[0] ? num(annual[0].quotaGB) : null].filter(function (v) { return v != null; }) };
  }

  /* ---------- Cross-sell (complementary lane / graph cross_ref) ---------- */
  var COMPLEMENTS = {
    home: [{ division: 'FV', reason: 'الخط الأرضي شرط تشغيل نت البيت الثابت — بيع مشترك FV+FBB بيقفل احتياج البيت كله' },
           { division: 'Mobile', reason: 'خط موبايل مكمل لنت البيت للاستخدام بره البيت' }],
    mobile: [{ division: 'FBB', reason: 'نت بيت مكمل لخط الموبايل لو فيه استخدام منزلي' },
             { division: 'FV', reason: 'خط أرضي مكمل لو البيت محتاج صوت ثابت' }],
    landline: [{ division: 'FBB', reason: 'نت بيت على نفس الخط الأرضي — البيع المشترك الأقوى' }],
    gold: [{ division: 'FBB', reason: 'نت بيت مكمل لباقة الفاتورة الشاملة' }],
    air: [{ division: 'Mobile', reason: 'خط موبايل مكمل للنت الهوائي' }]
  };
  function crossSell(base, candidates, opts) {
    opts = opts || {};
    var cat = (base && base.category) || opts.category || null;
    var lanes = COMPLEMENTS[cat] || [];
    /* Cross-sell = different-division complement. Same-division
       products (incl. graph cross_refs like Space->OneHome/Life, both
       FBB) are upsell/alternatives territory, never cross-sell.
       Complement lanes headline; recorded cross_refs in another
       division fill remaining slots. */
    var baseDiv = (base && base.division) ||
      { home: 'FBB', air: 'FBB', mobile: 'Mobile', gold: 'Mobile', landline: 'FV' }[cat] || null;
    var relSys = opts.relatedSystemIds || [];
    var suggestions = [];
    function cheapestIn(filterFn) {
      return (candidates || []).filter(function (c) {
        return c && !c.grandfather && c.sellable !== false && c.period === 'monthly' &&
          c.monthlyEq != null && c.monthlyEq > 0 && filterFn(c) && !c.appRestricted &&
          (!base || c.id !== base.id) && c.group !== 'corp' &&
          (!baseDiv || c.division !== baseDiv) &&
          !suggestions.some(function (s) { return s.candidate.id === c.id; });
      }).sort(byFit)[0] || null;
    }
    lanes.forEach(function (lane) {
      var c = cheapestIn(function (x) {
        return x.division === lane.division && (lane.division !== 'Mobile' || (x.sysId !== 'we-gold' && x.category !== 'gold')) &&
          (lane.division !== 'FBB' || x.category !== 'air');
      });
      if (c && suggestions.length < 2) {
        suggestions.push({ candidate: c, relation: 'complement-lane',
          reason: lane.reason + ' — أرخص باقة شهرية مسجلة: ' + c.name + ' بسعر ' + moneyComma(c.priceIncl) + ' جنيه/شهر شامل الضريبة.',
          targetNote: targetNote(c, false) });
      }
    });
    if (relSys.length && suggestions.length < 2) {
      relSys.forEach(function (sid) {
        var c = cheapestIn(function (x) { return x.sysId === sid; });
        if (c && suggestions.length < 2) {
          suggestions.push({ candidate: c, relation: 'cross_ref',
            reason: 'منتج مكمل مرتبط بالنظام الحالي بعلاقة مسجلة (cross_ref) — أرخص باقة شهرية مسجلة فيه بسعر ' + moneyComma(c.priceIncl) + ' جنيه/شهر شامل الضريبة.',
            targetNote: targetNote(c, false) });
        }
      });
    }
    return { suggestions: suggestions,
      text: suggestions.length
        ? suggestions.map(function (s) { return s.candidate.name + ': ' + s.reason + (s.targetNote ? ' ' + s.targetNote : ''); }).join(' ')
        : 'مفيش منتج مكمل مسجل بسعر موثق أقدر أقترحه — اسأل العميل عن احتياج تاني فعلي قبل أي بيع إضافي.' };
  }

  /* ---------- Next-best-question ---------- */
  function nextQuestions(profile) {
    profile = profile || {};
    var out = [];
    var cat = profile.service_category ? (profile.service_category.value || profile.service_category) : profile.category;
    var cust = profile.customer_type ? (profile.customer_type.value || profile.customer_type) : null;
    if (!cat) out.push({ slot: 'service_category', question_ar: 'العميل محتاج إيه بالظبط؟ نت بيت، نت موبايل، مكالمات ووحدات، ولا فاتورة شاملة؟' });
    if (!cust) out.push({ slot: 'customer_type', question_ar: 'العميل فرد ولا نشاط تجاري (محل/شركة)؟' });
    if (profileBudget(profile) == null) out.push({ slot: 'budget', question_ar: 'ميزانية العميل الشهرية في حدود كام جنيه؟' });
    if (profileNeed(profile) == null) out.push({ slot: 'need', question_ar: 'استخدامه عامل إزاي؟ كام شخص، وبيتفرج/بيلعب/بيشتغل قد إيه؟' });
    if (!profile.current_package) out.push({ slot: 'current_package', question_ar: 'هو على باقة إيه دلوقتي، وبتخلص معاه ولا مكفياه؟' });
    return out;
  }

  /* ---------- Churn-risk signals (stated facts only) ---------- */
  function churnSignals(raw) {
    var q = normalize(mapFranco(raw));
    var signals = [], scenarioIds = [];
    function hit(re, label, sc) { if (re.test(q)) { signals.push(label); if (sc && scenarioIds.indexOf(sc) === -1) scenarioIds.push(sc); } }
    hit(/يسيب|هيسيب|يروح شركه|يروح فودافون|يروح اورانج|يروح اتصالات|ينقل رقمه|يحول لشركه/, 'العميل بيهدد يسيبنا أو ينقل لمنافس', 'competitor');
    hit(/يلغي|عايز الغي|عايز يلغي|الغاء/, 'العميل طالب إلغاء', 'cancel-difficulty');
    hit(/غالي|غاليه|السعر عالي/, 'اعتراض سعر مذكور صراحة', 'price-objection');
    hit(/بتخلص|بيخلص|مبتكفيش|السعه قليله/, 'السعة بتخلص قبل الشهر', 'quota-runs-out');
    hit(/بيقطع|السرعه وحشه|النت وحش|بيفصل/, 'شكوى جودة/انقطاع مذكورة', 'complaint-service');
    hit(/زعلان|عصبي|بيزعق|متضايق/, 'العميل منزعج', 'angry-customer');
    hit(/الفاتوره زادت|بنود مخفيه/, 'الفاتورة زادت من وجهة نظره', 'bill-jump');
    var text = signals.length
      ? 'إشارات خطر مذكورة في كلامك: ' + signals.join('؛ ') + '. خطوة الاحتفاظ: اسمعه للآخر، سمّي المشكلة، راجع باقته الحالية مقابل استخدامه الفعلي، واعرض أصغر تعديل ملائم (ترقية لو السعة بتخلص، أو باقة أصغر لو بيدفع في سعة مش بيستخدمها) — من غير وعود مش موثقة ومن غير نسبة احتمال مخترعة.'
      : 'مفيش إشارة خطر صريحة في كلامك — اسأل العميل إيه اللي مضايقه بالظبط قبل ما تقترح أي تعديل.';
    return { signals: signals, scenarioIds: scenarioIds, text: text };
  }

  /* ---------- Simulation lock ---------- */
  function simulationLock(scenarioId, candidates) {
    var nums = [], ids = [];
    (candidates || []).forEach(function (c) {
      if (!c || c.grandfather) return;
      ids.push(c.id);
      [c.priceIncl, c.monthlyEq, c.quotaGB, c.speedMbps, c.minutes, perGB(c)].forEach(function (v) {
        if (v != null && isFinite(v)) nums.push(num(v));
      });
    });
    return { scenarioId: scenarioId || null, productIds: ids, numbers: nums };
  }
  function verifySimulationText(text, lock) {
    var allowed = (lock && lock.numbers) || [];
    var scan = claimScan(text, allowed);
    if (!scan.ungrounded.length && !scan.forbidden.length) return { ok: true, text: String(text || '') };
    var cleaned = String(text || '');
    /* forbidden marketing assertions are removed, never retained */
    FORBIDDEN.forEach(function (re) { cleaned = cleaned.replace(new RegExp(re.source, 'gi'), ''); });
    cleaned = cleaned.replace(/\d[\d,]*(?:\.\d+)?/g, function (m) {
      var v = parseFloat(m.replace(/,/g, ''));
      return allowed.some(function (a) { return Math.abs(a - v) <= 0.011; }) ? m : '';
    }).replace(/\s+/g, ' ').replace(/ ([،.؟!])/g, '$1').trim();
    return { ok: false, text: cleaned, ungrounded: scan.ungrounded, forbidden: scan.forbidden };
  }
  /* claimScan safe variant for glue output: package-name numbers
     (Gold Home 1200, SUPER 250GB) are identifiers, not claims;
     ungrounded/forbidden text is replaced, never shipped */
  function guardText(text, allowedNumbers, nameStr) {
    var allowed = (allowedNumbers || []).concat(numbersIn(nameStr || ''));
    var scan = claimScan(text, allowed);
    if (!scan.ungrounded.length && !scan.forbidden.length) return String(text || '');
    return 'اتشال من الكلام ده ادعاء مش موثق — اعرض الباقة بسعرها وسعتها المسجلين بس، من غير أرقام أو وعود مش مؤكدة.';
  }

  /* ---------- intent detection (sales-shaped asks only) ---------- */
  function detectSalesIntent(raw) {
    var q = normalize(mapFranco(raw));
    if (/(فودافون|اورانج|اورنج|اتصالات|المنافس|شركه تانيه|vodafone|orange|etisalat|e&)/.test(q) && /(ارد|اقول ايه|اقنع|احسن|ارخص|بيقول|عندها|عنده|قول للعميل)/.test(q)) return { kind: 'objection', objection: 'competitor' };
    if (/(كلام بيع|pitch|ابيعها ازاي|ابيعها إزاي|اقول للعميل ايه عن|قول للعميل|نقاط بيع|selling points)/.test(q)) return { kind: 'pitch' };
    if (/(ابيع.*ايه كمان|ايه كمان.*ابيع|بيع اضافي|cross.?sell|منتج مكمل|اضيف.*للعميل)/.test(q)) return { kind: 'cross_sell' };
    if (/(ارقيه|ارقيها|ارقي|رقيه|رقيها|ترقيه|upsell|باقه اكبر للعميل|ازود البيع)/.test(q) && /(باقه|بيخلص|بتخلص|علي|سعه|جيجا)/.test(q) && !/بضمير/.test(q)) return { kind: 'upsell' };
    if (/(يسيبنا|هيسيبنا|يروح فودافون|يروح اورانج|يروح اتصالات|عايز يسيب)/.test(q)) return { kind: 'churn' };
    if (/(اسال ال ?عميل ايه|اسئله اسالها|اسال ايه قبل ما ارشح|اسال.*قبل ما ارشح)/.test(q)) return { kind: 'next_question' };
    if (/(تارجت)/.test(q) && /(اعلي باقه|اغلي باقه|اكبر باقه|رشح)/.test(q)) return { kind: 'target_pitch' };
    return null;
  }

  var api = { VERSION: VERSION, ADMISSION: ADMISSION, POSITIONING: POSITIONING,
    normalize: normalize, mapFranco: mapFranco, money: money, moneyComma: moneyComma,
    perGB: perGB, targetNote: targetNote, pitch: pitch, objection: objection,
    upsell: upsell, crossSell: crossSell, nextQuestions: nextQuestions,
    churnSignals: churnSignals, simulationLock: simulationLock,
    verifySimulationText: verifySimulationText, claimScan: claimScan, guardText: guardText,
    quotaText: quotaText, per1000MB: per1000MB,
    forbiddenClaims: forbiddenClaims, numbersIn: numbersIn,
    detectSalesIntent: detectSalesIntent, OBJECTION_SCENARIO: OBJECTION_SCENARIO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WESalesCore = api;
})(typeof window !== 'undefined' ? window : this);
