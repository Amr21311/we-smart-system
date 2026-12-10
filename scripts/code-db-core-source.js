/* WE Sales Hub — AI CORE 4.0 Phase هـ: Code Intelligence lookup + display
   policy core. SINGLE SOURCE for code-answer decisions: given a typed
   query ({system_id, service_line, operation, product_id}) it returns a
   policy-shaped payload over data/code-db.json entities. Display wiring
   landed in Wave 3 (5.0-0): scripts/build.js copies this file
   byte-identically to js/code-db-core.js + api/_code-db-core.js
   (exactly like scripts/query-core-source.js), chat.js renders
   findCodes payloads, _retrieval.js ranks by the same policy lanes,
   and _kb.js annotates server code facts. Admin codeop:* decisions
   enter only through applyDecisions below. This module is pure: it never
   invents a code, never promotes an unconfirmed operation to fact, and
   runs a verbatim-existence guard over every code it returns.

   Display policy (PHASE-E-CODE-DB-DESIGN-20261210 §4):
   1. A code is a final answer only on a confirmed (service + operation)
      match: approval_status 'approved' AND operation equality AND the
      stated system/service_line/product scope matches.
   2. «قيد التأكيد» rows are never presented as fact: disclosure + clarify
      payload (candidate operations named, rows labeled by system).
   3. Multiple candidates are all shown labeled by system — no silent
      choice, including the 27 same-code-different-service values.
   4. Nitro X conflict rows (conflict-05) stay parallel with a BSS
      disclosure; no automated preference between *990*21# and *990*51#.
   5. Grandfather rows are reference-only: «موقوفة» payload + successor.
   6. Operation without service (RCA-08, e.g. «الكود بتاع التجديد ايه؟»):
      clarify-service payload + the confirmed list for that operation,
      labeled by system; GF matches stay in the reference-only lane.
   7. Guard: every returned code string must exist verbatim in the DB. */
