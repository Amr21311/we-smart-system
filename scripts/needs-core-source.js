/* WE Sales Hub — AI 5.0-1: Customer Needs Understanding Engine.
   Turns the typed query object (query-core analyze()) + the raw
   question into a NeedsProfile with Amr's ten slots, every slot
   carrying {value, confidence, evidence_span, source}. Hard rules
   (Architecture Review 5.0 §2.2-أ):
   - a slot with no textual evidence is null — never a guessed
     default; customer_type / service are never inferred from air;
   - low/medium-confidence inferences are LABELLED (assumptions[])
     so the answer can name them («فهمت إنك تقصد…») or clarify;
   - capacity math mirrors the live scenario engine exactly
     (perAct rates, perPerson = max + 0.3×second, +150 gaming,
     speed 70/50/30) — parity-tested against chat.js scenarioAnswer;
   - Arabizi («3ayez net lel beit») is mapped through a fixed
     dictionary into an Arabic analysis variant; the original text
     is never rewritten and evidence spans point at original tokens.
   SINGLE SOURCE: scripts/build.js copies this file byte-identically
   to vercel-site/js/needs-core.js (window.WENeedsCore) and
   vercel-site/api/_needs-core.js (require). Pure + deterministic:
   profile(raw, qo, ctx) has no KB access and invents no product,
   price, code or speed number beyond the documented scenario
   conversion rules (which are labelled assumptions, not facts). */
