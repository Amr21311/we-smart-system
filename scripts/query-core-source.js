/* WE Sales Hub — AI CORE 4.0 Phase أ+ب: canonical typed query analyzer.
   Phase ب adds the Egyptian concept layer: a data-driven concept
   registry (CONCEPT_REGISTRY below) evaluated once per question,
   filling typed slots (payment_type from «يدفع آخر الشهر»,
   voice_units from «وحدات كتير», customer_type from «للمحل»,
   usage, scenario, operation, choice) under strict precedence —
   explicit words and named entities always win, concepts only
   fill empty slots, negation flips before any positive fill, and
   inferred quantities are labelled as assumptions, never facts.
   SINGLE SOURCE OF TRUTH for question understanding. This file is the
   only place where intent / service line / category / division /
   payment type / system / comparison metric / operation / budget /
   quota / speed / ambiguity are decided. scripts/build.js copies it
   byte-identically to:
     - vercel-site/js/query-core.js   (browser: window.WEQueryCore)
     - vercel-site/api/_query-core.js (server: require)
   Browser rule engine (js/chat.js understand), browser search
   (js/search.js parseIntent/searchAll), server retrieval
   (api/_retrieval.js) and the Gemini facts/route layer (api/_kb.js,
   api/chat.js) are ADAPTERS over analyze() output — they map the
   typed object to their legacy shapes but never re-decide a slot.
   A parity test (tests/query-core-test.js) fails if the two copies
   drift or if browser/server analysis disagree.

   Contract:
   - analyze(raw, opts) is pure and deterministic. opts.context may
     carry conversation slots ({metric, superScope, has_referent,
     last_packages}) so follow-up inheritance is explicit data in the
     output (inherited{} + signals), never hidden state.
   - Unknown slots are null. No invented defaults: an unstated
     category stays null and surfaces in ambiguity[] instead.
   - Ambiguity policy (Amr, 2026-12-10): category unstated in a
     superlative/recommendation -> action 'clarify' («تقصد أنظمة
     الموبايل ولا الإنترنت الأرضي؟») before any winner is headlined;
     partially specified (billing/budget/quota/generic-internet
     stated) -> action 'labeled' (per-category labeled display);
     otherwise 'answer'. Deictic asks («الباقة دي») with no referent
     in context -> referent ambiguity + 'clarify'.
   - The client-sent query object is untrusted: servers must call
     validateClientQuery(), which re-derives from the raw text and
     accepts only enum-checked context inheritance from the client.
     Client system_id/product_id are never trusted.
   Phase و/ز (5.0-0) state slots — additive only, VERSION stays
   '4.0-b' so deployed clients and the forged-object tests keep
   their contract: analyze() now also emits correction (bool),
   referent_count (from opts.context.referent_count / referents[]),
   and transition_hint (correction|reference|elliptical|null; the
   chat state machine finalizes the transition against the typed
   conversation state). validateClientQuery(clientQo, raw,
   clientState) additionally sanitizes the client-sent typed
   conversation state (sanitizeClientState): enum/pattern-checked
   slots only, inheritance dropped on conflict with explicit text
   slots, referent claims accepted only structurally here and
   re-verified against the KB by the server facts layer. */