(function (root) {
  'use strict';

  var VERSION = '4.0-e';
  var OPERATIONS = ['activation', 'cancellation', 'renewal', 'inquiry', 'modification', 'migration', 'other'];
  var OPERATION_AR = {
    activation: 'اشتراك/تفعيل', cancellation: 'إلغاء', renewal: 'تجديد',
    inquiry: 'استعلام', modification: 'تعديل', migration: 'تحويل نظام', other: 'عملية أخرى'
  };

  function create(db) {
    /* Wave 3 slim browser projection: per-system display fields ride
       once in db.systems; hydrate them back so projections stay
       byte-identical to the full server artifact. */
    var systems = (db && db.systems) || null;
    var entities = ((db && db.entities) || []).map(function (e) {
      if (!systems || e.system_name_ar != null) return e;
      var s = systems[e.system_id || ''] || systems[''] || {};
      var c = {}; for (var k in e) c[k] = e[k];
      c.system_name_ar = s.system_name_ar != null ? s.system_name_ar : null;
      c.service_line = s.service_line != null ? s.service_line : null;
      if (c.successor == null && s.successor != null) c.successor = s.successor;
      return c;
    });
    var byId = {};
    var codeSet = {};
    entities.forEach(function (e) {
      byId[e.code_id] = e;
      (e.aliases || []).forEach(function (a) { byId[a] = e; });
      codeSet[e.code] = true;
    });

    function project(e, via) {
      return {
        code_id: e.code_id,
        code: e.code,
        usage: e.usage,
        system_id: e.system_id,
        system_name_ar: e.system_name_ar,
        general_category: e.general_category,
        service_line: e.service_line,
        operation: e.operation,
        operation_candidates: e.operation_candidates,
        approval_status: e.approval_status,
        confidence: e.confidence,
        product_id: e.product_id,
        product_link_candidates: e.product_link_candidates,
        aliases: e.aliases,
        successor: e.successor,
        validity: e.validity,
        via: via || 'entity',
        label_ar: (e.system_name_ar || e.general_category || 'خدمات عامة') + ' — ' + e.usage +
          (e.approval_status === 'قيد التأكيد' ? ' (قيد التأكيد)' : '') +
          (e.approval_status === 'conflict' ? ' (تعارض — أكّد من السيستم الحي قبل التنفيذ)' : '') +
          (e.approval_status === 'reference-only' ? ' (موقوفة — مرجعي فقط)' : '')
      };
    }

    function opMatches(e, op) { return e.operation === op; }
    function opCandidateMatches(e, op) {
      return e.operation === op || (e.operation_candidates || []).indexOf(op) !== -1;
    }

    function guard(payload) {
      var violations = [];
      ['confirmed', 'unconfirmed', 'conflicts', 'reference_only'].forEach(function (lane) {
        payload[lane] = payload[lane].filter(function (p) {
          if (codeSet[p.code] === true) return true;
          violations.push(p.code_id + ':' + p.code);
          return false;
        });
      });
      payload.guard = {
        checked: payload.confirmed.length + payload.unconfirmed.length + payload.conflicts.length + payload.reference_only.length,
        violations: violations
      };
      return payload;
    }

    /* query: {system_id, service_line, operation, product_id} — all optional.
       Returns {action, confirmed[], unconfirmed[], conflicts[],
       reference_only[], clarify, disclosure_ar, successor, guard}.
       action: answer | conflict | disclose_clarify | clarify_service |
       reference_only | not_found */
    function findCodes(query) {
      var q = query || {};
      var op = OPERATIONS.indexOf(q.operation) !== -1 ? q.operation : null;
      var systemId = q.system_id || null;
      var line = q.service_line || null;
      var productId = q.product_id || null;
      var hasScope = !!(systemId || line || productId);

      var pool = entities.filter(function (e) {
        if (systemId && e.system_id !== systemId) return false;
        if (line && e.service_line !== line) return false;
        if (productId) {
          var direct = e.product_id === productId;
          var cand = (e.product_link_candidates || []).some(function (c) { return c.product_id === productId; });
          if (!direct && !cand) return false;
        }
        return true;
      });

      var confirmed = [], unconfirmed = [], conflicts = [], reference = [];
      pool.forEach(function (e) {
        var via = productId && e.product_id !== productId ? 'product-candidate' : 'entity';
        if (e.approval_status === 'reference-only') {
          if (!op || opCandidateMatches(e, op) || systemId) reference.push(project(e, via));
          return;
        }
        if (e.approval_status === 'conflict') {
          if (!op || opCandidateMatches(e, op)) conflicts.push(project(e, via));
          return;
        }
        if (e.approval_status === 'approved') {
          if (via === 'product-candidate') { if (!op || opCandidateMatches(e, op)) unconfirmed.push(project(e, via)); return; }
          if (!op || opMatches(e, op)) confirmed.push(project(e, via));
          return;
        }
        /* قيد التأكيد */
        if (!op || opCandidateMatches(e, op)) unconfirmed.push(project(e, via));
      });

      var payload = {
        action: 'not_found',
        query: { system_id: systemId, service_line: line, operation: op, product_id: productId },
        confirmed: confirmed,
        unconfirmed: unconfirmed,
        conflicts: conflicts,
        reference_only: reference,
        clarify: null,
        disclosure_ar: null,
        successor: null
      };

      /* GF scope: reference-only payload with successor (policy 5) */
      var gfScoped = systemId && pool.length && pool.every(function (e) { return e.approval_status === 'reference-only'; });
      if (gfScoped) {
        payload.action = 'reference_only';
        payload.successor = (pool[0] && pool[0].successor) || null;
        payload.disclosure_ar = 'النظام ده موقوف (Grandfather) — الأكواد دي مرجعية للعملاء الحاليين فقط، ومش متاحة للاشتراك أو التحويل الجديد.' +
          (payload.successor ? ' البديل الحالي: ' + (payload.successor.system_name_ar || payload.successor.system_id) + '.' : '');
        return guard(payload);
      }

      /* RCA-08: operation stated, service/system not stated (policy 6) */
      if (op && !hasScope) {
        payload.action = 'clarify_service';
        var systems = [];
        confirmed.forEach(function (p) { var lbl = p.system_name_ar || p.general_category || 'خدمات عامة'; if (systems.indexOf(lbl) === -1) systems.push(lbl); });
        payload.clarify = {
          kind: 'service',
          question_ar: 'تقصد ' + OPERATION_AR[op] + ' أنهي خدمة أو نظام؟ دي الأكواد المؤكدة للعملية دي مصنّفة بالنظام، اختار النظام وأديك الكود على طول.',
          options: systems
        };
        payload.disclosure_ar = 'سؤال العملية من غير خدمة محددة — لازم نحدد النظام الأول عشان الكود يكون صح.';
        return guard(payload);
      }

      if (conflicts.length) {
        payload.action = 'conflict';
        payload.disclosure_ar = 'فيه تعارض مسجل على الكود ده بين مصدرين — أكّد من السيستم الحي (BSS) قبل التنفيذ، ومفيش ترجيح آلي بين القيم.';
        return guard(payload);
      }
      if (confirmed.length) {
        payload.action = 'answer';
        if (unconfirmed.length) {
          payload.disclosure_ar = 'وفيه ' + unconfirmed.length + ' كود إضافي مسجل لخدمات قريبة بس نوع عمليته لسه قيد التأكيد — مش معروض كإجابة نهائية.';
        }
        return guard(payload);
      }
      if (unconfirmed.length) {
        payload.action = 'disclose_clarify';
        var candOps = [];
        unconfirmed.forEach(function (p) {
          (p.operation_candidates || []).forEach(function (c) { if (candOps.indexOf(c) === -1) candOps.push(c); });
          if (p.operation && candOps.indexOf(p.operation) === -1) candOps.push(p.operation);
        });
        payload.clarify = {
          kind: 'operation',
          question_ar: 'الكود المسجل للخدمة دي نوع عمليته لسه قيد التأكيد — تقصد ' +
            candOps.map(function (c) { return OPERATION_AR[c] || c; }).join(' ولا ') + '؟',
          options: candOps
        };
        payload.disclosure_ar = 'الأكواد دي مسجلة عندي للخدمة المطلوبة بس نوع عمليتها لسه قيد التأكيد، فمش هقدر أأكدها لك كإجابة نهائية قبل مراجعة الأدمن.';
        return guard(payload);
      }
      if (reference.length) {
        payload.action = 'reference_only';
        payload.successor = reference[0].successor || null;
        payload.disclosure_ar = 'الأكواد المطابقة دي لأنظمة موقوفة (Grandfather) — مرجعية فقط للعملاء الحاليين.';
        return guard(payload);
      }
      payload.disclosure_ar = 'المعلومة دي مش موجودة عندي في المصادر المتاحة حالياً، ومش هقدر أأكدها لك';
      return guard(payload);
    }

    function findById(id) {
      var e = byId[id];
      return e ? project(e, e.code_id === id ? 'entity' : 'alias') : null;
    }

    function verifyCodeExists(code) { return codeSet[code] === true; }

    /* Mirror resolution for display wiring: a KB code row (system +
       code + service, or a general mirror) maps to its canonical
       code-db entity so chat/retrieval can apply the display policy
       to legacy-ranked rows without re-implementing classification. */
    function entityFor(systemId, code, service) {
      var i, e;
      for (i = 0; i < entities.length; i++) {
        e = entities[i];
        if (e.code !== code) continue;
        if (systemId && e.system_id === systemId && e.usage === service) return project(e, 'entity');
      }
      for (i = 0; i < entities.length; i++) {
        e = entities[i];
        if (e.code !== code) continue;
        if (systemId && e.system_id === systemId) return project(e, 'entity');
        if (!systemId && e.system_id == null && e.usage === service) return project(e, 'entity');
      }
      for (i = 0; i < entities.length; i++) {
        e = entities[i];
        if (e.code === code && e.usage === service) return project(e, 'mirror');
      }
      return null;
    }

    return {
      VERSION: VERSION,
      findCodes: findCodes,
      findById: findById,
      entityFor: entityFor,
      verifyCodeExists: verifyCodeExists,
      entities: entities,
      OPERATIONS: OPERATIONS
    };
  }

  /* Wave 3 display wiring: admin codeop:* decisions (Phase ط) are
     the ONLY path that promotes a «قيد التأكيد» operation to a final
     answer. applyDecisions returns a NEW db object; the base
     entities are never mutated and no code value ever changes.
     Rules (mirroring fact-overrides codeRowView + write-time locks):
     - approved decision -> approval 'approved', operation/product
       from the decision, last_reviewed recorded.
     - T0 conflict rows stay locked: a decision applies only with
       evidence_type 'bss_live' (write-time also requires the linked
       conflict resolved); anything else leaves 'conflict' intact.
     - grandfather/reference-only rows are never promoted.
     - multi_op widens operation_candidates but stays unconfirmed.
     - keep_pending / link_product keep «قيد التأكيد».
     - stale guard: when the live code value no longer matches the
       decision's code_value_snapshot, an approved row returns to
       «قيد التأكيد» until re-approved (opts.currentCodeOf). */
  function decisionValueOf(records, codeId) {
    if (!records) return null;
    var direct = records[codeId];
    if (direct && typeof direct === 'object') return direct.value && typeof direct.value === 'object' ? direct.value : direct;
    var rec = records['codeop:' + codeId];
    if (rec && typeof rec === 'object') return rec.value && typeof rec.value === 'object' ? rec.value : rec;
    return null;
  }
  function applyDecisions(db, records, opts) {
    opts = opts || {};
    var entities = ((db && db.entities) || []).map(function (e) {
      var v = decisionValueOf(records, e.code_id);
      if (!v) return e;
      var c = {};
      Object.keys(e).forEach(function (k) { c[k] = e[k]; });
      var gfRef = e.approval_status === 'reference-only' || e.validity === 'grandfather';
      var isConflict = e.approval_status === 'conflict';
      if (v.operation != null && OPERATIONS.indexOf(v.operation) !== -1) {
        if (v.decision === 'multi_op') {
          var cands = (e.operation_candidates || []).slice();
          if (cands.indexOf(v.operation) === -1) cands.push(v.operation);
          if (e.operation && cands.indexOf(e.operation) === -1) cands.push(e.operation);
          c.operation_candidates = cands;
        } else {
          c.operation = v.operation;
        }
      }
      if (v.product_id != null) c.product_id = v.product_id;
      if (v.last_reviewed) c.last_reviewed = v.last_reviewed;
      if (gfRef) {
        c.approval_status = 'reference-only';
      } else if (isConflict) {
        if (v.approval_status === 'approved' && v.evidence_type === 'bss_live') {
          c.approval_status = 'approved';
          c.classification_status = 'approved';
        }
      } else if (v.approval_status === 'approved' && (v.decision === 'approve' || v.decision === 'change')) {
        c.approval_status = 'approved';
        c.classification_status = 'approved';
        if (typeof opts.currentCodeOf === 'function' && v.code_value_snapshot != null) {
          var cur = opts.currentCodeOf(e);
          if (cur != null && String(cur) !== String(v.code_value_snapshot)) {
            c.approval_status = 'قيد التأكيد';
            c.classification_status = 'قيد التأكيد';
            c.stale_code_value = true;
          }
        }
      }
      c.decision = { decision: v.decision || null, evidence_type: v.evidence_type || null, last_reviewed: v.last_reviewed || null };
      return c;
    });
    var out = {};
    Object.keys(db || {}).forEach(function (k) { out[k] = db[k]; });
    out.entities = entities;
    return out;
  }

  /* ---- Wave 3 display planning (moved out of chat.js so the lazy
     code-db bundle carries the policy text + lane logic; chat keeps
     only scope resolution + HTML rendering). Behavior is identical
     to the chat-side original: service-named asks lead with their
     entity lane, operation asks follow the findCodes lanes, and a
     distinctive service token with no system/product scope hands
     the ask back to the legacy exactness ranking. ---- */
  var OPW = { 'تجديد': 1, 'غاء': 1, 'الغاء': 1, 'اشتراك': 1, 'تفعيل': 1, 'استعلام': 1, 'تعديل': 1, 'تحويل': 1, 'باقه': 1, 'نظام': 1, 'خدمه': 1 };
  var OPWORDS = { 'كود': 1, 'اكواد': 1, 'باقه': 1, 'تجديد': 1, 'الغاء': 1, 'الغي': 1, 'اشتراك': 1, 'اشترك': 1, 'تفعيل': 1, 'استعلام': 1, 'تعديل': 1, 'تغيير': 1, 'تحويل': 1, 'نظام': 1, 'خدمه': 1, 'بتاع': 1, 'ايه': 1, 'عايز': 1, 'عاوز': 1, 'ازاي': 1, 'كام': 1 };
  var CAND_AR = { activation: 'اشتراك/تفعيل', cancellation: 'إلغاء', renewal: 'تجديد', inquiry: 'استعلام', modification: 'تعديل', migration: 'تحويل نظام', other: 'عملية تانية' };
  var OP_AR_FULL = { renewal: 'التجديد', cancellation: 'الإلغاء', activation: 'الاشتراك/التفعيل', inquiry: 'الاستعلام', modification: 'التعديل', migration: 'تحويل النظام', other: 'أخرى' };
  var OP_AR_SHORT = { renewal: 'تجديد', cancellation: 'إلغاء', activation: 'اشتراك', inquiry: 'استعلام', modification: 'تعديل', migration: 'تحويل', other: '' };
  var OP_SEND_AR = { renewal: 'التجديد', cancellation: 'الغاء', activation: 'اشتراك', inquiry: 'استعلام', modification: 'تعديل' };
  function stripSvc(t) { var x = t.indexOf('ال') === 0 && t.length > 3 ? t.slice(2) : t; return x.replace(/ء$/, ''); }
  function stripAl(t) { return t.indexOf('ال') === 0 && t.length > 3 ? t.slice(2) : t; }
  function distinctiveToks(qToks) {
    return (qToks || []).map(stripAl).filter(function (t) { return t.length >= 3 && !OPWORDS[t]; });
  }
  function serviceMatch(pol, opts) {
    var op = opts.operation, scope = opts.system_id || null, tokenize = opts.tokenize;
    var qToksS = tokenize(opts.q || '').map(stripSvc).filter(function (t) { return t.length >= 2 && t !== 'كود' && t !== 'اكواد'; });
    var best = null, bestScore = 0;
    (pol.entities || []).forEach(function (e) {
      if (scope && e.system_id !== scope) return;
      var stSeen = {}, st = [];
      tokenize(e.usage || '').map(stripSvc).forEach(function (t) { if (t !== 'كود' && t !== 'اكواد' && t.length >= 2 && !stSeen[t]) { stSeen[t] = 1; st.push(t); } });
      var matchedToks = st.filter(function (t) { return qToksS.indexOf(t) !== -1; });
      var matched = matchedToks.length;
      var distinctive = matchedToks.filter(function (t) { return !OPW[t]; }).length;
      var numeric = st.some(function (t) { return /^\d+$/.test(t) && qToksS.indexOf(t) !== -1; });
      var opFit = (e.approval_status === 'approved' && e.operation === op) ? 4 : ((e.operation_candidates || []).indexOf(op) !== -1 ? 1 : 0);
      var exactAll = st.length >= 2 && matched === st.length && opFit > 0;
      var score = matched + (numeric ? 2 : 0) + opFit + (exactAll ? 6 : 0);
      var eligible = matched >= 2 && distinctive >= 1 || (distinctive >= 1 && e.approval_status === 'approved' && e.operation === op);
      if (eligible && score > bestScore) { bestScore = score; best = e; }
    });
    /* a grandfather exact-name lane yields when an approved entity
       carries the same service name («التجديد المبكر» exists on
       current systems too) */
    var approvedNamesake = !!(best && best.approval_status === 'reference-only' && (pol.entities || []).some(function (e) {
      if (e.approval_status !== 'approved' || e.operation !== op) return false;
      var st2 = tokenize(e.usage || '').map(stripSvc).filter(function (t) { return t.length >= 2; });
      return st2.filter(function (t) { return qToksS.indexOf(t) !== -1 && !OPW[t]; }).length >= 1 && st2.filter(function (t) { return qToksS.indexOf(t) !== -1; }).length >= 2;
    }));
    return { best: best, bestScore: bestScore, approvedNamesake: approvedNamesake };
  }
  function planCodeDisplay(pol, opts) {
    var op = opts.operation, scope = opts.system_id || null, productId = opts.product_id || null;
    var payload = pol.findCodes({ system_id: scope, operation: op, product_id: productId });
    if (!payload || payload.action === 'not_found') return { kind: 'none' };
    var sm = serviceMatch(pol, { operation: op, system_id: scope, q: opts.q, tokenize: opts.tokenize });
    var svcBest = sm.best;
    if (svcBest && svcBest.approval_status === 'reference-only' && !sm.approvedNamesake) {
      return { kind: 'service_reference', svcBest: svcBest, payload: payload, confirmedAlt: (payload.confirmed || []).slice(0, 4) };
    }
    if (svcBest && svcBest.approval_status === 'قيد التأكيد') {
      var cands = (svcBest.operation_candidates || []).map(function (o) { return CAND_AR[o] || o; });
      return { kind: 'service_unconfirmed', svcBest: svcBest, payload: payload, candsAr: cands };
    }
    if (svcBest && svcBest.approval_status === 'approved' && svcBest.operation === op) {
      var rest = payload.action === 'answer' ? payload.confirmed.filter(function (e) { return e.code_id !== svcBest.code_id; }).slice(0, 7) : [];
      return { kind: 'service_approved', svcBest: svcBest, payload: payload, rest: rest };
    }
    if (!scope && !productId && opts.svcHit) return { kind: 'legacy' };
    if (payload.action === 'clarify_service') {
      return { kind: 'clarify_service', payload: payload, opArFull: OP_AR_FULL[payload.query.operation] || '', confirmed: payload.confirmed.slice(0, 8), confirmedOverflow: payload.confirmed.length > 8 ? payload.confirmed.length - 8 : 0, referenceOnly: payload.reference_only, chipOpAr: OP_SEND_AR[payload.query.operation] || '' };
    }
    if (payload.action === 'conflict') {
      /* a conflict pair is never product-filtered */
      var confSys = scope || (payload.conflicts[0] && payload.conflicts[0].system_id) || null;
      var confAll = confSys ? pol.findCodes({ system_id: confSys, operation: op, product_id: null }) : payload;
      var conflictList = (confAll && confAll.conflicts && confAll.conflicts.length) ? confAll.conflicts : payload.conflicts;
      return { kind: 'conflict', payload: payload, conflictList: conflictList, confirmed: payload.confirmed || [] };
    }
    if (payload.action === 'reference_only') return { kind: 'reference_only', payload: payload };
    if (payload.action === 'disclose_clarify') return { kind: 'disclose_clarify', payload: payload, opArShort: OP_AR_SHORT[op] || '' };
    if (payload.action === 'answer') {
      return { kind: 'answer', payload: payload, confirmed: payload.confirmed.slice(0, 8), confirmedOverflow: payload.confirmed.length > 8 ? payload.confirmed.length - 8 : 0, unconfirmed: (payload.unconfirmed || []).slice(0, 3), hasReference: !!(payload.reference_only && payload.reference_only.length) };
    }
    return { kind: 'none' };
  }
  /* server/browser-shared code fact entries (byte-identical strings;
     caps: confirmed 8, unconfirmed 4, reference 4, conflicts all) */
  function factEntries(pol, query, sysNameOf) {
    var pl = pol.findCodes({ system_id: query.system_id || null, operation: query.operation, product_id: null });
    if (!pl) return [];
    var out = [];
    if (pl.disclosure_ar) out.push({ key: null, text: 'تنبيه أكواد: ' + pl.disclosure_ar });
    (pl.conflicts || []).forEach(function (e) { out.push({ key: e.code + '|' + e.usage, text: 'كود متعارض: ' + e.usage + ' = ' + e.code + ' | نظام: ' + sysNameOf(e) + ' (تعارض مسجل — أكّد من السيستم الحي قبل التنفيذ، ومفيش ترجيح آلي بين القيم)' }); });
    (pl.confirmed || []).slice(0, 8).forEach(function (e) { out.push({ key: e.code + '|' + e.usage, text: 'كود مؤكد: ' + e.usage + ' = ' + e.code + ' | نظام: ' + sysNameOf(e) }); });
    (pl.unconfirmed || []).slice(0, 4).forEach(function (e) { out.push({ key: e.code + '|' + e.usage, text: 'كود قيد التأكيد: ' + e.usage + ' = ' + e.code + ' | نظام: ' + sysNameOf(e) + ' (نوع العملية غير مؤكد — لا تعرضه كإجابة نهائية)' }); });
    (pl.reference_only || []).slice(0, 4).forEach(function (e) { out.push({ key: e.code + '|' + e.usage, text: 'كود مرجعي (نظام موقوف): ' + e.usage + ' = ' + e.code + ' | نظام: ' + sysNameOf(e) }); });
    return out;
  }
  var displayText = {
    suffixFor: function (e) {
      if (!e) return '';
      if (e.approval_status === 'قيد التأكيد') return ' (نوع عملية الكود قيد التأكيد — لا تعرضه كإجابة نهائية مؤكدة)';
      if (e.approval_status === 'conflict') return ' (تعارض مسجل على الكود — أكّد من السيستم الحي قبل التنفيذ، ومفيش ترجيح آلي بين القيم)';
      if (e.approval_status === 'reference-only') return ' (نظام موقوف — الكود مرجعي فقط للمشتركين الحاليين)';
      return '';
    },
    badgeFor: function (e) {
      if (!e) return '';
      if (e.approval_status === 'قيد التأكيد') return ' <span class="badge amber">قيد التأكيد — نوع العملية غير مؤكد</span>';
      if (e.approval_status === 'conflict') return ' <span class="badge amber">تعارض — أكّد من السيستم الحي قبل التنفيذ</span>';
      if (e.approval_status === 'reference-only') return ' <span class="badge">موقوفة — مرجعي فقط</span>';
      return '';
    },
    gfServiceWarn: '🕰️ الخدمة دي مسجلة على نظام موقوف (Grandfather) — الكود مرجعي للمشتركين فيه فعليًا بس، ومش متاح للاشتراك أو التحويل الجديد.',
    unconfirmedWarn: '⚠️ الكود ده مسجل عندي للخدمة المطلوبة بس نوع عمليته لسه قيد التأكيد، فمش هقدر أأكده لك كإجابة نهائية قبل مراجعة الأدمن.',
    candClarify: function (cands) { return '📌 نوع عملية الكود لسه قيد التأكيد — تقصد ' + cands.join(' ولا ') + '؟ أكّد العملية من السيستم الحي قبل التنفيذ.'; },
    clarifyOverflow: function (n) { return '📌 وفيه ' + n + ' كود مؤكد تاني لنفس العملية في أنظمة تانية — اختار النظام وأعرضلك أكواده المحددة.'; },
    referenceLaneWarn: '🕰️ وفيه أكواد لأنظمة موقوفة (Grandfather) لنفس العملية — مرجعية للمشتركين الحاليين فقط، ومش متاحة للاشتراك أو التحويل الجديد.',
    discloseLead: function (opAr, sysName) { return '📌 مفيش كود ' + opAr + ' مستقل مسجل مؤكد لنظام ' + sysName + ' في البيانات الحالية، ومفيش عندي خطوات مؤكدة من الكود الرئيسي — اللي تحت مرشحات مسجلة نوع عمليتها قيد التأكيد.'; },
    answerOverflow: function (n) { return '📌 وفيه ' + n + ' كود مؤكد تاني لنفس العملية — قولي اسم الباقة أو الخدمة وأعرضلك الكود المحدد على طول.'; },
    referenceNote: '🕰️ أكواد أنظمة موقوفة لنفس العملية موجودة كمرجع للمشتركين الحاليين فقط.',
    confirmedBySystem: function (opAr) { return 'الأكواد المؤكدة لعملية ' + opAr + ' مصنّفة بالنظام:'; },
    successorAsk: function (name) { return '✅ البديل الحالي: <b>' + name + '</b> — اسألني «اكواد ' + name + '» وأعرضلك أكواده الحالية.'; },
    successorAskShort: function (name) { return '✅ البديل الحالي: <b>' + name + '</b> — اسألني «اكواد ' + name + '» وأعرضهالك.'; },
    indigoWarning: 'تنبيه: «انديجو» اسم مشترك لأربعة أنظمة موقوفة مختلفة — اسأل العميل عن النظام المقصود بالظبط (اوبن/بلس/سي ال/هوم) قبل عرض أي سعر أو كود، ومتختارش نظام واحد من نفسك.'
  };

  function operationFallback(q) {
    if (/(الغاء|الغي|إلغاء|ايقاف|إيقاف)/.test(q)) return 'cancellation';
    if (/(تجديد|اجدد|جدد)/.test(q)) return 'renewal';
    if (/(اشترك|اشتراك|تفعيل|افعل)/.test(q)) return 'activation';
    /* bare «رصيد» is not an inquiry («كود تحويل رصيد» is a transfer ask) */
    if (/(استعلام|استفسار|معرفه|المتبقي|متبقي|رصيدي|فاضل|باقي)/.test(q)) return 'inquiry';
    if (/(تعديل|تغيير|ترقيه)/.test(q)) return 'modification';
    return null;
  }
  /* HTML assembly for a display plan; chat injects its esc/row/src
     helpers so rendering stays byte-identical to the chat original. */
  function renderCodePlan(plan, H) {
    var DT = displayText, payload = plan.payload;
    var rows = function (list) { return list.map(function (e) { return H.rowHtml(e); }).join(''); };
    if (plan.kind === 'service_reference') {
      var sucS = plan.svcBest.successor ? H.sysById(plan.svcBest.successor.system_id || plan.svcBest.successor) : null;
      var hs = '<div class="chat-warn">' + DT.gfServiceWarn + '</div>' + H.rowHtml(plan.svcBest);
      if (sucS) hs += DT.successorAsk(H.esc(sucS.name_ar));
      if (plan.confirmedAlt.length) hs += rows(plan.confirmedAlt);
      hs += H.srcLine(plan.svcBest.system_id || null);
      return { html: hs, ctx: sucS ? { lastSystem: sucS.id } : {} };
    }
    if (plan.kind === 'service_unconfirmed') {
      var hh = '<div class="chat-warn">' + DT.unconfirmedWarn + '</div>' + H.rowHtml(plan.svcBest);
      if (plan.candsAr.length > 1) hh += '<div class="chat-warn">' + DT.candClarify(plan.candsAr) + '</div>';
      hh += H.srcLine(plan.svcBest.system_id || null);
      return { html: hh, ctx: plan.svcBest.system_id ? { lastSystem: plan.svcBest.system_id } : {} };
    }
    if (plan.kind === 'service_approved') {
      var hh2 = H.rowHtml(plan.svcBest);
      if (plan.rest.length) hh2 += rows(plan.rest);
      if (payload.action === 'answer' && payload.disclosure_ar) hh2 += '<div class="chat-warn">📌 ' + H.esc(payload.disclosure_ar) + '</div>';
      hh2 += H.srcLine(plan.svcBest.system_id || null);
      return { html: hh2, ctx: plan.svcBest.system_id ? { lastSystem: plan.svcBest.system_id } : {} };
    }
    var h = '';
    if (plan.kind === 'clarify_service') {
      h += '<div class="chat-warn">📌 ' + H.esc(payload.clarify.question_ar) + '</div>';
      if (plan.confirmed.length) {
        h += '<b>' + DT.confirmedBySystem(H.esc(plan.opArFull)) + '</b>' + rows(plan.confirmed);
        if (plan.confirmedOverflow) h += '<div class="chat-warn">' + DT.clarifyOverflow(plan.confirmedOverflow) + '</div>';
      }
      if (plan.referenceOnly.length) h += '<div class="chat-warn">' + DT.referenceLaneWarn + '</div>' + rows(plan.referenceOnly);
      h += H.srcLine(null);
      var chips = (payload.clarify.options || []).slice(0, 4).map(function (o) { return { label: o, send: 'كود ' + plan.chipOpAr + ' ' + o }; });
      return { html: h, ctx: {}, chips: chips };
    }
    if (plan.kind === 'conflict') {
      h += '<div class="chat-warn">⚠️ ' + H.esc(payload.disclosure_ar) + '</div>' + rows(plan.conflictList);
      if (plan.confirmed.length) h += rows(plan.confirmed);
      h += H.srcLine(H.scope || null);
      return { html: h, ctx: H.scope ? { lastSystem: H.scope } : {} };
    }
    if (plan.kind === 'reference_only') {
      var suc = payload.successor ? H.sysById(payload.successor.system_id || payload.successor) : null;
      h += '<div class="chat-warn">🕰️ ' + H.esc(payload.disclosure_ar) + '</div>' + rows(payload.reference_only);
      if (suc) h += DT.successorAskShort(H.esc(suc.name_ar));
      h += H.srcLine(H.scope || null);
      return { html: h, ctx: suc ? { lastSystem: suc.id } : {} };
    }
    if (plan.kind === 'disclose_clarify') {
      if (H.scope && plan.opArShort) h += '<div class="chat-warn">' + DT.discloseLead(plan.opArShort, H.esc(H.sysName || H.scope)) + '</div>';
      h += '<div class="chat-warn">⚠️ ' + H.esc(payload.disclosure_ar) + '</div>' + rows(payload.unconfirmed);
      if (payload.clarify) h += '<div class="chat-warn">📌 ' + H.esc(payload.clarify.question_ar) + '</div>';
      h += H.srcLine(H.scope || null);
      return { html: h, ctx: H.scope ? { lastSystem: H.scope } : {} };
    }
    if (plan.kind === 'answer') {
      h += rows(plan.confirmed);
      if (plan.confirmedOverflow) h += '<div class="chat-warn">' + DT.answerOverflow(plan.confirmedOverflow) + '</div>';
      if (payload.disclosure_ar) h += '<div class="chat-warn">📌 ' + H.esc(payload.disclosure_ar) + '</div>';
      if (plan.unconfirmed.length) h += rows(plan.unconfirmed);
      if (plan.hasReference) h += '<div class="chat-warn">' + DT.referenceNote + '</div>';
      h += H.srcLine(H.scope || null);
      return { html: h, ctx: H.scope ? { lastSystem: H.scope } : {} };
    }
    return null;
  }
  /* Phase د retrieval text (lazy bundle): system alias spellings +
     typed token text for the browser index. The index stamp flips
     when this bundle lands, so the first ask may rank without them
     and every later ask ranks with them. */
  var SYS_SPELLINGS = {
    'telephonet': 'تيليفونت تليفونت telephonet', 'indigo-open': 'انديجو اوبن indigo open',
    'indigo-plus': 'انديجو بلس indigo plus', 'indigo-cl': 'انديجو سي ال indigo cl',
    'indigo-home': 'انديجو هوم indigo home indigo adsl', 'tazbeet-old': 'تظبيط القديم تظبيط قديم old tazbeet',
    'old-control-kix': 'كنترول القديم كنترول قديم اولد كنترول كيكس كنترول old control control kix',
    'grandfather-control': 'جراندفاذر كنترول كنترول الجد grandfather control',
    'old-kix': 'كيكس القديم كيكس قديم اولد كيكس old kix', 'new-kix': 'كيكس الجديد كيكس جديد نيو كيكس new kix',
    'system-12pt': '12 قرش اتناشر قرش اثناشر قرش', 'ahlawy': 'اهلاوي ahlawy',
    'we-gold': 'جولد دهبي ذهبي gold', 'we-space': 'سبيس space ساحل sa7el', 'we-life': 'لايف life',
    'we-onehome': 'وان هوم ون هوم onehome one home', 'onehome-enterprise': 'وان هوم انتربرايز onehome enterprise',
    'nitro': 'نيترو nitro', 'nitro-x': 'نيترو اكس nitro x', 'nitro-extra': 'نيترو اكسترا nitro extra',
    'we-sonic': 'سونيك سونك sonic', 'we-mix': 'ميكس mix', 'we-mix-plus': 'ميكس بلس mix plus',
    'we-air': 'اير هواي air', 'we-business-air': 'هوائي الشركات اير شركات business air',
    'we-club': 'كلوب club', 'we-pay': 'محفظه والت وي باي we pay', 'roaming': 'تجوال roaming',
    'super-kix': 'كيكس kix', 'tazbeet-new': 'تظبيط tazbeet', 'mifi-devices': 'ميفي mifi',
    'we-business-internet': 'انترنت شركات business internet'
  };
  function typedBodyText(t, p) {
    if (!t) return '';
    var bits = [];
    var comp = t.capacity.components;
    if (comp.streaming != null) bits.push('ستريمنج مشاهدة فيديو streaming');
    if (comp.gaming != null) bits.push('جيمينج العاب gaming');
    if (comp.night != null) bits.push('ليلي night');
    if (comp.bonus != null) bits.push('بونص اضافي bonus');
    if (t.capacity.value != null) bits.push('سعة ' + t.capacity.value + ' ' + (t.capacity.unit === 'MB' ? 'ميجا' : 'جيجا'));
    if (t.capacity.mb_native) bits.push('ميجابايتس ميجا');
    if (t.speed.mbps != null) bits.push('سرعة ' + t.speed.mbps + ' ميجا Mbps');
    if (t.speed.raw_text) bits.push(t.speed.raw_text);
    if (t.voice.minutes != null) bits.push('دقايق مكالمات صوت');
    if (t.billing.group === 'card') bits.push('كارت مسبق الدفع prepaid');
    if (t.billing.group === 'bill') bits.push('فاتورة postpaid');
    if (t.billing.group === 'corp') bits.push('شركات corporate business');
    if (t.period.value === 'annual' || t.period.value === 'yearly') bits.push('سنوي سنة annual');
    if (t.period.value === 'quarterly') bits.push('ربع سنوي quarterly');
    if (t.period.value === 'once') bits.push('مرة واحدة once');
    bits.push((p && p.bss_name) || '');
    return bits.join(' ');
  }
  function resolveScope(H) {
    var scope = null;
    if (H.fs && H.fs.score >= 12 && !(H.fs.id === 'indigo-open' && H.aliasAmbiguous)) scope = H.fs.id;
    if (!scope && H.qoSystemId && H.qoSystemId !== 'indigo' && H.qoSystemId !== 'nitro' && H.qoSystemId !== 'mnp' && H.sysExists(H.qoSystemId)) scope = H.qoSystemId;
    return scope;
  }
  function buildSeen(resCodes, H) {
    var seen = {};
    (resCodes || []).filter(function (r) { return (r.score || 0) >= 5.5; }).slice(0, 3).forEach(function (r) {
      var sv = r.item.service;
      if (r.item.system) { var ci = H.idxOf(r.item.system.codes, r.item); if (ci !== -1) sv = H.dt('code:' + r.item.system.id + ':' + ci + ':service', sv); }
      else { var gi = H.idxOf(H.generalCodes, r.item); if (gi !== -1) sv = H.dt('gencode:' + gi + ':service', sv); }
      seen[r.item.code + '|' + sv] = 1;
    });
    return seen;
  }
  function svcHitScan(dToks, codeLists, tokenize) {
    var hit = false;
    (codeLists || []).forEach(function (list) {
      (list || []).forEach(function (c) {
        if (hit) return;
        var st = tokenize(c.service || '').map(stripAl);
        if (dToks.some(function (t) { return st.indexOf(t) !== -1; })) hit = true;
      });
    });
    return hit;
  }
  function renderRow(e, H) {
    return '<div class="chat-item">📟 ' + H.esc(e.usage) + (H.sysName ? ' <span class="badge">' + H.esc(H.sysName) + '</span>' : (e.general_category ? ' <span class="badge">' + H.esc(e.general_category) + '</span>' : '')) + H.factNoteHtml + displayText.badgeFor(e) +
      '<br><span class="bigcode" dir="ltr">' + H.esc(e.code) + '</span> <button class="btn ghost sm" data-copycode="' + H.esc(e.code) + '">📋 انسخ</button></div>';
  }
  function renderIndigoGroup(grp, H) {
    var h = '<div class="chat-warn">' + displayText.indigoHeader + '</div>';
    grp.forEach(function (id) {
      var s = H.sysById(id); if (!s) return;
      var suc = s.successor ? H.sysById(s.successor) : null;
      h += '<div class="chat-item">🕰️ <b>' + H.esc(s.name_ar) + '</b> — موقوفة' + (suc ? ' · البديل الحالي: <b>' + H.esc(suc.name_ar) + '</b>' : '') + '</div>';
    });
    h += H.sell ? displayText.indigoSell : displayText.indigoAsk;
    h += H.srcLine(null);
    var chips = grp.map(function (id) {
      var s = H.sysById(id);
      var nm = s ? s.name_ar.split('—')[0].trim() : id;
      return { label: nm, send: H.chipPrefix + nm };
    });
    return { html: h, ctx: {}, chips: chips };
  }
  /* factsMeta code-policy block: scope sanitation + fact lines.
     Chat supplies the seen-set (rendered meta.codes) and sysNameOf. */
  function codePolicyMeta(pol, qo, H) {
    var scope = null;
    if (qo.system_id && qo.system_id !== 'indigo' && qo.system_id !== 'nitro' && qo.system_id !== 'mnp' && H.sysExists(qo.system_id)) scope = qo.system_id;
    var meta = { operation: qo.operation || null, system_id: scope };
    var lines = [];
    if (meta.operation && pol) {
      factEntries(pol, { system_id: scope, operation: meta.operation }, H.sysNameOf).forEach(function (en) { if (!en.key || !H.seen[en.key]) lines.push(en.text); });
    }
    return { meta: meta, scope: scope, lines: lines };
  }
  displayText.indigoHeader = '🕰️ «انديجو» مش نظام واحد — ده اسم مشترك لأربعة أنظمة Grandfather <b>موقوفة</b> مختلفة، وكل نظام منها مش متاح للبيع أو الاشتراك أو التحويل الجديد. المعلومات عنها مرجع للمشتركين فيها فعليًا بس. تقصد أنهي نظام بالظبط؟';
  displayText.indigoSell = '✅ للبيع والاشتراك الجديد استخدم البدائل الحالية (WE Gold لأنظمة الموبايل، وWE OneHome لانديجو هوم) — اسألني عن أي بديل وأعرضلك باقاته وأسعاره.';
  displayText.indigoAsk = 'قولي اسم النظام كامل (اوبن/بلس/سي ال/هوم) وأعرضلك المعلومة المرجعية بتاعته على طول.';

  var api = { VERSION: VERSION, create: create, applyDecisions: applyDecisions, OPERATIONS: OPERATIONS, OPERATION_AR: OPERATION_AR, serviceMatch: serviceMatch, distinctiveToks: distinctiveToks, planCodeDisplay: planCodeDisplay, renderCodePlan: renderCodePlan, operationFallback: operationFallback, factEntries: factEntries, displayText: displayText, SYS_SPELLINGS: SYS_SPELLINGS, typedBodyText: typedBodyText, renderIndigoGroup: renderIndigoGroup, codePolicyMeta: codePolicyMeta, resolveScope: resolveScope, buildSeen: buildSeen, svcHitScan: svcHitScan, renderRow: renderRow };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WECodeDbCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
