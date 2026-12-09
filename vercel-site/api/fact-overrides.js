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
const crypto = require('crypto');
const { denyUnlessAuthed, requireAuth } = require('./_auth');
const audit = require('./_audit');
const factstore = require('./_factstore');
const docstore = require('./_docstore');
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

/* ----- document intelligence (Phase 3; merged route, admin-only) -----
   /api/kb-docs       -> ?action=docs        (registry + review queue)
   /api/kb-doc-upload -> ?action=doc-upload  (Vercel Blob client-token
   handshake; the token request cannot carry our auth header, so it is
   bound to a one-time nonce issued by the admin-authed preflight).
   Extraction runs in the admin browser; this server stores documents,
   candidates and review decisions, and publishes ONLY on approval. */
const DOC_TYPES = {
  pdf: { kind: 'pdf', max: 40 * 1024 * 1024, contentTypes: ['application/pdf'], magic: [0x25, 0x50, 0x44, 0x46] },
  xlsx: { kind: 'excel', max: 15 * 1024 * 1024, contentTypes: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], magic: [0x50, 0x4b, 0x03, 0x04] },
  docx: { kind: 'word', max: 15 * 1024 * 1024, contentTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'], magic: [0x50, 0x4b, 0x03, 0x04] },
  csv: { kind: 'excel', max: 5 * 1024 * 1024, contentTypes: ['text/csv', 'text/plain'], magic: null }
};
const DOC_MAX_BODY = 4000000;
function docExt(name) { const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/); return m ? m[1] : ''; }
function safeDocName(name) {
  const ext = docExt(name);
  const base = String(name || 'document').replace(/\.[^.]*$/, '').replace(/[^\w\- ]+/g, '-').replace(/\s+/g, '-').slice(0, 60) || 'document';
  return base + '.' + ext;
}
function magicOk(ext, bytes) {
  const spec = DOC_TYPES[ext]; if (!spec || !bytes || !bytes.length) return false;
  if (!spec.magic) { /* csv: printable text, no NUL */
    for (let i = 0; i < Math.min(bytes.length, 512); i++) if (bytes[i] === 0) return false;
    return true;
  }
  return spec.magic.every(function (b, i) { return bytes[i] === b; });
}
function hexToBytes(hex) {
  const h = String(hex || '').replace(/[^0-9a-f]/gi, '').slice(0, 64);
  const out = [];
  for (let i = 0; i + 1 < h.length; i += 2) out.push(parseInt(h.slice(i, i + 2), 16));
  return out;
}
function sha256Hex(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function docSourceType(doc) {
  if (!doc) return 'document';
  if (doc.kind === 'pdf') return 'pdf';
  if (doc.kind === 'excel') return 'excel';
  if (doc.kind === 'word') return 'word';
  return 'document';
}
function publicDoc(doc) {
  if (!doc) return null;
  const out = Object.assign({}, doc);
  delete out.upload_nonce_hash;
  return out;
}
async function docCurrentValue(targetKey, bundle, numProj) {
  if (!targetKey) return null;
  const p = targetKey.split(':');
  if (p[0] === 'text') {
    const t = (bundle.text || {})[targetKey.slice(5)];
    return t ? t.text : null;
  }
  if (factstore.isNumKey(targetKey) || ['fee', 'genfee', 'code', 'gencode', 'matrix', 'inst'].indexOf(p[0]) !== -1) {
    const v = kb._effectiveValue(targetKey, numProj);
    return v === undefined ? null : v;
  }
  const v2 = kb._factEffectiveValue(targetKey, bundle);
  return v2 === undefined ? null : v2;
}
function docValuesEqual(a, b) {
  if (a == null || b == null) return false;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 0.011;
  return String(a).trim() === String(b).trim();
}
async function classifyDocCandidate(cand, bundle, numProj) {
  if (!cand.target_key) return cand.match_status === 'ambiguous' ? 'ambiguous' : 'unmatched';
  if (cand.append) return 'new';
  const cur = await docCurrentValue(cand.target_key, bundle, numProj);
  cand.current_value = (typeof cur === 'number' || typeof cur === 'string') ? cur : null;
  if (cur == null) return 'new';
  return docValuesEqual(cur, cand.value) ? 'duplicate' : 'conflict';
}
async function verifyBlobDoc(doc, blobInfo) {
  /* Verify the uploaded blob really is the preflighted file: pathname,
     size, magic bytes (range fetch) and SHA-256 (streamed). */
  const pathname = String((blobInfo && blobInfo.pathname) || doc.pathname || '');
  if (pathname !== doc.pathname) return { error: 'مسار الملف المرفوع غير مطابق' };
  const { list } = require('@vercel/blob');
  const r = await list({ prefix: pathname, limit: 5 });
  const blob = (r.blobs || []).find(function (b) { return b.pathname === pathname; });
  if (!blob) return { error: 'الملف المرفوع غير موجود في التخزين' };
  if (Number(blob.size) !== Number(doc.size)) return { error: 'حجم الملف المرفوع غير مطابق للحجم المسجل' };
  const resp = await fetch(blob.url, { headers: { Range: 'bytes=0-15' } });
  if (!resp.ok && resp.status !== 206) return { error: 'تعذر فحص بداية الملف' };
  const head = Buffer.from(await resp.arrayBuffer());
  if (!magicOk(doc.ext, head)) return { error: 'نوع الملف غير مطابق لامتداده (فحص التوقيع)' };
  const full = await fetch(blob.url);
  if (!full.ok || !full.body) return { error: 'تعذر قراءة الملف للتحقق من بصمته' };
  const hash = crypto.createHash('sha256');
  const reader = full.body.getReader();
  for (;;) { const chunk = await reader.read(); if (chunk.done) break; hash.update(Buffer.from(chunk.value)); }
  if (hash.digest('hex') !== doc.sha256) return { error: 'بصمة الملف (SHA-256) غير مطابقة' };
  return { blob: blob };
}
async function docUploadHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch (e) { res.status(400).json({ ok: false, reason: 'bad_json' }); return; } }
  body = body || {};
  try {
    const { handleUpload } = require('@vercel/blob/client');
    const result = await handleUpload({
      body: body,
      request: req,
      onBeforeGenerateToken: async function (pathname, clientPayload) {
        let payload = {};
        try { payload = JSON.parse(clientPayload || '{}'); } catch (e) { throw new Error('bad_payload'); }
        const doc = await docstore.getDoc(String(payload.docId || ''));
        if (!doc || doc.status !== 'uploading') throw new Error('doc_not_ready');
        if (pathname !== doc.pathname) throw new Error('bad_pathname');
        if (Date.now() > Number(doc.upload_expires_at || 0)) throw new Error('upload_expired');
        const nonceHash = sha256Hex(Buffer.from(String(payload.nonce || ''), 'utf8'));
        if (!doc.upload_nonce_hash || nonceHash !== doc.upload_nonce_hash) throw new Error('bad_nonce');
        await docstore.updateDoc(doc.id, { status: 'uploading', token_issued_at: new Date().toISOString() });
        return {
          allowedContentTypes: DOC_TYPES[doc.ext].contentTypes,
          maximumSizeInBytes: doc.size,
          addRandomSuffix: false,
          allowOverwrite: true,
          validUntil: Date.now() + 10 * 60 * 1000,
          tokenPayload: JSON.stringify({ docId: doc.id })
        };
      },
      onUploadCompleted: async function (evt) {
        try {
          const payload = JSON.parse((evt && evt.tokenPayload) || '{}');
          const doc = await docstore.getDoc(String(payload.docId || ''));
          if (doc && evt.blob && evt.blob.pathname === doc.pathname) {
            await docstore.updateDoc(doc.id, { status: 'uploaded', blob_url: evt.blob.url, blob_size: evt.blob.size || doc.size });
          }
        } catch (e) { /* registration step re-verifies everything */ }
      }
    });
    res.status(200).json(result);
  } catch (e) {
    res.status(400).json({ ok: false, reason: 'upload_token_failed', error: 'تعذر إصدار تصريح الرفع — أعد المحاولة من لوحة الإدارة' });
  }
}
async function publishDocCandidate(cand, doc, body, auth) {
  const now = new Date().toISOString();
  const value = body.value !== undefined ? body.value : cand.value;
  const edited = body.value !== undefined || (body.target_key && body.target_key !== cand.target_key) || !!body.target_type;
  let target = body.target_key || cand.target_key;
  const targetType = body.target_type || null;
  const sysId = body.system_id || cand.system_id;
  let publishValue = value;
  if (targetType === 'new-code') {
    if (!sysId) return { error: 'اختر النظام اللي الكود تابع له' };
    target = 'code-add:' + sysId + ':doc-' + cand.id.replace(/[^a-z0-9-]/gi, '').slice(-16);
    publishValue = { code: String(value || '').trim(), service: String(body.service || cand.field_label || cand.title || 'خدمة مستخرجة').slice(0, 200) };
  } else if (targetType === 'new-fee') {
    if (!sysId) return { error: 'اختر النظام اللي الرسوم تابعة له' };
    target = 'fee-add:' + sysId + ':doc-' + cand.id.replace(/[^a-z0-9-]/gi, '').slice(-16);
    publishValue = { name: String(body.fee_name || cand.fee_name || cand.field_label || 'رسوم مستخرجة').slice(0, 200), amount_incl: value };
  } else if (targetType === 'new-procedure') {
    if (!sysId) return { error: 'اختر النظام اللي الإجراء تابع له' };
    target = 'proc-add:' + sysId + ':doc-' + cand.id.replace(/[^a-z0-9-]/gi, '').slice(-16);
    const steps = Array.isArray(body.steps) ? body.steps : String(value || '').split(/\n+/).map(function (x) { return x.trim(); }).filter(Boolean);
    publishValue = { title: String(body.title || cand.title || 'إجراء مستخرج').slice(0, 300), steps: steps, documents: Array.isArray(body.documents) ? body.documents : [] };
  } else if (targetType === 'append-condition' || targetType === 'append-feature' || (cand.append && target)) {
    if (!sysId && !target) return { error: 'اختر النظام' };
    const field = targetType === 'append-feature' ? 'system_features' : 'conditions';
    target = 'sys:' + (sysId || target.split(':')[1]) + ':' + field;
    const bundle0 = await factstore.getBundle();
    const curArr = kb._factEffectiveValue(target, bundle0);
    const arr = Array.isArray(curArr) ? curArr.slice() : [];
    const txt = String(value || '').trim();
    if (!txt) return { error: 'النص مطلوب' };
    if (arr.indexOf(txt) === -1) arr.push(txt.slice(0, 500));
    publishValue = arr;
  }
  if (!target) return { error: 'حدد مكان الحفظ (باقة/حقل) قبل الاعتماد' };
  if (target.indexOf('text:') === 0 && typeof publishValue === 'string') publishValue = { text: publishValue };
  const validated = await validateFact(target, publishValue);
  if (validated.error) return { error: validated.error };
  const bundle = await factstore.getBundle();
  const numProj = await factstore.numProjection();
  const old = await docCurrentValue(target, bundle, numProj);
  const provenance = Object.assign({}, cand.provenance, {
    confidence: cand.confidence, candidate_id: cand.id,
    reviewer: auth.role, reviewed_at: now, edited: edited
  });
  const linked = (target.indexOf('fee:') === 0 || target.indexOf('genfee:') === 0) ? kb._sameNameFeeKeys(target) : [target];
  let kbv = null;
  for (const lk of linked) {
    const lOld = await docCurrentValue(lk, bundle, numProj);
    const out = await factstore.setFact(lk, {
      value: validated.value, old_value: lOld === undefined ? null : lOld,
      source_type: docSourceType(doc), source_ref: 'doc:' + doc.id + (cand.provenance && cand.provenance.page ? ':p' + cand.provenance.page : ''),
      provenance: provenance, approval_status: 'Published',
      why: 'اعتماد استخراج مستند بعد مراجعة الأدمن'
    }, auth.role);
    kbv = out.kb_version;
  }
  await audit.log(auth.role, 'doc_fact_publish', target + ' ' + fmtVal(old) + ' -> ' + fmtVal(validated.value),
    { old: fmtVal(old), new: fmtVal(validated.value), kb_version: kbv, source_type: docSourceType(doc), document_id: doc.id, candidate_id: cand.id, confidence: cand.confidence });
  try { await kb.refreshFactOverrides(true); } catch (e) {}
  return { target: target, value: validated.value, old: old === undefined ? null : old, kb_version: kbv, edited: edited };
}
async function docsHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (denyUnlessAuthed(req, res, 'admin')) return;
  const auth = requireAuth(req, 'admin');
  if (req.method === 'GET') {
    try {
      const q = req.query || {};
      const docs = (await docstore.listDocs()).map(publicDoc);
      const candOut = await docstore.listCandidates({
        document_id: q.doc || null, status: q.status || null, comparison: q.comparison || null,
        type: q.type || null, low_confidence: q.low === '1', q: q.q || null,
        limit: q.limit, offset: q.offset
      });
      res.status(200).json({ ok: true, docs: docs, candidates: candOut.items, candidates_total: candOut.total, counts: await docstore.candidateCounts(), backend: docstore.backend(), kb_version: await factstore.kbVersion() });
    } catch (e) { res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر تحميل المستندات' }); }
    return;
  }
  if (req.method !== 'POST') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  if (rateLimited(req)) { res.status(429).json({ ok: false, reason: 'rate_limited', error: 'محاولات كتير في وقت قصير — استنى دقيقة وحاول تاني' }); return; }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch (e) { res.status(400).json({ ok: false, reason: 'bad_json' }); return; } }
  body = body || {};
  if (JSON.stringify(body).length > DOC_MAX_BODY) { res.status(413).json({ ok: false, reason: 'too_large', error: 'حجم الطلب أكبر من الحد المسموح' }); return; }
  const op = String(body.op || '');
  try {
    if (op === 'preflight') {
      const ext = docExt(body.fileName);
      const spec = DOC_TYPES[ext];
      if (!spec) { res.status(400).json({ ok: false, reason: 'bad_type', error: 'نوع الملف غير مدعوم — ارفع PDF أو Excel أو Word أو CSV' }); return; }
      const size = Number(body.size);
      if (!isFinite(size) || size <= 0) { res.status(400).json({ ok: false, reason: 'bad_size', error: 'حجم الملف غير صالح' }); return; }
      if (size > spec.max) { res.status(413).json({ ok: false, reason: 'too_large', error: 'حجم الملف أكبر من الحد المسموح (' + Math.round(spec.max / 1048576) + ' ميجا)' }); return; }
      const sha = String(body.sha256 || '').toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(sha)) { res.status(400).json({ ok: false, reason: 'bad_sha', error: 'بصمة الملف غير صالحة' }); return; }
      if (!magicOk(ext, hexToBytes(body.magicHex))) { res.status(400).json({ ok: false, reason: 'bad_magic', error: 'توقيع الملف غير مطابق لامتداده' }); return; }
      const docId = 'doc-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex');
      const nonce = crypto.randomBytes(24).toString('hex');
      const doc = {
        id: docId, file_name: String(body.fileName || '').slice(0, 200), ext: ext, kind: spec.kind,
        size: size, sha256: sha, content_type: String(body.contentType || spec.contentTypes[0]).slice(0, 120),
        pathname: 'kb-docs/' + docId + '/' + safeDocName(body.fileName),
        status: 'uploading', uploaded_by: auth.role, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        upload_nonce_hash: sha256Hex(Buffer.from(nonce, 'utf8')), upload_expires_at: Date.now() + 15 * 60 * 1000,
        blob_url: null, coverage: [], summary: null, candidate_count: 0
      };
      await docstore.putDoc(doc);
      await audit.log(auth.role, 'doc_preflight', docId + ' ' + doc.file_name, { size: size, kind: spec.kind });
      res.status(200).json({ ok: true, doc: publicDoc(doc), nonce: nonce, upload_url: 'api/kb-doc-upload' });
      return;
    }
    if (op === 'upload-small') {
      const doc = await docstore.getDoc(String(body.docId || ''));
      if (!doc || doc.status !== 'uploading') { res.status(404).json({ ok: false, reason: 'not_found', error: 'المستند غير موجود أو مش في حالة رفع' }); return; }
      const buf = Buffer.from(String(body.base64 || ''), 'base64');
      if (buf.length !== doc.size) { res.status(400).json({ ok: false, reason: 'bad_size', error: 'حجم الملف غير مطابق' }); return; }
      if (!magicOk(doc.ext, buf)) { res.status(400).json({ ok: false, reason: 'bad_magic', error: 'توقيع الملف غير مطابق لامتداده' }); return; }
      if (sha256Hex(buf) !== doc.sha256) { res.status(400).json({ ok: false, reason: 'bad_sha', error: 'بصمة الملف غير مطابقة' }); return; }
      let blobUrl = null;
      if (process.env.BLOB_READ_WRITE_TOKEN) {
        const { put } = require('@vercel/blob');
        const blob = await put(doc.pathname, buf, { access: 'public', contentType: doc.content_type, allowOverwrite: true });
        blobUrl = blob.url;
      } else if (process.env.VERCEL) {
        res.status(503).json({ ok: false, reason: 'blob_unavailable', error: 'تخزين الملفات غير متاح حاليًا' }); return;
      }
      const updated = await docstore.updateDoc(doc.id, { status: 'registered', blob_url: blobUrl, verified: 'magic+sha256' });
      await audit.log(auth.role, 'doc_register', doc.id, { verified: 'magic+sha256', size: doc.size });
      res.status(200).json({ ok: true, doc: publicDoc(updated) });
      return;
    }
    if (op === 'register') {
      const doc = await docstore.getDoc(String(body.docId || ''));
      if (!doc) { res.status(404).json({ ok: false, reason: 'not_found', error: 'المستند غير موجود' }); return; }
      const verified = await verifyBlobDoc(doc, body.blob || {});
      if (verified.error) { res.status(400).json({ ok: false, reason: 'verify_failed', error: verified.error }); return; }
      const updated = await docstore.updateDoc(doc.id, { status: 'registered', blob_url: verified.blob.url, verified: 'magic+sha256' });
      await audit.log(auth.role, 'doc_register', doc.id, { verified: 'magic+sha256', size: doc.size });
      res.status(200).json({ ok: true, doc: publicDoc(updated) });
      return;
    }
    if (op === 'submit') {
      const doc = await docstore.getDoc(String(body.docId || ''));
      if (!doc || ['registered', 'uploaded', 'extracted', 'extracting'].indexOf(doc.status) === -1) {
        res.status(404).json({ ok: false, reason: 'not_found', error: 'المستند غير مسجل — ارفع الملف الأول' }); return;
      }
      const raw = Array.isArray(body.candidates) ? body.candidates : [];
      if (raw.length > 300) { res.status(413).json({ ok: false, reason: 'too_many', error: 'عدد المرشحين في الطلب الواحد أكبر من الحد — ابعت على دفعات' }); return; }
      kb._loadKb();
      const bundle = await factstore.getBundle();
      const numProj = await factstore.numProjection();
      const prepared = [];
      for (const r of raw) {
        const c = docstore.sanitizeCandidate(r, doc);
        if (!c) continue;
        c.comparison = await classifyDocCandidate(c, bundle, numProj);
        prepared.push(c);
      }
      const stored = await docstore.putCandidates(doc, prepared);
      const patch = { status: body.final ? 'extracted' : 'extracting' };
      if (body.final) {
        patch.coverage = docstore.sanitizeCoverage(body.coverage);
        const all = await docstore.listCandidates({ document_id: doc.id, limit: 200, offset: 0 });
        patch.candidate_count = all.total;
        patch.summary = body.summary && typeof body.summary === 'object' ? {
          total: all.total,
          low_confidence: all.items.filter(function (c) { return c.low_confidence; }).length,
          conflicts: all.items.filter(function (c) { return c.comparison === 'conflict'; }).length,
          duplicates: all.items.filter(function (c) { return c.comparison === 'duplicate'; }).length
        } : null;
        patch.extracted_at = new Date().toISOString();
        patch.extractor = String(body.extractor || '').slice(0, 60);
      }
      const updated = await docstore.updateDoc(doc.id, patch);
      if (body.final) await audit.log(auth.role, 'doc_extract', doc.id, { candidates: updated.candidate_count, coverage_pages: (updated.coverage || []).length });
      res.status(200).json({ ok: true, stored: stored.length, doc: publicDoc(updated) });
      return;
    }
    if (op === 'update-candidate') {
      const cand = await docstore.getCandidate(String(body.candidateId || ''));
      if (!cand || cand.status !== 'Pending Review') { res.status(404).json({ ok: false, reason: 'not_found', error: 'المرشح غير موجود أو اتراجع خلاص' }); return; }
      const patch = {};
      if (body.value !== undefined) patch.edited_value = body.value;
      if (body.target_key !== undefined) patch.target_key = typeof body.target_key === 'string' && body.target_key.length <= 200 ? body.target_key : null;
      if (body.system_id !== undefined) patch.system_id = String(body.system_id || '').slice(0, 80) || null;
      if (body.package_id !== undefined) patch.package_id = String(body.package_id || '').slice(0, 80) || null;
      const bundle = await factstore.getBundle();
      const numProj = await factstore.numProjection();
      const merged = Object.assign({}, cand, patch, { value: patch.edited_value !== undefined ? patch.edited_value : cand.value });
      patch.comparison = await classifyDocCandidate(merged, bundle, numProj);
      patch.current_value = merged.current_value;
      const updated = await docstore.updateCandidate(cand.id, patch);
      res.status(200).json({ ok: true, candidate: updated });
      return;
    }
    if (op === 'review') {
      const cand = await docstore.getCandidate(String(body.candidateId || ''));
      if (!cand) { res.status(404).json({ ok: false, reason: 'not_found', error: 'المرشح غير موجود' }); return; }
      if (cand.status !== 'Pending Review') { res.status(409).json({ ok: false, reason: 'already_reviewed', error: 'المرشح ده اتراجع خلاص' }); return; }
      const doc = await docstore.getDoc(cand.document_id);
      if (!doc) { res.status(404).json({ ok: false, reason: 'doc_missing', error: 'مستند المرشح غير موجود' }); return; }
      const decision = String(body.decision || '');
      const now = new Date().toISOString();
      if (decision === 'reject') {
        const updated = await docstore.updateCandidate(cand.id, { status: 'Rejected', reviewed_by: auth.role, reviewed_at: now, review_note: String(body.note || '').slice(0, 500) });
        await audit.log(auth.role, 'doc_review_reject', cand.id, { document_id: doc.id, type: cand.type });
        res.status(200).json({ ok: true, candidate: updated });
        return;
      }
      if (decision !== 'approve' && decision !== 'edit-approve') { res.status(400).json({ ok: false, reason: 'bad_decision', error: 'قرار المراجعة غير صالح' }); return; }
      if (cand.low_confidence && !body.confirm_low_confidence) {
        res.status(400).json({ ok: false, reason: 'low_confidence_confirm', error: 'المرشح ده ثقته منخفضة — أكّد إنك راجعت القيمة والمصدر قبل الاعتماد' }); return;
      }
      const effectiveBody = Object.assign({}, body);
      if (effectiveBody.value === undefined && cand.edited_value != null) effectiveBody.value = cand.edited_value;
      /* exact duplicate: approve as no-change (never create a redundant override) */
      const bundle = await factstore.getBundle();
      const numProj = await factstore.numProjection();
      const target0 = effectiveBody.target_key || cand.target_key;
      const value0 = effectiveBody.value !== undefined ? effectiveBody.value : cand.value;
      if (target0 && !effectiveBody.target_type && !cand.append) {
        const cur0 = await docCurrentValue(target0, bundle, numProj);
        if (cur0 != null && docValuesEqual(cur0, value0) && !body.force_publish) {
          const updated = await docstore.updateCandidate(cand.id, { status: 'Approved', reviewed_by: auth.role, reviewed_at: now, review_note: 'مكرر — القيمة الحالية مطابقة، لم يُنشر تعديل', published_key: null });
          await audit.log(auth.role, 'doc_review_duplicate', cand.id, { document_id: doc.id, target: target0 });
          res.status(200).json({ ok: true, candidate: updated, duplicate: true, kb_version: await factstore.kbVersion() });
          return;
        }
      }
      const published = await publishDocCandidate(cand, doc, effectiveBody, auth);
      if (published.error) { res.status(400).json({ ok: false, reason: 'bad_value', error: published.error }); return; }
      const updated = await docstore.updateCandidate(cand.id, {
        status: 'Approved', reviewed_by: auth.role, reviewed_at: now,
        review_note: String(body.note || '').slice(0, 500),
        published_key: published.target, edited_value: published.edited ? published.value : cand.edited_value
      });
      res.status(200).json({ ok: true, candidate: updated, published_key: published.target, old: published.old, kb_version: published.kb_version, admin_layer: await factstore.adminLayer(), num_overrides: await factstore.numProjection() });
      return;
    }
    if (op === 'archive-doc') {
      const doc = await docstore.getDoc(String(body.docId || ''));
      if (!doc) { res.status(404).json({ ok: false, reason: 'not_found', error: 'المستند غير موجود' }); return; }
      if (doc.blob_url && process.env.BLOB_READ_WRITE_TOKEN) {
        try { const { del } = require('@vercel/blob'); await del(doc.blob_url); } catch (e) {}
      }
      const updated = await docstore.updateDoc(doc.id, { status: 'archived', blob_url: null });
      await audit.log(auth.role, 'doc_archive', doc.id, {});
      res.status(200).json({ ok: true, doc: publicDoc(updated) });
      return;
    }
    res.status(400).json({ ok: false, reason: 'bad_op', error: 'عملية غير معروفة' });
  } catch (e) {
    res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر تنفيذ العملية — حاول تاني' });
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
  /* Phase 3: approved extracted additions (new code / fee / procedure) */
  if (p[0] === 'code-add' && p.length === 3) {
    if (!(await entityExists('sys', p[1]))) return { error: 'النظام غير موجود' };
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'بيانات الكود غير صالحة' };
    if (!validCodeValue(value.code)) return { error: 'قيمة الكود غير صالحة — اكتب الكود زي ما هو في السيستم (أرقام و* و#)' };
    if (!value.service || typeof value.service !== 'string' || !value.service.trim() || value.service.length > 200) return { error: 'اسم خدمة الكود مطلوب' };
    const cleanC = { id: p[2], code: String(value.code).trim(), service: value.service.trim().slice(0, 200) };
    if (value.category && typeof value.category === 'string') cleanC.category = value.category.slice(0, 100);
    return { value: cleanC };
  }
  if (p[0] === 'fee-add' && p.length === 3) {
    if (!(await entityExists('sys', p[1]))) return { error: 'النظام غير موجود' };
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'بيانات الرسوم غير صالحة' };
    if (!value.name || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 200) return { error: 'اسم الرسوم مطلوب' };
    const amt = buildNumValue('number', value.amount_incl != null ? value.amount_incl : value.amount);
    if (amt.error) return { error: 'مبلغ الرسوم: ' + amt.error };
    const cleanF = { id: p[2], name: value.name.trim().slice(0, 200), amount_incl: amt.value };
    if (value.note && typeof value.note === 'string') cleanF.note = value.note.slice(0, 500);
    return { value: cleanF };
  }
  if (p[0] === 'proc-add' && p.length === 3) {
    if (!(await entityExists('sys', p[1]))) return { error: 'النظام غير موجود' };
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'بيانات الإجراء غير صالحة' };
    if (!value.title || typeof value.title !== 'string' || !value.title.trim() || value.title.length > 300) return { error: 'عنوان الإجراء مطلوب' };
    if (!validStringArray(value.steps, 30, 1000) || !value.steps.length) return { error: 'خطوات الإجراء مطلوبة (قائمة نصوص)' };
    const cleanP = { id: p[2], title: value.title.trim().slice(0, 300), steps: value.steps.map(function (x) { return x.slice(0, 1000); }), documents: validStringArray(value.documents, 20, 300) ? value.documents.slice() : [] };
    if (value.category && typeof value.category === 'string') cleanP.category = value.category.slice(0, 100);
    return { value: cleanP };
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
  Object.keys(L.addedCodes || {}).forEach(function (sid) {
    (L.addedCodes[sid] || []).forEach(function (c) {
      if (c && c.id) desired['code-add:' + sid + ':' + c.id] = { value: c, source_type: 'admin-manual' };
    });
  });
  Object.keys(L.addedFees || {}).forEach(function (sid) {
    (L.addedFees[sid] || []).forEach(function (f) {
      if (f && f.id) desired['fee-add:' + sid + ':' + f.id] = { value: f, source_type: 'admin-manual' };
    });
  });
  Object.keys(L.addedProcedures || {}).forEach(function (sid) {
    (L.addedProcedures[sid] || []).forEach(function (pr) {
      if (pr && pr.id) desired['proc-add:' + sid + ':' + pr.id] = { value: pr, source_type: 'admin-manual' };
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

const MANAGED_KINDS = { 'pkg-field': 1, 'sys-field': 1, 'pkg-add': 1, 'sys-add': 1, 'code-add': 1, 'fee-add': 1, 'proc-add': 1, 'custom-fields': 1, 'visibility': 1 };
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
  if (act === 'docs') return docsHandler(req, res);
  if (act === 'doc-upload') return docUploadHandler(req, res);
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
        provenance: body.provenance,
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
module.exports._docsHandler = docsHandler;
module.exports._docUploadHandler = docUploadHandler;
module.exports._magicOk = magicOk;
module.exports._publishDocCandidate = publishDocCandidate;
