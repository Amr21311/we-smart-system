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
const retrieval = require('./_retrieval');
const health = require('./_health');
const healthstore = require('./_healthstore');
const numStore = require('./_numstore');
const textApi = require('./text-overrides');
const ratelimit = require('./_ratelimit');
const storage = require('./_storage');
const backup = require('./_backup');
const tracestore = require('./_tracestore');

const MAX_BODY = 600000;
/* Phase 9 M5: per-route KV-backed budgets via _ratelimit.enforce
   (the old per-instance rateMap is retired). rl() sends the standard
   429 and returns true when the caller must stop. */
async function rl(req, res, route, maxPerMin) {
  return ratelimit.enforce(req, res, route, maxPerMin, 'محاولات كتير في وقت قصير — استنى دقيقة وحاول تاني');
}
/* H1: storage refusal (production without KV) maps to 503, not 500. */
function storageFail(e, res) {
  if (storage.isStorageError(e)) {
    res.status(503).json({ ok: false, reason: 'storage_unavailable', error: 'التخزين غير متاح حاليًا — حاول تاني بعد شوية' });
    return true;
  }
  if (e && e.message === 'bad_date') {
    res.status(400).json({ ok: false, reason: 'bad_date', error: 'تاريخ الصلاحية غير صالح' });
    return true;
  }
  return false;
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
  if (!m) return '';
  try { return decodeURIComponent(m[1]); } catch (e) { return ''; } /* L1: malformed % must never 500 */
}

/* ----- numeric overrides (ex /api/num-overrides) ----- */
const SOURCE_TAG = 'تعديل أدمن — بيانات الشركة';
const MAX_NUM = 10000000;
/* Template codes in company data carry Arabic placeholders with spaces
   («*7*3*2*الرقم السري*1*…») — allow internal spaces, forbid markup. */
