#!/usr/bin/env node
/* WE Sales Hub — AI CORE 4.0 Phase هـ: Code Intelligence DB generator.
   Deterministic. Reads data/merged-v4.json (never modifies it), ports the
   Phase-هـ design classifier (phase-e-design/classify_codes.py) faithfully
   to JS, merges general-mirror rows into system entities as aliases, and
   emits:
     - data/code-db.json
     - vercel-site/api/_code-db.json   (byte-identical server copy)
     - data/code-review-batches.json   (admin review batches T0-T3)
   Parity contract: row-level classification counts must match
   phase-e-design/code-inventory.json exactly (456 rows, 262
   confirmed-from-text / 194 قيد التأكيد, per-operation counts). The parity
   proof lives in tests/code-db-test.js; this generator also refuses to
   emit if its own row counts drift from the inventory constants below.
   Amr's governing decision (2026-12-10): unclear-operation codes carry a
   system-proposed classification marked «قيد التأكيد» and are reviewed by
   a human in batches; an unconfirmed operation is never presented as fact.
   No code value is invented or altered: every emitted `code` is copied
   verbatim from merged-v4.json. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const MERGED = path.join(ROOT, 'data', 'merged-v4.json');
const OUT_DB = path.join(ROOT, 'data', 'code-db.json');
const OUT_API_DB = path.join(ROOT, 'vercel-site', 'api', '_code-db.json');
const OUT_BATCHES = path.join(ROOT, 'data', 'code-review-batches.json');

/* Inventory parity constants (phase-e-design/code-inventory.json, produced
   by classify_codes.py over the same merged-v4.json). */
const PARITY = {
  total_rows: 456, system_rows: 254, general_rows: 202,
  confirmed_from_text: 262, qayd_altaqid: 194,
  by_operation: { activation: 85, cancellation: 35, renewal: 18, inquiry: 63, modification: 16, migration: 0, other: 93, unclassified: 146 }
};

/* ---------- classifier: faithful port of classify_codes.py ---------- */
function norm(t) {
  t = String(t == null ? '' : t).normalize('NFC');
  t = t.replace(/[إأآا]/g, 'ا');
  t = t.replace(/ى/g, 'ي').replace(/ة/g, 'ه');
  t = t.replace(/[ً-ْ]/g, '');
  return t.toLowerCase().trim();
}

const STRONG = [
  ['cancellation', /الغاء|ايقاف|انهاء|لالغاء|cancel|deactivate|unsubscribe/g],
  ['renewal', /تجديد|تمديد صلاحيه|extend your line|renew/g],
  ['inquiry', /استعلام|استفسار|معرفه|لمعرفه|معلومات|استهلاك|كود استعلامي|inquiry|balance check/g],
  ['activation', /اشتراك|الاشتراك|تفعيل|تشغيل|subscribe|activate|enable/g],
  ['modification', /اعدادات|ضبط|تعديل|تغيير|تحديث|settings|modify|update/g],
  ['other', /شحن|سداد|ايداع|سحب|تبرع|recharge|payment|donat/g]
];
const WEAK = [
  ['inquiry', /حاله|عدد مرات|المتبقي|عرض/g],
  ['modification', /اداره الحساب|حظر|الرقم المفضل|تحويل مكالمات|تحويل عند|تحويل غير مشروط|كل تحويلات/g],
  ['other', /سلفني|كلمني شكرا|الحصول علي|طلب|بادئه|خدمه العملاء|خدمه عملاء/g],
  ['activation', /اضافه باقه|اضافه باقات/g],
  ['modification', /اضافه الرقم المفضل|مسح/g]
];

function findOps(n) {
  const hits = new Map(); /* op -> [[term, strength], ...] insertion-ordered like Python dict */
  const add = (op, term, s) => { if (!hits.has(op)) hits.set(op, []); hits.get(op).push([term, s]); };
  for (const [op, pat] of STRONG) { pat.lastIndex = 0; let m; while ((m = pat.exec(n)) !== null) add(op, m[0], 'strong'); }
  for (const [op, pat] of WEAK) { pat.lastIndex = 0; let m; while ((m = pat.exec(n)) !== null) add(op, m[0], 'weak'); }
  return hits;
}