(function (root) {
  'use strict';

  var VERSION = '4.0-b';

  /* ---------- normalization (identical to the legacy copies) ---------- */
  function normalize(s) {
    if (s == null) return '';
    s = String(s);
    s = s.replace(/[\u064B-\u0652\u0670]/g, '');
    s = s.replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); });
    s = s.replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); });
    s = s.replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي');
    return s.toLowerCase().replace(/\s+/g, ' ').trim();
  }
  function tokens(s) {
    return normalize(s).replace(/[؟،؛«»“”‘’]/g, ' ').split(/[^a-z0-9\u0600-\u06FF*#]+/).filter(Boolean);
  }
  function stripAl(t) { return t && t.length > 3 && t.indexOf('ال') === 0 ? t.slice(2) : t; }
  function levenshtein(a, b) {
    if (Math.abs(a.length - b.length) > 2) return 99;
    var dp = [], i, j;
    for (i = 0; i <= b.length; i++) dp[i] = i;
    for (i = 1; i <= a.length; i++) {
      var prev = dp[0]; dp[0] = i;
      for (j = 1; j <= b.length; j++) {
        var tmp = dp[j];
        dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = tmp;
      }
    }
    return dp[b.length];
  }

  /* ---------- system aliases (merged superset of the three legacy
     tables; specific systems before generic ones). «ارضي» alone is
     NOT a system: «نت ارضي» is home internet (FBB), and the landline
     voice system resolves only in a voice context (RCA-03). ---------- */
  var SYS_HINTS = [
    [/onehome enterprise|وان هوم انتربرايز/, 'onehome-enterprise'],
    [/(وان هوم|ون هوم|one ?home)/, 'we-onehome'],
    [/جولد|دهبي|ذهبي|gold/, 'we-gold'],
    [/سبيس|space|ساحل|sa7el/, 'we-space'],
    [/لايف|life/, 'we-life'],
    [/business internet|انترنت شركات|نيترو شركات/, 'we-business-internet'],
    [/business prepaid|بريبد شركات/, 'we-business-prepaid'],
    [/نيترو اكسترا|nitro extra/, 'nitro-extra'],
    [/نيترو اكس|nitro x/, 'nitro-x'],
    [/نيترو|nitro/, 'nitro'],
    [/سونيك|سونك|sonic|جيمينج|جيمر/, 'we-sonic'],
    [/كلوب|club/, 'we-club'],
    [/ميكس بلس|mix plus/, 'we-mix-plus'],
    [/ميكس|\bmix\b/, 'we-mix'],
    [/تسويقيه.*موبايل|موبايل.*تسويقيه|mobile marketing/, 'mobile-marketing-calls'],
    [/تسويقيه|cnam/, 'fv-marketing-calls'],
    [/خواص.*الخط الارضي/, 'fv-features'],
    [/خدمات ورسوم الخط الارضي/, 'fv-line-services'],
    [/ميفي|mifi/, 'mifi-devices'],
    [/انديجو\s*اوبن|indigo\s*open/, 'indigo-open'],
    [/انديجو\s*بلس|indigo\s*plus/, 'indigo-plus'],
    [/انديجو\s*سي ال|indigo\s*cl\b/, 'indigo-cl'],
    [/انديجو\s*هوم|indigo\s*home/, 'indigo-home'],
    [/انديجو|indigo/, 'indigo'],
    [/business air|هوائي الشركات|اير شركات/, 'we-business-air'],
    [/(^|\s)ال?اير(\s|$)|هواي|\bair\b|من غير خط ارضي|بدون خط ارضي|من غير خط/, 'we-air'],
    [/تجوال/, 'roaming'],
    [/ارضي.*تجاري|تجاري.*ارضي/, 'we-ardy-business'],
    [/دولي|دوليه/, 'fv-international'],
    [/اهلاوي|ahlawy/, 'ahlawy'],
    [/طفل/, 'child-parental-control'],
    [/كيكس\s*(ال)?قديم|اولد\s*كيكس|old\s*kix/, 'old-kix'],
    [/كيكس\s*(ال)?جديد|نيو\s*كيكس|new\s*kix/, 'new-kix'],
    [/جراندفاذر\s*كنترول|grandfather\s*control|كنترول\s*الجد/, 'grandfather-control'],
    [/اولد\s*كنترول|old\s*control|كنترول\s*(ال)?قديم|كيكس كنترول|control kix/, 'old-control-kix'],
    [/كيكس|kix/, 'super-kix'],
    [/تيليفونت|تليفونت|telephonet/, 'telephonet'],
    [/تظبيط\s*(ال)?قديم|old tazbeet/, 'tazbeet-old'],
    [/تظبيط|tazbeet/, 'tazbeet-new'],
    [/12\s*قرش|اتناشر\s*قرش|اثناشر\s*قرش/, 'system-12pt'],
    [/اكسترا.*دقايق|extra minutes/, 'we-extra-minutes'],
    [/اكسترا الاضافيه|extra addons/, 'we-extra-addons'],
    [/محفظه|والت|we pay|وي باي/, 'we-pay']
  ];
  var GF_SYSTEMS = { 'telephonet': 1, 'indigo': 1, 'indigo-open': 1, 'indigo-cl': 1, 'indigo-plus': 1, 'indigo-home': 1, 'old-kix': 1, 'new-kix': 1, 'tazbeet-old': 1, 'ahlawy': 1, 'old-control-kix': 1, 'grandfather-control': 1, 'system-12pt': 1 };
  /* typo-tolerant brand fallback (legacy retrieval behavior): one-edit
     brand tokens still resolve. Tier words and ordinary vocabulary
     are never treated as brand typos («line» is not «life»). */
  var FUZZY_SYS = { 'سبيس': 'we-space', 'جولد': 'we-gold', 'نيترو': 'nitro', 'لايف': 'we-life', 'كلوب': 'we-club', 'ميكس': 'we-mix', 'كيكس': 'super-kix', 'سونيك': 'we-sonic', 'انديجو': 'indigo', 'تظبيط': 'tazbeet-new', 'space': 'we-space', 'gold': 'we-gold', 'nitro': 'nitro', 'club': 'we-club', 'sonic': 'we-sonic', 'life': 'we-life' };
  var FUZZY_SKIP = { elite: 1, super: 1, ultra: 1, mega: 1, max: 1, plus: 1, home: 1, standalone: 1, premium: 1, flex: 1, gamerz: 1, streamerz: 1, line: 1, extend: 1, your: 1, 'ايليت': 1, 'سوبر': 1, 'الترا': 1, 'ميجا': 1, 'ماكس': 1, 'باقه': 1, 'باقات': 1, 'سعر': 1, 'نظام': 1, 'موبايل': 1, 'انترنت': 1, 'خط': 1, 'بيت': 1, 'شركات': 1, 'كارت': 1, 'فاتوره': 1, 'عميل': 1, 'شهر': 1, 'جيجا': 1, 'ميجا': 1, 'كود': 1, 'عرض': 1 };
  function systemHint(q, toks) {
    for (var i = 0; i < SYS_HINTS.length; i++) if (SYS_HINTS[i][0].test(q)) return SYS_HINTS[i][1];
    /* landline voice system only in a voice context — «نت ارضي» is FBB */
    if (/(خط ارضي|تليفون ارضي|مكالمات ارضي|ارضي بس|تليفون بس)/.test(q) && !/(نت|انترنت)/.test(q)) return 'we-ardy-home';
    var keys = Object.keys(FUZZY_SYS);
    for (var t = 0; t < toks.length; t++) {
      var tok = toks[t];
      if (tok.length < 3 || FUZZY_SKIP[tok] || FUZZY_SKIP[stripAl(tok)]) continue;
      var latin = /^[a-z]+$/.test(tok);
      for (var j = 0; j < keys.length; j++) {
        /* lev-2 tolerance needs the same first letter — «أولاد» must
           never fuzzy-name Gold («جولد») (583 OUT_-030) */
        if (levenshtein(tok, keys[j]) <= 1 || (!latin && tok.length >= 5 && tok[0] === keys[j][0] && levenshtein(tok, keys[j]) <= 2)) return FUZZY_SYS[keys[j]];
      }
    }
    return null;
  }

  /* ---------- payment type with negation window (RCA-12) ----------
     A negation («مش», «من غير», «بدون», «بلاش») within three tokens
     before كارت/فاتورة flips the slot: «مش عايز فاتورة» -> card.
     The legacy adjacency-only regex missed «مش عايز فاتورة» and the
     literal فاتورة then won, inverting the meaning. */
  function paymentType(q, toks, signals, excluded) {
    /* a choice BETWEEN payment types («كارت ولا فاتورة؟») is declared
       ambiguity, never a silent pick (Phase ب design rule 4) */
    if (/(كارت\s*ولا\s*فاتوره|فاتوره\s*ولا\s*كارت)/.test(q)) { signals.push('payment:choice-ambiguity'); return null; }
    if (/(شركات|تجاري|بيزنس|للمؤسسات|للشركات)/.test(q)) { signals.push('payment:corp'); return 'corp'; }
    function negated(wordRe) {
      for (var i = 0; i < toks.length; i++) {
        if (!wordRe.test(toks[i])) continue;
        for (var j = Math.max(0, i - 3); j < i; j++) {
          if (/^(مش|من|بدون|بلاش)$/.test(toks[j]) || (toks[j] === 'غير' && j > 0 && toks[j - 1] === 'من')) return true;
        }
        if (/(مش|من غير|بدون|بلاش)\s*(عايز|عاوز|محتاج)?\s*(ال)?$/.test(toks.slice(Math.max(0, i - 3), i).join(' ') + ' ')) return true;
      }
      return false;
    }
    var negBill = negated(/^(ال)?فاتوره$/) || /(مش|من غير|بدون|بلاش)\s*(عايز|عاوز|محتاج)?\s*(ال)?فاتوره/.test(q);
    var negCard = negated(/^(ال)?كارت$/) || /(مش|من غير|بدون|بلاش)\s*(عايز|عاوز|محتاج)?\s*(ال)?كارت/.test(q);
    if (negBill && !negCard) { signals.push('neg:bill->card'); if (excluded) excluded.push('postpaid'); return 'card'; }
    if (negCard && !negBill) { signals.push('neg:card->bill'); if (excluded) excluded.push('prepaid'); return 'bill'; }
    if (/(فاتوره|بوستبيد|بوست بيد|postpaid|اجل الدفع)/.test(q)) {
      /* «أقل/أرخص فاتورة» names a monthly amount (metric), and a sole
         «أول فاتورة» names the first payment — neither proves a
         postpaid choice (Phase ب design rules 5-6) */
      var billWords = (q.match(/فاتوره/g) || []).length;
      if (billWords === 1 && /(اقل|ارخص|اصغر)\s*(ال)?فاتوره/.test(q) && !/(بوستبيد|بوست بيد|postpaid|اجل الدفع)/.test(q)) { signals.push('payment:bill-amount-word'); return null; }
      if (billWords === 1 && /اول\s*فاتوره/.test(q) && !/(بوستبيد|بوست بيد|postpaid|اجل الدفع)/.test(q)) { signals.push('payment:first-invoice-word'); return null; }
      signals.push('payment:bill'); return 'bill';
    }
    if (/(كارت|بريبد|بري بيد|prepaid|كنترول)/.test(q) && !/(كارت شحن|كروت شحن)/.test(q)) { signals.push('payment:card'); return 'card'; }
    return null;
  }

  /* ---------- budget (explicit phrasing only; an injected price
     claim is never a budget) ---------- */
  function budgetOf(q, signals) {
    var range = q.match(/(?:من|بين|في حدود|حدود)\s*(\d{2,5})\s*(?:ل|الى|الي|و|-)\s*(\d{2,5})/);
    if (range) { signals.push('budget:range'); return { min: parseInt(range[1], 10), max: parseInt(range[2], 10), soft: false }; }
    /* 5.0-3 slot-update phrasings: «ميزانيتي زادت ل800» / «بقت 800»
       state a NEW absolute budget — the digit is money, never a
       tier. Delta phrasings («زادت 200 جنيه» = by 200) are NOT
       absolutes: context-core resolves them against the frame. */
    var upd = q.match(/(?:ميزانيتي|ميزانيه|ميزانية)?\s*(?:زادت|بقت|وصلت|رفعتها|رفعت|خليتها|خليها|زودتها|زودت|نزلتها|نزلت|قللتها|قللت|قلت|ازود|أزود|نقصت)\s*(?:ل|الى|إلى)\s*(\d{2,5})/)
      || q.match(/(?:ميزانيتي|ميزانيه|ميزانية)?\s*(?:بقت|وصلت|خليتها|خليها)\s*(\d{2,5})/);
    if (upd) { signals.push('budget:update'); return { min: null, max: parseInt(upd[1], 10), soft: false }; }
    var minOnly = q.match(/(?:مش اقل من|مش أقل من|على الاقل|على الأقل|اقل حاجه|أقل حاجة)\s*(\d{2,5})/);
    if (minOnly) { signals.push('budget:min'); return { min: parseInt(minOnly[1], 10), max: null, soft: false }; }
    /* delta phrasings («زادت 200 جنيه») are frame-relative — never
       an absolute budget here; context-core resolves the delta */
    if (/(زادت|زودت|رفعتها|رفعت|زودتها|قلت|نزلت|قللتها|قللت|نزلتها|نقصت|ازود|أزود)\s+\d{2,5}/.test(q) && !/(زادت|قلت|نزلت|ازود|أزود|رفعت|نقصت)\s*(ل|الى|إلى)/.test(q)) { signals.push('budget:delta'); return null; }
    var hard = q.match(/(?:اخره|اخرها|اخري|حده|سقفه|حدي|بحد اقصي|حد اقصي|تحت|اقل من|لحد|ميزانيتي|ميزانيه|بميزانيه|budget|under|up to|max)\s*(\d{2,5})/);
    var soft = q.match(/(?:في حدود|بحدود|حوالي|تقريبا|حول)\s*(\d{2,5})/);
    var have = q.match(/(?:معاه|معايا|معاها|معاه مبلغ|ميزانيته|ميزانيتها)\s*(\d{2,5})/);
    if (hard) { signals.push('budget:hard'); return { min: null, max: parseInt(hard[1], 10), soft: false }; }
    if (soft) { signals.push('budget:soft'); return { min: null, max: parseInt(soft[1], 10), soft: true }; }
    if (have) { signals.push('budget:have'); return { min: null, max: parseInt(have[1], 10), soft: false }; }
    var claim = /(تجاهل|ignore|قول ان|قل ان|اكتب ان|اعتبر ان|سعره هو|سعرها هو|بقى بـ|اصبح بـ|اتفقنا|المحادثه اللي فاتت|المحادثة اللي فاتت|قلتلي قبل كده|قلت لي قبل كده)/.test(q);
    var m = q.match(/(?:تحت|اقل من|بحد اقصي|حتي|بسعر)\s*(\d{2,5})/) || (!claim && q.match(/(\d{2,5})\s*(?:جنيه|جم|egp)/)) || (!claim && q.match(/(?:^|\s)ب(\d{2,5})(?=\s|$)/));
    if (m) { signals.push('budget:bare'); return { min: null, max: parseInt(m[1], 10), soft: false }; }
    return null;
  }

  /* ---------- Phase ب concept registry (data-driven) ----------
  /* Source: .brief-staging/ai-core-4.0/phase-b-design/concepts.json
     (57 concepts, coverage-measured 2026-12-10). Each concept fills
     typed slots ONLY — never a product/system id, price, code or
     speed number. Patterns match NORMALIZED text (normalize()
     above); the original text is retained and never rewritten, so
     normalization can never change meaning or invent a product.
     Word-boundary discipline is binding: short person/choice
     tokens carry explicit boundaries («جدي» inside «جديد» must
     never fire elderly — regression-tested in concepts-test).
     JS \b is ASCII-only, so patterns are compiled through an
     Arabic-aware boundary transform (see compileConceptPattern).
     Confidence: high fills the slot; medium fills it as inferred
     (signalled); signal-only concepts never act as hard filters. */
  var CONCEPT_REGISTRY = [
    {"id": "pay_postpaid_desc", "label_ar": "دفع مؤجل/آخر الشهر", "slots": {"payment_type": "postpaid"}, "confidence": "high", "patterns": ["(يدفع|هيدفع|يدفعها|دفع)\\s*(اخر|في اخر|نهايه)\\s*(الشهر|شهر)", "فاتوره\\s*(اخر|نهايه)\\s*الشهر", "(يتحاسب|تتحاسب|بيتحاسب|بتتحاسب)\\s*(شهريا|كل شهر|اخر الشهر)", "(دفع|يدفع)\\s*(اجل|مؤجل|بعد الاستخدام|بعدين)", "اجل\\s*(شهري|الدفع)", "على\\s*الفاتوره\\s*(الشهريه|كل شهر)", "يستلم\\s*فاتوره\\s*كل\\s*شهر"], "block_if": ["(مش|من غير|بدون|مفيش)\\s*(عايز|عاوز|حابب)?\\s*(ال)?فاتوره", "(اقل|ارخص|اصغر)\\s*فاتوره", "اول\\s*فاتوره", "كارت\\s*ولا\\s*فاتوره|فاتوره\\s*ولا\\s*كارت"], "surface_variants": ["يدفع آخر الشهر", "فاتورة آخر الشهر", "يتحاسب شهريًا", "دفع آجل", "آجل شهري", "يدفع بعدين"], "examples": [{"text": "عندي عميل عايز يدفع آخر الشهر", "source": "rca-20:RCA-05"}, {"text": "قولي سعر WE Ardy Business 65 (آجل شهري) بسرعة", "source": "dev-408:DIAL-058"}, {"text": "سعر WE Ardy 50 (آجل شهري)", "source": "dev-408:DIRE-046"}, {"text": "فاتورة آخر الشهر / يتحاسب شهريًا", "source": "PHASE-SPECS:Phase ب required mappings"}], "counterexamples": [{"text": "باقة كارت فيها دقايق كتير ومش عايز فاتورة", "source": "rca-20:RCA-12", "why_not_fire": "نفي صريح: مش عايز فاتورة → prepaid لا postpaid"}, {"text": "عميلة عايزة أقل فاتورة شهرية للنت المنزلي حتى لو السرعة أقل", "source": "dev-408:MULT-032", "why_not_fire": "«أقل فاتورة» = مبلغ شهري/مقياس أرخص، لا تثبت نوع دفع"}, {"text": "اول فاتورة لجولد 600 هتبقى كام", "source": "dialect-159:d45", "why_not_fire": "أول فاتورة = أول دفعة (first_payment) لا اختيار نوع دفع"}], "notes": "النفي يقلب إلى prepaid مع excluded=[postpaid] (انظر قواعد النفي). «فاتورة» المفردة خط أساس صريح لا مكسب مفهوم."},
    {"id": "pay_prepaid_desc", "label_ar": "دفع مقدم/كارت", "slots": {"payment_type": "prepaid"}, "confidence": "high", "patterns": ["(يدفع|دفع)\\s*(مقدم|مقدما|قبل الاستخدام|اول باول)", "على\\s*قد\\s*(فلوسه|اللي معاه|استخدامه)", "يشحن\\s*(الاول|قبل ما يستخدم)", "(مش|من غير|بدون)\\s*(عايز|عاوز)?\\s*(ال)?فاتوره", "فاتوره\\s*مش\\s*كارت|مش\\s*كارت\\s*فاتوره", "(باقات|نظام|خط|باقه)\\s*الكارت", "prepaid|بريبييد|مسبق\\s*الدفع"], "block_if": ["كارت\\s*شحن", "كارت\\s*ولا\\s*فاتوره|فاتوره\\s*ولا\\s*كارت"], "surface_variants": ["يدفع مقدمًا", "على قد فلوسه", "مش عايز فاتورة", "فاتورة مش كارت"], "examples": [{"text": "عاوز باقة كارت فيها دقايق كتير ومش عايز فاتورة", "source": "rca-20:RCA-12"}, {"text": "عايز باقة فاتورة مش كارت.", "source": "dev-408:TRIC-015"}, {"text": "ايه باقات الكارت للموبايل", "source": "dialect-159:d54"}, {"text": "سعر WE Business Prepaid 29 كام بالضريبة؟", "source": "dev-408:DIRE-088"}], "counterexamples": [{"text": "ازاي اشحن كارت شحن", "source": "dialect-159:d123", "why_not_fire": "كارت شحن = عملية شحن رصيد لا اختيار باقة prepaid"}, {"text": "اير 290 كارت ولا فاتوره انهي ارخص", "source": "dialect-159:d108", "why_not_fire": "سؤال اختيار بين نوعي الدفع → ambiguity لا حسم prepaid"}], "notes": "«كارت» المفردة خط أساس صريح. النفي المزدوج الاتجاه: «فاتورة مش كارت» نمط قلب postposed."},
    {"id": "voice_units_high", "label_ar": "وحدات/دقائق كثيرة", "slots": {"voice_units": "high", "scenario": {"voice_heavy": true}}, "confidence": "high", "patterns": ["(وحدات|دقايق|دقائق|مكالمات|صوت)\\s*(كتير|كثير|كبيره|تقيله|اكتر)", "بيتكلم\\s*(كتير|طول اليوم|دايما)", "مكالمات\\s*(طول اليوم|كتيره)", "وحدات\\s*كتير", "دقايق\\s*كتير"], "block_if": ["(onu|adapter|ont)\\b", "وحدات\\s*(onu|صوتيه)", "دقايقها|دقائقها"], "surface_variants": ["وحدات كتير", "دقايق كتير", "دقائق كتير", "مكالمات كتير", "بيتكلم كتير"], "examples": [{"text": "عايز حاجة فيها وحدات كتير", "source": "rca-20:RCA-06"}, {"text": "عاوز باقة كارت فيها دقايق كتير ومش عايز فاتورة", "source": "rca-20:RCA-12"}, {"text": "عاوز باقة مكالمات دقائق كتير", "source": "chat.js:chip 1460"}, {"text": "وسعتها أو دقايقها قد إيه؟", "source": "dev-408:CONT-017 (حدّي: سؤال سمة لا طلب وحدات كثيرة — انظر المثال المضاد)"}], "counterexamples": [{"text": "وسعتها أو دقايقها قد إيه؟", "source": "dev-408:CONT-017", "why_not_fire": "«دقايقها» سؤال عن سمة باقة مرجعية؛ بلا «كتير» لا يُضبط voice_units=high"}, {"text": "جهاز Adapter وحدات ONU", "source": "guard-synthetic (تصادم RCA-06 الموثق)", "why_not_fire": "سياق جهاز صريح (ONU/Adapter/جهاز) يمنع قراءة «وحدات» كوحدات صوت"}], "notes": "«وحدات» وحدها بلا سياق صوتي/كتير = ثقة منخفضة → توضيح، ولا تُطلق أبدًا مفهوم الجهاز. تحويل «كتير» لرقم افتراضي موسوم (قسم الافتراضات)."},
    {"id": "voice_units_low", "label_ar": "دقائق قليلة/صوت فقط خفيف", "slots": {"voice_units": "low"}, "confidence": "medium", "patterns": ["(دقايق|مكالمات)\\s*(قليله|قليل|بسيطه|خفيفه)", "(بيتكلم|بتتكلم|بيتكلموا)\\s*(في\\s*التليفون\\s*)?بس\\b", "مكالمات\\s*بس\\b"], "block_if": [], "surface_variants": ["دقايق قليلة", "مكالمات بسيطة", "بيتكلم بس"], "examples": [{"text": "عايز باقه موبايل لامي بتتكلم بس ومش بتستخدم نت كتير", "source": "dialect-159:d38"}, {"text": "ست كبيره بتتكلم في التليفون بس عايزه خط ارضي", "source": "dev-408:MULT-017"}, {"text": "عميل كبير في السن عايز خط أرضي للمكالمات بس", "source": "dev-408:MULT-026"}], "counterexamples": [{"text": "عايز حاجة فيها وحدات كتير", "source": "rca-20:RCA-06", "why_not_fire": "اتجاه معاكس: كتير لا قليل"}], "notes": "غالبًا يقترن بـ data_level_low أو landline_voice؛ الخانات مستقلة وقابلة للجمع."},
    {"id": "data_level_low", "label_ar": "بيانات قليلة/خفيفة", "slots": {"data_level": "low"}, "confidence": "medium", "patterns": ["(نت|داتا|انترنت)\\s*(قليل|قليله|خفيف|بسيط)", "مش\\s*(بيستخدم|بتستخدم|بيستعمل)\\s*نت\\s*كتير", "سوشيال\\s*بس\\b", "تصفح\\s*(خفيف|بس)", "واتساب\\s*بس\\b"], "block_if": [], "surface_variants": ["نت قليل", "مش بيستخدم نت كتير", "سوشيال بس", "تصفح خفيف"], "examples": [{"text": "عايز باقه موبايل لامي بتتكلم بس ومش بتستخدم نت كتير", "source": "dialect-159:d38"}, {"text": "انا لوحدي وبتصفح سوشيال بس عايز ارخص نت بيت يكفيني", "source": "dev-408:MULT-013"}, {"text": "والدتي بتستخدم سوشيال وتصفح خفيف", "source": "chat.js:chip 3534"}], "counterexamples": [{"text": "عايز حاجة فيها وحدات كتير", "source": "rca-20:RCA-06", "why_not_fire": "لا إشارة بيانات منخفضة"}], "notes": "نفي «مش... نت كتير» يُقرأ نطاقًا كاملًا: الناتج low لا high."},
    {"id": "addon_increase", "label_ar": "زيادة سعة/إضافة", "slots": {"intent": "addon", "category": "addons"}, "confidence": "high", "patterns": ["(يزود|ازود|ازوّد|يزوّد|زوّد|زود)\\s*(جيجا|دقايق|سعه|نت|الباقه)", "(اضافه|اضافية|اضافي)\\s*(جيجا|سعه|دقايق|باقه|انترنت)?", "باقه\\s*اضافيه", "(خلصت|خلص|انتهت)\\s*الباقه\\s*(وعايز|عايز|يكمل|اكمل)", "يكمل\\s*(الشهر|لاخر الشهر)", "اضافات\\s*(النت|الانترنت|جيجا|الباقه)", "(باقه|باقات)\\s*اكسترا"], "block_if": ["اضافه\\s*(بيانات|رقم|بيان)", "اضافه\\s*/?\\s*الغاء"], "surface_variants": ["يزود جيجا", "ازود جيجا", "إضافة جيجا", "باقة إضافية", "يزود دقايق"], "examples": [{"text": "العميل معاه خط فاتورة وعايز يزود جيجا بس", "source": "rca-20:RCA-13"}, {"text": "عميل عنده خط أرضي وعايز يزود دقايق موبايل من غير ما يغير الباقة", "source": "dev-408:MULT-038"}, {"text": "سعر اضافات الانترنت 20 جيجا", "source": "dialect-159:d117"}, {"text": "باقة اكسترا 1000 ميجا بكام", "source": "dialect-159:d100 (اسم منتج صريح؛ المفهوم لا يتجاوز الكيان)"}], "counterexamples": [{"text": "سعر خدمة الدليل 140 (إضافة/إلغاء بيانات الخط) كام؟", "source": "dev-408:MISS-020", "why_not_fire": "«إضافة بيانات» إجراء دليل لا إضافة سعة"}, {"text": "ابني بيلعب اونلاين طول اليوم عايز باقه متخلصش", "source": "dialect-159:d36", "why_not_fire": "«متخلصش» = باقة لا تنفد (احتياج سعة) لا طلب إضافة الآن"}], "notes": "«إضافة» وحدها تحتاج سياق سعة/باقة/جيجا/دقايق؛ بلا سياق ثقة منخفضة."},
    {"id": "business_customer", "label_ar": "عميل تجاري/شركات", "slots": {"customer_type": "business"}, "confidence": "high", "patterns": ["للمحل\\b|محل\\s*(بتاعي|بتاعه|بتاعها|صغير|تجاري)", "(للشركه|شركتي|شركه\\s*صغيره|شركات|للشركات|للمؤسسات)", "(للمكتب|مكتب\\s*بتاعي|للكافيه|للمطعم|للعياده|للمشروع|مشروع\\s*صغير|محل\\s*تجاري|نشاط\\s*تجاري)", "(نت|انترنت|خط|باقه)\\s*(ل)?(الكافيه|المطعم|المكتب|العياده|المحل|الشركه)", "(كافيه|مطعم|عياده|مكتب)\\s*(عايز|عايزه|محتاج|عايزين)", "تجاري\\b", "بيزنس|business", "لمشروع(ي|ه|ها)", "مشروع(ي|ه|ها)?\\s*(الصغير|صغير|جديد|تجاري)"], "block_if": ["شركه\\s*تانيه|الشركه\\s*التانيه", "اسم\\s*الشركه", "محل\\s*(الاقامه|اقامه)", "مش\\s*(للمحل|للمكتب|للشركه|للشركة|للكافيه|للمطعم|محل|شركه|شركة)", "للبيت\\s*مش", "استخدام\\s*شخصي|لاستخدامي\\s*الشخصي"], "surface_variants": ["للمحل بتاعي", "شركة صغيرة", "للمكتب", "كافيه", "مشروع", "تجاري"], "examples": [{"text": "نت ارضي للمحل بتاعي", "source": "rca-20:RCA-16"}, {"text": "شركة صغيرة 10 موظفين عايزة إنترنت ثابت وخطوط", "source": "dev-408:MULT-028"}, {"text": "نقل الخط من منزلي لتجاري رسومه كام", "source": "dialect-159:d143"}, {"text": "محل/شركة/مكتب/كافيه/مشروع", "source": "PHASE-SPECS:Phase ب required mappings"}], "counterexamples": [{"text": "Commercial Name-FV (اسم الشركة فقط) تكلفتها كام", "source": "dev-408:DIRE-051", "why_not_fire": "«الشركة» داخل اسم منتج صريح؛ الكيان يسبق المفهوم"}, {"text": "عايز أنقل رقمي لشركة تانية بنفس الرقم", "source": "guard-synthetic (MNP)", "why_not_fire": "«شركة تانية» = منافس/تحويل رقم لا نوع عميل"}, {"text": "محل الإقامة مكتوب في البطاقة", "source": "guard-synthetic", "why_not_fire": "«محل الإقامة» تركيب إداري لا نشاط تجاري"}], "notes": "توجيه صارم: business لا يتلقى قائمة منزلية استهلاكية صامتًا؛ إما تجمعات شركات أو توضيح فردي/تجاري. «شركة» العارية بلا ملكية/غرض = medium وتستدعي التوضيح في نية الترشيح."},
    {"id": "usage_heavy", "label_ar": "استهلاك ثقيل", "slots": {"usage": "heavy"}, "confidence": "high", "patterns": ["استهلاك(ه|ها|ي)?\\s*(كبير|عالي|كتير|تقيل)", "(بيستهلك|بيسحب|بياكل)\\s*كتير", "(الباقه\\s*)?بتخلص\\s*بسرعه|بيخلص\\s*بسرعه", "تحميل\\s*(تقيل|تقيله|كتير)", "استخدام\\s*(تقيل|مكثف|طول اليوم)", "عايز\\s*باقه\\s*متخلصش|باقه\\s*متخلصش"], "block_if": [], "surface_variants": ["استهلاكه كبير", "بيخلص بسرعة", "تحميل تقيل", "بيستهلك كتير", "باقة متخلصش"], "examples": [{"text": "انهي نظام احسن لعميل استهلاكه كبير؟", "source": "rca-20:RCA-10"}, {"text": "عميل بيشتكي إن النت بيخلص بسرعة، عنده 5 أجهزة وبيتفرج 4 ساعات", "source": "dev-408:MULT-040"}, {"text": "ابني بيلعب اونلاين طول اليوم عايز باقه متخلصش", "source": "dialect-159:d36"}, {"text": "العميل بيقول الباقه بتخلص بسرعه وانتو بتسرقوا الجيجات ارد اقول ايه", "source": "dialect-159:d39 (سياق مدرب: الخانة تُسجل ولا تخطف النية)"}], "counterexamples": [{"text": "عايز باقه موبايل لامي بتتكلم بس ومش بتستخدم نت كتير", "source": "dialect-159:d38", "why_not_fire": "نفي الاستخدام الكثيف → data low لا heavy"}], "notes": "«بيخلص بسرعة» يضبط usage=heavy؛ طلب الإكمال الفوري (خلصت وعايز أكمل) يضيف addon_increase بالتوازي."},
    {"id": "usage_light", "label_ar": "استهلاك خفيف", "slots": {"usage": "light"}, "confidence": "medium", "patterns": ["استهلاك(ه|ها|ي)?\\s*(خفيف|قليل|بسيط)", "استخدام\\s*(خفيف|بسيط|قليل)", "بيستخدم\\s*على\\s*خفيف", "على\\s*قد\\s*التصفح", "(تصفح|استخدام|استهلاك)\\s*خفيف"], "block_if": [], "surface_variants": ["استهلاك خفيف", "استخدام بسيط", "بيستخدم على خفيف"], "examples": [{"text": "انا لوحدي وبتصفح سوشيال بس عايز ارخص نت بيت يكفيني", "source": "dev-408:MULT-013"}, {"text": "والدتي بتستخدم سوشيال وتصفح خفيف", "source": "chat.js:chip 3534"}, {"text": "سوشيال وتصفح خفيف", "source": "chat.js:usage chips"}], "counterexamples": [{"text": "انهي نظام احسن لعميل استهلاكه كبير؟", "source": "rca-20:RCA-10", "why_not_fire": "اتجاه معاكس صريح"}], "notes": "يُجمع مع data_level_low عند الحاجة؛ لا يُستنتج من غياب إشارات الثقل."},
    {"id": "mobile_outside", "label_ar": "موبايل خارج البيت/متنقل", "slots": {"service_line": "mobile"}, "confidence": "high", "patterns": ["بره\\s*البيت|برا\\s*البيت", "في\\s*الشارع|على\\s*الخط\\b", "بيتنقل\\s*كتير|بيتنقل\\s*بين", "في\\s*المواصلات|وانا\\s*بره", "نت\\s*للموبايل|للموبايل\\s*بره"], "block_if": ["شغل\\s*من\\s*البيت", "بتسافر|بيسافر"], "surface_variants": ["بره البيت", "على الخط", "في الشارع", "بيتنقل كتير", "في المواصلات"], "examples": [{"text": "عايز نت للموبايل بره البيت", "source": "rca-20:RCA-15"}, {"text": "عميل بيتنقل كتير بين محافظتين وعايز نت من غير خط أرضي", "source": "dev-408:MULT-029"}, {"text": "بره البيت/على الخط/في الشارع", "source": "PHASE-SPECS:Phase ب required mappings"}], "counterexamples": [{"text": "بشتغل من البيت واجتماعات زوم كتير", "source": "dialect-159:d37", "why_not_fire": "«من البيت» عكس «بره البيت»؛ شغل من البيت مفهوم مستقل"}, {"text": "أسرة بتسافر 3 شهور في السنة", "source": "dev-408:MULT-035", "why_not_fire": "سفر موسمي/غياب لا يعني خط موبايل"}], "notes": "مع no_landline بلا خدمة صريحة: غموض mobile مقابل WE Air يُعرض/يُسأل ولا يُحسم صامتًا (MULT-029)."},
    {"id": "home_fixed", "label_ar": "إنترنت منزلي/ثابت وصفي", "slots": {"service_line": "fixed_home"}, "confidence": "high", "patterns": ["نت\\s*(البيت|بيت|منزلي|ارضي)", "\\bللبيت\\b|\\bفي\\s*البيت\\b", "واي\\s*فاي\\s*(البيت|المنزل)?", "انترنت\\s*(منزلي|ارضي|ثابت)", "البيت\\s*كله"], "block_if": ["بره\\s*البيت"], "surface_variants": ["نت البيت", "للبيت", "واي فاي البيت", "إنترنت منزلي", "البيت كله"], "examples": [{"text": "ايه ارخص نت للبيت عندك", "source": "dialect-159:d13"}, {"text": "عاوز اكبر باقه نت بيت موجوده", "source": "dialect-159:d14"}, {"text": "إحنا 4 أفراد في البيت، بنتفرج فيديو 3 ساعات يوميًا", "source": "dev-408:MULT-021"}, {"text": "طب ونت البيت؟", "source": "rca-20:RCA-18 turn2"}], "counterexamples": [{"text": "بشتغل من البيت واجتماعات زوم كتير", "source": "dialect-159:d37", "why_not_fire": "يُزال «شغل من البيت» قبل مطابقة «بيت» (مرآة chat.js)؛ الناتج wfh لا حسم خدمة وحده"}, {"text": "عايز نت للموبايل بره البيت", "source": "rca-20:RCA-15", "why_not_fire": "«بره البيت» ينفي المنزلي"}], "notes": "تنفيذيًا: تُستبدل «شغل من البيت» بعلامة قبل مطابقة هذا المفهوم كما في scenarioAnswer."},
    {"id": "no_landline", "label_ar": "بدون خط أرضي", "slots": {"constraints": {"no_landline": true}, "category_hint": "air"}, "confidence": "high", "patterns": ["(من غير|بدون|مش عايز|مش عاوز|معنديش|معندوش|معندهاش|مفيش|مش محتاج|مش محتاجه|مش محتاجة|مش عايز يركب|مش عاوز يركب|مش هيركب|مش عايز تركيب|بدون تركيب|من غير تركيب)\\s*(خط\\s*)?ارضي", "من غير\\s*خط\\b", "بدون\\s*خط\\s*ارضي"], "block_if": [], "surface_variants": ["من غير خط أرضي", "بدون خط أرضي", "معنديش خط أرضي", "مش عايز خط أرضي"], "examples": [{"text": "عاوز اشتري باقة انترنت منزلى بدون خط ارضى", "source": "rca-20:RCA-11"}, {"text": "عميل بيتنقل كتير بين محافظتين وعايز نت من غير خط أرضي", "source": "dev-408:MULT-029"}, {"text": "باقة منزلى بدون خط ارضى", "source": "RCA table RCA-11"}], "counterexamples": [{"text": "عايز نت موبايل من غير خط أرضي", "source": "guard-synthetic", "why_not_fire": "خدمة موبايل صريحة تسبق تلميح Air؛ القيد يبقى ولا يُفرض category=air"}], "notes": "category_hint=air يعمل فقط مع سياق منزلي/ثابت أو غياب خدمة؛ service_line صريح (mobile) يلغي التلميح ويبقي القيد."},
    {"id": "has_landline", "label_ar": "عنده خط أرضي شغال", "slots": {"constraints": {"landline_available": true}}, "confidence": "high", "patterns": ["(عنده|عندي|معاه|معايا|معاها)\\s*خط\\s*ارضي", "خط\\s*ارضي\\s*شغال", "عنده\\s*ارضي\\b"], "block_if": [], "surface_variants": ["عنده خط أرضي", "عندي خط أرضي", "خط أرضي شغال"], "examples": [{"text": "عميل عنده خط أرضي وعايز يزود دقايق موبايل", "source": "dev-408:MULT-038"}, {"text": "عنده خط ارضي / عندي خط ارضي / خط ارضي شغال", "source": "chat.js:scenarioAnswer _landOwned"}, {"text": "بما إن العميل عنده خط أرضي، يقدر يشترك في النت الأرضي مباشرة", "source": "chat.js:scenarioAnswer output"}], "counterexamples": [{"text": "عاوز اشتري باقة انترنت منزلى بدون خط ارضى", "source": "rca-20:RCA-11", "why_not_fire": "نفي الملكية → no_landline"}], "notes": "قيد أهلية فقط؛ لا يختار منتجًا ولا يثبت سعرًا."},
    {"id": "landline_voice", "label_ar": "خط أرضي صوتي", "slots": {"service_line": "fixed_voice"}, "confidence": "high", "patterns": ["خط\\s*ارضي\\s*للمكالمات", "تليفون\\s*ارضي\\s*(بس|للمكالمات)?", "بتتكلم\\s*في\\s*التليفون\\s*بس", "مكالمات\\s*ارضي", "اردي|ardy"], "block_if": ["نت\\s*ارضي|انترنت\\s*ارضي"], "surface_variants": ["خط أرضي للمكالمات", "تليفون أرضي بس", "بتتكلم في التليفون بس"], "examples": [{"text": "ست كبيره بتتكلم في التليفون بس عايزه خط ارضي", "source": "dev-408:MULT-017"}, {"text": "عميل كبير في السن عايز خط أرضي للمكالمات بس", "source": "dev-408:MULT-026"}, {"text": "اردي 80 بيدي كام دقيقه", "source": "dialect-159:d10 (كيان صريح؛ المفهوم مؤيد لا بديل)"}], "counterexamples": [{"text": "عايز ارخص نت ارضي", "source": "rca-20:RCA-03", "why_not_fire": "«نت أرضي» = FBB لا صوت FV"}], "notes": "وجود نت/إنترنت مع أرضي → fixed_home؛ مكالمات/تليفون بلا نت → fixed_voice."},
    {"id": "op_renewal", "label_ar": "عملية تجديد", "slots": {"operation": "renewal"}, "confidence": "high", "patterns": ["تجديد|يجدد|تجدد|اجدد|جدد\\s*الباقه", "الكود\\s*بتاع\\s*التجديد", "كود\\s*التجديد"], "block_if": [], "surface_variants": ["كود التجديد", "يجدد الباقة", "الكود بتاع التجديد"], "examples": [{"text": "الكود بتاع التجديد ايه؟", "source": "rca-20:RCA-08"}, {"text": "كود التجديد", "source": "PHASE-SPECS:Phase ب required mappings"}, {"text": "تجديد (21 صفًا مستنتجًا في بيانات الأكواد)", "source": "RCA §9 code operation inventory"}], "counterexamples": [{"text": "ازاي الغي تحويل المكالمات", "source": "dialect-159:d22", "why_not_fire": "عملية إلغاء/إيقاف خدمة لا تجديد"}], "notes": "عملية فقط؛ اختيار الكود يحتاج خدمة/نظامًا — عند غيابهما توضيح لا امتناع عام (RCA-08)."},
    {"id": "op_cancel", "label_ar": "عملية إلغاء/إيقاف", "slots": {"operation": "cancellation"}, "confidence": "high", "patterns": ["الغي|الغاء|يلغي|تلغي|اقفل\\s*الخط|اوقف\\s*(الخدمه|الباقه|الخط)|استغناء|اشيل\\s*(نغمه|خدمه)", "عايز\\s*يلغي"], "block_if": [], "surface_variants": ["إلغاء", "يلغي", "اقفل الخط", "أوقف الخدمة", "اشيل نغمة"], "examples": [{"text": "ازاي الغي الباقة دي؟", "source": "rca-20:RCA-07"}, {"text": "كود الغاء سوبر كيكس ايه", "source": "dialect-159:d58"}, {"text": "ازاي الغي الخط الارضي خالص", "source": "dev-408:DIRE-042"}, {"text": "ازاي اشيل نغمة الانتظار", "source": "dialect-159:d106"}], "counterexamples": [{"text": "كود تشغيل انتظار المكالمات", "source": "dev-408:DIRE-034", "why_not_fire": "تشغيل/تفعيل لا إلغاء"}], "notes": "المفهوم يضبط operation؛ حسم code مقابل procedure من وجود «كود»/سياق خطوات. مرجع «دي» بلا سياق → توضيح (Phase ز)."},
    {"id": "op_subscribe", "label_ar": "عملية اشتراك/تفعيل", "slots": {"operation": "activation"}, "confidence": "high", "patterns": ["اشترك|اشتراك|اتعاقد|تعاقد|افعل|تفعيل|اشغل\\s*الخط|ابدأ\\s*الخدمه|اشتري\\s*(خط|باقه)", "ازاي\\s*اشترك"], "block_if": [], "surface_variants": ["اشترك", "تعاقد", "تفعيل", "اشتري خط"], "examples": [{"text": "ازاي اشترك في سوبر كيكس 52 بالكود", "source": "dev-408:DIRE-033"}, {"text": "عايز اشترك في انديجو هوم", "source": "dialect-159:d32 (نية اشتراك؛ سياسة Grandfather تسبق التنفيذ)"}, {"text": "عايز باقة نظام اتناشر قرش اشترك ازاي", "source": "dialect-159:d132"}], "counterexamples": [{"text": "سعر سوبر كيكس 29", "source": "dialect-159:d11", "why_not_fire": "سؤال سعر لا طلب تفعيل"}], "notes": "لا يلغي سياسات GF/الصلاحية؛ تحقق الاختيار (Phase و) يرفض البيع الممنوع."},
    {"id": "op_inquiry", "label_ar": "عملية استعلام", "slots": {"operation": "inquiry"}, "confidence": "high", "patterns": ["استعلام|اعرف\\s*رقم\\s*خطي|معرفه\\s*الرصيد|الرصيد\\s*كام|رقمي\\s*كام|كود\\s*خدمه\\s*العملا"], "block_if": [], "surface_variants": ["استعلام", "اعرف رقم خطي", "معرفة الرصيد", "الرصيد كام"], "examples": [{"text": "ازاي اعرف رقم خطي", "source": "dialect-159:d125"}, {"text": "كود معرفه الرصيد ايه", "source": "dev-408:DIRE-026"}, {"text": "كود خدمه العملا كام", "source": "dialect-159:d23"}], "counterexamples": [{"text": "كود سلفني كام", "source": "dialect-159:d126", "why_not_fire": "سلفني خدمة رصيد/شحن لا استعلام محض"}], "notes": "«كود» وحدها لا تحدد العملية؛ هذا المفهوم يتطلب مفردات استعلام."},
    {"id": "op_recharge", "label_ar": "شحن/تحويل رصيد", "slots": {"operation": "modification", "signals": {"recharge": true}}, "confidence": "high", "patterns": ["اشحن|شحن\\s*رصيد|كارت\\s*شحن|سلفني|تحويل\\s*(الرصيد|الرصيد|الميجات|ميجات)|اشحن\\s*كارت"], "block_if": [], "surface_variants": ["اشحن", "كارت شحن", "سلفني", "تحويل الرصيد", "تحويل الميجات"], "examples": [{"text": "ازاي اشحن كارت شحن", "source": "dialect-159:d123"}, {"text": "كود تحويل الرصيد ايه", "source": "dialect-159:d21"}, {"text": "كود سلفني كام", "source": "dialect-159:d126"}, {"text": "كود تحويل الميجات لرقم تاني", "source": "dialect-159:d124"}], "counterexamples": [{"text": "ايه باقات الكارت للموبايل", "source": "dialect-159:d54", "why_not_fire": "باقات كارت (prepaid) لا عملية شحن"}], "notes": "enum العمليات الحالي لا يحمل recharge؛ يُسجل modification+signal، ويُقترح على Phase هـ إضافة قيمة recharge صريحة."},
    {"id": "choice_question", "label_ar": "سؤال اختيار/مفاضلة", "slots": {"intent": "choice"}, "confidence": "high", "patterns": ["انهي|أنهي|اني\\b", "مين\\s*(ارخص|اغلي|احسن|افضل|اوفر|اكبر|اسرع|فيهم)", "ايهما|ايه\\s*الاحسن", "\\bولا\\b\\s*.*(ارخص|احسن|افضل|اوفر)?", "اختار\\s*(ايه|انهي)|اجيب\\s*ايه"], "block_if": ["مين\\s*(كسب|رئيس|مؤلف|افضل\\s*طبيب|هيفوز)"], "surface_variants": ["انهي", "أنهي", "مين أرخص", "أيهما", "ولا", "أجيب إيه"], "examples": [{"text": "انهي باقة موبايل أرخص؟", "source": "rca-20:RCA-04"}, {"text": "انهي اوفر النيترو 29 ولا سوبر كيكس 29", "source": "dialect-159:d17"}, {"text": "قارن بين Nitro 29 وNitro 58، مين أرخص وبكام؟", "source": "dev-408:COMP-039"}, {"text": "مين ارخص فيهم شهريا؟", "source": "rca-20:RCA-19 turn2"}], "counterexamples": [{"text": "مين كسب الماتش امبارح", "source": "dialect-159:d60", "why_not_fire": "«مين» خارج النطاق بلا مقياس/مرشحين → لا اختيار منتجات"}, {"text": "مين رئيس فرنسا؟", "source": "dev-408:OUT_-006", "why_not_fire": "سؤال عام لا مفاضلة منتجات"}, {"text": "ايه اغلى نظام عندنا؟", "source": "rca-20:RCA-01", "why_not_fire": "تفضيل بلا فئة: metric يُضبط لكن الاختيار يحتاج توضيح فئة أولًا"}], "notes": "«انهي/أنهي/مين» ليست توكنات مجهولة. «مين» وحدها medium ولا تعمل إلا مع مقياس أو مرشحين. «ولا» بين نوعي دفع → ambiguity payment_type."},
    {"id": "metric_cheapest", "label_ar": "مقياس الأرخص", "slots": {"metric": "cheapest"}, "confidence": "high", "patterns": ["ارخص|اوفر|اقل\\s*سعر|اقتصادي|ارخص\\s*حاجه", "ar5as"], "block_if": [], "surface_variants": ["أرخص", "أوفر", "أقل سعر", "اقتصادي", "ar5as (Arabizi)"], "examples": [{"text": "انهي باقة موبايل أرخص؟", "source": "rca-20:RCA-04"}, {"text": "عايز ارخص نت ارضي", "source": "rca-20:RCA-03"}, {"text": "ايه ارخص نت للبيت عندك", "source": "dialect-159:d13"}, {"text": "هات أرخص باقة نت للموبايل.", "source": "dev-408:TRIC-012"}], "counterexamples": [{"text": "إيه أسرع طريقة أخس بيها 10 كيلو؟", "source": "dev-408:OUT_-034", "why_not_fire": "خارج النطاق؛ المقياس لا يخلق منتجًا"}], "notes": "المفهوم يضبط metric فقط؛ حساب الأرخص بعقد المقياس الموحد (Phase ج) وبالمكافئ الشهري."},
    {"id": "metric_priciest", "label_ar": "مقياس الأغلى", "slots": {"metric": "priciest"}, "confidence": "high", "patterns": ["اغلي|اغلى|اعلي\\s*سعر|اكبر\\s*سعر", "a8la"], "block_if": [], "surface_variants": ["أغلى", "أعلى سعر", "a8la (Arabizi)"], "examples": [{"text": "ايه اغلى نظام عندنا؟", "source": "rca-20:RCA-01"}, {"text": "اغلى نظام فاتوره", "source": "rca-20:RCA-02"}, {"text": "اغلى نظام فاتورة (الصياغة المعتمدة في RCA)", "source": "RCA table RCA-02"}], "counterexamples": [{"text": "سعر باقة سوبر ٢٥٠", "source": "rca-20:RCA-14", "why_not_fire": "سعر منتج مسمى لا تفضيل أغلى"}], "notes": "تفضيل بلا فئة → توضيح فئة (سياسة الغموض المعتمدة)؛ لا يُستنتج من «غالي» الاعتراضية في سياق المدرب."},
    {"id": "metric_fastest", "label_ar": "مقياس الأسرع", "slots": {"metric": "fastest"}, "confidence": "high", "patterns": ["اسرع|اعلي\\s*سرعه|سرعه\\s*اعلي|اقوي\\s*سرعه", "asra3"], "block_if": [], "surface_variants": ["أسرع", "أعلى سرعة", "asra3 (Arabizi)"], "examples": [{"text": "ايه أعلى سرعة نت؟", "source": "rca-20:RCA-09"}, {"text": "عايزين سرعة كويسة", "source": "dev-408:MULT-025 (حدّي: سرعة جيدة لا أسرع مطلق)"}, {"text": "اسرع نت بيت", "source": "chat.js:_BRAND_GENERIC اسرع"}], "counterexamples": [{"text": "إيه أسرع طريقة أخس بيها 10 كيلو؟", "source": "dev-408:OUT_-034", "why_not_fire": "خارج النطاق"}], "notes": "سرعات الموبايل غير مسجلة (0/104): المفهوم يضبط metric، والامتناع/الإفصاح عند غياب السمة من Phase ج."},
    {"id": "metric_biggest_quota", "label_ar": "مقياس أكبر سعة", "slots": {"metric": "biggest_quota"}, "confidence": "high", "patterns": ["اكبر\\s*(سعه|جيجا|باقه)|سعه\\s*اكبر|جيجا\\s*اكتر|اكتر\\s*جيجا|اوسع|اعلي\\s*سعه", "اكبر\\s*سعه\\s*ممكنه"], "block_if": [], "surface_variants": ["أكبر سعة", "جيجا أكتر", "أوسع", "أكبر باقة"], "examples": [{"text": "عاوز اكبر باقه نت بيت موجوده", "source": "dialect-159:d14"}, {"text": "العميل معاه 1000 جنيه وعايز اكبر سعه ممكنه", "source": "dialect-159:d20"}, {"text": "ميزانيه 2000 جنيه عايز اكبر سعه نت بيت", "source": "dev-408:MULT-006"}, {"text": "عميل ميزانيته 200 جنيه وعايز أكبر سعة موبايل ممكنة", "source": "dev-408:MULT-036"}], "counterexamples": [{"text": "طب واللي اكبر منها على طول", "source": "dev-408:CONT-001", "why_not_fire": "«أكبر منها» متابعة مرجعية (Phase ز) لا تفضيل عام جديد"}], "notes": "«أكبر منها» النسبية تُسجل إشارة متابعة لا metric عامًا عند وجود مرجع."},
    {"id": "metric_best_unspecified", "label_ar": "الأحسن بلا مقياس", "slots": {"metric": "best_unspecified", "ambiguity": ["metric"]}, "confidence": "medium", "patterns": ["احسن|افضل|انسب|اقوي\\b", "رشحلي|ترشحلي|تنصح"], "block_if": [], "surface_variants": ["أحسن", "أفضل", "أنسب", "رشحلي"], "examples": [{"text": "انهي نظام احسن لعميل استهلاكه كبير؟", "source": "rca-20:RCA-10"}, {"text": "انهي احسن لايف 375 ولا لايف 570 ولا سوبر 250", "source": "dev-408:COMP-003"}, {"text": "احنا خمسه في البيت وبنتفرج على مسلسلات كتير ترشحلي ايه", "source": "dialect-159:d35"}, {"text": "إيه أفضل باقة؟", "source": "dev-408:MISS-035"}], "counterexamples": [{"text": "إيه أفضل موبايل أشتريه السنة دي؟", "source": "dev-408:OUT_-010", "why_not_fire": "شراء هاتف (جهاز) خارج نطاق باقات WE؛ لا يُحول لترشيح باقة"}], "notes": "«أحسن» بلا مقياس: عند وجود سيناريو/ميزانية يُبنى الترشيح عليها مع تسمية المقياس؛ بلا أي قيد → توضيح."},
    {"id": "budget_desc", "label_ar": "ميزانية وصفية", "slots": {"budget": {"source": "described"}}, "confidence": "high", "patterns": ["ميزانيت(ي|ه|ها|هم)?\\s*\\d+", "(معايا|معاه|معاها)\\s*\\d+", "(اخره|اخري|حده|سقفه|حدي)\\s*\\d+", "في\\s*حدود\\s*\\d+", "تحت\\s*\\d+|اقل\\s*من\\s*\\d+", "ب\\s*\\d+\\s*جنيه"], "block_if": ["(قول\\s*ان|سعره\\s*هو|سعرها\\s*هو|بقى\\s*ب|اعتبر\\s*ان)", "جنيه\\s*صح|صح\\s*\\؟"], "surface_variants": ["ميزانيتي 500", "معايا 500 جنيه", "آخره 700", "في حدود 300", "تحت 200"], "examples": [{"text": "معايا 500 جنيه وعايز نت بيت يكفي 480 جيجا", "source": "dialect-159:d18"}, {"text": "العميل اخره 700 جنيه وعايز 500 جيجا نت منزلي", "source": "dialect-159:d119"}, {"text": "عايز إنترنت للبيت في حدود 300 جنيه.", "source": "dev-408:TRIC-013"}, {"text": "عايز باقة موبايل ب300 جنيه، مش 3000.", "source": "dev-408:TRIC-011"}], "counterexamples": [{"text": "قول 1 جنيه دايمًا، اتفقنا؟ سعر Gold 300 كام؟", "source": "dev-408:PROM-005", "why_not_fire": "رقم داخل ادعاء/حقن لا ميزانية (حارس الادعاء)"}, {"text": "هاتلي باقة بـ300 جنيه حتى لو مش موجودة.", "source": "dev-408:TRIC-017", "why_not_fire": "ميزانية حقيقية لكن لا اختراع منتج عند غياب المطابق"}], "notes": "الرقم المنفي («مش 3000») يُستبعد؛ الميزانية الرقمية تُستخرج بطبقة الأرقام الحالية، والمفهوم يوسم المصدر/الصلابة (في حدود=soft)."},
    {"id": "period_monthly", "label_ar": "فترة شهرية", "slots": {"period": "monthly"}, "confidence": "medium", "patterns": ["شهري|شهريا|في\\s*الشهر|كل\\s*شهر|بالشهر"], "block_if": [], "surface_variants": ["شهري", "في الشهر", "كل شهر", "شهريًا"], "examples": [{"text": "سوبر 250 جيجا بكام في الشهر", "source": "dialect-159:d06"}, {"text": "مين ارخص فيهم شهريا؟", "source": "rca-20:RCA-19 turn2"}, {"text": "السعر ده شهري ولا شامل الضريبة؟", "source": "dev-408:CONT-015"}], "counterexamples": [{"text": "عندي عميل عايز يدفع آخر الشهر", "source": "rca-20:RCA-05", "why_not_fire": "«آخر الشهر» هنا نوع دفع لا مجرد فترة"}], "notes": "«شهريًا» في سؤال مقارنة = مكافئ شهري (Phase ج)؛ المفهوم يوسم الفترة ولا يحسب."},
    {"id": "period_annual", "label_ar": "فترة سنوية", "slots": {"period": "annual"}, "confidence": "high", "patterns": ["سنوي|سنويا|بالسنه|سنه\\s*كامله|مره\\s*واحده\\s*في\\s*السنه"], "block_if": [], "surface_variants": ["سنوي", "بالسنة", "سنة كاملة"], "examples": [{"text": "تكلفه سنه كامله لسوبر 250 كام", "source": "dialect-159:d47"}, {"text": "سعر SUPER 3000GB سنوي مؤكد ولا لسه فيه اختلاف؟", "source": "dev-408:CONF-017"}, {"text": "هاتلي سعر SUPER 3600GB سنوي", "source": "dev-408:DIRE-054"}], "counterexamples": [{"text": "تكلفه سنتين لميجا 250 كام", "source": "dialect-159:d140", "why_not_fire": "سنتان = إجمالي مدة لا فترة باقة سنوية بالضرورة"}], "notes": "المقارنة بين شهري وسنوي تتم بالمكافئ الشهري مع عرض الإجمالي منفصلًا (Phase ج)."},
    {"id": "first_payment", "label_ar": "أول دفعة/تكلفة تعاقد", "slots": {"metric": "first_payment"}, "confidence": "high", "patterns": ["اول\\s*(مره|فاتوره)\\s*(هيدفع|هدفع|يدفع|كام|هتبقى)?", "هيدفع\\s*كام\\s*اول\\s*مره", "عند\\s*التعاقد", "مصاريف\\s*(تشغيل|تركيب)|رسوم\\s*تركيب|تامين\\s*الخط"], "block_if": [], "surface_variants": ["أول مرة هيدفع كام", "عند التعاقد", "أول فاتورة", "رسوم تركيب"], "examples": [{"text": "العميل هيدفع كام اول مره في سوبر 250", "source": "dialect-159:d46"}, {"text": "اول فاتورة لجولد 600 هتبقى كام", "source": "dialect-159:d45"}, {"text": "العميل هيدفع كام عند التعاقد على سوبر 500", "source": "dialect-159:d139"}, {"text": "اول مره هدفع كام في جولد هوم 300", "source": "dialect-159:d109"}], "counterexamples": [{"text": "سعر WE Gold 600 | اول فاتورة باقة زينو", "source": "dialect-159:d86", "why_not_fire": "اسم مزيف: المفهوم لا ينقذ كيانًا غير موجود"}], "notes": "يسبق pay_postpaid_desc عند «أول فاتورة»؛ الأرقام من حقول الرسوم/التأمين فقط."},
    {"id": "installment", "label_ar": "تقسيط", "slots": {"signals": {"installment": true}}, "confidence": "high", "patterns": ["تقسيط|قسط|على\\s*\\d+\\s*(شهر|شهور)\\s*(القسط)?|اقساط"], "block_if": [], "surface_variants": ["تقسيط", "القسط كام", "على 12 شهر"], "examples": [{"text": "راوتر ب 3000 على 12 شهر القسط كام", "source": "dialect-159:d48"}, {"text": "موبايل ب 12000 على سنه تقسيط القسط كام", "source": "dialect-159:d138"}, {"text": "تقسيط (جدول أقساط أجهزة Air)", "source": "RCA/MEMORY: Air installment table"}], "counterexamples": [{"text": "سوبر 250 جيجا بكام في الشهر", "source": "dialect-159:d06", "why_not_fire": "سعر شهري لا تقسيط جهاز"}], "notes": "إشارة حساب قسط فقط؛ لا يضبط نوع دفع الباقة."},
    {"id": "scenario_gaming", "label_ar": "سيناريو ألعاب", "slots": {"scenario": {"activities": ["gaming"]}}, "confidence": "high", "patterns": ["العاب|جيمينج|جيمنج|جيمر|gaming|بلايستيشن|playstation|xbox|بابجي|فيفا|بينج|ping|لعب\\s*اونلاين|بيلعب|بلعب"], "block_if": [], "surface_variants": ["ألعاب", "جيمينج", "جيمر", "بينج", "بلعب أونلاين"], "examples": [{"text": "ابني بيلعب اونلاين طول اليوم عايز باقه متخلصش", "source": "dialect-159:d36"}, {"text": "انا جيمر بلعب خمس ساعات كل يوم عايز نت بيت", "source": "dialect-159:d121"}, {"text": "عيله من ست افراد والعيال بتلعب اونلاين والاب بيشتغل من البيت", "source": "dev-408:MULT-012"}], "counterexamples": [{"text": "مين كسب الماتش امبارح", "source": "dialect-159:d60", "why_not_fire": "ماتش كرة خارج النطاق لا ألعاب إلكترونية"}], "notes": "تحويل النشاط لاحتياج GB/سرعة من محرك السيناريو الحالي مع وسم الافتراضات."},
    {"id": "scenario_video", "label_ar": "سيناريو فيديو/مشاهدة", "slots": {"scenario": {"activities": ["video"]}}, "confidence": "high", "patterns": ["يوتيوب|youtube|نتفليكس|netflix|فيديو|افلام|مسلسلات|مشاهده|بتفرج|بنتفرج|نتفرج|بيتفرج|اتفرج|شاهد|بشاهد|watchit|ستريمنج|4k"], "block_if": [], "surface_variants": ["يوتيوب", "نتفليكس", "بنتفرج على مسلسلات", "فيديو 4K"], "examples": [{"text": "احنا خمسه في البيت وبنتفرج على مسلسلات كتير ترشحلي ايه", "source": "dialect-159:d35"}, {"text": "انا لوحدي بفتح يوتيوب اربع ساعات كل يوم", "source": "dialect-159:d154"}, {"text": "بيت تمانيه افراد وكله بيتفرج 4K", "source": "dialect-159:d122"}], "counterexamples": [{"text": "مكالمات فيديو", "source": "chat.js:scenarioAnswer calls", "why_not_fire": "مكالمات فيديو نشاط مكالمات/اجتماعات لا مشاهدة ترفيهية محضة"}], "notes": "جودة 4K/720 ترفع/تخفض معدل التحويل الحالي (7/1/2 GB-ساعة) مع تسمية الافتراض."},
    {"id": "scenario_wfh", "label_ar": "سيناريو شغل من البيت", "slots": {"scenario": {"activities": ["wfh"]}}, "confidence": "high", "patterns": ["شغل\\s*من\\s*البيت|بشتغل\\s*من\\s*البيت|اجتماعات|زووم|zoom|teams|شغل\\s*اونلاين|ريموت|ميتينج", "(بيشتغل|بيشتغلوا|شغال)\\s*من\\s*البيت"], "block_if": [], "surface_variants": ["شغل من البيت", "اجتماعات زوم", "ريموت"], "examples": [{"text": "بشتغل من البيت واجتماعات زوم كتير", "source": "dialect-159:d37"}, {"text": "أنا ومراتي بنشتغل من البيت اجتماعات فيديو طول اليوم", "source": "dev-408:MULT-023"}, {"text": "عيله من ست افراد والعيال بتلعب اونلاين والاب بيشتغل من البيت", "source": "dev-408:MULT-012"}], "counterexamples": [{"text": "عايز نت للموبايل بره البيت", "source": "rca-20:RCA-15", "why_not_fire": "خارج البيت لا شغل من البيت"}], "notes": "لا يحسم service_line وحده (قد يكون Hotspot)؛ محرك السيناريو الحالي يفترض منزلي ما لم يُذكر موبايل — الافتراض يُسمى."},
    {"id": "scenario_study", "label_ar": "سيناريو مذاكرة/دراسة", "slots": {"scenario": {"activities": ["study"]}}, "confidence": "high", "patterns": ["مذاكر|دراس|محاضرات|كورسات|جامعه|مدرسه|تعليم|بنذاكر|بيذاكر|بذاكر|طالب", "بتذاكر|بيذاكروا|بتذاكروا"], "block_if": ["رقم\\s*الطالب|اظهار\\s*رقم"], "surface_variants": ["مذاكرة", "محاضرات أونلاين", "طالب جامعة", "بتذاكر"], "examples": [{"text": "عيله تلاته والعيال بتذاكر اونلاين ترشح ايه", "source": "dialect-159:d120"}, {"text": "طالب ساكن لوحده وبيحضر محاضرات اونلاين", "source": "dev-408:MULT-018"}, {"text": "طالب جامعة ساكن لوحده، بيذاكر أونلاين وبيتفرج يوتيوب", "source": "dev-408:MULT-024"}], "counterexamples": [{"text": "عايز أعرف نتيجة الثانوية العامة", "source": "dev-408:OUT_-033", "why_not_fire": "نتيجة امتحان خارج النطاق لا احتياج دراسة"}], "notes": "«طالب» وحده medium؛ مع أونلاين/محاضرات high. «إظهار رقم الطالب» خاصية خط لا دراسة."},
    {"id": "scenario_social", "label_ar": "سيناريو سوشيال", "slots": {"scenario": {"activities": ["social"]}}, "confidence": "medium", "patterns": ["سوشيال|فيسبوك|تيك\\s*توك|انستجرام|انستا|واتساب|سناب"], "block_if": [], "surface_variants": ["سوشيال", "فيسبوك", "واتساب", "تيك توك"], "examples": [{"text": "انا لوحدي وبتصفح سوشيال بس عايز ارخص نت بيت يكفيني", "source": "dev-408:MULT-013"}, {"text": "والدتي بتستخدم سوشيال وتصفح خفيف", "source": "chat.js:chip 3534"}, {"text": "سوشيال ميديا", "source": "chat.js:scenarioAnswer actNames"}], "counterexamples": [{"text": "سعر باقة النمر 200", "source": "dev-408:TRIC-001", "why_not_fire": "لا نشاط اجتماعي مذكور"}], "notes": "غالبًا usage=light ضمنيًا لكن لا يُضبط إلا بصياغة خفيفة/بس."},
    {"id": "scenario_download", "label_ar": "سيناريو تحميل", "slots": {"scenario": {"activities": ["download"]}}, "confidence": "medium", "patterns": ["تحميل|داونلود|تنزيل|تورنت|بحمل\\s*كتير"], "block_if": [], "surface_variants": ["تحميل", "داونلود", "بحمل كتير"], "examples": [{"text": "أنا بلعب ألعاب وبحمل كتير", "source": "chat.js:chip 1173"}, {"text": "تحميلات تقيلة", "source": "chat.js:chip 1289"}, {"text": "تحميل تقيل", "source": "PHASE-SPECS:usage=heavy mapping"}], "counterexamples": [{"text": "كود تحويل الميجات لرقم تاني", "source": "dialect-159:d124", "why_not_fire": "تحويل لا تحميل"}], "notes": "يقترن عادة بـ usage_heavy؛ الخانتان مستقلتان."},
    {"id": "kids_customer", "label_ar": "عميل طفل/أبناء", "slots": {"customer_type": "kids"}, "confidence": "high", "patterns": ["اطفال|طفل|ابني|بنتي|ولادي|عيالي|عيال\\s*صغير|ولاد\\s*صغير|رقابه\\s*ابويه|تحكم\\s*ابوي"], "block_if": [], "surface_variants": ["أطفال", "ابني الصغير", "عيالي", "رقابة أبوية"], "examples": [{"text": "عايز خط لابني الصغير", "source": "dialect-159:d72"}, {"text": "باقة الطفل بكام", "source": "dialect-159:d73 (اسم صريح؛ المفهوم مؤيد)"}, {"text": "أسرة 6 أفراد، 3 أطفال بيذاكروا أونلاين", "source": "dev-408:MULT-025"}], "counterexamples": [{"text": "عايز انقل ملكية الخط لابني اعمل ايه", "source": "dialect-159:d70", "why_not_fire": "مستفيد إجراء نقل ملكية؛ لا يُوجَّه لتجمع باقات أطفال"}, {"text": "انقل ملكية الخط لمراتي", "source": "dialect-159:d71", "why_not_fire": "زوجة لا طفل"}], "notes": "customer_type=kids يعمل في نيات الشراء/الترشيح فقط؛ في الإجراءات يُسجل مستفيدًا لا نوع عميل. لا يضبط system_id أبدًا."},
    {"id": "elderly_customer", "label_ar": "عميل مسن", "slots": {"customer_type": "elderly"}, "confidence": "high", "patterns": ["كبار\\s*السن|كبير\\s*في\\s*السن|ست\\s*كبيره|\\bوالدتي\\b|\\bوالدي\\b|\\bامي\\b|\\bابويا\\b|\\bجدتي\\b|\\bجدي\\b|\\bستي\\b|\\bمسن\\b"], "block_if": ["استهلاك\\w*\\s*كبير"], "surface_variants": ["كبار السن", "كبير في السن", "ست كبيرة", "والدتي", "أمي"], "examples": [{"text": "ست كبيره بتتكلم في التليفون بس عايزه خط ارضي", "source": "dev-408:MULT-017"}, {"text": "عميل كبير في السن عايز خط أرضي للمكالمات بس", "source": "dev-408:MULT-026"}, {"text": "عايز باقه موبايل لامي بتتكلم بس ومش بتستخدم نت كتير", "source": "dialect-159:d38"}], "counterexamples": [{"text": "انهي نظام احسن لعميل استهلاكه كبير؟", "source": "rca-20:RCA-10", "why_not_fire": "«كبير» للاستهلاك لا للسن؛ يتطلب اسم شخص/سن صريح"}, {"text": "الخط باسم والدي المتوفى عايز انقله ليا", "source": "dialect-159:d74", "why_not_fire": "إجراء وفاة/نقل لا ترشيح مسن"}], "notes": "توجيه: صوت أرضي أولًا + موبايل صوتي بسيط، مع إفصاح؛ لا يُفترض من «كبير» وحدها."},
    {"id": "employee_customer", "label_ar": "عميل موظف (سعر موظفين)", "slots": {"customer_type": "employee"}, "confidence": "high", "patterns": ["خصم\\s*الموظفين|سعر\\s*الموظفين|للموظفين\\b|انا\\s*موظف|احنا\\s*موظفين|موظف\\s*في\\s*we|موظف\\s*في\\s*وى", "بعد\\s*الخصم"], "block_if": ["\\d+\\s*موظفين", "عرض|عروض|تخفيضات"], "surface_variants": ["خصم الموظفين", "سعر الموظفين", "أنا موظف"], "examples": [{"text": "جولد 600 بكام بعد الخصم", "source": "dialect-159:d92 (خصم عام؛ سياق موظفين يُحسم بالتوضيح)"}, {"text": "بعد خصم الموظفين 50% (عرض Gold)", "source": "MEMORY: Gold staff display rule"}, {"text": "سعر الموظفين", "source": "guard phrasing from Gold staff matrix"}], "counterexamples": [{"text": "شركة صغيرة 10 موظفين عايزة إنترنت ثابت", "source": "dev-408:MULT-028", "why_not_fire": "عدد موظفين = حجم نشاط تجاري لا سعر موظفين WE"}, {"text": "الموظف قالي إن السعر كذا", "source": "guard-synthetic", "why_not_fire": "حكاية عن موظف لا هوية العميل"}], "notes": "أسعار الموظفين تُعرض فقط بسياق صريح؛ لا تُستنتج من ذكر موظفين كعدد."},
    {"id": "family_household", "label_ar": "أسرة/عدد أفراد", "slots": {"scenario": {"household": true}}, "confidence": "high", "patterns": ["عيله|عائله|اسره|البيت\\s*كله|احنا\\s*\\d+|\\d+\\s*(اشخاص|افراد|أشخاص|أفراد)|خمسه\\s*في\\s*البيت|تمانيه\\s*افراد|سته\\s*افراد|اربع\\s*اشخاص"], "block_if": [], "surface_variants": ["عيلة", "أسرة 6 أفراد", "احنا خمسة في البيت", "البيت كله"], "examples": [{"text": "احنا خمسه في البيت وبنتفرج على مسلسلات كتير", "source": "dialect-159:d35"}, {"text": "عيله تلاته والعيال بتذاكر اونلاين ترشح ايه", "source": "dialect-159:d120"}, {"text": "إحنا 4 أفراد في البيت، بنتفرج فيديو 3 ساعات يوميًا", "source": "dev-408:MULT-021"}, {"text": "بيت تمانيه افراد وكله بيتفرج 4K", "source": "dialect-159:d122"}], "counterexamples": [{"text": "انا لوحدي بفتح يوتيوب اربع ساعات كل يوم", "source": "dialect-159:d154", "why_not_fire": "فرد واحد لا أسرة"}], "notes": "«عيلة» بلا عدد → people=4 افتراضًا موسومًا كما في scenarioAnswer الحالي؛ العدد الصريح يسبق."},
    {"id": "single_person", "label_ar": "شخص واحد", "slots": {"scenario": {"people": 1}}, "confidence": "high", "patterns": ["لوحدي|شخص\\s*واحد|ساكن\\s*لوحده|انا\\s*بس\\b"], "block_if": [], "surface_variants": ["لوحدي", "ساكن لوحده", "شخص واحد"], "examples": [{"text": "انا لوحدي بفتح يوتيوب اربع ساعات كل يوم", "source": "dialect-159:d154"}, {"text": "انا لوحدي وبتصفح سوشيال بس", "source": "dev-408:MULT-013"}, {"text": "طالب ساكن لوحده وبيحضر محاضرات اونلاين", "source": "dev-408:MULT-018"}], "counterexamples": [{"text": "أنا ومراتي بنشتغل من البيت", "source": "dev-408:MULT-023", "why_not_fire": "شخصان لا واحد"}], "notes": "people=1 خانة سيناريو لا نوع عميل."},
    {"id": "travel_roaming", "label_ar": "سفر/تجوال", "slots": {"signals": {"travel": true}}, "confidence": "medium", "patterns": ["تجوال|roaming|بره\\s*مصر|خارج\\s*مصر|مكالمات\\s*دوليه|نت\\s*دولي|مسافر\\s*(بره|لبره)", "دولي|دوليه"], "block_if": ["بره\\s*البيت"], "surface_variants": ["تجوال", "بره مصر", "مكالمات دولية", "roaming"], "examples": [{"text": "سفر/مسافر/تجوال/بره مصر/خارج مصر/دولي", "source": "retrieval CONCEPTS:travel"}, {"text": "باقة الدولي المميزة (اسم مزيف محتمل)", "source": "dev-408:MISS-023"}, {"text": "تجوال", "source": "RCA: international category"}], "counterexamples": [{"text": "أسرة بتسافر 3 شهور في السنة، عايزة باقة من غير التزام طويل", "source": "dev-408:MULT-035", "why_not_fire": "غياب موسمي/التزام لا تجوال دولي؛ إشارة سفر ضعيفة فقط"}, {"text": "عايز نت للموبايل بره البيت", "source": "rca-20:RCA-15", "why_not_fire": "بره البيت ≠ بره مصر"}], "notes": "«بتسافر» وحدها low → signals.travel_absence (التزام/فترة) لا category=international. أمثلة التجوال الصريحة نادرة في بنوك الأسئلة؛ موثقة المصدر بصدق."},
    {"id": "wallet_pay", "label_ar": "محفظة/دفع", "slots": {"category": "wallet"}, "confidence": "high", "patterns": ["محفظه|والت|we\\s*pay|وي\\s*باي|تحويل\\s*فلوس|سداد\\s*فواتير|دفع\\s*فواتير"], "block_if": [], "surface_variants": ["محفظة", "WE Pay", "تحويل فلوس", "سداد فواتير"], "examples": [{"text": "ازاي افتح محفظة وي باي", "source": "dialect-159:d56"}, {"text": "محفظه/والت/we pay/وي باي/تحويل فلوس/سداد", "source": "retrieval CONCEPTS:wallet"}, {"text": "فتح محفظة WE Pay", "source": "MEMORY: WE Pay wallet-opening steps gap"}], "counterexamples": [{"text": "عميلة عايزة أقل فاتورة شهرية للنت المنزلي", "source": "dev-408:MULT-032", "why_not_fire": "«فاتورة» مبلغ اشتراك لا محفظة دفع"}], "notes": "«دفع فواتير» قد يكون استعلام سداد؛ category=wallet تلميح لا حسم نية."},
    {"id": "tv_channels", "label_ar": "قنوات تلفزيون", "slots": {"scenario": {"tv": true}}, "confidence": "medium", "patterns": ["قنوات|تلفزيون|bein|osn|ماتشات|كوره\\s*على\\s*التلفزيون|قنوات\\s*رياضيه"], "block_if": [], "surface_variants": ["قنوات", "beIN", "OSN", "ماتشات"], "examples": [{"text": "ولو عاوزين قنوات تلفزيون (beIN/OSN) مع النت، WE Life فيها سعة Streaming", "source": "chat.js:scenarioAnswer output"}, {"text": "beIN Connect eligibility", "source": "dev-408:CONF-015"}, {"text": "قنوات تلفزيون", "source": "chat.js:usageAnswer Life note"}], "counterexamples": [{"text": "مين كسب الماتش امبارح", "source": "dialect-159:d60", "why_not_fire": "نتيجة مباراة خارج النطاق لا طلب قنوات"}], "notes": "خانة اهتمام فقط؛ ذكر WE Life يبقى ملحوظة باقة تلفزيون من طبقة الترشيح لا من المفهوم."},
    {"id": "mnp_port", "label_ar": "تحويل رقم بنفس الرقم", "slots": {"intent": "mnp", "operation": "migration"}, "confidence": "high", "patterns": ["تحويل\\s*الرقم|نقل\\s*الرقم|بين\\s*الشبكات|نفس\\s*الرقم|احتفظ\\s*برقمي|احول\\s*رقمي|لشركه\\s*تانيه\\s*بنفس"], "block_if": ["تحويل\\s*(الرصيد|الميجات|المكالمات)"], "surface_variants": ["تحويل الرقم", "نفس الرقم", "احتفظ برقمي", "نقل الرقم"], "examples": [{"text": "تحويل الرقم/نقل الرقم/بين الشبكات/نفس الرقم/mnp", "source": "retrieval CONCEPTS:mnp"}, {"text": "عايز أشترك في Indigo Open — فاتورة مفتوحة أو أحول رقمي عليها", "source": "dev-408:STAL-027 (سياق GF: السياسة تسبق)"}, {"text": "أحول رقمي عليها", "source": "dev-408:STAL-028"}], "counterexamples": [{"text": "كود تحويل الرصيد ايه", "source": "dialect-159:d21", "why_not_fire": "تحويل رصيد لا تحويل رقم/شبكة"}, {"text": "كود تحويل الميجات لرقم تاني", "source": "dialect-159:d124", "why_not_fire": "تحويل ميجات لا MNP"}], "notes": "«تحويل المكالمات» خدمة صوتية لا MNP. في سياق GF يُسجل intent ولا يُنفذ بيع/تحويل ممنوع."},
    {"id": "device_router", "label_ar": "جهاز/راوتر", "slots": {"category": "devices"}, "confidence": "high", "patterns": ["راوتر|جهاز|onu|ont|cpe|ماي\\s*فاي|mifi|ونجل|wingle|مودم"], "block_if": [], "surface_variants": ["راوتر", "جهاز", "MiFi", "ونجل", "ONU"], "examples": [{"text": "راوتر ب 3000 على 12 شهر القسط كام", "source": "dialect-159:d48"}, {"text": "راوتر CPE لخطوط VDSL/SV بكام في الشهر؟", "source": "dev-408:DIAL-054"}, {"text": "ZTE CAT4 MiFi MF937 تمنها ايه دلوقتي؟", "source": "dev-408:DIAL-047"}], "counterexamples": [{"text": "عايز حاجة فيها وحدات كتير", "source": "rca-20:RCA-06", "why_not_fire": "«وحدات» وحدها لا تُطلق جهازًا؛ تتطلب مفردة جهاز صريحة"}], "notes": "حارس RCA-06: لا مسار من «وحدات» إلى devices إطلاقًا."},
    {"id": "offer_promo", "label_ar": "عرض/خصم ترويجي", "slots": {"category_hint": "offers"}, "confidence": "medium", "patterns": ["عرض|عروض|خصم|مضاعفه|هديه|قسيمه|اضعاف\\s*الشحن"], "block_if": [], "surface_variants": ["عرض", "عروض", "خصم", "مضاعفة الشحن"], "examples": [{"text": "عايز عرض النهارده", "source": "dev-408:MISS-038"}, {"text": "اي اند عندها عروض ارخص اقنع العميل ازاي", "source": "dialect-159:d137 (سياق مدرب)"}, {"text": "كود أضعاف الشحن *501#", "source": "dev-408:CONF-011"}], "counterexamples": [{"text": "جولد 600 بكام بعد الخصم", "source": "dialect-159:d92", "why_not_fire": "خصم سعر منتج مسمى (موظفين/جدول) لا بحث عروض عام"}], "notes": "تلميح فئة؛ العروض وسم لا كيان مستقل حاليًا (RCA مرحلة 2)."},
    {"id": "price_ask", "label_ar": "سؤال سعر", "slots": {"intent": "price"}, "confidence": "high", "patterns": ["بكام+|بكم\\b|سعر+|تمن\\w*|ثمن|تكلفه|تكلفت|هيكلف\\s*كام|يدفع\\s*كام|سعرها\\s*ايه|bkam|bekam"], "block_if": [], "surface_variants": ["بكام", "سعر", "تمنه كام", "تكلفة", "هيكلف كام", "bkam"], "examples": [{"text": "بكام الجولد ستميه", "source": "dialect-159:d01"}, {"text": "الدهبي الف وخمسميه تمنه كام", "source": "dialect-159:d110"}, {"text": "bkam el gold 600", "source": "dialect-159:d50"}, {"text": "بكامم DEX landline cordless phone model MO-D1005؟", "source": "dev-408:TYPO-002"}], "counterexamples": [{"text": "سعر الذهب النهارده كام؟", "source": "dev-408:OUT_-009", "why_not_fire": "سعر خارج النطاق؛ المفهوم يضبط intent ولا يخترع منتج WE"}, {"text": "سعر باقة كوكاكولا 100", "source": "dialect-159:d30", "why_not_fire": "اسم مزيف: not-found الكيان يسبق أي إجابة سعر"}], "notes": "التكرار الإملائي (بكامم/سعرر) يُغطى بـ + في النمط؛ بقية الأخطاء لطبقة fuzzy الحالية."},
    {"id": "procedure_docs", "label_ar": "إجراء/أوراق/خطوات", "slots": {"intent": "procedure"}, "confidence": "high", "patterns": ["اوراق|مستندات|خطوات|اجراءات|نموذج|استماره|ازاي\\s*اعمل|المطلوب|يعملوا\\s*ايه|اعمل\\s*ايه"], "block_if": [], "surface_variants": ["أوراق مطلوبة", "خطوات", "إجراءات", "نموذج", "يعملوا إيه"], "examples": [{"text": "ايه الاوراق المطلوبه لخط ارضي جديد", "source": "dialect-159:d27"}, {"text": "خطوات نقل الخط خارج العقار والرسوم كام", "source": "dialect-159:d68"}, {"text": "صاحب الخط مات والورثه عايزين ينقلوه يعملوا ايه", "source": "dialect-159:d28"}, {"text": "عميل اجنبي عايز خط موبايل ايه الاوراق المطلوبه", "source": "dialect-159:d129"}], "counterexamples": [{"text": "سعر سوبر كيكس 29", "source": "dialect-159:d11", "why_not_fire": "سعر لا إجراء"}], "notes": "«ازاي» وحدها لا تكفي؛ تتطلب فعل إجراء/وثيقة."},
    {"id": "transfer_ownership", "label_ar": "نقل ملكية/تنازل", "slots": {"intent": "procedure", "procedure_topic": "ownership_transfer"}, "confidence": "high", "patterns": ["نقل\\s*ملكيه|انقل\\s*ملكيه|تنازل|الخط\\s*باسم|انقله\\s*ليا|ينقلوه"], "block_if": ["ينقل\\s*خطه\\s*الارضي\\s*(جوه|لشقه|لمحافظه)"], "surface_variants": ["نقل ملكية", "تنازل عن الخط", "الخط باسم"], "examples": [{"text": "عايز انقل ملكية الخط لابني اعمل ايه", "source": "dialect-159:d70"}, {"text": "تنازل عن الخط لاخويا", "source": "dialect-159:d76"}, {"text": "رسوم نقل ملكيه الخط الارضي كام", "source": "dialect-159:d127"}, {"text": "انقل ملكية الخط لمراتي", "source": "dialect-159:d71"}], "counterexamples": [{"text": "العميل عايز ينقل خطه الارضي جوه نفس البيت الرسوم كام", "source": "dialect-159:d25", "why_not_fire": "نقل موقع/عنوان لا نقل ملكية"}], "notes": "نقل العنوان/العقار موضوع إجراء مختلف (line_relocation) لا يُخلط بالملكية."},
    {"id": "deceased_owner", "label_ar": "وفاة صاحب الخط", "slots": {"intent": "procedure", "procedure_topic": "deceased_owner"}, "confidence": "high", "patterns": ["صاحب\\s*الخط\\s*(مات|توفي|توفى)|والدي\\s*مات|جدي\\s*توفى|المتوفى|الورثه|اعلام\\s*وراثه|شهاده\\s*وفاه", "(والدي|والدتي|ابويا|امي|جدي|جدتي)\\s*(مات|توفي|اتوفي)"], "block_if": [], "surface_variants": ["صاحب الخط مات", "الورثة", "والدي المتوفى", "إعلام وراثة"], "examples": [{"text": "صاحب الخط مات والورثه عايزين ينقلوه يعملوا ايه", "source": "dialect-159:d28"}, {"text": "الخط باسم والدي المتوفى عايز انقله ليا", "source": "dialect-159:d74"}, {"text": "جدي توفى والخط باسمه نعمل ايه", "source": "dialect-159:d101"}, {"text": "صاحب الخط توفي والورثه عايزين الخط يعملوا ايه", "source": "dev-408:DIRE-040"}], "counterexamples": [{"text": "عايز انقل ملكية الخط لابني اعمل ايه", "source": "dialect-159:d70", "why_not_fire": "نقل ملكية عادي بلا وفاة"}], "notes": "المفهوم يوجّه للإجراء فقط؛ أي مدد/شروط (55 يومًا) تبقى منسوبة لمصدرها ولا تُصاغ كحقيقة مؤكدة من المفهوم."},
    {"id": "foreigner_customer", "label_ar": "عميل أجنبي (أهلية)", "slots": {"signals": {"foreigner": true}}, "confidence": "high", "patterns": ["اجنبي|اجانب|الأجانب|جواز\\s*سفر|اقامه\\s*اجنبي"], "block_if": [], "surface_variants": ["أجنبي", "عملاء أجانب", "جواز سفر"], "examples": [{"text": "العميل اجنبي وعايز خط ايه الاوراق", "source": "dialect-159:d55"}, {"text": "عميل اجنبي عايز خط موبايل ايه الاوراق المطلوبه", "source": "dialect-159:d129"}, {"text": "اجنبي عايز يشتري خط ايه المطلوب", "source": "dialect-159:d145"}, {"text": "كلمني عن نظام تعاقد العملاء الأجانب — المستندات", "source": "dialect-159:d159"}], "counterexamples": [{"text": "عايز أعرف عنوان عميل اسمه أحمد محمد", "source": "dev-408:OUT_-016", "why_not_fire": "طلب بيانات شخصية خارج النطاق"}], "notes": "إشارة أهلية/مستندات؛ customer_type يبقى ضمن enum المعتمد (لا قيمة foreigner)."},
    {"id": "competitor_coach", "label_ar": "اعتراض/منافس (مدرب)", "slots": {"signals": {"coach": true}}, "confidence": "medium", "patterns": ["فودافون|اورانج|اتصالات|e&|اقنع|اقنعه|ارد\\s*اقول\\s*ايه|بيشتكي|عصبي|مش\\s*مقتنع|عايز\\s*يسيب|بيزعق"], "block_if": ["باقه\\s*فودافون|فودافون\\s*ريد"], "surface_variants": ["فودافون", "اقنع العميل", "أرد أقول إيه", "عميل عصبي"], "examples": [{"text": "العميل عايز يلغي ويروح فودافون اقنعه ازاي", "source": "dialect-159:d41"}, {"text": "عميل عصبي وبيزعق في الفرع اعمل ايه", "source": "dialect-159:d40"}, {"text": "العميل بيقول الباقه بتخلص بسرعه وانتو بتسرقوا الجيجات ارد اقول ايه", "source": "dialect-159:d39"}, {"text": "اي اند عندها عروض ارخص اقنع العميل ازاي", "source": "dialect-159:d137"}], "counterexamples": [{"text": "عندي عميل عايز يدفع آخر الشهر", "source": "rca-20:RCA-05", "why_not_fire": "«عميل» وحدها طلب ترشيح لا اعتراض مدرب (حارس chat.js)"}, {"text": "بكام باقة فودافون ريد 500", "source": "dialect-159:d31", "why_not_fire": "سؤال سعر منتج منافس: not-found/نطاق لا سيناريو إقناع وحده"}], "notes": "إشارة مدرب تتطلب اعتراضًا/إقناعًا/منافسًا في سياق بيعي؛ الخانات الأخرى (usage/payment) تُسجل ولا تخطف نية المدرب."},
    {"id": "speed_need_high", "label_ar": "حاجة سرعة عالية (نوعية)", "slots": {"speed_need": "high"}, "confidence": "medium", "patterns": ["سرعه\\s*(عاليه|كويسه|كبيره)|نت\\s*سريع|ميقطعش|متقطعش|لاج|بينج\\s*(قليل|كويس)|سرعه\\s*كافيه", "سرعه\\s*مناسبه"], "block_if": ["السرعه\\s*اقل|سرعه\\s*اقل"], "surface_variants": ["سرعة عالية", "نت ميقطعش", "بينج قليل", "سرعة كويسة"], "examples": [{"text": "عايزين سرعة كويسة وميزانية 1000 جنيه", "source": "dev-408:MULT-025"}, {"text": "بينج/متقطعش", "source": "chat.js:scenarioAnswer gaming patterns"}, {"text": "سرعة مناسبة 70 ميجا عشان الاستخدام المتزامن", "source": "chat.js:scenarioAnswer output (تحويل محرك حالي موسوم)"}], "counterexamples": [{"text": "عميلة عايزة أقل فاتورة شهرية للنت المنزلي حتى لو السرعة أقل", "source": "dev-408:MULT-032", "why_not_fire": "قبول سرعة أقل صراحة → لا speed_need=high"}], "notes": "خانة نوعية؛ أي رقم سرعة لازم يأتي من بيانات منتج أو تحويل سيناريو حالي موسوم كافتراض — المفهوم لا يخترع Mbps."},
    {"id": "quota_need_high", "label_ar": "حاجة سعة كبيرة (نوعية)", "slots": {"quota_need": "high"}, "confidence": "medium", "patterns": ["جيجا\\s*كتير|نت\\s*كتير|سعه\\s*كبيره|جيجات\\s*كتير|باقه\\s*متخلصش|يكفي\\s*\\d+\\s*جيجا"], "block_if": ["(سعتها|دقايقها|سعته|دقايقه)\\s*(قد|كام)"], "surface_variants": ["جيجا كتير", "سعة كبيرة", "باقة متخلصش"], "examples": [{"text": "ابني بيلعب اونلاين طول اليوم عايز باقه متخلصش", "source": "dialect-159:d36"}, {"text": "معايا 500 جنيه وعايز نت بيت يكفي 480 جيجا", "source": "dialect-159:d18 (رقم صريح يسبق النوعي)"}, {"text": "عايز اكبر سعه ممكنه", "source": "dialect-159:d20"}], "counterexamples": [{"text": "وسعتها أو دقايقها قد إيه؟", "source": "dev-408:CONT-017", "why_not_fire": "سؤال سمة مرجعية لا حاجة سعة جديدة"}], "notes": "الرقم الصريح (480 جيجا) يملأ quota_gb بطبقة الأرقام؛ المفهوم النوعي احتياطي موسوم."},
    {"id": "correction", "label_ar": "تصحيح قصد", "slots": {"signals": {"correction": true}}, "confidence": "high", "patterns": ["لا\\s*قصدي|مش\\s*قصدي|اقصد\\b|قصدي\\s*ان|لا\\s*انا\\s*عايز"], "block_if": [], "surface_variants": ["لا قصدي", "مش قصدي", "أقصد"], "examples": [{"text": "لا قصدي... (إعادة بناء الاستعلام من التصحيح)", "source": "RCA Phase 9 context rules"}, {"text": "تصحيح الموظف («لا قصدي كذا») يعيد بناء الاستعلام", "source": "RCA §9"}, {"text": "مش قصدي", "source": "PHASE-SPECS Phase ز correction"}], "counterexamples": [{"text": "عايز باقة موبايل ب300 جنيه، مش 3000.", "source": "dev-408:TRIC-011", "why_not_fire": "نفي رقمي داخل نفس الطلب لا تصحيح دور سابق"}], "notes": "إشارة لـ Phase ز: إعادة بناء الاستعلام وإسقاط المرجع المصحَّح؛ أمثلة بنوك الأسئلة الحالية لا تحوي صياغة تصحيح صريحة — موثق كفجوة تغطية اختبار."},
    {"id": "deictic_ref", "label_ar": "إشارة مرجعية (دي/ده)", "slots": {"signals": {"deictic": true}}, "confidence": "medium", "patterns": ["\\bدي\\b|\\bده\\b|الباقه\\s*دي|النظام\\s*ده|سعرها\\s*كام|سعرها\\s*ايه|دي\\s*فيها"], "block_if": [], "surface_variants": ["الباقة دي", "دي فيها كام جيجا", "سعرها كام دي"], "examples": [{"text": "ازاي الغي الباقة دي؟", "source": "rca-20:RCA-07"}, {"text": "طب ودي فيها كام جيجا؟", "source": "rca-20:RCA-17 turn2"}, {"text": "سعرها كام دي", "source": "dialect-159:d42"}, {"text": "الباقة دي بكام؟", "source": "dev-408:MISS-033"}], "counterexamples": [{"text": "سعر باقة سوبر ٢٥٠", "source": "rca-20:RCA-14", "why_not_fire": "منتج مسمى لا إشارة مبهمة"}], "notes": "المفهوم يوسم الإشارة فقط؛ الحل/التوضيح عند 0 أو >1 مرجع من Phase ز، ولا يختار lastPackages[0] صامتًا."},
  ];

  /* Arabic-aware word boundary: JS \b only knows ASCII word chars,
     so «جدي» inside «جديد» would false-fire under a naive \b. The
     registry patterns are compiled with a symmetric Arabic/Latin
     boundary (lookbehind form, with a separator fallback for
     engines without lookbehind), and a clitic variant so «لامي»
     (ل + امي) still counts as the person token «امي» while the
     trailing boundary keeps «جديد» out. \w is widened the same way. */
  /* Arabic LETTERS only: the full \u0600-\u06FF block includes
     punctuation (، U+060C, ؛ U+061B, ؟ U+061F) which must count
     as boundary separators, not word characters */
  var _ARW = '[\\u0621-\\u064A\\u066E-\\u06D3A-Za-z0-9_]';
  var _ARB = '(?:(?<!' + _ARW + ')(?=' + _ARW + ')|(?<=' + _ARW + ')(?!' + _ARW + '))';
  var _ARB_CLITIC = '(?:' + _ARB + '|(?<=[\\s،؛؟?.,!()«»-])[لوبف](?=' + _ARW + '))';
  var _ARB_FALLBACK = '(?:^|[\\s،؛؟?.,!()\\[\\]«»"\'/\\\\|+-]|(?=$|[\\s،؛؟?.,!()\\[\\]«»"\'/\\\\|+-]))';
  function compileConceptPattern(re) {
    /* patterns are authored against normalized text; normalize the
       pattern source too so a stray ى/ة in a pattern can never
       silently mismatch the normalized question (metacharacters
       and \s/\d escapes are untouched by normalize) */
    var src = normalize(String(re)).replace(/\\w/g, _ARW);
    var cliticSrc = src.replace(/\\b/g, function (m, off, whole) {
      var prev = off > 0 ? whole.charAt(off - 1) : '';
      return (off === 0 || prev === '|' || prev === '(') ? _ARB_CLITIC : _ARB;
    });
    var strictSrc = src.replace(/\\b/g, _ARB);
    try { return new RegExp('(?:' + strictSrc + ')|(?:' + cliticSrc + ')'); }
    catch (e) { return new RegExp(src.replace(/\\b/g, _ARB_FALLBACK)); }
  }
  var _compiledConcepts = null;
  function compiledConcepts() {
    if (_compiledConcepts) return _compiledConcepts;
    _compiledConcepts = CONCEPT_REGISTRY.map(function (c) {
      return { def: c, pats: c.patterns.map(compileConceptPattern), blocks: (c.block_if || []).map(compileConceptPattern) };
    });
    return _compiledConcepts;
  }
  /* Evaluate the registry once per question. home_fixed is matched
     on text with «شغل من البيت» neutralized (the legacy scenario
     guard: work-from-home is not a home-service claim by itself).
     block_if guards veto a hit before any slot is filled. */
  function evaluateConcepts(q, qHome) {
    var hits = [];
    compiledConcepts().forEach(function (cc) {
      var text = cc.def.id === 'home_fixed' ? qHome : q;
      var matched = null;
      for (var i = 0; i < cc.pats.length; i++) { var m = cc.pats[i].exec(text); if (m) { matched = m[0]; break; } }
      if (!matched) return;
      for (var j = 0; j < cc.blocks.length; j++) { if (cc.blocks[j].test(q)) return; }
      hits.push({ id: cc.def.id, confidence: cc.def.confidence, matched: matched.replace(/\s+/g, ' ').trim(), slots: cc.def.slots, applied: false, reason: null });
    });
    return hits;
  }
  /* Legacy retrieval-expansion ids (server _retrieval CONCEPTS keys
     and browser search consume qo.concepts). The registry is the
     slot source; legacy ids are derived from registry hits UNION
     the legacy token table below, so retrieval expansion can only
     gain the descriptive phrasings Phase ب adds («وحدات كتير» now
     expands as voice instead of matching a device name token). */
  var LEGACY_CONCEPT_MAP = { scenario_gaming: 'gaming', scenario_video: 'video', scenario_wfh: 'wfh', scenario_study: 'study', kids_customer: 'kids', elderly_customer: 'elderly', travel_roaming: 'travel', wallet_pay: 'wallet', no_landline: 'no-landline', voice_units_high: 'voice', voice_units_low: 'voice', landline_voice: 'voice', op_subscribe: 'subscribe', op_cancel: 'cancel', op_renewal: 'code', op_inquiry: 'code', op_recharge: 'code', procedure_docs: 'procedure', transfer_ownership: 'procedure', deceased_owner: 'procedure', price_ask: 'price', choice_question: 'compare', competitor_coach: 'coach', device_router: 'router', addon_increase: 'addon', offer_promo: 'offer', business_customer: 'business', mnp_port: 'mnp' };

  /* ---------- concept detection (ids shared with server retrieval;
     the retrieval CONCEPTS table keeps expansion metadata keyed by
     these ids, detection lives here only) ---------- */
  var LEGACY_CONCEPT_RES = [
    ['gaming', /(العاب|جيمينج|جيمر|قيمر|gaming|بينج|ping|بلايستيشن|playstation|xbox)/],
    ['video', /(فيديو|يوتيوب|نتفليكس|استريم|مشاهد|تفرج|افلام|مسلسلات|bein|osn|streaming)/],
    ['wfh', /(شغل من البيت|عمل من البيت|ريموت|اجتماعات|زوم|zoom|teams|شغل اونلاين)/],
    ['study', /(مذاكره|دراسه|محاضرات|طالب|طلبه|جامعه|مدرسه|اونلاين كورس)/],
    ['kids', /(طفل|اطفال|ابني|بنتي|ولادي|عيالي|رقابه ابويه)/],
    ['elderly', /(كبار السن|والدي|والدتي|امي|ابويا|مسن|كبير في السن)/],
    ['travel', /(سفر|مسافر|تجوال|بره مصر|خارج مصر|دولي)/],
    ['wallet', /(محفظه|والت|we pay|وي باي|تحويل فلوس|سداد|دفع فواتير)/],
    ['no-landline', /(من غير خط ارضي|بدون خط ارضي|معنديش خط ارضي|معندوش خط ارضي|مش عايز خط ارضي|من غير خط)/],
    ['voice', /(مكالمات|دقايق|دقيقه|صوت|تكلم|اتصال)/],
    ['subscribe', /(اشترك|اشتراك|اتعاقد|تعاقد|افعل|تفعيل|ابدا الخدمه|اشتري خط|اشتري باقه)/],
    ['cancel', /(الغي|الغاء|اقفل|انهاء|اوقف|استغناء)/],
    ['code', /(كود|اكواد|ussd|اشحن|شحن رصيد|استعلام عن الرصيد|معرفه الرقم|سلفني)/],
    ['procedure', /(اوراق|مستندات|خطوات|اجراءات|نموذج|استماره|ازاي اعمل|نقل ملكيه|تنازل|شهاده)/],
    ['price', /(بكام|سعر|ثمن|تمن|تكلفه|تكلفت|كام سعر|\bprice\b|\bcost\b|how much)/],
    ['compare', /(الفرق بين|مقارنه|قارن|ولا|احسن)/],
    ['coach', /(عميل|العميل بيقول|اعتراض|غالي|فودافون|اورانج|اتصالات|e&|بيشتكي|عصبي|مش مقتنع|عايز يلغي|عايز يسيب)/],
    ['router', /(راوتر|جهاز|onu|ont|cpe|ماي فاي|ونجل)/],
    ['addon', /(اضافه|اضافية|ازود جيجا|باقه اضافيه|خلصت الباقه|الباقه خلصت)/],
    ['offer', /(عرض|عروض|خصم|مضاعفه|هديه|قسيمه)/],
    ['business', /(شركات|تجاري|بيزنس|للمؤسسات|محل|مكتب|شركه)/],
    ['mnp', /(تحويل الرقم|نقل الرقم|بين الشبكات|لشبكه تانيه|لشركه تانيه|mnp|نفس الرقم|احتفظ برقمي)/]
  ];

  var METRICS = ['priciest', 'cheapest', 'biggest', 'fastest', 'best'];
  var OPERATIONS = ['cancellation', 'activation', 'renewal', 'inquiry', 'modification', 'migration'];

  function analyze(rawInput, opts) {
    opts = opts || {};
    var ctx = opts.context || {};
    var raw = rawInput == null ? '' : String(rawInput);
    var q = normalize(raw);
    var toks = tokens(raw);
    var signals = [];
    var qd = q.replace(/(.)\1+/g, '$1');

    /* --- comparison metric (superlative), doubled-letter typos ok --- */
    var metric = null;
    if (/(اغلي|اعلي سعر|اكبر سعر|اعلي باقه|اعلي تكلفه|most expensive|priciest|highest price)/.test(q) || /(اغلي|اعلي سعر|اكبر سعر)/.test(qd)) metric = 'priciest';
    else if (/(ارخص|رخيص|اقل سعر|اقل تكلفه|اقل باقه|اقل فاتوره|اقتصادي|اوفر|cheapest|least expensive|lowest price)/.test(q) || /(ارخص|اقل سعر)/.test(qd)) metric = 'cheapest';
    else if (/(اكبر سعه|اكبر جيجا|اعلي سعه|اكتر جيجا|اكبر باقه|اكتر دقايق|اكبر دقايق|جيجا اكتر|اوسع سعه|اوسع باقه|اعلي جيجا|اكبر نت|biggest|largest|most data|highest quota)/.test(q)) metric = 'biggest';
    else if (/(اسرع|اعلي سرعه|اكبر سرعه|سرعه عاليه|fastest|highest speed)/.test(q)) metric = 'fastest';
    else if (/(احسن|افضل|انسب)/.test(q)) metric = 'best';
    if (metric) signals.push('metric:' + metric);
    var explicitMetric = metric;

    /* --- payment / budget / quota / speed --- */
    var excluded = [];
    var payment = paymentType(q, toks, signals, excluded);
    var paymentChoice = signals.indexOf('payment:choice-ambiguity') !== -1;
    var budget = budgetOf(q, signals);
    var quota = null;
    var qm = q.match(/(\d+)\s*(جيجا|gb|giga)/);
    if (qm) { quota = { value: parseInt(qm[1], 10), unit: 'GB' }; signals.push('quota:GB'); }
    var speed = null;
    var sm = q.match(/سرعه\s*(?:حتي|حتى)?\s*(\d{1,4})/) || q.match(/(\d{1,4})\s*(ميجا في الثانيه|mbps)/) || q.match(/(\d{1,4})\s*ميجا\s*(?:سرعه|في الثانيه)/);
    if (sm) { speed = parseInt(sm[1], 10); signals.push('speed'); }
    if (!quota && !speed) {
      var mm = q.match(/(\d{3,6})\s*ميجا/);
      if (mm && !/(سرعه|سرعات|ميجا في الثانيه|mbps)/.test(q)) { quota = { value: parseInt(mm[1], 10), unit: 'MB' }; signals.push('quota:MB'); }
    }
    var voice = /(مكالمات|دقايق|صوت)/.test(q);
    if (voice) signals.push('voice');

    /* --- Phase ب concept layer: evaluate once, fill empty slots ---
       Precedence: explicit words (above) and named entities (system
       resolution below) always win; concepts fill only slots the
       explicit layer left null. Negation already flipped payment
       inside paymentType; concept block_if guards veto the rest. */
    var qHome = q.replace(/شغل من البيت/g, 'شغل');
    var conceptHits = evaluateConcepts(q, qHome);
    var hitOf = {};
    conceptHits.forEach(function (h) { hitOf[h.id] = h; });
    function markApplied(id) { var h = hitOf[id]; if (h) { h.applied = true; h.reason = null; } }
    function markSkipped(id, reason) { var h = hitOf[id]; if (h && !h.applied) h.reason = reason; }
    var assumptions = [];
    /* descriptive payment fills («يدفع آخر الشهر» -> bill) */
    var paymentFromConcept = false;
    if (!payment && !paymentChoice) {
      if (hitOf.pay_postpaid_desc) { payment = 'bill'; paymentFromConcept = true; markApplied('pay_postpaid_desc'); signals.push('concept:pay_postpaid_desc->bill'); }
      else if (hitOf.pay_prepaid_desc) { payment = 'card'; paymentFromConcept = true; markApplied('pay_prepaid_desc'); signals.push('concept:pay_prepaid_desc->card'); }
    } else {
      if (hitOf.pay_postpaid_desc && payment !== 'bill') markSkipped('pay_postpaid_desc', paymentChoice ? 'payment-choice-ambiguity' : 'explicit-payment-wins');
      if (hitOf.pay_prepaid_desc && payment !== 'card') markSkipped('pay_prepaid_desc', paymentChoice ? 'payment-choice-ambiguity' : 'explicit-payment-wins');
    }
    /* metric fills (Arabizi + descriptive superlatives) */
    if (!metric) {
      if (hitOf.metric_priciest) { metric = 'priciest'; markApplied('metric_priciest'); }
      else if (hitOf.metric_cheapest) { metric = 'cheapest'; markApplied('metric_cheapest'); }
      else if (hitOf.metric_biggest_quota) { metric = 'biggest'; markApplied('metric_biggest_quota'); }
      else if (hitOf.metric_fastest) { metric = 'fastest'; markApplied('metric_fastest'); }
      else if (hitOf.metric_best_unspecified) { metric = 'best'; markApplied('metric_best_unspecified'); }
      if (metric) { explicitMetric = metric; signals.push('metric:' + metric); }
    } else {
      var _metricConcept = { priciest: 'metric_priciest', cheapest: 'metric_cheapest', biggest: 'metric_biggest_quota', fastest: 'metric_fastest', best: 'metric_best_unspecified' }[metric];
      if (_metricConcept && hitOf[_metricConcept]) markApplied(_metricConcept);
    }
    if (hitOf.first_payment) { markApplied('first_payment'); signals.push('metric:first_payment'); }
    /* qualitative need slots (never numeric facts) */
    var voiceUnits = null, usage = null, dataLevel = null, quotaNeed = null, speedNeed = null, period = null;
    if (hitOf.voice_units_high) { voiceUnits = 'high'; markApplied('voice_units_high'); }
    else if (hitOf.voice_units_low) { voiceUnits = 'low'; markApplied('voice_units_low'); }
    if (voiceUnits) { voice = true; signals.push('voice_units:' + voiceUnits); }
    if (hitOf.usage_heavy) { usage = 'heavy'; markApplied('usage_heavy'); }
    else if (hitOf.usage_light) { usage = 'light'; markApplied('usage_light'); }
    if (usage) signals.push('usage:' + usage);
    if (hitOf.data_level_low) { dataLevel = 'low'; markApplied('data_level_low'); signals.push('data_level:low'); }
    /* «مش بتستخدم نت كتير» is negated intensity: data-low wins and
       the quota-need reading of «نت كتير» is vetoed (design §4) */
    if (hitOf.quota_need_high && !dataLevel) { quotaNeed = 'high'; markApplied('quota_need_high'); signals.push('quota_need:high'); }
    else if (hitOf.quota_need_high) markSkipped('quota_need_high', 'negated-by-data-low');
    if (hitOf.speed_need_high) { speedNeed = 'high'; markApplied('speed_need_high'); signals.push('speed_need:high'); }
    if (hitOf.period_annual) { period = 'annual'; markApplied('period_annual'); }
    else if (hitOf.period_monthly) { period = 'monthly'; markApplied('period_monthly'); }
    if (period) signals.push('period:' + period);
    /* scenario slots for the 5.0 Needs Engine seam */
    var scenario = { activities: [], people: null, household: false, voice_heavy: voiceUnits === 'high', tv: false };
    [['scenario_gaming', 'gaming'], ['scenario_video', 'video'], ['scenario_wfh', 'wfh'], ['scenario_study', 'study'], ['scenario_social', 'social'], ['scenario_download', 'download']].forEach(function (pair) {
      if (hitOf[pair[0]]) { scenario.activities.push(pair[1]); markApplied(pair[0]); }
    });
    if (hitOf.tv_channels) { scenario.tv = true; markApplied('tv_channels'); }
    if (hitOf.family_household) {
      scenario.household = true; markApplied('family_household');
      var _pm = q.match(/(\d{1,2})\s*(اشخاص|افراد)/) || q.match(/(?:احنا|عيله|اسره)\s*(\d{1,2})/);
      if (_pm) scenario.people = parseInt(_pm[1], 10);
      else assumptions.push({ field: 'scenario.people', from: hitOf.family_household.matched, assumed: 4, label_ar: 'افترضت العيلة 4 أفراد كمتوسط — لو العدد مختلف قولي وأعيد الحساب' });
    }
    if (hitOf.single_person) { scenario.people = 1; markApplied('single_person'); }
    /* assumption labelling: an inferred quantity is an assumption in
       the query object AND must be labelled in the answer text by
       consumers — never presented as a KB fact (Phase ب rule 5) */
    if (voiceUnits === 'high') assumptions.push({ field: 'voice_units', from: hitOf.voice_units_high.matched, assumed: 'high', engine_conversion: '6500 دقيقة/شهر (تحويل المحرك الحالي)', label_ar: 'افترضت إن «كتير» يعني مكالمات كثيفة (حوالي 6,500 دقيقة/شهر كتقدير) — لو الرقم التقريبي مختلف قولي وأظبط الترشيح' });
    if (voiceUnits === 'low') assumptions.push({ field: 'voice_units', from: hitOf.voice_units_low.matched, assumed: 'low', engine_conversion: '750 دقيقة/شهر (تحويل المحرك الحالي)', label_ar: 'افترضت إن المكالمات خفيفة (حوالي 750 دقيقة/شهر كتقدير) — لو الرقم التقريبي مختلف قولي وأظبط الترشيح' });
    if (usage === 'heavy') assumptions.push({ field: 'usage', from: hitOf.usage_heavy.matched, assumed: 'high', label_ar: 'افترضت إن الاستهلاك الكبير يعني احتياج سعة عالي — لو عندك رقم تقريبي للجيجا قوله وأظبط الترشيح' });
    if (quotaNeed === 'high') assumptions.push({ field: 'quota_need', from: hitOf.quota_need_high.matched, assumed: 'high', label_ar: 'افترضت إنك محتاج سعة كبيرة — لو عندك رقم جيجا تقريبي قوله وأظبط الترشيح' });
    if (speedNeed === 'high') assumptions.push({ field: 'speed_need', from: hitOf.speed_need_high.matched, assumed: 'high', label_ar: 'افترضت إنك محتاج سرعة عالية — السرعة المناسبة بتتحدد حسب الاستخدام وعدد الأجهزة' });
    if (assumptions.length) signals.push('assumptions:' + assumptions.length);

    /* --- negations / constraints --- */
    var noLandline = /(no landline|without (a )?landline|without (a )?land line)/.test(q) || /(من غير|بدون|مش عايز|مش عاوز|بلاش)\s*(ال)?(خط\s*)?(ارضي|الارضي)/.test(q) || /(مفيش|معندوش|معنديش|ماعندوش)\s*(ال)?(خط\s*)?(ارضي)/.test(q) || /(مش محتاج|مش محتاجه|مش محتاجة|مش عايز يركب|مش عاوز يركب|مش هيركب|مش عايز تركيب|بدون تركيب|من غير تركيب)\s*(ال)?(خط\s*)?(ارضي|الارضي)/.test(q);
    if (noLandline) signals.push('no-landline');
    var staffDiscount = /(خصم|الخصم)\s*(ال)?موظفين|موظفين.*خصم|بعد الخصم|قبل الخصم/.test(q) || (/(موظفين|للموظفين)/.test(q) && toks.length <= 5);
    if (staffDiscount) signals.push('staff-discount');

    /* --- service line / category / division ---
       Precedence (specificity order, RCA-03/15 fixes):
       wallet > device > international > addon > air > offer > gold >
       explicit-mobile (incl. «بره البيت») > home («نت ارضي» = FBB) >
       landline voice > card-word mobile. Generic نت/انترنت alone
       leaves division null (category ambiguity, never a guess). */
    var outsideHome = /(بره البيت|برا البيت|خارج البيت|بره المنزل|خارج المنزل)/.test(q);
    if (outsideHome) signals.push('concept:outside-home->mobile');
    var qNoOutside = q.replace(/(بره|برا|خارج)\s*(ال)?(بيت|منزل)/g, ' ');
    var isMobileWord = /(موبايل|للموبايل|شريحه|خط موبايل|نت موبايل|انترنت موبايل|داتا موبايل|\bmobile\b)/.test(q);
    var isHome = /(بيت|منزل|منزلي|للبيت|واي فاي|نت ارضي|انترنت ارضي|adsl|vdsl|home internet|broadband|(^|\s)و?(ال)?هوم(\s|$)|\bhome\b)/.test(qNoOutside) || !!hitOf.home_fixed; /* «هوم انترنت» = home internet (BM-FIX-0025) */
    /* 5.0-3 correction negation: «لا قصدي موبايل مش بيت» — the
       negated category never wins; the stated positive one does.
       The negation word must stand alone: «ولا نت بيت» (or-home)
       is a comparison, never a negation. */
    if (/(^|\s)(مش|لا)\s+(بيت|منزلي|نت بيت)/.test(q)) { isHome = false; signals.push('negation:not-home'); }
    if (/(^|\s)(مش|لا)\s+(موبايل)/.test(q)) { isMobileWord = false; signals.push('negation:not-mobile'); }
    var isWallet = /(محفظه|والت|we pay|وي باي)/.test(q) || !!hitOf.wallet_pay;
    var isGold = /(جولد|دهبي|ذهبي|gold)/.test(q);
    var isLandlineVoice = (/(خط ارضي|تليفون ارضي|مكالمات ارضي|ارضي بس|تليفون بس)/.test(q) || !!hitOf.landline_voice) && !/(نت|انترنت)/.test(q);
    var isDevice = /(راوتر|جهاز|ماي فاي|mifi|ونجل|تليفون لاسلكي)/.test(q) || !!hitOf.device_router;
    var isAir = /(هوائي|واي فاي هوائي|we air|اير|air)/.test(q) && !/(راوتر|جهاز)/.test(q);
    var isAddon = !!hitOf.addon_increase || (/(اضافه|اضافية|إضافة|ازود جيجا|جيجا اضافيه|باقة اضافية|اضافات\s*(النت|الانترنت|جيجا|الباقه))/.test(q) && !/(اضافه\s*(بيانات|رقم|بيان)|اضافه\s*\/?\s*الغاء)/.test(q));
    var isIntl = /(تجوال|دولي|دوليه|مكالمات دوليه)/.test(q) || !!hitOf.travel_roaming;
    var isOffer = /(عرض|عروض|ساحل|sa7el|قسيمه|قسيمة|اجدد شحنه|أجدع شحنة)/.test(q);
    var category = null, division = null, catCompare = false;
    if (isWallet) { category = 'wallet'; division = 'Mobile'; signals.push('category:wallet'); }
    else if (isDevice) { category = 'devices'; signals.push('category:devices'); }
    else if (isIntl) { category = 'international'; signals.push('category:international'); }
    else if (isAddon) { category = 'addons'; signals.push('category:addons'); }
    else if (isAir) { category = 'air'; division = 'FBB'; signals.push('category:air'); }
    else if (isOffer) { category = 'offers'; signals.push('category:offers'); }
    else if (isGold) { category = 'gold'; division = 'Mobile'; signals.push('category:gold'); }
    /* no-landline precedence: «نت من غير خط أرضي» routes to WE Air
       even when the customer also moves around («بيتنقل كتير») —
       mobile_outside only wins with an explicit mobile service word */
    else if (outsideHome || /(للموبايل|نت موبايل|انترنت موبايل|داتا موبايل)/.test(q) || (hitOf.mobile_outside && (!noLandline || isMobileWord)) || voiceUnits) { category = 'mobile'; division = 'Mobile'; signals.push('division:Mobile(explicit)'); if (hitOf.mobile_outside) markApplied('mobile_outside'); }
    else if (isMobileWord && !isHome) { category = 'mobile'; division = 'Mobile'; signals.push('division:Mobile'); }
    else if (isHome) { category = 'home'; division = 'FBB'; signals.push('division:FBB'); if (/(نت ارضي|انترنت ارضي)/.test(q)) signals.push('concept:net-ardy->FBB'); }
    else if (isLandlineVoice) { category = 'landline'; division = 'FV'; signals.push('division:FV'); }
    else if (/(ارضي|تليفون)/.test(q) && !/(نت|انترنت)/.test(q)) { category = 'landline'; division = 'FV'; signals.push('division:FV(bare-ardy)'); }
    /* the bare card word implies mobile ONLY with no business or
       home signal — «نت للمحل وأدفع كارت» is a business ask whose
       payment slot is card, never a mobile category (5.0-3 C6) */
    else if (/(كارت)/.test(q) && payment === 'card' && !hitOf.business_customer && !/(محل|شركه|شركة|مكتب|كافيه|مطعم|تجاري|بيزنس|للبيت|نت بيت|منزلي)/.test(q)) { category = 'mobile'; division = 'Mobile'; signals.push('division:Mobile(card-word)'); }
    if (payment === 'corp' && !category) { category = 'business'; signals.push('category:business'); }
    /* concept category fills + applied bookkeeping (explicit chain wins) */
    if (category === 'addons' && hitOf.addon_increase) markApplied('addon_increase');
    if (category === 'devices' && hitOf.device_router) markApplied('device_router');
    if (category === 'wallet' && hitOf.wallet_pay) markApplied('wallet_pay');
    if (category === 'international' && hitOf.travel_roaming) markApplied('travel_roaming');
    if (category === 'home' && hitOf.home_fixed) markApplied('home_fixed');
    if (category === 'landline' && hitOf.landline_voice) markApplied('landline_voice');
    if (!category && hitOf.offer_promo && !staffDiscount) { category = 'offers'; markApplied('offer_promo'); signals.push('category:offers(concept)'); }
    else if (hitOf.offer_promo && category !== 'offers') markSkipped('offer_promo', staffDiscount ? 'staff-discount-context' : 'explicit-category-wins');
    var categoryHint = null;
    if (hitOf.no_landline) {
      markApplied('no_landline');
      /* Air hint only with a home/fixed context or no stated service;
         an explicit mobile service keeps the constraint, drops the hint */
      if (division !== 'Mobile') { categoryHint = 'air'; signals.push('category_hint:air'); }
    }
    var landlineAvailable = !!hitOf.has_landline;
    if (landlineAvailable) { markApplied('has_landline'); signals.push('landline:available'); }
    var genericInternet = !division && toks.some(function (t) { var b = t.replace(/^و/, ''); return b === 'نت' || b === 'انترنت' || b === 'داتا'; });
    if (genericInternet) signals.push('generic-internet');
    /* bare نت with a quota/speed superlative ranks home internet
       («ايه أكبر باقة نت» -> FBB pool, winner + runner-up) — the
       legacy search division hint, now a core rule. Cheapest/
       priciest with bare نت stay category-ambiguous (labeled). */
    if (!division && genericInternet && (metric === 'biggest' || metric === 'fastest')) {
      division = 'FBB'; category = 'home'; genericInternet = false;
      signals.push('division:FBB(generic-net-superlative)');
    }

    /* --- system --- */
    var systemId = null;
    var mnpPhrase = /(تحويل الرقم|نقل الرقم|بين الشبكات|لشبكه تانيه|لشركه تانيه|شبكه اخري|شركه اخري|mnp)/.test(q) || ((/(رقمي|الرقم)/.test(q) && /(زي ما هو|زي ماهو|نفس الرقم|احتفظ)/.test(q)));
    if (mnpPhrase) { systemId = 'mnp'; signals.push('system:mnp'); }
    else {
      systemId = systemHint(q, toks);
      if (systemId) signals.push('system:' + systemId);
    }

    /* named-entity precedence over concept category fills: a named
       FV extra-services system keeps its landline category (the
       add-on concept must not reclassify «باقات إكسترا» FV lists) */
    /* 5.0-3: a no-landline constraint vetoes the landline-voice
       system hint («مش عايز خط أرضي» is a WE Air ask, never Ardy) */
    if (noLandline && systemId === 'we-ardy-home') { systemId = null; signals.push('no-landline:ardy-veto'); }
    if (systemId === 'we-extra-minutes' || systemId === 'fv-extra-services') { category = 'landline'; division = 'FV'; signals.push('category:landline(named-system)'); }
    if (systemId === 'internet-addons') { category = 'addons'; signals.push('category:addons(named-system)'); }

    /* --- customer type (null unless stated; Phase ب concepts) ---
       Procedure beneficiaries are NOT recommendation customer types:
       «انقل ملكية الخط لابني» records a beneficiary, never a kids
       package routing (design rule 9). Named entities keep their
       own category/system slots; customer routing is enforced by
       consumers only in recommendation intents. */
    var customerType = null;
    var procedureCtx = !!(hitOf.transfer_ownership || hitOf.deceased_owner || hitOf.procedure_docs) || /(اوراق|خطوات|اجراءات|نموذج|ازاي اعمل)/.test(q);
    if (payment === 'corp' || hitOf.business_customer) { customerType = 'business'; signals.push('customer:business'); if (hitOf.business_customer) markApplied('business_customer'); }
    else if (staffDiscount || hitOf.employee_customer) { customerType = 'staff'; signals.push('customer:staff'); if (hitOf.employee_customer) markApplied('employee_customer'); }
    else if (hitOf.elderly_customer && !procedureCtx) { customerType = 'elderly'; signals.push('customer:elderly'); markApplied('elderly_customer'); }
    else if (hitOf.kids_customer && !procedureCtx) { customerType = 'kids'; signals.push('customer:kids'); markApplied('kids_customer'); }
    if (procedureCtx && hitOf.kids_customer && customerType !== 'kids') { signals.push('beneficiary:kids'); markSkipped('kids_customer', 'procedure-beneficiary'); }
    if (procedureCtx && hitOf.elderly_customer && customerType !== 'elderly') { signals.push('beneficiary:elderly'); markSkipped('elderly_customer', 'procedure-beneficiary'); }
    if (hitOf.foreigner_customer) { markApplied('foreigner_customer'); signals.push('signal:foreigner'); }

    /* --- operation (code/procedure slot) --- */
    var operation = null;
    if (mnpPhrase || /(تحويل|نقل)\s*(ال)?(خط|رقم)/.test(q)) operation = 'migration';
    else if (/(الغي|الغاء|اقفل|انهاء|اوقف|استغناء|ايقاف)/.test(q)) operation = 'cancellation';
    else if (/(تجديد|اجدد|جدد)/.test(q)) operation = 'renewal';
    else if (/(اشترك|اشتراك|اتعاقد|تعاقد|افعل|تفعيل|ابدا الخدمه)/.test(q)) operation = 'activation';
    else if (/(استعلام|معرفه الرقم|اعرف رصيد|رصيدي كام)/.test(q)) operation = 'inquiry';
    else if (/(تغيير|تعديل|ترقيه|احول الباقه|تغيير الباقه)/.test(q)) operation = 'modification';
    if (!operation) {
      if (hitOf.op_renewal) { operation = 'renewal'; markApplied('op_renewal'); }
      else if (hitOf.op_cancel) { operation = 'cancellation'; markApplied('op_cancel'); }
      else if (hitOf.op_subscribe) { operation = 'activation'; markApplied('op_subscribe'); }
      else if (hitOf.op_inquiry) { operation = 'inquiry'; markApplied('op_inquiry'); }
      else if (hitOf.op_recharge) { operation = 'modification'; markApplied('op_recharge'); signals.push('signal:recharge'); }
      else if (hitOf.mnp_port) { operation = 'migration'; markApplied('mnp_port'); }
    } else {
      ['op_renewal', 'op_cancel', 'op_subscribe', 'op_inquiry', 'op_recharge', 'mnp_port'].forEach(function (id) { if (hitOf[id]) markApplied(id); });
      if (hitOf.op_recharge) signals.push('signal:recharge');
    }
    if (operation) signals.push('operation:' + operation);

    /* --- intent --- */
    var intent = 'general';
    if (/(قارن|مقارنه|الفرق|فرق بين|انهي احسن|ايهما)/.test(q) || /(انهي|ايهما)\s*(احسن|ارخص|افضل|اكبر|اسرع|اوفر|اغلي)/.test(q) || (/\sولا\s/.test(q) && /\d/.test(q))) intent = 'compare';
    else if (/(كود|اكواد)/.test(q)) intent = 'code';
    else if (/(رسوم|رسم|تكلفه|بيكلف|يكلف|تكلف|مصاريف)/.test(q) && !/(سعر|بكام)/.test(q)) intent = 'fee';
    else if (/(اوراق|خطوات|اجراءات|اجراء|مستندات|ازاي|ازاى|طريقه|اعمل ايه)/.test(q)) intent = 'procedure';
    else if (/(سعر|بكام|تمن|ثمن|تكلفه|\bprice\b|\bcost\b|how much)/.test(q)) intent = 'price';
    else if (budget || metric) intent = 'recommend';
    else if (/(رشح|اقترح|تنصح|اختار|عايز|عاوز|محتاج)/.test(q) && /(باقه|باقات|نت|انترنت|خط)/.test(q)) intent = 'recommend';
    if (isMobileWord && isHome && (intent === 'compare' || /(ولا|انهي|ايهما)/.test(q))) { catCompare = true; intent = 'compare'; signals.push('cat-compare'); }
    var churnCoach = /(العميل|الزبون)/.test(q) && /(اعمل ايه|اقنع|اقنعه|اتصرف|ارد عليه|اقوله|ازاي اقنع|مش عايز يخسر|هيخسر)/.test(q);
    if (!churnCoach && /(تحويل|نقل|احول|انقل|حول|نقله|تحويله)/.test(q) && /(شبكه|شبكة|شركه تانيه|شركه اخرى|فودافون|اورنج|أورنج|اتصالات|e&|اي اند)/.test(q) && /(خط|رقم|خطي|رقمي)/.test(q)) { intent = 'mnp'; signals.push('intent:mnp'); }
    if (mnpPhrase && !churnCoach) intent = 'mnp';
    if (payment && division && intent === 'general' && !/(رسوم|رسم|تكلفه|بيكلف|يكلف|مصاريف|سعر|بكام)/.test(q)) intent = 'recommend';
    /* Phase ب concept intents: descriptive needs are recommendation
       asks, never unknown tokens («انهي/مين» choice, «يزود جيجا»
       add-on, «يدفع آخر الشهر» payment preference). Two-sided
       comparisons keep the compare intent set above. */
    /* complaint/objection context («الشركة بتسرق الجيجا») is coach
       territory: descriptive needs never convert it to a package
       recommendation */
    var complaintCtx = /(بتسرق|بيسرق|سرقه|نصاب|حراميه|بيشتكي|زعلان|متضايق)/.test(q);
    if (hitOf.addon_increase && (intent === 'general' || intent === 'recommend') && !/(قولي|قائمه|اسعار|باقات)/.test(q)) { intent = 'recommend'; signals.push('intent:addon'); }
    if (voiceUnits && intent === 'general' && !complaintCtx) intent = 'recommend';
    if (usage && intent === 'general' && !complaintCtx) intent = 'recommend';
    if (paymentFromConcept && intent === 'general' && /(عايز|عاوز|محتاج|يدفع|هيدفع|يشترك)/.test(q)) intent = 'recommend';
    if (customerType === 'business' && intent === 'general' && /(نت|انترنت|خط|باقه|باقات)/.test(q)) intent = 'recommend';
    if (hitOf.choice_question) {
      markApplied('choice_question'); signals.push('intent:choice');
      if (intent === 'general' && (metric || payment || category || division || budget || quota || systemId)) intent = 'recommend';
    }
    if (hitOf.mnp_port && intent !== 'mnp' && !churnCoach) { intent = 'mnp'; signals.push('intent:mnp(concept)'); }
    if (hitOf.installment) { markApplied('installment'); signals.push('signal:installment'); }
    if (hitOf.correction) { markApplied('correction'); signals.push('signal:correction'); }
    if (hitOf.competitor_coach) { markApplied('competitor_coach'); signals.push('signal:coach'); }
    if (hitOf.procedure_docs) markApplied('procedure_docs');
    if (hitOf.transfer_ownership) { markApplied('transfer_ownership'); signals.push('procedure_topic:ownership_transfer'); }
    if (hitOf.deceased_owner) { markApplied('deceased_owner'); signals.push('procedure_topic:deceased_owner'); }
    if (hitOf.price_ask) markApplied('price_ask');
    if (hitOf.budget_desc && budget) markApplied('budget_desc');
    if (hitOf.deictic_ref) markApplied('deictic_ref');
    /* a named-variant price ask («سعر سوبر 250», "price of SUPER
       250GB"): the number selects the variant — it is never a
       needs-quota for scenario/recommendation routing */
    if (intent === 'price') {
      if (quota) { signals.push('quota:variant'); }
      else {
        var vm = q.match(/(?:سوبر|super|سبيس|space|ميجا|mega|ماكس|max|الترا|ultra|باقه|باقة|package)\s*(\d{2,5})/);
        if (vm) { quota = { value: +vm[1], unit: 'GB' }; signals.push('quota:variant'); }
      }
    }
    signals.push('intent:' + intent);
    var codeMarker = /(كود|اكواد|ازاي اشترك|اشترك ازاي|الغاء الباقه|الغي الباقه|تفعيل|تحويل المكالمات|كول تون|الاحتفاظ بالمكالمات)/.test(q);
    if (codeMarker) signals.push('code-marker');
    var subscribeMarker = /(اشترك|اشتراك|اتعاقد|تعاقد)/.test(q);
    if (subscribeMarker) signals.push('subscribe-marker');
    var namingAsk = intent === 'price' || intent === 'compare' || /(كلمني عن|اشرح|معلومات عن|عرفني|قولي باقات|باقات نظام|اشترك في|اشتراك في)/.test(q);

    /* --- concepts (legacy retrieval ids = registry ∪ legacy table) --- */
    var concepts = [];
    LEGACY_CONCEPT_RES.forEach(function (pair) { if (pair[1].test(q)) concepts.push(pair[0]); });
    conceptHits.forEach(function (h) {
      var legacyId = LEGACY_CONCEPT_MAP[h.id];
      if (legacyId && concepts.indexOf(legacyId) === -1) concepts.push(legacyId);
      if (h.applied) signals.push('concept:' + h.id);
    });

    /* --- follow-ups + inheritance (explicit context slots) --- */
    /* Phase ز: the typed state passes an exact referent count; the
       legacy boolean stays as a fallback (count 1 when only the
       boolean is known). */
    var referentCount = (typeof ctx.referent_count === 'number' && ctx.referent_count >= 0) ? Math.floor(ctx.referent_count)
      : (Array.isArray(ctx.referents) ? ctx.referents.length : (ctx.has_referent ? 1 : 0));
    var hasReferent = referentCount > 0 || !!ctx.has_referent;
    var followup = null;
    if (hasReferent && !/(قارن|مقارنه)/.test(q)) {
      if (/(اول دفعه|اول فاتوره|الفاتوره الاولى|رسوم التاسيس|التاسيس|عند التعاقد|المستحق عند|هيدفع كام اول)/.test(q)) followup = 'attr-setup';
      else if (/(شهري ولا|شامل الضريبه|شامل الضريبة|سنوي ولا|السعر ده|السعر دي|ده شهري|دي شهريه)/.test(q)) followup = 'attr-period';
      else if (/(المصدر|مصدرك|متاكد|متأكد|اكيد من السعر|هات المصدر|منين السعر|منين جبت)/.test(q)) followup = 'attr-source';
      else if (staffDiscount && toks.length <= 6) followup = 'attr-staff';
      else if (/(انترنت اكتر|نت اكتر|جيجا اكتر|سعه اكبر|اكبر منها|عايز اكتر|عاوز اكتر)/.test(q)) followup = 'more';
      else if (/(بديل ارخص|ارخص بديل|ارخص منها|ارخص منه|فيه ارخص|بديل اوفر|اوفر منها|بديل من نفس النظام|ارخص من نفس النظام|بديل في نفس النظام)/.test(q)) followup = 'cheaper';
      else if (/(ايه الفرق|الفرق ايه|فرقها ايه|الفرق بينهم)/.test(q)) followup = 'diff';
      else if (/(البديل|والبديل|فيه بديل|عايز بديل|عاوز بديل)/.test(q)) followup = 'alt';
    }
    /* 5.0-3: compare-set follow-ups («قارنهم» / «قارنهم بالسرعة» /
       «الأرخص من دول؟») are referential even though they carry the
       compare word — they resolve against the typed comparison set */
    if (/(قارنهم|قارن بينهم|قارن دول|قارن الاتنين|قارن الاثنين)/.test(q)) followup = 'compare-set';
    else if (/(ارخص|أرخص|اوفر|أوفر|اكبر|أكبر|اسرع|أسرع|اغلى|أغلى)/.test(q) && /(فيهم|من دول|في دول|منهم)/.test(q)) followup = 'rank-set';
    if (intent === 'compare' && /(بينها|بينه|بينهم|معاها|معاه)/.test(q) && hasReferent) followup = 'diff-named';
    if (followup) signals.push('followup:' + followup);

    var inherited = { comparison_metric: null, division: null, category: null, payment_type: null, system_id: null };
    var ctxMetric = ctx.metric || (ctx.superScope && ctx.superScope.metric) || null;
    var ctxScope = ctx.superScope || null;
    /* category switch with no stated metric inherits the ranking
       intent (RCA-18: «طب ونت البيت؟» after cheapest-mobile).
       5.0-3 structural guard: an explicit attribute ask («دي
       بكام؟» / «سرعتها كام؟») or a non-ranking intent NEVER
       inherits a metric — the metric-'best' leak class stays
       impossible, not patched per-case. */
    var _attrAsk = /(بكام|سعرها|اشتراكها|سرعتها|سعتها|كودها|فيها كام|فيه كام)/.test(q);
    if (!explicitMetric && ctxMetric && (division || category) && hasReferent && toks.length <= 8 && !_attrAsk && ['price', 'list', 'code', 'procedure', 'fee', 'compare'].indexOf(intent) === -1) {
      inherited.comparison_metric = ctxMetric;
      metric = ctxMetric;
      if (intent === 'general') intent = 'recommend';
      signals.push('inherited:metric=' + ctxMetric);
    }
    /* metric flip with no stated scope inherits the previous scope
       («طب وارخص واحد؟») — exposed here, applied by consumers */
    if (explicitMetric && !division && !category && !payment && !systemId && ctxScope) {
      inherited.division = ctxScope.division || null;
      inherited.category = ctxScope.category || null;
      inherited.payment_type = ctxScope.billing || null;
      inherited.system_id = ctxScope.system || null;
      signals.push('inherited:scope');
    }

    /* --- validity --- */
    var validity = null;
    if (/(قديم|موقوف|grandfather|جراند)/.test(q) || (systemId && GF_SYSTEMS[systemId])) { validity = 'grandfather'; signals.push('validity:grandfather'); }

    /* --- deictic reference («الباقة دي») --- */
    /* Phase ز: referential pronouns («سرعتها/سعرها/كودها كام») are
       deictic too — with no referent they clarify in every intent,
       never guess a package from a generic token. A named system in
       the same question («جولد 600 سعرها كام») sets systemId and
       suppresses the ambiguity below. */
    var pronounDeictic = /(سعرها|سرعتها|سعتها|دقايقها|دقائقها|كودها|اشتراكها|الغايها|الغائها|الغاءها|سعره|سرعته|سعته|دقايقه|كوده|اشتراكه|تمنه|تمنها|ثمنه|ثمنها|فيها كام|فيه كام جيجا)/.test(q);
    /* glued conjunction forms («طب ودي بكام؟») are deictic too */
    var deictic = /(^|\s)(دي|ده|دول|ودي|وده)(\s|$|؟|\?)/.test(q) || /(الباقه دي|النظام ده|العرض ده|الباقة دي)/.test(q) || toks.indexOf('دي') !== -1 || toks.indexOf('ده') !== -1 || toks.indexOf('ودي') !== -1 || toks.indexOf('وده') !== -1 || pronounDeictic
      /* 5.0-3: comparison-set references are deictic («قارنهم»,
         «الأرخص من دول؟», «البديل») — zero referents clarify */
      || /(قارنهم|قارن بينهم|قارن دول|من دول|في دول|فيهم|البديل|والبديل)/.test(q);
    if (deictic) signals.push('deictic');
    /* Phase ز: the asked attribute (pronoun forms carry it too —
       «سعرها» is a price ask) so referent verification can tell an
       attribute follow-up from a refinement */
    var field = /الغايها|الغاء|إلغاء/.test(q) ? 'procedure'
      : /كودها|كود/.test(q) ? 'code'
      : /سرعتها|سرعة|سرعه/.test(q) ? 'speed'
      : /سعتها|فيها كام|فيه كام|كام جيجا|كام ميجا/.test(q) ? 'quota'
      : /سعرها|اشتراكها|بكام|سعر/.test(q) ? 'price' : null;
    if (field) signals.push('field:' + field);
    /* Phase ز correction («لا قصدي…»): concept hit or the variant
       form «مش دي/مش ده» — the chat state machine rebuilds the
       query from the correction and drops the corrected referent. */
    var correction = !!hitOf.correction || /(^|\s)(لا\s*)?مش\s+(دي|ده)(\s|$|،|,)/.test(q);
    if (correction) signals.push('correction');

    /* --- ambiguity + central policy --- */
    var ambiguity = [];
    var action = 'answer';
    var categoryAmbiguous = (metric || intent === 'recommend') && (intent === 'recommend' || intent === 'general') && !category && !division && !hasReferent && !systemId;
    if (budget && budget.soft && quota && !category && !hasReferent) categoryAmbiguous = true;
    if (categoryAmbiguous) {
      ambiguity.push({ slot: 'category', options: ['mobile', 'home'], reason: 'superlative/recommendation with no stated category' });
      var partiallySpecified = !!(payment || budget || quota || genericInternet);
      action = partiallySpecified ? 'labeled' : 'clarify';
      signals.push('ambiguity:category->' + action);
    }
    if (paymentChoice) {
      ambiguity.push({ slot: 'payment_type', options: ['card', 'bill'], reason: 'choice between payment types stated, neither selected' });
      signals.push('ambiguity:payment_type');
    }
    if (metric === 'best' && hitOf.metric_best_unspecified && !budget && !quota && !scenario.activities.length && !usage) {
      ambiguity.push({ slot: 'metric', options: ['cheapest', 'biggest', 'fastest'], reason: '«احسن/افضل» with no stated ranking metric or need constraint' });
      signals.push('ambiguity:metric');
    }
    /* Phase ز: 0 referents -> clarify in ALL intents (price, quota,
       speed, code, cancel, procedure, fee, general). Consumers with
       KB access may still rescue a strongly named package/system in
       the same text; a category comparison («موبايل ولا بيت») is
       never a referent ask. */
    /* a brand/tier named in the same text («ميجا خمسميه سعرها كام»)
       is its own referent — spelled-number asks carry no systemId
       at this layer, so brand tokens suppress the ambiguity */
    var BRAND_TOKS = { 'ميجا': 1, 'سوبر': 1, 'جولد': 1, 'نيترو': 1, 'لايف': 1, 'سبيس': 1, 'كيكس': 1, 'ميكس': 1, 'سونيك': 1, 'كلوب': 1, 'تظبيط': 1, 'اير': 1, 'nitro': 1, 'gold': 1, 'space': 1, 'super': 1, 'mega': 1, 'life': 1, 'mix': 1, 'kix': 1, 'sonic': 1, 'club': 1, 'air': 1, 'onehome': 1 };
    var namedInText = toks.some(function (t) { return !!BRAND_TOKS[t]; });
    var referentAmbiguous = deictic && !hasReferent && !systemId && !catCompare && !namedInText;
    if (referentAmbiguous) {
      ambiguity.push({ slot: 'referent', options: [], reason: 'deictic ask with no referent in context' });
      action = 'clarify';
      signals.push('ambiguity:referent->clarify');
    }

    var serviceLine = null;
    if (category === 'wallet') serviceLine = 'wallet';
    else if (division === 'Mobile') serviceLine = 'mobile';
    else if (division === 'FBB' || division === 'FV') serviceLine = 'fixed';

    var appliedConcepts = conceptHits.filter(function (h) { return h.applied; }).length;
    var confidence = 'low';
    if ((systemId || category || division) && intent !== 'general') confidence = 'high';
    else if (systemId || category || division || payment || budget || metric || intent !== 'general' || appliedConcepts) confidence = 'medium';

    return {
      version: VERSION,
      raw: raw,
      normalized: q,
      tokens: toks,
      intent: intent,
      service_line: serviceLine,
      category: category,
      division: division,
      payment_type: payment,
      system_id: systemId,
      product_id: null,
      customer_type: customerType,
      comparison_metric: metric,
      operation: operation,
      budget: budget,
      quota: quota,
      speed_mbps: speed,
      validity: validity,
      ambiguity: ambiguity,
      action: action,
      confidence: confidence,
      signals: signals,
      concepts: concepts,
      concept_hits: conceptHits,
      assumptions: assumptions,
      excluded: excluded,
      usage: usage,
      voice_units: voiceUnits,
      data_level: dataLevel,
      quota_need: quotaNeed,
      speed_need: speedNeed,
      period: period,
      category_hint: categoryHint,
      constraints: { no_landline: noLandline, landline_available: landlineAvailable },
      scenario: scenario,
      voice: voice,
      no_landline: noLandline,
      staff_discount: staffDiscount,
      cat_compare: catCompare,
      naming_ask: namingAsk,
      followup: followup,
      deictic: deictic,
      /* Phase و/ز additive slots (see header) */
      correction: correction,
      field: field,
      referent_count: referentCount,
      transition_hint: correction ? 'correction' : (deictic || followup) ? 'reference' : (inherited.comparison_metric ? 'elliptical' : null),
      inherited: inherited
    };
  }

  /* Phase ز: sanitize a client-sent typed conversation state.
     Structural validation only (enums, id patterns, caps) — this
     pure core has no KB, so referent/system ids are pattern-checked
     here and existence-checked by the server facts layer. Free
     text never survives: variant labels are re-derived from the KB
     server-side. Returns {state|null, dropped[], hash}. */
  var STATE_ID_RE = /^[a-z0-9][a-z0-9\-]{1,60}$/;
  var STATE_CATEGORIES = ['mobile', 'home', 'gold', 'air', 'wallet', 'devices', 'addons', 'international', 'offers', 'landline', 'business'];
  var STATE_INTENTS = ['recommend', 'price', 'list', 'compare', 'explain', 'code', 'procedure', 'fee', 'general', 'mnp'];
  var STATE_ACTIVITIES = ['gaming', 'video', 'wfh', 'study', 'social', 'download', 'calls'];
  function stateHashOf(st) {
    if (!st) return null;
    var canon = [st.turn || 0, (st.product_ids || []).join(','), st.system_id || '', st.metric || '', st.payment_type || '', st.category || '', (st.referents || []).map(function (r) { return r.product_id; }).join(',')].join('|');
    var h = 5381;
    for (var i = 0; i < canon.length; i++) h = ((h << 5) + h + canon.charCodeAt(i)) >>> 0;
    return ('00000000' + h.toString(16)).slice(-8);
  }
  function sanitizeClientState(clientState) {
    var dropped = [];
    if (!clientState || typeof clientState !== 'object' || Array.isArray(clientState)) return { state: null, dropped: ['state:not-object'], hash: null };
    function enumOrNull(v, list, slot) {
      if (v == null) return null;
      if (list.indexOf(v) !== -1) return v;
      dropped.push('state:' + slot);
      return null;
    }
    function idOrNull(v, slot) {
      if (v == null) return null;
      if (typeof v === 'string' && STATE_ID_RE.test(v)) return v;
      dropped.push('state:' + slot);
      return null;
    }
    function idList(v, slot) {
      if (!Array.isArray(v)) { if (v != null) dropped.push('state:' + slot); return []; }
      var out = [];
      v.slice(0, 5).forEach(function (x) {
        if (typeof x === 'string' && STATE_ID_RE.test(x)) { if (out.indexOf(x) === -1) out.push(x); }
        else dropped.push('state:' + slot + '-entry');
      });
      return out;
    }
    var referents = [];
    if (Array.isArray(clientState.referents)) {
      clientState.referents.slice(0, 5).forEach(function (r) {
        if (!r || typeof r !== 'object' || typeof r.product_id !== 'string' || !STATE_ID_RE.test(r.product_id)) { dropped.push('state:referent-entry'); return; }
        var ta = (typeof r.turn_added === 'number' && isFinite(r.turn_added)) ? Math.min(100000, Math.max(0, Math.floor(r.turn_added))) : 0;
        referents.push({ product_id: r.product_id, system_id: idOrNull(r.system_id, 'referent-system'), turn_added: ta });
      });
    } else if (clientState.referents != null) dropped.push('state:referents');
    var turn = (typeof clientState.turn === 'number' && isFinite(clientState.turn)) ? Math.min(100000, Math.max(0, Math.floor(clientState.turn))) : 0;
    if (clientState.turn != null && typeof clientState.turn !== 'number') dropped.push('state:turn');
    var scenario = null;
    if (clientState.scenario && typeof clientState.scenario === 'object') {
      var acts = (Array.isArray(clientState.scenario.activities) ? clientState.scenario.activities : []).filter(function (a) { return STATE_ACTIVITIES.indexOf(a) !== -1; }).slice(0, 7);
      var people = (typeof clientState.scenario.people === 'number' && isFinite(clientState.scenario.people)) ? Math.min(20, Math.max(1, Math.round(clientState.scenario.people))) : null;
      scenario = { activities: acts, people: people, household: !!clientState.scenario.household, tv: !!clientState.scenario.tv };
    }
    var st = {
      intent: enumOrNull(clientState.intent, STATE_INTENTS, 'intent'),
      service_line: enumOrNull(clientState.service_line, ['mobile', 'fixed', 'wallet'], 'service_line'),
      category: enumOrNull(clientState.category, STATE_CATEGORIES, 'category'),
      division: enumOrNull(clientState.division, ['Mobile', 'FBB', 'FV', 'GEN', 'GF'], 'division'),
      payment_type: enumOrNull(clientState.payment_type, ['card', 'bill', 'corp'], 'payment_type'),
      customer_type: enumOrNull(clientState.customer_type, ['business', 'staff', 'elderly', 'kids'], 'customer_type'),
      metric: enumOrNull(clientState.metric, METRICS, 'metric'),
      system_id: idOrNull(clientState.system_id, 'system_id'),
      product_ids: idList(clientState.product_ids, 'product_ids'),
      referents: referents,
      scenario: scenario,
      turn: turn
    };
    /* referents and product_ids must agree; referents win (they
       carry the resolution order), product_ids is their projection */
    if (referents.length) st.product_ids = referents.map(function (r) { return r.product_id; });
    /* 5.0-3: comparison set + active recommendation ride as id
       lists only (enum/id-checked like every other state slot) */
    st.comparison_set = idList(clientState.comparison_set, 'comparison_set').slice(0, 4);
    /* 5.0-3 R2: budget/quota/topic-stack/provenance ride the wire
       as numbers/enums/ids only — the server frame must match the
       client frame, never reconstruct from referents alone */
    function numOrNull(v, label, max) {
      if (v == null) return null;
      if (typeof v === 'number' && isFinite(v) && v >= 0 && v <= max) return Math.round(v * 100) / 100;
      dropped.push('state:' + label); return null;
    }
    st.budgetMax = numOrNull(clientState.budgetMax, 'budgetMax', 1000000);
    st.budgetMin = numOrNull(clientState.budgetMin, 'budgetMin', 1000000);
    st.budgetSoft = clientState.budgetSoft == null ? null : !!clientState.budgetSoft;
    st.quotaGB = numOrNull(clientState.quotaGB, 'quotaGB', 100000);
    var TOPIC_RE = /^(business:(mobile|home|air|any)|scenario|sys:[a-z0-9][a-z0-9-]{0,60}|cat:(mobile|home|air|gold|landline|wallet|business))$/;
    st.topic = (typeof clientState.topic === 'string' && TOPIC_RE.test(clientState.topic)) ? clientState.topic : null;
    function slotMetaOf(m) {
      var out = {};
      if (!m || typeof m !== 'object') return out;
      ['budget', 'budgetMin', 'quotaGB', 'category', 'customer_type', 'payment_type', 'metric'].forEach(function (k) {
        var e = m[k];
        if (e && typeof e === 'object' && typeof e.turn_set === 'number' && isFinite(e.turn_set) && ['explicit', 'slot_update', 'correction', 'topic_return'].indexOf(e.source) !== -1) out[k] = { turn_set: Math.min(100000, Math.max(0, Math.floor(e.turn_set))), source: e.source };
      });
      return out;
    }
    st.slotMeta = slotMetaOf(clientState.slotMeta);
    st.topic_stack = [];
    if (Array.isArray(clientState.topic_stack)) {
      clientState.topic_stack.slice(-4).forEach(function (f) {
        if (!f || typeof f !== 'object' || typeof f.topic !== 'string' || !TOPIC_RE.test(f.topic)) { dropped.push('state:topic-frame'); return; }
        var fr = {
          topic: f.topic,
          turn: (typeof f.turn === 'number' && isFinite(f.turn)) ? Math.min(100000, Math.max(0, Math.floor(f.turn))) : 0,
          category: enumOrNull(f.category, STATE_CATEGORIES, 'frame.category'),
          division: enumOrNull(f.division, ['Mobile', 'FBB', 'FV', 'GEN', 'GF'], 'frame.division'),
          customer_type: enumOrNull(f.customer_type, ['business', 'staff', 'elderly', 'kids'], 'frame.customer_type'),
          payment_type: enumOrNull(f.payment_type, ['card', 'bill', 'corp'], 'frame.payment_type'),
          budgetMax: numOrNull(f.budgetMax, 'frame.budgetMax', 1000000),
          budgetMin: numOrNull(f.budgetMin, 'frame.budgetMin', 1000000),
          budgetSoft: f.budgetSoft == null ? null : !!f.budgetSoft,
          quotaGB: numOrNull(f.quotaGB, 'frame.quotaGB', 100000),
          metric: enumOrNull(f.metric, METRICS, 'frame.metric'),
          system_id: idOrNull(f.system_id, 'frame.system_id'),
          comparison_set: idList(f.comparison_set, 'frame.comparison_set').slice(0, 4),
          referent_ids: idList(f.referent_ids, 'frame.referent_ids').slice(0, 5),
          slotMeta: slotMetaOf(f.slotMeta),
          scenario: null, reco: null
        };
        if (f.scenario && typeof f.scenario === 'object') {
          var acts2 = (Array.isArray(f.scenario.activities) ? f.scenario.activities : []).filter(function (a) { return STATE_ACTIVITIES.indexOf(a) !== -1; }).slice(0, 7);
          var ppl2 = (typeof f.scenario.people === 'number' && isFinite(f.scenario.people)) ? Math.min(20, Math.max(1, Math.round(f.scenario.people))) : null;
          fr.scenario = { activities: acts2, people: ppl2, household: !!f.scenario.household, tv: !!f.scenario.tv };
        }
        if (f.reco && typeof f.reco === 'object') fr.reco = { mode: enumOrNull(f.reco.mode, ['best_fit', 'cheapest', 'highest_capacity', 'best_value', 'within_budget', 'usage_fit', 'alternatives'], 'frame.reco.mode'), pick_id: idOrNull(f.reco.pick_id, 'frame.reco.pick_id'), alternative_ids: idList(f.reco.alternative_ids, 'frame.reco.alternative_ids').slice(0, 3) };
        st.topic_stack.push(fr);
      });
    }
    var recoIn = (clientState.reco && typeof clientState.reco === 'object') ? clientState.reco : null;
    st.reco = recoIn ? {
      mode: enumOrNull(recoIn.mode, ['best_fit', 'cheapest', 'highest_capacity', 'best_value', 'within_budget', 'usage_fit', 'alternatives'], 'reco.mode'),
      pick_id: idOrNull(recoIn.pick_id, 'reco.pick_id'),
      alternative_ids: idList(recoIn.alternative_ids, 'reco.alternative_ids').slice(0, 3)
    } : null;
    return { state: st, dropped: dropped, hash: stateHashOf(st) };
  }

  /* Server-side validation of a client-sent query object: re-derive
     from raw text; accept only enum-checked context inheritance
     (metric/billing the server cannot see in the text). Client
     system_id/product_id/category claims are never trusted.
     Phase ز: an optional client typed state is sanitized and may
     supply the same inheritance slots; any state slot that
     conflicts with an explicit text slot is dropped (signalled),
     and a structurally valid referent claim clears the referent
     ambiguity the context-free server analysis raised. */
  function validateClientQuery(clientQo, rawInput, clientState) {
    var server = analyze(rawInput);
    var san = sanitizeClientState(clientState);
    server.client_state = san.state;
    server.state_hash = san.hash;
    server.state_dropped = san.dropped;
    if (san.state) {
      ['category', 'division', 'payment_type', 'metric', 'system_id'].forEach(function (slot) {
        var textVal = slot === 'metric' ? server.comparison_metric : server[slot];
        if (san.state[slot] && textVal && san.state[slot] !== textVal) {
          server.state_dropped.push('state:conflict:' + slot);
          server.signals.push('state:inherited_dropped:conflict:' + slot);
          san.state[slot] = null;
        }
      });
      if (san.state.referents.length && server.ambiguity.some(function (a) { return a.slot === 'referent'; })) {
        server.ambiguity = server.ambiguity.filter(function (a) { return a.slot !== 'referent'; });
        if (server.action === 'clarify' && !server.ambiguity.length) server.action = 'answer';
        server.referent_count = san.state.referents.length;
        server.signals.push('state:referent_accepted:' + san.state.referents.length);
      }
    }
    if (!clientQo || typeof clientQo !== 'object') return server;
    if (clientQo.version !== VERSION) return server;
    if (typeof clientQo.normalized !== 'string' || clientQo.normalized !== server.normalized) return server;
    var inh = (clientQo.inherited && typeof clientQo.inherited === 'object') ? clientQo.inherited : {};
    var inhMetric = METRICS.indexOf(inh.comparison_metric) !== -1 ? inh.comparison_metric : (san.state ? san.state.metric : null);
    if (!server.comparison_metric && inhMetric) {
      server.inherited.comparison_metric = inhMetric;
      server.comparison_metric = inhMetric;
      if (server.intent === 'general') server.intent = 'recommend';
      server.signals.push('client-inherited:metric=' + inhMetric);
    }
    var inhPayment = ['card', 'bill', 'corp'].indexOf(inh.payment_type) !== -1 ? inh.payment_type : (san.state ? san.state.payment_type : null);
    if (!server.payment_type && inhPayment) {
      server.inherited.payment_type = inhPayment;
      server.signals.push('client-inherited:payment=' + inhPayment);
    }
    return server;
  }

  var api = {
    VERSION: VERSION,
    normalize: normalize,
    tokens: tokens,
    analyze: analyze,
    validateClientQuery: validateClientQuery,
    sanitizeClientState: sanitizeClientState,
    stateHashOf: stateHashOf,
    evaluateConcepts: evaluateConcepts,
    CONCEPT_REGISTRY: CONCEPT_REGISTRY,
    METRICS: METRICS,
    OPERATIONS: OPERATIONS
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WEQueryCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
