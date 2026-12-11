/* WE Sales Hub — AI 5.0-3: Advanced Context Manager core.
   Pure, deterministic conversation-state logic shared byte-identically
   by the browser (js/context-core.js, window.WEContextCore) and the
   server (api/_context-core.js). No KB access: this core classifies
   follow-ups, extracts single-slot updates, defines the inheritance
   matrix per transition, and manages the explicit topic stack. The
   chat state machine (chat.js applyStateTransition) owns routing;
   this core owns the context vocabulary so Main and Space can never
   drift on what a follow-up means.

   Structural rules (5.0-3):
   - Inheritance is transition-driven, never phrase-patched: clear /
     topic_switch / reset inherit NOTHING; reference inherits
     referents + comparison set only; elliptical inherits metric +
     intent only; slot_update / correction / topic_return inherit
     the active frame's slots except the updated/corrected one.
   - A metric is inherited ONLY on a bare elliptical category switch
     (no stated need/budget) or a metric flip inside a live scope —
     never across a topic switch, a clear ask, or a slot update that
     changes category. The metric-'best' inheritance bug class
     (2026-12-11 live FAIL 2) is impossible by construction.
   - Every slot carries provenance {turn_set, source}; the topic
     stack (max 4 frames) snapshots slots + recommendation +
     comparison set so «نرجع لموضوع المحل» restores deterministically.
   SINGLE SOURCE: scripts/build.js copies this file byte-identically
   to vercel-site/js/context-core.js and vercel-site/api/_context-core.js. */