const CODE_RE = /^[^\s<>"'&\\][^<>"'&\\]{1,79}$/;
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
function fmtVal(v) { return v == null ? '—' : String(v); }
async function numHandler(req, res) {
  const method = req.method;
  if (method === 'GET') {
    if (await denyUnlessAuthed(req, res)) return;
    if (await rl(req, res, 'num', 120)) return;
    const overrides = await numStore.getAll();
    res.status(200).json({ ok: true, overrides: overrides, backend: numStore.backend(), kb_version: await factstore.kbVersion() });
    return;
  }
  if (method === 'POST' || method === 'DELETE') {
    if (await denyUnlessAuthed(req, res, 'admin')) return;
    if (await rl(req, res, 'num', 120)) return;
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
          await audit.log(auth.role, 'num_override_set', lk + ' ' + fmtVal(lOld) + ' -> ' + fmtVal(built.value),
            { old: fmtVal(lOld), new: fmtVal(built.value), why: body.why || '', kb_version: kbv, source_type: body.source_type || 'admin-manual' });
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
        await audit.log(auth.role, 'num_override_reset', lk + ' ' + fmtVal(lOld) + ' -> ' + fmtVal(kb._baseValue(lk)),
          { old: fmtVal(lOld), new: fmtVal(kb._baseValue(lk)), kb_version: kbvR });
      }
      const baseVal = kb._baseValue(key);
      try { await kb.refreshFactOverrides(true); } catch (e) {}
      res.status(200).json({ ok: true, key: key, removed: removed, old: oldVal == null ? null : oldVal, base: baseVal == null ? null : baseVal, linked: linkedR, kb_version: kbvR });
      return;
    } catch (e) {
      if (storageFail(e, res)) return;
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
  if (await denyUnlessAuthed(req, res, 'admin')) return;
  if (await rl(req, res, 'meta', 120)) return;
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
  delete out.blob_url; /* H2: raw blob URLs never reach any client payload */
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
/* L3: constant-time nonce compare + single-use consumption — the
   nonce is burned on first token issuance so it cannot mint a
   second upload token inside the 15-minute window. Token issuance
   is audit-logged (L9). */
async function consumeDocNonce(doc, nonce) {
  const nonceHash = sha256Hex(Buffer.from(String(nonce || ''), 'utf8'));
  const a = Buffer.from(nonceHash), b = Buffer.from(String(doc.upload_nonce_hash || ''));
  if (!doc.upload_nonce_hash || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  await docstore.updateDoc(doc.id, { status: 'uploading', token_issued_at: new Date().toISOString(), upload_nonce_hash: null, nonce_consumed_at: new Date().toISOString() });
  await audit.log(doc.uploaded_by || 'admin', 'doc_upload_token', doc.id, { why: 'إصدار تصريح رفع مستند (nonce أحادي الاستخدام)' });
  return true;
}
async function docUploadHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  if (await rl(req, res, 'doc-upload', 30)) return;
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
        const consumed = await consumeDocNonce(doc, payload.nonce);
        if (!consumed) throw new Error('bad_nonce');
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
  if (await denyUnlessAuthed(req, res, 'admin')) return;
  const auth = requireAuth(req, 'admin');
  if (req.method === 'GET') {
    if (await rl(req, res, 'docs-read', 120)) return;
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
  if (await rl(req, res, 'docs-write', 120)) return;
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
      if (body.value !== undefined) {
        /* L4: edited_value is capped at write time (mirrors
           sanitizeCandidate) — string <= 5000 or a finite number;
           arbitrary JSON objects/arrays are rejected, never stored. */
        if (body.value === null) patch.edited_value = null;
        else if (typeof body.value === 'string') patch.edited_value = body.value.slice(0, 5000);
        else if (typeof body.value === 'number' && isFinite(body.value)) patch.edited_value = body.value;
        else { res.status(400).json({ ok: false, reason: 'bad_value', error: 'القيمة المعدلة لازم تكون نصًا أو رقمًا صالحًا' }); return; }
      }
      if (body.target_key !== undefined) patch.target_key = typeof body.target_key === 'string' && body.target_key.length <= 200 ? body.target_key : null;
      if (body.system_id !== undefined) patch.system_id = String(body.system_id || '').slice(0, 80) || null;
      if (body.package_id !== undefined) patch.package_id = String(body.package_id || '').slice(0, 80) || null;
      const bundle = await factstore.getBundle();
      const numProj = await factstore.numProjection();
      const merged = Object.assign({}, cand, patch, { value: patch.edited_value !== undefined ? patch.edited_value : cand.value });
      patch.comparison = await classifyDocCandidate(merged, bundle, numProj);
      patch.current_value = merged.current_value;
      const updated = await docstore.updateCandidate(cand.id, patch);
      /* L9: candidate edits are audit-logged (old -> new) */
      await audit.log(auth.role, 'doc_candidate_update', cand.id + ' ' + fmtVal(cand.edited_value != null ? cand.edited_value : cand.value) + ' -> ' + fmtVal(patch.edited_value !== undefined ? patch.edited_value : cand.value),
        { old: fmtVal(cand.edited_value != null ? cand.edited_value : cand.value), new: fmtVal(patch.edited_value !== undefined ? patch.edited_value : cand.value), why: 'تعديل مرشح مستند قبل المراجعة — مستند ' + cand.document_id });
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
    if (storageFail(e, res)) return;
    res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر تنفيذ العملية — حاول تاني' });
  }
}

/* ---------- validation ---------- */
/* Editability audit (2026-12-10): tags + official became editable (Amr
   audits everything himself); billing_uncertain/billing_basis are derived
   materialization fields and stay non-editable — the manual billing
   classification supersedes them. source_page stays denied: provenance
   is internal by Amr's rule. */
const DENY_PKG_FIELDS = { id: 1, source_page: 1, source_pages: 1, source_ref: 1, source_notes: 1, billing_uncertain: 1, billing_basis: 1, _edited: 1, _updated_at: 1, _hidden: 1, _adminAdded: 1, _source: 1 };
const ARRAY_FIELDS = { features: 1, system_features: 1, conditions: 1, tags: 1, kb_tags: 1, source_notes: 1 };
const KB_CATEGORY_IDS = { mobile: 1, home: 1, air: 1, landline: 1, wallet: 1, gold: 1, devices: 1, addons: 1, international: 1, offers: 1, systems: 1 };
const SYS_EDITABLE_FIELDS = { name_ar: 1, name_en: 1, description: 1, system_features: 1, conditions: 1, availability: 1, availability_note: 1, division: 1, official_url: 1, official_url_type: 1, successor: 1, kb_category: 1, billing_group: 1, billing_confirmed: 1, fees: 1, codes: 1, procedures: 1, faqs: 1, matrices: 1, installments: 1, cross_refs: 1, source_notes: 1 };
function validNumOrNull(v) { return v == null || (typeof v === 'number' && isFinite(v) && v >= 0); }
function validateFeesArray(value) {
  if (!Array.isArray(value) || value.length > 100) return { error: 'قائمة الرسوم غير صالحة' };
  const clean = [];
  for (const f of value) {
    if (!f || typeof f !== 'object' || Array.isArray(f)) return { error: 'عنصر رسوم غير صالح' };
    if (typeof f.name !== 'string' || !f.name.trim() || f.name.length > 300) return { error: 'اسم الرسوم مطلوب' };
    const c = { name: f.name };
    ['amount_incl', 'amount_excl', 'amount'].forEach(function (k) { if (f[k] != null) c[k] = f[k]; });
    if (!validNumOrNull(c.amount_incl) || !validNumOrNull(c.amount_excl) || !validNumOrNull(c.amount)) return { error: 'مبلغ الرسوم «' + f.name + '» لازم يكون رقمًا صفر أو أكبر' };
    if (f.note != null) { if (typeof f.note !== 'string' || f.note.length > 1000) return { error: 'ملحوظة الرسوم أطول من الحد' }; c.note = f.note; }
    if (f.notes != null) { if (typeof f.notes !== 'string' || f.notes.length > 1000) return { error: 'ملحوظة الرسوم أطول من الحد' }; c.notes = f.notes; }
    if (f.reviewed_at != null) { if (typeof f.reviewed_at !== 'string' || f.reviewed_at.length > 30) return { error: 'تاريخ مراجعة الرسوم غير صالح' }; c.reviewed_at = f.reviewed_at; }
    if (f.source != null) { if (typeof f.source !== 'string' || f.source.length > 300) return { error: 'مصدر الرسوم غير صالح' }; c.source = f.source; }
    clean.push(c);
  }
  return { value: clean };
}
function validateCodesArray(value) {
  if (!Array.isArray(value) || value.length > 400) return { error: 'قائمة الأكواد غير صالحة' };
  const clean = [];
  for (const c of value) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) return { error: 'عنصر كود غير صالح' };
    if (!validCodeValue(c.code)) return { error: 'قيمة الكود غير صالحة — اكتب الكود زي ما هو في السيستم (أرقام و* و#)' };
    const svc = c.service != null ? c.service : c.desc;
    if (typeof svc !== 'string' || !svc.trim() || svc.length > 300) return { error: 'اسم خدمة الكود مطلوب' };
    const cc = { code: String(c.code).trim(), service: svc };
    if (c.category != null) { if (typeof c.category !== 'string' || c.category.length > 100) return { error: 'تصنيف الكود غير صالح' }; cc.category = c.category; }
    if (c.reviewed_at != null) { if (typeof c.reviewed_at !== 'string' || c.reviewed_at.length > 30) return { error: 'تاريخ مراجعة الكود غير صالح' }; cc.reviewed_at = c.reviewed_at; }
    clean.push(cc);
  }
  return { value: clean };
}
function validateProceduresArray(value) {
  if (!Array.isArray(value) || value.length > 80) return { error: 'قائمة الإجراءات غير صالحة' };
  const clean = [];
  for (const pr of value) {
    if (!pr || typeof pr !== 'object' || Array.isArray(pr)) return { error: 'عنصر إجراء غير صالح' };
    if (typeof pr.title !== 'string' || !pr.title.trim() || pr.title.length > 300) return { error: 'عنوان الإجراء مطلوب' };
    if (!validStringArray(pr.steps || [], 40, 2000)) return { error: 'خطوات «' + pr.title + '» لازم تكون قائمة نصوص' };
    if (!validStringArray(pr.documents || [], 40, 500)) return { error: 'مستندات «' + pr.title + '» لازم تكون قائمة نصوص' };
    const c = { title: pr.title, steps: (pr.steps || []).slice(), documents: (pr.documents || []).slice() };
    if (pr.category != null) { if (typeof pr.category !== 'string' || pr.category.length > 100) return { error: 'تصنيف الإجراء غير صالح' }; c.category = pr.category; }
    if (pr.notes != null) { if (typeof pr.notes !== 'string' || pr.notes.length > 2000) return { error: 'ملحوظات الإجراء أطول من الحد' }; c.notes = pr.notes; }
    if (pr.wiki != null) { if (typeof pr.wiki !== 'boolean' && typeof pr.wiki !== 'string') return { error: 'علامة الويكي غير صالحة' }; c.wiki = pr.wiki; }
    if (pr.reviewed_at != null) { if (typeof pr.reviewed_at !== 'string' || pr.reviewed_at.length > 30) return { error: 'تاريخ مراجعة الإجراء غير صالح' }; c.reviewed_at = pr.reviewed_at; }
    clean.push(c);
  }
  return { value: clean };
}
function validateFaqsArray(value) {
  if (!Array.isArray(value) || value.length > 80) return { error: 'قائمة الأسئلة غير صالحة' };
  const clean = [];
  for (const fq of value) {
    if (!fq || typeof fq !== 'object' || Array.isArray(fq)) return { error: 'عنصر سؤال غير صالح' };
    if (typeof fq.q !== 'string' || !fq.q.trim() || fq.q.length > 1000) return { error: 'نص السؤال مطلوب' };
    if (typeof fq.a !== 'string' || fq.a.length > 4000) return { error: 'نص الإجابة غير صالح' };
    clean.push({ q: fq.q, a: fq.a });
  }
  return { value: clean };
}
function validateInstallmentsArray(value) {
  if (!Array.isArray(value) || value.length > 40) return { error: 'قائمة التقسيط غير صالحة' };
  const NUMK = { cash_incl: 1, down20: 1, monthly12_down20: 1, down50: 1, monthly12_down50: 1, months: 1, total_excl: 1, total_incl: 1, down_payment_incl: 1, monthly_excl: 1, monthly_count: 1, monthly_incl: 1, down_payment: 1, monthly: 1, total: 1 };
  const clean = [];
  for (const x of value) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return { error: 'عنصر تقسيط غير صالح' };
    const c = {};
    for (const k of Object.keys(x)) {
      if (NUMK[k]) { if (!validNumOrNull(x[k])) return { error: 'قيمة «' + k + '» في التقسيط لازم تكون رقمًا صفر أو أكبر' }; c[k] = x[k]; }
      else if (k === 'device' || k === 'note' || k === 'source' || k === 'label') { if (typeof x[k] !== 'string' || x[k].length > 500) return { error: 'حقل «' + k + '» في التقسيط غير صالح' }; c[k] = x[k]; }
    }
    clean.push(c);
  }
  return { value: clean };
}
function validateMatrices(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'جداول الأسعار غير صالحة' };
  const clean = {};
  for (const mn of Object.keys(value)) {
    if (mn !== 'gold_home_regular_price_incl' && mn !== 'gold_home_staff50_price_incl') return { error: 'جدول «' + mn + '» غير معروف' };
    const m = value[mn];
    if (!m || typeof m !== 'object' || !m.rows_super_gb || typeof m.rows_super_gb !== 'object') return { error: 'جدول «' + mn + '» غير صالح' };
    const rows = {};
    for (const gb of Object.keys(m.rows_super_gb)) {
      if (!/^\d+$/.test(gb)) return { error: 'سعة «' + gb + '» في الجدول غير صالحة' };
      rows[gb] = {};
      for (const tier of Object.keys(m.rows_super_gb[gb])) {
        const v = m.rows_super_gb[gb][tier];
        if (v != null && !validNumOrNull(v)) return { error: 'خلية الجدول (' + gb + '/' + tier + ') لازم تكون رقمًا صفر أو أكبر' };
        if (v != null) rows[gb][tier] = v;
      }
    }
    clean[mn] = { rows_super_gb: rows };
    if (m.note != null) { if (typeof m.note !== 'string' || m.note.length > 1000) return { error: 'ملحوظة الجدول أطول من الحد' }; clean[mn].note = m.note; }
  }
  return { value: clean };
}
function validateCrossRefs(value) {
  if (!Array.isArray(value) || value.length > 40) return { error: 'قائمة الروابط غير صالحة' };
  const clean = [];
  for (const x of value) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return { error: 'عنصر رابط غير صالح' };
    if (typeof x.system !== 'string' || !x.system || x.system.length > 100) return { error: 'نظام الرابط مطلوب' };
    if (typeof x.note !== 'string' || x.note.length > 1000) return { error: 'نص الرابط غير صالح' };
    clean.push({ system: x.system, note: x.note });
  }
  return { value: clean };
}
function validateFormsArray(value) {
  if (!Array.isArray(value) || value.length > 200) return { error: 'قائمة النماذج غير صالحة' };
  const clean = [];
  for (const fm of value) {
    if (!fm || typeof fm !== 'object' || Array.isArray(fm)) return { error: 'عنصر نموذج غير صالح' };
    if (typeof fm.id !== 'string' || !fm.id || fm.id.length > 100) return { error: 'معرّف النموذج مطلوب' };
    if (typeof fm.title !== 'string' || !fm.title.trim() || fm.title.length > 300) return { error: 'عنوان النموذج مطلوب' };
    const c = Object.assign({}, fm);
    ['purpose', 'notes', 'category', 'file'].forEach(function (k) { if (c[k] != null && (typeof c[k] !== 'string' || c[k].length > 2000)) return; });
    if (c.documents != null && !validStringArray(c.documents, 40, 500)) return { error: 'مستندات النموذج لازم تكون قائمة نصوص' };
    if (c.fields != null && !validStringArray(c.fields, 60, 1000)) return { error: 'حقول النموذج لازم تكون قائمة نصوص' };
    clean.push(c);
  }
  return { value: clean };
}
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
  /* editability audit (2026-12-10) field validators */
  if (field === 'billing_group') return buildNumValue('billing', value);
  if (field === 'billing_confirmed') {
    if (typeof value !== 'boolean') return { error: 'حالة تأكيد التصنيف لازم تكون نعم/لا' };
    return { value: value };
  }
  if (field === 'kb_category') {
    if (value !== '' && !KB_CATEGORY_IDS[value]) return { error: 'فئة المعرفة غير صالحة' };
    return { value: value };
  }
  if (field === 'kb_tags') {
    if (!Array.isArray(value) || value.length > 11 || !value.every(function (x) { return KB_CATEGORY_IDS[x]; })) return { error: 'وسوم الفئات لازم تكون من الفئات المعروفة' };
    return { value: value.slice() };
  }
  if (field === 'official') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'بيانات السعر الرسمي غير صالحة' };
    const c = {};
    if (value.excl != null) { if (!validNumOrNull(value.excl)) return { error: 'السعر الرسمي قبل الضريبة لازم يكون رقمًا صفر أو أكبر' }; c.excl = value.excl; }
    if (value.incl != null) { if (!validNumOrNull(value.incl)) return { error: 'السعر الرسمي شامل الضريبة لازم يكون رقمًا صفر أو أكبر' }; c.incl = value.incl; }
    if (value.checked != null) { if (typeof value.checked !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.checked)) return { error: 'تاريخ الفحص الرسمي غير صالح' }; c.checked = value.checked; }
    if (value.note != null) { if (typeof value.note !== 'string' || value.note.length > 500) return { error: 'ملحوظة السعر الرسمي أطول من الحد' }; c.note = value.note; }
    return { value: c };
  }
  if (field === 'installments') return validateInstallmentsArray(value);
  if (field === 'fees') return validateFeesArray(value);
  if (field === 'codes') return validateCodesArray(value);
  if (field === 'procedures') return validateProceduresArray(value);
  if (field === 'faqs') return validateFaqsArray(value);
  if (field === 'matrices') return validateMatrices(value);
  if (field === 'cross_refs') return validateCrossRefs(value);
  if (field === 'successor') {
    if (typeof value !== 'string' || value.length > 100) return { error: 'النظام البديل غير صالح' };
    return { value: value };
  }
  if (field === 'official_url') {
    if (typeof value !== 'string' || value.length > 500 || (value && !/^https?:\/\//.test(value))) return { error: 'الرابط الرسمي غير صالح' };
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
      } else if (f === 'official' || f === 'installments' || f === 'kb_tags' || f === 'kb_category') {
        const b = validateFieldValue(f, value[f], null); if (b.error) return b; clean[f] = b.value;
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
  /* editability audit (2026-12-10): general content / divisions / profiles /
     synonyms / coach / KB meta / package moves */
  if (p[0] === 'gen' && p.length === 2) {
    if (p[1] === 'codes') return validateCodesArray(value);
    if (p[1] === 'fees') return validateFeesArray(value);
    if (p[1] === 'procedures') return validateProceduresArray(value);
    if (p[1] === 'forms') return validateFormsArray(value);
    return { error: 'محتوى عام غير قابل للتعديل' };
  }
  if (p[0] === 'div' && p.length === 3) {
    if (divisionIds().indexOf(p[1]) === -1) return { error: 'القسم غير موجود' };
    if (['name_ar', 'name_en', 'description', 'icon'].indexOf(p[2]) === -1) return { error: 'حقل القسم غير قابل للتعديل' };
    if (typeof value !== 'string' || value.length > 2000) return { error: 'قيمة حقل القسم غير صالحة' };
    if ((p[2] === 'name_ar') && !value.trim()) return { error: 'اسم القسم مطلوب' };
    return { value: value };
  }
  if (p[0] === 'prof' && p.length === 3) {
    const K = kb._loadKb();
    if (!((K && K.usage_profiles) || []).some(function (x) { return x.id === p[1]; })) return { error: 'ملف الاستخدام غير موجود' };
    if (p[2] === 'label' || p[2] === 'description') {
      if (typeof value !== 'string' || value.length > 500 || (p[2] === 'label' && !value.trim())) return { error: 'قيمة ملف الاستخدام غير صالحة' };
      return { value: value };
    }
    if (p[2] === 'gb_per_user_month' || p[2] === 'speed_mbps') return buildNumValue('number', value);
    return { error: 'حقل ملف الاستخدام غير قابل للتعديل' };
  }
  if (p[0] === 'syn' && p.length === 2) {
    if (!p[1] || p[1].length > 100) return { error: 'مصطلح المرادفات غير صالح' };
    if (!validStringArray(value, 20, 100)) return { error: 'المرادفات لازم تكون قائمة نصوص' };
    return { value: value.slice() };
  }
  if (p[0] === 'coach' && p.length >= 2) {
    const K = kb._loadKb();
    void K;
    if (typeof value === 'string') {
      if (value.length > 4000) return { error: 'نص المدرب أطول من الحد' };
      return { value: value };
    }
    if (validStringArray(value, 40, 2000)) return { value: value.slice() };
    return { error: 'قيمة نص المدرب غير صالحة' };
  }
  if (p[0] === 'kbmeta' && p.length === 2) {
    if (p[1] === 'vat_rate') {
      if (typeof value !== 'number' || !isFinite(value) || value < 0 || value >= 1) return { error: 'نسبة الضريبة لازم تكون رقمًا بين 0 و1 (مثال 0.14)' };
      return { value: value };
    }
    if (p[1] === 'source_note') {
      if (typeof value !== 'string' || value.length > 2000) return { error: 'نص التنبيه غير صالح' };
      return { value: value };
    }
    return { error: 'إعداد غير قابل للتعديل' };
  }
  if (p[0] === 'pkg-move' && p.length === 2) {
    if (!(await entityExists('pkg', p[1]))) return { error: 'الباقة غير موجودة' };
    if (typeof value !== 'string' || !(await entityExists('sys', value))) return { error: 'النظام المستهدف غير موجود' };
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
  if (p[0] === 'sys' && p.length === 3 && SYS_EDITABLE_FIELDS[p[2]] && (await entityExists('sys', p[1]))) {
    return validateFieldValue(p[2], value, null);
  }
  return { error: 'مفتاح غير صالح أو الحقل غير قابل للتعديل' };
}

async function oldValueFor(key, bundle) {
  const p = key.split(':');
  if (p[0] === 'text') return (bundle.text || {})[key.slice(5)] || null;
  if (p[0] === 'vis') return (p[1] === 'pkg' ? bundle.hiddenPackages : bundle.hiddenSystems).indexOf(p[2]) !== -1;
  if (p[0] === 'pkg-add' || p[0] === 'sys-add' || p[0] === 'custom') return null;
  const ex = bundle.extras || {};
  if (p[0] === 'gen') return (ex.gen || {})[p[1]] != null ? ex.gen[p[1]] : null;
  if (p[0] === 'div') return ((ex.div || {})[p[1]] || {})[p[2]] != null ? ex.div[p[1]][p[2]] : null;
  if (p[0] === 'prof') return ((ex.prof || {})[p[1]] || {})[p[2]] != null ? ex.prof[p[1]][p[2]] : null;
  if (p[0] === 'syn') return (ex.syn || {})[p[1]] != null ? ex.syn[p[1]] : null;
  if (p[0] === 'kbmeta') return (ex.kbmeta || {})[p[1]] != null ? ex.kbmeta[p[1]] : null;
  if (p[0] === 'pkg-move') return (ex.moves || {})[p[1]] != null ? ex.moves[p[1]] : null;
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
      /* Editability audit: editor-owned full arrays (no _num flag) persist
         as whole-array sys facts so structure/text edits (add/edit/delete
         rows) survive; numeric-mirror arrays (flagged) keep diffing into
         per-cell num facts exactly as before. */
      if (f === 'fees' && Array.isArray(so.fees)) {
        if (!so._numFees) { desired['sys:' + sid + ':fees'] = { value: so.fees, source_type: 'admin-manual' }; return; }
        so.fees.forEach(function (fee, i) {
          const amt = fee.amount_incl != null ? fee.amount_incl : fee.amount;
          const base = kb._baseValue('fee:' + sid + ':' + i + ':amount');
          if (amt != null && amt !== base) desired['fee:' + sid + ':' + i + ':amount'] = { value: amt, source_type: 'admin-manual' };
        });
        return;
      }
      if (f === 'codes' && Array.isArray(so.codes)) {
        if (!so._numCodes) { desired['sys:' + sid + ':codes'] = { value: so.codes, source_type: 'admin-manual' }; return; }
        so.codes.forEach(function (c, i) {
          const base = kb._baseValue('code:' + sid + ':' + i + ':value');
          if (c.code != null && c.code !== base) desired['code:' + sid + ':' + i + ':value'] = { value: c.code, source_type: 'admin-manual' };
        });
        return;
      }
      if (f === 'installments' && Array.isArray(so.installments)) {
        if (!so._numInst) { desired['sys:' + sid + ':installments'] = { value: so.installments, source_type: 'admin-manual' }; return; }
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
        if (!so._numMatrices) { desired['sys:' + sid + ':matrices'] = { value: so.matrices, source_type: 'admin-manual' }; return; }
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
  /* editability audit buckets */
  Object.keys(L.generalOverrides || {}).forEach(function (f) {
    desired['gen:' + f] = { value: L.generalOverrides[f], source_type: 'admin-manual' };
  });
  Object.keys(L.divisionOverrides || {}).forEach(function (did) {
    Object.keys(L.divisionOverrides[did] || {}).forEach(function (f) {
      desired['div:' + did + ':' + f] = { value: L.divisionOverrides[did][f], source_type: 'admin-manual' };
    });
  });
  Object.keys(L.profileOverrides || {}).forEach(function (pid) {
    Object.keys(L.profileOverrides[pid] || {}).forEach(function (f) {
      desired['prof:' + pid + ':' + f] = { value: L.profileOverrides[pid][f], source_type: 'admin-manual' };
    });
  });
  Object.keys(L.synonymOverrides || {}).forEach(function (term) {
    desired['syn:' + term] = { value: L.synonymOverrides[term], source_type: 'admin-manual' };
  });
  Object.keys(L.coachOverrides || {}).forEach(function (k) {
    desired['coach:' + k] = { value: L.coachOverrides[k], source_type: 'admin-manual' };
  });
  Object.keys(L.kbmetaOverrides || {}).forEach(function (f) {
    desired['kbmeta:' + f] = { value: L.kbmetaOverrides[f], source_type: 'admin-manual' };
  });
  Object.keys(L.pkgMoves || {}).forEach(function (pkgId) {
    desired['pkg-move:' + pkgId] = { value: L.pkgMoves[pkgId], source_type: 'admin-manual' };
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

const MANAGED_KINDS = { 'pkg-field': 1, 'sys-field': 1, 'pkg-add': 1, 'sys-add': 1, 'code-add': 1, 'fee-add': 1, 'proc-add': 1, 'custom-fields': 1, 'visibility': 1, 'gen-field': 1, 'div-field': 1, 'prof-field': 1, 'synonym': 1, 'coach-field': 1, 'kbmeta': 1, 'pkg-move': 1 };
async function applyLayer(layer, actor, opts) {
  opts = opts || {};
  const desired = layerToDesired(layer);
  /* additions validate+write first so dependent edits in the same layer
     (fields of a just-added system/package) validate against them */
  const validated = {};
  const addKeys = Object.keys(desired).filter(k => /^(sys-add|pkg-add|code-add|fee-add|proc-add):/.test(k))
    .sort((a, b) => (a.startsWith('sys-add:') ? 0 : 1) - (b.startsWith('sys-add:') ? 0 : 1));
  const bundle0 = await factstore.getBundle();
  for (const key of addKeys) {
    const v = await validateFact(key, desired[key].value);
    if (v.error) return { error: v.error, key: key };
    validated[key] = { value: v.value, source_type: desired[key].source_type };
    const want = validated[key];
    const old = await oldValueFor(key, bundle0);
    await factstore.setFact(key, {
      value: want.value, old_value: old === undefined ? null : old,
      source_type: want.source_type, why: opts.why || 'تعديل أدمن'
    }, actor);
    await audit.log(actor, 'fact_override_set', key + ' ' + fmtVal(old) + ' -> ' + fmtVal(want.value),
      { old: fmtVal(old), new: fmtVal(want.value), why: opts.why || '', source_type: want.source_type });
  }
  /* validate everything else before writing anything */
  for (const key of Object.keys(desired)) {
    if (validated[key]) continue;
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

/* ---------- Phase 4: Knowledge Manager (merged route, admin-only) -----
   /api/kb-admin -> ?action=kb-admin
   GET views: counts | facts | fact | entities | conflicts |
              review-queue | expired
   POST ops: set-fact | transition | set-validity | restore | archive |
             add-package | add-system | add-fact | resolve-conflict |
             reopen-conflict | teeg-accept | teeg-dismiss | review-draft
   Every mutation is audit-logged old→new with who/when/why; price and
   code edits require a reason; conflict resolutions require evidence.
   Provenance (source file/page/confidence) is admin-only here and
   never reaches employee projections. */
const STALE_DAYS = 180;
function metaFactsAll() {
  const d = metaDoc();
  return (d && d.metadata && d.metadata.facts) || [];
}
function registryAll() {
  const d = metaDoc();
  return (d && d.registry && d.registry.conflicts) || [];
}
function kbSystems() {
  const K = kb._loadKb();
  return (K && K.systems) || [];
}
function entityNameFor(f) {
  const systems = kbSystems();
  const sys = systems.find(function (s) { return s.id === f.system; });
  if (f.entity_type === 'package') {
    const p = sys && (sys.packages || []).concat(sys.devices || []).find(function (x) { return x.id === f.entity_id; });
    return p ? p.name : f.entity_id;
  }
  if (f.entity_type === 'fee') {
    const i = Number(String(f.entity_id).split('#')[1]);
    const fee = sys && (sys.fees || [])[i];
    return fee ? fee.name : f.entity_id;
  }
  if (f.entity_type === 'code') {
    const i = Number(String(f.entity_id).split('#')[1]);
    const c = sys && (sys.codes || [])[i];
    return c ? c.service + ' (' + c.code + ')' : f.entity_id;
  }
  if (f.entity_type === 'procedure') {
    const i = Number(String(f.entity_id).split('#')[1]);
    const pr = sys && (sys.procedures || [])[i];
    return pr ? pr.title : f.entity_id;
  }
  if (f.entity_type === 'term') {
    const i = Number(String(f.entity_id).split('#')[1]);
    const t = sys && (sys.conditions || [])[i];
    return t ? String(t).slice(0, 80) : f.entity_id;
  }
  return f.entity_id;
}
function factValueFor(f, bundle) {
  const rk = factstore.recordKeyForFact(f);
  if (f.kind === 'procedure') {
    const sys = kbSystems().find(function (s) { return s.id === f.system; });
    const i = Number(String(f.entity_id).split('#')[1]);
    const pr = sys && (sys.procedures || [])[i];
    if (!pr) return null;
    const t = bundle && bundle.text ? bundle.text['proc:' + f.system + ':' + i + ':title'] : null;
    return t && t.text != null ? t.text : pr.title;
  }
  if (f.kind === 'term') {
    const arr = kb._factEffectiveValue('sys:' + f.system + ':conditions', bundle);
    const i = Number(String(f.entity_id).split('#')[1]);
    return Array.isArray(arr) ? (arr[i] != null ? arr[i] : null) : null;
  }
  if (!rk) return null;
  if (factstore.isNumKey(rk)) {
    const v = kb._effectiveValue(rk, bundle ? bundle.num : null);
    return v === undefined ? null : v;
  }
  const v2 = kb._factEffectiveValue(rk, bundle);
  if (v2 != null) return v2;
  /* billing-system facts: the derived group is the effective value until
     Amr sets his manual classification */
  if (f.kind === 'billing-system' && kb._systemGroupKb) {
    const sys = kbSystems().find(function (s) { return s.id === f.system; });
    return sys ? kb._systemGroupKb(sys) : null;
  }
  return v2 === undefined ? null : v2;
}
function factBaseValueFor(f) {
  const rk = factstore.recordKeyForFact(f);
  if (f.kind === 'procedure' || f.kind === 'term') return factValueFor(f, null);
  if (!rk) return null;
  if (factstore.isNumKey(rk)) {
    const v = kb._baseValue(rk);
    return v === undefined ? null : v;
  }
  const v2 = kb._factBaseValue(rk);
  return v2 === undefined ? null : v2;
}
function conflictGroupOf(c) {
  if (c.id.indexOf('gold-staff-') === 0) return 'gold-staff';
  if (c.id.indexOf('billing-') === 0) return 'billing';
  return 'bss';
}
function effectiveConflicts(records) {
  const res = factstore.conflictResolutions(records);
  return registryAll().map(function (c) {
    const r = res[c.id];
    const out = Object.assign({}, c);
    out.group = conflictGroupOf(c);
    if (r) {
      out.status = r.status;
      if (r.status === 'resolved') {
        out.adopted = r.adopted != null ? r.adopted : c.adopted;
        out.resolution = r.resolution != null ? r.resolution : c.resolution;
        out.resolved_by = r.resolved_by || r.updated_by;
        out.resolved_at = r.resolved_at || r.updated_at;
        out.evidence = r.evidence || null;
        out.chosen = r.chosen || null;
      }
    }
    return out;
  });
}
function conflictScope(c) {
  if (c.group === 'billing') return 'billing';
  if (c.group === 'gold-staff') return 'staff';
  const m = { 'conflict-04': 'installment', 'conflict-05': 'code', 'conflict-06': 'price', 'conflict-07': 'term', 'conflict-08': 'term', 'conflict-09': 'term', 'conflict-10': 'price', 'conflict-12': 'price', 'conflict-13': 'price', 'conflict-15': 'code', 'conflict-16': 'code', 'conflict-17': 'term', 'conflict-18': 'price', 'conflict-19': 'term', 'conflict-20': 'installment' };
  return m[c.id] || 'price';
}
function conflictFactKeys(c) {
  const scope = conflictScope(c);
  const pkgs = (c.affected && c.affected.packages) || [];
  const sysIds = (c.affected && c.affected.systems) || [];
  const keys = [];
  if (scope === 'billing') pkgs.forEach(function (pid) { keys.push('pkg:' + pid + ':billing_group'); });
  else if (scope === 'staff') pkgs.forEach(function (pid) { keys.push('pkg:' + pid + ':staff50_price_incl'); });
  else if (scope === 'installment') pkgs.forEach(function (pid) { keys.push('pkg:' + pid + ':installments'); });
  else if (scope === 'code') {
    if (c.id === 'conflict-05') keys.push('code:we-nitro:*990*21#:code');
    pkgs.forEach(function (pid) { keys.push('pkg:' + pid + ':price'); });
  } else if (scope === 'term') {
    pkgs.forEach(function (pid) { keys.push('pkg:' + pid + ':quota'); keys.push('pkg:' + pid + ':price'); });
    sysIds.forEach(function (sid) { keys.push('sys:' + sid + ':quota'); });
  } else pkgs.forEach(function (pid) { keys.push('pkg:' + pid + ':price'); });
  return keys;
}
function conflictedFactMap(records) {
  const map = {};
  effectiveConflicts(records).forEach(function (c) {
    if (c.status === 'resolved') return;
    conflictFactKeys(c).forEach(function (k) { map[k] = (map[k] || []).concat(c.id); });
  });
  return map;
}
function isStaleFact(f, today) {
  if (!f.last_reviewed) return true;
  const ms = Date.parse(today) - Date.parse(f.last_reviewed);
  return isFinite(ms) && ms > STALE_DAYS * 86400000;
}
function buildFactRow(f, ctx) {
  const rk = factstore.recordKeyForFact(f);
  const lc = factstore.factLifecycle(f.fact_key, rk, ctx.records, f, ctx.today);
  const rec = rk ? ctx.records[rk] : null;
  const metaRec = ctx.records['meta:' + f.fact_key];
  const sys = ctx.sysById[f.system];
  return {
    fact_key: f.fact_key, kind: f.kind, entity_type: f.entity_type, entity_id: f.entity_id,
    entity_name: entityNameFor(f), system_id: f.system, system_name: sys ? sys.name_ar : f.system,
    division: sys ? sys.division : null, kb_category: f.kb_category || (sys ? sys.kb_category : null), kb_tags: f.kb_tags || [], field: f.field, record_key: rk,
    value: factValueFor(f, ctx.bundle), base_value: factBaseValueFor(f),
    status: lc.status, state: lc.state, valid_from: lc.valid_from, valid_to: lc.valid_to,
    fact_type: f.fact_type, source_type: rec ? rec.source_type : f.source_type,
    confidence: f.confidence, last_reviewed: f.last_reviewed,
    stale: isStaleFact(f, ctx.today), low_confidence: (f.confidence != null && f.confidence < 0.75),
    confirmation_status: (ctx.conflicted[f.fact_key] && ctx.conflicted[f.fact_key].length) ? 'conflicted' : (f.confirmation_status || 'audited'),
    conflict_scope: (ctx.conflicted[f.fact_key] && ctx.conflicted[f.fact_key].length) ? conflictScope({ id: ctx.conflicted[f.fact_key][0], group: conflictGroupOf({ id: ctx.conflicted[f.fact_key][0] }) }) : null,
    conflicted: !!(ctx.conflicted[f.fact_key] && ctx.conflicted[f.fact_key].length),
    conflict_ids: ctx.conflicted[f.fact_key] || [],
    has_override: !!rec, admin_set: lc.admin_set,
    history_count: (rec && rec.history ? rec.history.length : 0) + (metaRec && metaRec.history ? metaRec.history.length : 0),
    updated_at: rec ? rec.updated_at : (metaRec ? metaRec.updated_at : null),
    updated_by: rec ? rec.updated_by : (metaRec ? metaRec.updated_by : null)
  };
}
async function kbAdminContext() {
  const records = await factstore.getAllRecords();
  const bundle = await factstore.getBundle();
  const sysById = {};
  kbSystems().forEach(function (s) { sysById[s.id] = s; });
  return {
    records: records, bundle: bundle, today: factstore.todayCairo(),
    sysById: sysById, conflicted: conflictedFactMap(records)
  };
}
function missingPricePackages(ctx) {
  const out = [];
  kbSystems().forEach(function (s) {
    (s.packages || []).concat(s.devices || []).forEach(function (p) {
      if (kb._priceOf(p) == null) out.push({ pkg_id: p.id, name: p.name, system_id: s.id, system_name: s.name_ar, division: s.division });
    });
  });
  return out;
}
async function sweepAndAudit() {
  const swept = await factstore.sweepExpired('system');
  for (const k of swept) {
    await audit.log('system', 'fact_expire', k, { fact_key: k.replace(/^meta:/, ''), why: 'انتهاء صلاحية تلقائي' });
  }
  if (swept.length) { try { await kb.refreshFactOverrides(true); } catch (e) {} }
  return swept;
}
async function writeMeta(factKey, patch, actor, why) {
  const records = await factstore.getAllRecords();
  const prev = records['meta:' + factKey];
  const prevVal = prev && prev.value ? prev.value : {};
  const merged = {
    approval_status: patch.approval_status != null ? patch.approval_status : (prevVal.approval_status || null),
    valid_from: patch.valid_from !== undefined ? patch.valid_from : (prevVal.valid_from || null),
    valid_to: patch.valid_to !== undefined ? patch.valid_to : (prevVal.valid_to || null)
  };
  return factstore.setFact('meta:' + factKey, {
    value: merged, old_value: clone(prevVal), approval_status: 'Published', why: why || ''
  }, actor);
}
function factByKey(factKey) {
  return metaFactsAll().find(function (f) { return f.fact_key === factKey; }) || null;
}
const WHY_REQUIRED_KINDS = { price: 1, code: 1, fee: 1 };

async function kbAdminHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (await denyUnlessAuthed(req, res, 'admin')) return;
  const auth = requireAuth(req, 'admin');
  kb._loadKb();
  if (req.method === 'GET') {
    if (await rl(req, res, 'kb-admin-read', 120)) return;
    try {
      await sweepAndAudit();
      const ctx = await kbAdminContext();
      const q = req.query || {};
      const view = String(q.view || 'counts');
      const facts = metaFactsAll();
      if (view === 'counts') {
        const rows = facts.map(function (f) { return buildFactRow(f, ctx); });
        const byStatus = {}, byState = {}, byKind = {};
        rows.forEach(function (r) {
          byStatus[r.status] = (byStatus[r.status] || 0) + 1;
          byState[r.state] = (byState[r.state] || 0) + 1;
          byKind[r.kind] = (byKind[r.kind] || 0) + 1;
        });
        const conflicts = effectiveConflicts(ctx.records);
        const docCounts = await docstore.candidateCounts();
        const teeg = kb._listTeegDiffs(factstore.teegDismissals(ctx.records));
        const drafts = rows.filter(function (r) { return r.state === 'withdrawn'; });
        res.status(200).json({
          ok: true, kb_version: await factstore.kbVersion(), today: ctx.today,
          counts: {
            facts_total: rows.length, by_status: byStatus, by_state: byState, by_kind: byKind,
            stale: rows.filter(function (r) { return r.stale; }).length,
            low_confidence: rows.filter(function (r) { return r.low_confidence; }).length,
            conflicted: rows.filter(function (r) { return r.conflicted; }).length,
            by_confirmation: rows.reduce(function (a, r) { a[r.confirmation_status || 'audited'] = (a[r.confirmation_status || 'audited'] || 0) + 1; return a; }, {}),
            by_category: rows.reduce(function (a, r) { var c = r.kb_category || 'systems'; a[c] = (a[c] || 0) + 1; return a; }, {}),
            overridden: rows.filter(function (r) { return r.has_override; }).length,
            missing_price: missingPricePackages(ctx).length,
            conflicts_open: conflicts.filter(function (c) { return c.status !== 'resolved'; }).length,
            conflicts_resolved: conflicts.filter(function (c) { return c.status === 'resolved'; }).length,
            queue: { docs_pending: docCounts.pending || 0, teeg: teeg.length, drafts: drafts.length }
          }
        });
        return;
      }
      if (view === 'facts') {
        let rows = facts.map(function (f) { return buildFactRow(f, ctx); });
        /* override records that are not metadata facts (admin facts) */
        const knownRk = {};
        facts.forEach(function (f) { const rk = factstore.recordKeyForFact(f); if (rk) knownRk[rk] = 1; });
        Object.keys(ctx.records).forEach(function (k) {
          const r = ctx.records[k];
          if (!r || knownRk[k]) return;
          if (k.indexOf('meta:') === 0 || k.indexOf('conflict:') === 0 || k.indexOf('teeg:') === 0 || k.indexOf('text:') === 0) return;
          const lc = factstore.factLifecycle(k, k, ctx.records, null, ctx.today);
          rows.push({
            fact_key: k, kind: 'admin-fact', entity_type: factstore.kindOf(k), entity_id: k.split(':')[1] || k,
            entity_name: k, system_id: null, system_name: null, division: null, field: k.split(':')[2] || null,
            record_key: k, value: r.value, base_value: null, status: lc.status, state: lc.state,
            valid_from: lc.valid_from, valid_to: lc.valid_to, fact_type: 'current',
            source_type: r.source_type, confidence: null, last_reviewed: String(r.updated_at || '').slice(0, 10),
            stale: false, low_confidence: false, conflicted: false, conflict_ids: [],
            has_override: true, admin_set: true, history_count: (r.history || []).length,
            updated_at: r.updated_at, updated_by: r.updated_by
          });
        });
        const totalAll = rows.length;
        if (q.q) {
          const t = String(q.q).toLowerCase();
          rows = rows.filter(function (r) {
            return (r.fact_key + ' ' + r.entity_name + ' ' + (r.system_name || '') + ' ' + String(r.value == null ? '' : r.value)).toLowerCase().indexOf(t) !== -1;
          });
        }
        if (q.status) rows = rows.filter(function (r) { return r.status === q.status; });
        if (q.state) rows = rows.filter(function (r) { return r.state === q.state; });
        if (q.kind) rows = rows.filter(function (r) { return r.kind === q.kind; });
        if (q.division) rows = rows.filter(function (r) { return r.division === q.division; });
        if (q.category) rows = rows.filter(function (r) { return r.kb_category === q.category; });
        if (q.confirmation) rows = rows.filter(function (r) { return r.confirmation_status === q.confirmation; });
        if (q.source) rows = rows.filter(function (r) { return r.source_type === q.source; });
        if (q.flag === 'stale') rows = rows.filter(function (r) { return r.stale; });
        if (q.flag === 'conflicted') rows = rows.filter(function (r) { return r.conflicted; });
        if (q.flag === 'low_confidence') rows = rows.filter(function (r) { return r.low_confidence; });
        if (q.flag === 'overridden') rows = rows.filter(function (r) { return r.has_override; });
        if (q.flag === 'expired') rows = rows.filter(function (r) { return r.state !== 'current'; });
        rows.sort(function (a, b) { return String(a.fact_key).localeCompare(String(b.fact_key)); });
        const limit = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 200);
        const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
        const out = { ok: true, total: rows.length, total_all: totalAll, facts: rows.slice(offset, offset + limit), kb_version: await factstore.kbVersion() };
        if (q.flag === 'missing_price') out.missing_price = missingPricePackages(ctx);
        res.status(200).json(out);
        return;
      }
      if (view === 'fact') {
        const key = String(q.key || '');
        const f = factByKey(key);
        const recKey = f ? factstore.recordKeyForFact(f) : (ctx.records[key] ? key : null);
        if (!f && !recKey) { res.status(404).json({ ok: false, reason: 'not_found', error: 'الحقيقة غير موجودة' }); return; }
        const row = f ? buildFactRow(f, ctx) : null;
        const rec = recKey ? ctx.records[recKey] : null;
        const metaRec = ctx.records['meta:' + key];
        const timeline = [];
        if (rec) (rec.history || []).forEach(function (h, i) {
          timeline.push({ source: 'value', index: i, at: h.at, by: h.by, old: h.old_value, new: h.value, why: h.why, status: h.status, kb_version: h.kb_version });
        });
        if (metaRec) (metaRec.history || []).forEach(function (h, i) {
          timeline.push({ source: 'meta', index: i, at: h.at, by: h.by, old: h.old_value, new: h.value, why: h.why, status: h.value && h.value.approval_status, kb_version: h.kb_version });
        });
        timeline.sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
        const lc = factstore.factLifecycle(key, recKey, ctx.records, f, ctx.today);
        const allowed = factstore.TRANSITIONS[lc.status] || [];
        const siblings = f ? facts.filter(function (x) { return x.entity_id === f.entity_id && x.fact_key !== f.fact_key; }).map(function (x) { return buildFactRow(x, ctx); }) : [];
        const related = effectiveConflicts(ctx.records).filter(function (c) {
          return ((c.affected && c.affected.packages) || []).indexOf(f ? f.entity_id : '') !== -1;
        });
        res.status(200).json({
          ok: true, fact: row, record_key: recKey,
          record: rec || null, meta_record: metaRec || null,
          base_fact: f || null, lifecycle: lc, allowed_transitions: allowed,
          timeline: timeline, siblings: siblings, related_conflicts: related,
          provenance: rec ? rec.provenance : null,
          kb_version: await factstore.kbVersion()
        });
        return;
      }
      if (view === 'entities') {
        const systems = kbSystems().map(function (s) {
          const sFacts = facts.filter(function (f) { return f.system === s.id; });
          const states = {};
          sFacts.forEach(function (f) {
            const lc = factstore.factLifecycle(f.fact_key, factstore.recordKeyForFact(f), ctx.records, f, ctx.today);
            states[lc.state] = (states[lc.state] || 0) + 1;
          });
          return {
            id: s.id, name_ar: s.name_ar, name_en: s.name_en || '', division: s.division,
            packages: (s.packages || []).length, devices: (s.devices || []).length,
            codes: (s.codes || []).length, fees: (s.fees || []).length, procedures: (s.procedures || []).length,
            facts: sFacts.length, states: states, hidden: !!s._hidden
          };
        });
        let pkgs = [];
        kbSystems().forEach(function (s) {
          (s.packages || []).concat(s.devices || []).forEach(function (p) {
            const pf = facts.find(function (f) { return f.kind === 'price' && f.entity_id === p.id; });
            const lc = pf ? factstore.factLifecycle(pf.fact_key, factstore.recordKeyForFact(pf), ctx.records, pf, ctx.today) : { state: 'current', status: 'Published' };
            pkgs.push({
              id: p.id, name: p.name, system_id: s.id, system_name: s.name_ar, division: s.division,
              price: kb._priceOf(p), state: lc.state, status: lc.status,
              conflicted: !!(ctx.conflicted['pkg:' + p.id + ':price'] || ctx.conflicted['pkg:' + p.id + ':billing_group'])
            });
          });
        });
        if (q.q) {
          const t = String(q.q).toLowerCase();
          pkgs = pkgs.filter(function (p) { return (p.name + ' ' + p.id + ' ' + p.system_name).toLowerCase().indexOf(t) !== -1; });
        }
        if (q.division) pkgs = pkgs.filter(function (p) { return p.division === q.division; });
        if (q.state) pkgs = pkgs.filter(function (p) { return p.state === q.state; });
        const limit = Math.min(Math.max(parseInt(q.limit, 10) || 100, 1), 300);
        res.status(200).json({ ok: true, systems: systems, packages: pkgs.slice(0, limit), packages_total: pkgs.length, kb_version: await factstore.kbVersion() });
        return;
      }
      if (view === 'conflicts') {
        const all = effectiveConflicts(ctx.records);
        const groups = [
          { id: 'gold-staff', label: 'أسعار موظفي WE Gold (خصم 50%)' },
          { id: 'billing', label: 'تصنيف فوترة غير مؤكد' },
          { id: 'bss', label: 'تعارضات بيانات تحتاج BSS' }
        ].map(function (g) {
          const items = all.filter(function (c) { return c.group === g.id && !c.duplicate_of; });
          return {
            id: g.id, label: g.label,
            open: items.filter(function (c) { return c.status !== 'resolved'; }).length,
            resolved: items.filter(function (c) { return c.status === 'resolved'; }).length,
            items: q.status === 'resolved' ? items.filter(function (c) { return c.status === 'resolved'; })
              : q.status === 'open' ? items.filter(function (c) { return c.status !== 'resolved'; }) : items
          };
        });
        res.status(200).json({ ok: true, groups: groups, kb_version: await factstore.kbVersion() });
        return;
      }
      if (view === 'review-queue') {
        const docCounts = await docstore.candidateCounts();
        const pending = await docstore.listCandidates({ status: 'Pending Review', limit: 50, offset: 0 });
        const teeg = kb._listTeegDiffs(factstore.teegDismissals(ctx.records));
        const drafts = facts.map(function (f) { return buildFactRow(f, ctx); }).filter(function (r) { return r.state === 'withdrawn'; });
        Object.keys(ctx.records).forEach(function (k) {
          const r = ctx.records[k];
          if (!r || ['Draft', 'Pending Review', 'Verified'].indexOf(r.approval_status) === -1) return;
          if (k.indexOf('meta:') === 0) return;
          drafts.push({
            fact_key: k, kind: 'admin-fact', entity_name: k, value: r.value, status: r.approval_status,
            state: 'withdrawn', record_key: k, updated_at: r.updated_at, updated_by: r.updated_by, has_override: true
          });
        });
        res.status(200).json({
          ok: true,
          counts: { docs_pending: docCounts.pending || 0, teeg: teeg.length, drafts: drafts.length, total: (docCounts.pending || 0) + teeg.length + drafts.length },
          docs: { counts: docCounts, pending: pending.items, pending_total: pending.total },
          teeg: teeg, drafts: drafts,
          kb_version: await factstore.kbVersion()
        });
        return;
      }
      if (view === 'expired') {
        const rows = facts.map(function (f) { return buildFactRow(f, ctx); }).filter(function (r) { return r.state !== 'current'; });
        res.status(200).json({ ok: true, facts: rows, total: rows.length, today: ctx.today, kb_version: await factstore.kbVersion() });
        return;
      }
      res.status(400).json({ ok: false, reason: 'bad_view', error: 'عرض غير معروف' });
      return;
    } catch (e) {
      res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر تحميل إدارة المعرفة' });
      return;
    }
  }
  if (req.method !== 'POST') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  if (await rl(req, res, 'kb-admin-write', 120)) return;
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch (e) { res.status(400).json({ ok: false, reason: 'bad_json' }); return; } }
  body = body || {};
  if (JSON.stringify(body).length > MAX_BODY) { res.status(413).json({ ok: false, reason: 'too_large', error: 'حجم الطلب أكبر من الحد المسموح' }); return; }
  const op = String(body.op || '');
  const why = String(body.why || '').trim();
  try {
    await sweepAndAudit();
    const ctx = await kbAdminContext();
    async function done(payload) {
      try { await kb.refreshFactOverrides(true); } catch (e) {}
      res.status(200).json(Object.assign({ ok: true, kb_version: await factstore.kbVersion() }, payload || {}));
    }
    function bad(reason, error, code) { res.status(code || 400).json({ ok: false, reason: reason, error: error }); }

    if (op === 'set-fact') {
      const key = String(body.fact_key || '');
      const f = factByKey(key);
      const recKey = f ? factstore.recordKeyForFact(f) : (body.record_key || null);
      if (!f && !recKey) return bad('not_found', 'الحقيقة غير موجودة');
      const kind = f ? f.kind : 'admin-fact';
      if (WHY_REQUIRED_KINDS[kind] && !why) return bad('why_required', 'سبب التعديل مطلوب لتعديل الأسعار والأكواد والرسوم — اكتب مصدر الرقم الصحيح');
      if (body.valid_from !== undefined && body.valid_from !== null && !factstore.dateOk(body.valid_from)) return bad('bad_date', 'تاريخ البدء غير صالح');
      if (body.valid_to !== undefined && body.valid_to !== null && !factstore.dateOk(body.valid_to)) return bad('bad_date', 'تاريخ الانتهاء غير صالح');
      if (body.valid_from && body.valid_to && body.valid_from > body.valid_to) return bad('bad_date', 'تاريخ البدء بعد تاريخ الانتهاء');
      const publish = body.mode !== 'draft';
      let out;
      if (f && f.kind === 'term') {
        const i = Number(String(f.entity_id).split('#')[1]);
        const arr = kb._factEffectiveValue('sys:' + f.system + ':conditions', ctx.bundle);
        const next = Array.isArray(arr) ? arr.slice() : [];
        const txt = String(body.value == null ? '' : body.value).trim();
        if (!txt) return bad('bad_value', 'نص الشرط مطلوب');
        if (i >= next.length) return bad('bad_index', 'الشرط غير موجود');
        next[i] = txt.slice(0, 500);
        const v = await validateFact('sys:' + f.system + ':conditions', next);
        if (v.error) return bad('bad_value', v.error);
        const old = await oldValueFor('sys:' + f.system + ':conditions', ctx.bundle);
        out = await factstore.setFact('sys:' + f.system + ':conditions', {
          value: v.value, old_value: old === undefined ? null : old, source_type: body.source_type || 'admin-manual',
          why: why || 'تعديل شرط من إدارة المعرفة', approval_status: publish ? 'Published' : 'Draft',
          valid_from: body.valid_from, valid_to: body.valid_to
        }, auth.role);
        await audit.log(auth.role, 'fact_override_set', key + ' ' + fmtVal(arr[i]) + ' -> ' + fmtVal(txt), { old: fmtVal(arr[i]), new: fmtVal(txt), why: why, fact_key: key, kb_version: out.kb_version });
      } else if (f && f.kind === 'procedure') {
        const i = Number(String(f.entity_id).split('#')[1]);
        const title = String(body.value == null ? '' : body.value).trim();
        if (!title) return bad('bad_value', 'عنوان الإجراء مطلوب');
        const tk = 'text:proc:' + f.system + ':' + i + ':title';
        const v = await validateFact(tk, { text: title });
        if (v.error) return bad('bad_value', v.error);
        const oldT = factValueFor(f, ctx.bundle);
        out = await factstore.setFact(tk, {
          value: v.value, old_value: { text: oldT }, source_type: body.source_type || 'admin-manual',
          why: why || 'تعديل إجراء من إدارة المعرفة', approval_status: publish ? 'Published' : 'Draft',
          valid_from: body.valid_from, valid_to: body.valid_to
        }, auth.role);
        await audit.log(auth.role, 'fact_override_set', key + ' ' + fmtVal(oldT) + ' -> ' + fmtVal(title), { old: fmtVal(oldT), new: fmtVal(title), why: why, fact_key: key, kb_version: out.kb_version });
      } else {
        if (!recKey) return bad('not_editable', 'الحقيقة دي بتتعدل من مكانها الأصلي');
        const v = await validateFact(recKey, body.value);
        if (v.error) return bad('bad_value', v.error);
        const old = await oldValueFor(recKey, ctx.bundle);
        out = await factstore.setFact(recKey, {
          value: v.value, old_value: old === undefined ? null : old,
          source_type: body.source_type || 'admin-manual', source_ref: body.source_ref,
          why: why || 'تعديل من إدارة المعرفة', approval_status: publish ? 'Published' : 'Draft',
          valid_from: body.valid_from, valid_to: body.valid_to
        }, auth.role);
        await audit.log(auth.role, 'fact_override_set', recKey + ' ' + fmtVal(old) + ' -> ' + fmtVal(v.value),
          { old: fmtVal(old), new: fmtVal(v.value), why: why, fact_key: key, kb_version: out.kb_version, source_type: body.source_type || 'admin-manual' });
        /* Manual billing classification (Amr, 2026-12-10): setting a
           system's billing type by hand IS the confirmation. */
        const _bp = recKey.split(':');
        if (publish && _bp[0] === 'sys' && _bp[2] === 'billing_group') {
          const ck = 'sys:' + _bp[1] + ':billing_confirmed';
          const cold = await oldValueFor(ck, ctx.bundle);
          const cout = await factstore.setFact(ck, {
            value: true, old_value: cold === undefined ? null : cold,
            source_type: 'admin-manual', why: 'تأكيد تصنيف الفوترة يدويًا — عمرو', approval_status: 'Published'
          }, auth.role);
          await audit.log(auth.role, 'fact_override_set', ck + ' ' + fmtVal(cold) + ' -> true',
            { old: fmtVal(cold), new: 'true', why: 'تأكيد تصنيف الفوترة يدويًا — عمرو', kb_version: cout.kb_version, source_type: 'admin-manual' });
          out = cout;
        }
      }
      if (publish && f) {
        /* a published edit must not stay blocked by an older meta state */
        const lc = factstore.factLifecycle(key, recKey, ctx.records, f, ctx.today);
        if (lc.admin_set && lc.status !== 'Published') await writeMeta(key, { approval_status: 'Published' }, auth.role, why || 'نشر تعديل إدارة المعرفة');
        if (body.valid_from !== undefined || body.valid_to !== undefined) {
          await writeMeta(key, { valid_from: body.valid_from || null, valid_to: body.valid_to || null }, auth.role, why || 'تحديد صلاحية');
        }
      }
      const ctx2 = await kbAdminContext();
      return done({ fact: f ? buildFactRow(f, ctx2) : null, record: out.record });
    }

    if (op === 'transition') {
      const key = String(body.fact_key || '');
      const to = String(body.to_status || '');
      const f = factByKey(key);
      const recKey = f ? factstore.recordKeyForFact(f) : (ctx.records[key] ? key : null);
      if (!f && !recKey) return bad('not_found', 'الحقيقة غير موجودة');
      if (factstore.STATUSES.indexOf(to) === -1) return bad('bad_status', 'حالة الاعتماد غير صالحة');
      const lc = factstore.factLifecycle(key, recKey, ctx.records, f, ctx.today);
      if (body.publish_direct) {
        if (to !== 'Published') return bad('bad_transition', 'النشر المباشر بيروح لحالة «منشور» بس');
        if (!why) return bad('why_required', 'النشر المباشر محتاج سبب مكتوب');
        let out;
        if (recKey && ctx.records[recKey]) {
          const prev = ctx.records[recKey];
          out = await factstore.setFact(recKey, { value: prev.value, old_value: prev.value, approval_status: 'Published', why: 'نشر مباشر: ' + why }, auth.role);
        }
        if (f) out = await writeMeta(key, { approval_status: 'Published' }, auth.role, 'نشر مباشر: ' + why);
        await audit.log(auth.role, 'fact_publish_direct', key + ' ' + lc.status + ' -> Published', { fact_key: key, why: why, kb_version: out.kb_version });
        const ctx2 = await kbAdminContext();
        return done({ fact: f ? buildFactRow(f, ctx2) : null, from: lc.status, to_status: 'Published' });
      }
      const allowed = factstore.TRANSITIONS[lc.status] || [];
      if (allowed.indexOf(to) === -1) return bad('bad_transition', 'انتقال حالة غير مسموح: ' + lc.status + ' → ' + to + ' (المسموح: ' + allowed.join('، ') + ')');
      let out;
      if (recKey && ctx.records[recKey]) {
        out = await factstore.transitionFact(recKey, to, auth.role, why || ('حالة الاعتماد: ' + lc.status + ' → ' + to));
        if (out.error) return bad(out.error, 'انتقال حالة غير مسموح');
      }
      if (f) out = await writeMeta(key, { approval_status: to }, auth.role, why || ('حالة الاعتماد: ' + lc.status + ' → ' + to));
      await audit.log(auth.role, 'fact_transition', key + ' ' + lc.status + ' -> ' + to, { fact_key: key, why: why, kb_version: out.kb_version });
      const ctx2 = await kbAdminContext();
      return done({ fact: f ? buildFactRow(f, ctx2) : null, from: lc.status, to_status: to });
    }

    if (op === 'set-validity') {
      const key = String(body.fact_key || '');
      const f = factByKey(key);
      const recKey = f ? factstore.recordKeyForFact(f) : (ctx.records[key] ? key : null);
      if (!f && !recKey) return bad('not_found', 'الحقيقة غير موجودة');
      const vf = body.valid_from || null, vt = body.valid_to || null;
      if (vf && !factstore.dateOk(vf)) return bad('bad_date', 'تاريخ البدء غير صالح');
      if (vt && !factstore.dateOk(vt)) return bad('bad_date', 'تاريخ الانتهاء غير صالح');
      if (vf && vt && vf > vt) return bad('bad_date', 'تاريخ البدء بعد تاريخ الانتهاء');
      let out;
      if (recKey && ctx.records[recKey]) {
        const prev = ctx.records[recKey];
        out = await factstore.setFact(recKey, { value: prev.value, old_value: prev.value, approval_status: prev.approval_status, valid_from: vf, valid_to: vt, why: why || 'تحديد صلاحية' }, auth.role);
      }
      if (f) out = await writeMeta(key, { valid_from: vf, valid_to: vt }, auth.role, why || 'تحديد صلاحية');
      await audit.log(auth.role, 'fact_validity', key + ' [' + (vf || '—') + ' .. ' + (vt || '—') + ']', { fact_key: key, why: why, kb_version: out.kb_version });
      const ctx2 = await kbAdminContext();
      return done({ fact: f ? buildFactRow(f, ctx2) : null });
    }

    if (op === 'restore') {
      const key = String(body.fact_key || '');
      const f = factByKey(key);
      const recKey = f ? factstore.recordKeyForFact(f) : (ctx.records[key] ? key : null);
      const source = String(body.source || 'value');
      const idx = Number(body.history_index);
      let out;
      if (source === 'meta') {
        const metaRec = ctx.records['meta:' + key];
        if (!metaRec || !Array.isArray(metaRec.history) || !Number.isInteger(idx) || idx < 0 || idx >= metaRec.history.length) return bad('bad_history_index', 'رقم النسخة غير صالح');
        const target = metaRec.history[idx].value || {};
        out = await writeMeta(key, {
          approval_status: target.approval_status || null,
          valid_from: target.valid_from || null, valid_to: target.valid_to || null
        }, auth.role, why || ('استعادة حالة سابقة #' + idx));
      } else {
        if (!recKey) return bad('not_found', 'الحقيقة غير موجودة');
        out = await factstore.restoreFact(recKey, idx, auth.role);
        if (out.error) return bad(out.error, 'تعذر الاستعادة — راجع رقم النسخة');
      }
      await audit.log(auth.role, 'fact_restore', key + ' ' + source + ' #' + idx, { fact_key: key, why: why, kb_version: out.kb_version });
      const ctx2 = await kbAdminContext();
      return done({ fact: f ? buildFactRow(f, ctx2) : null, record: out.record });
    }

    if (op === 'archive') {
      const key = String(body.fact_key || '');
      const f = factByKey(key);
      const recKey = f ? factstore.recordKeyForFact(f) : (ctx.records[key] ? key : null);
      if (!f && !recKey) return bad('not_found', 'الحقيقة غير موجودة');
      let out = null;
      if (recKey && ctx.records[recKey]) out = await factstore.archiveFact(recKey, auth.role, why || 'أرشفة من إدارة المعرفة');
      if (f) out = await writeMeta(key, { approval_status: 'Archived' }, auth.role, why || 'أرشفة من إدارة المعرفة');
      await audit.log(auth.role, 'fact_override_archive', key, { fact_key: key, why: why, kb_version: out && out.kb_version });
      const ctx2 = await kbAdminContext();
      return done({ fact: f ? buildFactRow(f, ctx2) : null });
    }

    if (op === 'add-package' || op === 'add-system' || op === 'add-fact') {
      const publish = !!body.publish;
      if (publish && !why) return bad('why_required', 'النشر المباشر محتاج سبب مكتوب');
      const status = publish ? 'Published' : 'Draft';
      let key, value;
      if (op === 'add-package') {
        const sysId = String(body.system_id || '');
        const pkg = body.package || {};
        const id = 'adm-pkg-' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
        key = 'pkg-add:' + sysId + ':' + id;
        value = Object.assign({}, pkg, { id: id });
      } else if (op === 'add-system') {
        const sys = body.system || {};
        const id = 'adm-sys-' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
        key = 'sys-add:' + id;
        value = Object.assign({}, sys, { id: id });
      } else {
        const kind = String(body.kind || '');
        const sysId = String(body.system_id || '');
        const id = 'adm-' + kind + '-' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
        if (kind === 'code') key = 'code-add:' + sysId + ':' + id;
        else if (kind === 'fee') key = 'fee-add:' + sysId + ':' + id;
        else if (kind === 'procedure') key = 'proc-add:' + sysId + ':' + id;
        else return bad('bad_kind', 'نوع الحقيقة غير صالح');
        value = Object.assign({}, body.value || {}, { id: id });
      }
      const v = await validateFact(key, value);
      if (v.error) return bad('bad_value', v.error);
      const out = await factstore.setFact(key, {
        value: v.value, old_value: null, source_type: body.source_type || 'admin-manual',
        why: why || 'إضافة من إدارة المعرفة', approval_status: status,
        valid_from: body.valid_from || null, valid_to: body.valid_to || null
      }, auth.role);
      await audit.log(auth.role, publish ? 'fact_publish_direct' : 'fact_override_set', key + ' -> ' + status,
        { fact_key: key, why: why, kb_version: out.kb_version, source_type: body.source_type || 'admin-manual' });
      return done({ key: key, record: out.record, status: status });
    }

    if (op === 'resolve-conflict') {
      const cid = String(body.conflict_id || '');
      const evidence = String(body.evidence || '').trim();
      if (!evidence) return bad('evidence_required', 'دليل الحسم مطلوب — اكتب مصدر الرقم الصحيح (BSS/السيستم الحي)');
      const conflicts = effectiveConflicts(ctx.records);
      const c = conflicts.find(function (x) { return x.id === cid; });
      if (!c) return bad('not_found', 'التعارض غير موجود');
      if (c.status === 'resolved') return bad('already_resolved', 'التعارض ده محسوم خلاص — افتحه تاني لو عايز تغير الحسم', 409);
      const choice = body.choice || {};
      const writes = [];
      let adopted = choice.adopted != null ? String(choice.adopted).slice(0, 300) : null;
      let resolution = choice.resolution != null ? String(choice.resolution).slice(0, 1000) : null;
      if (c.group === 'gold-staff') {
        let V;
        if (choice.mode === 'field') V = c.values.package_field;
        else if (choice.mode === 'matrix') V = c.values.matrix_cell;
        else {
          const built = buildNumValue('number', choice.value);
          if (built.error) return bad('bad_value', 'قيمة BSS: ' + built.error);
          V = built.value;
        }
        const tier = cid.replace('gold-staff-', '');
        for (const pid of (c.affected.packages || [])) {
          const rk = 'pkg:' + pid + ':staff50_price_incl';
          const old = await oldValueFor(rk, ctx.bundle);
          const out = await factstore.setFact(rk, {
            value: V, old_value: old === undefined ? null : old, source_type: 'bss',
            why: 'حسم تعارض ' + cid + ': ' + evidence, approval_status: 'Published'
          }, auth.role);
          writes.push(rk);
          await audit.log(auth.role, 'fact_override_set', rk + ' ' + fmtVal(old) + ' -> ' + fmtVal(V),
            { old: fmtVal(old), new: fmtVal(V), why: evidence, fact_key: 'pkg:' + pid + ':price', conflict_id: cid, kb_version: out.kb_version, source_type: 'bss' });
          /* align the matrix cell this package reads so disclosure stops */
          const sys = ctx.sysById['we-gold'];
          const pkg = sys && (sys.packages || []).find(function (x) { return x.id === pid; });
          const rows = sys && sys.matrices && sys.matrices.gold_home_staff50_price_incl && sys.matrices.gold_home_staff50_price_incl.rows_super_gb;
          if (pkg && rows) {
            let gb = pkg.home_internet_super_gb != null && rows[String(pkg.home_internet_super_gb)] && rows[String(pkg.home_internet_super_gb)][tier] != null
              ? String(pkg.home_internet_super_gb)
              : Object.keys(rows).sort(function (a, b) { return Number(a) - Number(b); }).find(function (g) { return rows[g][tier] != null; });
            if (gb) {
              const mk = 'matrix:we-gold:gold_home_staff50_price_incl:' + gb + ':' + tier;
              if (writes.indexOf(mk) !== -1) continue;
              const mOld = kb._baseValue(mk);
              const mOut = await factstore.setFact(mk, {
                value: V, old_value: mOld === undefined ? null : mOld, source_type: 'bss',
                why: 'حسم تعارض ' + cid + ': ' + evidence, approval_status: 'Published'
              }, auth.role);
              writes.push(mk);
              await audit.log(auth.role, 'fact_override_set', mk + ' ' + fmtVal(mOld) + ' -> ' + fmtVal(V),
                { old: fmtVal(mOld), new: fmtVal(V), why: evidence, conflict_id: cid, kb_version: mOut.kb_version, source_type: 'bss' });
            }
          }
        }
        adopted = adopted || (fmtVal(V) + ' ج — مؤكد من BSS');
        resolution = resolution || ('حُسم: سعر الموظفين الصحيح ' + fmtVal(V) + ' ج (الدليل: ' + evidence + ') — اتظبط حقل الباقة وخلية الجدول على نفس الرقم.');
      } else if (c.id === 'conflict-10') {
        let V;
        if (choice.mode === 'computed') V = c.values.computed_incl;
        else if (choice.mode === 'shown') V = c.values.shown_incl;
        else {
          const built = buildNumValue('number', choice.value);
          if (built.error) return bad('bad_value', 'قيمة BSS: ' + built.error);
          V = built.value;
        }
        const rk = 'pkg:mixplus-400:price_incl';
        const old = await oldValueFor(rk, ctx.bundle);
        const out = await factstore.setFact(rk, {
          value: V, old_value: old === undefined ? null : old, source_type: 'bss',
          why: 'حسم تعارض conflict-10: ' + evidence, approval_status: 'Published'
        }, auth.role);
        writes.push(rk);
        await audit.log(auth.role, 'fact_override_set', rk + ' ' + fmtVal(old) + ' -> ' + fmtVal(V),
          { old: fmtVal(old), new: fmtVal(V), why: evidence, fact_key: 'pkg:mixplus-400:price', conflict_id: cid, kb_version: out.kb_version, source_type: 'bss' });
        adopted = adopted || (fmtVal(V) + ' ج شامل الضريبة — مؤكد من BSS');
        resolution = resolution || ('حُسم: السعر الشامل الصحيح ' + fmtVal(V) + ' ج (الدليل: ' + evidence + ').');
      } else if (c.group === 'billing') {
        const grp = String(choice.group || '');
        if (['card', 'bill', 'corp'].indexOf(grp) === -1) return bad('bad_value', 'اختر مجموعة الفوترة الصحيحة (كارت/فاتورة/شركات)');
        for (const pid of (c.affected.packages || [])) {
          const rk = 'pkg:' + pid + ':billing_group';
          const old = await oldValueFor(rk, ctx.bundle);
          const out = await factstore.setFact(rk, {
            value: grp, old_value: old === undefined ? null : old, source_type: 'bss',
            why: 'حسم تعارض ' + cid + ': ' + evidence, approval_status: 'Published'
          }, auth.role);
          writes.push(rk);
          await writeMeta(rk, { approval_status: 'Published' }, auth.role, 'تأكيد فوترة من BSS: ' + evidence);
          await audit.log(auth.role, 'fact_override_set', rk + ' ' + fmtVal(old) + ' -> ' + grp,
            { old: fmtVal(old), new: grp, why: evidence, fact_key: rk, conflict_id: cid, kb_version: out.kb_version, source_type: 'bss' });
        }
        adopted = adopted || ({ card: 'كارت', bill: 'فاتورة', corp: 'شركات' }[grp] + ' — مؤكد من BSS');
        resolution = resolution || ('حُسم: مجموعة الفوترة الصحيحة «' + adopted + '» (الدليل: ' + evidence + ').');
      } else {
        if (!adopted || !resolution) return bad('bad_value', 'اكتب القيمة المعتمدة ونص الحسم');
      }
      const now = new Date().toISOString();
      const out = await factstore.setFact('conflict:' + cid, {
        value: { status: 'resolved', adopted: adopted, resolution: resolution, evidence: evidence, chosen: choice, resolved_by: auth.role, resolved_at: now, writes: writes },
        old_value: { status: 'open' }, source_type: 'bss', why: evidence, approval_status: 'Published'
      }, auth.role);
      await audit.log(auth.role, 'conflict_resolve', cid + ' -> resolved', { conflict_id: cid, why: evidence, kb_version: out.kb_version, source_type: 'bss' });
      const ctx2 = await kbAdminContext();
      return done({ conflict: effectiveConflicts(ctx2.records).find(function (x) { return x.id === cid; }), writes: writes });
    }

    if (op === 'reopen-conflict') {
      const cid = String(body.conflict_id || '');
      const conflicts = effectiveConflicts(ctx.records);
      const c = conflicts.find(function (x) { return x.id === cid; });
      if (!c) return bad('not_found', 'التعارض غير موجود');
      if (c.status !== 'resolved') return bad('not_resolved', 'التعارض ده مفتوح أصلًا', 409);
      const out = await factstore.setFact('conflict:' + cid, {
        value: { status: 'open', reopened_by: auth.role, reopened_at: new Date().toISOString() },
        old_value: { status: 'resolved' }, source_type: 'admin-manual', why: why || 'إعادة فتح تعارض', approval_status: 'Published'
      }, auth.role);
      await audit.log(auth.role, 'conflict_reopen', cid + ' -> open', { conflict_id: cid, why: why, kb_version: out.kb_version });
      const ctx2 = await kbAdminContext();
      return done({ conflict: effectiveConflicts(ctx2.records).find(function (x) { return x.id === cid; }) });
    }

    if (op === 'teeg-accept') {
      const pid = String(body.pkg_id || '');
      const diffs = kb._listTeegDiffs(factstore.teegDismissals(ctx.records));
      const d = diffs.find(function (x) { return x.pkg_id === pid; });
      if (!d) return bad('not_found', 'مفيش فرق te.eg مفتوح للباقة دي');
      const rk = 'pkg:' + pid + ':price_incl';
      const old = await oldValueFor(rk, ctx.bundle);
      const out = await factstore.setFact(rk, {
        value: d.official_incl, old_value: old === undefined ? null : old, source_type: 'te.eg',
        why: 'اعتماد سعر te.eg الرسمي (فحص ' + (d.checked || '') + ')', approval_status: 'Published'
      }, auth.role);
      await audit.log(auth.role, 'price_accept', pid + ' ' + fmtVal(old) + ' -> ' + fmtVal(d.official_incl),
        { old: fmtVal(old), new: fmtVal(d.official_incl), fact_key: 'pkg:' + pid + ':price', kb_version: out.kb_version, source_type: 'te.eg' });
      return done({ pkg_id: pid, old: old, value: d.official_incl });
    }

    if (op === 'teeg-dismiss') {
      const pid = String(body.pkg_id || '');
      const diffs = kb._listTeegDiffs({});
      const d = diffs.find(function (x) { return x.pkg_id === pid; });
      if (!d) return bad('not_found', 'مفيش فرق te.eg للباقة دي');
      const out = await factstore.setFact('teeg:' + pid, {
        value: { dismissed: true, checked: d.checked, official_incl: d.official_incl },
        old_value: null, source_type: 'admin-manual', why: why || 'تجاهل فرق te.eg الحالي', approval_status: 'Published'
      }, auth.role);
      await audit.log(auth.role, 'teeg_dismiss', pid, { fact_key: 'pkg:' + pid + ':price', why: why, kb_version: out.kb_version });
      return done({ pkg_id: pid });
    }

    if (op === 'review-draft') {
      const key = String(body.fact_key || '');
      const decision = String(body.decision || '');
      if (decision === 'publish') {
        body.publish_direct = true; body.to_status = 'Published';
        if (!why) return bad('why_required', 'اعتماد المسودة محتاج سبب مكتوب');
        const f = factByKey(key);
        const recKey = f ? factstore.recordKeyForFact(f) : (ctx.records[key] ? key : null);
        let out;
        if (recKey && ctx.records[recKey]) {
          const prev = ctx.records[recKey];
          out = await factstore.setFact(recKey, { value: prev.value, old_value: prev.value, approval_status: 'Published', why: 'اعتماد مسودة: ' + why }, auth.role);
        }
        if (f) out = await writeMeta(key, { approval_status: 'Published' }, auth.role, 'اعتماد مسودة: ' + why);
        if (!out) return bad('not_found', 'المسودة غير موجودة');
        await audit.log(auth.role, 'fact_publish_direct', key + ' -> Published', { fact_key: key, why: why, kb_version: out.kb_version });
        return done({ fact_key: key, status: 'Published' });
      }
      if (decision === 'reject') {
        const f = factByKey(key);
        const recKey = f ? factstore.recordKeyForFact(f) : (ctx.records[key] ? key : null);
        let out = null;
        if (recKey && ctx.records[recKey]) out = await factstore.archiveFact(recKey, auth.role, why || 'رفض مسودة');
        if (f) out = await writeMeta(key, { approval_status: 'Archived' }, auth.role, why || 'رفض مسودة');
        if (!out) return bad('not_found', 'المسودة غير موجودة');
        await audit.log(auth.role, 'fact_override_archive', key + ' (رفض مسودة)', { fact_key: key, why: why, kb_version: out.kb_version });
        return done({ fact_key: key, status: 'Archived' });
      }
      return bad('bad_decision', 'قرار المراجعة غير صالح');
    }

    return bad('bad_op', 'عملية غير معروفة');
  } catch (e) {
    if (storageFail(e, res)) return;
    res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر تنفيذ العملية — حاول تاني' });
  }
}

/* ----- hybrid retrieval (Phase 6; merged route, any valid token) -----
   /api/retrieval -> ?action=retrieval. Server-side lexical + structured
   + semantic-lite ranking over the published fact layer. Returns ranked
   entity/fact IDs + score breakdowns only; the rule engine still owns
   every number and final answer. Query text is data, never instruction. */
async function retrievalHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  if (await denyUnlessAuthed(req, res)) return;
  requireAuth(req);
  if (await rl(req, res, 'retrieval', 120)) return;
  let q = '', filters = {};
  if (req.method === 'GET') {
    q = String((req.query && req.query.q) || '');
    const fq = Object.assign({}, req.query || {});
    if (!q && req.url) { try { const u = new URL(req.url, 'http://x'); u.searchParams.forEach(function (v, k) { if (fq[k] == null) fq[k] = v; }); q = String(fq.q || ''); } catch (e) {} }
    ['category', 'billing', 'division', 'system_id', 'kind', 'validity'].forEach(function (k) { if (fq[k] != null) filters[k] = String(fq[k]); });
    ['min_price', 'max_price', 'min_quota_gb', 'min_speed_mbps', 'limit'].forEach(function (k) { if (fq[k] != null && isFinite(Number(fq[k]))) filters[k] = Number(fq[k]); });
    if (fq.recommendable_only === '1' || fq.recommendable_only === 'true') filters.recommendable_only = true;
  } else {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch (e) { res.status(400).json({ ok: false, reason: 'bad_json' }); return; } }
    body = body || {};
    if (JSON.stringify(body).length > 20000) { res.status(413).json({ ok: false, reason: 'too_large' }); return; }
    q = String(body.q == null ? '' : body.q);
    filters = (body.filters && typeof body.filters === 'object') ? body.filters : {};
    if (body.limit != null) filters.limit = body.limit;
  }
  if (q.length > 300) q = q.slice(0, 300);
  if (!q.trim() && !filters.system_id && !filters.category) { res.status(400).json({ ok: false, reason: 'empty_query', error: 'اكتب كلمة بحث أو اختر فلتر' }); return; }
  try {
    try { await kb.refreshFactOverrides(false); } catch (e) {}
    const kbv = await factstore.kbVersion();
    const out = retrieval.retrieve(q, filters, kbv);
    if (!out.ok) { res.status(503).json({ ok: false, reason: out.reason || 'kb_unavailable', error: 'قاعدة المعرفة غير متاحة حاليًا — البحث المحلي شغال' }); return; }
    res.status(200).json(out);
  } catch (e) {
    res.status(500).json({ ok: false, reason: 'retrieval_failed', error: 'تعذر الاسترجاع من السيرفر — البحث المحلي شغال' });
  }
}

/* ---------- Phase 7: Data Health Center (merged route, admin-only) ----
   /api/health -> ?action=health
   GET view=summary  — live health dashboard payload (score + counts)
   GET view=export&format=json|csv — dated exportable report (audited)
   All numbers are computed from the live fact store via _health.js;
   issue jump targets point at the Phase 4 resolution surfaces. */
async function buildHealthPayload(staleDays) {
  await sweepAndAudit();
  const ctx = await kbAdminContext();
  const rows = metaFactsAll().map(function (f) { return buildFactRow(f, ctx); });
  const teeg = kb._listTeegDiffs(factstore.teegDismissals(ctx.records));
  const docCounts = await docstore.candidateCounts();
  const docs = (await docstore.listDocs()).map(publicDoc);
  const payload = health.buildHealth({
    rows: rows,
    conflicts: effectiveConflicts(ctx.records),
    systems: kbSystems(),
    priceOf: kb._priceOf,
    teeg: teeg,
    docCounts: docCounts,
    docs: docs,
    today: ctx.today,
    kb_version: await factstore.kbVersion(),
    staleDays: staleDays,
    feedbackSummary: await healthstore.summary()
  });
  /* H1/M6: active storage backend + alarm flags — a non-KV backend
     or a failed audit write is loud here, never silent. */
  payload.storage = {
    backend: factstore.backend(),
    alarm: factstore.backend() !== 'kv',
    audit_backend: audit.backend(),
    audit_alarm: audit.alarm().alarm,
    audit_alarm_at: audit.alarm().at,
    doc_backend: docstore.backend(),
    feedback_backend: healthstore.backend()
  };
  return payload;
}
async function healthHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (await denyUnlessAuthed(req, res, 'admin')) return;
  const auth = requireAuth(req, 'admin');
  kb._loadKb();
  if (req.method !== 'GET') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  if (await rl(req, res, 'health', 30)) return;
  try {
    const q = req.query || {};
    const staleDays = Math.min(Math.max(parseInt(q.stale_days, 10) || 180, 7), 3650);
    const payload = await buildHealthPayload(staleDays);
    if (String(q.view || 'summary') === 'export') {
      const format = String(q.format || 'json');
      await audit.log(auth.role, 'health_export', 'format=' + format + ' score=' + payload.score,
        { kb_version: payload.kb_version, why: 'تصدير تقرير صحة البيانات' });
      if (format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="we-data-health-' + payload.today + '.csv"');
        res.status(200).send('\uFEFF' + health.toCsv(payload));
        return;
      }
      res.setHeader('Content-Disposition', 'attachment; filename="we-data-health-' + payload.today + '.json"');
      res.status(200).json({ ok: true, health: payload });
      return;
    }
    res.status(200).json({ ok: true, health: payload });
  } catch (e) {
    res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر تحميل صحة البيانات' });
  }
}

/* ---------- Phase 7: AI Error & Feedback Center (merged route) -------
   /api/feedback -> ?action=feedback
   POST (any valid session): {op:'submit', question, answer_excerpt,
     class_hint?, note?} — employee report; role from token only.
     {op:'event', type:'abstention'|'injection', question} — automatic
     AI-event log; abstentions are checked against hybrid retrieval and
     flagged possible_false_abstention when retrieval finds a strong hit.
   GET (admin): view=list | view=digest | view=events.
   POST (admin): classify | confirm | reject | resolve | export-case.
   Feedback NEVER edits the KB: a confirmed defect becomes a permanent
   test case (gold-standard/dialect format) whose expected numbers must
   be grounded in the KB; the fix itself goes through Phase 4. */
const FB_RATE_MAX = 10;
/* Phase 9 M5: feedback submit/event limiting moved to the
   generalized KV limiter (route 'feedback-submit', 10/min/IP). */
async function fbRateLimited(req) {
  const out = await ratelimit.limit(req, 'feedback-submit', FB_RATE_MAX);
  return out.limited;
}
const FALSE_ABSTAIN_MIN_SCORE = 8;
async function markFalseAbstention(rec) {
  try {
    try { await kb.refreshFactOverrides(false); } catch (e) {}
    const out = retrieval.retrieve(rec.question, {}, await factstore.kbVersion());
    if (out && out.ok && out.confidence !== 'low' && (out.results || []).length && out.results[0].score >= FALSE_ABSTAIN_MIN_SCORE) {
      rec.possible_false_abstention = true;
      const top = out.results[0];
      rec.retrieval_top = { kind: top.kind, id: top.id, title: top.title, score: Math.round(top.score * 100) / 100 };
    }
  } catch (e) { /* retrieval failure never blocks the log */ }
  return rec;
}
/* Numbers the KB can ground for a question: hybrid-retrieval result
   prices/quotas/speeds + server fact lines. Used to validate the
   admin-approved expected answer of an exported test case. */
function groundedNumbersFor(question) {
  /* ordered: hybrid-retrieval numbers first (the direct answer's
     numbers), then server fact-line numbers — display slices keep the
     retrieval ones; validation uses the full set */
  const nums = {};
  const ordered = [];
  function add(n) { const k = String(n); if (!nums[k]) { nums[k] = 1; ordered.push(k); } }
  try {
    const out = retrieval.retrieve(question, {}, 'ground');
    (out.results || []).forEach(function (r) {
      ['price_incl', 'quota_gb', 'speed_mbps'].forEach(function (f) {
        if (r[f] != null) add(r[f]);
      });
      (r.fact_ids || []).forEach(function (fid) { nums[fid] = 1; });
    });
  } catch (e) {}
  try {
    const fm = kb.factsForRequest ? kb.factsForRequest(question) : null;
    const txt = typeof fm === 'string' ? fm : (fm && fm.text) || '';
    String(txt).replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); })
      .match(/\d+(?:\.\d+)?/g)?.forEach(function (n) { add(parseFloat(n)); });
  } catch (e) {}
  nums._ordered = ordered;
  return nums;
}
function groundedList(grounded) {
  return (grounded._ordered || Object.keys(grounded)).filter(function (k) { return /^\d/.test(k); }).slice(0, 40);
}
function buildTestCase(rec, expect) {
  const caseId = 'FB-' + rec.id.replace(/^fb-/, '').slice(0, 10).toUpperCase();
  /* M10: redact again at export time — a legacy record stored before
     the formatting-proof redaction must never embed PII verbatim in
     a permanent test case. */
  const safeQ = healthstore.redactPii(rec.question).text;
  const gold = { id: caseId, cat: 'FB', q: safeQ, expect: expect };
  const dialect = { id: 'fb-' + rec.id.replace(/^fb-/, '').slice(0, 10), q: safeQ, inc: (expect.inc || []).slice() };
  return { case_id: caseId, gold_case: gold, dialect_case: dialect };
}
async function feedbackHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  kb._loadKb();
  if (req.method === 'GET') {
    if (await denyUnlessAuthed(req, res, 'admin')) return;
    if (await rl(req, res, 'feedback-read', 120)) return;
    requireAuth(req, 'admin');
    try {
      const q = req.query || {};
      const view = String(q.view || 'list');
      if (view === 'digest') {
        res.status(200).json({ ok: true, digest: await healthstore.digest(), backend: healthstore.backend() });
        return;
      }
      if (view === 'events') {
        const out = await healthstore.listEvents({ type: q.type || null, false_only: q.false_only === '1', limit: q.limit, offset: q.offset });
        res.status(200).json({ ok: true, events: out.items, total: out.total, backend: healthstore.backend() });
        return;
      }
      const out = await healthstore.listFeedback({ status: q.status || null, defect_class: q.defect_class || null, q: q.q || null, limit: q.limit, offset: q.offset });
      const byClass = {};
      healthstore.DEFECT_CLASSES.forEach(function (c) { byClass[c] = 0; });
      const all = await healthstore.listFeedback({ limit: 200, offset: 0 });
      all.items.forEach(function (r) { if (r.status === 'new' || r.status === 'confirmed') byClass[r.defect_class || r.class_hint || 'other']++; });
      res.status(200).json({ ok: true, feedback: out.items, total: out.total, open_by_class: byClass, backend: healthstore.backend() });
    } catch (e) {
      res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر تحميل بلاغات المساعد' });
    }
    return;
  }
  if (req.method !== 'POST') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  if (await denyUnlessAuthed(req, res)) return;
  const auth = requireAuth(req);
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch (e) { res.status(400).json({ ok: false, reason: 'bad_json' }); return; } }
  body = body || {};
  if (JSON.stringify(body).length > 20000) { res.status(413).json({ ok: false, reason: 'too_large', error: 'حجم الطلب أكبر من الحد المسموح' }); return; }
  const op = String(body.op || '');
  try {
    if (op === 'submit' || op === 'event') {
      if (await fbRateLimited(req)) { res.status(429).json({ ok: false, reason: 'rate_limited', error: 'بلاغات كتير في وقت قصير — استنى دقيقة وحاول تاني' }); return; }
      if (op === 'submit') {
        const built = healthstore.sanitizeFeedback(body, auth.role);
        if (built.error) { res.status(400).json({ ok: false, reason: 'bad_value', error: built.error }); return; }
        const dup = await healthstore.findDuplicate(built.record.qhash);
        if (dup) { res.status(200).json({ ok: true, duplicate: true, id: dup.id }); return; }
        await healthstore.putFeedback(built.record);
        res.status(200).json({ ok: true, id: built.record.id, pii_redacted: built.record.pii_redacted });
        return;
      }
      const builtEv = healthstore.sanitizeEvent(body, auth.role);
      if (builtEv.error) { res.status(400).json({ ok: false, reason: 'bad_value', error: builtEv.error }); return; }
      const dupEv = await healthstore.findEventDuplicate(builtEv.record.qhash, builtEv.record.type);
      if (dupEv) { res.status(200).json({ ok: true, duplicate: true, id: dupEv.id }); return; }
      if (builtEv.record.type === 'abstention') await markFalseAbstention(builtEv.record);
      await healthstore.putEvent(builtEv.record);
      res.status(200).json({ ok: true, id: builtEv.record.id, possible_false_abstention: builtEv.record.possible_false_abstention });
      return;
    }
    /* admin ops */
    if (auth.role !== 'admin') { res.status(403).json({ ok: false, reason: 'forbidden', error: 'العملية دي للأدمن بس' }); return; }
    if (await rl(req, res, 'feedback-admin', 60)) return;
    const id = String(body.id || '');
    const rec = await healthstore.getFeedback(id);
    if (!rec) { res.status(404).json({ ok: false, reason: 'not_found', error: 'البلاغ غير موجود' }); return; }
    if (op === 'classify' || op === 'confirm') {
      const cls = String(body.defect_class || '');
      if (healthstore.DEFECT_CLASSES.indexOf(cls) === -1) { res.status(400).json({ ok: false, reason: 'bad_class', error: 'تصنيف العيب غير صالح' }); return; }
      if (rec.status === 'resolved' || rec.status === 'rejected') { res.status(409).json({ ok: false, reason: 'closed', error: 'البلاغ مقفول خلاص' }); return; }
      const next = await healthstore.updateFeedback(id, { defect_class: cls, status: op === 'confirm' ? 'confirmed' : rec.status }, auth.role, op, cls);
      await audit.log(auth.role, 'feedback_' + op, id, { why: cls, kb_version: await factstore.kbVersion() });
      res.status(200).json({ ok: true, feedback: next });
      return;
    }
    if (op === 'reject') {
      if (rec.status === 'resolved' || rec.status === 'rejected') { res.status(409).json({ ok: false, reason: 'closed', error: 'البلاغ مقفول خلاص' }); return; }
      const note = String(body.note || '').trim().slice(0, 500);
      const next = await healthstore.updateFeedback(id, { status: 'rejected', resolution_note: note || 'ليس عيبًا — الإجابة صحيحة من بيانات الشركة' }, auth.role, 'reject', note);
      await audit.log(auth.role, 'feedback_reject', id, { why: note });
      res.status(200).json({ ok: true, feedback: next });
      return;
    }
    if (op === 'resolve') {
      if (rec.status === 'resolved') { res.status(409).json({ ok: false, reason: 'closed', error: 'البلاغ محسوم خلاص' }); return; }
      const note = String(body.resolution_note || '').trim().slice(0, 500);
      if (!note) { res.status(400).json({ ok: false, reason: 'note_required', error: 'اكتب إزاي اتصلح العيب (إيه اللي اتغير وفين)' }); return; }
      const patch = { status: 'resolved', resolution_note: note };
      if (body.linked_fact_key) {
        const fk = String(body.linked_fact_key).slice(0, 200);
        const records = await factstore.getAllRecords();
        if (!factByKey(fk) && !records[fk]) { res.status(400).json({ ok: false, reason: 'bad_fact_key', error: 'مفتاح الحقيقة المرتبطة غير موجود' }); return; }
        patch.linked_fact_key = fk;
      }
      if (body.linked_conflict_id) {
        const cid = String(body.linked_conflict_id).slice(0, 80);
        if (!registryAll().some(function (c) { return c.id === cid; })) { res.status(400).json({ ok: false, reason: 'bad_conflict', error: 'التعارض المرتبط غير موجود' }); return; }
        patch.linked_conflict_id = cid;
      }
      const next = await healthstore.updateFeedback(id, patch, auth.role, 'resolve', note);
      await audit.log(auth.role, 'feedback_resolve', id, { why: note, fact_key: patch.linked_fact_key || '', conflict_id: patch.linked_conflict_id || '' });
      res.status(200).json({ ok: true, feedback: next });
      return;
    }
    if (op === 'export-case') {
      if (rec.status !== 'confirmed' && rec.status !== 'resolved') {
        res.status(409).json({ ok: false, reason: 'not_confirmed', error: 'أكّد العيب الأول (تصنيف + تأكيد) قبل تصدير حالة الاختبار' }); return;
      }
      const expIn = body.expect && typeof body.expect === 'object' ? body.expect : {};
      const inc = (Array.isArray(expIn.inc) ? expIn.inc : []).map(function (x) { return String(x).slice(0, 120); }).filter(Boolean).slice(0, 10);
      const not = (Array.isArray(expIn.not) ? expIn.not : []).map(function (x) { return String(x).slice(0, 120); }).filter(Boolean).slice(0, 10);
      const abstain = !!expIn.abstain;
      if (!abstain && !inc.length) { res.status(400).json({ ok: false, reason: 'expect_required', error: 'اكتب على الأقل جزءًا متوقعًا من الإجابة الصحيحة (أو فعّل الامتناع)' }); return; }
      /* every expected number must be grounded in the KB for this
         question — the expected answer comes from the KB, approved by
         the admin; an ungrounded number needs an explicit why (audited) */
      const grounded = groundedNumbersFor(rec.question);
      const ungrounded = [];
      inc.concat(not).forEach(function (s) {
        (String(s).match(/\d+(?:\.\d+)?/g) || []).forEach(function (n) {
          if (!grounded[String(parseFloat(n))]) ungrounded.push(n);
        });
      });
      const why = String(body.why || '').trim();
      if (ungrounded.length && !why) {
        res.status(400).json({ ok: false, reason: 'ungrounded', error: 'أرقام مش موجودة في بيانات الشركة للسؤال ده: ' + ungrounded.join('، ') + ' — صححها من قاعدة المعرفة أو اكتب سبب الاعتماد', ungrounded: ungrounded });
        return;
      }
      const expect = {};
      if (inc.length) expect.inc = inc;
      if (not.length) expect.not = not;
      if (abstain) expect.abstain = true;
      const built = buildTestCase(rec, expect);
      const next = await healthstore.updateFeedback(id, { case_exported_at: new Date().toISOString(), case_id: built.case_id }, auth.role, 'export-case', built.case_id + (why ? ' — ' + why : ''));
      await audit.log(auth.role, 'feedback_export_case', id + ' -> ' + built.case_id, { why: why || 'حالة اختبار دائمة من بلاغ موظف مؤكد' });
      res.status(200).json({ ok: true, feedback: next, gold_case: built.gold_case, dialect_case: built.dialect_case, grounded_numbers: groundedList(grounded) });
      return;
    }
    if (op === 'suggest-expect') {
      const grounded = groundedNumbersFor(rec.question);
      let top = null;
      try {
        const out = retrieval.retrieve(rec.question, {}, await factstore.kbVersion());
        if (out && (out.results || []).length) top = { kind: out.results[0].kind, id: out.results[0].id, title: out.results[0].title, price_incl: out.results[0].price_incl != null ? out.results[0].price_incl : null };
      } catch (e) {}
      res.status(200).json({ ok: true, grounded_numbers: groundedList(grounded), top: top });
      return;
    }
    res.status(400).json({ ok: false, reason: 'bad_op', error: 'عملية غير معروفة' });
  } catch (e) {
    if (storageFail(e, res)) return;
    res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر تنفيذ العملية — حاول تاني' });
  }
}

