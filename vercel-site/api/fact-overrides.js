/* /api/fact-overrides — WE Smart 3.0 Phase 2 unified fact store API.
   Also serves (via vercel.json rewrites) /api/kb-meta (?action=meta)
   and /api/num-overrides (?action=num) — merged to stay within the
   Vercel Hobby 12-serverless-function deployment limit.
   GET    (any valid token): kb_version + admin layer + projections;
          admin tokens also get full records (history, source, why).
          ?view=layer → layer only. ?key=<key> → one record.
   POST   (admin token): set one fact {key, value, why?, source_type?,
          approval_status?} or an action:
            {action:'apply-layer', layer, numSynced, why}  — classic
              editor publish path: server diffs the client layer against
              its own and writes audited fact records.
            {action:'migrate-local', layer, why} — one-time merge of
              pre-Phase-2 local overrides (server wins conflicts, all
              reported, nothing silently dropped).
            {action:'transition', key, to_status, why} — approval
              lifecycle (Draft→Pending Review→Verified→Published;
              Expired/Archived), enforced server-side.
            {action:'restore', key, history_index} — restore a previous
              value from history (history itself is never deleted).
            {action:'archive', key, why}
   DELETE (admin token): archive one fact {key} (reverts to base value;
          the record + history are retained, never hard-deleted).
   Viewer writes → 403. Every write is audit-logged old→new with
   who/when/why and bumps kb_version when the published set changes. */
'use strict';
const { denyUnlessAuthed, requireAuth } = require('./_auth');
const audit = require('./_audit');
const factstore = require('./_factstore');
const kb = require('./_kb');
const numStore = require('./_numstore');
const textApi = require('./text-overrides');

const MAX_BODY = 600000;
const RATE_MAX = 120;
const RATE_WINDOW_MS = 60000;
const rateMap = new Map();
function rateLimited(req) {
  const ip = String((req.headers && (req.headers['x-forwarded-for'] || req.headers['X-Forwarded-For'])) || 'unknown').split(',')[0].trim();
  const now = Date.now();
  const arr = (rateMap.get(ip) || []).filter(function (t) { return now - t < RATE_WINDOW_MS; });
  arr.push(now);
  rateMap.set(ip, arr);
  return arr.length > RATE_MAX;
}
function fmtVal(v) {
  if (v == null) return '—';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.length > 120 ? s.slice(0, 120) + '…' : s;
}
function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }


/* ---------- merged routes (Vercel Hobby 12-function limit) ----------
   /api/kb-meta and /api/num-overrides were separate functions; both now
   live here and are reached via vercel.json rewrites:
     /api/kb-meta       -> /api/fact-overrides?action=meta
     /api/num-overrides -> /api/fact-overrides?action=num
   Behavior, auth gates, responses and audit logging are unchanged. */