(function (root) {
  'use strict';

  var VERSION = '5.0-3';

  function normalize(s) {
    return String(s == null ? '' : s)
      .replace(/[ً-ٰٟ]/g, '')
      .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
      .replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); })
      .toLowerCase().replace(/\s+/g, ' ').trim();
  }

  /* ---------- follow-up classification ----------
     Input: normalized Arabic text (callers map Arabizi through
     needs-core first, so Franco follow-ups classify identically).
     Kinds: compare_set | cheapest_of_set | alternatives |
     deictic_attr | topic_return | null. Slot updates are extracted
     separately (extractSlotUpdates) — a turn can be both. */
  function compareMetricOf(q) {
    if (/(سرعه|سرعة|اسرع|أسرع|بينج)/.test(q)) return 'fastest';
    if (/(قيمه|قيمة|للجيجا|سعر الجيجا|احسن قيمه|أحسن قيمة)/.test(q)) return 'perGB';
    if (/(سعه|سعة|اكبر|أكبر|اعلى سعه|أعلى سعة|جيجا اكتر|اكتر جيجا)/.test(q)) return 'biggest';
    if (/(اغل[يى]|أغلى)/.test(q)) return 'priciest';
    if (/(ارخص|أرخص|اوفر|أوفر|سعر|بكام)/.test(q)) return 'cheapest';
    return null;
  }
  function classifyFollowUp(q) {
    q = normalize(q);
    if (!q) return { kind: null, metric: null };
    /* topic return: explicit «نرجع/ارجع لموضوع…» or «اللي كنا فيه» */
    if (/(نرجع|ارجع|رجعني|نرجع لموضوع|ارجع لموضوع|الموضوع اللي فات|اللي كنا فيه|نكمل في|كمل في موضوع)/.test(q)) {
      var hint = null;
      if (/(محل|شركه|شركة|مكتب|كافيه|مطعم|تجاري|بيزنس)/.test(q)) hint = 'business';
      else if (/(موبايل)/.test(q)) hint = 'mobile';
      else if (/(بيت|منزلي|البيت)/.test(q)) hint = 'home';
      else if (/(جولد|gold)/.test(q)) hint = 'we-gold';
      else if (/(سبيس|space)/.test(q)) hint = 'we-space';
      else if (/(نيترو|nitro)/.test(q)) hint = 'nitro';
      else if (/(لايف|life)/.test(q)) hint = 'we-life';
      else if (/(عيله|عائله|اسره|أفراد|افراد)/.test(q)) hint = 'scenario';
      return { kind: 'topic_return', metric: null, topicHint: hint };
    }
    /* compare the discussed set: «قارنهم» / «قارنهم بالسرعة» /
       «قارن دول» / «قارن بينهم» */
    if (/(قارنهم|قارن بينهم|قارن دول|قارنهم بال|قارنها بيه|قارنه بيها|قارن الاتنين|قارن الاثنين|قارنهم ببعض)/.test(q)) {
      return { kind: 'compare_set', metric: compareMetricOf(q) };
    }
    /* rank the discussed set: «الأرخص من دول؟» / «مين أرخص فيهم؟» /
       bare elliptical metric flips («طب والأكبر سعة؟») — the caller
       scopes these to the comparison set when one is live */
    var setScope = /(فيهم|من دول|في دول|منهم|دول|الاتنين|الاثنين)/.test(q);
    /* spacing-tolerant elliptical form: Franco mapping yields
       «طب وال ارخص» (split وال token). Value asks over the set
       («مين أحسن قيمة فيهم؟») and priciest flips («طب والأغلى؟»)
       are set ranks too — they must never widen to a system search */
    if (/(ارخص|أرخص|اوفر|أوفر|اغل[يى]|أغلى|اكبر|أكبر|اعلى|أعلى|اسرع|أسرع|احسن قيمه|أحسن قيمة|قيمه مقابل|قيمة مقابل)/.test(q) && (setScope || /(^|\s)(طب|طيب)\s*(و\s*)?(ال\s*)?(ارخص|أرخص|اوفر|أوفر|اكبر|أكبر|اسرع|أسرع|اعلى|أعلى|اغل[يى]|أغلى)/.test(q))) {
      return { kind: 'cheapest_of_set', metric: compareMetricOf(q) || 'cheapest' };
    }
    /* alternatives: spacing-tolerant («وال بديل» from Franco
       mapping) and bare «بديل» follow-ups */
    if (/(البديل|بديل ارخص|بديل أرخص|فيه بديل|عايز بديل|عاوز بديل|بدايل|بدائل|والبديل)/.test(q) || /(^|\s)(وال\s*)?(ال)?بديل(\s|$|؟|\?)/.test(q)) {
      return { kind: 'alternatives', metric: null };
    }
    /* deictic attribute asks: «دي بكام؟» / «سعرها كام» / «كودها» */
    if (/(^|\s)(دي|ده|دول|ودي|وده)(\s|$|؟|\?)/.test(q) || /(سعرها|سعره|سرعتها|سرعته|سعتها|سعته|فيها كام|فيه كام|كودها|كوده|الغائها|إلغائها|اشتراكها|تفاصيلها|كلمني عنها|اول فاتوره|الفاتوره الاولى)/.test(q)) {
      return { kind: 'deictic_attr', metric: null };
    }
    return { kind: null, metric: null };
  }

  /* ---------- single-slot update extraction ----------
     Reads the stated slot changes in a follow-up turn. Returns an
     object with only the slots the text actually states (each
     {value, evidence}); the caller applies them to the active
     frame and re-runs the deterministic engine. qo (query-core
     output) is used when it already parsed a slot; text patterns
     cover update phrasings qo misses («ميزانيتي زادت ل800»). */
  function extractSlotUpdates(q, qo) {
    q = normalize(q);
    qo = qo || {};
    var u = {};
    /* budget: qo first, then update phrasings. Delta phrasings
       («زادت 200 جنيه» = by 200) stay deltas — the caller resolves
       them against the live frame budget; «زادت ل800» is absolute.
       A budget-update intent with no number («زادت شوية») is
       flagged so the caller clarifies the amount. */
    if (qo.budget && (qo.budget.max != null || qo.budget.min != null)) {
      u.budget = { value: { min: qo.budget.min != null ? qo.budget.min : null, max: qo.budget.max != null ? qo.budget.max : null, soft: !!qo.budget.soft }, evidence: null };
    } else {
      var dUp = q.match(/(زادت|زودت|رفعت|رفعتها|زودتها|أزود|ازود)\s+(\d{2,6})\s*(جنيه|جم)?/);
      var dDn = q.match(/(قلت|نزلت|قللت|قللتها|نزلتها|نقصت)\s+(\d{2,6})\s*(جنيه|جم)?/);
      var bm = q.match(/(ميزانيتي|ميزانية|ميزانيه|معايا|معاه|في حدود|لحد|زادت|بقت|وصلت|رفعتها|رفعت|خليتها|خليها|زودتها|زودت|نزلتها|نزلت|قللتها|قللت|قلت|أزود|ازود|نقصت)\s*(ل|لـ|الى|إلى)\s*(\d{2,6})/)
        || q.match(/(ميزانيتي|ميزانية|ميزانيه|معايا|معاه|في حدود|لحد)\s*(ل|لـ|الى|إلى)?\s*(\d{2,6})/);
      if (dUp && !/(زادت|زودت|رفعت|أزود|ازود)\s*(ل|الى|إلى)/.test(q)) u.budget = { value: { min: null, max: null, soft: false, delta: parseInt(dUp[2], 10) }, evidence: dUp[0] };
      else if (dDn && !/(قلت|نزلت|قللت|نقصت)\s*(ل|الى|إلى)/.test(q)) u.budget = { value: { min: null, max: null, soft: false, delta: -parseInt(dDn[2], 10) }, evidence: dDn[0] };
      else if (bm) u.budget = { value: { min: null, max: parseInt(bm[3], 10), soft: false }, evidence: bm[0] };
      else {
        var bm2 = q.match(/^\s*(?:طب|طيب)?\s*لو\s*(?:ميزانيتي\s*)?(?:بقت\s*|زادت\s*(?:ل)?\s*)?(\d{2,6})\s*(جنيه)?\s*[؟?]?$/);
        if (bm2) u.budget = { value: { min: null, max: parseInt(bm2[1], 10), soft: false }, evidence: bm2[0] };
        else {
          var bmMin = q.match(/(مش اقل من|مش أقل من|على الاقل|على الأقل|اقل حاجه|أقل حاجة)\s*(\d{2,6})/);
          if (bmMin) u.budget = { value: { min: parseInt(bmMin[2], 10), max: null, soft: false }, evidence: bmMin[0] };
          else if (/(ميزانيتي|ميزانيه|ميزانية)/.test(q) && /(زادت|قلت|بقت|زودت|نزلت|شويه|شوية|اكتر|أكتر|اقل|أقل)/.test(q)) u.budget = { value: { min: null, max: null, soft: false, needsAmount: true }, evidence: 'ميزانية من غير رقم' };
        }
      }
    }
    /* capacity: absolute asks and delta asks («زود 100 جيجا») */
    var capDelta = q.match(/(زود|زودت|اضيف|ضيف|زودها|زودهم)\s+(\d{2,5})\s*(جيجا|gb)/i);
    if (capDelta) u.capacity = { value: { gb: null, mb: null, deltaGB: parseInt(capDelta[2], 10) }, evidence: capDelta[0] };
    else if (qo.quota && qo.quota.value != null) {
      u.capacity = { value: { gb: qo.quota.unit === 'MB' ? qo.quota.value / 1000 : qo.quota.value, mb: qo.quota.unit === 'MB' ? qo.quota.value : null }, evidence: null };
    } else {
      var cm = q.match(/(\d{2,5})\s*(جيجا|gb)/i);
      if (cm && /(عايز|عاوز|محتاج|لو|يكفيني|تكفيني|زود|خليها|بقت|وصلت|عايزه|عاوزه)/.test(q)) u.capacity = { value: { gb: parseInt(cm[1], 10), mb: null }, evidence: cm[0] };
    }
    /* category: explicit category words; a negated category
       («مش بيت») never wins — the stated positive category does */
    var cat = null, catEv = null;
    if (/(من غير|بدون|مش عايز|مش عاوز|مش محتاج)\s*(يركب\s*)?(خط\s*)?(ارضي|أرضي)/.test(q)) { u.noLandline = { value: true, evidence: 'من غير خط أرضي' }; }
    if (/(عندي خط ارضي|عندي خط أرضي|خط ارضي شغال|خط أرضي شغال|معايا خط ارضي)/.test(q)) u.noLandline = { value: false, evidence: 'خط أرضي شغال' };
    var negMobile = /(^|\s)(مش|لا)\s+(موبايل)/.test(q), negHome = /(^|\s)(مش|لا)\s+(بيت|منزلي)/.test(q);
    if (!negMobile && /(نت موبايل|باقه موبايل|انترنت موبايل|للموبايل|(^|\s)موبايل(\s|$|؟|\?))/.test(q)) { cat = 'mobile'; catEv = 'موبايل'; }
    if (!negHome && /(نت بيت|نت للبيت|انترنت منزلي|نت منزلي|للبيت|(^|\s)بيت(\s|$|؟|\?))/.test(q) && cat !== 'mobile') { cat = 'home'; catEv = 'بيت'; }
    if (u.noLandline && u.noLandline.value === true && (cat === 'home' || !cat)) { cat = 'air'; catEv = 'من غير خط أرضي'; }
    if (cat) u.category = { value: cat, evidence: catEv };
    /* payment: first stated positive wins; «كارت مش فاتورة» → card.
       «المقدم بتاعها كام؟» is a setup-fee attribute ask, never a
       payment update */
    var payCard = /(كارت|مسبق|ادفع مقدم|دفع مقدم)/.test(q) || (/(مقدم)/.test(q) && !/(المقدم|مقدمها|مقدمه)\s*(بتاعها|بتاعه|كام|بكام)/.test(q) && !/(كام|بكام)/.test(q));
    /* «أول فاتورة» is a first-invoice attribute ask, never a
       payment-type slot update */
    var payBill = /(فاتوره|فاتورة|اخر الشهر|آخر الشهر|ادفع اخر|دفع آجل|دفع اجل)/.test(q) && !/(اول فاتوره|أول فاتورة|الفاتوره الاولى|الفاتورة الأولى|فاتورته الاولى)/.test(q);
    if (payCard && payBill) {
      var ci = q.search(/(كارت|مسبق|مقدم)/), bi = q.search(/(فاتوره|فاتورة|اخر الشهر|آخر الشهر)/);
      u.payment = { value: ci !== -1 && (bi === -1 || ci < bi) ? 'card' : 'bill', evidence: null };
    } else if (payCard) u.payment = { value: 'card', evidence: 'كارت' };
    else if (payBill) u.payment = { value: 'bill', evidence: 'فاتورة' };
    if (/(مش فاتوره|مش فاتورة|من غير فاتوره|بدون فاتوره)/.test(q) && !payCard) u.payment = { value: 'card', evidence: 'مش فاتورة' };
    if (/(مش كارت|من غير كارت|بدون كارت)/.test(q) && !payBill) u.payment = { value: 'bill', evidence: 'مش كارت' };
    /* customer type: an explicit negation («مش للمحل» / «للبيت
       مش للمحل») wins over the business word it negates */
    if (/(مش للمحل|مش للمكتب|مش للشركه|مش للشركة|مش محل|مش شركه|مش شركة|استخدام شخصي|لاستخدامي الشخصي|للاستخدام الشخصي|للبيت مش|لاستخدام البيت)/.test(q)) u.customer = { value: 'consumer', evidence: 'مش للمحل/استخدام شخصي' };
    else if (/(للمحل|للمكتب|للشركه|للشركة|للكافيه|للمطعم|نشاط تجاري|شغل تجاري|(^|\s)(محل|مكتب|شركه|شركة|كافيه|مطعم)(\s|$|؟|\?))/.test(q)) u.customer = { value: 'business', evidence: 'محل/شركة' };
    /* people (scenario slot) */
    var pm = q.match(/(\d{1,2})\s*(افراد|أفراد|اشخاص|أشخاص|عيال|اولاد|أولاد)/) || q.match(/(?:بقينا|بقوا|عددنا|احنا|عيله|عيلة|اسره|أسرة)\s*(\d{1,2})/);
    if (pm) u.people = { value: parseInt(pm[1], 10), evidence: pm[0] };
    else if (qo.scenario && qo.scenario.people) u.people = { value: qo.scenario.people, evidence: null };
    /* explicit metric */
    if (qo.comparison_metric) u.metric = { value: qo.comparison_metric, evidence: null };
    return u;
  }
  function hasSlotUpdate(u) {
    return !!(u && (u.budget || u.capacity || u.category || u.payment || u.customer || u.people || u.noLandline));
  }

  /* ---------- inheritance matrix (structural) ----------
     needs: the NeedsProfile frame may carry into this turn.
     metric: the ranking metric may be inherited.
     scenario: household scenario state may carry.
     referents/comparison: the discussed sets stay resolvable. */
  function inheritanceFor(transition) {
    switch (transition) {
      case 'slot_update':
      case 'correction':
      case 'topic_return':
        return { needs: true, metric: false, scenario: true, referents: true, comparison: true };
      case 'reference':
        /* a reference turn stays inside the active frame by
           definition (it resolves its referents) — the frame's
           needs profile is its topic, not a leak */
        return { needs: true, metric: false, scenario: true, referents: true, comparison: true };
      case 'elliptical':
        return { needs: false, metric: true, scenario: false, referents: false, comparison: false };
      default: /* clear | topic_switch | reset */
        return { needs: false, metric: false, scenario: false, referents: false, comparison: false };
    }
  }

  /* ---------- topic stack ----------
     A frame snapshots the conversational slots of one topic so a
     later «نرجع لموضوع…» restores them deterministically. Frames
     carry ids/enums/numbers only — never free text. */
  function topicKeyOf(slots) {
    slots = slots || {};
    /* Business identity outranks scenario shape: a business
       scenario frame must stay reachable by a business hint. */
    if (slots.customer_type === 'business') return 'business:' + (slots.category || 'any');
    if (slots.scenario) return 'scenario';
    if (slots.system_id) return 'sys:' + slots.system_id;
    if (slots.category) return 'cat:' + slots.category;
    return null;
  }
  function frameSnapshot(state, needs, turn) {
    state = state || {};
    return {
      topic: topicKeyOf(state),
      turn: turn || state.turn || 0,
      category: state.category || null,
      division: state.division || null,
      customer_type: state.customer_type || null,
      payment_type: state.payment_type || null,
      budgetMax: state.budgetMax != null ? state.budgetMax : null,
      budgetMin: state.budgetMin != null ? state.budgetMin : null,
      budgetSoft: state.budgetSoft != null ? state.budgetSoft : null,
      quotaGB: state.quotaGB != null ? state.quotaGB : null,
      metric: state.metric || null,
      system_id: state.system_id || null,
      scenario: state.scenario ? JSON.parse(JSON.stringify(state.scenario)) : null,
      reco: state.reco ? JSON.parse(JSON.stringify(state.reco)) : null,
      comparison_set: (state.comparison_set || []).slice(0, 4),
      referent_ids: (state.referents || []).map(function (r) { return r.product_id; }).slice(0, 5),
      /* Provenance travels with the frame: restoring a topic must
         restore the turns that originally set its slots, never
         restamp them with the return turn. */
      slotMeta: state.slotMeta ? JSON.parse(JSON.stringify(state.slotMeta)) : {},
      needs: needs ? JSON.parse(JSON.stringify(needs)) : null
    };
  }
  function pushTopic(stack, frame) {
    var out = (stack || []).filter(function (f) { return f && f.topic && f.topic !== frame.topic; });
    if (frame && frame.topic) out.push(frame);
    return out.slice(-4);
  }
  function findTopicFrame(stack, hint) {
    var frames = stack || [];
    if (!frames.length) return null;
    if (!hint) return frames[frames.length - 1];
    /* Exact identity first. Category/system/customer matching is
       field-based, never a loose substring over the topic key, so
       a home or mobile hint cannot resurrect a business frame by
       text coincidence. */
    for (var i = frames.length - 1; i >= 0; i--) {
      var f = frames[i], t = f.topic || '';
      if (t === hint || t === 'sys:' + hint || t === 'cat:' + hint) return f;
      if (f.system_id === hint) return f;
      if (hint === 'business' && (f.customer_type === 'business' || t.indexOf('business:') === 0)) return f;
      if (hint === 'scenario' && (t === 'scenario' || !!f.scenario)) return f;
      if ((hint === 'home' || hint === 'mobile' || hint === 'air') && f.category === hint && f.customer_type !== 'business') return f;
    }
    return null;
  }

  /* slot provenance: record which turn set each slot and how */
  function stampSlotMeta(prevMeta, prevSlots, nextSlots, turn, source) {
    var meta = {};
    var keys = ['budget', 'budgetMin', 'quotaGB', 'category', 'customer_type', 'payment_type', 'metric'];
    keys.forEach(function (k) {
      var pv = prevSlots ? prevSlots[k] : null;
      var nv = nextSlots ? nextSlots[k] : null;
      if (nv != null && nv !== pv) meta[k] = { turn_set: turn, source: source || 'explicit' };
      else if (nv != null && prevMeta && prevMeta[k]) meta[k] = prevMeta[k];
      else if (nv != null) meta[k] = { turn_set: turn, source: source || 'explicit' };
    });
    return meta;
  }

  var api = {
    VERSION: VERSION,
    normalize: normalize,
    classifyFollowUp: classifyFollowUp,
    compareMetricOf: compareMetricOf,
    extractSlotUpdates: extractSlotUpdates,
    hasSlotUpdate: hasSlotUpdate,
    inheritanceFor: inheritanceFor,
    topicKeyOf: topicKeyOf,
    frameSnapshot: frameSnapshot,
    pushTopic: pushTopic,
    findTopicFrame: findTopicFrame,
    stampSlotMeta: stampSlotMeta
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WEContextCore = api;
})(typeof window !== 'undefined' ? window : this);
