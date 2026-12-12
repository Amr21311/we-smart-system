/* WE Sales Hub — AI 5.0-4: Knowledge Graph / Unified Schema core.
   Pure, deterministic derivation + query logic shared byte-identically
   by the browser (js/graph-core.js, window.WEGraphCore) and the
   server (api/_graph-core.js).

   Architecture (AI-5.0-ARCHITECTURE-REVIEW §د + §6 + §9): the graph
   is a build-time DERIVED projection of the single canonical source
   (product schema + code DB + KB conflicts/cross-refs) — never a
   second editable database. Every edge carries source_type +
   last_reviewed + approval_status. The graph carries structure and
   IDs ONLY: no price values ever enter it (prices are read from the
   KB at answer time, so an admin price override can never leak into
   a relationship claim, while an admin rename is reflected because
   derivation reads the live names).

   Node types: system, product, code, procedure, fee, division,
   billing, conflict. Edge types: belongs_to, in_division,
   billing_type, successor_of, code_link, procedure_of, fee_of,
   conflict_about, cross_ref (related — NEVER a successor).
   conflict_about edges exist only where the conflict record itself
   identifies its subject by a deterministic rule (billing-<id>,
   gold-staff-<tier>, an exact code string in the topic, full
   distinctive-token containment of a product name, or a unique
   top-scoring system); otherwise the conflict node stays unlinked —
   the graph never guesses a subject.

   SINGLE SOURCE: scripts/build.js copies this file byte-identically
   to vercel-site/js/graph-core.js and vercel-site/api/_graph-core.js;
   scripts/build-graph.js emits vercel-site/api/_graph.json from the
   canonical files and the integrity suite pins its hash. */