function routeAction(req) {
  const q = req.query || {};
  if (q.action) return String(q.action);
  const url = String(req.url || '');
  const m = url.match(/[?&]action=([^&]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}

/* ----- numeric overrides (ex /api/num-overrides) ----- */
const SOURCE_TAG = 'تعديل أدمن — بيانات الشركة';
const MAX_NUM = 10000000;
const CODE_RE = /^[^\s<>"'&\\]{2,40}$/;
function validCodeValue(v) {
  return typeof v === 'string' && CODE_RE.test(v.trim()) && /[\d*]/.test(v);
}
function buildNumValue(kind, raw) {
  if (kind === 'billing') {
    const v = String(raw == null ? '' : raw).trim();
    if (['card', 'bill', 'corp'].indexOf(v) === -1) return { error: 'مجموعة الفوترة لازم تكون كارت أو فاتورة أو شركات' };
    return { value: v };
  }
  if (kind === 'billing-raw') {
    const v = String(raw == null ? '' : raw).trim();
    if (['prepaid', 'postpaid', 'cash', 'cash/installment', 'prepaid/postpaid add-on'].indexOf(v) === -1) return { error: 'نظام الدفع غير صالح — اختر كارت أو فاتورة أو كاش' };
    return { value: v };
  }
  if (kind === 'code') {
    if (!validCodeValue(raw)) return { error: 'قيمة الكود غير صالحة — اكتب الكود زي ما هو في السيستم (أرقام و* و#)' };
    return { value: String(raw).trim() };
  }
  if (kind !== 'number') return { error: 'الحقل ده مش حقل أرقام — عدّله من محرر الباقة' };
  if (raw == null || (typeof raw === 'string' && raw.trim() === '')) {
    return { error: 'القيمة مطلوبة — ماينفعش تتساب فاضية' };
  }
  let str = String(raw).trim()
    .replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); })
    .replace(/٫/g, '.').replace(/٬/g, '').replace(/[\s,]+/g, '');
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(str)) return { error: 'القيمة لازم تكون رقمًا صحيحًا — راجعها وحاول تاني' };
  const n = Number(str);
  if (!isFinite(n)) return { error: 'القيمة لازم تكون رقمًا صحيحًا — راجعها وحاول تاني' };
  if (n < 0) return { error: 'القيمة لازم تكون صفر أو أكبر — القيم السالبة مش مسموحة' };
  if (n > MAX_NUM) return { error: 'القيمة أكبر من الحد المسموح — راجع الرقم' };
  return { value: Math.round(n * 100) / 100 };
}
function fmtNumVal(v) { return v == null ? '—' : String(v); }
async function numHandler(req, res) {
  const method = req.method;
  if (method === 'GET') {
    if (denyUnlessAuthed(req, res)) return;
    const overrides = await numStore.getAll();
    res.status(200).json({ ok: true, overrides: overrides, backend: numStore.backend(), kb_version: await factstore.kbVersion() });
    return;
  }
  if (method === 'POST' || method === 'DELETE') {
    if (denyUnlessAuthed(req, res, 'admin')) return;
    const auth = requireAuth(req, 'admin');
    const body = req.body || {};
    const key = body.key != null ? body.key : (req.query && req.query.key);
    kb._loadKb();
    let target = typeof key === 'string' ? (kb._resolveNumTarget(key) || kb._resolveFactTarget(key)) : null;
    if (target && ['number', 'code', 'billing', 'billing-raw'].indexOf(target.kind) === -1) target = null;
    if (!target) { res.status(400).json({ ok: false, reason: 'bad_key', error: 'مفتاح الرقم غير صالح أو الحقل غير قابل للتعديل' }); return; }
    try {
      const current = await numStore.getAll();
      const oldVal = kb._effectiveValue(key, current);
      if (method === 'POST') {
        const built = buildNumValue(target.kind, body.value);
        if (built.error) { res.status(400).json({ ok: false, reason: 'bad_value', error: built.error }); return; }
        const value = { value: built.value, source: SOURCE_TAG, updated_at: new Date().toISOString(), updated_by: auth.role };
        const linked = (target.kind === 'billing' || target.kind === 'billing-raw') ? [key] : kb._sameNameFeeKeys(key);
        let kbv = null;
        for (const lk of linked) {
          const lOld = kb._effectiveValue(lk, current);
          const out = await factstore.setFact(lk, {
            value: built.value, old_value: lOld == null ? null : lOld,
            source_type: body.source_type || 'admin-manual', why: body.why || 'تعديل رقم من بيانات الشركة'
          }, auth.role);
          kbv = out.kb_version;
          await audit.log(auth.role, 'num_override_set', lk + ' ' + fmtNumVal(lOld) + ' -> ' + fmtNumVal(built.value),
            { old: fmtNumVal(lOld), new: fmtNumVal(built.value), why: body.why || '', kb_version: kbv, source_type: body.source_type || 'admin-manual' });
        }
        try { await kb.refreshFactOverrides(true); } catch (e) {}
        res.status(200).json({ ok: true, key: key, value: value, old: oldVal == null ? null : oldVal, linked: linked, kb_version: kbv });
        return;
      }
      const linkedR = (target.kind === 'billing' || target.kind === 'billing-raw') ? [key] : kb._sameNameFeeKeys(key);
      let removed = false;
      let kbvR = null;
      for (const lk of linkedR) {
        const lOld = kb._effectiveValue(lk, current);
        const arc = await factstore.archiveFact(lk, auth.role, 'استعادة الرقم الأصلي');
        if (arc.removed) removed = true;
        kbvR = arc.kb_version;
        await audit.log(auth.role, 'num_override_reset', lk + ' ' + fmtNumVal(lOld) + ' -> ' + fmtNumVal(kb._baseValue(lk)),
          { old: fmtNumVal(lOld), new: fmtNumVal(kb._baseValue(lk)), kb_version: kbvR });
      }
      const baseVal = kb._baseValue(key);
      try { await kb.refreshFactOverrides(true); } catch (e) {}
      res.status(200).json({ ok: true, key: key, removed: removed, old: oldVal == null ? null : oldVal, base: baseVal == null ? null : baseVal, linked: linkedR, kb_version: kbvR });
      return;
    } catch (e) {
      res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر حفظ التعديل — حاول تاني' });
      return;
    }
  }
  res.status(405).json({ ok: false, reason: 'method' });
}

