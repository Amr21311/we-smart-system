/* WE Sales Hub — server-side numeric grounding guard (Phase 3b).
   Port of the browser guard (vercel-site/js/chat.js verifyReply/canonNum/numsIn)
   so /api/chat rejects ungrounded Gemini numbers before they leave the server
   (defense in depth — the browser guard still runs too). Kept in parity by
   tests/guard-test.js. */
'use strict';

function canonNum(s) {
  var n = String(s).replace(/[٠-٩]/g, function (c) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(c); }).replace(/٫/g, '.').replace(/٬/g, '').replace(/,/g, '');
  var v = parseFloat(n);
  return isNaN(v) ? n : String(v); /* trailing zeros collapse: 1,200.00 -> 1200 */
}
function numsIn(text) {
  var out = [];
  /* Arabic decimal separator ٫ (U+066B) must parse as ONE decimal —
     «375٫93» split into 375+93 evaded the staff binding live
     (2026-12-11 Q5 disclosure leak). Parity with chat.js numsIn. */
  var norm = String(text || '').replace(/[٠-٩]/g, function (c) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(c); }).replace(/٫/g, '.').replace(/٬/g, '').replace(/,/g, '');
  var re = /\d+(?:\.\d+)?/g, m;
  while ((m = re.exec(norm)) !== null) out.push({ raw: m[0], canon: canonNum(m[0]), index: m.index, after: norm.slice(m.index + m[0].length, m.index + m[0].length + 14), before: norm.slice(Math.max(0, m.index - 14), m.index) });
  return out;
}
/* opts.entityOnly: skip the global ground check (search mode — web-sourced
   numbers are legitimate) but keep the sentence-bound entity check so a WE
   package can never be given another package's number. */