/* ---------- handler ---------- */
/* ----- Phase 10: backup + restore drill (merged route) -----
   /api/backup       -> ?action=backup       (admin-only)
   /api/backup-cron  -> ?action=backup-cron  (Vercel Cron, CRON_SECRET)
   GET  ?view=list (default) | ?view=download&id=
   POST {op:'create'} | {op:'drill', id} |
        {op:'restore', id, confirm:'استعادة', confirm_id:id} */
async function backupHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (await denyUnlessAuthed(req, res, 'admin')) return;
  const auth = requireAuth(req, 'admin');
  if (req.method === 'GET') {
    if (await rl(req, res, 'backup-read', 60)) return;
    try {
      const q = req.query || {};
      if (String(q.view || '') === 'download') {
        const bundle = await backup.bundleRead(String(q.id || ''));
        if (!bundle) { res.status(404).json({ ok: false, reason: 'not_found', error: 'النسخة الاحتياطية غير موجودة' }); return; }
        await audit.log(auth.role, 'backup_download', bundle.id, { bundle_sha256: bundle.bundle_sha256 });
        res.status(200).json({ ok: true, bundle: bundle });
        return;
      }
      res.status(200).json({ ok: true, backups: await backup.listBackups(), retention: backup.RETENTION, backend: backup.backend() });
    } catch (e) { if (!storageFail(e, res)) res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر تحميل النسخ الاحتياطية' }); }
    return;
  }
  if (req.method !== 'POST') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  if (await rl(req, res, 'backup-write', 30)) return;
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch (e) { res.status(400).json({ ok: false, reason: 'bad_json' }); return; } }
  body = body || {};
  try {
    const op = String(body.op || '');
    if (op === 'create') {
      const out = await backup.createBackup({ created_by: auth.role, trigger: 'manual' });
      await audit.log(auth.role, 'backup_create', out.summary.id, { bundle_sha256: out.summary.bundle_sha256, kb_version: out.summary.kb_version, pruned: out.pruned.length });
      res.status(200).json({ ok: true, backup: out.summary, pruned: out.pruned });
      return;
    }
    if (op === 'drill') {
      const drill = await backup.runDrill(String(body.id || ''));
      await audit.log(auth.role, 'backup_drill', String(body.id || ''), { ok: drill.ok, duration_ms: drill.duration_ms || 0 });
      res.status(drill.ok ? 200 : 400).json({ ok: drill.ok, drill: drill });
      return;
    }
    if (op === 'restore') {
      const out = await backup.restoreProduction(String(body.id || ''), body.confirm, body.confirm_id, auth.role);
      if (!out.ok) { res.status(400).json({ ok: false, reason: out.reason, error: out.error || 'الاستعادة مرفوضة' }); return; }
      try { await kb.refreshFactOverrides(true); } catch (e) {}
      res.status(200).json({ ok: true, restored: out });
      return;
    }
    res.status(400).json({ ok: false, reason: 'bad_op', error: 'عملية غير معروفة' });
  } catch (e) {
    if (storageFail(e, res)) return;
    res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر تنفيذ العملية — حاول تاني' });
  }
}