/* ----- KB metadata (ex /api/kb-meta, admin-only) ----- */
let META_DOC = null;
function metaDoc() {
  if (!META_DOC) {
    try { META_DOC = require('./_kb-metadata.json'); } catch (e) { META_DOC = null; }
  }
  return META_DOC;
}
async function metaHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  if (denyUnlessAuthed(req, res, 'admin')) return;
  requireAuth(req, 'admin');
  const d = metaDoc();
  if (!d) { res.status(503).json({ ok: false, reason: 'metadata_unavailable', error: 'بيانات قاعدة المعرفة الوصفية غير متاحة' }); return; }
  try {
    const records = await factstore.getAllRecords();
    const statusOverrides = {};
    Object.keys(records).forEach(function (k) {
      if (k.indexOf('meta:') === 0 && records[k].value && records[k].value.approval_status) {
        statusOverrides[k.slice(5)] = records[k].value.approval_status;
      }
    });
    const facts = (d.metadata.facts || []).map(function (f) {
      const ov = statusOverrides[f.fact_key];
      return ov ? Object.assign({}, f, { approval_status: ov, approval_status_overridden: true }) : f;
    });
    res.status(200).json({
      ok: true,
      kb_version: await factstore.kbVersion(),
      kb_version_base: d.kb_version_base,
      counts: d.metadata.counts,
      packages: d.metadata.packages,
      facts: facts,
      registry: d.registry,
      records: records,
      backend: factstore.backend()
    });
  } catch (e) {
    res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر تحميل البيانات الوصفية' });
  }
}

/* ---------- validation ---------- */
const DENY_PKG_FIELDS = { id: 1, source_page: 1, source_pages: 1, source_ref: 1, source_notes: 1, tags: 1, official: 1, _edited: 1, _updated_at: 1, _hidden: 1, _adminAdded: 1, _source: 1 };
const ARRAY_FIELDS = { features: 1, system_features: 1, conditions: 1 };
function validStringArray(v, maxItems, maxLen) {
  return Array.isArray(v) && v.length <= maxItems && v.every(function (x) { return typeof x === 'string' && x.length <= maxLen; });
}
function divisionIds() {
  const K = kb._loadKb();
  return ((K && K.divisions) || []).map(function (d) { return d.id; });
}
function validateFieldValue(field, value, baseVal) {
  if (value === null) {
    if (/price/.test(field) && baseVal != null && baseVal !== '') return { error: 'قيمة «' + field + '» مطلوبة — ماينفعش تتساب فاضية' };
    return { value: null };
  }
  if (field === 'availability') {
    if (['current', 'grandfather', 'check'].indexOf(value) === -1) return { error: 'قيمة التوفر غير صالحة' };
    return { value: value };
  }
  if (field === 'period') {
    if (['monthly', 'quarterly', 'annual', 'once'].indexOf(value) === -1) return { error: 'قيمة الفترة غير صالحة' };
    return { value: value };
  }
  if (field === 'division') {
    const ids = divisionIds();
    if (ids.length && ids.indexOf(value) === -1) return { error: 'القسم غير صالح' };
    if (typeof value !== 'string' || value.length > 30) return { error: 'القسم غير صالح' };
    return { value: value };
  }
  if (ARRAY_FIELDS[field]) {
    if (!validStringArray(value, 60, 500)) return { error: 'قيمة «' + field + '» لازم تكون قائمة نصوص' };
    return { value: value.slice() };
  }
  if (typeof baseVal === 'number') return buildNumValue('number', value);
  if (typeof baseVal === 'boolean') {
    if (typeof value !== 'boolean') return { error: 'قيمة «' + field + '» لازم تكون نعم/لا' };
    return { value: value };
  }
  if (typeof value === 'number') return buildNumValue('number', value);
  if (typeof value === 'boolean') return { value: value };
  if (typeof value === 'string') {
    const max = field === 'description' ? 5000 : 2000;
    if (value.length > max) return { error: 'النص أطول من الحد المسموح' };
    if ((field === 'name' || field === 'name_ar') && !value.trim()) return { error: 'الاسم مطلوب — ماينفعش يتساب فاضي' };
    return { value: value };
  }
  return { error: 'قيمة «' + field + '» غير صالحة' };
}

async function entityExists(kind, id) {
  kb._loadKb();
  const K = kb._loadKb();
  if (!K) return false;
  if (kind === 'sys') {
    if ((K.systems || []).some(function (s) { return s.id === id; })) return true;
  } else {
    let found = false;
    (K.systems || []).forEach(function (s) { (s.packages || []).concat(s.devices || []).forEach(function (p) { if (p.id === id) found = true; }); });
    if (found) return true;
  }
  const records = await factstore.getAllRecords();
  const pub = factstore.publishedRecords(records);
  if (kind === 'sys') return !!pub['sys-add:' + id];
  return Object.keys(pub).some(function (k) { return k.indexOf('pkg-add:') === 0 && k.split(':')[2] === id; });
}

