/* POST /api/forms-upload — admin-only cloud form upload (Vercel Blob).
   Body: {email, password, title, division, purpose, filename, contentBase64}.
   Auth: email === ADMIN_EMAIL and sha256("wesmart-salt-v1:"+password) === ADMIN_PW_HASH.
   Size cap: 3.2MB decoded (base64 inflates ~33%; Vercel function body limit is 4.5MB). */
const { verifyAdmin } = require('./_auth');

const MAX_BYTES = Math.floor(3.2 * 1024 * 1024);
const EXT_TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
const DIVISIONS = ['FV', 'FBB', 'Mobile', 'GEN'];

function extOf(filename) {
  const m = String(filename || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : '';
}

function safeName(filename) {
  const ext = extOf(filename);
  let base = String(filename || 'form').replace(/\.[a-z0-9]+$/i, '');
  base = base.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
  if (!base) base = 'form';
  return base + '.' + ext;
}

function makeId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ error: 'الطريقة غير مدعومة' }); return; }
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body || '{}'); } catch (e) { res.status(400).json({ error: 'بيانات غير صحيحة' }); return; }
  }
  body = body || {};
  try {
    if (!verifyAdmin(body.email, body.password)) {
      res.status(401).json({ error: 'بيانات الدخول غير صحيحة — تأكد من كلمة سر الرفع السحابي' });
      return;
    }
    const title = String(body.title || '').trim();
    if (!title) { res.status(400).json({ error: 'اكتب عنوان النموذج' }); return; }
    const ext = extOf(body.filename);
    if (!EXT_TYPES[ext]) { res.status(400).json({ error: 'نوع الملف غير مدعوم — المسموح PDF أو PNG أو JPG' }); return; }
    if (!body.contentBase64) { res.status(400).json({ error: 'لم يصل ملف النموذج' }); return; }
    const buf = Buffer.from(String(body.contentBase64), 'base64');
    if (!buf.length) { res.status(400).json({ error: 'الملف فارغ' }); return; }
    if (buf.length > MAX_BYTES) {
      res.status(413).json({ error: 'الملف كبير — الحد الأقصى حوالي 3 ميجا. صغّر حجم الملف وحاول تاني' });
      return;
    }
    const division = DIVISIONS.indexOf(body.division) !== -1 ? body.division : 'GEN';
    const id = makeId();
    const pathname = 'forms/' + id + '-' + safeName(body.filename);
    const { put } = require('@vercel/blob');
    const blob = await put(pathname, buf, { access: 'public', contentType: EXT_TYPES[ext] });
    const meta = {
      id: id,
      pathname: pathname,
      title: title,
      division: division,
      purpose: String(body.purpose || '').trim(),
      filename: String(body.filename || ''),
      uploadedAt: new Date().toISOString()
    };
    await put('forms-meta/' + id + '.json', JSON.stringify(meta), { access: 'public', contentType: 'application/json' });
    res.status(200).json({ ok: true, id: id, url: blob.url, pathname: pathname });
  } catch (e) {
    res.status(500).json({ error: 'حصلت مشكلة أثناء الرفع — حاول تاني' });
  }
}

module.exports = handler;
module.exports.safeName = safeName;
module.exports.extOf = extOf;
module.exports.MAX_BYTES = MAX_BYTES;