/* returns [operation|null, candidates[], confidence, evidence[], note] */
function classify(service) {
  const n = norm(service);
  let ev = [];
  if (/وقف\s*\/\s*تشغيل|تشغيل\s*\/\s*وقف/.test(n)) {
    return [null, ['cancellation', 'activation'], 'low', [{ term: 'وقف/تشغيل', rule: 'R-DUAL-TOGGLE: two opposed operations in one label' }], 'dual-operation label'];
  }
  if (n.includes('ماستر كود')) {
    return [null, ['modification', 'activation', 'cancellation'], 'low', [{ term: 'ماستر كود', rule: 'R-MENU: master/menu code opens a menu, not one operation' }], 'menu code'];
  }
  const transfer = n.match(/تحويل (رصيد|كيكسات|ميجابايتس|اموال)/);
  if (transfer) {
    if (n.includes('اضافه الرقم المفضل')) {
      return [null, ['other', 'modification'], 'low', [{ term: 'تحويل كيكسات', rule: 'R-TRANSFER-UNITS' }, { term: 'إضافة الرقم المفضل', rule: 'R-FAVORITE' }], 'dual-operation label'];
    }
    return ['other', ['other'], 'high', [{ term: transfer[0], rule: 'R-TRANSFER-UNITS: funds/units transfer is other, not plan migration' }], ''];
  }
  const callfwd = n.match(/تحويل (مكالمات|عند|غير مشروط)/);
  if (callfwd && !/الغاء|حاله/.test(n)) {
    return ['modification', ['modification'], 'medium', [{ term: callfwd[0], rule: 'R-CALLFWD: call-forwarding configuration is modification, not migration' }], ''];
  }
  let hits = findOps(n);
  if (hits.has('cancellation')) {
    hits = new Map([['cancellation', hits.get('cancellation')]]);
    ev.push({ term: hits.get('cancellation')[0][0], rule: 'R-CANCEL-HEAD: cancellation head term governs the object' });
  } else if (hits.has('inquiry') && hits.get('inquiry').some(([, s]) => s === 'strong')) {
    hits = new Map([['inquiry', hits.get('inquiry')]]);
    ev.push({ term: hits.get('inquiry')[0][0], rule: 'R-INQUIRY-HEAD: inquiry head term governs the object' });
  } else if (hits.has('inquiry') && hits.get('inquiry').some(([t]) => t === 'حاله')) {
    hits = new Map([['inquiry', hits.get('inquiry')]]);
    ev.push({ term: 'حاله', rule: 'R-INQUIRY-HEAD: حالة = status inquiry' });
  }
  const mig = /تحويل ل|تحويل الي|ترحيل|migrat|port/.test(n) && !n.includes('اشتراك');
  if (mig) { if (!hits.has('migration')) hits.set('migration', []); hits.get('migration').push(['تحويل ل…', 'strong']); }
  if (n.includes('اشتراك/تحويل') || n.includes('اشتراك /تحويل')) {
    return [null, ['activation', 'migration'], 'low', [{ term: 'اشتراك/تحويل', rule: 'R-DUAL-SUB-MIG: subscribe-or-migrate dual label' }], 'dual-operation label'];
  }
  if (/اشتراك\s*\/\s*تجديد|اشتراك\/تجديد/.test(n)) {
    return [null, ['activation', 'renewal'], 'low', [{ term: 'اشتراك/تجديد', rule: 'R-DUAL-SUB-REN' }], 'dual-operation label'];
  }
  if (/اضافه او مسح او معرفه/.test(n)) {
    return [null, ['modification', 'inquiry'], 'low', [{ term: 'إضافة أو مسح أو معرفة', rule: 'R-DUAL-FAVORITE' }], 'dual-operation label'];
  }
  if (/^وقف|وقف المحاسبه/.test(n) && !hits.has('cancellation')) {
    return ['cancellation', ['cancellation'], 'medium', [{ term: 'وقف', rule: 'R-STOP-FEATURE: stop = disable feature (toggle semantics, needs human confirm)' }], ''];
  }
  const ops = Array.from(hits.keys()).sort();
  if (!ops.length) return [null, [], 'low', [], 'no operation term in service text'];
  if (ops.length > 1) {
    const ev2 = [];
    for (const op of ops) for (const [t] of hits.get(op).slice(0, 2)) ev2.push({ term: t, rule: 'R-MULTI: ' + op + ' term matched' });
    return [null, ops, 'low', ev2, 'multiple operation terms'];
  }
  const op = ops[0];
  const conf = hits.get(op).some(([, s]) => s === 'strong') ? 'high' : 'medium';
  const ev2 = ev.concat(hits.get(op).slice(0, 3).map(([t, s]) => ({ term: t, rule: 'R-LEX-' + op.toUpperCase() + '-' + s })));
  return [op, [op], conf, ev2, ''];
}