/* Validate one fact write. Returns {value} or {error}. */
async function validateFact(key, value) {
  if (typeof key !== 'string' || key.length > 200) return { error: 'مفتاح غير صالح' };
  const p = key.split(':');
  if (p[0] === 'text') {
    const tk = key.slice(5);
    if (!textApi._validKey(tk)) return { error: 'مفتاح النص غير صالح' };
    const built = textApi._buildValue(value && typeof value === 'object' ? value : {});
    if (built.error) return built;
    return { value: built.value };
  }
  if (p[0] === 'meta') return { error: 'حالات الاعتماد بتتغير بأكشن transition' };
  if (p[0] === 'pkg-add' && p.length === 3) {
    if (!(await entityExists('sys', p[1]))) return { error: 'النظام غير موجود' };
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'بيانات الباقة غير صالحة' };
    if (!value.name || typeof value.name !== 'string' || !value.name.trim()) return { error: 'اسم الباقة مطلوب' };
    const clean = { id: p[2] };
    for (const f of Object.keys(value)) {
      if (DENY_PKG_FIELDS[f] || f === 'id') continue;
      /* validate against a synthetic base: numbers must be numbers */
      if (typeof value[f] === 'number' || /price|quota|speed|setup|deposit|minutes|units/.test(f)) {
        const b = buildNumValue(f === 'code' || f === 'cancel_code' ? 'code' : 'number', value[f]);
        if (b.error) return { error: 'حقل «' + f + '»: ' + b.error };
        clean[f] = b.value;
      } else if (ARRAY_FIELDS[f]) {
        if (!validStringArray(value[f], 60, 500)) return { error: 'حقل «' + f + '» لازم يكون قائمة نصوص' };
        clean[f] = value[f].slice();
      } else if (f === 'billing_group') {
        const b = buildNumValue('billing', value[f]); if (b.error) return b; clean[f] = b.value;
      } else if (f === 'billing') {
        const b = buildNumValue('billing-raw', value[f]); if (b.error) return b; clean[f] = b.value;
      } else if (f === 'availability' || f === 'period') {
        const b = validateFieldValue(f, value[f], null); if (b.error) return b; clean[f] = b.value;
      } else if (typeof value[f] === 'string' || typeof value[f] === 'boolean' || value[f] === null) {
        if (typeof value[f] === 'string' && value[f].length > 2000) return { error: 'حقل «' + f + '» أطول من الحد المسموح' };
        clean[f] = value[f];
      } else {
        return { error: 'حقل «' + f + '» غير قابل للحفظ' };
      }
    }
    if (!clean.tags) clean.tags = [];
    return { value: clean };
  }
  if (p[0] === 'sys-add' && p.length === 2) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'بيانات النظام غير صالحة' };
    if (!value.name_ar || typeof value.name_ar !== 'string' || !value.name_ar.trim()) return { error: 'اسم النظام مطلوب' };
    const ids = divisionIds();
    if (ids.length && ids.indexOf(value.division) === -1) return { error: 'القسم غير صالح' };
    const clean = {
      id: p[1], name_ar: String(value.name_ar).slice(0, 200), name_en: String(value.name_en || '').slice(0, 200),
      division: value.division, description: String(value.description || '').slice(0, 5000),
      packages: [], system_features: validStringArray(value.system_features, 60, 500) ? value.system_features.slice() : [],
      conditions: validStringArray(value.conditions, 60, 500) ? value.conditions.slice() : [],
      codes: [], procedures: [], fees: [], faqs: [], cross_refs: []
    };
    if (value.availability && ['current', 'grandfather', 'check'].indexOf(value.availability) !== -1) clean.availability = value.availability;
    return { value: clean };
  }
  if (p[0] === 'custom' && p.length === 3 && (p[1] === 'pkg' || p[1] === 'sys')) {
    if (!(await entityExists(p[1], p[2]))) return { error: 'العنصر غير موجود' };
    if (!Array.isArray(value) || value.length > 20) return { error: 'الحقول المخصصة غير صالحة' };
    const clean = [];
    for (const item of value) {
      if (!item || typeof item.label !== 'string' || !item.label.trim() || item.label.length > 100) return { error: 'اسم الحقل المخصص غير صالح' };
      clean.push({ label: item.label.trim(), value: String(item.value == null ? '' : item.value).slice(0, 500) });
    }
    return { value: clean };
  }
  if (p[0] === 'vis' && p.length === 3 && (p[1] === 'pkg' || p[1] === 'sys')) {
    if (!(await entityExists(p[1], p[2]))) return { error: 'العنصر غير موجود' };
    if (typeof value !== 'boolean') return { error: 'قيمة الإظهار/الإخفاء لازم تكون نعم/لا' };
    return { value: value };
  }
  /* numeric grammar (incl. billing via fact target) */
  kb._loadKb();
  const numT = kb._resolveNumTarget(key);
  const factT = kb._resolveFactTarget(key);
  if (numT) return buildNumValue(numT.kind, value);
  if (factT) {
    if (factT.kind === 'billing' || factT.kind === 'billing-raw') return buildNumValue(factT.kind, value);
    return validateFieldValue(factT.field, value, kb._factBaseValue(key));
  }
  /* pkg field on an admin-added package (not in the base KB indexes yet) */
  if (p[0] === 'pkg' && p.length === 3 && !DENY_PKG_FIELDS[p[2]] && (await entityExists('pkg', p[1]))) {
    if (p[2] === 'billing_group') return buildNumValue('billing', value);
    if (p[2] === 'billing') return buildNumValue('billing-raw', value);
    if (p[2] === 'code' || p[2] === 'cancel_code') return buildNumValue('code', value);
    return validateFieldValue(p[2], value, null);
  }
  if (p[0] === 'sys' && p.length === 3 && (await entityExists('sys', p[1]))) {
    return validateFieldValue(p[2], value, null);
  }
  return { error: 'مفتاح غير صالح أو الحقل غير قابل للتعديل' };
}