/* Vercel Cron entry: authenticated by CRON_SECRET bearer (Vercel
   injects it when the env var exists) or an admin token. Without a
   configured secret the cron path refuses — never an open endpoint. */
async function backupCronHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const viaCron = backup.cronAuthorized(req);
  if (!viaCron) {
    if (await denyUnlessAuthed(req, res, 'admin')) return;
  }
  if (await rl(req, res, 'backup-cron', 5)) return;
  try {
    const out = await backup.createBackup({ created_by: viaCron ? 'cron' : 'admin', trigger: 'scheduled' });
    await audit.log(viaCron ? 'cron' : 'admin', 'backup_create', out.summary.id, { trigger: 'scheduled', bundle_sha256: out.summary.bundle_sha256, kb_version: out.summary.kb_version, pruned: out.pruned.length });
    res.status(200).json({ ok: true, backup: out.summary, pruned: out.pruned });
  } catch (e) {
    if (storageFail(e, res)) return;
    res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر إنشاء النسخة الاحتياطية المجدولة' });
  }
}

/* ---------- Runtime Integrity: request traces + diagnostics ----------
   /api/trace   -> ?action=trace   POST (any session) stores one trace;
                    GET (admin) lists traces or ?id=<requestId> detail.
   /api/runtime -> ?action=runtime GET (admin): build identities for the
                    diagnostics screen + FE↔API↔KB compatibility check. */
