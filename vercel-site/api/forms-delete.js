/* POST /api/forms-delete — admin-only cloud form delete (Vercel Blob).
   Body: {email, password, pathname, id}. Deletes the blob + its metadata sidecar. */
const { verifyAdmin } = require('./_auth');

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ error: 'الطريقة غير مدعومة' }); return; }
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    if (!verifyAdmin(body.email, body.password)) {
      res.status(401).json({ error: 'بيانات الدخول غير صحيحة — تأكد من كلمة سر الرفع السحابي' });
      return;
    }
    const pathname = String(body.pathname || '');
    if (pathname.indexOf('forms/') !== 0) { res.status(400).json({ error: 'مسار النموذج غير صحيح' }); return; }
    const { del } = require('@vercel/blob');
    const targets = [pathname];
    if (body.id) targets.push('forms-meta/' + String(body.id) + '.json');
    await del(targets);
    res.status(200).json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'حصلت مشكلة أثناء الحذف — حاول تاني' });
  }
}

module.exports = handler;
