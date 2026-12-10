/* /api/text-overrides — universal admin text editing persistence.
   GET    (any valid token): all overrides {key:{text,color,size,underline,bold}}.
   POST   (admin token):     set one override {key, text?, color?, size?, underline?, bold?}.
   DELETE (admin token):     remove one override {key} (body or ?key=).
   Every mutation appends to the admin audit log. Validation is strict:
   keys are bounded tokens, text is plain text (rendered client-side via
   textContent, never HTML), colors are hex/rgb(a), size is clamped to the
   11–32px design floor/ceiling. Role comes only from the signed token. */
const { denyUnlessAuthed, requireAuth } = require('./_auth');
const audit = require('./_audit');
const store = require('./_textstore');
const factstore = require('./_factstore');
const kb = require('./_kb');
const ratelimit = require('./_ratelimit');
const storage = require('./_storage');

const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9:_.\-]{0,119}$/;
const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGB_RE = /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\)$/;
const MAX_TEXT = 2000;
const SIZE_MIN = 11;
const SIZE_MAX = 32;

function validKey(k) { return typeof k === 'string' && KEY_RE.test(k); }

function validColor(c) {
  if (typeof c !== 'string') return false;
  const v = c.trim();
  if (HEX_RE.test(v)) return true;
  if (RGB_RE.test(v)) {
    const nums = v.match(/\d+(?:\.\d+)?/g).map(Number);
    return nums.slice(0, 3).every(function (n) { return n >= 0 && n <= 255; });
  }
  return false;
}

/* Plain text only: strip C0/C1 control chars except newline/tab. The client
   renders override text via textContent, so markup stays inert text. */
function cleanText(t) {
  return String(t).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '').slice(0, MAX_TEXT);
}

/* Builds a validated override value from a request body, or returns
   {error} with an Arabic message. Fields absent stay absent (partial
   styling overrides are allowed); an override with no fields is rejected. */
function buildValue(body) {
  const out = {};
  if (body.text != null) {
    if (typeof body.text !== 'string') return { error: 'النص لازم يكون كلام مكتوب' };
    out.text = cleanText(body.text);
  }
  if (body.color != null) {
    if (!validColor(body.color)) return { error: 'اللون غير صالح — استخدم لون من اللوحة أو #RRGGBB' };
    out.color = String(body.color).trim();
  }
  if (body.size != null) {
    const n = Number(body.size);
    if (!isFinite(n)) return { error: 'حجم الخط غير صالح' };
    out.size = Math.min(SIZE_MAX, Math.max(SIZE_MIN, Math.round(n)));
  }
  if (body.underline != null) out.underline = body.underline === true;
  if (body.bold != null) out.bold = body.bold === true;
  if (!Object.keys(out).length) return { error: 'مفيش تعديل للحفظ' };
  return { value: out };
}

async function handler(req, res) {
  const method = req.method;
  if (method === 'GET') {
    if (await denyUnlessAuthed(req, res)) return;
    if (await ratelimit.enforce(req, res, 'text-read', 240)) return;
    const overrides = await store.getAll();
    res.status(200).json({ ok: true, overrides: overrides, backend: store.backend(), kb_version: await factstore.kbVersion() });
    return;
  }
  if (method === 'POST' || method === 'DELETE') {
    if (await denyUnlessAuthed(req, res, 'admin')) return;
    if (await ratelimit.enforce(req, res, 'text-write', 60)) return;
    const auth = requireAuth(req, 'admin');
    const body = req.body || {};
    const key = body.key != null ? body.key : (req.query && req.query.key);
    if (!validKey(key)) { res.status(400).json({ ok: false, reason: 'bad_key', error: 'مفتاح النص غير صالح' }); return; }
    try {
      /* Phase 2 (L11): audit old→new for text edits too, via the unified
         fact store (history + kb_version). Data-text overrides now reach
         server facts through api/_kb.js fact application. */
      const current = await store.getAll();
      const prev = current[key] || null;
      const oldText = prev && prev.text != null ? String(prev.text) : '(النص الافتراضي)';
      if (method === 'POST') {
        const built = buildValue(body);
        if (built.error) { res.status(400).json({ ok: false, reason: 'bad_value', error: built.error }); return; }
        const value = Object.assign({}, built.value, {
          updated_at: new Date().toISOString(),
          updated_by: auth.role
        });
        const newText = built.value.text != null ? String(built.value.text) : oldText;
        const out = await factstore.setFact('text:' + key, {
          value: built.value, old_value: prev ? prev : null,
          source_type: body.source_type || 'admin-manual', why: body.why || 'تعديل نص'
        }, auth.role);
        await audit.log(auth.role, 'text_override_set', key + ' ' + oldText.slice(0, 60) + ' -> ' + newText.slice(0, 60),
          { old: oldText.slice(0, 200), new: newText.slice(0, 200), why: body.why || '', kb_version: out.kb_version, source_type: body.source_type || 'admin-manual' });
        try { await kb.refreshFactOverrides(true); } catch (e) {}
        res.status(200).json({ ok: true, key: key, value: value, old: prev, kb_version: out.kb_version });
        return;
      }
      const arc = await factstore.archiveFact('text:' + key, auth.role, 'استعادة النص الافتراضي');
      await audit.log(auth.role, 'text_override_reset', key + ' ' + oldText.slice(0, 60) + ' -> (النص الافتراضي)',
        { old: oldText.slice(0, 200), new: '(النص الافتراضي)', kb_version: arc.kb_version });
      try { await kb.refreshFactOverrides(true); } catch (e) {}
      res.status(200).json({ ok: true, key: key, removed: !!arc.removed, old: prev, kb_version: arc.kb_version });
      return;
    } catch (e) {
      if (storage.isStorageError(e)) { res.status(503).json({ ok: false, reason: 'storage_unavailable', error: 'التخزين غير متاح حاليًا — حاول تاني بعد شوية' }); return; }
      res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر حفظ التعديل — حاول تاني' });
      return;
    }
  }
  res.status(405).json({ ok: false, reason: 'method' });
}

module.exports = handler;
module.exports._validKey = validKey;
module.exports._validColor = validColor;
module.exports._cleanText = cleanText;
module.exports._buildValue = buildValue;
module.exports.SIZE_MIN = SIZE_MIN;
module.exports.SIZE_MAX = SIZE_MAX;