/* ---------- row collection (mirrors classify_codes.py) ---------- */
function collectRows(K) {
  const pkgByCode = new Map(); /* `${system_id} ${code}` -> [[pkg_id, via], ...] */
  for (const s of K.systems || []) {
    for (const p of s.packages || []) {
      if (p.code) { const k = s.id + ' ' + p.code; if (!pkgByCode.has(k)) pkgByCode.set(k, []); pkgByCode.get(k).push([p.id, 'code']); }
      if (p.cancel_code) { const k = s.id + ' ' + p.cancel_code; if (!pkgByCode.has(k)) pkgByCode.set(k, []); pkgByCode.get(k).push([p.id, 'cancel_code']); }
    }
  }
  const raw = [];
  for (const s of K.systems || []) {
    (s.codes || []).forEach((c, i) => raw.push({ src: 'system', system_id: s.id, system_name_ar: s.name_ar || null, index: i, division: s.division, availability: s.availability, c }));
  }
  ((K.general || {}).codes || []).forEach((c, i) => raw.push({ src: 'general', system_id: null, system_name_ar: null, index: i, division: 'GEN', availability: 'current', c }));

  return raw.map(r => {
    const svc = r.c.service || '';
    const code = r.c.code || '';
    const [op, cand, conf, evidence, note] = classify(svc);
    let status = (op && conf === 'high') ? 'confirmed-from-text' : 'قيد التأكيد';
    const links = r.system_id ? (pkgByCode.get(r.system_id + ' ' + code) || []) : [];
    const prod = links.length === 1 ? links[0][0] : null;
    let conflict = null;
    if (r.system_id === 'nitro-x' && (code === '*990*21#' || code === '*990*51#')) {
      conflict = 'conflict-05: Nitro X cancellation code *990*21# (table) vs *990*51# (text) — unresolved, BSS confirmation required';
      status = 'قيد التأكيد';
    }
    const codeId = r.src === 'system' ? 'code:' + r.system_id + ':' + r.index : 'gencode:' + r.index;
    return {
      code_id: codeId,
      kb_key: (r.system_id || 'gen') + '#' + code + '#' + svc,
      num_key: r.src === 'system' ? 'code:' + r.system_id + ':' + r.index + ':value' : 'gencode:' + r.index + ':value',
      code, service: svc, source_scope: r.src, system_id: r.system_id,
      system_name_ar: r.system_name_ar, division: r.division, system_availability: r.availability,
      category: r.c.category || null,
      product_id: prod,
      product_link_candidates: links.map(([a, b]) => ({ product_id: a, via: b })),
      proposed_operation: op, operation_candidates: cand, confidence: conf,
      proposed_status: status, evidence, classification_note: note, conflict,
      index: r.index
    };
  });
}