async function oldValueFor(key, bundle) {
  const p = key.split(':');
  if (p[0] === 'text') return (bundle.text || {})[key.slice(5)] || null;
  if (p[0] === 'vis') return (p[1] === 'pkg' ? bundle.hiddenPackages : bundle.hiddenSystems).indexOf(p[2]) !== -1;
  if (p[0] === 'pkg-add' || p[0] === 'sys-add' || p[0] === 'custom') return null;
  return kb._factEffectiveValue(key, bundle);
}

/* ---------- layer → desired records ---------- */
function layerToDesired(layer) {
  const desired = {};
  kb._loadKb();
  const L = layer || {};
  Object.keys(L.pkgOverrides || {}).forEach(function (id) {
    const ov = L.pkgOverrides[id] || {};
    const src = ov._source === 'te.eg' ? 'te.eg' : 'admin-manual';
    Object.keys(ov).forEach(function (f) {
      if (f.charAt(0) === '_' || DENY_PKG_FIELDS[f]) return;
      desired['pkg:' + id + ':' + f] = { value: ov[f], source_type: src };
    });
  });
  Object.keys(L.sysOverrides || {}).forEach(function (sid) {
    const so = L.sysOverrides[sid] || {};
    Object.keys(so).forEach(function (f) {
      if (f.charAt(0) === '_') return;
      if (f === 'fees' && Array.isArray(so.fees)) {
        so.fees.forEach(function (fee, i) {
          const amt = fee.amount_incl != null ? fee.amount_incl : fee.amount;
          const base = kb._baseValue('fee:' + sid + ':' + i + ':amount');
          if (amt != null && amt !== base) desired['fee:' + sid + ':' + i + ':amount'] = { value: amt, source_type: 'admin-manual' };
        });
        return;
      }
      if (f === 'codes' && Array.isArray(so.codes)) {
        so.codes.forEach(function (c, i) {
          const base = kb._baseValue('code:' + sid + ':' + i + ':value');
          if (c.code != null && c.code !== base) desired['code:' + sid + ':' + i + ':value'] = { value: c.code, source_type: 'admin-manual' };
        });
        return;
      }
      if (f === 'installments' && Array.isArray(so.installments)) {
        so.installments.forEach(function (x, i) {
          Object.keys(x).forEach(function (fld) {
            if (typeof x[fld] !== 'number') return;
            const base = kb._baseValue('inst:' + sid + ':' + i + ':' + fld);
            if (x[fld] !== base) desired['inst:' + sid + ':' + i + ':' + fld] = { value: x[fld], source_type: 'admin-manual' };
          });
        });
        return;
      }
      if (f === 'matrices' && so.matrices) {
        Object.keys(so.matrices).forEach(function (mn) {
          const m = so.matrices[mn];
          if (!m || !m.rows_super_gb) return;
          Object.keys(m.rows_super_gb).forEach(function (gb) {
            Object.keys(m.rows_super_gb[gb]).forEach(function (tier) {
              const base = kb._baseValue('matrix:' + sid + ':' + mn + ':' + gb + ':' + tier);
              if (m.rows_super_gb[gb][tier] !== base) desired['matrix:' + sid + ':' + mn + ':' + gb + ':' + tier] = { value: m.rows_super_gb[gb][tier], source_type: 'admin-manual' };
            });
          });
        });
        return;
      }
      desired['sys:' + sid + ':' + f] = { value: so[f], source_type: 'admin-manual' };
    });
  });
  Object.keys(L.addedPackages || {}).forEach(function (sid) {
    (L.addedPackages[sid] || []).forEach(function (pkg) {
      if (pkg && pkg.id) desired['pkg-add:' + sid + ':' + pkg.id] = { value: pkg, source_type: 'admin-manual' };
    });
  });
  (L.addedSystems || []).forEach(function (sys) {
    if (sys && sys.id) desired['sys-add:' + sys.id] = { value: sys, source_type: 'admin-manual' };
  });
  Object.keys(L.pkgCustomFields || {}).forEach(function (id) {
    desired['custom:pkg:' + id] = { value: L.pkgCustomFields[id], source_type: 'admin-manual' };
  });
  Object.keys(L.sysCustomFields || {}).forEach(function (id) {
    desired['custom:sys:' + id] = { value: L.sysCustomFields[id], source_type: 'admin-manual' };
  });
  Object.keys(L.hiddenPackages || {}).forEach(function (id) {
    if (L.hiddenPackages[id]) desired['vis:pkg:' + id] = { value: true, source_type: 'admin-manual' };
  });
  Object.keys(L.hiddenSystems || {}).forEach(function (id) {
    if (L.hiddenSystems[id]) desired['vis:sys:' + id] = { value: true, source_type: 'admin-manual' };
  });
  return desired;
}