function verifyReply(text, groundText, opts) {
  var entityOnly = !!(opts && opts.entityOnly);
  var ground = {};
  /* price-grounded numbers (parity with chat.js verifyReply): a
     decimal money claim must trace to a ground price (decimal form
     or money-adjacent), never to a package-name tier token
     («دويتو 299» → «299.00 ج/شهر» rejected; price is 263.02). */
  var groundPrice = {};
  numsIn(groundText).forEach(function (g) {
    ground[g.canon] = 1;
    if (g.raw.indexOf('.') !== -1 || /(جنيه|ج\/)/.test(g.after)) groundPrice[g.canon] = 1;
  });
  /* Cross-tier binding (feat f2f17a5, mirrored from chat.js verifyReply):
     numeric tier tokens in a package name (140 vs 250) stay distinct, and a
     «باقات <نظام>: أ = …؛ ب = …» list line binds each segment's numbers to
     that segment's package only — a sibling tier's price can never pass as
     this tier's. */
  var GENERIC = { 'باقة': 1, 'باقه': 1, 'نظام': 1, 'السعر': 1, 'شامل': 1, 'الضريبة': 1, 'الضريبه': 1, 'جنيه': 1, 'السعة': 1, 'السعه': 1, 'السرعة': 1, 'السرعه': 1, 'أول': 1, 'اول': 1, 'فاتورة': 1, 'فاتوره': 1, 'جيجا': 1, 'ميجا': 1, 'دقيقة': 1, 'دقيقه': 1, 'سعرها': 1, 'مصادر': 1, 'البيانات': 1, 'معلومة': 1, 'استخدام': 1, 'المصدر': 1, 'we': 1, 'gb': 1, 'mb': 1 };
  var entities = []; /* {tokens:[...], numTokens:[...], nums:{canon:1}} */
  function pushEntity(name, segText) {
    var ln = numsIn(segText); if (!ln.length) return;
    var cleanName = String(name || '').trim();
    if (!cleanName || /^(مصادر البيانات|معلومة استخدام|الخطوات|عبارات جاهزة|تجنب|المصدر)$/.test(cleanName)) return;
    var tokens = cleanName.toLowerCase().split(/[^a-z\u0600-\u06FF]+/).filter(function (w) { return w.length >= 3 && !GENERIC[w]; });
    if (!tokens.length) return;
    var numTokens = [], ntSeen = {};
    numsIn(cleanName).forEach(function (g) { if (!ntSeen[g.canon]) { ntSeen[g.canon] = 1; numTokens.push(g.canon); } });
    var nums = {}; ln.forEach(function (g) { nums[g.canon] = 1; });
    entities.push({ tokens: tokens, numTokens: numTokens, nums: nums });
  }
  String(groundText || '').split('\n').forEach(function (line) {
    var listMatch = line.match(/^\s*باقات\s+[^:]+:\s*(.+)$/);
    if (listMatch) {
      listMatch[1].split(/[؛;]/).forEach(function (seg) {
        var sm = seg.match(/^\s*([^=]+?)\s*=\s*(.+)$/);
        if (sm) pushEntity(sm[1], seg);
      });
      return;
    }
    var m = line.match(/باقة:\s*([^|]+)/) || line.match(/^\s*([^:=|]{3,40})[:=]/);
    if (m) pushEntity(m[1], line);
  });
  /* Gold staff-price binding (2026-12-10 Q9 defect): the staff-50% price is
     a TABLE value (452.41), never a computed half of the incl. price
     (375.93). Any money number in a staff-discount sentence must appear
     in a ground segment that itself carries the staff price — a model-
     computed 50% is rejected even if it coincidentally appears elsewhere
     in the ground text. */
  var staffCtxNums = {};
  String(groundText || '').split('\n').forEach(function (line) {
    if (line.indexOf('خصم الموظفين') !== -1) numsIn(line).forEach(function (g) { staffCtxNums[g.canon] = 1; });
  });
  var sentences = String(text || '').split(/\n|(?<=[.!؟])\s+/);
  for (var si = 0; si < sentences.length; si++) {
    var sent = sentences[si];
    var sentNums = numsIn(sent);
    if (!sentNums.length) continue;
    var sentLow = sent.toLowerCase();
    var mentions = [];
    entities.forEach(function (e, ei) {
      e.tokens.forEach(function (tok) {
        var at = sentLow.indexOf(tok);
        while (at !== -1) { mentions.push({ at: at, ei: ei }); at = sentLow.indexOf(tok, at + tok.length); }
      });
    });
    mentions.sort(function (a, b) { return a.at - b.at; });
    for (var ni = 0; ni < sentNums.length; ni++) {
      var n = sentNums[ni];
      var isDec = n.raw.indexOf('.') !== -1;
      var hasUnit = /(ميجا|جيجا|جنيه|ج\/|شهر|دقيقة|دقيقه)/.test(n.after);
      /* Mission Phase 5: unit-adjacent in EITHER direction («سرعة 30» / «سعرها 25»)
         and price/quota-context integers >=10 are claims, not counts — only bare
         small counts/dates pass unchecked */
      var unitBefore = /(سرعه|سرعة|سعر|سعرها|باقه|باقة|سعه|سعة|قيمه|قيمة)\s*$/.test(n.before || '');
      var priceCtx = /(سعر|باقه|باقة|جيجا|ميجا|جنيه|دقيقه|دقيقة)/.test(sent);
      if (!isDec && +n.canon < 32 && !hasUnit && !unitBefore && !(+n.canon >= 10 && priceCtx)) continue;
      /* staff/table context is wider than the discount phrase alone:
         the live Q5 leak phrased it «جدول WE Gold بيقول 375.93»
         (computed half of 751.86) with no «خصم الموظفين» in the
         sentence. Any decimal in a staff/table sentence must come
         from a ground staff line (452.41 / 451.86 class), never a
         model-computed half. Parity with chat.js verifyReply. */
      if (/(خصم الموظفين|بعد خصم|موظفين|جدول WE Gold|سعر الموظف)/.test(sent) && isDec && !staffCtxNums[n.canon]) return false;
      if (!entityOnly && !ground[n.canon]) return false;
      if (!entityOnly && isDec && /(ج\/|جنيه|شهر)/.test(n.after) && !groundPrice[n.canon]) return false;
      if (mentions.length && (isDec || +n.canon >= 32 || hasUnit || unitBefore)) {
        var maxAt = -1;
        mentions.forEach(function (mm) { if (mm.at <= n.index && mm.at > maxAt) maxAt = mm.at; });
        if (maxAt === -1) maxAt = mentions[0].at;
        var boundEis = {};
        mentions.forEach(function (mm) { if (mm.at === maxAt) boundEis[mm.ei] = 1; });
        /* Cross-tier narrowing (feat f2f17a5): when several entities share the
           bound mention position (e.g. «WE Space SUPER 140» vs «…250» share
           tokens), a numeric tier token near the claim selects its own tier. */
        var boundKeys = Object.keys(boundEis);
        var nearNums = {};
        sentNums.forEach(function (sn) { if (sn.index >= maxAt && sn.index < n.index) nearNums[sn.canon] = 1; });
        var tierKeys = boundKeys.filter(function (ei) { return entities[ei].numTokens.some(function (nt) { return nearNums[nt]; }); });
        if (!tierKeys.length) {
          var preNums = {};
          sentNums.forEach(function (sn) { if (sn.index >= Math.max(0, maxAt - 18) && sn.index < n.index) preNums[sn.canon] = 1; });
          tierKeys = boundKeys.filter(function (ei) { return entities[ei].numTokens.some(function (nt) { return preNums[nt]; }); });
        }
        if (tierKeys.length) boundKeys = tierKeys;
        var okBound = boundKeys.some(function (ei) { return entities[ei].nums[n.canon]; });
        if (!okBound) {
          var ownedElsewhere = entities.some(function (e) { return e.nums[n.canon]; });
          if (ownedElsewhere) return false;
          if (entityOnly && !ground[n.canon]) return false; /* a number bound to a named WE entity must still be grounded */
        }
      }
    }
  }
  /* Arabic word-numbers with units («خمسة جيجا») must be grounded too */
  if (!entityOnly) {
    var WORD_NUMS = { 'واحد': 1, 'اتنين': 2, 'اثنين': 2, 'تلاته': 3, 'ثلاثه': 3, 'اربعه': 4, 'خمسه': 5, 'سته': 6, 'سبعه': 7, 'تمانيه': 8, 'ثمانيه': 8, 'تسعه': 9, 'عشره': 10, 'عشرين': 20, 'تلاتين': 30, 'ثلاثين': 30, 'اربعين': 40, 'خمسين': 50, 'ستين': 60, 'سبعين': 70, 'تمانين': 80, 'تسعين': 90, 'ميه': 100, 'مائه': 100, 'مئه': 100, 'ميتين': 200, 'مائتين': 200, 'الف': 1000 };
    var _wn = String(text || '').replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
    var _wre = /(واحد|اتنين|اثنين|تلاته|ثلاثه|اربعه|خمسه|سته|سبعه|تمانيه|ثمانيه|تسعه|عشره|عشرين|تلاتين|ثلاثين|اربعين|خمسين|ستين|سبعين|تمانين|تسعين|ميه|مائه|مئه|ميتين|مائتين|الف)\s*(ميجا|جيجا|جنيه|دقيقه|دقيقة|شهر)/g, _wm;
    while ((_wm = _wre.exec(_wn)) !== null) { if (!ground[String(WORD_NUMS[_wm[1]])]) return false; }
    var _wre2 = /(?:سعرها|سعر|قيمتها)\s*(واحد|اتنين|اثنين|تلاته|ثلاثه|اربعه|خمسه|سته|سبعه|تمانيه|ثمانيه|تسعه|عشره|عشرين|تلاتين|ثلاثين|اربعين|خمسين|ستين|سبعين|تمانين|تسعين|ميه|مائه|مئه|ميتين|مائتين|الف)(?!\s*(?:باقات|اشخاص|افراد|مرات|شهور|ايام))/g;
    while ((_wm = _wre2.exec(_wn)) !== null) { if (!ground[String(WORD_NUMS[_wm[1]])]) return false; }
  }
  return true;
}

