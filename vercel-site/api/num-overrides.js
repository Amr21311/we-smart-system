/* /api/num-overrides — universal admin NUMBER editing persistence.
   GET    (any valid token): all numeric overrides {key:{value,...}}.
   POST   (admin token):     set one override {key, value}.
   DELETE (admin token):     remove one override {key} (body or ?key=).
   Keys address real data fields (pkg:<id>:price_incl, fee:<sys>:<i>:amount,
   code values, installments, Gold matrix cells — grammar in api/_kb.js).
   Every mutation appends to the admin audit log with old -> new values.
   Validation is strict and mirrors the admin-validation fix: numbers must
   parse as finite non-negative numbers (non-numeric / negative / empty on
   a valued field are rejected); code values must be plausible USSD strings.
   Overrides overlay the KB in api/_kb.js so assistant facts and the
   numeric guard use the edited figures; merged-v4.json is never mutated. */
const { denyUnlessAuthed, requireAuth } = require('./_auth');
const audit = require('./_audit');
const store = require('./_numstore');
const kb = require('./_kb');

const SOURCE_TAG = 'تعديل أدمن — بيانات الشركة';
const MAX_NUM = 10000000;
const CODE_RE = /^[^\s<>"'&\\]{2,40}$/;

function validCodeValue(v) {
  return typeof v === 'string' && CODE_RE.test(v.trim()) && /[\d*]/.test(v);
}

/* Returns {value} or {error}. Numbers: strict parse (Arabic-Indic digits
   and Arabic separators normalized like the client admin parser). */
function buildNumValue(kind, raw) {
  if (kind === 'code') {
    if (!validCodeValue(raw)) return { error: 'قيمة الكود غير صالحة — اكتب الكود زي ما هو في السيستم (أرقام و* و#)' };
    return { value: String(raw).trim() };
  }
  if (raw == null || (typeof raw === 'string' && raw.trim() === '')) {
    return { error: 'القيمة مطلوبة — ماينفعش تتساب فاضية' };
  }
  let s = String(raw).trim()
    .replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); })
    .replace(/٫/g, '.').replace(/٬/g, '').replace(/[\s,]+/g, '');
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(s)) return { error: 'القيمة لازم تكون رقمًا صحيحًا — راجعها وحاول تاني' };
  const n = Number(s);
  if (!isFinite(n)) return { error: 'القيمة لازم تكون رقمًا صحيحًا — راجعها وحاول تاني' };
  if (n < 0) return { error: 'القيمة لازم تكون صفر أو أكبر — القيم السالبة مش مسموحة' };
  if (n > MAX_NUM) return { error: 'القيمة أكبر من الحد المسموح — راجع الرقم' };
  return { value: Math.round(n * 100) / 100 };
}

function fmtVal(v) { return v == null ? '—' : String(v); }

async function handler(req, res) {
  const method = req.method;
  if (method === 'GET') {
    if (denyUnlessAuthed(req, res)) return;
    const overrides = await store.getAll();
    res.status(200).json({ ok: true, overrides: overrides, backend: store.backend() });
    return;
  }
  if (method === 'POST' || method === 'DELETE') {
    if (denyUnlessAuthed(req, res, 'admin')) return;
    const auth = requireAuth(req, 'admin');
    const body = req.body || {};
    const key = body.key != null ? body.key : (req.query && req.query.key);
    kb._loadKb();
    const target = typeof key === 'string' ? kb._resolveNumTarget(key) : null;
    if (!target) { res.status(400).json({ ok: false, reason: 'bad_key', error: 'مفتاح الرقم غير صالح أو الحقل غير قابل للتعديل' }); return; }
    try {
      const current = await store.getAll();
      const oldVal = kb._effectiveValue(key, current);
      if (method === 'POST') {
        const built = buildNumValue(target.kind, body.value);
        if (built.error) { res.status(400).json({ ok: false, reason: 'bad_value', error: built.error }); return; }
        const value = {
          value: built.value,
          source: SOURCE_TAG,
          updated_at: new Date().toISOString(),
          updated_by: auth.role
        };
        /* same-named fees (system + general duplicates) move together */
        const linked = kb._sameNameFeeKeys(key);
        for (const lk of linked) {
          const lOld = kb._effectiveValue(lk, current);
          await store.set(lk, value);
          await audit.log(auth.role, 'num_override_set', lk + ' ' + fmtVal(lOld) + ' -> ' + fmtVal(built.value));
        }
        try { await kb.refreshNumOverrides(true); } catch (e) {}
        res.status(200).json({ ok: true, key: key, value: value, old: oldVal == null ? null : oldVal, linked: linked });
        return;
      }
      const linkedR = kb._sameNameFeeKeys(key);
      let removed = false;
      for (const lk of linkedR) {
        const lOld = kb._effectiveValue(lk, current);
        if (await store.remove(lk)) removed = true;
        await audit.log(auth.role, 'num_override_reset', lk + ' ' + fmtVal(lOld) + ' -> ' + fmtVal(kb._baseValue(lk)));
      }
      const baseVal = kb._baseValue(key);
      try { await kb.refreshNumOverrides(true); } catch (e) {}
      res.status(200).json({ ok: true, key: key, removed: removed, old: oldVal == null ? null : oldVal, base: baseVal == null ? null : baseVal, linked: linkedR });
      return;
    } catch (e) {
      res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر حفظ التعديل — حاول تاني' });
      return;
    }
  }
  res.status(405).json({ ok: false, reason: 'method' });
}

module.exports = handler;
module.exports._buildNumValue = buildNumValue;
module.exports._validCodeValue = validCodeValue;
module.exports.SOURCE_TAG = SOURCE_TAG;