function rowParity(rows) {
  const byOp = { activation: 0, cancellation: 0, renewal: 0, inquiry: 0, modification: 0, migration: 0, other: 0, unclassified: 0 };
  let confirmed = 0, pending = 0, systemRows = 0, generalRows = 0;
  for (const r of rows) {
    byOp[r.proposed_operation || 'unclassified']++;
    if (r.proposed_status === 'confirmed-from-text') confirmed++; else pending++;
    if (r.source_scope === 'system') systemRows++; else generalRows++;
  }
  return { total_rows: rows.length, system_rows: systemRows, general_rows: generalRows, confirmed_from_text: confirmed, qayd_altaqid: pending, by_operation: byOp };
}

/* ---------- service line mapping (documented, deterministic) ---------- */
function divisionLine(division) {
  if (division === 'Mobile') return 'mobile';
  if (division === 'FV' || division === 'FBB') return 'fixed';
  return 'general';
}
function serviceLineFor(row, systemsById) {
  if (row.source_scope === 'system') {
    if (row.system_id === 'we-pay') return ['wallet', 'system we-pay is the WE Pay wallet'];
    if (row.division === 'GF') {
      const sys = systemsById.get(row.system_id) || {};
      const succ = sys.successor ? systemsById.get(sys.successor) : null;
      return [succ ? divisionLine(succ.division) : 'mobile', 'GF system: service line of successor ' + (sys.successor || 'none')];
    }
    return [divisionLine(row.division), 'division ' + row.division];
  }
  const cat = row.category || '';
  if (/WE Pay|محفظة/.test(cat)) return ['wallet', 'general category ' + cat];
  if (/أرضي/.test(cat)) return ['fixed', 'general category ' + cat];
  if (/رصيد|تجديد|صلاحية|نيترو|كيكس|دقائق|كنترول|شركات|موظفين|مكالمات|انترنت|تجوال|شحن|فاتورة|جولد|تظبيط|كلوب|أهلاوي|استعلام|عروض|خدمة|أنظمة|أجانب|جهاز/.test(cat)) return ['mobile', 'general category ' + cat];
  return ['general', 'general category ' + cat];
}

