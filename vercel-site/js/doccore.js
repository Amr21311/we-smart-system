/* WE Smart 3.0 Phase 3 — document intelligence core (pure, UMD).
   Runs in the browser (admin extraction) and in Node tests. It turns
   PDF geometry / Excel sheets / Word XML / CSV / OCR text into review
   candidates. HARD RULE: a value is bound only to the package in its
   own row/column cell; merged or ambiguous cells become low-confidence
   ambiguous candidates, never silently duplicated across packages.
   Provenance produced here is INTERNAL (admin-only surfaces). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WEDocCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = 'doccore-3.0.1';
  var LOW_CONFIDENCE = 0.75;
  var MEDIUM_CONFIDENCE = 0.9;

  /* ---------------- text normalization ---------------- */
  function toLatinDigits(s) {
    return String(s == null ? '' : s)
      .replace(/[٠-٩]/g, function (d) { return String(d.charCodeAt(0) - 0x660); })
      .replace(/[۰-۹]/g, function (d) { return String(d.charCodeAt(0) - 0x6f0); });
  }
  function normalizeText(s) {
    var t = String(s == null ? '' : s);
    try { t = t.normalize('NFKC'); } catch (e) {}
    t = toLatinDigits(t)
      .replace(/ـ/g, '')
      .replace(/[\u064b-\u0652\u0670]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return t;
  }
  function normKey(s) {
    return normalizeText(s).toLowerCase()
      .replace(/[إأآا]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
      .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
      .replace(/[^a-z0-9\u0600-\u06ff*#/ ]+/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  function hasArabic(s) { return /[\u0600-\u06ff]/.test(String(s || '')); }
  function tokens(s) {
    return normKey(s).replace(/([a-z\u0600-\u06FF])([0-9])/g, '$1 $2').replace(/([0-9])([a-z\u0600-\u06FF])/g, '$1 $2').split(' ').filter(Boolean);
  }
  function tokenSet(s) { var o = {}; tokens(s).forEach(function (t) { o[t] = 1; }); return o; }
  function jaccard(a, b) {
    var A = tokenSet(a), B = tokenSet(b), inter = 0, union = 0, k;
    for (k in A) { union++; if (B[k]) inter++; }
    for (k in B) if (!A[k]) union++;
    return union ? inter / union : 0;
  }
  function escRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  /* ---------------- numbers & codes ---------------- */
  var NUM_RE = /[-+]?\d[\d,]*(?:\.\d+)?/g;
  function parseNumberToken(raw) {
    if (raw == null) return null;
    var t = toLatinDigits(String(raw)).trim().replace(/\s+/g, '');
    if (!t) return null;
    var ambiguous = false;
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '');
    else if (/^\d+\.\d{3}$/.test(t) && t.indexOf(',') === -1) { ambiguous = true; t = t.replace('.', ''); }
    else t = t.replace(/,/g, '');
    var v = Number(t);
    if (!isFinite(v)) return null;
    return { value: Math.round(v * 10000) / 10000, raw: String(raw), ambiguous: ambiguous };
  }
  function extractNumbers(text) {
    var t = normalizeText(text);
    var codeSpans = [], cm, cre = /\*\d[\d*]*#|\*\d{3,4}(?![\d*#])/g;
    while ((cm = cre.exec(t.replace(/\s+/g, ''))) !== null) codeSpans.push(cm[0]);
    var out = [], m;
    NUM_RE.lastIndex = 0;
    while ((m = NUM_RE.exec(t)) !== null) {
      var before = t.slice(Math.max(0, m.index - 1), m.index);
      var after = t.slice(m.index + m[0].length, m.index + m[0].length + 1);
      if (before === '*' || after === '#') continue; /* digits inside a USSD code */
      var p = parseNumberToken(m[0]);
      if (p) out.push({ value: p.value, raw: m[0], index: m.index, ambiguous: p.ambiguous });
    }
    return out;
  }
  function firstNumber(text) { var n = extractNumbers(text); return n.length ? n[0] : null; }
  var CODE_RE = /\*\d[\d*]*#|\*\d{3,4}(?![\d*#])/g;
  function extractCodes(text) {
    var t = normalizeText(text).replace(/\s+/g, '');
    var out = [], m;
    CODE_RE.lastIndex = 0;
    while ((m = CODE_RE.exec(t)) !== null) out.push(m[0]);
    /* service short numbers near code words */
    var t2 = normalizeText(text);
    if (!out.length && /(كود|اتصل|للاشتراك|خدمه|خدمة|رقم)/.test(normKey(t2))) {
      extractNumbers(t2).forEach(function (n) {
        if (/^\d{3,5}$/.test(n.raw.replace(/,/g, '')) && out.indexOf(n.raw) === -1) out.push(n.raw);
      });
    }
    return out;
  }
  function isDashCell(text) { return /^[-–—\s.]*$/.test(normalizeText(text)); }

  /* ---------------- entity index ---------------- */
  function tierOfPackage(p) {
    if (p.price_excl_nominal != null) return Number(p.price_excl_nominal);
    var m = String(p.name || '').match(/(\d[\d,]*\.?\d*)\s*$/);
    if (m) return parseNumberToken(m[1]).value;
    m = String(p.id || '').match(/(\d+)(?:-|$)/);
    return m ? Number(m[1]) : null;
  }
  function packageAliases(p, sys) {
    var out = [];
    function add(x) { var k = normKey(x); if (k && out.indexOf(k) === -1) out.push(k); }
    add(p.name); add(String(p.name || '').replace(/^WE\s+/i, ''));
    add(String(p.name || '').replace(/\([^)]*\)/g, ' '));
    add(String(p.name || '').replace(/^WE\s+/i, '').replace(/\([^)]*\)/g, ' '));
    add(p.id.replace(/-/g, ' '));
    if (sys) { add(sys.name_en + ' ' + (p.name || '').split(/\s+/).pop()); add(sys.name_ar); }
    var tier = tierOfPackage(p);
    if (tier != null && sys) {
      add(sys.name_en + ' ' + tier); add(sys.name_ar + ' ' + tier);
      if (/home/i.test(p.name || '')) add('home ' + tier);
      if (/standalone/i.test(p.name || '')) add('standalone ' + tier);
    }
    return out;
  }
  function buildEntityIndex(kb) {
    var packages = [], systems = [];
    ((kb && kb.systems) || []).forEach(function (s) {
      systems.push({ id: s.id, name_ar: s.name_ar || '', name_en: s.name_en || '', division: s.division, availability: s.availability, raw: s });
      (s.packages || []).concat(s.devices || []).forEach(function (p) {
        packages.push({
          id: p.id, name: p.name || p.id, systemId: s.id, systemName: s.name_ar || s.name_en || s.id,
          systemNameEn: s.name_en || '', tier: tierOfPackage(p), aliases: packageAliases(p, s), raw: p, systemRaw: s
        });
      });
    });
    var byTier = {}, byToken = {}, byAlias = {};
    packages.forEach(function (p, i) {
      if (p.tier != null) (byTier[String(p.tier)] = byTier[String(p.tier)] || []).push(i);
      p.aliases.forEach(function (a) {
        byAlias[a] = i;
        a.split(' ').forEach(function (t) { if (t.length >= 2) (byToken[t] = byToken[t] || []).push(i); });
      });
    });
    return { packages: packages, systems: systems, kb: kb || {}, byTier: byTier, byToken: byToken, byAlias: byAlias };
  }
  function findSystemByText(text, index) {
    var k = normKey(text); if (!k) return null;
    var textToks = tokenSet(text);
    var best = null, bestScore = 0, bestInter = 0;
    index.systems.forEach(function (s) {
      [s.name_en, s.name_ar, s.id.replace(/-/g, ' ')].forEach(function (n) {
        var nk = normKey(n); if (!nk) return;
        var sysToks = tokens(n);
        if (!sysToks.length) return;
        var inter = sysToks.filter(function (t) { return textToks[t]; }).length;
        /* containment first, then specificity (more matched tokens wins:
           "OneHome Enterprise" beats plain "OneHome" in an Enterprise heading) */
        var sc = inter / sysToks.length;
        if (k.indexOf(nk) !== -1) sc = Math.max(sc, 0.9);
        if (sc > bestScore || (sc === bestScore && inter > bestInter)) { bestScore = sc; bestInter = inter; best = s; }
      });
    });
    return bestScore >= 0.5 ? { system: best, score: bestScore } : null;
  }
  function matchEntity(text, index, context) {
    context = context || {};
    var k = normKey(text);
    var sysHint = context.systemId || (context.heading ? (findSystemByText(context.heading, index) || {}).system && findSystemByText(context.heading, index).system.id : null);
    var scored = [];
    /* candidate prefilter: alias/token/tier indexes keep matching fast on big PDFs */
    var candIdx = {};
    if (index.byAlias && index.byAlias[k] != null) candIdx[index.byAlias[k]] = 1;
    tokens(text).forEach(function (t) { ((index.byToken || {})[t] || []).forEach(function (i) { candIdx[i] = 1; }); });
    var num0 = firstNumber(text);
    if (num0 && index.byTier) (index.byTier[String(num0.value)] || []).forEach(function (i) { candIdx[i] = 1; });
    var pool = Object.keys(candIdx).length ? Object.keys(candIdx).map(function (i) { return index.packages[Number(i)]; }) : index.packages;
    pool.forEach(function (p) {
      var score = 0, why = '';
      p.aliases.forEach(function (a) {
        if (a && k.indexOf(a) !== -1) { score = Math.max(score, a === k ? 1 : 0.96); why = 'exact-name'; }
      });
      var jac = jaccard(k, p.name);
      if (jac > score) { score = jac; why = 'token-overlap'; }
      var num = firstNumber(text);
      if (num && p.tier != null && Math.abs(num.value - p.tier) < 0.001) {
        if (sysHint && p.systemId === sysHint) { score = Math.max(score, 0.88); why = 'system+tier'; }
        else if (normKey(p.systemNameEn) && k.indexOf(normKey(p.systemNameEn)) !== -1) { score = Math.max(score, 0.9); why = 'name+tier'; }
        else if (context.tierOnly) { score = Math.max(score, 0.55); why = 'tier-only'; }
      }
      if (context.variant) {
        var vt = tokens(context.variant), pt = tokenSet(p.name);
        if (num && p.tier === num.value && vt.length && vt.every(function (t) { return pt[t]; })) { score = Math.max(score, 0.94); why = 'variant+tier'; }
        /* distinguishing tokens absent from the variant (ربع/شهري/home…)
           break exact-name ties between billing/variant siblings */
        var DISTINGUISH = ['ربع', 'شهري', 'سنوي', 'مسبق', 'اجل', 'home', 'standalone', 'quarterly', 'annual', 'monthly', 'prepaid', 'postpaid'];
        var vtSet = tokenSet(context.variant);
        DISTINGUISH.forEach(function (d) { if (pt[d] && !vtSet[d]) score -= 0.04; });
      }
      if (sysHint && p.systemId !== sysHint && why !== 'exact-name') score = Math.min(score, 0.52);
      if (score >= 0.45) scored.push({ pkg: p, score: score, why: why });
    });
    scored.sort(function (a, b) {
      if (Math.abs(a.score - b.score) <= 0.05) {
        var av = a.why === 'variant+tier' ? 1 : 0, bv = b.why === 'variant+tier' ? 1 : 0;
        if (av !== bv) return bv - av;
      }
      return b.score - a.score;
    });
    if (!scored.length) return { status: 'unmatched', score: 0, candidates: [] };
    var top = scored[0];
    var nearWindow = top.score >= 0.9 ? 0.03 : 0.08;
    var near = scored.filter(function (x) { return top.score - x.score <= nearWindow; });
    var variantBreaksTie = top.why === 'variant+tier' && near.every(function (x) { return x === top || x.why !== 'variant+tier'; });
    if (near.length > 1 && !variantBreaksTie) {
      return { status: 'ambiguous', score: Math.min(top.score, 0.68), candidates: near.slice(0, 6).map(function (x) { return { package_id: x.pkg.id, system_id: x.pkg.systemId, name: x.pkg.name, score: round3(x.score) }; }) };
    }
    return { status: 'matched', score: top.score, pkg: top.pkg, why: top.why, candidates: scored.slice(0, 4).map(function (x) { return { package_id: x.pkg.id, system_id: x.pkg.systemId, name: x.pkg.name, score: round3(x.score) }; }) };
  }
  function round3(x) { return Math.round(x * 1000) / 1000; }

  /* ---------------- field mapping ---------------- */
  function chooseField(pkg, preferred) {
    if (!pkg) return preferred[0] || null;
    for (var i = 0; i < preferred.length; i++) if (pkg[preferred[i]] != null) return preferred[i];
    return preferred[0] || null;
  }
  function fieldFromLabel(label, pkg) {
    var k = normKey(label);
    function has(rx) { return rx.test(k); }
    if (has(/خصم الموظفين|بعد الخصم|staff|موظفين 50/)) return { field: 'staff50_price_incl', type: 'price', confidence: 0.95 };
    if (has(/غير شامل|قبل الضريبه|excl|بدون ضريبه|بدون الضريبه/)) return { field: chooseField(pkg, ['price_excl', 'price_excl_monthly']), type: 'price', confidence: 0.95 };
    if (has(/شامل الضريبه|السعر الشامل|الفاتوره.*شامل|incl|الاجمالي|الإجمالي/)) return { field: chooseField(pkg, ['price_incl', 'price_egp']), type: 'price', confidence: 0.95 };
    if (has(/تامين|تأمين|deposit/)) return { field: chooseField(pkg, ['deposit_egp', 'deposit']), type: 'deposit', confidence: 0.94 };
    if (has(/الغاء|إلغاء|cancel/)) return { field: 'cancel_code', type: 'code', confidence: 0.92 };
    if (has(/كود|اشتراك|تفعيل|ussd|code/)) return { field: 'code', type: 'code', confidence: 0.88 };
    if (has(/سرعه الرفع|upload/)) return { field: 'upload_mbps', type: 'speed', confidence: 0.9 };
    if (has(/سرعه|سرعة|mbps|ميجا بت|السرعه/)) return { field: 'speed_mbps', type: 'speed', confidence: 0.9 };
    if (has(/تجوال|roaming/)) return { field: chooseField(pkg, ['roaming_internet_gb', 'quota_gb']), type: 'quota', confidence: 0.9 };
    if (has(/هوائي|هوائى|we air|air internet/)) { var af = chooseField(pkg, ['air_quota_gb', 'we_air_quota_gb', 'air_internet_gb']); return af && pkg && pkg[af] != null ? { field: af, type: 'quota', confidence: 0.88 } : { field: null, type: 'term', confidence: 0.5 }; }
    if (has(/انترنت الموبايل|موبايل انترنت|mobile internet/)) return { field: chooseField(pkg, ['mobile_internet_gb', 'mobile_internet_mb', 'quota_gb']), type: 'quota', confidence: 0.9 };
    if (has(/الانترنت المنزلي|انترنت منزلي|home internet|سوبر جيجا|super/)) return { field: chooseField(pkg, ['home_internet_super_gb', 'home_internet_gb', 'quota_total_gb', 'quota_gb']), type: 'quota', confidence: 0.88 };
    if (has(/انترنت|إنترنت|internet/)) return { field: chooseField(pkg, ['home_internet_super_gb', 'home_internet_gb', 'quota_total_gb', 'quota_gb']), type: 'quota', confidence: 0.8 };
    if (has(/سعه|سعة|quota|حجم الباقه|حجم الباقة/)) return { field: chooseField(pkg, ['quota_total_gb', 'quota_gb', 'quota_mb']), type: 'quota', confidence: 0.86 };
    if (has(/دقائق.*رسائل|المحليه والرسائل|local.*sms/)) return { field: chooseField(pkg, ['local_minutes_and_sms', 'minutes_local_gov', 'minutes_local']), type: 'minutes', confidence: 0.9 };
    if (has(/سعر الدقيقه|سعر الدقيقة|سعر الميجابايت|سعر الميجا|خارج الباقه|خارج الباقة/)) return { field: null, type: 'term', confidence: 0.4 }; /* per-unit overage price: no KB field, keep as term */
    if (has(/دقائق|دقيقه|minutes|مكالمات محليه/)) return { field: chooseField(pkg, ['minutes_local_gov', 'minutes_local', 'voice_minutes', 'minutes_we_mobile']), type: 'minutes', confidence: 0.84 };
    if (has(/قيمه الشحن|قيمة الشحن|recharge value/)) return { field: chooseField(pkg, ['price_incl', 'price_egp']), type: 'price', confidence: 0.85 };
    if (has(/رسوم|مقابل|تكلفه|تكلفة|fee|setup|تعاقد/)) return { field: chooseField(pkg, ['setup_incl', 'line_price_incl']), type: 'fee', confidence: 0.8 };
    if (has(/سعر|فاتوره|فاتورة|price|جنيه|ج\//)) return { field: chooseField(pkg, ['price_incl', 'price_egp', 'price_excl']), type: 'price', confidence: 0.82 };
    if (has(/قسط|تقسيط|installment/)) return { field: null, type: 'fee', confidence: 0.6 };
    return { field: null, type: 'term', confidence: 0.45 };
  }
  function valueFromCell(cellText, fieldInfo) {
    var text = normalizeText(cellText);
    if (isDashCell(text)) return { value: null, empty: true };
    if (fieldInfo && fieldInfo.type === 'code') {
      var codes = extractCodes(text);
      return codes.length ? { value: codes[0], codes: codes, multiple: codes.length > 1 } : { value: null, empty: false };
    }
    var nums = extractNumbers(text);
    if (!nums.length) return { value: null, empty: false, textValue: text };
    var chosen = nums[0];
    /* prefer the number glued to a unit/currency when several exist */
    if (nums.length > 1) {
      var unit = nums.filter(function (n) {
        var after = text.slice(n.index + n.raw.length, n.index + n.raw.length + 14);
        return /(جنيه|ج\b|جيجا|gb|ميجا|mb|دقيقه|دقائق)/i.test(after);
      });
      if (unit.length === 1) chosen = unit[0];
    }
    var value = chosen.value;
    if (fieldInfo && fieldInfo.type === 'quota' && /air/i.test(text)) {
      var paren = text.match(/\(\s*([0-9][0-9.,]*)/);
      if (paren) { var pv = parseNumberToken(paren[1]); if (pv) value = pv.value; }
    }
    /* unit conversion for quota fields: تيرا/TB → GB, ميجا/MB → GB when field is GB */
    if (fieldInfo && fieldInfo.type === 'quota') {
      var afterChosen = text.slice(chosen.index + chosen.raw.length, chosen.index + chosen.raw.length + 16);
      if (/(تيرا|tb|terabyte)/i.test(afterChosen)) value = chosen.value * 1000;
      else if (/(ميجا|mb|megabyte)/i.test(afterChosen) && /_gb$/.test(fieldInfo.field || '')) value = Math.round((chosen.value / 1000) * 1000) / 1000;
    }
    return { value: value, numbers: nums, multiple: nums.length > 1, ambiguousNumber: !!chosen.ambiguous };
  }
  function currentValueFor(kb, targetKey) {
    if (!targetKey) return null;
    var parts = targetKey.split(':');
    var systems = (kb && kb.systems) || [];
    function sys(id) { return systems.find(function (s) { return s.id === id; }); }
    if (parts[0] === 'pkg') {
      for (var i = 0; i < systems.length; i++) {
        var p = (systems[i].packages || []).concat(systems[i].devices || []).find(function (x) { return x.id === parts[1]; });
        if (p) return p[parts[2]] !== undefined ? p[parts[2]] : null;
      }
      return null;
    }
    if (parts[0] === 'matrix') {
      var s = sys(parts[1]); var m = s && s.matrices && s.matrices[parts[2]];
      var row = m && m.rows_super_gb && m.rows_super_gb[parts[3]];
      return row && row[parts[4]] !== undefined ? row[parts[4]] : null;
    }
    if (parts[0] === 'fee') { var s2 = sys(parts[1]); var f = s2 && (s2.fees || [])[Number(parts[2])]; return f ? (f.amount_incl != null ? f.amount_incl : f.amount) : null; }
    if (parts[0] === 'genfee') { var gf = ((kb.general || {}).fees || [])[Number(parts[1])]; return gf ? (gf.amount_incl != null ? gf.amount_incl : gf.amount) : null; }
    if (parts[0] === 'code') { var s3 = sys(parts[1]); var c = s3 && (s3.codes || [])[Number(parts[2])]; return c ? c.code : null; }
    if (parts[0] === 'gencode') { var gc = ((kb.general || {}).codes || [])[Number(parts[1])]; return gc ? gc.code : null; }
    return null;
  }
  function valuesEqual(a, b) {
    if (a == null || b == null) return false;
    if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 0.011;
    return String(a).trim() === String(b).trim();
  }
  function classifyCandidate(cand, kb) {
    if (!cand.target_key) return cand.match_status === 'ambiguous' ? 'ambiguous' : 'unmatched';
    var cur = currentValueFor(kb, cand.target_key);
    cand.current_value = cur;
    if (cur == null) return 'new';
    return valuesEqual(cur, cand.value) ? 'duplicate' : 'conflict';
  }

  /* ---------------- candidate factory ---------------- */
  var candSeq = 0;
  function makeCandidate(base) {
    candSeq++;
    var c = Object.assign({
      candidate_id: 'cand-' + Date.now().toString(36) + '-' + candSeq,
      type: 'term', value: null, target_key: null, package_id: null, system_id: null,
      match_status: 'unmatched', match_candidates: [], confidence: 0.5,
      status: 'Pending Review', comparison: 'unmatched', current_value: null,
      provenance: {}
    }, base || {});
    c.confidence = Math.max(0.05, Math.min(0.99, round3(c.confidence)));
    c.low_confidence = c.confidence < LOW_CONFIDENCE;
    return c;
  }
  function targetKeyFor(pkgEntry, field) { return pkgEntry && field ? 'pkg:' + pkgEntry.id + ':' + field : null; }

  /* ---------------- generic table analysis ---------------- */
  function cellText(cell) { return normalizeText(cell && cell.text != null ? cell.text : cell); }
  function normalizeTableRows(rows) {
    return (rows || []).map(function (row) {
      return (row || []).map(function (c) {
        if (c && typeof c === 'object') return { text: normalizeText(c.text || ''), colspan: c.colspan || 1, rowspan: c.rowspan || 1, merged: !!c.merged, x: c.x, y: c.y };
        return { text: normalizeText(c == null ? '' : c), colspan: 1, rowspan: 1 };
      });
    }).filter(function (r) { return r.some(function (c) { return c.text; }); });
  }
  function isLabelHeader(text) { return /(الباقه|الباقة|التفاصيل|البيان|الوصف|details|package|item)/.test(normKey(text)); }
  function isFieldHeaderLabel(text) {
    var k = normKey(text);
    if (tokens(text).length > 5) return false;
    return /(سعر|سعه|سعة|كود|سرعه|سرعة|دقائق|رسوم|تامين|تأمين|شامل|ضريبه|ضريبة|فاتوره|فاتورة|quota|price|code|speed|fee|deposit)/.test(k);
  }
  function looksLikeFieldLabel(text) { return fieldFromLabel(text, null).confidence >= 0.8; }
  function looksLikePackageHeader(text, index, context) {
    var m = matchEntity(text, index, Object.assign({}, context, { tierOnly: true }));
    return m.status === 'matched' || m.status === 'ambiguous';
  }
  function analyzeTable(table, index, options) {
    options = options || {};
    var kb = index.kb;
    var rows = normalizeTableRows(table.rows);
    var candidates = [];
    if (!rows.length) return { candidates: candidates, orientation: 'empty' };
    var heading = table.heading || options.heading || '';
    var sysMatch = heading ? findSystemByText(heading, index) : null;
    var context = { heading: heading, systemId: table.systemId || (sysMatch && sysMatch.system.id) || options.systemId || null };
    var allText = heading + ' ' + (table.contextText || '') + ' ' + (table.sectionLabel || '') + ' ' + rows.map(function (r) { return r.map(cellText).join(' '); }).join(' ');
    if (/standalone|موبايل فقط/i.test(allText)) context.variant = 'Standalone';
    else if (/ربع سنوي|ربع سنوية/.test(allText) && !/gold/i.test(allText)) context.variant = 'ربع سنوي';
    else if (/مسبق سنوي/.test(allText) && !/gold/i.test(allText)) context.variant = 'مسبق سنوي';
    else if (/(آجل|اجل)/.test(allText) && /شهري/.test(allText) && !/gold/i.test(allText)) context.variant = 'آجل شهري';
    else if (/home|منزلي|المنزلي|سوبر جيجا|we air/i.test(allText)) context.variant = 'Home';

    var header = rows[0];
    var headerTexts = header.map(cellText);
    var labelCol = -1;
    headerTexts.forEach(function (t, i) { if (isLabelHeader(t)) labelCol = i; });
    var pkgHeaderCount = 0, fieldHeaderCount = 0;
    headerTexts.forEach(function (t) {
      if (looksLikePackageHeader(t, index, context)) pkgHeaderCount++;
      if (looksLikeFieldLabel(t)) fieldHeaderCount++;
    });
    var firstColPkg = rows.slice(1, 5).filter(function (r) { return r[0] && looksLikePackageHeader(cellText(r[0]), index, context); }).length;
    var lastColPkg = rows.slice(1, 5).filter(function (r) { var c = r[r.length - 1]; return c && looksLikePackageHeader(cellText(c), index, context); }).length;

    var orientation = 'unknown';
    if (fieldHeaderCount >= 1 && labelCol !== -1 && pkgHeaderCount < 2 && (firstColPkg >= 1 || lastColPkg >= 1)) orientation = 'normal';
    else if (fieldHeaderCount >= 2 && pkgHeaderCount < 2) orientation = 'normal';
    else if (pkgHeaderCount >= 2 || (labelCol !== -1 && pkgHeaderCount >= 1)) orientation = 'transposed';
    else if (fieldHeaderCount >= 1 && (firstColPkg >= 1 || lastColPkg >= 1)) orientation = 'normal';
    else if (fieldHeaderCount >= 2) orientation = 'normal';
    else if (pkgHeaderCount >= 1) orientation = 'transposed';

    function prov(rowIdx, colIdx, row, label) {
      return {
        document_id: table.documentId || options.documentId || null,
        file_name: table.fileName || options.fileName || null,
        page: table.page != null ? table.page : null,
        sheet: table.sheet || null,
        table_id: table.id || null,
        row_index: rowIdx, col_index: colIdx,
        row_context: row.map(cellText),
        header_context: headerTexts,
        label: label || null,
        cell_text: row[colIdx] ? cellText(row[colIdx]) : '',
        heading: heading || null,
        method: table.method || 'table',
        extractor: VERSION
      };
    }
    function pushCandidate(c) {
      c.comparison = classifyCandidate(c, kb);
      candidates.push(c);
    }

    if (orientation === 'transposed') {
      if (labelCol === -1) labelCol = hasArabic(headerTexts.join(' ')) ? headerTexts.length - 1 : 0;
      var colEntities = headerTexts.map(function (t, ci) {
        if (ci === labelCol) return null;
        return matchEntity(t, index, Object.assign({}, context, { tierOnly: true }));
      });
      /* matrix detection: row labels are Super GB quotas + section is a price */
      var sysRaw = context.systemId ? index.systems.find(function (s) { return s.id === context.systemId; }) : null;
      var matrices = sysRaw && sysRaw.raw && sysRaw.raw.matrices ? sysRaw.raw.matrices : null;
      var sectionText = heading + ' ' + (table.sectionLabel || '') + ' ' + headerTexts.join(' ');
      var matrixName = null;
      if (matrices) {
        if (/خصم الموظفين|بعد الخصم|staff/i.test(sectionText) && matrices.gold_home_staff50_price_incl) matrixName = 'gold_home_staff50_price_incl';
        else if (/شامل الضريبه|السعر|price/i.test(sectionText) && matrices.gold_home_regular_price_incl) matrixName = 'gold_home_regular_price_incl';
        else {
          /* quota-labelled rows (سوبر جيجا N) with tier columns are matrix rows
             even when the section title was not captured */
          var quotaRows = rows.slice(1).filter(function (r) {
            var lab = r[labelCol] ? cellText(r[labelCol]) : '';
            return /(سوبر|super)/i.test(lab) && firstNumber(lab);
          }).length;
          if (quotaRows >= 2 && matrices.gold_home_regular_price_incl) matrixName = 'gold_home_regular_price_incl';
        }
      }
      function rowVariant(label) {
        var lk = normKey(label);
        if (/ربع سنوي|ربع سنويه/.test(lk)) return 'ربع سنوي';
        if (/مسبق سنوي|سنويه|سنوي/.test(lk)) return 'مسبق سنوي';
        if (/اجل شهري|آجل شهري|شهريه|شهري/.test(lk)) return 'آجل شهري';
        return null;
      }
      var lastRv = null;
      rows.slice(1).forEach(function (row, ri0) {
        var ri = ri0 + 1;
        var label = row[labelCol] ? cellText(row[labelCol]) : '';
        var rv0 = rowVariant(label);
        if (rv0) lastRv = rv0;
        /* variant-neutral rows (setup/deposit/fees) inherit the section variant;
           price/quota rows must state their own variant or stay ambiguous */
        var rv = rv0 || (/(تكلفه|تعاقد|تامين|تأمين|رسوم|setup|deposit|طلب)/.test(normKey(label)) ? lastRv : null);
        colEntities = headerTexts.map(function (t, ci) {
          if (ci === labelCol) return null;
          return matchEntity(t, index, Object.assign({}, context, { tierOnly: true, variant: rv || context.variant }));
        });
        var rowQuota = firstNumber(label);
        if (matrixName && matrices && matrices[matrixName]) {
          var rowKeys = Object.keys(matrices[matrixName].rows_super_gb || {});
          var labelNums = extractNumbers(label);
          var keyHit = labelNums.find(function (n) { return rowKeys.indexOf(String(n.value)) !== -1; });
          if (keyHit) rowQuota = keyHit;
        }
        var isMatrixRow = !!(matrixName && rowQuota && /سوبر|super|جيجا|gb/i.test(label));
        row.forEach(function (cell, ci) {
          if (ci === labelCol) return;
          var txt = cellText(cell); if (!txt || isDashCell(txt)) return;
          var ent = colEntities[ci];
          var tierNum = firstNumber(headerTexts[ci]);
          if (isMatrixRow && tierNum) {
            var v = valueFromCell(txt, { type: 'price' });
            if (v.value == null) return;
            var tk = 'matrix:' + context.systemId + ':' + matrixName + ':' + rowQuota.value + ':' + tierNum.value;
            if (currentValueFor(kb, tk) == null && !(matrices[matrixName].rows_super_gb[String(rowQuota.value)] || {})[String(tierNum.value)]) {
              /* combination not in KB matrix: still a candidate, marked new */
            }
            pushCandidate(makeCandidate({
              type: 'price', value: v.value, target_key: tk, system_id: context.systemId,
              package_id: ent && ent.pkg ? ent.pkg.id : null,
              match_status: ent ? ent.status : 'matched', match_candidates: ent ? ent.candidates : [],
              confidence: (ent && ent.status === 'matched' ? 0.93 : 0.8) * (v.multiple ? 0.7 : 1),
              provenance: prov(ri, ci, row, label), field_label: label
            }));
            return;
          }
          var fi = fieldFromLabel(label, ent && ent.pkg ? ent.pkg.raw : null);
          var val = valueFromCell(txt, fi);
          if (val.value == null && fi.type !== 'term') return;
          if (fi.type === 'term' && txt.length < 14) return; /* label fragments are not facts */
          var merged = cell.colspan > 1 || cell.rowspan > 1 || cell.merged;
          var conf = 0.55 + (ent ? ent.score * 0.3 : 0) + fi.confidence * 0.15;
          if (val.multiple) conf *= 0.72;
          if (merged) conf = Math.min(conf, 0.58);
          if (!ent || ent.status !== 'matched') conf = Math.min(conf, 0.66);
          if (extractNumbers(label).length >= 3) conf = Math.min(conf, 0.6); /* label contaminated by neighbouring mini-table */
          (val.codes && val.codes.length > 1 ? val.codes : [null]).forEach(function (codeVal) {
          pushCandidate(makeCandidate({
            type: fi.type, value: codeVal != null ? codeVal : (val.value != null ? val.value : txt),
            target_key: ent && ent.pkg ? targetKeyFor(ent.pkg, fi.field) : null,
            package_id: ent && ent.pkg ? ent.pkg.id : null,
            system_id: ent && ent.pkg ? ent.pkg.systemId : context.systemId,
            field: fi.field, field_label: label,
            match_status: ent ? ent.status : 'unmatched', match_candidates: ent ? ent.candidates : [],
            confidence: conf, merged_cell: !!merged, multiple_numbers: !!val.multiple,
            provenance: prov(ri, ci, row, label)
          }));
          });
        });
      });
    } else if (orientation === 'normal') {
      var entityCol = firstColPkg >= lastColPkg ? 0 : headerTexts.length - 1;
      if (labelCol !== -1 && fieldHeaderCount >= 2) entityCol = labelCol;
      else if (labelCol !== -1 && labelCol !== entityCol && fieldHeaderCount === 0) entityCol = labelCol;
      var colFields = headerTexts.map(function (t) { return fieldFromLabel(t, null); });
      /* two-line rows: entity on one line, values on the adjacent line */
      var bodyRows = rows.slice(1);
      function rowEntityText(r) {
        var parts = [];
        if (r[entityCol]) parts.push(cellText(r[entityCol]));
        if (labelCol !== -1 && labelCol !== entityCol && r[labelCol]) parts.push(cellText(r[labelCol]));
        /* identity often spans speed/quota columns (e.g. "Super 30MB 150GB") */
        headerTexts.forEach(function (h, ci) {
          if (ci === entityCol || !r[ci]) return;
          var f = fieldFromLabel(h, null);
          if (f.type === 'speed' || f.type === 'quota') parts.push(cellText(r[ci]));
        });
        return parts.join(' ').trim();
      }
      function rowHasValues(r) {
        return r.some(function (c, ci) { return ci !== entityCol && firstNumber(cellText(c)); });
      }
      var mergedBody = [];
      for (var bi = 0; bi < bodyRows.length; bi++) {
        var cur = bodyRows[bi], nxt = bodyRows[bi + 1];
        var curEnt = matchEntity(rowEntityText(cur), index, context);
        var curHasEnt = curEnt.status === 'matched' || curEnt.status === 'ambiguous';
        if (nxt && ((curHasEnt && !rowHasValues(cur) && rowHasValues(nxt)) || (!curHasEnt && rowHasValues(cur) && !rowHasValues(nxt)))) {
          var nxtEnt = matchEntity(rowEntityText(nxt), index, context);
          var nxtHasEnt = nxtEnt.status === 'matched' || nxtEnt.status === 'ambiguous';
          if ((curHasEnt && !nxtHasEnt) || (!curHasEnt && nxtHasEnt)) {
            var combined = cur.map(function (c, ci) {
              var other = nxt[ci];
              var txt = [cellText(c), other ? cellText(other) : ''].filter(Boolean).join(' ');
              return { text: txt, colspan: Math.max(c.colspan || 1, (other && other.colspan) || 1), merged: !!(c.merged || (other && other.merged)) };
            });
            mergedBody.push(combined); bi++; continue;
          }
        }
        mergedBody.push(cur);
      }
      mergedBody.forEach(function (row, ri0) {
        var ri = ri0 + 1;
        var entText = rowEntityText(row);
        var ent = matchEntity(entText, index, context);
        row.forEach(function (cell, ci) {
          if (ci === entityCol) return;
          var txt = cellText(cell); if (!txt || isDashCell(txt)) return;
          var fi = fieldFromLabel(headerTexts[ci], ent && ent.pkg ? ent.pkg.raw : null);
          var val = valueFromCell(txt, fi);
          if (val.value == null && fi.type !== 'term') return;
          if (fi.type === 'term' && txt.length < 14) return;
          var merged = cell.colspan > 1 || cell.rowspan > 1 || cell.merged;
          var conf = 0.55 + (ent ? ent.score * 0.3 : 0) + fi.confidence * 0.15;
          if (val.multiple) conf *= 0.72;
          if (merged) conf = Math.min(conf, 0.58);
          if (!ent || ent.status !== 'matched') conf = Math.min(conf, 0.66);
          (val.codes && val.codes.length > 1 ? val.codes : [null]).forEach(function (codeVal) {
          pushCandidate(makeCandidate({
            type: fi.type, value: codeVal != null ? codeVal : (val.value != null ? val.value : txt),
            target_key: ent && ent.pkg ? targetKeyFor(ent.pkg, fi.field) : null,
            package_id: ent && ent.pkg ? ent.pkg.id : null,
            system_id: ent && ent.pkg ? ent.pkg.systemId : context.systemId,
            field: fi.field, field_label: headerTexts[ci],
            match_status: ent ? ent.status : 'unmatched', match_candidates: ent ? ent.candidates : [],
            confidence: conf, merged_cell: !!merged, multiple_numbers: !!val.multiple,
            provenance: prov(ri, ci, row, entText)
          }));
          });
        });
      });
    } else {
      /* unknown orientation: emit only explicit code/fee/price mentions with row context */
      rows.forEach(function (row, ri) {
        var joined = row.map(cellText).join(' | ');
        extractCodes(joined).forEach(function (code) {
          pushCandidate(makeCandidate({ type: 'code', value: code, confidence: 0.55, provenance: prov(ri, 0, row, null), field_label: 'كود' }));
        });
      });
    }
    return { candidates: candidates, orientation: orientation, header: headerTexts };
  }

  /* ---------------- PDF geometry ---------------- */
  function median(arr) { if (!arr.length) return 0; var a = arr.slice().sort(function (x, y) { return x - y; }); return a[Math.floor(a.length / 2)]; }
  function assembleCellText(spans) {
    var arabic = spans.some(function (s) { return hasArabic(s.text); });
    var sorted = spans.slice().sort(function (a, b) { return arabic ? b.x - a.x : a.x - b.x; });
    return normalizeText(sorted.map(function (s) { return s.text; }).join(' ')).replace(/\s+([).,،])/g, '$1').replace(/([(])\s+/g, '$1');
  }
  function groupLines(items) {
    var spans = (items || []).map(function (it) {
      return { text: normalizeText(it.text || ''), x: Number(it.x) || 0, y: Number(it.y) || 0, w: Number(it.w) || 0, h: Number(it.h) || 0, fontSize: Number(it.fontSize) || Number(it.h) || 10 };
    }).filter(function (s) { return s.text; });
    /* watermark suppression: only Latin author-style marks repeated >=3
       times — repeated Arabic words and package names are content */
    var counts = {};
    spans.forEach(function (s) { counts[s.text] = (counts[s.text] || 0) + 1; });
    var watermarks = Object.keys(counts).filter(function (t) {
      return counts[t] >= 3 && t.length <= 40 && !hasArabic(t) && !/\d/.test(t) && /^[A-Za-z][A-Za-z .'-]*$/.test(t);
    });
    spans = spans.filter(function (s) { return watermarks.indexOf(s.text) === -1; });
    var lines = [];
    spans.sort(function (a, b) { return a.y - b.y || a.x - b.x; }).forEach(function (s) {
      var cy = s.y + (s.h || s.fontSize) / 2;
      var line = null;
      for (var i = lines.length - 1; i >= Math.max(0, lines.length - 4); i--) {
        var L = lines[i];
        var tol = Math.max(3, Math.max(L.fontSize, s.fontSize) * 0.68);
        if (Math.abs(L.cy - cy) <= tol) { line = L; break; }
      }
      if (!line) { line = { cy: cy, y: s.y, fontSize: s.fontSize, spans: [] }; lines.push(line); }
      line.spans.push(s); line.fontSize = Math.max(line.fontSize, s.fontSize);
    });
    lines.forEach(function (L) {
      L.spans.sort(function (a, b) { return a.x - b.x; });
      L.text = assembleCellText(L.spans);
      L.x = Math.min.apply(null, L.spans.map(function (s) { return s.x; }));
      L.x1 = Math.max.apply(null, L.spans.map(function (s) { return s.x + (s.w || 0); }));
    });
    return { lines: lines, watermarks: watermarks };
  }
  /* Header-driven columns: Arabic label phrases span many x positions,
     so naive x-clustering shatters them into fake columns. Columns come
     from the header line's span groups; every other span on a row is
     assigned to its nearest column, and spans in the label zone (past
     the edge value column) form the row label — except a numeric span
     sitting on the nearest value column (the RTL first tier, whose
     value is often glued to the label phrase). */
  function spanGroups(line) {
    var groups = [];
    var sorted = line.spans.slice().sort(function (a, b) { return a.x - b.x; });
    sorted.forEach(function (s) {
      var g = groups[groups.length - 1];
      var gap = g ? s.x - g.x1 : Infinity;
      if (g && gap <= Math.max(7, line.fontSize * 0.7)) {
        g.spans.push(s); g.x1 = Math.max(g.x1, s.x + (s.w || 0));
      } else {
        groups.push({ spans: [s], x: s.x, x1: s.x + (s.w || 0) });
      }
    });
    groups.forEach(function (g) {
      g.text = assembleCellText(g.spans);
      g.center = (g.x + g.x1) / 2;
      g.numeric = !!firstNumber(g.text) && normKey(g.text).replace(/[0-9., ]/g, '').length <= 3;
    });
    return groups;
  }
  function headerColumns(line, index, context) {
    var groups = spanGroups(line);
    if (groups.length < 3) return null;
    var pkgMatches = 0, fieldLabels = 0, labelGroup = null;
    groups.forEach(function (g) {
      if (isLabelHeader(g.text)) labelGroup = g;
      if (isFieldHeaderLabel(g.text)) fieldLabels++;
      var m = matchEntity(g.text, index, Object.assign({}, context, { tierOnly: true }));
      var topScore = m.candidates && m.candidates.length ? m.candidates[0].score : 0;
      if (topScore >= 0.8) pkgMatches++;
    });
    if (!labelGroup) {
      var edge = hasArabic(line.text) ? groups[groups.length - 1] : groups[0];
      if (edge && !edge.numeric && hasArabic(edge.text)) labelGroup = edge;
    }
    var isHeader = (pkgMatches >= 2 && labelGroup) || fieldLabels >= 2 || (pkgMatches >= 1 && fieldLabels >= 1 && labelGroup);
    if (!isHeader) return null;
    if (groups.some(function (g) { return tokens(g.text).length > 6; })) {
      /* a prose group glued to a real header line (side panel text) is dropped
         when enough field labels prove this is a header; otherwise reject */
      if (fieldLabels < 3) return null;
      groups = groups.filter(function (g) { return tokens(g.text).length <= 6; });
      if (groups.length < 3) return null;
    }
    /* real table headers have roughly even column spacing; prose rows with
       embedded package mentions (e.g. WE Air alternatives) do not */
    var centers = groups.map(function (g) { return g.center; }).sort(function (a, b) { return a - b; });
    var gaps = [];
    for (var gi = 1; gi < centers.length; gi++) gaps.push(centers[gi] - centers[gi - 1]);
    if (gaps.length >= 3) {
      var ratio = Math.max.apply(null, gaps) / Math.max(1, Math.min.apply(null, gaps));
      if (ratio > 2.3) return null;
    }
    var score = pkgMatches * 2 + fieldLabels * 1.5 + (labelGroup ? 2 : 0);
    var cols = [];
    groups.forEach(function (g) {
      var num = firstNumber(g.text);
      if (isLabelHeader(g.text) && num && /[0-9]/.test(g.text) && normKey(g.text).replace(/[0-9., ]/g, '').length >= 3) {
        /* glued label+tier header (e.g. "التفاصيل 300"): split into two columns */
        var numSpan = g.spans.find(function (s) { return firstNumber(s.text); });
        var labelText = g.text.replace(String(num.raw), '').trim();
        cols.push({ text: String(num.value), center: numSpan ? numSpan.x + (numSpan.w || 0) / 2 : g.x + 14, tier: true });
        cols.push({ text: labelText || g.text, center: g.x1 - 10, label: true });
      } else {
        cols.push({ text: g.text, center: g.center, label: isLabelHeader(g.text) });
      }
    });
    cols.sort(function (a, b) { return a.center - b.center; });
    var labelIdx = cols.findIndex(function (c) { return c.label; });
    if (labelIdx === -1) {
      var arabic = hasArabic(line.text);
      labelIdx = arabic ? cols.length - 1 : 0;
      cols[labelIdx].label = true;
    }
    /* side-by-side tables: split at each label column (RTL: label ends a segment) */
    var segments = [];
    var segStart = 0;
    cols.forEach(function (c, i) {
      if (c.label && i > segStart) {
        segments.push({ cols: cols.slice(segStart, i + 1), labelIdx: i - segStart, score: score });
        segStart = i + 1;
      }
    });
    if (!segments.length || segStart < cols.length) {
      segments = [{ cols: cols, labelIdx: labelIdx, score: score }];
    }
    segments.forEach(function (seg, si) {
      var spacing = seg.cols.length > 1 ? Math.abs(seg.cols[seg.cols.length - 1].center - seg.cols[0].center) / (seg.cols.length - 1) : 70;
      seg.minX = si === 0 ? -Infinity : segments[si - 1].cols[segments[si - 1].labelIdx].center;
      seg.maxX = seg.cols[seg.labelIdx].center + spacing * 0.95;
    });
    return { cols: cols, labelIdx: labelIdx, score: score, segments: segments };
  }
  function lineToHeaderCells(line, header) {
    var cols = header.cols;
    var cells = cols.map(function () { return { spans: [], text: '' }; });
    var spacing = cols.length > 1 ? Math.abs(cols[cols.length - 1].center - cols[0].center) / (cols.length - 1) : 60;
    var labelCol = cols[header.labelIdx];
    var rtl = header.labelIdx === cols.length - 1;
    line.spans.forEach(function (s) {
      var scx = s.x + (s.w || 0) / 2;
      if (header.minX != null && scx <= header.minX) return;
      if (header.maxX != null && scx > header.maxX) return;
      var cx = s.x + (s.w || 0) / 2;
      var best = -1, bestD = Infinity;
      cols.forEach(function (c, i) { var d = Math.abs(c.center - cx); if (d < bestD) { bestD = d; best = i; } });
      var inLabelZone = rtl ? cx > labelCol.center - spacing * 0.55 : cx < labelCol.center + spacing * 0.55;
      var numericSpan = !!firstNumber(s.text) && !hasArabic(s.text);
      if (inLabelZone && best !== header.labelIdx && !numericSpan) best = header.labelIdx;
      /* Arabic label words sitting between the edge value column and the
         label column belong to the label, not to the edge value cell */
      if (!numericSpan && hasArabic(s.text) && best !== header.labelIdx) {
        var edgeVal = rtl ? cols[header.labelIdx - 1] : cols[header.labelIdx + 1];
        if (edgeVal && (rtl ? cx > edgeVal.center + spacing * 0.35 : cx < edgeVal.center - spacing * 0.35)) best = header.labelIdx;
      }
      if (best !== -1 && (bestD <= Math.max(34, spacing * 0.72) || best === header.labelIdx)) cells[best].spans.push(s);
      else cells[header.labelIdx].spans.push(s);
    });
    cells.forEach(function (c, i) {
      c.text = assembleCellText(c.spans);
      if (c.spans.length) {
        c.x = Math.min.apply(null, c.spans.map(function (s) { return s.x; }));
        c.x1 = Math.max.apply(null, c.spans.map(function (s) { return s.x + (s.w || 0); }));
        var spanned = cols.filter(function (col) { return col.center >= c.x - 4 && col.center <= c.x1 + 4; }).length;
        c.colspan = Math.max(1, spanned);
        c.merged = spanned > 1 && i !== header.labelIdx;
      }
    });
    var filledValues = cells.filter(function (c, i) { return i !== header.labelIdx && c.text; }).length;
    return { cells: cells, filledValues: filledValues };
  }
  function isSectionLine(line) {
    var k = normKey(line.text);
    if (!/(سعر|خصم|سعه|سعة|فاتوره|فاتورة|price|staff)/.test(k)) return false;
    var nums = extractNumbers(line.text).length;
    return nums <= 2 && line.text.length >= 10;
  }
  function detectHeading(lines, index) {
    if (!lines.length) return '';
    var med = median(lines.map(function (l) { return l.fontSize; })) || 10;
    var best = '', bestScore = -1;
    lines.slice(0, 8).forEach(function (L, i) {
      var score = (L.fontSize / med) * 2 - i * 0.15;
      if (findSystemByText(L.text, index)) score += 2;
      if (/^[A-Z][A-Z0-9 ]{2,}$/.test(L.text)) score += 1;
      if (score > bestScore && L.text.length <= 80) { bestScore = score; best = L.text; }
    });
    return best;
  }
  function analyzeGeometryPage(page, index, options) {
    options = options || {};
    var items = page.items || [];
    var charCount = items.reduce(function (a, it) { return a + String(it.text || '').length; }, 0);
    var grouped = groupLines(items);
    var lines = grouped.lines;
    var coverage = {
      page: page.page, char_count: charCount, item_count: items.length, line_count: lines.length,
      image_count: page.imageCount || 0, status: 'text', note: ''
    };
    if (charCount < 20 && (page.imageCount || 0) > 0) { coverage.status = 'scanned'; coverage.note = 'صفحة ممسوحة — تحتاج مراجعة يدوية'; }
    else if (charCount < 20) { coverage.status = 'low-text'; coverage.note = 'نص قليل جدًا في الصفحة (قد تكون غلاف قسم)'; }
    var heading = detectHeading(lines, index);
    var tables = [], candidates = [];
    var context = { heading: heading };
    var blocks = [], active = [];
    function closeBlock(b) { if (b && b.rows.length >= 2) blocks.push(b); }
    function closeAll() { active.forEach(closeBlock); active = []; }
    var prevLine = null;
    lines.forEach(function (L, li) {
      /* section titles take precedence over header detection inside a table */
      if (active.length && isSectionLine(L)) {
        var next = [];
        active.forEach(function (b) {
          closeBlock(b);
          next.push({ header: b.header, headerLine: b.headerLine, rows: [], sectionLabel: ((b.sectionLabel || '') + ' ' + L.text).trim(), misses: 0 });
        });
        active = next;
        prevLine = L;
        return;
      }
      var header = headerColumns(L, index, context);
      if (header && active.length && active[0].header.cols.length === header.cols.length) {
        /* a data row whose values coincide with tiers (e.g. Gold deposits)
           must not restart the table when its columns align with the active header */
        var aligned = header.cols.every(function (c, i) { return Math.abs(c.center - active[0].header.cols[i].center) <= 22; });
        if (aligned) header = null;
      }
      if (header) {
        closeAll();
        var prevGroups = prevLine ? spanGroups(prevLine) : [];
        active = (header.segments || [header]).map(function (seg) {
          var segLabel = '';
          prevGroups.forEach(function (g) {
            if ((seg.minX == null || g.center > seg.minX) && (seg.maxX == null || g.center <= seg.maxX)) segLabel = g.text;
          });
          return { header: seg, headerLine: L, rows: [], sectionLabel: segLabel, misses: 0 };
        });
        prevLine = L;
        return;
      }
      if (!active.length) { prevLine = L; return; }
      var stillActive = [];
      active.forEach(function (b) {
        var lc = lineToHeaderCells(L, b.header);
        if (lc.filledValues >= 1) {
          b.rows.push({ line: L, cells: lc.cells });
          b.misses = 0;
          stillActive.push(b);
        } else {
          var prev = b.rows[b.rows.length - 1];
          var labelCell = lc.cells[b.header.labelIdx];
          if (prev && labelCell && labelCell.text && !firstNumber(labelCell.text)) {
            prev.cells[b.header.labelIdx].text = normalizeText(prev.cells[b.header.labelIdx].text + ' ' + labelCell.text);
            prev.cells[b.header.labelIdx].continued = true;
            b.misses = 0;
            stillActive.push(b);
          } else {
            b.misses = (b.misses || 0) + 1;
            if (b.misses >= 2) closeBlock(b); else stillActive.push(b);
          }
        }
      });
      active = stillActive;
      prevLine = L;
    });
    closeAll();
    blocks.forEach(function (b, bi) {
      var headerRow = b.header.cols.map(function (c) { return { text: c.text, colspan: 1 }; });
      var table = {
        id: 'p' + page.page + '-t' + (bi + 1), page: page.page, heading: heading,
        sectionLabel: b.sectionLabel || '',
        contextText: lines.map(function (l) { return l.text; }).join(' ').slice(0, 1200),
        method: 'pdf-geometry', documentId: options.documentId, fileName: options.fileName,
        rows: [headerRow].concat(b.rows.map(function (r) { return r.cells.map(function (c) { return { text: c.text, colspan: c.colspan || 1, merged: !!c.merged }; }); }))
      };
      var out = analyzeTable(table, index, options);
      tables.push({ id: table.id, orientation: out.orientation, rows: table.rows.length, cols: b.header.cols.length });
      candidates = candidates.concat(out.candidates);
    });
    /* text-level facts from non-table lines */
    var blocks = lines.map(function (L) { return { text: L.text, page: page.page, heading: heading, fontSize: L.fontSize }; });
    var textCands = analyzeTextBlocks(blocks, index, options);
    candidates = candidates.concat(textCands);
    /* de-duplicate identical target+value+page candidates from table+text overlap */
    var seen = {}, deduped = [];
    candidates.forEach(function (c) {
      var key = [c.target_key || c.package_id || '', c.type, String(c.value), c.provenance.page].join('|');
      if (seen[key]) return; seen[key] = 1; deduped.push(c);
    });
    return { coverage: coverage, heading: heading, tables: tables, candidates: deduped, lines: lines.map(function (l) { return l.text; }) };
  }
  function analyzeGeometryPages(pages, kb, options) {
    var index = buildEntityIndex(kb);
    var coverage = [], candidates = [], headings = [];
    (pages || []).forEach(function (p) {
      var out = analyzeGeometryPage(p, index, options || {});
      coverage.push(out.coverage); candidates = candidates.concat(out.candidates);
      if (out.heading) headings.push({ page: p.page, heading: out.heading });
    });
    return { coverage: coverage, candidates: candidates, headings: headings, index: index };
  }

  /* ---------------- text blocks: codes, fees, terms, procedures ---------------- */
  function analyzeTextBlocks(blocks, index, options) {
    options = options || {};
    var kb = index.kb;
    var candidates = [];
    var procBuffer = null;
    function flushProc() {
      if (procBuffer && procBuffer.steps.length >= 2) {
        var sysM = findSystemByText(procBuffer.heading + ' ' + procBuffer.title, index);
        candidates.push(makeCandidate({
          type: 'procedure', value: procBuffer.steps.join('\n'), title: procBuffer.title,
          system_id: sysM ? sysM.system.id : null, match_status: sysM ? 'matched' : 'unmatched',
          confidence: sysM ? 0.78 : 0.55,
          provenance: { document_id: options.documentId || null, file_name: options.fileName || null, page: procBuffer.page, heading: procBuffer.heading, method: 'text-procedure', row_context: procBuffer.steps.slice(0, 8), extractor: VERSION }
        }));
      }
      procBuffer = null;
    }
    (blocks || []).forEach(function (b, bi) {
      var text = normalizeText(b.text || ''); if (!text) return;
      var k = normKey(text);
      var heading = b.heading || '';
      var sysM = findSystemByText(heading + ' ' + text, index);
      var ent = matchEntity(text, index, { heading: heading, systemId: sysM && sysM.system.id });
      var prov = { document_id: options.documentId || null, file_name: options.fileName || null, page: b.page != null ? b.page : null, heading: heading || null, method: 'text', row_context: [text], extractor: VERSION, block_index: bi };
      /* procedure steps */
      var stepM = text.match(/^\s*(?:\d+|[٠-٩]+)[\.\-\)]\s*(.+)$/);
      var isProcHead = /(خطوات|اجراءات|إجراءات|المستندات المطلوبه|الأوراق المطلوبة|الاوراق المطلوبه)/.test(k);
      if (isProcHead) { flushProc(); procBuffer = { title: text.replace(/[:：]$/, ''), steps: [], page: b.page, heading: heading }; return; }
      if (stepM && procBuffer) { procBuffer.steps.push(stepM[1]); return; }
      if (stepM && /(يتم|اختيار|الضغط|الدخول|إدخال|ادخال)/.test(k)) {
        if (!procBuffer) procBuffer = { title: heading || 'إجراء مستخرج', steps: [], page: b.page, heading: heading };
        procBuffer.steps.push(stepM[1]); return;
      }
      if (procBuffer && text.length > 12 && !stepM) flushProc();
      /* codes */
      extractCodes(text).forEach(function (code) {
        var target = null, conf = 0.62;
        if (ent.status === 'matched') {
          var field = /الغاء|إلغاء/.test(k) ? 'cancel_code' : 'code';
          target = targetKeyFor(ent.pkg, field); conf = 0.86;
        } else if (sysM) {
          var sys = index.systems.find(function (s) { return s.id === sysM.system.id; });
          var codes = (sys && sys.raw.codes) || [];
          var ci = codes.findIndex(function (c) { return c.code === code; });
          if (ci !== -1) { target = 'code:' + sysM.system.id + ':' + ci + ':value'; conf = 0.9; }
        }
        candidates.push(makeCandidate({
          type: 'code', value: code, target_key: target,
          package_id: ent.pkg ? ent.pkg.id : null, system_id: ent.pkg ? ent.pkg.systemId : (sysM ? sysM.system.id : null),
          match_status: ent.status, match_candidates: ent.candidates, confidence: conf, provenance: prov, field_label: 'كود'
        }));
      });
      /* fees */
      var feeM = text.match(/(رسوم|مقابل|تكلفه|تكلفة|fee)[^0-9]{0,40}(\d[\d,]*(?:\.\d+)?)/i) || text.match(/(\d[\d,]*(?:\.\d+)?)\s*(جنيه|ج\b)[^.\n]{0,30}(رسوم|مقابل|تكلفه)/i);
      if (feeM) {
        var amt = parseNumberToken(feeM[2] && /^\d/.test(feeM[2]) ? feeM[2] : feeM[1]);
        if (amt) {
          var feeTarget = null, feeConf = 0.66;
          if (sysM) {
            var sys2 = index.systems.find(function (s) { return s.id === sysM.system.id; });
            var fees = (sys2 && sys2.raw.fees) || [];
            var fi = fees.findIndex(function (f) { return jaccard(f.name || '', text) > 0.35; });
            if (fi !== -1) { feeTarget = 'fee:' + sysM.system.id + ':' + fi + ':amount'; feeConf = 0.84; }
          }
          candidates.push(makeCandidate({
            type: 'fee', value: amt.value, target_key: feeTarget,
            system_id: sysM ? sysM.system.id : null, match_status: sysM ? 'matched' : 'unmatched',
            confidence: feeConf, provenance: prov, field_label: 'رسوم', fee_name: text.slice(0, 120)
          }));
        }
      }
      /* terms / conditions (sentence-like lines only — table rows are handled by tables) */
      if (/(شرط|ملحوظه|ملحوظة|يجب|لا يجوز|يسمح|غير متاح|موقوف|تنبيه)/.test(k) && text.length >= 25 && extractNumbers(text).length <= 2) {
        candidates.push(makeCandidate({
          type: 'term', value: text, system_id: sysM ? sysM.system.id : null,
          target_key: sysM ? 'sys:' + sysM.system.id + ':conditions' : null,
          match_status: sysM ? 'matched' : 'unmatched', confidence: sysM ? 0.72 : 0.52,
          provenance: prov, field_label: 'شرط/ملحوظة', append: true
        }));
      }
    });
    flushProc();
    candidates.forEach(function (c) { c.comparison = classifyCandidate(c, kb); if (c.type === 'term' && c.target_key) c.comparison = 'new'; });
    return candidates;
  }

  /* ---------------- Excel / CSV / DOCX ---------------- */
  function analyzeWorkbookSheets(sheets, kb, options) {
    options = options || {};
    var index = buildEntityIndex(kb);
    var candidates = [], coverage = [];
    (sheets || []).forEach(function (sh) {
      var rows = (sh.rows || []).map(function (r) { return (r || []).map(function (c) { return c == null ? '' : String(c); }); });
      var merges = sh.merges || [];
      var mergedSet = {};
      merges.forEach(function (m) { for (var r = m.r; r < m.r + (m.rowspan || 1); r++) for (var c = m.c; c < m.c + (m.colspan || 1); c++) mergedSet[r + ':' + c] = m; });
      /* header row = first row (within 6) with a field/package label */
      var headerIdx = 0;
      for (var i = 0; i < Math.min(6, rows.length); i++) {
        if (rows[i].some(function (c) { return looksLikeFieldLabel(c) || isLabelHeader(c); })) { headerIdx = i; break; }
      }
      var tableRows = rows.slice(headerIdx).map(function (r, ri) {
        return r.map(function (c, ci) {
          var m = mergedSet[(ri + headerIdx) + ':' + ci];
          return { text: c, colspan: m ? (m.colspan || 1) : 1, rowspan: m ? (m.rowspan || 1) : 1, merged: !!m && (m.r !== ri + headerIdx || m.c !== ci) };
        });
      });
      var out = analyzeTable({ id: 'sheet-' + (sh.name || '1'), sheet: sh.name || null, heading: sh.name || '', method: 'excel', rows: tableRows, documentId: options.documentId, fileName: options.fileName }, index, options);
      candidates = candidates.concat(out.candidates);
      coverage.push({ sheet: sh.name || null, rows: rows.length, status: 'text', note: 'جدول Excel — ربط الصفوف محفوظ' });
    });
    return { candidates: candidates, coverage: coverage, index: index };
  }
  function parseCsv(text) {
    var rows = [], row = [], cur = '', q = false, i, ch;
    var t = String(text || '').replace(/^\ufeff/, '');
    for (i = 0; i < t.length; i++) {
      ch = t[i];
      if (q) { if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',' || ch === ';' || ch === '\t') { row.push(cur); cur = ''; }
      else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
      else if (ch !== '\r') cur += ch;
    }
    row.push(cur); if (row.some(function (c) { return c.trim(); })) rows.push(row);
    return rows;
  }
  function analyzeCsv(text, kb, options) {
    return analyzeWorkbookSheets([{ name: 'CSV', rows: parseCsv(text) }], kb, options || {});
  }
  function xmlDecode(s) {
    return String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, function (m, n) { return String.fromCharCode(Number(n)); }).replace(/&amp;/g, '&');
  }
  function xmlText(fragment) {
    var out = [], m, re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
    while ((m = re.exec(fragment)) !== null) out.push(xmlDecode(m[1]));
    return normalizeText(out.join(' '));
  }
  function parseDocxXml(xml) {
    var x = String(xml || '');
    var blocks = [], tables = [];
    var tblRe = /<w:tbl(?:\s[^>]*)?>([\s\S]*?)<\/w:tbl>/g, tm;
    var tableSpans = [];
    while ((tm = tblRe.exec(x)) !== null) {
      tableSpans.push([tm.index, tm.index + tm[0].length]);
      var rows = [], trRe = /<w:tr(?:\s[^>]*)?>([\s\S]*?)<\/w:tr>/g, trm;
      while ((trm = trRe.exec(tm[1])) !== null) {
        var cells = [], tcRe = /<w:tc(?:\s[^>]*)?>([\s\S]*?)<\/w:tc>/g, tcm;
        while ((tcm = tcRe.exec(trm[1])) !== null) {
          var gs = tcm[1].match(/<w:gridSpan[^>]*w:val="(\d+)"/);
          var vm = /<w:vMerge(?:\s[^>]*)?\/>|<w:vMerge[^>]*w:val="continue"/.test(tcm[1]);
          cells.push({ text: xmlText(tcm[1]), colspan: gs ? Number(gs[1]) : 1, rowspan: 1, merged: vm });
        }
        if (cells.length) rows.push(cells);
      }
      if (rows.length) tables.push({ rows: rows });
    }
    var pRe = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g, pm;
    while ((pm = pRe.exec(x)) !== null) {
      var insideTable = tableSpans.some(function (sp) { return pm.index > sp[0] && pm.index < sp[1]; });
      if (insideTable) continue;
      var txt = xmlText(pm[1]); if (!txt) continue;
      var style = (pm[1].match(/<w:pStyle[^>]*w:val="([^"]+)"/) || [])[1] || '';
      blocks.push({ text: txt, headingStyle: /heading|title/i.test(style) ? style : null });
    }
    return { blocks: blocks, tables: tables };
  }
  function analyzeDocxXml(xml, kb, options) {
    options = options || {};
    var index = buildEntityIndex(kb);
    var parsed = parseDocxXml(xml);
    var candidates = [];
    var heading = '';
    var textBlocks = parsed.blocks.map(function (b) {
      if (b.headingStyle) heading = b.text;
      return { text: b.text, heading: heading, page: null };
    });
    candidates = candidates.concat(analyzeTextBlocks(textBlocks, index, options));
    parsed.tables.forEach(function (t, i) {
      var out = analyzeTable({ id: 'docx-t' + (i + 1), heading: heading, method: 'word-table', rows: t.rows, documentId: options.documentId, fileName: options.fileName }, index, options);
      candidates = candidates.concat(out.candidates);
    });
    return { candidates: candidates, coverage: [{ sheet: 'Word', rows: parsed.blocks.length, status: 'text', note: 'مستند Word — فقرات وجداول' }], index: index, headings: textBlocks.filter(function (b) { return b.heading; }).map(function (b) { return b.heading; }) };
  }

  /* ---------------- OCR ---------------- */
  function analyzeOcrPages(pages, kb, options) {
    options = options || {};
    var index = buildEntityIndex(kb);
    var candidates = [], coverage = [];
    (pages || []).forEach(function (p) {
      var conf = p.ocrConfidence != null ? Number(p.ocrConfidence) : 0;
      var low = conf < 0.6;
      coverage.push({
        page: p.page, char_count: String(p.text || '').length, status: low ? 'ocr-low' : 'ocr',
        ocr_confidence: conf, note: low ? 'صفحة ممسوحة — تحتاج مراجعة يدوية' : 'تمت قراءة الصفحة بـ OCR'
      });
      if (low && !p.text) return;
      var blocks = String(p.text || '').split(/\n+/).map(function (t) { return { text: t, page: p.page, heading: p.heading || '' }; });
      var cands = analyzeTextBlocks(blocks, index, options);
      cands.forEach(function (c) {
        c.confidence = round3(c.confidence * Math.max(0.25, conf));
        c.low_confidence = c.confidence < LOW_CONFIDENCE;
        c.provenance.method = 'ocr';
        c.provenance.ocr_confidence = conf;
        if (low) c.provenance.manual_review = true;
      });
      candidates = candidates.concat(cands);
    });
    return { candidates: candidates, coverage: coverage, index: index };
  }

  /* ---------------- summaries ---------------- */
  function summarizeCandidates(candidates) {
    var s = { total: candidates.length, by_type: {}, by_comparison: {}, low_confidence: 0, ambiguous: 0, unmatched: 0 };
    candidates.forEach(function (c) {
      s.by_type[c.type] = (s.by_type[c.type] || 0) + 1;
      s.by_comparison[c.comparison] = (s.by_comparison[c.comparison] || 0) + 1;
      if (c.low_confidence) s.low_confidence++;
      if (c.match_status === 'ambiguous') s.ambiguous++;
      if (c.match_status === 'unmatched') s.unmatched++;
    });
    return s;
  }

  return {
    VERSION: VERSION, LOW_CONFIDENCE: LOW_CONFIDENCE, MEDIUM_CONFIDENCE: MEDIUM_CONFIDENCE,
    normalizeText: normalizeText, normKey: normKey, toLatinDigits: toLatinDigits,
    parseNumberToken: parseNumberToken, extractNumbers: extractNumbers, extractCodes: extractCodes,
    buildEntityIndex: buildEntityIndex, matchEntity: matchEntity, findSystemByText: findSystemByText,
    fieldFromLabel: fieldFromLabel, valueFromCell: valueFromCell, currentValueFor: currentValueFor,
    classifyCandidate: classifyCandidate, valuesEqual: valuesEqual,
    analyzeTable: analyzeTable, analyzeGeometryPage: analyzeGeometryPage, analyzeGeometryPages: analyzeGeometryPages,
    analyzeTextBlocks: analyzeTextBlocks, analyzeWorkbookSheets: analyzeWorkbookSheets,
    parseCsv: parseCsv, analyzeCsv: analyzeCsv, parseDocxXml: parseDocxXml, analyzeDocxXml: analyzeDocxXml,
    analyzeOcrPages: analyzeOcrPages, summarizeCandidates: summarizeCandidates,
    _groupLines: groupLines, _headerColumns: headerColumns, _spanGroups: spanGroups
  };
});