const MANAGED_KINDS = { 'pkg-field': 1, 'sys-field': 1, 'pkg-add': 1, 'sys-add': 1, 'custom-fields': 1, 'visibility': 1 };
async function applyLayer(layer, actor, opts) {
  opts = opts || {};
  const desired = layerToDesired(layer);
  /* validate everything before writing anything */
  const validated = {};
  for (const key of Object.keys(desired)) {
    const v = await validateFact(key, desired[key].value);
    if (v.error) return { error: v.error, key: key };
    validated[key] = { value: v.value, source_type: desired[key].source_type };
  }
  const bundle = await factstore.getBundle();
  const records = await factstore.getAllRecords();
  const pub = factstore.publishedRecords(records);
  const changed = [];
  const archived = [];
  const conflicts = [];
  let kbv = bundle.kb_version;
  for (const key of Object.keys(validated)) {
    const want = validated[key];
    const cur = pub[key];
    if (opts.migrate && records[key] && records[key].approval_status === 'Published' && !factstore.deepEqual(records[key].value, want.value)) {
      conflicts.push({ key: key, local: want.value, server: records[key].value });
      continue;
    }
    if (opts.migrate && records[key] && records[key].approval_status === 'Archived') {
      conflicts.push({ key: key, local: want.value, server: '(مؤرشف على السيرفر)' });
      continue;
    }
    if (cur && factstore.deepEqual(cur.value, want.value)) continue;
    /* a desired value equal to the base needs no record (and archives any
       existing one through the archive pass below) */
    const old = await oldValueFor(key, bundle);
    const out = await factstore.setFact(key, {
      value: want.value, old_value: old === undefined ? null : old,
      source_type: want.source_type, why: opts.why || 'تعديل أدمن'
    }, actor);
    kbv = out.kb_version;
    changed.push(key);
    await audit.log(actor, 'fact_override_set', key + ' ' + fmtVal(old) + ' -> ' + fmtVal(want.value),
      { old: fmtVal(old), new: fmtVal(want.value), why: opts.why || '', kb_version: kbv, source_type: want.source_type });
  }
  if (!opts.migrate) {
    /* archive pass: published managed records absent from the desired
       layer were removed/reset by the admin — archive, never delete */
    const records2 = await factstore.getAllRecords();
    const pub2 = factstore.publishedRecords(records2);
    for (const key of Object.keys(pub2)) {
      if (validated[key]) continue;
      const kind = factstore.kindOf(key);
      const managed = MANAGED_KINDS[kind] || (factstore.isNumKey(key) && opts.numSynced);
      if (!managed) continue;
      const arc = await factstore.archiveFact(key, actor, opts.why || 'استعادة/إزالة تعديل');
      if (arc.removed) {
        archived.push(key);
        kbv = arc.kb_version;
        await audit.log(actor, 'fact_override_archive', key, { kb_version: kbv, why: opts.why || '' });
      }
    }
    /* legacy numeric overrides absent from a synced layer get shadowed */
    if (opts.numSynced) {
      const proj = await factstore.numProjection();
      const records3 = await factstore.getAllRecords();
      for (const key of Object.keys(proj)) {
        if (validated[key] || records3[key]) continue;
        const arc = await factstore.archiveFact(key, actor, 'أرشفة تعديل رقمي قديم (ترحيل)');
        if (arc.removed) { archived.push(key); kbv = arc.kb_version; }
      }
    }
  }
  try { await kb.refreshFactOverrides(true); } catch (e) {}
  return {
    ok: true, changed: changed, archived: archived, conflicts: conflicts,
    migrated: changed, kb_version: kbv,
    admin_layer: await factstore.adminLayer(),
    num_overrides: await factstore.numProjection()
  };
}