(function (root) {
  'use strict';

  var VERSION = '5.0-4';
  var SYS = 'sys:', PROD = 'prod:', CODE = 'code:', PROC = 'proc:', FEE = 'fee:', CONF = 'conf:';
  var E_BELONGS = 'belongs_to', E_SUCC = 'successor_of', E_CODE = 'code_link', E_CONF = 'conflict_about', E_PROC = 'procedure_of', E_FEE = 'fee_of', E_XREF = 'cross_ref';

  function normalize(s) {
    return String(s == null ? '' : s)
      .replace(/[ً-ٰٟ]/g, '')
      .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
      .replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); })
      .toLowerCase().replace(/\s+/g, ' ').trim();
  }
  /* match tokens: normalized words + digit/letter boundary parts
     («2400gb» proves both 2400 and gb; «الارضي» folds to «ارضي») */
  function tokensOf(s) {
    var out = [], seen = {};
    function push(t) { if (t && !seen[t]) { seen[t] = 1; out.push(t); } }
    normalize(s).split(/[^a-z0-9\u0600-\u06FF]+/).forEach(function (t) {
      if (!t) return;
      push(t);
      if (/^ال/.test(t) && t.length > 3) push(t.slice(2));
      var parts = t.match(/[a-z]+|\d+|[\u0600-\u06FF]+/g) || [];
      if (parts.length > 1) parts.forEach(push);
    });
    return out;
  }
  var GENERIC = { 'we': 1, 'باقه': 1, 'باقات': 1, 'نظام': 1, 'الانظمه': 1, 'سعر': 1, 'اسعار': 1, 'موضوع': 1, 'في': 1, 'من': 1, 'علي': 1, 'الي': 1, 'معني': 1, 'كود': 1, 'اكواد': 1, 'رسوم': 1, 'قسط': 1, 'اقساط': 1, 'شهري': 1, 'سنوي': 1, 'السنويه': 1, 'الشهريه': 1, 'gb': 1, 'mb': 1, 'جيجا': 1, 'ميجا': 1, 'حساب': 1, 'الغاء': 1, 'اشتراك': 1 };
  function distinctive(toks) {
    return toks.filter(function (t) {
      if (GENERIC[t] || !(t.length >= 2 || /^\d+$/.test(t) || /^[a-z]$/.test(t))) return false;
      /* a composite token («3000gb») whose boundary parts are also
         present double-counts one name element — keep the parts */
      var m = t.match(/^([a-z]+)(\d+)$/) || t.match(/^(\d+)([a-z]+)$/);
      if (m && toks.indexOf(m[1]) !== -1 && toks.indexOf(m[2]) !== -1) return false;
      return true;
    });
  }
  function hasDigit(t) { return /\d/.test(t); }

  /* deterministic 64-bit-ish hash (two FNV-1a passes) — identical in
     Node and every browser, so build reproducibility is checkable */
  function hashStr(str) {
    function fnv(seed) {
      var h = seed >>> 0;
      for (var i = 0; i < str.length; i++) {
        var c = str.charCodeAt(i);
        h ^= (c & 0xff); h = Math.imul(h, 0x01000193) >>> 0;
        h ^= ((c >> 8) & 0xff); h = Math.imul(h, 0x01000193) >>> 0;
      }
      return ('0000000' + h.toString(16)).slice(-8);
    }
    return fnv(0x811c9dc5) + fnv(0x01000193 ^ 0x811c9dc5);
  }

  var BILLING_LABELS = { card: 'كارت (مسبق الدفع)', bill: 'فاتورة (آجل الدفع)', corp: 'شركات' };

  /* ---------- conflict subject identification (never a guess) ---------- */
  function conflictSubjects(conflict, products, systems, codeEntities) {
    var topicToks = tokensOf(conflict.topic || '');
    var idToks = tokensOf(String(conflict.id || '').replace(/-/g, ' '));
    var hay = {}; topicToks.concat(idToks).forEach(function (t) { hay[t] = 1; });
    var out = [];
    /* Rule A: billing-<product_id> identifies its product exactly */
    if (/^billing-/.test(conflict.id || '')) {
      var pid = conflict.id.slice('billing-'.length);
      if (products.some(function (p) { return p.id === pid; })) return [PROD + pid];
      return [];
    }
    /* Rule B: gold-staff-<tier> → both Gold variants of that tier */
    var gm = String(conflict.id || '').match(/^gold-staff-(\d+)$/);
    if (gm) {
      ['gold-home-' + gm[1], 'gold-standalone-' + gm[1]].forEach(function (id) {
        if (products.some(function (p) { return p.id === id; })) out.push(PROD + id);
      });
      return out;
    }
    /* Rule C: an exact code string in the topic → that code entity */
    var codeHits = (String(conflict.topic || '').match(/\*\d[\d*#]*#/g) || []);
    codeHits.forEach(function (cs) {
      (codeEntities || []).filter(function (e) { return e.code === cs; }).forEach(function (e) { out.push(CODE + e.code_id); });
    });
    /* Rule D: product identification by distinctive name tokens —
       full containment, or ≥3 hits covering ≥75% of the name (the
       speed token in «ULTRA 100 3000GB» is not part of the conflict
       topic), or a digit-bearing token unique to one product
       («B320» / «MF296R» identify their routers without brands).
       Only the max-hit group survives: «MEGA 3000 (صوت 50)» is the
       voice-50 variant, never its base sibling. */
    var dtByProduct = products.map(function (p) { return { id: p.id, dt: distinctive(tokensOf(p.name || '')), raw: tokensOf(p.name || '') }; });
    var digitTokenOwners = {};
    dtByProduct.forEach(function (x) { x.raw.filter(function (t) { return hasDigit(t) && t.length >= 4; }).forEach(function (t) { digitTokenOwners[t] = (digitTokenOwners[t] || 0) + 1; }); });
    var contained = [];
    dtByProduct.forEach(function (x) {
      if (!x.dt.length) return;
      var hits = x.dt.filter(function (t) { return hay[t]; }).length;
      var full = hits === x.dt.length;
      var digitToks = x.dt.filter(hasDigit);
      var digitUnique = x.raw.some(function (t) { return hay[t] && hasDigit(t) && t.length >= 4 && digitTokenOwners[t] === 1; });
      if ((full && (digitToks.length || x.dt.length >= 2)) || (hits >= 3 && hits / x.dt.length >= 0.75) || digitUnique) contained.push({ id: x.id, dt: x.dt, hits: hits });
    });
    if (contained.length) {
      var maxHits = Math.max.apply(null, contained.map(function (c) { return c.hits; }));
      contained = contained.filter(function (c) { return c.hits === maxHits; });
      contained = contained.filter(function (a) {
        return !contained.some(function (b) {
          return b !== a && a.dt.length < b.dt.length && a.dt.every(function (t) { return b.dt.indexOf(t) !== -1; });
        });
      });
    }
    if (contained.length && contained.length <= 4) {
      contained.forEach(function (c) { out.push(PROD + c.id); });
      return out;
    }
    /* Rule E: unique top-scoring system (weighted distinctive hits;
       full system-id token coverage breaks «WE Air» vs
       «WE Business Air» ties deterministically) */
    var best = null, bestScore = 0, tie = false;
    systems.forEach(function (s) {
      var idToksS = tokensOf(String(s.id || '').replace(/-/g, ' '));
      var dt = distinctive(tokensOf((s.name_ar || '') + ' ' + (s.name_en || '') + ' ' + String(s.id || '').replace(/-/g, ' ')));
      var score = 0, hits = 0;
      dt.forEach(function (t) { if (hay[t]) { hits++; score += Math.min(t.length, 5) + (hasDigit(t) ? 2 : 0); } });
      if (idToksS.length && idToksS.every(function (t) { return hay[t] || GENERIC[t]; })) score += 2;
      var strong = hits >= 2 || (hits === 1 && dt.some(function (t) { return hay[t] && (/^[a-z]{4,}$/.test(t) || hasDigit(t) || idToksS.indexOf(t) !== -1); }));
      if (!strong) return;
      if (score > bestScore) { best = s; bestScore = score; tie = false; }
      else if (score === bestScore) tie = true;
    });
    if (best && !tie) out.push(SYS + best.id);
    return out;
  }

  /* ---------- derivation ---------- */
  function buildFromData(data) {
    var systems = data.systems || [], products = data.products || [],
      codeEntities = data.codeEntities || [], conflicts = data.conflicts || [],
      divisions = data.divisions || [], sourceType = data.sourceType || 'product-schema';
    var nodes = [], edges = [], nodeById = {};
    function addNode(n) { if (!nodeById[n.id]) { nodeById[n.id] = n; nodes.push(n); } return nodeById[n.id]; }
    function addEdge(from, to, type, extra) {
      if (!nodeById[from] || !nodeById[to]) return;
      var e = { from: from, to: to, type: type, source_type: sourceType, last_reviewed: null, approval_status: 'approved' };
      if (extra) for (var k in extra) e[k] = extra[k];
      edges.push(e);
    }
    divisions.forEach(function (d) { addNode({ id: 'div:' + d.id, type: 'division', label: d.name_ar || d.id, division_id: d.id }); });
    Object.keys(BILLING_LABELS).forEach(function (g) { addNode({ id: 'bill:' + g, type: 'billing', label: BILLING_LABELS[g], billing_group: g }); });
    var sysById = {};
    systems.forEach(function (s) {
      sysById[s.id] = s;
      addNode({ id: SYS + s.id, type: 'system', label: s.name_ar || s.id, name_en: s.name_en || null, system_id: s.id, division: s.division || null, service_line: s.service_line || null, availability_status: s.availability || 'current', successor_id: s.successor || null });
    });
    systems.forEach(function (s) {
      if (s.division && nodeById['div:' + s.division]) addEdge(SYS + s.id, 'div:' + s.division, 'in_division', { last_reviewed: s.reviewed_at || null });
      if (s.successor && nodeById[SYS + s.successor]) addEdge(SYS + s.id, SYS + s.successor, E_SUCC, { source_type: 'approved-successor-map', last_reviewed: s.reviewed_at || null });
      (s.cross_refs || []).forEach(function (cr) {
        var target = typeof cr === 'string' ? cr : cr && cr.system;
        if (target && target !== s.id && nodeById[SYS + target]) addEdge(SYS + s.id, SYS + target, E_XREF, { source_type: 'kb-cross-refs', last_reviewed: s.reviewed_at || null });
      });
      (s.procedures || []).forEach(function (pr, i) {
        var pid = pr.id || (PROC + s.id + ':' + i);
        addNode({ id: PROC + pid, type: 'procedure', label: pr.title || pid, procedure_id: pid, system_id: s.id, scope: 'system' });
        addEdge(PROC + pid, SYS + s.id, E_PROC, { last_reviewed: s.reviewed_at || null });
      });
      (s.fees || []).forEach(function (f, i) {
        var fid = f.id || (FEE + s.id + ':' + i);
        addNode({ id: FEE + fid, type: 'fee', label: f.name || fid, fee_id: fid, system_id: s.id, scope: 'system' });
        addEdge(FEE + fid, SYS + s.id, E_FEE, { last_reviewed: s.reviewed_at || null });
      });
    });
    (data.generalProcedures || []).forEach(function (pr, i) {
      var pid = pr.id || ('proc-general:' + i);
      addNode({ id: PROC + pid, type: 'procedure', label: pr.title || pid, procedure_id: pid, system_id: null, scope: 'general' });
      if (nodeById['div:GEN']) addEdge(PROC + pid, 'div:GEN', E_PROC, {});
    });
    (data.generalFees || []).forEach(function (f, i) {
      var fid = f.id || ('fee-general:' + i);
      addNode({ id: FEE + fid, type: 'fee', label: f.name || fid, fee_id: fid, system_id: null, scope: 'general' });
      if (nodeById['div:GEN']) addEdge(FEE + fid, 'div:GEN', E_FEE, {});
    });
    products.forEach(function (p) {
      addNode({ id: PROD + p.id, type: 'product', label: p.name || p.id, product_id: p.id, system_id: p.system_id, kind: p.kind || 'package', availability_status: p.availability || 'current', billing_group: p.billing_group || null, period: p.period || null, successor_id: p.successor || null });
    });
    products.forEach(function (p) {
      var sys = sysById[p.system_id];
      addEdge(PROD + p.id, SYS + p.system_id, E_BELONGS, { last_reviewed: (sys && sys.reviewed_at) || null });
      if (p.billing_group && nodeById['bill:' + p.billing_group]) addEdge(PROD + p.id, 'bill:' + p.billing_group, 'billing_type', { last_reviewed: (sys && sys.reviewed_at) || null });
      /* product-level successor only where the product itself is
         grandfathered inside a current system (Life legacy tiers);
         system-basis grandfathering rides the system edge */
      if (p.successor && p.availability === 'grandfather' && (!sys || sys.availability !== 'grandfather') && nodeById[SYS + p.successor]) {
        addEdge(PROD + p.id, SYS + p.successor, E_SUCC, { source_type: 'approved-successor-map', last_reviewed: (sys && sys.reviewed_at) || null });
      }
    });
    codeEntities.forEach(function (e) {
      addNode({ id: CODE + e.code_id, type: 'code', label: e.usage || e.code, code_id: e.code_id, code: e.code, operation: e.operation || null, service_line: e.service_line || null, system_id: e.system_id || null, product_id: e.product_id || null, approval_status: e.approval_status || null, validity: e.validity || null });
    });
    codeEntities.forEach(function (e) {
      var extra = { source_type: 'code-db', last_reviewed: e.last_reviewed || null, approval_status: e.approval_status || 'قيد التأكيد' };
      if (e.product_id && nodeById[PROD + e.product_id]) addEdge(PROD + e.product_id, CODE + e.code_id, E_CODE, extra);
      var sysLinks = {};
      if (e.system_id) sysLinks[e.system_id] = 0;
      (e.mirror_system_ids || []).forEach(function (mid) { if (!(mid in sysLinks)) sysLinks[mid] = 1; });
      Object.keys(sysLinks).forEach(function (sid) {
        if (!nodeById[SYS + sid]) return;
        var ex = { source_type: 'code-db', last_reviewed: e.last_reviewed || null, approval_status: e.approval_status || 'قيد التأكيد' };
        if (sysLinks[sid]) ex.mirror = true;
        addEdge(SYS + sid, CODE + e.code_id, E_CODE, ex);
      });
    });
    var linkedConflicts = 0;
    conflicts.forEach(function (c) {
      addNode({ id: 'conflict:' + c.id, type: 'conflict', label: c.topic || c.id, conflict_id: c.id, topic: c.topic || '', status: c.status || 'open' });
    });
    conflicts.forEach(function (c) {
      var subjects = conflictSubjects(c, products, systems, codeEntities);
      if (subjects.length) linkedConflicts++;
      subjects.forEach(function (t) {
        addEdge('conflict:' + c.id, t, E_CONF, { source_type: 'kb-conflicts', approval_status: c.status || 'open' });
      });
    });

    /* indexes */
    var outEdges = {}, inEdges = {}, codeByString = {}, byType = {};
    nodes.forEach(function (n) { (byType[n.type] = byType[n.type] || []).push(n.id); });
    edges.forEach(function (e) {
      (outEdges[e.from] = outEdges[e.from] || []).push(e);
      (inEdges[e.to] = inEdges[e.to] || []).push(e);
    });
    nodes.forEach(function (n) {
      if (n.type === 'code' && n.code) {
        var k = String(n.code).replace(/\s+/g, '');
        (codeByString[k] = codeByString[k] || []).push(n.id);
      }
    });
    var edgesByType = {}, nodesByType = {};
    edges.forEach(function (e) { edgesByType[e.type] = (edgesByType[e.type] || 0) + 1; });
    nodes.forEach(function (n) { nodesByType[n.type] = (nodesByType[n.type] || 0) + 1; });
    var stats = {
      nodes: nodes.length, edges: edges.length,
      nodes_by_type: nodesByType, edges_by_type: edgesByType,
      systems_current: systems.filter(function (s) { return s.availability === 'current'; }).length,
      systems_grandfather: systems.filter(function (s) { return s.availability === 'grandfather'; }).length,
      products_grandfather: products.filter(function (p) { return p.availability === 'grandfather'; }).length,
      conflicts: { total: conflicts.length, open: conflicts.filter(function (c) { return c.status === 'open'; }).length, resolved: conflicts.filter(function (c) { return c.status === 'resolved'; }).length, linked: linkedConflicts },
      codes: { entities: codeEntities.length, product_links: edges.filter(function (e) { return e.type === E_CODE && e.from.indexOf(PROD) === 0; }).length, system_links: edges.filter(function (e) { return e.type === E_CODE && e.from.indexOf(SYS) === 0; }).length }
    };
    /* canonical hash input: sorted nodes (id+type+label+structural
       attrs) + sorted edges — input order can never change the hash */
    var canonNodes = nodes.slice().sort(function (a, b) { return a.id < b.id ? -1 : 1; }).map(function (n) { return JSON.stringify(n); });
    var canonEdges = edges.slice().sort(function (a, b) { var ka = a.from + '|' + a.type + '|' + a.to, kb2 = b.from + '|' + b.type + '|' + b.to; return ka < kb2 ? -1 : ka > kb2 ? 1 : 0; }).map(function (e) { return JSON.stringify(e); });
    var hash = hashStr(canonNodes.join('\n') + '\n--\n' + canonEdges.join('\n'));
    return {
      version: VERSION, nodes: nodes, edges: edges,
      indexes: { byType: byType, outEdges: outEdges, inEdges: inEdges, codeByString: codeByString },
      stats: stats, hash: hash
    };
  }

  /* ---------- canonical adapter (schema + code-db + kb) ---------- */
  function buildGraph(input) {
    input = input || {};
    var schema = input.schema || {}, codeDb = input.codeDb || {}, kb = input.kb || {};
    var kbSys = {}; (kb.systems || []).forEach(function (s) { kbSys[s.id] = s; });
    var data = {
      sourceType: 'product-schema',
      divisions: (kb.divisions || []).map(function (d) { return { id: d.id, name_ar: d.name_ar }; }),
      systems: (schema.systems || []).map(function (s) {
        var k = kbSys[s.system_id] || {};
        return {
          id: s.system_id, name_ar: s.name_ar, name_en: s.name_en,
          division: s.division_legacy, service_line: s.service_line,
          availability: (s.availability && s.availability.status) || 'current',
          successor: (s.availability && s.availability.successor_id) || null,
          cross_refs: k.cross_refs || [], reviewed_at: k.reviewed_at || null,
          procedures: [], fees: []
        };
      }),
      products: (schema.products || []).map(function (p) {
        return {
          id: p.product_id, system_id: p.system_id, kind: p.kind, name: p.name,
          availability: (p.availability && p.availability.status) || 'current',
          successor: (p.availability && p.availability.successor_id) || null,
          billing_group: (p.billing && p.billing.group) || null,
          period: (p.period && (p.period.period || p.period.kind)) || (typeof p.period === 'string' ? p.period : null)
        };
      }),
      codeEntities: (codeDb.entities || []).map(function (e) {
        return { code_id: e.code_id, code: e.code, system_id: e.system_id, product_id: e.product_id, mirror_system_ids: e.mirror_system_ids || [], operation: e.operation, usage: e.usage, service_line: e.service_line, approval_status: e.approval_status, validity: e.validity, last_reviewed: e.last_reviewed };
      }),
      conflicts: (kb.conflicts || []).map(function (c) { return { id: c.id, topic: c.topic, status: c.status }; }),
      generalProcedures: [], generalFees: []
    };
    var sysMap = {}; data.systems.forEach(function (s) { sysMap[s.id] = s; });
    (schema.procedures || []).forEach(function (pr) {
      if (pr.scope === 'system' && sysMap[pr.system_id]) sysMap[pr.system_id].procedures.push({ id: pr.procedure_id, title: pr.title });
      else data.generalProcedures.push({ id: pr.procedure_id, title: pr.title });
    });
    (schema.fees || []).forEach(function (f) {
      if (f.scope === 'system' && sysMap[f.system_id]) sysMap[f.system_id].fees.push({ id: f.fee_id, name: f.name });
      else data.generalFees.push({ id: f.fee_id, name: f.name });
    });
    return buildFromData(data);
  }

  /* ---------- queries ---------- */
  function nodeOf(g, id) {
    if (!g || !id) return null;
    var nodes = g.nodes || [];
    for (var i = 0; i < nodes.length; i++) if (nodes[i].id === id) return nodes[i];
    return null;
  }
  function resolveId(g, id) {
    if (!id) return null;
    if (nodeOf(g, id)) return id;
    if (nodeOf(g, PROD + id)) return PROD + id;
    if (nodeOf(g, SYS + id)) return SYS + id;
    if (nodeOf(g, CODE + id)) return CODE + id;
    return null;
  }
  function outOf(g, id, type) {
    var list = ((g.indexes && g.indexes.outEdges) || {})[id] || [];
    return type ? list.filter(function (e) { return e.type === type; }) : list;
  }
  function inOf(g, id, type) {
    var list = ((g.indexes && g.indexes.inEdges) || {})[id] || [];
    return type ? list.filter(function (e) { return e.type === type; }) : list;
  }
  function successorOf(g, id) {
    var rid = resolveId(g, id); if (!rid) return null;
    var e = outOf(g, rid, E_SUCC)[0];
    if (!e && rid.indexOf(PROD) === 0) {
      /* a product grandfathered by its system inherits the system
         successor edge (only Life legacy tiers carry product edges) */
      var sys = systemOf(g, rid);
      if (sys) e = outOf(g, SYS + sys.system_id, E_SUCC)[0];
    }
    if (!e) return null;
    var n = nodeOf(g, e.to);
    return n ? { system_id: n.system_id, label: n.label, node: n, edge: e } : null;
  }
  function systemOf(g, productId) {
    var rid = resolveId(g, productId); if (!rid) return null;
    var e = outOf(g, rid, E_BELONGS)[0];
    if (!e) return null;
    var n = nodeOf(g, e.to);
    return n ? { system_id: n.system_id, label: n.label, division: n.division, availability_status: n.availability_status, node: n } : null;
  }
  function productsOf(g, systemId) {
    var rid = resolveId(g, systemId); if (!rid) return [];
    return inOf(g, rid, E_BELONGS).map(function (e) { return nodeOf(g, e.from); }).filter(Boolean);
  }
  function devicesFor(g, id) {
    var rid = resolveId(g, id); if (!rid) return [];
    if (rid.indexOf(PROD) === 0) {
      var sys = systemOf(g, rid);
      return sys ? productsOf(g, sys.system_id).filter(function (n) { return n.kind === 'device'; }) : [];
    }
    return productsOf(g, rid).filter(function (n) { return n.kind === 'device'; });
  }
  function codesFor(g, id) {
    var rid = resolveId(g, id); if (!rid) return [];
    var seen = {}, out = [];
    function collect(fromId, level) {
      outOf(g, fromId, E_CODE).forEach(function (e) {
        if (seen[e.to]) return; seen[e.to] = 1;
        var n = nodeOf(g, e.to); if (!n) return;
        out.push({ code_id: n.code_id, code: n.code, operation: n.operation, usage: n.label, service_line: n.service_line, system_id: n.system_id, product_id: n.product_id, approval_status: n.approval_status, validity: n.validity, level: level, mirror: !!e.mirror, node: n, edge: e });
      });
    }
    collect(rid, rid.indexOf(PROD) === 0 ? 'product' : 'system');
    if (rid.indexOf(PROD) === 0) {
      var sys = systemOf(g, rid);
      if (sys) collect(SYS + sys.system_id, 'system');
    }
    out.sort(function (a, b) { return (a.level === 'product' ? 0 : 1) - (b.level === 'product' ? 0 : 1); });
    return out;
  }
  function codeLookup(g, codeString) {
    if (!g || !codeString) return [];
    var key = String(codeString).replace(/\s+/g, '').replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); });
    var ids = ((g.indexes && g.indexes.codeByString) || {})[key] || [];
    return ids.map(function (cid) {
      var n = nodeOf(g, cid); if (!n) return null;
      var sysNode = n.system_id ? nodeOf(g, SYS + n.system_id) : null;
      return { code_id: n.code_id, code: n.code, operation: n.operation, usage: n.label, service_line: n.service_line, system_id: n.system_id, system_label: sysNode ? sysNode.label : null, product_id: n.product_id, approval_status: n.approval_status, validity: n.validity, node: n };
    }).filter(Boolean);
  }
  function proceduresFor(g, systemId) {
    var rid = resolveId(g, systemId); if (!rid) return [];
    return inOf(g, rid, E_PROC).map(function (e) { return nodeOf(g, e.from); }).filter(Boolean);
  }
  function feesFor(g, systemId) {
    var rid = resolveId(g, systemId); if (!rid) return [];
    return inOf(g, rid, E_FEE).map(function (e) { return nodeOf(g, e.from); }).filter(Boolean);
  }
  function conflictsFor(g, id) {
    var rid = resolveId(g, id); if (!rid) return [];
    var seen = {}, out = [];
    function collect(targetId) {
      inOf(g, targetId, E_CONF).forEach(function (e) {
        if (seen[e.from]) return; seen[e.from] = 1;
        var n = nodeOf(g, e.from); if (n) out.push(n);
      });
    }
    collect(rid);
    if (rid.indexOf(SYS) === 0) productsOf(g, rid).forEach(function (p) { collect(p.id); });
    return out;
  }
  function relatedSystems(g, systemId) {
    var rid = resolveId(g, systemId); if (!rid) return [];
    var seen = {}, out = [];
    outOf(g, rid, E_XREF).concat(inOf(g, rid, E_XREF)).forEach(function (e) {
      var other = e.from === rid ? e.to : e.from;
      if (seen[other]) return; seen[other] = 1;
      var n = nodeOf(g, other); if (n) out.push({ system_id: n.system_id, label: n.label, node: n });
    });
    return out;
  }
  /* bare digit code variants («990 51», «الكود ٩٩٠»): reconstruct a
     code string ONLY when the ask is code-like (no service-name
     descriptor tokens beyond كود+digits+scaffolding — «كود 500
     دقيقة» is a service ask, never a digit variant) and the
     reconstructed code exists in the graph */
  function codeVariant(g, rawText) {
    var t = normalize(rawText);
    var rest = t.replace(/(كود|الكود)/g, '').replace(/\d+/g, '').replace(/[*#؟?]/g, '').replace(/(ده|بتاع|ايه|معني|معناه|يعني|بيعمل|لايه)/g, '').trim();
    if (rest) return null;
    var pair = t.match(/(\d{3})\s+(\d{1,3})/);
    if (pair) { var pc = '*' + pair[1] + '*' + pair[2] + '#'; if (codeLookup(g, pc).length) return pc; }
    var dig = t.match(/(?:كود|الكود)\s*\*?\s*(\d{3,5})\s*#?/);
    if (dig) { var dc = '*' + dig[1] + '#'; if (codeLookup(g, dc).length) return dc; if (codeLookup(g, dig[1]).length) return dig[1]; }
    return null;
  }
  /* two systems named in one text, first-mentioned first */
  function twoSystems(g, text) {
    var qt = tokensOf(text), hits = [];
    (g.nodes || []).forEach(function (n) {
      if (n.type !== 'system') return;
      var dt = distinctive(tokensOf((n.name_en || '') + ' ' + String(n.label || '').split('—')[0])).filter(function (x) { return x.length >= 3; });
      if (dt.length && dt.every(function (x) { return qt.indexOf(x) !== -1; })) hits.push({ system_id: n.system_id, label: n.label, pos: Math.min.apply(null, dt.map(function (x) { return qt.indexOf(x); })) });
    });
    hits.sort(function (a, b) { return a.pos - b.pos; });
    return hits;
  }
  function relationOf(g, aId, bId) {
    var relA = relatedSystems(g, aId), relB = relatedSystems(g, bId);
    return { direct: relA.some(function (r) { return r.system_id === bId; }), relA: relA, relB: relB, shared: relA.filter(function (r) { return relB.some(function (x) { return x.system_id === r.system_id; }); }) };
  }
  /* answer-text builders live here (lazy-loaded core) so the
     precached chat bundle stays inside its weight cap; labels are
     escaped here, numbers never enter (exHtml is composed by the
     caller from KB-locked values) */
  function escHtml(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function currentSuccessorHtml(label, code, prodName, exHtml) {
    var h = '📌 <b>' + escHtml(label) + '</b> نظام حالي شغال — مفيش بديل (خليفة) مسجل له؛ البديل المسجل للأنظمة الموقوفة بس.';
    if (code) h += '<br>الكود ده (<b dir="ltr">' + escHtml(code) + '</b>) تبع النظام الحالي ده' + (prodName ? ' ومرتبط بباقة <b>' + escHtml(prodName) + '</b>' : '') + '.';
    if (exHtml) h += '<br>باقة الدخول في نفس النظام: ' + exHtml;
    h += '<br>لو قصدك بديل باقة معينة قولي اسمها وأرشحلك بدائلها.';
    return h;
  }
  function successorHtml(label, sucLabel, exName, exPriceTxt) {
    var h = '<div class="chat-warn">🕰️ <b>' + escHtml(label) + '</b> من باقات Grandfather <b>الموقوفة</b> — مش متاحة للبيع أو التحويل إليها، والمعلومات مرجع للمشتركين فيها فعليًا بس.</div>';
    h += 'البديل الحالي المسجل: <b>' + escHtml(sucLabel) + '</b>' + (exName ? ' — يبدأ من <b>' + escHtml(exName) + '</b> بـ' + exPriceTxt + '/شهر بالمكافئ الشهري شامل الضريبة' : '') + '.';
    return h;
  }
  var OP_AR = { activation: 'اشتراك/تفعيل', cancellation: 'إلغاء', inquiry: 'استعلام', renewal: 'تجديد', modification: 'تعديل', other: 'خدمة' };
  function codeRowHtml(x, sysLabel, prodName, sucLabel, level) {
    var row = '<div class="chat-item">📟 <b dir="ltr">' + escHtml(x.code) + '</b> — ' + escHtml(x.usage || '') + (x.operation ? ' (' + escHtml(OP_AR[x.operation] || x.operation) + ')' : '') + (sysLabel ? ' <span class="badge">' + escHtml(sysLabel) + '</span>' : '') + (level ? ' <span class="badge">' + escHtml(level) + '</span>' : '') + (prodName ? '<br>مرتبط بباقة: <b>' + escHtml(prodName) + '</b>' : '');
    if (x.approval_status === 'قيد التأكيد') row += '<br><span class="badge amber">قيد التأكيد — نوع العملية لسه مش مؤكد نهائيًا، أكّده من السيستم الحي قبل التنفيذ</span>';
    if (x.approval_status === 'conflict') row += '<br><span class="badge amber">متعارض في البيانات — أكّد من السيستم الحي قبل التنفيذ</span>';
    if (sucLabel !== null && sucLabel !== undefined) row += '<br>🕰️ نظام Grandfather <b>موقوف</b> — الكود مرجع للمشتركين فيه فعليًا بس' + (sucLabel ? '. البديل الحالي: <b>' + escHtml(sucLabel) + '</b>' : '') + '.';
    return row + '</div>';
  }
  function sameSystemHeadHtml(sysLabel, count, isGF) {
    if (isGF) return '<div class="chat-warn">🕰️ نظام <b>' + escHtml(sysLabel) + '</b> من باقات Grandfather <b>الموقوفة</b> — باقاته مرجع للمشتركين فيه فعليًا بس، ومش متاح الاشتراك أو التحويل إليه:</div>';
    return '🗂️ باقات نظام <b>' + escHtml(sysLabel) + '</b> الحالية (' + count + ' باقة):<br>';
  }
  function deviceInstallmentHtml(down20, monthly20, down50, monthly50, note) {
    return '<br>🧾 تقسيط مسجل في بيانات الشركة: مقدم 20% (' + down20 + ') وقسط ' + monthly20 + '/شهر على 12 شهر، أو مقدم 50% (' + down50 + ') وقسط ' + monthly50 + '/شهر على 12 شهر.' + (note ? '<br>⚠️ ' + escHtml(note) : '');
  }
  function relationHtml(aLabel, bLabel, R) {
    var nA = '<b>' + escHtml(aLabel) + '</b>', nB = '<b>' + escHtml(bLabel) + '</b>';
    var relLine = function (n, rel) { return '<br>• ارتباطات ' + n + ': ' + (rel.length ? rel.slice(0, 4).map(function (r) { return '<b>' + escHtml(r.label) + '</b>'; }).join('، ') : 'مفيش ارتباطات مسجلة') + '.'; };
    var h = R.direct
      ? '🔗 فيه ارتباط مسجل بين ' + nA + ' و' + nB + ' (مرجع متقاطع في بيانات الشركة).'
      : '🔗 مفيش علاقة مباشرة مسجلة بين ' + nA + ' و' + nB + ' — ارتباطات كل نظام المسجلة:';
    h += relLine(nA, R.relA) + relLine(nB, R.relB);
    if (!R.direct && R.shared.length) h += '<br>والاتنين مرتبطين بـ: ' + R.shared.slice(0, 3).map(function (r) { return '<b>' + escHtml(r.label) + '</b>'; }).join('، ') + ' (ارتباطات منفصلة).';
    return h;
  }
  function validateGraph(g) {
    var ids = {}; (g.nodes || []).forEach(function (n) { ids[n.id] = 1; });
    var dangling = (g.edges || []).filter(function (e) { return !ids[e.from] || !ids[e.to]; });
    var missingMeta = (g.edges || []).filter(function (e) { return !e.source_type || !e.approval_status || !('last_reviewed' in e); });
    return { dangling: dangling, missingMeta: missingMeta, ok: !dangling.length && !missingMeta.length };
  }
  /* relationship-claim verification for the server guard: a claimed
     successor must be a real successor_of edge; a claimed code
     operation/system must match the code entity */
  function verifyClaim(g, claim) {
    if (!g || !claim) return false;
    if (claim.kind === 'successor') {
      var s = successorOf(g, claim.from_id);
      return !!s && s.system_id === claim.to_id;
    }
    if (claim.kind === 'code') {
      var hits = codeLookup(g, claim.code);
      return hits.some(function (h) {
        return (!claim.operation || h.operation === claim.operation) &&
          (!claim.system_id || h.system_id === claim.system_id);
      });
    }
    if (claim.kind === E_BELONGS) {
      var sys = systemOf(g, claim.from_id);
      return !!sys && sys.system_id === claim.to_id;
    }
    return false;
  }

  var api = {
    VERSION: VERSION,
    buildGraph: buildGraph,
    buildFromData: buildFromData,
    successorOf: successorOf,
    codesFor: codesFor,
    codeLookup: codeLookup,
    systemOf: systemOf,
    productsOf: productsOf,
    devicesFor: devicesFor,
    proceduresFor: proceduresFor,
    feesFor: feesFor,
    conflictsFor: conflictsFor,
    relatedSystems: relatedSystems,
    codeVariant: codeVariant,
    twoSystems: twoSystems,
    relationOf: relationOf,
    currentSuccessorHtml: currentSuccessorHtml,
    relationHtml: relationHtml,
    successorHtml: successorHtml,
    codeRowHtml: codeRowHtml,
    sameSystemHeadHtml: sameSystemHeadHtml,
    deviceInstallmentHtml: deviceInstallmentHtml,
    validateGraph: validateGraph,
    verifyClaim: verifyClaim,
    nodeOf: nodeOf,
    normalize: normalize
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WEGraphCore = api;
})(typeof window !== 'undefined' ? window : this);
