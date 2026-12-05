/* POST /api/forms-delete — admin-only cloud form delete (Vercel Blob).
   Body: {email, password, pathname, id}. Deletes the blob + its metadata sidecar.
   Validation order (brief 2.8): verifyAdmin first, then strict pathname/id regexes
   (no '..', no leading slash, no backslash) — every validation failure is a 400, never a 500. */
const { verifyAdmin } = require('./_auth');

const PATHNAME_RE = /^forms\/[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

function validateDelete(body) {
  const pathname = String((body && body.pathname) || '');
  if (!PATHNAME_RE.test(pathname) || pathname.indexOf('..') !== -1) return { error: 'مسار النموذج غير صحيح' };
  let id = null;
  if (body && body.id != null && body.id !== '') {
    id = String(body.id);
    if (!ID_RE.test(id) || id.indexOf('..') !== -1) return { error: 'معرف النموذج غير صحيح' };
  }
  return { pathname: pathname, id: id };
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ error: 'الطريقة غير مدعومة' }); return; }
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body || '{}'); } catch (e) { res.status(400).json({ error: 'بيانات غير صحيحة' }); return; }
  }
  body = body || {};
  if (!verifyAdmin(body.email, body.password)) {
    res.status(401).json({ error: 'بيانات الدخول غير صحيحة — تأكد من كلمة سر الرفع السحابي' });
    return;
  }
  const v = validateDelete(body);
  if (v.error) { res.status(400).json({ error: v.error }); return; }
  try {
    const { del } = require('@vercel/blob');
    const targets = [v.pathname];
    if (v.id) targets.push('forms-meta/' + v.id + '.json');
    await del(targets);
    res.status(200).json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'حصلت مشكلة أثناء الحذف — حاول تاني' });
  }
}

module.exports = handler;
module.exports.validateDelete = validateDelete;