function buildMeta() {
  try { return require('./_build.json'); } catch (e) { return { build: null, builtAt: null }; }
}
async function traceHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'POST') {
    if (await denyUnlessAuthed(req, res)) return;
    if (await rl(req, res, 'trace-write', 240)) return;
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch (e) { res.status(400).json({ ok: false, reason: 'bad_json' }); return; } }
    try {
      const out = await tracestore.put((body && body.trace) || {});
      res.status(out.ok ? 200 : 400).json(out);
    } catch (e) {
      if (storageFail(e, res)) return;
      res.status(500).json({ ok: false, reason: 'store_unavailable' });
    }
    return;
  }
  if (await denyUnlessAuthed(req, res, 'admin')) return;
  if (await rl(req, res, 'trace-read', 60)) return;
  try {
    const id = req.query && req.query.id;
    if (id) {
      const t = await tracestore.get(String(id));
      if (!t) { res.status(404).json({ ok: false, reason: 'not_found' }); return; }
      res.status(200).json({ ok: true, trace: t });
      return;
    }
    res.status(200).json({ ok: true, traces: await tracestore.list(30) });
  } catch (e) {
    res.status(500).json({ ok: false, reason: 'store_unavailable' });
  }
}
async function runtimeHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (await denyUnlessAuthed(req, res, 'admin')) return;
  if (await rl(req, res, 'runtime', 60)) return;
  try {
    kb._loadKb();
    const bm = buildMeta();
    res.status(200).json({
      ok: true,
      runtime: {
        backendBuild: bm.build, builtAt: bm.builtAt,
        apiVersion: 'fact-overrides/trace+runtime (merged, 11 functions)',
        kbVersion: await factstore.kbVersion(),
        dbVersion: await factstore.kbVersion(),
        storageBackend: factstore.backend(),
        health: { ok: true, checkedAt: new Date().toISOString() }
      }
    });
  } catch (e) {
    res.status(500).json({ ok: false, reason: 'store_unavailable' });
  }
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const act = routeAction(req);
  if (act === 'trace') return traceHandler(req, res);
  if (act === 'runtime') return runtimeHandler(req, res);
  if (act === 'backup') return backupHandler(req, res);
  if (act === 'backup-cron') return backupCronHandler(req, res);
  if (act === 'health') return healthHandler(req, res);
  if (act === 'feedback') return feedbackHandler(req, res);
  if (act === 'retrieval') return retrievalHandler(req, res);
  if (act === 'meta') return metaHandler(req, res);
  if (act === 'kb-admin') return kbAdminHandler(req, res);
  if (act === 'num') return numHandler(req, res);
  if (act === 'docs') return docsHandler(req, res);
  if (act === 'doc-upload') return docUploadHandler(req, res);
  const method = req.method;
  if (method === 'GET') {
    if (await denyUnlessAuthed(req, res)) return;
    if (await rl(req, res, 'fact-read', 240)) return;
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
    if (await denyUnlessAuthed(req, res, 'admin')) return;
    const auth = requireAuth(req, 'admin');
    if (await rl(req, res, 'fact-write', 120)) return;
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
          const prevVal = metaRec && metaRec.value ? metaRec.value : {};
          out = await factstore.setFact(metaKey, {
            value: { approval_status: body.to_status, valid_from: prevVal.valid_from || null, valid_to: prevVal.valid_to || null }, old_value: { approval_status: curStatus },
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
      /* L2: main POST validates validity dates exactly like kb-admin */
      if (body.valid_from !== undefined && body.valid_from !== null && !factstore.dateOk(body.valid_from)) {
        res.status(400).json({ ok: false, reason: 'bad_date', error: 'تاريخ البدء غير صالح' }); return;
      }
      if (body.valid_to !== undefined && body.valid_to !== null && !factstore.dateOk(body.valid_to)) {
        res.status(400).json({ ok: false, reason: 'bad_date', error: 'تاريخ الانتهاء غير صالح' }); return;
      }
      if (body.valid_from && body.valid_to && body.valid_from > body.valid_to) {
        res.status(400).json({ ok: false, reason: 'bad_date', error: 'تاريخ البدء بعد تاريخ الانتهاء' }); return;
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
      if (storageFail(e, res)) return;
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
module.exports._retrievalHandler = retrievalHandler;
module.exports._healthHandler = healthHandler;
module.exports._feedbackHandler = feedbackHandler;
module.exports._buildHealthPayload = buildHealthPayload;
module.exports._groundedNumbersFor = groundedNumbersFor;
module.exports._kbAdminHandler = kbAdminHandler;
module.exports._effectiveConflicts = effectiveConflicts;
module.exports._buildFactRow = buildFactRow;
module.exports._buildTestCase = buildTestCase;
module.exports._consumeDocNonce = consumeDocNonce;
module.exports._publicDoc = publicDoc;
module.exports._backupHandler = backupHandler;
module.exports._backupCronHandler = backupCronHandler;