/* ---------- entity building with mirror merge ---------- */
function buildCodeDb(K, sourceSha) {
  const systemsById = new Map((K.systems || []).map(s => [s.id, s]));
  const rows = collectRows(K);
  const parity = rowParity(rows);

  /* mirror map: (code, service) -> system rows in merged-v4 order */
  const pairSystems = new Map();
  for (const r of rows) {
    if (r.source_scope !== 'system') continue;
    const k = r.code + ' ' + r.service;
    if (!pairSystems.has(k)) pairSystems.set(k, []);
    pairSystems.get(k).push(r);
  }

  const entities = [];
  const byCodeId = new Map();
  let aliasCount = 0;
  for (const r of rows) {
    if (r.source_scope === 'general' && pairSystems.has(r.code + ' ' + r.service)) continue; /* merged below */
    const isGF = r.system_availability === 'grandfather';
    const sys = r.system_id ? systemsById.get(r.system_id) : null;
    const [line, lineBasis] = serviceLineFor(r, systemsById);
    let approval;
    if (r.conflict) approval = 'conflict';
    else if (isGF) approval = 'reference-only';
    else if (r.proposed_status === 'confirmed-from-text') approval = 'approved';
    else approval = 'قيد التأكيد';
    const validity = r.service.includes('غير متاح') ? 'unavailable' : (isGF ? 'grandfather' : 'current');
    const e = {
      code_id: r.code_id,
      code: r.code,
      service_line: line,
      service_line_basis: lineBasis,
      system_id: r.system_id,
      system_name_ar: r.system_name_ar,
      division: r.division,
      product_id: r.product_id,
      product_link_candidates: r.product_link_candidates,
      operation: r.proposed_operation,
      operation_candidates: r.operation_candidates,
      usage: r.service,
      conditions: null,
      source: r.source_scope === 'system'
        ? 'kb:merged-v4 systems[' + r.system_id + '].codes[' + r.index + ']'
        : 'kb:merged-v4 general.codes[' + r.index + ']',
      approval_status: approval,
      classification_status: r.proposed_status,
      last_reviewed: null,
      validity,
      evidence: r.evidence,
      confidence: r.confidence,
      classification_note: r.classification_note,
      conflict: r.conflict,
      aliases: [],
      mirror_system_ids: [],
      general_category: r.source_scope === 'general' ? r.category : null,
      successor: isGF && sys && sys.successor ? { system_id: sys.successor, system_name_ar: (systemsById.get(sys.successor) || {}).name_ar || null } : null,
      kb_key: r.kb_key,
      num_key: r.num_key
    };
    entities.push(e);
    byCodeId.set(e.code_id, e);
  }

  /* attach mirrored gencode ids as aliases of the primary system entity
     (first system row in merged-v4 order sharing code+service verbatim).
     All sharing systems are recorded in mirror_system_ids so the alias
     resolution never hides the other per-system entities. */
  for (const r of rows) {
    if (r.source_scope !== 'general') continue;
    const matches = pairSystems.get(r.code + ' ' + r.service);
    if (!matches) continue;
    const primary = byCodeId.get(matches[0].code_id);
    primary.aliases.push(r.code_id);
    aliasCount++;
    if (primary.general_category == null) primary.general_category = r.category;
    const sysIds = [];
    for (const m of matches) if (!sysIds.includes(m.system_id)) sysIds.push(m.system_id);
    primary.mirror_system_ids = sysIds;
  }

  const byApproval = {};
  const byOp = {};
  for (const e of entities) {
    byApproval[e.approval_status] = (byApproval[e.approval_status] || 0) + 1;
    const k = e.operation || 'unclassified';
    byOp[k] = (byOp[k] || 0) + 1;
  }
  const db = {
    meta: {
      generated_for: 'AI CORE 4.0 Phase هـ — Code Intelligence DB (data layer; display wiring deferred to coordinator)',
      generated_on: '2026-12-10',
      source_file: 'data/merged-v4.json',
      source_sha256: sourceSha,
      classifier: 'scripts/build-code-db.js (faithful JS port of phase-e-design/classify_codes.py rules R-*)',
      policy: 'قيد التأكيد operations are system-proposed only and must never be presented as fact (Amr, 2026-12-10); GF rows are reference-only; Nitro X conflict rows stay conflict until BSS.',
      row_parity: parity,
      entity_counts: {
        entities: entities.length,
        aliases: aliasCount,
        general_only_entities: entities.filter(e => e.system_id === null).length,
        by_approval_status: byApproval,
        by_operation: byOp,
        gf_reference_only: entities.filter(e => e.approval_status === 'reference-only').length,
        conflicts: entities.filter(e => e.approval_status === 'conflict').length,
        product_unique_links: entities.filter(e => e.product_id).length,
        product_multi_candidate_links: entities.filter(e => !e.product_id && e.product_link_candidates.length > 1).length
      }
    },
    entities
  };
  return { db, rows, parity };
}