/* AI 5.0-4: relationship-claim guard. Composer phrasing may never
   invent a relationship: a named successor must be a real
   successor_of edge in the derived graph, and a code's claimed
   operation/system must match its code-db entity. Deterministic
   graph answers are built FROM the edges; this check guards the
   Gemini composer path (and any future phrasing layer) server-side.
   A code string that appears verbatim in the server facts is
   grounded by the facts themselves and passes the existence check. */
let _graphCache = null;
function loadGraph() {
  if (_graphCache) return _graphCache;
  try {
    const GC = require('./_graph-core');
    const g = require('./_graph.json');
    _graphCache = { GC, g };
  } catch (e) { _graphCache = { GC: null, g: null }; }
  return _graphCache;
}
const OP_WORDS = [
  { re: /(الغاء|إلغاء|الغي|ايقاف|إيقاف)/, op: 'cancellation' },
  { re: /(اشتراك|تفعيل|اشترك|فعل)/, op: 'activation' },
  { re: /(استعلام|معرفه|معرفة|استفسار)/, op: 'inquiry' },
  { re: /(تجديد|جدد)/, op: 'renewal' },
  { re: /(تعديل|تغيير|غير)/, op: 'modification' }
];
function verifyGraphClaims(text, groundText) {
  const { GC, g } = loadGraph();
  if (!GC || !g) return true; /* graph unavailable: numeric guard still owns the reply */
  const t = String(text || '');
  const sentences = t.split(/\n|(?<=[.!؟])\s+/);
  const sysNodes = (g.nodes || []).filter(n => n.type === 'system');
  function systemsIn(sent) {
    const low = sent.toLowerCase();
    return sysNodes.filter(n => {
      const label = String(n.label || '').split('—')[0].trim().toLowerCase();
      const en = String(n.name_en || '').split('(')[0].trim().toLowerCase();
      const idWords = String(n.system_id || '').replace(/-/g, ' ');
      return (label.length >= 3 && low.indexOf(label) !== -1) ||
        (en.length >= 3 && low.indexOf(en) !== -1) ||
        (idWords.length >= 4 && low.indexOf(idWords) !== -1);
    });
  }
  for (const sent of sentences) {
    /* successor claims: «البديل … <system>» beside a grandfather
       system/product name must name its real successor */
    if (/(بديل|الخليفه|خليفه|حل محل)/.test(sent)) {
      const named = systemsIn(sent);
      const gfNamed = named.filter(n => n.availability_status === 'grandfather');
      const others = named.filter(n => n.availability_status !== 'grandfather');
      for (const gf of gfNamed) {
        const succ = GC.successorOf(g, gf.system_id);
        for (const o of others) {
          if (!succ || succ.system_id !== o.system_id) return false;
        }
      }
    }
    /* code claims: existence + operation binding */
    const codes = sent.match(/\*\d[\d*#]*#/g) || [];
    for (const cs of codes) {
      const hits = GC.codeLookup(g, cs);
      if (!hits.length) {
        if (String(groundText || '').indexOf(cs) === -1) return false;
        continue;
      }
      for (const ow of OP_WORDS) {
        if (ow.re.test(sent) && !hits.some(h => h.operation === ow.op)) {
          /* an unconfirmed-operation entity may be DISCLOSED as
             قيد التأكيد, never asserted as a different operation */
          if (!/(قيد التأكيد|قيد التاكيد)/.test(sent)) return false;
        }
      }
    }
  }
  return true;
}

module.exports = { verifyReply: verifyReply, canonNum: canonNum, numsIn: numsIn, verifyGraphClaims: verifyGraphClaims };