/* ---------- handler ---------- */
async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const act = routeAction(req);
  if (act === 'meta') return metaHandler(req, res);
  if (act === 'num') return numHandler(req, res);
  const method = req.method;
  if (method === 'GET') {
    if (denyUnlessAuthed(req, res)) return;
    const auth = requireAuth(req);
    const isAdmin = auth && auth.role === 'admin';
    const view = String((req.query && req.query.view) || '');
    const key = req.query && req.query.key;
    try {
      if (key) {
        const records = await factstore.getAllRecords();
        const r = records[key];
        if (!r) { res.status(404).json({ ok: false, reason: 'not_found' }); return; }
        if (isAdmin) { res.status(200).json({ ok: true, record: r, kb_version: await factstore.kbVersion() }); return; }
        if (r.approval_status !== 'Published') { res.status(404).json({ ok: false, reason: 'not_found' }); return; }
        res.status(200).json({ ok: true, record: { key: r.key, kind: r.kind, value: r.value, approval_status: r.approval_status, updated_at: r.updated_at, updated_by: r.updated_by, kb_version: r.kb_version } });
        return;
      }
      const layer = await factstore.adminLayer();
      const num = await factstore.numProjection();
      const text = await factstore.textProjection();
      const kbv = await factstore.kbVersion();
      if (view === 'layer') {
        res.status(200).json({ ok: true, kb_version: kbv, admin_layer: layer, num_overrides: num, backend: factstore.backend() });
        return;
      }
      const out = { ok: true, kb_version: kbv, admin_layer: layer, num_overrides: num, text_overrides: text, backend: factstore.backend() };
      if (isAdmin) out.records = await factstore.getAllRecords();
      res.status(200).json(out);
      return;
    } catch (e) {
      res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر تحميل بيانات قاعدة المعرفة' });
      return;
    }
  }
  if (method === 'POST' || method === 'DELETE') {
    if (denyUnlessAuthed(req, res, 'admin')) return;
    const auth = requireAuth(req, 'admin');
    if (rateLimited(req)) { res.status(429).json({ ok: false, reason: 'rate_limited', error: 'محاولات كتير في وقت قصير — استنى دقيقة وحاول تاني' }); return; }
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch (e) { res.status(400).json({ ok: false, reason: 'bad_json' }); return; } }
    body = body || {};
    if (JSON.stringify(body).length > MAX_BODY) { res.status(413).json({ ok: false, reason: 'too_large', error: 'حجم الطلب أكبر من الحد المسموح' }); return; }
    try {
      if (method === 'DELETE' || body.action === 'archive') {
        const key = body.key != null ? body.key : (req.query && req.query.key);
        if (typeof key !== 'string' || !key) { res.status(400).json({ ok: false, reason: 'bad_key', error: 'المفتاح مطلوب' }); return; }
        const arc = await factstore.archiveFact(key, auth.role, body.why || 'أرشفة تعديل');
        await audit.log(auth.role, 'fact_override_archive', key, { kb_version: arc.kb_version, why: body.why || '' });
        try { await kb.refreshFactOverrides(true); } catch (e) {}
        res.status(200).json({ ok: true, key: key, removed: !!arc.removed, kb_version: arc.kb_version });
        return;
      }
      if (body.action === 'apply-layer' || body.action === 'migrate-local') {
        if (!body.layer || typeof body.layer !== 'object') { res.status(400).json({ ok: false, reason: 'bad_layer', error: 'طبقة التعديلات غير صالحة' }); return; }
        const out = await applyLayer(body.layer, auth.role, {
          migrate: body.action === 'migrate-local',
          numSynced: body.action === 'apply-layer' ? !!body.numSynced : false,
          why: body.why || (body.action === 'migrate-local' ? 'ترحيل تعديلات محلية سابقة (Phase 2)' : 'تعديل أدمن')
        });
        if (out.error) { res.status(400).json({ ok: false, reason: 'bad_value', key: out.key, error: out.error }); return; }
        if (body.action === 'migrate-local') {
          await audit.log(auth.role, 'kb_migrate', 'migrated=' + out.changed.length + ' conflicts=' + out.conflicts.length, { kb_version: out.kb_version, why: body.why || '' });
        }
        res.status(200).json(out);
        return;
      }
      if (body.action === 'transition') {
        const key = body.key;
        if (typeof key !== 'string' || !key) { res.status(400).json({ ok: false, reason: 'bad_key', error: 'المفتاح مطلوب' }); return; }
        /* meta transitions target base facts (pkg:<id>:price etc.) and are
           stored as meta records; override records transition directly */
        const records = await factstore.getAllRecords();
        let out;
        if (records[key]) {
          out = await factstore.transitionFact(key, body.to_status, auth.role, body.why);
        } else {
          const metaKey = 'meta:' + key;
          const metaRec = records[metaKey];
          const curStatus = metaRec ? (metaRec.value && metaRec.value.approval_status) : 'Published';
          const allowed = factstore.TRANSITIONS[curStatus] || [];
          if (factstore.STATUSES.indexOf(body.to_status) === -1) { res.status(400).json({ ok: false, reason: 'bad_status', error: 'حالة الاعتماد غير صالحة' }); return; }
          if (allowed.indexOf(body.to_status) === -1) { res.status(400).json({ ok: false, reason: 'bad_transition', error: 'انتقال حالة غير مسموح: ' + curStatus + ' → ' + body.to_status, allowed: allowed }); return; }
          out = await factstore.setFact(metaKey, {
            value: { approval_status: body.to_status }, old_value: { approval_status: curStatus },
            approval_status: 'Published', why: body.why || ('حالة اعتماد الحقيقة: ' + curStatus + ' → ' + body.to_status)
          }, auth.role);
          out = { record: out.record, kb_version: out.kb_version };
        }
        if (out.error) { res.status(400).json({ ok: false, reason: out.error, error: 'انتقال حالة غير مسموح', allowed: out.allowed || [] }); return; }
        await audit.log(auth.role, 'fact_transition', key + ' -> ' + body.to_status, { kb_version: out.kb_version, why: body.why || '' });
        try { await kb.refreshFactOverrides(true); } catch (e) {}
        res.status(200).json({ ok: true, key: key, to_status: body.to_status, kb_version: out.kb_version });
        return;
      }
      if (body.action === 'restore') {
        const out = await factstore.restoreFact(body.key, body.history_index, auth.role);
        if (out.error) { res.status(400).json({ ok: false, reason: out.error, error: 'تعذر الاستعادة — راجع رقم النسخة' }); return; }
        await audit.log(auth.role, 'fact_restore', body.key + ' #' + body.history_index, { kb_version: out.kb_version });
        try { await kb.refreshFactOverrides(true); } catch (e) {}
        res.status(200).json({ ok: true, key: body.key, record: out.record, kb_version: out.kb_version });
        return;
      }
      /* single fact set */
      const key = body.key;
      if (typeof key !== 'string' || !key) { res.status(400).json({ ok: false, reason: 'bad_key', error: 'المفتاح مطلوب' }); return; }
      if (body.approval_status != null && factstore.STATUSES.indexOf(body.approval_status) === -1) {
        res.status(400).json({ ok: false, reason: 'bad_status', error: 'حالة الاعتماد غير صالحة' }); return;
      }
      const validated = await validateFact(key, body.value);
      if (validated.error) { res.status(400).json({ ok: false, reason: 'bad_value', error: validated.error }); return; }
      const bundle = await factstore.getBundle();
      const old = await oldValueFor(key, bundle);
      const out = await factstore.setFact(key, {
        value: validated.value, old_value: old === undefined ? null : old,
        source_type: body.source_type || 'admin-manual', source_ref: body.source_ref,
        why: body.why || '', approval_status: body.approval_status,
        valid_from: body.valid_from, valid_to: body.valid_to
      }, auth.role);
      await audit.log(auth.role, 'fact_override_set', key + ' ' + fmtVal(old) + ' -> ' + fmtVal(validated.value),
        { old: fmtVal(old), new: fmtVal(validated.value), why: body.why || '', kb_version: out.kb_version, source_type: body.source_type || 'admin-manual' });
      try { await kb.refreshFactOverrides(true); } catch (e) {}
      res.status(200).json({ ok: true, key: key, record: out.record, old: old === undefined ? null : old, kb_version: out.kb_version });
      return;
    } catch (e) {
      res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر حفظ التعديل — حاول تاني' });
      return;
    }
  }
  res.status(405).json({ ok: false, reason: 'method' });
}

module.exports = handler;
module.exports._validateFact = validateFact;
module.exports._buildNumValue = buildNumValue;
module.exports._validCodeValue = validCodeValue;
module.exports.SOURCE_TAG = SOURCE_TAG;
module.exports._numHandler = numHandler;
module.exports._metaHandler = metaHandler;
module.exports._routeAction = routeAction;
module.exports._applyLayer = applyLayer;
module.exports._layerToDesired = layerToDesired;
