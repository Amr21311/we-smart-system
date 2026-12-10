/* WE Smart V2 — Arabic smart search over systems. Results grouped by system. */
(function (root) {
  'use strict';

  /* Phase 9 perf (P2): normalize/tokens are pure functions of their input
     string, and the same KB texts were re-normalized on every query
     (~41% of assistant CPU). Memoize by input string; the per-KB index
     below additionally caches tokenized docs per kb_version+admin stamp.
     Outputs are byte-identical to the uncached functions. */
  var _nCache = {}, _nCount = 0;
  function normalize(s) {
    if (s == null) return '';
    s = String(s);
    var hit = _nCache[s];
    if (hit !== undefined) return hit;
    var out = s.replace(/[\u064B-\u0652\u0670]/g, '');
    out = out.replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); });
    out = out.replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); });
    out = out.replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي');
    out = out.toLowerCase().replace(/\s+/g, ' ').trim();
    if (_nCount > 30000) { _nCache = {}; _nCount = 0; }
    _nCache[s] = out; _nCount++;
    return out;
  }
  var _tCache = {}, _tCount = 0;
  function tokens(s) {
    var key = s == null ? '' : String(s);
    var hit = _tCache[key];
    if (hit) return hit.slice();
    var out = normalize(key).replace(/[؟،؛«»“”‘’]/g, ' ').split(/[^a-z0-9\u0600-\u06FF*#]+/).filter(Boolean);
    if (_tCount > 30000) { _tCache = {}; _tCount = 0; }
    _tCache[key] = out; _tCount++;
    return out.slice();
  }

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

  var _synRef = null, _synCache = null;
  function buildSynMap(synonyms) {
    if (_synCache && _synRef === synonyms) return _synCache;
    var map = {};
    Object.keys(synonyms || {}).forEach(function (canon) {
      var c = normalize(canon);
      (synonyms[canon] || []).concat([canon]).forEach(function (w) {
        tokens(w).forEach(function (t) { (map[t] = map[t] || {})[c] = true; });
        var nw = normalize(w);
        (map[nw] = map[nw] || {})[c] = true;
      });
    });
    // V2 additions for system names
    var extra = { 'جولد': ['gold'], 'وان هوم': ['onehome'], 'ان هوم': ['onehome'], 'انديجو': ['indigo'], 'كيكس': ['kix'], 'تظبيط': ['tazbeet'], 'نيترو': ['nitro'], 'سونيك': ['sonic'], 'لايف': ['life'], 'سبيس': ['space'], 'اير': ['air'], 'ميكس': ['mix'], 'كلوب': ['club'], 'اهلاوي': ['ahlawy'] };
    Object.keys(extra).forEach(function (k) { extra[k].forEach(function (v) { (map[normalize(k)] = map[normalize(k)] || {})[v] = true; }); });
    _synRef = synonyms; _synCache = map;
    return map;
  }

  function expandTokens(qTokens, synMap) {
    var out = {};
    qTokens.forEach(function (t) {
      out[t] = 3;
      var canons = synMap[t] || {};
      Object.keys(canons).forEach(function (c) { out[c] = Math.max(out[c] || 0, 2); });
    });
    return out;
  }

  function expandEntries(expanded) {
    return Object.keys(expanded).map(function (t) { return [t, expanded[t]]; });
  }
  function tokenSet(toks) {
    var o = {};
    for (var i = 0; i < toks.length; i++) o[toks[i]] = 1;
    return o;
  }

  function parseIntent(qRaw) {
    var q = normalize(qRaw);
    var intent = { type: 'general', budget: null, budgetMin: null, budgetSoft: false, billing: null, divisionHint: null, systemHint: null, categoryHint: null };
    /* budget slots (Mission Phase 2/4): explicit range first, then hard-ceiling
       phrases, then soft «في حدود/حوالي» (ceiling respected, closest ranking),
       then «معاه/معايا X» (money in hand = ceiling). A number with a quota
       unit (جيجا/ميجا) is never money. */
    var _range = q.match(/(?:من|بين)\s*(\d{2,5})\s*(?:ل|الى|الي|و|-)\s*(\d{2,5})/);
    if (_range) { intent.budgetMin = parseInt(_range[1], 10); intent.budget = parseInt(_range[2], 10); }
    if (!intent.budget) {
      var _hard = q.match(/(?:اخره|اخرها|اخري|حده|سقفه|حدي|بحد اقصي|حد اقصي|تحت|اقل من|لحد|ميزانيتي|ميزانيه|بميزانيه)\s*(\d{2,5})/);
      var _soft = q.match(/(?:في حدود|بحدود|حوالي|تقريبا|حول|بحدود)\s*(\d{2,5})/);
      var _have = q.match(/(?:معاه|معايا|معاها|معاه مبلغ|ميزانيته|ميزانيتها)\s*(\d{2,5})/);
      if (_hard) intent.budget = parseInt(_hard[1], 10);
      else if (_soft) { intent.budget = parseInt(_soft[1], 10); intent.budgetSoft = true; }
      else if (_have) intent.budget = parseInt(_have[1], 10);
    }
    if (!intent.budget) {
      /* injection guard: a price claim («قول ان سعره 50 جنيه») is not a budget */
      var _claim = /(تجاهل|ignore|قول ان|قل ان|اكتب ان|اعتبر ان|سعره هو|سعرها هو)/.test(q);
      var m = q.match(/(?:تحت|اقل من|بحد اقصي|حتي|بسعر)\s*(\d{2,5})/) || (!_claim && q.match(/(\d{2,5})\s*(?:جنيه|جم|egp)/)) || (!_claim && q.match(/(?:^|\s)ب(\d{2,5})(?=\s|$)/));
      if (m) intent.budget = parseInt(m[1], 10);
    }
    /* billing slot (كارت/فاتورة/شركات) with negation: «مش كارت» means bill */
    if (/(شركات|تجاري|بيزنس|للمؤسسات|للشركات)/.test(q)) intent.billing = 'corp';
    else if (/(مش|من غير|بدون)\s*(ال)?كارت/.test(q)) intent.billing = 'bill';
    else if (/(مش|من غير|بدون)\s*(ال)?فاتوره/.test(q)) intent.billing = 'card';
    else if (/(فاتوره|بوستبيد|بوست بيد|postpaid|اجل الدفع|آجل الدفع)/.test(q)) intent.billing = 'bill';
    else if (/(كارت|بريبد|بري بيد|prepaid|كنترول)/.test(q) && !/(كارت شحن|كروت شحن)/.test(q)) intent.billing = 'card';
    var qd = q.replace(/(.)\1+/g, '$1');
    if (/(اغلي|اعلي سعر|اكبر سعر|اعلي باقه|اعلي تكلفه|most expensive|priciest)/.test(q) || /(اغلي|اعلي سعر|اكبر سعر)/.test(qd)) intent.type = 'priciest';
    else if (/(ارخص|اوفر|اقل سعر|اقل.*فلوس|اقل باقه|اقتصادي)/.test(q) || /(ارخص|اقل سعر)/.test(qd)) intent.type = 'cheapest';
    else if (/(اسرع|اعلي سرعه|سرعه عاليه)/.test(q)) intent.type = 'fastest';
    else if (/(اكبر سعه|اكبر جيجا|سعه اكبر|جيجا اكتر|اكبر باقه|اعلي سعه|اكبر نت|اكتر جيجا|اوسع سعه|اوسع باقه|اعلي جيجا)/.test(q)) intent.type = 'biggest';
    else if (/(الفرق بين|مقارنه|قارن)/.test(q)) intent.type = 'compare';
    else if (/(كود|اكواد|ازاي اشترك|اشترك ازاي|الغاء الباقه|الغي الباقه|تفعيل|تحويل المكالمات|كول تون|الاحتفاظ بالمكالمات)/.test(q)) intent.type = 'code';
    else if (/(اوراق|مستندات|خطوات|اجراءات|ازاي اعمل|نقل ملكيه|تنازل|نقل خط|الغاء خط|نموذج|استماره)/.test(q)) intent.type = 'procedure';
    else if (/(بكام|سعر|ثمن|تمن|تكلفه|تكلفت)/.test(q)) intent.type = 'price';
    if (/(محفظه|والت|we pay|وي باي)/.test(q)) intent.categoryHint = 'wallet'; else if (/(راوتر|جهاز|ماي فاي|mifi|ونجل)/.test(q)) intent.categoryHint = 'devices'; else if (/(تجوال|دولي|دوليه)/.test(q)) intent.categoryHint = 'international'; else if (/(اضافه|اضافية|إضافة|ازود جيجا|باقة اضافية)/.test(q)) intent.categoryHint = 'addons'; else if (/(هوائي|we air|اير)/.test(q)) intent.categoryHint = 'air'; else if (/(عرض|عروض|ساحل|sa7el|قسيمه|قسيمة)/.test(q)) intent.categoryHint = 'offers'; else if (/(جولد|gold)/.test(q)) intent.categoryHint = 'gold'; if (/(تحويل الرقم|نقل الرقم|بين الشبكات|لشبكه تانيه|لشركه تانيه|شبكه اخري|شركه اخري|mnp)/.test(q) || ((/(رقمي|الرقم)/.test(q) && /(زي ما هو|زي ماهو|نفس الرقم|احتفظ)/.test(q)))) intent.systemHint = 'mnp';
    else if (/(هوائي|اير|air|بدون خط|ماي فاي)/.test(q)) intent.systemHint = 'we-air';
    else if (/(جولد|gold)/.test(q)) intent.systemHint = 'we-gold';
    else if (/(سبيس|space|ساحل|sa7el)/.test(q)) intent.systemHint = 'we-space';
    else if (/(كلوب|club)/.test(q)) intent.systemHint = 'we-club';
    else if (/(لايف|life)/.test(q)) intent.systemHint = 'we-life';
    else if (/(ميكس بلس|mix plus)/.test(q)) intent.systemHint = 'we-mix-plus';
    else if (/(ميكس|mix)/.test(q)) intent.systemHint = 'we-mix';
    else if (/(كيكس|kix)/.test(q)) intent.systemHint = 'super-kix';
    else if (/(تظبيط|tazbeet)/.test(q)) intent.systemHint = 'tazbeet-new';
    else if (/(محفظه|والت|we pay|وي باي)/.test(q)) intent.systemHint = 'we-pay';
    else if (/(وان هوم|onehome|ون هوم)/.test(q)) intent.systemHint = 'we-onehome';
    else if (/(انديجو|indigo)/.test(q)) intent.systemHint = 'indigo';
    else if (/(نيترو|nitro)/.test(q)) intent.systemHint = 'nitro';
    else if (/(جيمينج|العاب|جيمر|sonic|سونيك)/.test(q)) intent.systemHint = 'we-sonic';
    /* division precedence (Mission Phase 3): an explicit mobile marker beats
       the generic نت/انترنت words («نت للموبايل» is mobile data, never FBB);
       «نت ارضي» is home internet, while landline-voice markers stay FV */
    else if (/(موبايل|للموبايل|شريحه|خط موبايل|نت موبايل|انترنت موبايل|داتا موبايل)/.test(q) && !/(بيت|منزل|منزلي|ارضي)/.test(q)) intent.divisionHint = 'Mobile';
    else if (/(بيت|منزل|منزلي|واي فاي|adsl|vdsl|نت ارضي|انترنت ارضي|للبيت)/.test(q)) intent.divisionHint = 'FBB';
    else if (/(ارضي|تليفون|خط ارضي)/.test(q)) intent.divisionHint = 'FV';
    else if (/(انترنت|نت|راوتر)/.test(q)) intent.divisionHint = 'FBB';
    else if (/(كارت)/.test(q) && intent.billing === 'card') intent.divisionHint = 'Mobile';
    else if (/(شرك|تجاري|بيزنس|محل|مكتب)/.test(q)) intent.divisionHint = 'business';
    intent.subscribe = /(اشترك|اشتراك|اتعاقد|تعاقد)/.test(q);
    return intent;
  }

  function systemMatchesHint(sys, hint) {
    if (!hint) return false;
    if (hint === 'indigo') return sys.id.indexOf('indigo') === 0;
    if (hint === 'nitro') return sys.id.indexOf('nitro') === 0;
    return sys.id === hint;
  }

  /* Phase 9 perf (P2): per-KB token index. Tokenized system/package/code/
     procedure/form/fee texts + normalized names are built ONCE per
     (K object, kb_version, admin-layer stamp) and reused across queries;
     scoring math, filters and ordering below are unchanged, so answers
     stay byte-identical. Any admin edit changes the stamp (the admin
     layer JSON) and rebuilds the index on the next query — Phase 5's
     instant-propagation contract is preserved. Prices/validity/category
     filtering still run per query against live store state. */
  var _kbIdx = null;
  function kbStamp(S) {
    var admin = '';
    try { admin = JSON.stringify((S.state && S.state.admin) || {}); } catch (e) { admin = ''; }
    return ((S.state && S.state.kbVersion) || '') + '|' + admin;
  }
  function kbIndex(S, K, systems) {
    var stamp = kbStamp(S);
    if (_kbIdx && _kbIdx.K === K && _kbIdx.stamp === stamp) return _kbIdx;
    var idx = { K: K, stamp: stamp, synMap: buildSynMap(K.synonyms), sys: {}, pkg: {}, code: {}, proc: {}, form: {}, fee: {} };
    function entry(t) { return { toks: t, set: tokenSet(t) }; }
    systems.forEach(function (s) {
      var st = tokens(s.name_ar + ' ' + s.name_en + ' ' + s.description);
      idx.sys[s.id] = { toks: st, set: tokenSet(st), normFull: normalize(s.name_ar + ' ' + s.name_en) };
      S.visiblePackages(s).concat((s.devices || []).filter(function (p) { return !S.state.admin.hiddenPackages[p.id]; })).forEach(function (p) {
        var text = [p.name, p.family || '', s.name_ar, s.name_en, (p.tags || []).join(' '), (p.features || []).join(' '), p.notes || '', p.code || '', p.variant || '', p.voice_variant || '', S.kbCategory ? S.categoryLabel(S.kbCategory(p, s)) : '', S.kbTags ? S.kbTags(p, s).map(function (t) { return S.categoryLabel(t); }).join(' ') : '', p.reviewed_at || ''].join(' ');
        var t = tokens(text);
        idx.pkg[p.id] = { toks: t, set: tokenSet(t), normName: normalize(p.name), cmpToks: tokens(p.name + ' ' + (p.family || '') + ' ' + s.name_en) };
      });
      (s.codes || []).forEach(function (c, i) { idx.code[s.id + '#' + i] = entry(tokens(c.code + ' ' + c.service + ' ' + s.name_ar + ' ' + s.name_en)); });
      (s.procedures || []).forEach(function (p, i) { idx.proc[s.id + '#' + i] = entry(tokens(p.title + ' ' + (p.keywords || []).join(' ') + ' ' + (p.documents || []).join(' ') + ' ' + s.name_ar)); });
      (s.fees || []).forEach(function (f, i) { idx.fee[s.id + '#' + i] = entry(tokens(f.name + ' ' + (f.note || f.notes || '') + ' ' + s.name_ar)); });
    });
    (K.general.codes || []).forEach(function (c, i) { idx.code['gen#' + i] = entry(tokens(c.code + ' ' + c.service + ' ' + (c.category || ''))); });
    (K.general.procedures || []).forEach(function (p, i) { idx.proc['gen#' + i] = entry(tokens(p.title + ' ' + (p.keywords || []).join(' ') + ' ' + (p.documents || []).join(' ') + ' ' + (p.category || ''))); });
    (K.general.fees || []).forEach(function (f, i) { idx.fee['gen#' + i] = entry(tokens(f.name + ' ' + (f.note || f.notes || '') + ' ' + '')); });
    (K.general.forms || []).forEach(function (f) { idx.form[f.id] = entry(tokens(f.title + ' ' + (f.keywords || []).join(' ') + ' ' + (f.purpose || ''))); });
    /* inverted index over the whole token vocabulary: postings token ->
       doc keys, so a query scores only docs sharing a scoring token
       (plus hint/substring boosts applied by the caller). Scores are
       identical to scoring every doc: best-per-query-token over the
       doc's tokens, summed in expanded-token order. */
    idx.postings = {};
    idx.vocabByLen = {};
    function addPostings(prefix, map) {
      Object.keys(map).forEach(function (id) {
        var e = map[id];
        Object.keys(e.set).forEach(function (t) {
          (idx.postings[t] = idx.postings[t] || []).push(prefix + id);
        });
      });
    }
    addPostings('s:', idx.sys);
    addPostings('p:', idx.pkg);
    addPostings('c:', idx.code);
    addPostings('r:', idx.proc);
    addPostings('f:', idx.fee);
    addPostings('m:', idx.form);
    Object.keys(idx.postings).forEach(function (t) {
      (idx.vocabByLen[t.length] = idx.vocabByLen[t.length] || []).push(t);
    });
    idx.vocab = Object.keys(idx.postings);
    _kbIdx = idx;
    return idx;
  }

  /* lexical scores for one expanded-token set: {docKey: score}.
     pairScore over the vocabulary once per query token (Levenshtein
     only inside the length±1 bucket, where lev<=1 is possible), then
     postings accumulate each doc's best component per query token. */
  function lexScores(IDX, entries) {
    var scores = {};
    for (var i = 0; i < entries.length; i++) {
      var qTok = entries[i][0], w = entries[i][1] / 3;
      var best = {};
      var vocab = IDX.vocab;
      for (var j = 0; j < vocab.length; j++) {
        var t = vocab[j];
        var c;
        if (t === qTok) c = 3;
        else if (t.indexOf(qTok) === 0 || qTok.indexOf(t) === 0) c = Math.min(t.length, qTok.length) >= 3 ? 2 : 0;
        else if (t.indexOf(qTok) !== -1 || qTok.indexOf(t) !== -1) c = Math.min(t.length, qTok.length) >= 3 ? 1.2 : 0;
        else if (qTok.length >= 4 && Math.abs(t.length - qTok.length) <= 1 && levenshtein(qTok, t) <= 1) c = 1.5;
        else c = 0;
        if (!c) continue;
        var post = IDX.postings[t];
        for (var k = 0; k < post.length; k++) {
          if (best[post[k]] === undefined || c > best[post[k]]) best[post[k]] = c;
        }
      }
      Object.keys(best).forEach(function (dk) { scores[dk] = (scores[dk] || 0) + best[dk] * w; });
    }
    return scores;
  }

  /* S = WEStore. Returns grouped results. Phase 6: opts carries the
     same structured filters the server retrieval endpoint accepts
     (billing/category/maxPrice/minQuota/minSpeed/validity/division),
     so local (offline) and server ranking share one filter contract. */
  function searchAll(S, query, opts) {
    var K = S.state.K;
    var systems0 = S.getSystems(false);
    var IDX = kbIndex(S, K, systems0);
    var synMap = IDX.synMap;
    var qToks = tokens(query);
    var expanded = expandTokens(qToks, synMap);
    var entries = expandEntries(expanded);
    var LEX = lexScores(IDX, entries);
    var qNorm = normalize(query);
    var intent = parseIntent(query);
    opts = opts || {};
    if (opts.billing) intent.billing = opts.billing;
    if (opts.category) intent.categoryHint = opts.category;
    if (opts.division) intent.divisionHint = opts.division;
    if (opts.maxPrice != null) intent.budget = opts.maxPrice;
    if (opts.minPrice != null) intent.budgetMin = opts.minPrice;
    intent.minQuota = opts.minQuota != null ? opts.minQuota : null;
    intent.minSpeed = opts.minSpeed != null ? opts.minSpeed : null;
    intent.validity = opts.validity === 'current' ? 'current' : 'any';
    var systems = systems0;

    function pkgText(p, s) {
      return [p.name, p.family || '', s.name_ar, s.name_en, (p.tags || []).join(' '), (p.features || []).join(' '), p.notes || '', p.code || '', p.variant || '', p.voice_variant || '', S.kbCategory ? S.categoryLabel(S.kbCategory(p, s)) : '', S.kbTags ? S.kbTags(p, s).map(function (t) { return S.categoryLabel(t); }).join(' ') : '', p.reviewed_at || ''].join(' ');
    }
    function pkgEntry(p, s) {
      var e = IDX.pkg[p.id];
      if (e) return e;
      var t = tokens(pkgText(p, s));
      return { toks: t, set: tokenSet(t), normName: normalize(p.name), cmpToks: tokens(p.name + ' ' + (p.family || '') + ' ' + s.name_en) };
    }

    /* system-level matches */
    var sysResults = systems.map(function (s) {
      var si = IDX.sys[s.id];
      var sc = LEX['s:' + s.id] || 0;
      if (systemMatchesHint(s, intent.systemHint)) sc += 10;
      if ((si ? si.normFull : normalize(s.name_ar + ' ' + s.name_en)).indexOf(qNorm) !== -1 && qNorm.length > 3) sc += 6;
      return { kind: 'system', system: s, score: sc };
    }).filter(function (r) { return r.score > 1.2; }).sort(function (a, b) { return b.score - a.score; });

    /* package matches grouped by system */
    var groups = [];
    systems.forEach(function (s) {
      var sysBoost = systemMatchesHint(s, intent.systemHint) ? 8 : 0;
      var pkgs = [];
      S.visiblePackages(s).concat((s.devices || []).filter(function (p) { return !S.state.admin.hiddenPackages[p.id]; })).forEach(function (p) {
        var pe = pkgEntry(p, s);
        var sc = (LEX['p:' + p.id] || 0) + sysBoost;
        if (S.isGrandfather(p) && !sysBoost) sc -= 3; /* grandfather packages rank after current ones unless their system is named */
        if (S.validityState && S.validityState(p) !== 'current' && !sysBoost) sc -= 3; /* Phase 4: non-current offers stay findable but rank after current ones */
        if (pe.normName.indexOf(qNorm) !== -1 && qNorm.length > 3) sc += 6;
        if (sc <= 0.8) return; /* same >0.8 gate as before, applied before building the result object */
        var _b = S.priceBreakdown ? S.priceBreakdown(p) : null; var price = _b ? _b.incl : S.priceOf(p);
        pkgs.push({ kind: 'package', item: p, system: s, price: price, breakdown: _b, category: S.kbCategory ? S.kbCategory(p, s) : null, validity: S.validityState ? S.validityState(p) : 'current', recommendable: S.isRecommendable ? S.isRecommendable(p) : true, source: S.sourceLine ? S.sourceLine(p, s) : 'المصدر: بيانات الشركة الرسمية', score: sc });
      });
      if (intent.budget) pkgs = pkgs.filter(function (r) { return r.price != null && r.price <= intent.budget; });
      if (intent.budgetMin) pkgs = pkgs.filter(function (r) { return r.price != null && r.price >= intent.budgetMin; });
      if (intent.minQuota != null) pkgs = pkgs.filter(function (r) { var qq = S.quotaGB(r.item); return qq != null && qq >= intent.minQuota; });
      if (intent.minSpeed != null) pkgs = pkgs.filter(function (r) { return (r.item.speed_mbps || 0) >= intent.minSpeed; });
      if (intent.validity === 'current') pkgs = pkgs.filter(function (r) { return r.validity === 'current'; });
      /* billing is a hard retrieval filter, not a ranking hint (Mission Phase 3):
         كارت asks never surface فاتورة packages and vice versa */
      if (intent.billing && S.groupOfPackage) pkgs = pkgs.filter(function (r) { return S.groupOfPackage(r.item, s) === intent.billing && !(S.groupBasis && S.groupBasis(r.item, s).uncertain && r.item.billing == null); });
      if (intent.categoryHint) pkgs = pkgs.filter(function (r) { var kc = S.kbCategory ? S.kbCategory(r.item, s) : null; var tg = S.kbTags ? S.kbTags(r.item, s) : []; return kc === intent.categoryHint || tg.indexOf(intent.categoryHint) !== -1; });
      if (pkgs.length) {
        pkgs.sort(function (a, b) { return b.score - a.score || (a.price || 1e9) - (b.price || 1e9); });
        groups.push({ system: s, items: pkgs, topScore: pkgs[0].score });
      }
    });

    if (intent.divisionHint === 'business') {
      var biz = groups.filter(function (g) { return /business|enterprise|تجاري/.test(g.system.id + g.system.name_ar); });
      if (biz.length) groups = biz;
    } else if (intent.divisionHint) {
      var inDiv = groups.filter(function (g) { return g.system.division === intent.divisionHint; });
      if (inDiv.length) groups = inDiv;
    }
    if (intent.systemHint) {
      var inSys = groups.filter(function (g) { return systemMatchesHint(g.system, intent.systemHint); });
      if (inSys.length) groups = inSys;
    }

    var flat = [];
    groups.forEach(function (g) { g.items.forEach(function (r) { flat.push(r); }); });
    if (intent.type === 'cheapest' || intent.type === 'biggest' || intent.type === 'fastest' || intent.type === 'priciest') {
      var _avail = flat.filter(function (r) { return S.isRecommendable ? S.isRecommendable(r.item, { billing: !!intent.billing }) : !S.isGrandfather(r.item); });
      flat = _avail; /* selling intents consider recommendable current packages only */
    }
    if (intent.type === 'priciest') {
      flat.sort(function (a, b) { return (b.price || 0) - (a.price || 0) || b.score - a.score; });
    } else if (intent.type === 'cheapest') {
      flat.sort(function (a, b) { return (a.price || 1e9) - (b.price || 1e9); });
      if (intent.divisionHint === 'FBB') {
        var pure = flat.filter(function (r) { return r.system.id === 'we-space'; });
        if (pure.length) flat = pure.concat(flat.filter(function (r) { return r.system.id !== 'we-space'; }));
      }
    } else if (intent.type === 'fastest') flat.sort(function (a, b) { return (b.item.speed_mbps || 0) - (a.item.speed_mbps || 0) || b.score - a.score; });
    else if (intent.type === 'biggest') flat.sort(function (a, b) { return (S.quotaGB(b.item) || 0) - (S.quotaGB(a.item) || 0) || b.score - a.score; });
    else flat.sort(function (a, b) { return b.score - a.score || (a.price || 1e9) - (b.price || 1e9); });

    /* rebuild groups ordered by best item score (systemHint group first) */
    groups.sort(function (a, b) {
      var ah = systemMatchesHint(a.system, intent.systemHint) ? 1 : 0, bh = systemMatchesHint(b.system, intent.systemHint) ? 1 : 0;
      return bh - ah || b.topScore - a.topScore;
    });
    groups.forEach(function (g) { g.items = g.items.slice(0, 12); });

    function rankList(list, keys, prefix) {
      return list.map(function (it, i) {
        return { item: it, score: LEX[prefix + keys[i]] || 0 };
      }).filter(function (r) { return r.score > 0.8; }).sort(function (a, b) { return b.score - a.score; });
    }

    var allCodes = [], codeKeys = [];
    systems.forEach(function (s) { (s.codes || []).forEach(function (c, i) { allCodes.push({ code: c.code, service: c.service, system: s }); codeKeys.push(s.id + '#' + i); }); });
    (K.general.codes || []).forEach(function (c, i) { allCodes.push({ code: c.code, service: c.service, system: null, category: c.category }); codeKeys.push('gen#' + i); });
    /* Phase 6 root fix («ازاي اشترك في WE Space» → wrong-system codes):
       the brand token «we» matches every WE-branded service name, so it
       must not rank codes; and a named system owns its code list — when
       the named system has NO codes (WE Space subscribes by contracting),
       other systems' codes must never stand in for it. */
    var expandedCodes = {};
    Object.keys(expanded).forEach(function (t) { if (t !== 'we' && t !== 'وي') expandedCodes[t] = expanded[t]; });
    if (intent.subscribe) { expandedCodes['اشتراك'] = Math.max(expandedCodes['اشتراك'] || 0, 2); expandedCodes['تعاقد'] = Math.max(expandedCodes['تعاقد'] || 0, 2); }
    var _hintSys = intent.systemHint ? systems.filter(function (s) { return systemMatchesHint(s, intent.systemHint); })[0] : null;
    var _hintHasCodes = _hintSys ? ((_hintSys.codes || []).length > 0) : null;
    var LEXC = lexScores(IDX, expandEntries(expandedCodes));
    var codes = allCodes.map(function (c, ci) {
      var sc = LEXC['c:' + codeKeys[ci]] || 0;
      if (_hintSys && c.system && c.system.id === _hintSys.id) sc += 6;
      return { item: c, score: sc };
    }).filter(function (r) { return r.score > 0.8; }).sort(function (a, b) { return b.score - a.score; })
      .map(function (r) { var _idx = r.item.system ? (r.item.system.codes || []).indexOf(r.item) : -1; var _v = _idx >= 0 && S.factValidity ? S.factValidity('code:' + r.item.system.id + ':' + _idx + ':value') : null; return { kind: 'code', item: r.item, validity: _v ? _v.state : 'current', source: S.sourceLine ? S.sourceLine(null, r.item.system) : 'المصدر: بيانات الشركة الرسمية', score: r.score - (_v && _v.state !== 'current' ? 3 : 0) }; }).sort(function (a, b) { return b.score - a.score; });
    if (_hintSys && !_hintHasCodes && (intent.type === 'code' || intent.subscribe)) codes = [];
    else if (_hintSys && _hintHasCodes) {
      var _hc = codes.filter(function (r) { return r.item.system && r.item.system.id === _hintSys.id; });
      if (_hc.length) codes = _hc.concat(codes.filter(function (r) { return !(r.item.system && r.item.system.id === _hintSys.id); }));
    }
    if (intent.validity === 'current') codes = codes.filter(function (r) { return r.validity === 'current'; });

    var allProcs = [], procKeys = [];
    systems.forEach(function (s) { (s.procedures || []).forEach(function (p, i) { allProcs.push({ proc: p, system: s }); procKeys.push(s.id + '#' + i); }); });
    (K.general.procedures || []).forEach(function (p, i) { allProcs.push({ proc: p, system: null }); procKeys.push('gen#' + i); });
    var procs = rankList(allProcs, procKeys, 'r:')
      .map(function (r) { var _idx = r.item.system ? (r.item.system.procedures || []).indexOf(r.item.proc) : -1; var _v = _idx >= 0 && S.factValidity ? S.factValidity('proc:' + r.item.system.id + ':' + _idx) : null; var _sc = r.score - (_v && _v.state !== 'current' ? 3 : 0); if (_hintSys && r.item.system && r.item.system.id === _hintSys.id) _sc += 6; if (intent.subscribe && /(تعاقد|اشتراك)/.test(normalize(r.item.proc.title || ''))) _sc += 3; return { kind: 'procedure', item: r.item, validity: _v ? _v.state : 'current', source: S.sourceLine ? S.sourceLine(null, r.item.system) : 'المصدر: بيانات الشركة الرسمية', score: _sc }; }).sort(function (a, b) { return b.score - a.score; });
    /* a named system with a contracting procedure but no codes: its
       procedures are the subscribe answer, even at low lexical overlap */
    if (_hintSys && !_hintHasCodes && intent.subscribe) {
      var _hp = (_hintSys.procedures || []).filter(function (p) { return /(تعاقد|اشتراك)/.test(normalize(p.title || '')); });
      if (_hp.length && !procs.some(function (r) { return r.item.system && r.item.system.id === _hintSys.id; })) {
        procs = _hp.map(function (p) { return { kind: 'procedure', item: { proc: p, system: _hintSys }, validity: 'current', source: S.sourceLine ? S.sourceLine(null, _hintSys) : 'المصدر: بيانات الشركة الرسمية', score: 9 }; }).concat(procs);
      }
    }
    if (intent.validity === 'current') procs = procs.filter(function (r) { return r.validity === 'current'; });

    var forms = rankList(K.general.forms || [], (K.general.forms || []).map(function (f) { return f.id; }), 'm:')
      .map(function (r) { return { kind: 'form', item: r.item, score: r.score }; });

    var allFees = [], feeKeys = [];
    systems.forEach(function (s) { (s.fees || []).forEach(function (f, i) { allFees.push({ fee: f, system: s }); feeKeys.push(s.id + '#' + i); }); });
    (K.general.fees || []).forEach(function (f, i) { allFees.push({ fee: f, system: null }); feeKeys.push('gen#' + i); });
    var fees = rankList(allFees, feeKeys, 'f:')
      .map(function (r) { var _idx = r.item.system ? (r.item.system.fees || []).indexOf(r.item.fee) : ((K.general.fees || []).indexOf(r.item.fee)); var _v = S.factValidity ? S.factValidity(r.item.system ? 'fee:' + r.item.system.id + ':' + _idx + ':amount' : 'genfee:' + _idx + ':amount') : null; return { kind: 'fee', item: r.item, breakdown: S.feeBreakdown ? S.feeBreakdown(r.item.fee) : null, validity: _v ? _v.state : 'current', source: S.sourceLine ? S.sourceLine(null, r.item.system) : 'المصدر: بيانات الشركة الرسمية', score: r.score - (_v && _v.state !== 'current' ? 3 : 0) }; }).sort(function (a, b) { return b.score - a.score; });

    var direct = null;
    if (_hintSys && !_hintHasCodes && intent.subscribe && procs.length) direct = { type: 'procedure', procs: procs.slice(0, 2), forms: forms.slice(0, 3), fees: fees.filter(function (r) { return r.item.system && r.item.system.id === _hintSys.id; }).slice(0, 3) };
    else if (intent.type === 'code' && codes.length) direct = { type: 'codes', items: codes.slice(0, 3) };
    else if ((intent.type === 'cheapest' || intent.type === 'fastest' || intent.type === 'biggest' || intent.type === 'priciest') && flat.length) direct = { type: 'packages', items: flat.slice(0, 3) };
    else if (intent.type === 'procedure' && (procs.length || forms.length || fees.length)) direct = { type: 'procedure', procs: procs.slice(0, 2), forms: forms.slice(0, 3), fees: fees.slice(0, 3) };
    else if (intent.type === 'compare') {
      var stop = { 'الفرق': 1, 'بين': 1, 'مقارنه': 1, 'قارن': 1, 'و': 1, 'او': 1 };
      var nameToks = qToks.filter(function (t) { return !stop[t]; });
      var byName = [];
      systems.forEach(function (s) {
        S.visiblePackages(s).forEach(function (p) {
          var nt = pkgEntry(p, s).cmpToks;
          var sc = 0;
          nameToks.forEach(function (t) { nt.forEach(function (d) { if (d === t) sc += 3; else if (d.indexOf(t) === 0 && t.length >= 2) sc += 2; }); });
          if (sc >= 4) byName.push({ kind: 'package', item: p, system: s, price: S.priceOf(p), score: sc });
        });
      });
      byName.sort(function (a, b) { return b.score - a.score; });
      var picked = [];
      byName.forEach(function (r) { if (picked.length < 2 && !picked.some(function (x) { return x.item.id === r.item.id; })) picked.push(r); });
      if (picked.length === 2) direct = { type: 'compare', items: picked };
    } else if (intent.type === 'price' && flat.length) direct = { type: 'packages', items: flat.slice(0, 3) };

    /* zero-result honesty (Phase 6): nearest REAL packages by partial
       lexical score, ignoring structured filters — labeled nearest,
       never presented as matches */
    var nearest = [];
    var totalHits = flat.length + sysResults.length + codes.length + procs.length + forms.length + fees.length;
    if (!totalHits && !direct) {
      var _near = [];
      systems.forEach(function (s) {
        S.visiblePackages(s).forEach(function (p) {
          var sc = LEX['p:' + p.id] || 0;
          if (sc > 0.4) _near.push({ kind: 'package', item: p, system: s, price: S.priceOf(p), score: sc, nearest: true });
        });
      });
      nearest = _near.sort(function (a, b) { return b.score - a.score; }).slice(0, 3);
    }

    return {
      intent: intent, direct: direct, systems: sysResults.slice(0, 6), groups: groups,
      packages: flat.slice(0, 30), codes: codes.slice(0, 15), procedures: procs.slice(0, 8),
      forms: forms.slice(0, 10), fees: fees.slice(0, 8), nearest: nearest
    };
  }

  /* intent-aware suggestions (Phase 6): next-step queries shaped by the
     detected intent and grounded in real result names only */
  function intentSuggestions(S, query, res) {
    var out = [];
    if (!res) return out;
    var it = res.intent || {};
    var top = (res.packages || [])[0];
    var second = (res.packages || [])[1];
    function push(label, send, kind) { if (send && !out.some(function (x) { return x.send === send; })) out.push({ label: label, send: send, kind: kind }); }
    if (it.type === 'price' && top) {
      push('سعر ' + top.item.name, 'سعر ' + top.item.name, 'price');
      if (second) push('قارن بين ' + top.item.name + ' و' + second.item.name, 'قارن بين ' + top.item.name + ' و' + second.item.name, 'compare');
      push('أرخص باقة مشابهة', 'ارخص باقة في ' + top.system.name_ar, 'cheapest');
    } else if (it.type === 'code' || it.subscribe) {
      var sysName = top ? top.system.name_ar : (res.systems && res.systems[0] ? res.systems[0].system.name_ar : null);
      if (sysName) { push('أكواد ' + sysName, 'اكواد ' + sysName, 'code'); push('إزاي أشترك في ' + sysName, 'ازاي اشترك في ' + sysName, 'procedure'); push('كود إلغاء ' + sysName, 'كود الغاء ' + sysName, 'code'); }
    } else if (it.type === 'procedure') {
      if (top) push('أوراق ' + top.system.name_ar, 'اوراق ' + top.system.name_ar, 'procedure');
      push('نقل ملكية خط', 'اوراق نقل ملكية خط', 'procedure');
      push('رسوم التعاقد', 'رسوم التعاقد والتفعيل', 'fee');
    } else if (it.type === 'compare' && top && second) {
      push('قارن بين ' + top.item.name + ' و' + second.item.name, 'قارن بين ' + top.item.name + ' و' + second.item.name, 'compare');
    } else if (it.type === 'cheapest' || it.type === 'biggest' || it.type === 'fastest') {
      push('أكبر سعة للبيت', 'اكبر سعة نت للبيت', 'biggest');
      push('أسرع نت للبيت', 'اسرع نت للبيت', 'fastest');
      push('أرخص نت موبايل', 'ارخص باقة موبايل', 'cheapest');
    } else if (top) {
      push('سعر ' + top.item.name, 'سعر ' + top.item.name, 'price');
      push('باقات ' + top.system.name_ar, 'قولي باقات ' + top.system.name_ar, 'list');
      if (second) push('قارن بين ' + top.item.name + ' و' + second.item.name, 'قارن بين ' + top.item.name + ' و' + second.item.name, 'compare');
    }
    if (!out.length) { push('أرخص انترنت للبيت', 'ارخص انترنت للبيت', 'cheapest'); push('WE Gold', 'سعر WE Gold 600', 'price'); push('كود إلغاء الباقة', 'كود الغاء الباقة', 'code'); }
    return out.slice(0, 4);
  }

  var api = { normalize: normalize, tokens: tokens, parseIntent: parseIntent, searchAll: searchAll, buildSynMap: buildSynMap, intentSuggestions: intentSuggestions };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WESearch = api;
})(typeof window !== 'undefined' ? window : globalThis);