/* ---------- review batches (entity-level, tiers T0-T3) ---------- */
function tierOf(e) {
  if (e.approval_status === 'conflict') return 'T0-conflict';
  if (e.classification_status !== 'قيد التأكيد') return null;
  if (e.operation) return 'T1-medium-confirm';
  if (e.operation_candidates.length) return 'T2-dual-or-menu';
  return 'T3-no-evidence';
}
function buildBatches(db, K) {
  const sysOrder = new Map((K.systems || []).map((s, i) => [s.id, i]));
  const pending = db.entities.filter(e => tierOf(e));
  const tiers = { 'T0-conflict': [], 'T1-medium-confirm': [], 'T2-dual-or-menu': [], 'T3-no-evidence': [] };
  for (const e of pending) tiers[tierOf(e)].push(e);
  const sortKey = e => [e.system_id === null ? 9999 : (sysOrder.get(e.system_id) ?? 9998), e.code_id];
  const batches = [];
  let n = 0;
  for (const tier of Object.keys(tiers)) {
    const list = tiers[tier].slice().sort((a, b) => {
      const ka = sortKey(a), kb = sortKey(b);
      return ka[0] - kb[0] || (ka[1] < kb[1] ? -1 : ka[1] > kb[1] ? 1 : 0);
    });
    for (let i = 0; i < list.length; i += 25) {
      const slice = list.slice(i, i + 25);
      n++;
      batches.push({
        batch_id: 'E-' + String(n).padStart(2, '0'),
        tier,
        systems: Array.from(new Set(slice.map(e => e.system_id || 'general'))),
        entity_count: slice.length,
        row_count_covered: slice.reduce((a, e) => a + 1 + e.aliases.length, 0),
        code_ids: slice.map(e => e.code_id)
      });
    }
  }
  return {
    meta: {
      generated_for: 'AI CORE 4.0 Phase هـ — admin review batches (entity-level: mirror rows reviewed once on the merged entity, per design §5)',
      generated_on: '2026-12-10',
      batch_cap_entities: 25,
      total_pending_entities: pending.length,
      total_pending_rows_covered: batches.reduce((a, b) => a + b.row_count_covered, 0),
      rows_covered_note: '196 = 194 row-level قيد التأكيد rows + the 2 general mirrors of the Nitro X conflict codes (gencode:155/156), which are confirmed-from-text as standalone rows but inherit the entity conflict status after the mirror merge.',
      tiers: Object.fromEntries(Object.entries(tiers).map(([k, v]) => [k, v.length])),
      actions_per_row: ['approve proposed operation', 'change operation', 'keep قيد التأكيد', 'link product_id', 'mark multi-operation'],
      rule: 'No batch approval without viewing the row; every approval records last_reviewed + reviewer + evidence (text/BSS). Nitro X (T0) is resolved by BSS only.'
    },
    batches
  };
}

function main() {
  const raw = fs.readFileSync(MERGED);
  const sourceSha = crypto.createHash('sha256').update(raw).digest('hex');
  const K = JSON.parse(raw.toString('utf8'));
  const { db, parity } = buildCodeDb(K, sourceSha);
  const p = parity, q = PARITY;
  const drift = [];
  if (p.total_rows !== q.total_rows) drift.push('total_rows ' + p.total_rows + ' != ' + q.total_rows);
  if (p.system_rows !== q.system_rows) drift.push('system_rows ' + p.system_rows);
  if (p.general_rows !== q.general_rows) drift.push('general_rows ' + p.general_rows);
  if (p.confirmed_from_text !== q.confirmed_from_text) drift.push('confirmed ' + p.confirmed_from_text + ' != ' + q.confirmed_from_text);
  if (p.qayd_altaqid !== q.qayd_altaqid) drift.push('قيد التأكيد ' + p.qayd_altaqid + ' != ' + q.qayd_altaqid);
  for (const k of Object.keys(q.by_operation)) if (p.by_operation[k] !== q.by_operation[k]) drift.push('op ' + k + ' ' + p.by_operation[k] + ' != ' + q.by_operation[k]);
  if (drift.length) { console.error('PARITY DRIFT — refusing to emit:\n' + drift.join('\n')); process.exit(1); }
  const dbText = JSON.stringify(db, null, 1) + '\n';
  fs.writeFileSync(OUT_DB, dbText);
  fs.writeFileSync(OUT_API_DB, dbText);
  const batches = buildBatches(db, K);
  fs.writeFileSync(OUT_BATCHES, JSON.stringify(batches, null, 1) + '\n');
  console.log('code-db: ' + db.entities.length + ' entities, ' + db.meta.entity_counts.aliases + ' aliases, parity 262/194 OK');
  console.log('batches: ' + batches.batches.length + ' batches, ' + batches.meta.total_pending_entities + ' pending entities covering ' + batches.meta.total_pending_rows_covered + ' rows');
  console.log('wrote data/code-db.json, vercel-site/api/_code-db.json, data/code-review-batches.json');
}

if (require.main === module) main();
module.exports = { classify, norm, collectRows, rowParity, buildCodeDb, buildBatches, tierOf, PARITY };