(function (root) {
  'use strict';

  var VERSION = '5.0-1';

  function normalize(s) {
    return String(s == null ? '' : s)
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
      .replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); })
      .toLowerCase().replace(/\s+/g, ' ').trim();
  }
  function tokens(s) { return normalize(s).split(/[^a-z0-9\u0621-\u064A]+/).filter(Boolean); }

  /* ---------- Arabizi dictionary (fixed, deterministic) ---------- */
  var ARABIZI = {
    '3ayez': 'عايز', '3ayza': 'عايزه', '3awz': 'عاوز', '3awza': 'عاوزه', 'awez': 'عاوز', 'awz': 'عاوز',
    'net': 'نت', 'elnet': 'النت', 'internet': 'انترنت', 'el': 'ال', 'lel': 'لل', 'lil': 'لل', 'le': 'ل',
    'beit': 'بيت', 'elbeit': 'البيت', 'bait': 'بيت', 'baka': 'باقه', 'ba2a': 'باقه', 'baqa': 'باقه', 'elbaka': 'الباقه',
    'bekam': 'بكام', 'bkam': 'بكام', 'kam': 'كام', 'se3r': 'سعر', 'sa3r': 'سعر', 'si3r': 'سعر',
    'shahr': 'شهر', 'elshahr': 'الشهر', 'shahri': 'شهري', 'mobile': 'موبايل', 'mobayl': 'موبايل',
    'khat': 'خط', 'ardy': 'ارضي', 'elardy': 'الارضي', 'men': 'من', 'gheir': 'غير', 'gher': 'غير', 'min': 'من',
    'kol': 'كل', 'shakhs': 'شخص', 'ashkhas': 'اشخاص', 'gaming': 'جيمنج', 'games': 'العاب', 'la3b': 'لعب',
    'sari3': 'سريع', 'sare3': 'سريع', 'sor3a': 'سرعه', 'sor3a': 'سرعه', 'giga': 'جيجا', 'gbs': 'جيجا',
    'shoghl': 'شغل', 'shoghl': 'شغل', 'elshoghl': 'الشغل', 'mahall': 'محل', 'elmahall': 'المحل',
    'ma7al': 'محل', 'elma7al': 'المحل', 'ma7all': 'محل', 'maktab': 'مكتب', 'elMaktab': 'المكتب', 'sherka': 'شركه', 'sharka': 'شركه', 'elsharka': 'الشركه', 'business': 'بيزنس',
    'fatura': 'فاتوره', 'elfatura': 'الفاتوره', 'adfa3': 'ادفع', 'yedfa3': 'يدفع', 'akher': 'اخر',
    'we7dat': 'وحدات', 'wehdadat': 'وحدات', 'keteer': 'كتير', 'kteer': 'كتير', 'mokalmat': 'مكالمات',
    'a2al': 'اقل', 'arkhas': 'ارخص', 'ahsan': 'احسن', 'afdal': 'افضل', 'kwayes': 'كويس',
    'a7san': 'احسن', 'qima': 'قيمه', 'qeema': 'قيمه', 'a3la': 'اعلي', 'sa3a': 'سعه', 'badeel': 'بديل', 'badil': 'بديل', 'ar5as': 'ارخص',
    'shokran': 'شكرا', 'law': 'لو', 'samaht': 'سمحت', 'delwa2ty': 'دلوقتي', 'naharda': 'النهارده',
    'yestahmel': 'يستحمل', 'yekaffi': 'يكفي', 'tekfini': 'تكفيني', 'tekfini': 'تكفيني', 'yekfini': 'يكفيني',
    '3a2d': 'عقد', 'el3a2d': 'العقد', 'eltezam': 'التزام', 'sanawi': 'سنوي', 'shahry': 'شهري',
    'telephonet': 'تليفونت', 'gold': 'جولد', 'space': 'سبيس', 'nitro': 'نيترو', 'life': 'لايف',
    'mix': 'ميكس', 'sonic': 'سونيك', 'kix': 'كيكس', 'air': 'اير', 'onehome': 'وان هوم',
    'kod': 'كود', 'code': 'كود', 'elgha2': 'الغاء', 'el8a2': 'الغاء', 'ishtrak': 'اشتراك',
    'e7na': 'احنا', 'ana': 'انا', 'ma3aya': 'معايا', 'ma3ay': 'معايا', 'genih': 'جنيه', 'geneh': 'جنيه', 'le': 'ل',
    /* 5.0-3 Franco follow-ups: «tab wel ar5as?» / «de bkam?» /
       «2arenhom bel sor3a» classify exactly like their Arabic forms */
    'tab': 'طب', 'tib': 'طب', 'wel': 'وال', 'w': 'و', 'de': 'دي', 'da': 'ده', 'dol': 'دول',
    'elbadeel': 'البديل', 'badeel': 'بديل', '2arenhom': 'قارنهم', 'arenhom': 'قارنهم', '2aren': 'قارن', 'aren': 'قارن',
    'bel': 'بال', 'felsor3a': 'بالسرعة', 'mezanety': 'ميزانيتي', 'mezaneti': 'ميزانيتي', 'mezaneya': 'ميزانية',
    'zadet': 'زادت', 'b2et': 'بقت', 'ba2et': 'بقت', 'lo': 'لو', 'law': 'لو', 'a7san': 'احسن',
    'akbar': 'اكبر', 'a3la': 'اعلي', 'asra3': 'اسرع', 'sare3': 'سريع', 'sor3a': 'سرعه', 'fihom': 'فيهم',
    'menhom': 'منهم', 'nerga3': 'نرجع', 'erga3': 'ارجع', 'mawdo3': 'موضوع', 'elmawdo3': 'الموضوع',
    /* 5.0-4 Franco graph vocabulary: «eh badil X» / «el code da
       beta3 eh» / «el ba2a di tab3 nezam eh» / «eh el ba2at elly
       3ala nafs el nezam» / «el gehaz da byerkeb ma3 eh» */
    'eh': 'ايه', 'beta3': 'بتاع', 'bta3': 'بتاع', 'tab3': 'تبع', 'nezam': 'نظام', 'elnezam': 'النظام',
    'gehaz': 'جهاز', 'elgehaz': 'الجهاز', 'byerkeb': 'بيتركب', 'byrkeb': 'بيتركب', 'nafs': 'نفس',
    'elly': 'اللي', '3ala': 'على', 'ma3': 'مع', 'elcode': 'الكود', 'elkod': 'الكود',
    'ba2at': 'باقات', 'elba2at': 'الباقات', 'elba2a': 'الباقه', 'badilo': 'بديله', 'badilha': 'بديلها',
    'eghra2at': 'اجراءات', 'elrosom': 'الرسوم', 'rosom': 'رسوم', 'mortabta': 'مرتبطه', 'mortabt': 'مرتبط'
  };
  var ARABIZI_DIGIT = { '2': 'ا', '3': 'ع', '5': 'خ', '6': 'ط', '7': 'ح', '8': 'غ' };
  function isArabizi(raw) {
    var t = String(raw || '');
    if (/[\u0621-\u064A]/.test(t)) return false; /* Arabic present → not Arabizi */
    var toks = t.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    if (!toks.length) return false;
    var hits = toks.filter(function (x) { return ARABIZI[x] || /[235678]/.test(x); }).length;
    return hits >= 1 && hits / toks.length >= 0.3;
  }
  function arabiziToArabic(raw) {
    var mapped = String(raw || '').toLowerCase().split(/(\s+)/).map(function (part) {
      if (!/\S/.test(part)) return part;
      var core = part.replace(/[^a-z0-9]/g, '');
      if (ARABIZI[core]) return part.replace(core, ARABIZI[core]);
      if (/[a-z]/.test(core) && /[235678]/.test(core)) {
        return part.replace(core, core.replace(/[235678]/g, function (d) { return ARABIZI_DIGIT[d] || d; }));
      }
      return part;
    }).join('');
    /* «lel ma7al» maps token-wise to «لل محل» — the Arabic
       preposition joins its noun («للمحل»); downstream customer/
       category patterns expect the joined form */
    return mapped.replace(/(^|\s)لل\s+(محل|بيت|مكتب|شركه|موبايل|كافيه|مطعم)/g, '$1لل$2');
  }

  /* ---------- evidence spans ---------- */
  function spanOf(raw, re) {
    var m = String(raw || '').match(re);
    return m ? m[0] : null;
  }
  function slot(value, confidence, evidence, source) {
    if (value == null) return null;
    return { value: value, confidence: confidence, evidence_span: evidence || null, source: source || 'explicit' };
  }

  /* scenario conversion constants — mirror chat.js scenarioAnswer */
  var PER_ACT = { study: 110, video: 180, gaming: 40, social: 60, wfh: 120, download: 200, calls: 30 };
  var ACT_PATTERNS = [
    ['study', /(مذاكر|دراس|محاضرات|كورسات|جامعه|مدرسه|تعليم|بنذاكر|بيذاكر|بذاكر|بتذاكر)/],
    ['wfh', /(شغل من البيت|بشتغل من البيت|شتغل من البيت|شغلي من البيت|اجتماعات|زووم|zoom|شغل اونلاين|ريموت|ميتينج)/],
    ['video', /(يوتيوب|youtube|نتفليكس|netflix|فيديو|افلام|مسلسلات|مشاهده|بتفرج|بنتفرج|نتفرج|بيتفرج|اتفرج|شاهد|بشاهد|watchit|ستريمنج)/],
    ['gaming', /(لعب|جيمينج|جيمنج|gaming|العاب|بلايستيشن|فيفا|بابجي|بينج|متقطعش)/],
    ['social', /(سوشيال|فيسبوك|تيك توك|انستجرام|واتساب|سناب)/],
    ['download', /(تحميل|داونلود|تنزيل|تورنت)/],
    ['calls', /(مكالمات فيديو|مكالمات)/]
  ];
  function peopleOf(q) {
    var m = q.match(/(\d+)\s*(اشخاص|أشخاص|افراد|أفراد|شخص)/);
    if (m) return { n: parseInt(m[1], 10), span: m[0] };
    var words = { 'شخصين': 2, 'اتنين': 2, 'تلاته': 3, 'ثلاثه': 3, 'تلات': 3, 'اربعه': 4, 'أربعه': 4, 'اربع': 4, 'خمسه': 5, 'خمس': 5, 'سته': 6, 'سبعه': 7 };
    for (var w in words) { if (new RegExp('(^|\\s)' + w + '(\\s|$)').test(q)) return { n: words[w], span: w }; }
    if (/(انا ومراتي|انا ومراتى|احنا اتنين)/.test(q)) return { n: 2, span: 'انا ومراتي' };
    if (/(انا لوحدي|لوحدي|شخص واحد)/.test(q)) return { n: 1, span: 'لوحدي' };
    return null;
  }

  function profile(rawInput, qo, ctx) {
    var raw = rawInput == null ? '' : String(rawInput);
    qo = qo || {};
    ctx = ctx || {};
    var arabizi = isArabizi(raw);
    var analysisText = arabizi ? arabiziToArabic(raw) : raw;
    var q = normalize(analysisText);
    var assumptions = [];
    var p = {
      version: VERSION,
      arabizi: arabizi,
      service_category: null,
      customer_type: null,
      payment_type: null,
      budget: null,
      usage_level: null,
      required_capacity: { gb: null, voice_units: null, speed_mbps: null },
      contract_preference: null,
      usage_purpose: null,
      constraints: [],
      requirements: { explicit: [], implicit: [] },
      assumptions: assumptions,
      completeness: { filled: [], missing_critical: [], clarify: null }
    };
    function req(kind, text) { if (p.requirements[kind].indexOf(text) === -1) p.requirements[kind].push(text); }
    function constraint(type, value, confidence, evidence, source) {
      p.constraints.push({ type: type, value: value, confidence: confidence, evidence_span: evidence || null, source: source || 'explicit' });
    }

    /* --- service_category: explicit qo slots only --- */
    var catVal = qo.category || (qo.division === 'Mobile' ? 'mobile' : qo.division === 'FBB' ? 'home' : qo.division === 'FV' ? 'landline' : null);
    if (catVal) p.service_category = slot(catVal, 'high', spanOf(raw, /(موبايل|بيت|منزلي|ارضي|أرضي|هوم|نت)/), 'explicit');
    if (qo.constraints && qo.constraints.no_landline) {
      constraint('no_landline', true, 'high', spanOf(raw, /(من غير|بدون|مش عايز|مش عاوز)\s*(خط\s*)?(ارضي|أرضي)/) || 'من غير خط أرضي');
      if (!p.service_category) p.service_category = slot('air', 'high', 'من غير خط أرضي', 'inferred');
      req('explicit', 'إنترنت من غير خط أرضي (WE Air)');
    }

    /* --- customer_type: qo concept only, never guessed --- */
    if (qo.customer_type) p.customer_type = slot(qo.customer_type, 'high', spanOf(raw, /(محل|شركه|شركة|مكتب|كافيه|مطعم|بيزنس|تجاري)/), 'explicit');
    else if (/(للمحل|للمكتب|للشركه|للشركة|للكافيه|للمطعم|شغل تجاري)/.test(q)) p.customer_type = slot('business', 'high', spanOf(raw, /(محل|مكتب|شركه|شركة|كافيه|مطعم)/), 'explicit');

    /* --- payment_type --- */
    if (qo.payment_type) p.payment_type = slot(qo.payment_type, 'high', spanOf(raw, /(فاتوره|فاتورة|كارت|اخر الشهر|آخر الشهر|مقدم|مسبق)/), 'explicit');
    if (/(اقل|أقل|ارخص|أرخص|اصغر|أصغر)\s*(فاتوره|فاتورة)/.test(q)) {
      req('explicit', 'أقل فاتورة شهرية (الأرخص)');
      if (!p.payment_type) {
        p.payment_type = slot('bill', 'medium', spanOf(raw, /(اقل|أقل|ارخص|أرخص)\s*(فاتوره|فاتورة)/), 'inferred');
        assumptions.push('«أقل فاتورة» اتفهمت كطلب أرخص نظام فاتورة — لو قصدك كارت قولّي');
      }
    }

    /* --- budget (qo already parses min/max/soft) --- */
    if (qo.budget && (qo.budget.max != null || qo.budget.min != null)) {
      p.budget = { min: qo.budget.min != null ? qo.budget.min : null, max: qo.budget.max != null ? qo.budget.max : null, soft: !!qo.budget.soft, confidence: 'high', evidence_span: spanOf(raw, /(\d[\d,.]*\s*(جنيه|ج|egp)|ميزانيه|ميزانية|معايا|حوالي|في حدود)/i), source: 'explicit' };
    }

    /* --- activities, people, capacity (scenario math parity) --- */
    var acts = [];
    ACT_PATTERNS.forEach(function (ap) { if (ap[1].test(q)) acts.push(ap[0]); });
    if (qo.scenario && qo.scenario.activities) qo.scenario.activities.forEach(function (a) { if (acts.indexOf(a) === -1) acts.push(a); });
    var peopleHit = peopleOf(q);
    var people = peopleHit ? peopleHit.n : (qo.scenario && qo.scenario.people ? qo.scenario.people : null);
    var elderly = /(والدتي|والدي|كبار السن|امي|ابويا|جدتي|جدي|ستي)/.test(q);
    var kids = /(اطفال|أطفال|عيال صغير|ولاد صغير|اطفالي|اولادي|ابني|بنتي|ولادي|عيالي)/.test(q);
    if (elderly) { constraint('simplicity', 'elderly', 'high', spanOf(raw, /(والدتي|والدي|كبار السن|امي|ابويا|جدتي|جدي)/)); req('implicit', 'استخدام بسيط لكبار السن'); }
    if (kids) { constraint('kids', true, 'high', spanOf(raw, /(اطفال|أطفال|ابني|بنتي|اولادي)/)); req('implicit', 'محتوى أطفال آمن'); }

    var capacityEvidence = null;
    if (qo.quota && qo.quota.value != null) {
      var _qgb = qo.quota.unit === 'MB' ? qo.quota.value / 1000 : qo.quota.value;
      p.required_capacity.gb = slot(_qgb, 'high', spanOf(raw, /(\d+\s*(جيجا|ميجا|gb|mb))/i), 'explicit');
    } else if (qo.quota_need != null) {
      p.required_capacity.gb = slot(qo.quota_need, 'high', spanOf(raw, /(\d+\s*(جيجا|gb))/i), 'explicit');
    } else if (acts.length) {
      var pp = people || (kids ? 2 : 1);
      var sorted = acts.map(function (a) { return PER_ACT[a] || 0; }).sort(function (a, b) { return b - a; });
      var perPerson = sorted[0] + (sorted[1] ? Math.round(sorted[1] * 0.3) : 0);
      var needGB = Math.max(perPerson * pp + (acts.indexOf('gaming') !== -1 ? 150 : 0), 30);
      p.required_capacity.gb = slot(needGB, people ? 'medium' : 'low', peopleHit ? peopleHit.span : null, 'inferred');
      capacityEvidence = { people: pp, activities: acts.slice(), per_person_gb: perPerson };
      assumptions.push('السعة التقديرية ' + needGB + ' جيجا/شهر محسوبة من (' + pp + ' × ' + perPerson + ' جيجا للفرد' + (acts.indexOf('gaming') !== -1 ? ' + 150 تحميلات ألعاب' : '') + ') — تقدير استخدام مش رقم رسمي');
      var speedNeed = (pp >= 4 || acts.indexOf('gaming') !== -1) ? 70 : pp >= 2 ? 50 : 30;
      p.required_capacity.speed_mbps = slot(speedNeed, 'medium', null, 'inferred');
    }
    if (qo.speed_mbps != null) p.required_capacity.speed_mbps = slot(qo.speed_mbps, 'high', spanOf(raw, /(\d+\s*(ميجا|mbps))/i), 'explicit');
    else if (qo.speed_need != null && !p.required_capacity.speed_mbps) p.required_capacity.speed_mbps = slot(qo.speed_need, 'medium', null, 'inferred');
    if (/(سريع|سرعه عاليه|سرعة عالية|متقطعش|بينج)/.test(q) && acts.indexOf('gaming') !== -1) {
      if (!p.required_capacity.speed_mbps || p.required_capacity.speed_mbps.value < 70) p.required_capacity.speed_mbps = slot(70, 'medium', spanOf(raw, /(سريع|متقطعش|بينج)/), 'inferred');
    }
    if (qo.voice_units) p.required_capacity.voice_units = slot(qo.voice_units, 'high', spanOf(raw, /(وحدات|دقايق|دقائق|مكالمات)\s*(كتير|كثير)?/), 'explicit');
    else if (qo.scenario && qo.scenario.voice_heavy) p.required_capacity.voice_units = slot('high', 'high', spanOf(raw, /(وحدات|دقايق|مكالمات)/), 'explicit');
    else if (/(دقايق|دقائق|مكالمات|وحدات)/.test(q) && !/(من غير|بدون|مش عاوز|مش عايز|مش محتاج)\s*(مكالمات|دقايق|دقيقه|صوت)/.test(q)) p.required_capacity.voice_units = slot('standard', 'high', spanOf(raw, /(دقايق|دقائق|مكالمات|وحدات)/), 'explicit');
    if (p.required_capacity.voice_units) req('explicit', 'وحدات صوتية كتيرة');

    /* monthly sufficiency without a number: constraint, gb stays null */
    if (/(تكفيني الشهر|تكفي الشهر|يكفيني الشهر|يكفي الشهر|تكمل الشهر|متخلصش قبل الشهر|تكفيني لاخر الشهر)/.test(q)) {
      constraint('monthly_sufficiency', true, 'high', spanOf(raw, /(تكفيني|يكفيني|تكفي|يكفي)\s*(الشهر|لاخر الشهر)?/));
      req('explicit', 'سعة تكفي الشهر كله');
      if (p.required_capacity.gb && p.required_capacity.gb.source === 'inferred' && !acts.length) p.required_capacity.gb = null;
    }

    /* --- usage_level + purpose --- */
    if (acts.length) {
      var purposeMap = { gaming: 'gaming', video: 'streaming', wfh: 'work_from_home', study: 'study', social: 'social', download: 'downloads', calls: 'calls' };
      p.usage_purpose = slot(purposeMap[acts[0]] || acts[0], 'high', null, 'explicit');
    }
    if (p.customer_type && p.customer_type.value === 'business') p.usage_purpose = slot('business', 'high', p.customer_type.evidence_span, 'explicit');
    var gbVal = p.required_capacity.gb ? p.required_capacity.gb.value : null;
    if (gbVal != null) p.usage_level = slot(gbVal >= 300 ? 'heavy' : gbVal >= 100 ? 'moderate' : 'light', p.required_capacity.gb.confidence, null, p.required_capacity.gb.source);
    else if (/(كتير|كثير|تقيل|ثقيل|استهلاك عالي|بيسحب كتير)/.test(q)) p.usage_level = slot('heavy', 'medium', spanOf(raw, /(كتير|كثير|تقيل|استهلاك عالي)/), 'inferred');

    /* --- contract preference --- */
    if (/(من غير عقد|بدون عقد|من غير التزام|بدون التزام|مش عايز عقد|مش عاوز التزام|من غير ما اتقيد|الغي في اي وقت|ألغي في أي وقت)/.test(q)) p.contract_preference = slot('no_contract', 'high', spanOf(raw, /(من غير|بدون)\s*(عقد|التزام)/), 'explicit');
    else if (/(عقد سنه|عقد سنة|التزام سنه|سنوي|دفع سنوي|ادفع سنه|ادفع سنة)/.test(q)) p.contract_preference = slot('annual_ok', 'high', spanOf(raw, /(سنوي|سنه|سنة)/), 'explicit');
    else if (/(شهري|كل شهر|شهر بشهر)/.test(q) && qo.intent === 'recommend') p.contract_preference = slot('monthly', 'medium', spanOf(raw, /(شهري|كل شهر)/), 'inferred');
    if (p.contract_preference && p.contract_preference.value === 'no_contract') constraint('no_contract', true, 'high', p.contract_preference.evidence_span);

    /* --- bundled services / keep number --- */
    if (/(فاتوره\s*(1|واحده|واحدة|وحده)|فاتورة\s*(1|واحدة)|اجمع خدماتي|أجمع خدماتي|اجمع كل حاجه|حساب واحد|كل خدماتي في|اجمع.*خدمات)/.test(q)) {
      constraint('bundled_services', true, 'high', spanOf(raw, /(فاتوره واحده|فاتورة واحدة|اجمع خدماتي|أجمع خدماتي|حساب واحد)/));
      req('explicit', 'تجميع الخدمات في فاتورة واحدة (أنظمة مجمعة)');
      if (!p.service_category) p.service_category = slot('bundled', 'high', 'فاتورة واحدة', 'inferred');
    }
    if (/(احتفظ برقمي|نفس الرقم|برقمي القديم|اخلي رقمي|أخلي رقمي|مغيرش رقمي|من غير ما اغير الرقم)/.test(q)) {
      constraint('keep_number', true, 'high', spanOf(raw, /(احتفظ برقمي|نفس الرقم|برقمي القديم)/));
      req('explicit', 'الاحتفاظ بنفس الرقم (تحويل الرقم)');
    }

    /* --- context inheritance (labelled, explicit wins) --- */
    if (ctx && ctx.needs) {
      ['service_category', 'customer_type', 'payment_type', 'contract_preference'].forEach(function (k) {
        if (!p[k] && ctx.needs[k]) { p[k] = { value: ctx.needs[k].value, confidence: 'medium', evidence_span: null, source: 'context' }; }
      });
      if (!p.budget && ctx.needs.budget) p.budget = Object.assign({}, ctx.needs.budget, { source: 'context', confidence: 'medium' });
    }

    /* --- completeness + clarify policy --- */
    var filled = [];
    ['service_category', 'customer_type', 'payment_type', 'budget', 'usage_level', 'contract_preference', 'usage_purpose'].forEach(function (k) { if (p[k]) filled.push(k); });
    if (p.required_capacity.gb) filled.push('required_capacity.gb');
    if (p.required_capacity.voice_units) filled.push('required_capacity.voice_units');
    p.completeness.filled = filled;

    var wantsRecommend = qo.intent === 'recommend' || /(عايز باقه|عايز باقة|محتاج نت|محتاج باقه|ايه انسب|ايه أنسب)/.test(q) || acts.length > 0 || p.constraints.length > 0;
    /* clarify exclusions: routes that own their asks outright —
       superlatives (incl. grandfather scope), recommend-verbs
       (wizard flow), installments, procedures, child/elderly
       scenario signals, named products */
    var _coachCtx = /(عميل|العميل)/.test(q) && /(بيقول|متردد|مقتنع|غالي|بيشتكي|عصبي|رافض|اعتراض|بيزعق|محتار)/.test(q) && !/(بكام|سعر باقة|سعر باقه)/.test(q);
    var _clarifyExcluded = !!qo.system_id || qo.intent === 'price' || qo.intent === 'code' || qo.intent === 'procedure' || qo.intent === 'fee' || qo.validity === 'grandfather' || !!qo.comparison_metric || !!qo.budget || !!qo.followup || (qo.scenario && qo.scenario.tv) || _coachCtx || /\d+\s*(جنيه|جم|egp)/i.test(q) || /(اغلى|ارخص|افضل|اكبر|اسرع|احسن|اوفر|رشح|تنصح|انصح|تقسيط|قسط|وفاه|متوفي|مات|توفي|اوراق|بدل فاقد|ضيع|ضاع|المطلوب|مطلوب|اجنبي|جواز|يعمل ايه|أوراق|خطوات|الغاء|إلغاء|اشتراك|اشترك|اشتري|ابيع|بيع|تحويل|ترقيه|نقل ملكيه|تلفزيون|قنوات|رياضيه|رياضية|ازود|اضيف|اضافه|إضافه|اكسترا|extra|بيستهلك|استهلاك)/.test(q) || elderly || kids;
    var namedProduct = _clarifyExcluded;
    if (wantsRecommend && !namedProduct) {
      if (!p.service_category && !acts.length && filled.length === 0 && (p.constraints.length === 0 || (qo.intent !== 'recommend' && p.constraints.every(function (c) { return c.type === 'monthly_sufficiency'; })))) {
        /* scenario evidence (activities/people) owns its own route —
           the scenario engine recommends with stated assumptions;
           clarifying the category here would preempt it */
        p.completeness.missing_critical.push('service_category');
        p.completeness.clarify = { slot: 'service_category', question_ar: 'تمام، هرشحلك أنسب باقة. العميل محتاج إيه بالظبط؟', options: [{ label: '📱 نت موبايل', send: 'عايز باقة نت موبايل' }, { label: '🌐 نت البيت', send: 'عايز باقة نت للبيت' }, { label: '📞 مكالمات ووحدات', send: 'عايز باقة مكالمات ووحدات' }, { label: '⭐ فاتورة شاملة (Gold)', send: 'عايز نظام فاتورة شاملة' }] };
      } else if (p.service_category && p.service_category.value !== 'air' && p.service_category.value !== 'bundled' && !p.required_capacity.gb && !p.required_capacity.voice_units && !p.budget && !acts.length && !elderly && !qo.comparison_metric && !/(ارخص|اقل|افضل|اكبر|اسرع|اغلى)/.test(q)) {
        /* usage-missing is recorded for diagnostics; the scenario
           engine's own usage clarify (established wording) owns the
           question — the Needs layer never double-asks */
        p.completeness.missing_critical.push('usage');
      }
    }
    if (capacityEvidence) p.capacity_evidence = capacityEvidence;
    return p;
  }

  var api = { VERSION: VERSION, profile: profile, isArabizi: isArabizi, arabiziToArabic: arabiziToArabic, normalize: normalize, PER_ACT: PER_ACT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WENeedsCore = api;
})(typeof window !== 'undefined' ? window : this);
