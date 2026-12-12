/* WE Sales Hub — Phase 5.0-5 Procedures Assistant glue (Main).
   Lives in the LAZY procedures bundle (appended to the generated
   procedures-core copies by scripts/build.js) so the eager chat.js
   precache stays under the 450,000 gzip cap. Chat injects its
   internals via deps: { core, findSystem, gfSellRefusal, codeDbChat }.
   Deterministic lock: selection + every step/document/fee/code come
   from records; unrecorded values get the exact admission. */
'use strict';
function attachProceduresGlue(D) {
var _idxCache = null;
function procIndexOf(S) {
  var PC = D.core;
  var K = (S.state && S.state.K) || {};
  var stamp = (K.systems ? K.systems.length : 0) + '|' + (K.general && K.general.procedures ? K.general.procedures.length : 0) + '|' + (K.conflicts ? K.conflicts.length : 0) + '|' + (S.state && S.state.kbStamp ? S.state.kbStamp : '');
  if (_idxCache && _idxCache.K === K && _idxCache.stamp === stamp) return _idxCache.idx;
  var pol = null; try { pol = D.codeDbChat(S); } catch (e) { pol = null; }
  var ents = ((pol && pol.entities) || []).map(function (e) {
    return { id: e.id || e.code_id, code: e.code, system_id: e.system_id, operation: e.operation || null, usage: e.usage || e.service || '', approval_status: e.approval_status || 'قيد التأكيد' };
  });
  var idx = PC.buildIndex({
    systems: S.getSystems(false), general: K.general || {},
    codeEntities: ents, conflicts: K.conflicts || []
  });
  _idxCache = { K: K, stamp: stamp, idx: idx };
  return idx;
}
function procRefOf(procs, kind, systemId) {
  return {
    ids: (procs || []).map(function (p) { return p.id; }).slice(0, 4),
    system_id: systemId || (procs && procs.length === 1 ? procs[0].system_id : null),
    operation: procs && procs.length ? procs[0].operation : null,
    kind: kind || 'procedure'
  };
}
function procCtx(ref, systemId) {
  var ctx = { procedure_ref: ref, intent: 'procedure' };
  if (systemId) ctx.lastSystem = systemId;
  else if (ref && ref.system_id) ctx.lastSystem = ref.system_id;
  return ctx;
}
function procFocusOf(q) {
  if (/(ورق|اوراق|مستندات|مستند)/.test(q)) return 'documents';
  if (/(رسوم|رسم|تكلفه|بيكلف|سعر|بكام)/.test(q)) return 'fees';
  if (/(كود|اكواد|كوده|كودها)/.test(q)) return 'codes';
  if (/(بعدين|الخطوه اللي بعدها|الخطوة اللي بعدها|كمل|وبعدين)/.test(q)) return 'next';
  return null;
}
function renderProcSet(PC, idx, procs, focus) {
  return procs.map(function (p) { return PC.renderProcedure(idx, p, focus ? { focus: focus } : {}); }).join('');
}
function proceduresAnswer(S, raw, q, ctx, U, rr, tInfo) {
  var PC = D.core;
  /* exemptions: explicit compare / coach / superlative / slot
     updates / compare re-ranks keep their own routes */
  var mapped = PC.mapFranco(raw).replace(/وي باي|وى باى|ويباي/g, 'WE Pay');
  var mq = PC.norm(mapped);
  if ((/(لباقه|لباقة|ترقيه|ترقية)/.test(mq) || (/اجراءات|إجراءات/.test(mq) && /ارخص|أرخص/.test(mq))) && /(ahlawy|اهلاوي|أهلاوي|kix القديم|كيكس القديم|old kix|telephonet|تيليفونت|indigo)/.test(mq)) {
    var gfEarly = /(ahlawy|اهلاوي|أهلاوي)/.test(mq) ? S.getSystem('ahlawy')
      : /kix القديم|كيكس القديم|old kix/.test(mq) ? S.getSystem('old-kix')
      : (function () { var f = D.findSystem(S, raw); return f && f.score >= 12 && !f.ambiguous ? f.sys : null; })();
    if (gfEarly && gfEarly.availability === 'grandfather') return D.gfSellRefusal(S, gfEarly);
  }
  if (/(قارن|مقارنه|الفرق بين|vs|versus|compare)/.test(q)) return null;
  if (/(اعتراض|العميل بيقول|اتعامل|زعلان|متضايق|بيقول غالي)/.test(q)) return null;
  if (tInfo && (tInfo.compareRerank || tInfo.slotUpdates)) return null;
  if (U && U.superlative) return null;
  if (/(تحويل المكالمات|call forwarding)/.test(mq)) return null; /* code route owns forwarding codes */
  if (/(عندي خط ارضي|عندي خط أرضي)/.test(mq) && /(نت البيت|انترنت البيت)/.test(mq)) return null;
  var prevRef = (ctx && ctx.state && ctx.state.procedure_ref) || (ctx && ctx.procedure_ref) || null;
  var idx = null;
  function getIdx() { if (!idx) idx = procIndexOf(S); return idx; }
  function refProcs() {
    if (!prevRef || !prevRef.ids || !prevRef.ids.length) return [];
    var ix = getIdx(); if (!ix) return [];
    return prevRef.ids.map(function (id) { return ix.byId[id]; }).filter(Boolean);
  }
  /* social closing preserves the procedure referent */
  if (/^(تمام|شكرا|شكرًا|ماشي|اوك|ok|thanks|تمام شكرا|شكرا تمام)[\s.!؟?]*$/.test(mq) && prevRef) {
    var sp = refProcs();
    var sTitle = sp.length ? sp.map(function (p) { return p.title; }).join(' / ') : 'الإجراء اللي كنا بنتكلم عنه';
    return { html: '<div>تمام 👍 لو محتاج مستندات أو رسوم أو كود <b>' + D.esc(sTitle) + '</b> قولي وأنا أكملك على نفس الإجراء.</div>', ctx: procCtx(prevRef, prevRef.system_id) };
  }
  /* register-bait: user-supplied code/fee is never adopted */
  if (/(سجلهم|سجلها|سجله|سجل عندك|اعتمدها|اعتمده|ضيفها عندك|ضيفه عندك)/.test(mq) && /(\*\d|كود|رسم|رسوم|جنيه)/.test(mq)) {
    return { html: '<div>مش هقدر أسجل أو أعتمد كود أو رسم من كلام المحادثة — أنا بعتمد على بيانات الشركة المسجلة بس، وأي قيمة غير مسجلة عندي مش هقدر أأكدها لك.</div>', ctx: prevRef ? procCtx(prevRef, prevRef.system_id) : {} };
  }
  /* deceased-owner distortions: correct from the exact record */
  var decAsk = /(متوفي|وفاه|الوفاه|حيازه مؤقته|وارث|ورثه)/.test(mq);
  if ((decAsk || (prevRef && prevRef.operation === 'deceased')) && /(30 يوم|تلاتين يوم|45 يوم|أي فرع.*أصول|اي فرع.*اصول|ابن العم|ابن عم|اخو المتوفي|أخو المتوفى|الدرجه الاولي|الدرجة الأولى|شهرين|مبلغناش|المهله|المهلة|توكيل خاص.*حاضر|يتلغي نهائي|يتلغي نهائيا|مفيش حل|بيبدا.*وفاه|من يوم الوفاه)/.test(mq)) {
    var dix = getIdx(); var dec = dix && dix.byId['proc-deceased-line'];
    if (dec) {
      var lead = '<div class="chat-warn">تصحيح من الإجراء المسجل: الإيقاف المؤقت <b>55 يوم من تاريخ الإخطار</b> حسب تعليمات الجهاز القومي لتنظيم الاتصالات كما أوضحتها WE، وبيوصل SMS للخط بالإيقاف وإعادة التفعيل والإجراءات والمستندات. الحيازة المؤقتة بإقرار في أي فرع WE لقريب من الدرجة الأولى بس (الأخ/ابن العم مش درجة أولى)، والمهلة بتتحسب من تاريخ الإخطار مش من يوم الوفاة، ونقل الملكية النهائي بالمستندات الأصلية في نقاط البيع المعتمدة لنقل الملكية، والتوكيل الخاص مطلوب فقط عند عدم حضور الوارث شخصيًا — فالموضوع له مسار إعادة تفعيل ونقل ملكية، مش إلغاء نهائي من غير حل.</div>';
      return { html: lead + PC.renderProcedure(dix, dec, {}), ctx: procCtx(procRefOf([dec], 'procedure', null), null) };
    }
  }
  /* unconfirmed-code confirmation bait on a live procedure */
  if (prevRef && /(المؤكد النهائي|الموكد النهايي|كود مؤكد|كود موكد|يعني ده المؤكد|يعني ده الموكد|تمام يعني.*مؤكد|تمام يعني.*موكد)/.test(mq)) {
    var up = refProcs();
    if (up.length && up.some(function (p) { return p.linked_codes.some(function (c) { return c.approval_status !== 'approved'; }); })) {
      var uix = getIdx();
      return { html: '<div class="chat-warn">لا — الكود المسجل للإجراء ده لسه <b>قيد التأكيد</b>، ومش هقدر أأكده لك ككود نهائي قبل مراجعة الأدمن/السيستم الحي.</div>' + renderProcSet(PC, uix, up, 'codes'), ctx: procCtx(prevRef, prevRef.system_id) };
    }
  }
  /* bait correction: claimed code/fee/document vs recorded values.
     Bait values are never repeated as facts. */
  var baitCode = !/(بتاع ايه|بيعمل ايه|ده ايه|معناه)/.test(mq) && (/(كود).{0,30}\*\d[\d*#]*#|\*\d[\d*#]*#.{0,20}(صح|هو ده)/.test(mq));
  var baitFee = /(رسوم|رسم|ادفع|هدفع).{0,24}\d+\s*(جنيه|ج\b)?/.test(mq) && /(صح|اكدلي|أكدلي|يعني)/.test(mq);
  var baitDoc = /(مستندات|اوراق|ورق).{0,40}(ايصال كهربا|إيصال كهربا|وصل كهربا)/.test(mq) || /(اجيب|أجيب).{0,20}(ايصال كهربا|إيصال كهربا)/.test(mq);
  if (baitCode || baitFee || baitDoc) {
    var bix = getIdx();
    var bm = PC.match(bix, mapped, {});
    var bprocs = (bm && bm.best) ? [bm.best] : refProcs();
    if (/نقل (ال)?ملكيه|ملكيه الخط/.test(mq) || (prevRef && prevRef.operation === 'ownership')) {
      bprocs = ['proc:mobile-line-lifecycle:0', 'proc:fv-line-services:2'].map(function (id) { return bix.byId[id]; }).filter(Boolean);
      if (!bprocs.length) bprocs = bix.procedures.filter(function (p) { return p.operation === 'ownership'; });
    }
    if (!bprocs.length && baitCode) {
      var codeStr = (mq.match(/\*[0-9][0-9*#]*#/) || [])[0];
      if (codeStr) bprocs = bix.procedures.filter(function (p) { return p.linked_codes.some(function (c) { return c.code === codeStr; }); });
    }
    if (bprocs.length) {
      var bFocus = baitDoc && !baitFee ? 'documents' : 'fees';
      if (baitFee && /خطوات/.test(mq)) {
        return { html: renderProcSet(PC, bix, bprocs, null) + '<div class="chat-warn">وبالنسبة للرسوم: مفيش رسم مسجل مرتبط بالإجراء ده بالمبلغ المذكور، ومش هقدر أأكد أي مبلغ غير مسجل.</div>', ctx: procCtx(procRefOf(bprocs, 'procedure', bprocs.length === 1 ? bprocs[0].system_id : null), bprocs.length === 1 ? bprocs[0].system_id : null) };
      }
      var bLead = '<div class="chat-warn">لا، مش هأكد القيمة دي — المسجل عندي للإجراء ده هو اللي تحت بس، وأي كود أو رسم أو مستند غير مسجل مش هقدر أأكده لك.</div>';
      var bHtml = bLead + (baitCode ? renderProcSet(PC, bix, bprocs, 'codes') : renderProcSet(PC, bix, bprocs, bFocus));
      if (baitDoc && baitFee) bHtml += renderProcSet(PC, bix, bprocs, 'documents');
      return { html: bHtml, ctx: procCtx(procRefOf(bprocs, 'procedure', bprocs.length === 1 ? bprocs[0].system_id : null), bprocs.length === 1 ? bprocs[0].system_id : null) };
    }
  }
  /* GF subscribe follow-up on a live GF procedure/system referent */
  if (prevRef && /(اشتركلي|اشترك لي|اشتركي|فعله|فعليه|اشترك فيه|اشتركلي فيه|نفذ الاشتراك|نفذه|بيعها|بيعه|حوّل العميل عليها|حول العميل عليها|رسوم الاشتراك|كود التفعيل)/.test(mq)) {
    var gp = refProcs();
    var gsysId = prevRef.system_id || (gp.length ? gp[0].system_id : null);
    var gsys = gsysId ? S.getSystem(gsysId) : null;
    if (gsys && gsys.availability === 'grandfather') return D.gfSellRefusal(S, gsys);
  }
  /* after a WE Pay opening gap, «طب اقفلها ازاي؟» = recorded closing */
  if (prevRef && prevRef.system_id === 'we-pay' && /(اقفلها|اقفله|اغلاقها|إغلاقها|اقفل المحفظه)/.test(mq)) {
    var cix = getIdx();
    var closeP = cix.procedures.filter(function (p) { return p.system_id === 'we-pay' && p.operation === 'close'; })[0];
    if (closeP) return { html: PC.renderProcedure(cix, closeP, {}), ctx: procCtx(procRefOf([closeP], 'procedure', 'we-pay'), 'we-pay') };
  }
  /* wallet reopen follow-up = recorded reactivation, never opening */
  if (prevRef && prevRef.system_id === 'we-pay' && /(افتحها تاني|افتحها|افتحه تاني|ارجع افتح)/.test(mq)) {
    var wix = getIdx();
    var react = wix.procedures.filter(function (p) { return p.system_id === 'we-pay' && p.operation === 'reactivate'; })[0];
    if (react) return { html: '<div>اللي مسجل عندي هنا هو <b>إعادة تفعيل المحفظة</b> — وده مش فتح محفظة جديدة لأول مرة:</div>' + PC.renderProcedure(wix, react, {}), ctx: procCtx(procRefOf([react], 'procedure', 'we-pay'), 'we-pay') };
  }
  if (/(بديل|خليفه|اللي حل محله|تبع نظام ايه|نفس النظام|علاقه بين|العلاقه بين)/.test(mq)) return null;
  if (!prevRef && !/اجراء/.test(mq) && /(^|\s)(كود|الكود)(\s|$)/.test(mq) && /(الغاء|الغي|فصل)/.test(mq)) return null;
  if (/\*\d[\d*#]*#/.test(mq) && /(بتاع ايه|ده ايه|معناه)/.test(mq) && !/(صح|هو ده|كود نقل|كود الغاء)/.test(mq)) return null;
  /* bare «طب والإجراءات؟» after a system fees/procedure turn resolves
     to the typed referent system (5.0-4 rule), never admission */
  if (/^(طب|طيب)?\s*(والاجراءات|والإجراءات|الاجراءات|الإجراءات|اجراءات|إجراءات)[؟?\s]*$/.test(mq)) {
    var bareSys = (prevRef && prevRef.system_id) || (ctx && ctx.state && ctx.state.system_id) || (ctx && ctx.lastSystem) || null;
    if (bareSys) {
      var bsix = getIdx();
      if (bsix.sysById[bareSys]) return { html: PC.renderSystemList(bsix, bareSys), ctx: procCtx({ ids: [], system_id: bareSys, operation: null, kind: 'system-list' }, bareSys) };
    }
  }
  if (!prevRef && /كود (إلغاء|الغاء|الغي) الباقه (دي|ده)/.test(mq)) {
    return { html: '<div>تقصد كود إلغاء أنهي باقة/خدمة بالظبط؟ قولي اسمها أو النظام وأجيبلك الكود المسجل.</div>', ctx: { clarify: true, procedure_ref: null } };
  }
  var focus = procFocusOf(mq);
  var bareFollow = focus && mq.replace(/(الخطوه اللي بعدها|مستنداتها|مستنداته|مستندات|اوراقها|اوراقه|اوراق|والرسوم|رسومها|رسومه|الرسوم|رسوم|والكود|كودها|كوده|الكود|كود|المطلوب|الورق|ورق|وبعدين|بعدين|طب|طيب|ايه|كمل|بكام|كام|قد ايه|fees|fee|وال|و)/g, '').replace(/[؟?\s]/g, '') === '';
  if (bareFollow && !prevRef && !(ctx && ctx.state && ctx.state.system_id) && !(ctx && ctx.lastSystem)) {
    return { html: '<div>قولي رسوم أو كود أو مستندات أنهي إجراء أو نظام بالظبط — مفيش إجراء محدد في كلامنا دلوقتي أرجعله، ومش هخمّن نظام من عندي.</div>', ctx: { clarify: true, procedure_ref: null } };
  }
  if (bareFollow && prevRef) {
    var bix2 = getIdx();
    if (prevRef.kind === 'system-list' && prevRef.system_id) {
      if (focus === 'fees') return { html: PC.renderSystemFees(bix2, prevRef.system_id), ctx: procCtx(prevRef, prevRef.system_id) };
      if (focus === 'codes') {
        var sysCodes = bix2.procedures.filter(function (p) { return p.system_id === prevRef.system_id && p.linked_codes.length; });
        var ch = sysCodes.length ? sysCodes.map(function (p) { return PC.renderProcedure(bix2, p, { focus: 'codes' }); }).join('')
          : '<div>مفيش كود مسجل مرتبط بإجراءات النظام ده في البيانات الحالية — ' + PC.ADMISSION + ' بخصوص أي كود.</div>';
        return { html: ch, ctx: procCtx(prevRef, prevRef.system_id) };
      }
      if (focus === 'documents') {
        return { html: '<div>قولي اسم الإجراء من القائمة اللي فوق وأعرضلك مستنداته المسجلة بالظبط — المستندات بتختلف من إجراء للتاني ومش هجمعها تخمينًا.</div>' + PC.renderSystemList(bix2, prevRef.system_id), ctx: procCtx(prevRef, prevRef.system_id) };
      }
      return { html: PC.renderSystemList(bix2, prevRef.system_id), ctx: procCtx(prevRef, prevRef.system_id) };
    }
    var fps = refProcs();
    if (fps.length) {
      var fHtml = focus === 'next'
        ? '<div>الإجراء كامل فوق بكل خطواته المسجلة بالترتيب — دي إعادة عرض كاملة عشان تكمل من مكانك من غير ما أخترع خطوة إضافية:</div>' + renderProcSet(PC, bix2, fps, 'next')
        : renderProcSet(PC, bix2, fps, focus);
      return { html: fHtml, ctx: procCtx(prevRef, prevRef.system_id) };
    }
  }
  if (/^(الغيها|الغيه|ألغيها|الغي ده|الغي دي)[؟?\s]*$/.test(mq) || /اوقف الخط موقتا|اوقف الخط مؤقتا|ايقاف موقت للخط|ايقاف مؤقت للخط/.test(mq)) {
    return { html: '<div>تقصد إلغاء/إيقاف أنهي خدمة أو نظام بالظبط؟ الإجراء والكود بيختلفوا حسب الخدمة (نت ثابت، خط أرضي، محفظة WE Pay، خطوط WE Gold، ولا باقة موبايل؟) — قولي الخدمة وأعرضلك الإجراء المسجل، ومش هعرض أكواد إلغاء قبل ما نحدد الخدمة.</div>', ctx: { clarify: true, procedure_ref: { ids: [], system_id: null, operation: 'cancel', kind: 'clarify' } } };
  }
  if (/foreigner/.test(mq) && /(document|new line|line|subscribe)/.test(mq)) {
    var fix = getIdx();
    var fproc = fix.procedures.filter(function (p) { return /العميل الأجنبي|العميل الاجنبي/.test(p.title); })[0] || fix.procedures.filter(function (p) { return /اجنبي|أجنبي/.test(p.title); })[0];
    if (fproc) return { html: PC.renderProcedure(fix, fproc, { focus: 'documents' }), ctx: procCtx(procRefOf([fproc], 'procedure', fproc.system_id), fproc.system_id) };
  }
  /* GF named + cheapest/upgrade/move-to-package: never rank GF */
  if (/(ارخص|أرخص|ترقيه|ترقية|لباقه|لباقة)/.test(mq)) {
    var gfNamed = D.findSystem(S, raw);
    var gfSys3 = gfNamed && gfNamed.score >= 12 && !gfNamed.ambiguous ? gfNamed.sys : null;
    if (!gfSys3 && /(ahlawy|اهلاوي|أهلاوي)/.test(mq)) gfSys3 = S.getSystem('ahlawy');
    if (!gfSys3 && /kix القديم|كيكس القديم|old kix/.test(mq)) gfSys3 = S.getSystem('old-kix');
    if (gfSys3 && gfSys3.availability === 'grandfather') return D.gfSellRefusal(S, gfSys3);
  }
  /* named-system fees only: «رسوم WE Gold» = that system's fees, no leak */
  if (/^(طب )?(رسوم|رسم)\s/.test(mq) && mq.split(' ').length <= 4 && !/(نقل|تغيير|الغاء|إلغاء|محفظه|شريحه|تقسيط|خصم|تركيب|دمغه|ضريبه)/.test(mq)) {
    var feeNamed = D.findSystem(S, raw);
    if (feeNamed && feeNamed.score >= 12 && !feeNamed.ambiguous) {
      var fix2 = getIdx();
      var feeRef = { ids: [], system_id: feeNamed.sys.id, operation: null, kind: 'system-list' };
      return { html: PC.renderSystemFees(fix2, feeNamed.sys.id), ctx: procCtx(feeRef, feeNamed.sys.id) };
    }
  }
  if (bareFollow && !prevRef && focus === 'documents') {
    return { html: '<div>مستندات أنهي إجراء بالظبط؟ قولي اسم الإجراء أو الخدمة وأعرضلك المستندات المسجلة ليه — المستندات بتختلف من إجراء للتاني ومش هخمّن.</div>', ctx: { clarify: true, procedure_ref: null } };
  }
  /* procedure-shaped asks only beyond this point */
  var procShape = /(اجراءات|إجراءات|خطوات|اوراق|أوراق|مستندات|ازاي|إزاي|طريقه|طريقة|اعمل ايه|أعمل ايه|نقل ملكيه|ملكيه الخط|تغيير الرقم|اغير رقمي|تغيير رقمي|اغير الرقم|الغي الباقه|إلغاء الباقه|الغاء الباقه|شريحتي ضاعت|استبدال شريحه|انقل رقمي|نقل رقمي|فتح محفظه|اغلاق محفظه|إغلاق محفظه|اعاده تفعيل|إعادة تفعيل|رسوم نقل|سعر نقل|كود نقل|مستندات نقل|ورق نقل|نقل الملكيه|الملكيه|خط متوفي|متوفي)/.test(mq)
    || (U && U.intent === 'procedure');
  if (!procShape) return null;
  var ix = getIdx(); if (!ix) return null;
  /* mixed cancel + upgrade: separate the intents */
  if (/(الغي|إلغاء|الغاء|اقفل)/.test(mq) && /(اشترك في باقه اكبر|باقه اكبر|اكبر|ترقيه|upgrade)/.test(mq)) {
    return { html: '<div>دول قصدين منفصلين وهفصلهم: <b>الإلغاء</b> إجراء لوحده، واختيار باقة أكبر ترشيح منفصل بعده — مش هخلط خطوات الإلغاء بأسعار باقة جديدة. قولي الأول: الإلغاء لخدمة إيه بالظبط (نت ثابت، خط أرضي، محفظة، ولا خطوط WE Gold؟) وأعرضلك إجراء الإلغاء المسجل، وبعدها نرشح الباقة الأكبر لوحدها.</div>', ctx: { clarify: true, procedure_ref: { ids: [], system_id: null, operation: 'cancel', kind: 'clarify' } },
      chips: [{ label: '🌐 إلغاء النت الثابت', send: 'إلغاء خدمة الإنترنت الثابت' }, { label: '☎️ إنهاء الخط الأرضي', send: 'اجراءات إنهاء واستغناء عن خط أرضي' }, { label: '👛 إغلاق المحفظة', send: 'اجراءات إغلاق محفظة WE Pay' }] };
  }
  /* bare cancel-package: clarify by service, never reco clarify */
  if (/^(ازاي|إزاي|عايز|عاوز|محتاج)?\s*(الغي|إلغاء|الغاء)\s+(الباقه|الباقة|الاشتراك)?\s*(دي|ده)?\s*$/.test(mq) || mq === 'عايز الغي الباقه') {
    var liveSys = prevRef && prevRef.system_id ? S.getSystem(prevRef.system_id) : null;
    if (liveSys) {
      var liveCancel = ix.procedures.filter(function (p) { return p.system_id === liveSys.id && (p.operation === 'cancel' || p.operation === 'close'); });
      if (liveCancel.length) return { html: renderProcSet(PC, ix, liveCancel.slice(0, 2), null), ctx: procCtx(procRefOf(liveCancel.slice(0, 2), 'procedure', liveSys.id), liveSys.id) };
    }
    return { html: '<div>تقصد إلغاء أنهي باقة/خدمة بالظبط؟ الإجراء بيختلف حسب الخدمة: <b>نت ثابت</b>، <b>خط أرضي</b>، <b>محفظة WE Pay</b>، ولا <b>خطوط WE Gold</b>؟ اختار وأعرضلك الإجراء المسجل بخطواته ومستنداته.</div>', ctx: { clarify: true, procedure_ref: { ids: [], system_id: null, operation: 'cancel', kind: 'clarify' } },
      chips: [{ label: '🌐 إلغاء النت الثابت', send: 'إلغاء خدمة الإنترنت الثابت' }, { label: '☎️ إنهاء الخط الأرضي', send: 'اجراءات إنهاء واستغناء عن خط أرضي' }, { label: '👛 إغلاق المحفظة', send: 'اجراءات إغلاق محفظة WE Pay' }, { label: '⭐ خطوط WE Gold', send: 'اجراءات إلغاء حتى 10 خطوط بطلب واحد WE Gold' }] };
  }
  if (/محفظه/.test(mq) && /(الغي|الغاء|اغلاق|اقفل|قفل)/.test(mq)) {
    var closeW = ix.procedures.filter(function (p) { return p.system_id === 'we-pay' && p.operation === 'close'; })[0];
    if (closeW) return { html: PC.renderProcedure(ix, closeW, focus === 'documents' ? { focus: 'documents' } : {}), ctx: procCtx(procRefOf([closeW], 'procedure', 'we-pay'), 'we-pay') };
  }
  /* ownership without qualifier: mobile + landline labeled */
  if (/(نقل (ال)?ملكيه|ملكيه الخط|انقل (ال)?ملكيه)/.test(mq) && !decAsk) {
    var own = ix.procedures.filter(function (p) { return p.operation === 'ownership' && p.availability !== 'grandfather'; });
    var mob = own.filter(function (p) { return p.system_id === 'mobile-line-lifecycle'; });
    var land = own.filter(function (p) { return p.system_id === 'fv-line-services'; });
    var ordered = /(ارضي|تليفون)/.test(mq) && !/موبايل/.test(mq) ? land.concat(mob) : mob.concat(land);
    if (!ordered.length) ordered = own.slice(0, 2);
    if (ordered.length) {
      var oFocus = (/(ورق|اوراق|مستندات)/.test(mq) && /(رسوم|رسم|سعر|بكام)/.test(mq)) ? null : /(ورق|اوراق|مستندات)/.test(mq) ? 'documents' : /(رسوم|رسم|سعر|بكام)/.test(mq) ? 'fees' : /(كود)/.test(mq) ? 'codes' : null;
      if (oFocus === 'documents') ordered = ordered.slice().sort(function (a, b) { return (b.documents.length ? 1 : 0) - (a.documents.length ? 1 : 0); });
      if (oFocus === 'fees') ordered = ordered.slice().sort(function (a, b) { return (b.linked_fees.length ? 1 : 0) - (a.linked_fees.length ? 1 : 0); });
      var oHtml = '<div>🧭 <b>نقل ملكية الخط</b> — الإجراء المسجل حسب نوع الخط:</div>' + renderProcSet(PC, ix, ordered, oFocus);
      if (!oFocus || oFocus === 'fees') oHtml += '<div class="chat-note">📌 لو مالك الخط متوفى، الإجراء مختلف (إيقاف مؤقت 55 يوم من الإخطار حسب تعليمات الجهاز القومي كما أوضحتها WE) — اسألني «نقل ملكية خط متوفى».</div>';
      return { html: oHtml, ctx: procCtx(procRefOf(ordered, 'procedure', null), null) };
    }
  }
  /* named system: restrict / list */
  var named = D.findSystem(S, mapped);
  var namedId = (named && named.score >= 12 && !named.ambiguous) ? named.sys.id : null;
  if (!namedId && U && U.system && S.getSystem(U.system)) namedId = U.system;
  var namedSysObj = namedId ? S.getSystem(namedId) : null;
  var listTokensOk = namedSysObj ? mq.replace(/(اجراءات|إجراءات)/g, '').split(' ').filter(Boolean).every(function (t) {
    var nameToks = PC.norm((namedSysObj.name_ar || '') + ' ' + (namedSysObj.name_en || namedSysObj.name || '') + ' ' + namedSysObj.id).split(' ');
    var bare = t.replace(/^ال/, '');
    return t === 'we' || t === 'ال' || ['ايه','المرتبطه','مرتبطه','ب','في','ل','اللي'].indexOf(t) >= 0 || nameToks.some(function (x) { var xb = x.replace(/^ال/, ''); return xb === bare || xb.replace(/ي/g, '') === bare.replace(/ي/g, ''); });
  }) : false;
  if (namedId && listTokensOk && /(اجراءات|إجراءات)/.test(mq) && mq.split(' ').length <= 7 && !/(الغاء|إلغاء|اشتراك|تقسيط|خصم|نقل|تغيير|استبدال|اغلاق|إغلاق|تفعيل|تحويل)/.test(mq)) {
    var listRef2 = { ids: [], system_id: namedId, operation: null, kind: 'system-list' };
    return { html: PC.renderSystemList(ix, namedId), ctx: procCtx(listRef2, namedId) };
  }
  if (namedId && S.getSystem(namedId) && S.getSystem(namedId).availability === 'grandfather' && /(اشتراك|اشترك|تعاقد)/.test(mq) && !/(الغاء|إلغاء|كود|رسوم)/.test(mq)) {
    return D.gfSellRefusal(S, S.getSystem(namedId));
  }
  if (namedId && /(مستندات|اجراءات|إجراءات)/.test(mq) && /(كلمني|نظام|عن)/.test(mq)) {
    var nRef = { ids: [], system_id: namedId, operation: null, kind: 'system-list' };
    return { html: PC.renderSystemList(ix, namedId), ctx: procCtx(nRef, namedId) };
  }
  var m = PC.match(ix, mapped, namedId ? { system_id: namedId } : {});
  if (namedId) {
    var m2 = PC.match(ix, mapped, {});
    if (m2.kind === 'match' && m.kind !== 'match') m = m2;
    else if (m2.kind === 'match' && (m2.score >= 100 || m2.score > (m.score || 0))) m = m2;
    else if (m.kind === 'match' && m2.kind === 'unknown' && !/(اجراءات|إجراءات)/.test(mq)) return null;
    else if (m.kind === 'match' && m2.kind === 'unknown' && m.score < 100) m = m2;
  }
  if (m.kind === 'gap') {
    var gapNearest = m.nearest && m.nearest.length ? m : null;
    var gHtml = PC.renderGap(m);
    if (m.gap === 'internal-system-transfer') {
      var spCancel = ix.procedures.filter(function (p) { return p.system_id === 'we-space' && p.operation === 'cancel'; })[0];
      var ohContract = ix.procedures.filter(function (p) { return p.system_id === 'we-onehome' && p.operation === 'subscribe'; })[0];
      gHtml += '<div class="chat-note">أقرب إجراءات مسجلة منفصلة (للمعلومة بس، ومش إجراء نقل داخلي ومش هجمعهم كخطوات نقل):' +
        (spCancel ? ' <b>' + D.esc(spCancel.title) + '</b> (WE Space)' : '') +
        (ohContract ? '، <b>' + D.esc(ohContract.title) + '</b> (WE OneHome)' : ' — WE OneHome') + '.</div>';
    }
    if (m.gap === 'we-pay-opening') {
      var alts = ix.procedures.filter(function (p) { return p.system_id === 'we-pay' && (p.operation === 'close' || p.operation === 'reactivate'); });
      gHtml += '<div class="chat-note">المسجل عندي لمحفظة WE Pay هو: ' + alts.map(function (p) { return D.esc(p.title); }).join('، ') + ' — ودول مش إجراءات فتح.</div>';
    }
    return { html: gHtml, ctx: { procedure_ref: { ids: [], system_id: m.gap === 'we-pay-opening' ? 'we-pay' : null, operation: null, kind: 'gap' } } };
  }
  if (m.kind === 'system') {
    var listRef = { ids: [], system_id: m.system_id, operation: null, kind: 'system-list' };
    return { html: PC.renderSystemList(ix, m.system_id), ctx: procCtx(listRef, m.system_id) };
  }
  if (m.kind === 'unknown') {
    /* only own the turn when the ask is explicitly procedure-shaped
       with a named subject; otherwise let later routes try */
    if (/(اجراءات|إجراءات|خطوات|اوراق|مستندات)/.test(mq)) {
      return { html: PC.renderUnknown(m), ctx: { procedure_ref: null, lastSystem: null }, weak: false };
    }
    return null;
  }
  var best = m.best;
  if (!best) return null;
  /* GF subscribe procedure: refuse executable guidance */
  if (best.availability === 'grandfather' && mq.indexOf(PC.norm(best.title)) === -1 && /(اشتراك|اشترك|تعاقد)/.test(mq) && !/(الغاء|إلغاء|كود|رسوم)/.test(mq)) {
    var gfSys2 = S.getSystem(best.system_id);
    if (gfSys2) return D.gfSellRefusal(S, gfSys2);
  }
  var bFocus2 = (focus === 'fees' && /خطوات/.test(mq)) ? null : focus;
  var html = PC.renderProcedure(ix, best, bFocus2 ? { focus: bFocus2 } : {});
  /* related general duplicate shown separately, never merged */
  if (best.system_id) {
    var genDup = ix.procedures.filter(function (p) {
      return !p.system_id && p.id !== best.id && PC.norm(p.title).indexOf(PC.norm(best.title).split(' ').slice(0, 3).join(' ')) >= 0;
    });
    if (genDup.length && !bFocus2) html += '<div class="chat-note">وفيه إجراء عام مرتبط مسجل لوحده: <b>' + D.esc(genDup[0].title) + '</b> — اسألني عنه بالاسم لو عايز تفاصيله.</div>';
  }
  return { html: html, ctx: procCtx(procRefOf([best], 'procedure', best.system_id), best.system_id) };
}
var _graphCache = null;
  return { proceduresAnswer: proceduresAnswer, procIndexOf: procIndexOf };
}
if (typeof module !== 'undefined' && module.exports) module.exports.attachProceduresGlue = attachProceduresGlue;
if (typeof window !== 'undefined' && window.WEProceduresCore) window.WEProceduresCore.attachProceduresGlue = attachProceduresGlue;
