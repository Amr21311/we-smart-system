/* procedures-core — AI 5.0-5 Procedures Assistant.
   Canonical source: scripts/procedures-core-source.js. The build copies it
   byte-identically to the browser lazy bundle + the server copy.
   The index is derived from the LIVE KB at answer time (admin edits show
   immediately); nothing here stores prices/codes of its own. Fees/codes
   link to a procedure only on exact recorded evidence (fee name/object
   inside the procedure text, code string inside the procedure text, or
   an exact service+operation code-DB match) — same-system membership
   alone never makes a fee "this procedure's fee". */
'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WEProceduresCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {

  var ADMISSION = 'المعلومة دي مش موجودة عندي في المصادر المتاحة حاليًا، ومش هقدر أأكدها لك';

  function digits(s) {
    return String(s == null ? '' : s).replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); })
      .replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); });
  }
  function norm(s) {
    return digits(s).toLowerCase()
      .replace(/[\u064B-\u0652\u0640]/g, '')
      .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
      .replace(/[؟?،؛:!]+/g, ' ').replace(/[^a-z0-9\u0600-\u06FF*#]+/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  /* Franco-Arabic procedure vocabulary -> Arabic, word-boundary mapped.
     Kept in the lazy core so the eager chat bundle does not grow. */
  var FRANCO = {
    egra2at: 'اجراءات', egra2: 'اجراء', ijra2at: 'اجراءات', ezay: 'ازاي', ezzay: 'ازاي', izzay: 'ازاي',
    a3mel: 'اعمل', aamel: 'اعمل', a3ml: 'اعمل', eh: 'ايه', eih: 'ايه', el: 'ال', wel: 'وال', w: 'و',
    wara2: 'ورق', waraq: 'ورق', mostanadat: 'مستندات', mostanad: 'مستند', matloub: 'مطلوب', matlouba: 'مطلوبه',
    na2l: 'نقل', naql: 'نقل', melkeya: 'ملكيه', melkeyet: 'ملكيه', melkia: 'ملكيه', khat: 'خط', khatt: 'خط',
    khatwa: 'خطوه', khatwat: 'خطوات', alghi: 'الغي', alghy: 'الغي', elghi: 'الغي', ilghay: 'الغاء', elghay: 'الغاء',
    taghyeer: 'تغيير', taghyir: 'تغيير', raqam: 'رقم', raqm: 'رقم', rosom: 'رسوم', rosoom: 'رسوم', rosum: 'رسوم',
    kod: 'كود', code: 'كود', fees: 'رسوم', fee: 'رسوم', ba2a: 'باقه', baqa: 'باقه', pakage: 'باقه',
    ashtarek: 'اشترك', eshtrak: 'اشتراك', ishtirak: 'اشتراك', a2fel: 'اقفل', afel: 'قفل', afta7: 'افتح', fata7: 'فتح',
    mahfaza: 'محفظه', wallet: 'محفظه', ardy: 'ارضي', aardi: 'ارضي', mobayl: 'موبايل', mobile: 'موبايل',
    shari7a: 'شريحه', sharee7a: 'شريحه', day3a: 'ضايعه', da3et: 'ضاعت', astabdel: 'استبدل', estebdal: 'استبدال',
    metawaffi: 'متوفي', motawaffi: 'متوفي', wafa: 'وفاه', warith: 'وارث', tawkeel: 'توكيل', far3: 'فرع',
    'ba3den': 'بعدين', kamel: 'كمل', kammel: 'كمل', tamam: 'تمام', shukran: 'شكرا', shokran: 'شكرا',
    tab: 'طب', wenta: 'وانت', arou7: 'اروح', aroh: 'اروح', agib: 'اجيب', ageb: 'اجيب', adfa3: 'ادفع',
    kam: 'كام', fat7: 'فتح', ma7faza: 'محفظه', ma7fazet: 'محفظه', aghayar: 'اغير', agra2at: 'اجراءات',
    bara: 'خارج', '3o2ar': 'عقار', shre7ty: 'شريحتي', astabdelha: 'استبدلها', metwafi: 'متوفي',
    yom: 'يوم', wafah: 'وفاه', ekhtar: 'اخطار', ikhtar: 'اخطار', beyebda2o: 'يبدا', wala: 'ولا',
    wa7ed: 'واحد', beta3: 'بتاع', el55: '55', awra2: 'اوراق', wara2ha: 'ورقها', rosomha: 'رسومها',
    gold: 'gold', space: 'space', onehome: 'onehome', telephonet: 'telephonet', indigo: 'indigo', fv: 'ارضي', mnp: 'نقل الرقم'
  };
  function mapFranco(raw) {
    var s = ' ' + digits(raw).toLowerCase() + ' ';
    return s.replace(/[a-z0-9]+/g, function (w) {
      if (FRANCO[w]) return FRANCO[w];
      if (/^el[a-z0-9]{2,}$/.test(w) && FRANCO[w.slice(2)]) return 'ال' + FRANCO[w.slice(2)];
      if (/^wel[a-z0-9]{2,}$/.test(w) && FRANCO[w.slice(3)]) return 'وال' + FRANCO[w.slice(3)];
      return w;
    }).trim();
  }
  function toks(s) { var n = norm(s); return n ? n.split(' ') : []; }
  var STOP = {};
  ('ال في من الي علي عن مع او و ما لا لم لن هو هي انا احنا العميل عميل خدمه الخدمه نظام النظام باقه الباقه باقات خط الخط ' +
   'we وي ايه ازاي عايز عاوز اريد اجراءات اجراء خطوات خطوه طريقه طريقة اوراق ورق مستندات مطلوب المطلوب رسوم رسم كود اكواد ' +
   'اعمل عمل يعمل يتم تقديم طلب الطلب حاله عند بعد قبل خلال حسب بين لدي لديه لها له فيه فيها عليه عليها بتاع بتاعه دي ده ' +
   'the a an of for to in on and or').split(/\s+/).forEach(function (w) { STOP[norm(w)] = 1; });
  var SYN = { 'انقل': 'نقل', 'احول': 'نقل', 'رقمي': 'رقم', 'خطي': 'خط', 'لشبكه': 'شبكات', 'شبكه': 'شبكات',
    'استبدل': 'استبدال', 'اغير': 'تغيير', 'غير': 'تغيير', 'افتح': 'تعاقد', 'اقفل': 'انهاء', 'الغي': 'الغاء', 'ضاعت': 'استبدال' };
  function stemTok(t) {
    if (STOP[t]) return t;
    if (/^ال/.test(t) && t.length >= 5) t = t.slice(2);
    if (/تي$/.test(t) && t.length >= 5) t = t.slice(0, -2) + 'ه';
    else if (/ها$/.test(t) && t.length >= 5) t = t.slice(0, -2);
    return SYN[t] || t;
  }
  function distinctive(s) {
    return toks(s).map(stemTok).filter(function (t) { return t.length >= 2 && !STOP[t] && !/^\d+$/.test(t); });
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function money(v) {
    var n = Number(v);
    if (!isFinite(n)) return null;
    return n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
  }

  var OPS = [
    ['deceased', /متوفي|وفاه|الوفاه|حيازه مؤقته/],
    ['ownership', /نقل ملكيه|تنازل|ملكيه الخط/],
    ['reactivate', /اعاده تفعيل|إعادة تفعيل|تفعيل المحفظه من جديد|تشغيل من جديد/],
    ['close', /اغلاق محفظه|قفل محفظه|الغاء محفظه|الغي محفظه|انهاء.*خط|استغناء|فصل الخط|رفع الخط|اقفل.*خط|قفل.*خط/],
    ['cancel', /الغاء|إلغاء|الغي|ألغي|الغاء الخدمه|الغاء الباقه/],
    ['porting', /نقل الرقم.*شبك|نقل الرقم الي|mnp|تحويل الرقم لشبكه/],
    ['number-change', /تغيير الرقم|تغيير رقم|اغير الرقم|اغير رقمي|تغيير رقمي/],
    ['address-transfer', /نقل الخط داخل|نقل الخط خارج|نقل الخط.*عقار|نقل الخدمه لعنوان/],
    ['sim-replace', /استبدال شريحه|شريحه.*ضاعت|شريحه.*ضايعه|esim/],
    ['subscribe', /الاشتراك|اشتراك|اشترك|تعاقد|التعاقد|فتح خط|خط جديد|تفعيل|انشاء حساب|فتح محفظه|انشاء محفظه/],
    ['installment', /تقسيط|اقساط|أقساط|قسط/],
    ['discount', /خصم الموظفين|طلب خصم/],
    ['inquiry', /الاستعلام|استعلام عن/],
    ['complaint', /شكوي|شكوى/],
    ['certificate', /شهاده|براءه ذمه|مخالصه/],
    ['voucher', /قسيمه|voucher|كوبون/],
  ];
  function operationOf(text) {
    var n = norm(text);
    for (var i = 0; i < OPS.length; i++) if (OPS[i][1].test(n)) return OPS[i][0];
    return 'other';
  }
  function opCompatible(a, b) {
    if (!a || !b || a === 'other' || b === 'other') return true;
    if (a === b) return true;
    var fam = { cancel: 'end', close: 'end', subscribe: 'start', reactivate: 'start' };
    return !!(fam[a] && fam[a] === fam[b] && a !== 'reactivate' && b !== 'reactivate');
  }

  function feeRecord(f, system, i, general) {
    return {
      id: general ? ('fee-general:' + i) : ('fee:' + system.id + ':' + i),
      system_id: general ? null : system.id,
      system_name: general ? 'إجراءات عامة' : (system.name_ar || system.name || system.id),
      name: f.name || '',
      amount_incl: (f.amount_incl == null ? null : Number(f.amount_incl)),
      amount_excl: (f.amount_excl == null ? null : Number(f.amount_excl)),
      notes: f.notes || f.note || '',
      note: f.note || f.notes || '',
      reviewed_at: f.reviewed_at || '2026-12-05',
      source_type: f.source_type || 'بيانات الشركة الرسمية',
      approval_status: (!general && system.availability === 'grandfather') ? 'موقوفة — مرجع فقط' : 'مسجلة'
    };
  }
  function codeEntitiesOf(input) {
    if (input.codeEntities) return input.codeEntities;
    if (input.codeDb && input.codeDb.entities) return input.codeDb.entities;
    return [];
  }
  var CODE_RE = /\*[0-9][0-9*#]*#/g; /* bare 3-digit numbers are prices/amounts, never codes (adversarial 5.0-5) */
  function extractCodes(text) {
    var out = [], seen = {};
    String(text || '').replace(CODE_RE, function (m) {
      if (!seen[m]) { seen[m] = 1; out.push(m); }
      return m;
    });
    return out;
  }
  var FEE_GENERIC = {};
  ('رسم رسوم مصاريف تكلفه مبلغ قيمه سعر اسعار شامل الضريبه شهري سنوي مره واحده').split(/\s+/)
    .forEach(function (w) { FEE_GENERIC[norm(w)] = 1; });

  function linkFees(proc, fees) {
    var titleT = distinctive(proc.title);
    var bodyT = distinctive(proc.title + ' ' + proc.steps.join(' ') + ' ' + proc.documents.join(' ') + ' ' + proc.notes + ' ' + proc.keywords.join(' '));
    var bodySet = {}; bodyT.forEach(function (t) { bodySet[t] = 1; });
    var titleSet = {}; titleT.forEach(function (t) { titleSet[t] = 1; });
    var out = [], seen = {};
    fees.forEach(function (f) {
      var inScope = proc.system_id ? (f.system_id === proc.system_id) : (f.system_id === null);
      if (!inScope) return;
      var ft = distinctive(f.name).filter(function (t) { return !FEE_GENERIC[t]; });
      if (!ft.length) return;
      var inTitle = ft.every(function (t) { return titleSet[t]; });
      var inBody = ft.every(function (t) { return bodySet[t]; });
      var bodyText = digits(proc.title + ' ' + proc.steps.join(' ') + ' ' + proc.documents.join(' ') + ' ' + proc.notes);
      var amtInText = f.amount_incl != null && bodyText.indexOf(String(f.amount_incl)) >= 0;
      var strongSingle = ft.length === 1 && /^(cpe|ont|stb|دمغه|مقايسه|تنازل)$/.test(ft[0]) && titleSet[ft[0]];
      if (proc.operation === 'deceased' && !amtInText) return; /* deceased-owner fee is not recorded in its procedure text */
      if (!(inTitle || (inBody && ft.length >= 2 && amtInText) || strongSingle)) return;
      var key = norm(f.name) + '|' + f.amount_incl + '|' + f.amount_excl;
      if (seen[key]) return;
      seen[key] = 1;
      var lf = {}; Object.keys(f).forEach(function (k) { lf[k] = f[k]; }); lf.basis = inTitle ? 'fee-name-in-title' : 'fee-object-in-procedure-text'; out.push(lf);
    });
    return out;
  }
  function linkCodes(proc, entities) {
    var text = proc.title + ' ' + proc.steps.join(' ') + ' ' + proc.documents.join(' ') + ' ' + proc.notes;
    var out = [], seen = {};
    extractCodes(digits(text)).forEach(function (code) {
      var matches = entities.filter(function (e) { return digits(e.code) === code; });
      var scoped = matches.filter(function (e) { return !proc.system_id || e.system_id === proc.system_id; });
      var pick = scoped;
      if (pick.length) {
        pick.forEach(function (e) {
          if (seen[e.id]) return; seen[e.id] = 1;
          out.push({ code: e.code, code_id: e.id, system_id: e.system_id, usage: e.usage || e.service || '',
            operation: e.operation || null, approval_status: e.approval_status || 'قيد التأكيد', basis: 'code-string-in-procedure-text' });
        });
      }
    });
    if (/دليل/.test(proc.title) && /\b140\b/.test(digits(text)) && !seen['dir140']) {
      seen['dir140'] = 1;
      out.push({ code: '140', code_id: null, system_id: proc.system_id, usage: proc.title,
        operation: null, approval_status: 'رقم خدمة مسجل — غير مسجل في قاعدة الأكواد', basis: 'directory-number-in-title' });
    }
    /* exact service+operation match inside the same system */
    if (proc.system_id && proc.operation !== 'other') {
      var titleSet = {}; distinctive(proc.title + ' ' + proc.keywords.join(' ')).forEach(function (t) { titleSet[t] = 1; });
      entities.forEach(function (e) {
        if (e.system_id !== proc.system_id || seen[e.id]) return;
        var eop = e.operation || operationOf(e.usage || e.service || '');
        if (eop !== proc.operation) return;
        var ut = distinctive(e.usage || e.service || '');
        if (ut.length < 2 || !ut.every(function (t) { return titleSet[t]; })) return;
        seen[e.id] = 1;
        out.push({ code: e.code, code_id: e.id, system_id: e.system_id, usage: e.usage || e.service || '',
          operation: e.operation || null, approval_status: e.approval_status || 'قيد التأكيد', basis: 'service-operation-exact' });
      });
    }
    return out;
  }
  function linkConflicts(proc, conflicts) {
    var titleT = distinctive(proc.title);
    var codeStrings = proc.linked_codes.map(function (c) { return c.code; });
    var feeToks = [];
    proc.linked_fees.forEach(function (l) { distinctive(l.name).forEach(function (t) { feeToks.push(t); }); });
    var out = [];
    (conflicts || []).forEach(function (c) {
      if (c.status && c.status !== 'open') return;
      var topic = norm(c.topic || '');
      var detail = norm((c.topic || '') + ' ' + (c.detail || ''));
      var hit = false, basis = '';
      codeStrings.forEach(function (code) { if (code && detail.indexOf(digits(code)) >= 0) { hit = true; basis = 'code-in-conflict'; } });
      if (!hit && feeToks.length) {
        var feeHit = feeToks.filter(function (t) { return topic.indexOf(t) >= 0; }).length;
        if (feeHit >= 2) { hit = true; basis = 'fee-object-in-conflict-topic'; }
      }
      if (!hit) {
        var titleHit = titleT.filter(function (t) { return topic.indexOf(t) >= 0; }).length;
        if (titleHit >= 2) { hit = true; basis = 'procedure-title-in-conflict-topic'; }
      }
      if (!hit && proc.system_id && /خصم الموظفين/.test(norm(proc.title)) && /موظفين|staff/.test(topic)) {
        hit = true; basis = 'staff-discount-conflict';
      }
      if (hit) out.push({ id: c.id, topic: c.topic || '', status: c.status || 'open', basis: basis });
    });
    return out;
  }

  function cleanText(v) {
    return String(v == null ? '' : v)
      .replace(/\s*\(رابط الويكي\)/g, '')
      .replace(/https?:\/\/\S*sp-wiki\S*/gi, '')
      .replace(/\s+/g, ' ').trim();
  }
  function buildIndex(input) {
    input = input || {};
    var systems = input.systems || [];
    var general = input.general || {};
    var entities = codeEntitiesOf(input);
    var conflicts = input.conflicts || general.conflicts || [];
    var sysById = {};
    systems.forEach(function (s) { sysById[s.id] = s; });
    var fees = [];
    systems.forEach(function (s) { (s.fees || []).forEach(function (f, i) { fees.push(feeRecord(f, s, i, false)); }); });
    (general.fees || []).forEach(function (f, i) { fees.push(feeRecord(f, null, i, true)); });
    var procedures = [];
    function addProc(p, system, i) {
      var succId = system ? (system.successor_id || system.successor || null) : null;
      var succ = succId ? sysById[succId] : null;
      var rec = {
        id: p.id || (system ? ('proc:' + system.id + ':' + i) : ('proc-general:' + i)),
        system_id: system ? system.id : null,
        system_name: system ? (system.name_ar || system.name || system.id) : 'إجراءات عامة',
        availability: system ? (system.availability || 'current') : 'current',
        successor_id: succId,
        successor_name: succ ? (succ.name_ar || succ.name || succ.id) : null,
        title: cleanText(p.title || ''),
        steps: (p.steps || []).map(cleanText),
        documents: (p.documents || []).map(cleanText),
        notes: cleanText(p.notes || ''),
        keywords: (p.keywords || []).slice(),
        category: p.category || '',
        operation: operationOf((p.title || '') + ' ' + (p.keywords || []).join(' ')),
        source_type: p.source_type || 'بيانات الشركة الرسمية',
        reviewed_at: p.reviewed_at || '2026-12-05',
        approval_status: (system && system.availability === 'grandfather') ? 'موقوفة — مرجع فقط' : 'مسجلة',
        linked_fees: [], linked_codes: [], conflicts: []
      };
      rec.linked_fees = linkFees(rec, fees);
      rec.linked_codes = linkCodes(rec, entities);
      rec.conflicts = linkConflicts(rec, conflicts);
      procedures.push(rec);
      return rec;
    }
    var sysCount = 0;
    systems.forEach(function (s) { (s.procedures || []).forEach(function (p, i) { addProc(p, s, i); sysCount++; }); });
    var genCount = 0;
    (general.procedures || []).forEach(function (p, i) { addProc(p, null, i); genCount++; });
    var byId = {}, feesBySystem = {}, procsBySystem = {};
    procedures.forEach(function (p) {
      byId[p.id] = p;
      var k = p.system_id || 'general';
      (procsBySystem[k] = procsBySystem[k] || []).push(p);
    });
    fees.forEach(function (f) {
      var k = f.system_id || 'general';
      (feesBySystem[k] = feesBySystem[k] || []).push(f);
    });
    var stats = {
      procedures: procedures.length, system_procedures: sysCount, general_procedures: genCount,
      steps: procedures.reduce(function (a, p) { return a + p.steps.length; }, 0),
      documents: procedures.reduce(function (a, p) { return a + p.documents.length; }, 0),
      fees: fees.length,
      with_documents: procedures.filter(function (p) { return p.documents.length; }).length,
      with_linked_fees: procedures.filter(function (p) { return p.linked_fees.length; }).length,
      with_linked_codes: procedures.filter(function (p) { return p.linked_codes.length; }).length
    };
    var tokCache = {}, knownToks = {};
    procedures.forEach(function (p) {
      var titleT = distinctive(p.title), kwT = distinctive(p.keywords.join(' '));
      tokCache[p.id] = { titleT: titleT, kwT: kwT,
        bodyT: distinctive(p.steps.join(' ') + ' ' + p.documents.join(' ') + ' ' + p.notes),
        normTitle: norm(p.title) };
      titleT.concat(kwT).forEach(function (t) { knownToks[t] = 1; });
    });
    return { procedures: procedures, fees: fees, byId: byId, feesBySystem: feesBySystem,
      procsBySystem: procsBySystem, sysById: sysById, stats: stats,
      tokCache: tokCache, knownToks: knownToks };
  }

  var GAP_PATTERNS = [
    { id: 'we-pay-opening', re: /(فتح|انشاء|إنشاء|تفعيل جديد).{0,24}(محفظه|we pay|محفظة)|محفظه.{0,16}(جديده|جديد)/,
      label: 'فتح محفظة WE Pay',
      nearest: ['إغلاق محفظة WE Pay', 'إعادة تفعيل المحفظة'] },
    { id: 'internal-system-transfer', re: /(انقل|نقل|حوّل|حول).{0,40}(من|ل).{0,40}(onehome|space|gold|life|sonic|سبيس|لايف|وان هوم)|(تحويل|ترحيل).{0,30}من.{0,30}(space|life|onehome|gold|سبيس|لايف).{0,24}(ل|الي|إلى).{0,24}(space|life|onehome|gold|سبيس|لايف)|نقل داخلي.*(سنترال|نظام)|من سنترال.*لسنترال/,
      label: 'النقل الداخلي بين الأنظمة/السنترالات',
      nearest: [] }
  ];
  function match(idx, query, opts) {
    opts = opts || {};
    var mapped = mapFranco(query);
    var q = norm(mapped);
    var qToks = distinctive(mapped);
    var op = operationOf(mapped);
    var deceasedQ = /متوفي|وفاه|الوفاه|حيازه مؤقته/.test(q);
    var foreignerQ = /اجنبي|أجنبي|اجانب|foreigner/.test(q);
    for (var gi = 0; gi < GAP_PATTERNS.length; gi++) {
      var g = GAP_PATTERNS[gi];
      if (g.re.test(q) && !(g.id === 'we-pay-opening' && /اعاده تفعيل|إعادة تفعيل|اغلاق|إغلاق/.test(q))) {
        return { kind: 'gap', gap: g.id, label: g.label, nearest: nearestTitles(idx, qToks, 3), best: null, score: 0 };
      }
    }
    var exactProc = null;
    idx.procedures.forEach(function (p) {
      if (opts.system_id && p.system_id !== opts.system_id) return;
      var nt = idx.tokCache[p.id].normTitle;
      if (nt && q.indexOf(nt) >= 0) {
        if (!exactProc || nt.length > idx.tokCache[exactProc.id].normTitle.length) exactProc = p;
      }
    });
    if (exactProc) return { kind: 'match', best: exactProc, candidates: [exactProc], score: 100 };
    var ALIASES = [
      ['telephonet', /telephonet|تيليفونت|تليفونت/], ['indigo-home', /indigo home|انديجو هوم/],
      ['indigo-open', /indigo open|انديجو اوبن/], ['indigo-cl', /indigo cl|انديجو سي ال/],
      ['indigo-plus', /indigo plus|انديجو بلس/], ['we-gold', /we gold|\bgold\b|جولد/],
      ['we-space', /we space|\bspace\b|سبيس/], ['we-onehome', /onehome|وان هوم/],
      ['we-life', /we life|\blife\b|لايف/], ['we-pay', /we pay|محفظه/],
      ['nitro-x', /nitro x|نيترو اكس/], ['we-ardy-home', /ardy|ارضي منزلي/]
    ];
    var namedSystem = opts.system_id || null;
    if (!namedSystem) {
      for (var ai = 0; ai < ALIASES.length; ai++) {
        if (ALIASES[ai][1].test(q) && idx.sysById[ALIASES[ai][0]]) { namedSystem = ALIASES[ai][0]; break; }
      }
    }
    if (namedSystem && !opts.system_id && /(اجراءات|إجراءات)/.test(q)) {
      var sysProcs = idx.procsBySystem[namedSystem] || [];
      var restToks = qToks.filter(function (t) {
        return ['gold','space','life','telephonet','indigo','home','open','plus','pay','nitro','ardy','جولد','سبيس','لايف','تيليفونت','تليفونت','انديجو','هوم','محفظه'].indexOf(t) === -1;
      });
      if (sysProcs.length && restToks.length <= 1) {
        return { kind: 'system', system_id: namedSystem, best: sysProcs[0], candidates: sysProcs, score: 99 };
      }
      opts = { system_id: namedSystem };
    }
    /* unknown distinctive subject guard: a distinctive query token
       that appears in NO procedure title/keyword (e.g. الذهبية in
       «الشريحة الذهبية») means the named subject is not recorded —
       abstain instead of substituting a partial-token procedure. */
    if (!opts.system_id) {
      var knownToks = idx.knownToks;
      var opToks = { 'عامه':1,'عام':1,'اجراءات':1,'تفعيل':1,'الغاء':1,'اشتراك':1,'تعاقد':1,'نقل':1,'تغيير':1,'استبدال':1,'اغلاق':1,'فتح':1,'انشاء':1,'طلب':1,'ازاي':1,'عايز':1,'محتاج':1,'افتح':1,'اقفل':1,'تعاقد':1,'انهاء':1,'مطلوبه':1,'مطلوب':1,'اوراق':1,'مستندات':1,'عميل':1,'خط':1,'موبايل':1,'اجنبي':1,'اجانب':1,'عنوان':1,'تاني':1,'دقائق':1,'بتيجي':1,'كلها':1,'بالترتيب':1,'متختصرش':1,'كام':1,'بكام':1,'هي':1,'هو':1 };
      var unknownToks = qToks.filter(function (t) { return !knownToks[t] && !opToks[t] && t.length >= 3; });
      var hasProcShape = /(اجراءات|خطوات|اوراق|مستندات|ازاي|طريقه)/.test(q);
      var exactTitle = idx.procedures.some(function (p) { var nt2 = idx.tokCache[p.id].normTitle; return nt2 && q.indexOf(nt2) >= 0; }) || /(نقل الرقم|انقل رقمي|استبدال شريحه|شريحتي|ضاعت)/.test(q);
      if (hasProcShape && unknownToks.length && qToks.length <= 6 && !exactTitle && !foreignerQ) {
        return { kind: 'unknown', best: null, nearest: nearestTitles(idx, qToks, 3), candidates: [], score: 0, unknown_tokens: unknownToks };
      }
    }
    var scored = idx.procedures.map(function (p) {
      if (opts.system_id && p.system_id !== opts.system_id) return { p: p, score: -1 };
      var tc = idx.tokCache[p.id];
      var titleT = tc.titleT, kwT = tc.kwT, bodyT = tc.bodyT;
      var score = 0, titleHits = 0;
      qToks.forEach(function (t) {
        if (titleT.indexOf(t) >= 0) { score += 3; titleHits++; }
        else if (kwT.indexOf(t) >= 0) score += 2;
        else if (bodyT.indexOf(t) >= 0) score += 1;
      });
      if (titleT.length && titleT.every(function (t) { return qToks.indexOf(t) >= 0; })) score += 6 + titleT.length;
      if (tc.normTitle && q.indexOf(tc.normTitle) >= 0) score += 20;
      if (!p.system_id && /اجراءات عامه/.test(q)) score += 8;
      if (op !== 'other' && p.operation === op) score += 2;
      if (op === 'subscribe' && /(تعاقد|اشتراك)/.test(norm(p.title))) score += 4;
      if (op !== 'other' && p.operation !== 'other' && !opCompatible(op, p.operation)) score -= 8;
      if (p.operation === 'deceased' && !deceasedQ) score -= 20;
      if (/اجنبي|أجنبي/.test(norm(p.title)) && !foreignerQ) score -= 20;
      if (/اجنبي|أجنبي/.test(norm(p.title)) && foreignerQ) score += 6;
      if (opts.system_id && p.system_id === opts.system_id) score += 2;
      return { p: p, score: score, titleHits: titleHits };
    }).filter(function (x) { return x.score > 0; })
      .sort(function (a, b) { return b.score - a.score; });
    var best = scored[0] || null;
    /* explicit unknown subject: distinctive query tokens with no title hit
       anywhere must abstain instead of substituting a token-overlap hit */
    var anyTitleHit = scored.some(function (x) { return x.titleHits > 0; });
    var strong = best && (best.titleHits >= 1 && best.score >= 5 || best.score >= 9);
    if (!best || !strong || !anyTitleHit) {
      return { kind: 'unknown', best: null, nearest: nearestTitles(idx, qToks, 3),
        candidates: scored.slice(0, 3).map(function (x) { return x.p; }), score: best ? best.score : 0 };
    }
    return { kind: 'match', best: best.p, score: best.score,
      candidates: scored.slice(0, 5).map(function (x) { return x.p; }) };
  }
  function nearestTitles(idx, qToks, n) {
    return idx.procedures.map(function (p) {
      var t = idx.tokCache[p.id].titleT;
      var hits = qToks.filter(function (x) { return t.indexOf(x) >= 0; }).length;
      return { title: p.title, system_id: p.system_id, hits: hits };
    }).filter(function (x) { return x.hits > 0; })
      .sort(function (a, b) { return b.hits - a.hits; }).slice(0, n);
  }

  function feeLine(f) {
    var amt = null;
    if (f.amount_incl != null) amt = money(f.amount_incl) + ' ج شامل الضريبة';
    else if (f.amount_excl != null) amt = money(f.amount_excl) + ' ج قبل الضريبة';
    var h = '<div class="chat-fee">💰 <b>' + esc(f.name) + '</b>' +
      (amt ? ' : <b>' + esc(amt) + '</b>' : ' : حسب الشروط المسجلة — تُؤكد من الفرع') +
      (f.approval_status.indexOf('موقوفة') === 0 ? ' <span class="badge gf">موقوفة — مرجع فقط</span>' : '');
    if (f.notes) h += '<div class="chat-note">تفصيل مسجل: ' + esc(f.notes) + '</div>';
    return h + '</div>';
  }
  function codeLine(c) {
    var badge = c.approval_status === 'approved'
      ? '<span class="badge ok">معتمد</span>'
      : '<span class="badge warn">' + esc(c.approval_status) + '</span>';
    return '<div class="chat-code">📟 <b dir="ltr">' + esc(c.code) + '</b> ' + badge +
      (c.usage ? '<div class="chat-note">' + esc(c.usage) + '</div>' : '') + '</div>';
  }
  function conflictLines(p) {
    if (!p.conflicts.length) return '';
    return p.conflicts.map(function (c) {
      return '<div class="chat-warn">⚠️ فيه تعارض مسجل لسه مفتوح مرتبط بالإجراء ده (' + esc(c.topic) +
        ') — المعروض هو المسجل حاليًا، وأكّد الرقم المتأثر من BSS/السيستم الحي قبل التنفيذ.</div>';
    }).join('');
  }
  function gfBanner(p) {
    if (p.availability !== 'grandfather') return '';
    return '<div class="chat-warn">🕰️ نظام ' + esc(p.system_name) + ' موقوف (Grandfather) — الإجراء ده مرجع للمشتركين فيه فعليًا بس، ومش متاح الاشتراك فيه أو التحويل إليه.' +
      (p.successor_name ? ' البديل الحالي: <b>' + esc(p.successor_name) + '</b>.' : '') + '</div>';
  }
  function renderProcedure(idx, p, opts) {
    opts = opts || {};
    var h = '<div class="chat-proc">' + gfBanner(p) +
      '<div class="chat-proc-title">🧭 <b>' + esc(p.title) + '</b>' +
      (p.system_id ? ' <span class="chat-note">(' + esc(p.system_name) + ')</span>' : '') + '</div>';
    if (opts.focus === 'documents' || !opts.focus) {
      if (p.documents.length) {
        h += '<div><b>📋 الأوراق/المستندات المطلوبة:</b><ul>' +
          p.documents.map(function (d) { return '<li>' + esc(d) + '</li>'; }).join('') + '</ul></div>';
      } else if (opts.focus === 'documents') {
        h += '<div>مفيش مستندات مسجلة للإجراء ده في البيانات الحالية، ومش هقدر أأكد أي ورق إضافي غير مسجل.</div>';
      }
    }
    if (!opts.focus || opts.focus === 'steps' || opts.focus === 'next' || (opts.focus === 'documents' && (!p.documents.length || p.operation === 'deceased'))) {
      h += '<div><b>الخطوات بالترتيب (' + p.steps.length + '):</b><ol>' +
        p.steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol></div>';
    }
    if (p.notes && !opts.focus) h += '<div class="chat-note">📌 ملاحظة مسجلة: ' + esc(p.notes) + '</div>';
    if (!opts.focus || opts.focus === 'fees') {
      if (p.linked_fees.length) {
        h += '<div><b>💰 الرسوم المرتبطة بالإجراء:</b>' + p.linked_fees.map(function (l) { return feeLine(l); }).join('') + '</div>';
      } else if (opts.focus === 'fees') {
        h += '<div>مفيش رسم مسجل مرتبط بالإجراء ده في البيانات الحالية، ومش هقدر أأكد أي مبلغ غير مسجل.</div>';
      }
    }
    if (!opts.focus || opts.focus === 'codes') {
      if (p.linked_codes.length) {
        h += '<div><b>📟 الأكواد المرتبطة بالإجراء:</b>' + p.linked_codes.map(codeLine).join('') + '</div>';
      } else if (opts.focus === 'codes') {
        h += '<div>مفيش كود مسجل للإجراء ده في البيانات الحالية، ومش هقدر أأكد أي كود غير مسجل.</div>';
      }
    }
    h += conflictLines(p);
    h += '<div class="chat-src">المصدر: ' + esc(p.source_type) + ' — آخر مراجعة ' + esc(p.reviewed_at) +
      ' — حالة الاعتماد: ' + esc(p.approval_status) + '.</div></div>';
    return h;
  }
  function renderSystemList(idx, systemId) {
    var sys = idx.sysById[systemId];
    var list = idx.procsBySystem[systemId] || [];
    if (!sys) return '';
    var h = '<div class="chat-proc">';
    if (sys.availability === 'grandfather') {
      var succ = (sys.successor_id || sys.successor) ? idx.sysById[sys.successor_id || sys.successor] : null;
      h += '<div class="chat-warn">🕰️ نظام ' + esc(sys.name_ar || sys.name || sys.id) + ' موقوف (Grandfather) — إجراءاته مرجع للمشتركين فيه فعليًا بس، ومش متاح الاشتراك فيه أو التحويل إليه.' +
        (succ ? ' البديل الحالي: <b>' + esc(succ.name_ar || succ.name || succ.id) + '</b>.' : '') + '</div>';
    }
    h += '<div class="chat-proc-title">🧭 <b>إجراءات ' + esc(sys.name_ar || sys.name || sys.id) + '</b> (' + list.length + ')</div>';
    if (!list.length) h += '<div>مفيش إجراءات مسجلة للنظام ده في البيانات الحالية — ' + ADMISSION + '.</div>';
    else h += '<ol>' + list.map(function (p) { return '<li>' + esc(p.title) + '</li>'; }).join('') + '</ol>' +
      '<div class="chat-note">قولي اسم الإجراء اللي عايز خطواته ومستنداته ورسومه وكوده بالتفصيل.</div>';
    return h + '</div>';
  }
  function renderSystemFees(idx, systemId) {
    var sys = idx.sysById[systemId];
    var list = idx.feesBySystem[systemId] || [];
    if (!sys) return '';
    var h = '<div class="chat-proc"><div class="chat-proc-title">💰 <b>رسوم نظام ' + esc(sys.name_ar || sys.name || sys.id) + '</b> (' + list.length + ')</div>';
    if (sys.availability === 'grandfather') {
      var succ = (sys.successor_id || sys.successor) ? idx.sysById[sys.successor_id || sys.successor] : null;
      h += '<div class="chat-warn">🕰️ النظام موقوف — الرسوم دي مرجع للمشتركين فيه فعليًا بس.' +
        (succ ? ' البديل الحالي: <b>' + esc(succ.name_ar || succ.name || succ.id) + '</b>.' : '') + '</div>';
    }
    if (!list.length) h += '<div>مفيش رسوم مسجلة للنظام ده في البيانات الحالية — ' + ADMISSION + '.</div>';
    else h += list.map(feeLine).join('');
    return h + '</div>';
  }
  function renderUnknown(m) {
    var h = '<div>' + ADMISSION + '.</div>';
    if (m && m.nearest && m.nearest.length) {
      h += '<div class="chat-note">أقرب إجراءات مسجلة عندي (للمعلومة بس، مش هي الإجراء المطلوب):</div><ul>' +
        m.nearest.map(function (n) { return '<li>' + esc(n.title) + '</li>'; }).join('') + '</ul>';
    }
    return h;
  }
  function renderGap(m) {
    var h = '<div>إجراء <b>' + esc(m.label) + '</b> مش مسجلة عندي في البيانات الحالية — ' + ADMISSION + ' بخصوص خطواته أو مستنداته أو رسومه.</div>';
    if (m.nearest && m.nearest.length) {
      h += '<div class="chat-note">المسجل عندي والقريب من الموضوع (للمعلومة بس، ومش بديل عن الإجراء المطلوب):</div><ul>' +
        m.nearest.map(function (n) { return '<li>' + esc(n.title) + '</li>'; }).join('') + '</ul>';
    }
    return h;
  }

  return {
    ADMISSION: ADMISSION, norm: norm, digits: digits, mapFranco: mapFranco,
    distinctive: distinctive, operationOf: operationOf, buildIndex: buildIndex,
    match: match, renderProcedure: renderProcedure, renderSystemList: renderSystemList,
    renderSystemFees: renderSystemFees, renderUnknown: renderUnknown, renderGap: renderGap,
    feeLine: feeLine, codeLine: codeLine, esc: esc, money: money
  };
});
