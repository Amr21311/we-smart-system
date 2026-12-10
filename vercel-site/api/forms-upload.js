/* POST /api/forms-upload — admin-only cloud form upload (Vercel Blob).
   Auth (Phase 4): signed admin token in the Authorization header — the
   password-in-body flow is retired. Body: {title, division, purpose,
   filename, contentBase64}. Content is validated by MAGIC BYTES against the
   declared extension (PDF %PDF-, PNG, JPEG, Office/ZIP PK\x03\x04); a
   mismatched or unknown signature is rejected. Size cap 3.2MB decoded. */
const crypto = require('crypto');
const { denyUnlessAuthed } = require('./_auth');
const audit = require('./_audit');
const ratelimit = require('./_ratelimit');

const MAX_BYTES = Math.floor(3.2 * 1024 * 1024);
const EXT_TYPES = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  zip: 'application/zip'
};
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

/* H2 (Phase 9): >=12-char cryptographically random pathname segment
   (18 hex chars = 72 bits) so blob pathnames are unguessable; the
   raw blob URL is never returned to any client. */
function makeId() {
  return crypto.randomBytes(9).toString('hex');
}

/* Magic-byte signature check: the file's real type must match its extension. */
function magicOk(ext, buf) {
  if (!buf || buf.length < 4) return false;
  if (ext === 'pdf') return buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46; // %PDF
  if (ext === 'png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (ext === 'jpg' || ext === 'jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (ext === 'docx' || ext === 'xlsx' || ext === 'zip') return buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04; // PK\x03\x04
  return false;
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ error: 'الطريقة غير مدعومة' }); return; }
  if (await denyUnlessAuthed(req, res, 'admin')) return;
  if (await ratelimit.enforce(req, res, 'forms-upload', 30)) return;
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body || '{}'); } catch (e) { res.status(400).json({ error: 'بيانات غير صحيحة' }); return; }
  }
  body = body || {};
  try {
    const title = String(body.title || '').trim();
    if (!title) { res.status(400).json({ error: 'اكتب عنوان النموذج' }); return; }
    const ext = extOf(body.filename);
    if (!EXT_TYPES[ext]) { res.status(400).json({ error: 'نوع الملف غير مدعوم — المسموح PDF أو PNG أو JPG أو Word أو Excel' }); return; }
    if (!body.contentBase64) { res.status(400).json({ error: 'لم يصل ملف النموذج' }); return; }
    const buf = Buffer.from(String(body.contentBase64), 'base64');
    if (!buf.length) { res.status(400).json({ error: 'الملف فارغ' }); return; }
    if (buf.length > MAX_BYTES) {
      res.status(413).json({ error: 'الملف كبير — الحد الأقصى حوالي 3 ميجا. صغّر حجم الملف وحاول تاني' });
      return;
    }
    if (!magicOk(ext, buf)) {
      res.status(400).json({ error: 'محتوى الملف مش مطابق لامتداده — تأكد إن الملف سليم وحاول تاني' });
      return;
    }
    const division = DIVISIONS.indexOf(body.division) !== -1 ? body.division : 'GEN';
    const id = makeId();
    const pathname = 'forms/' + id + '-' + safeName(body.filename);
    const { put } = require('@vercel/blob');
    await put(pathname, buf, { access: 'public', contentType: EXT_TYPES[ext] });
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
    await audit.log('admin', 'form_upload', title + ' (' + pathname + ')');
    res.status(200).json({ ok: true, id: id, pathname: pathname });
  } catch (e) {
    res.status(500).json({ error: 'حصلت مشكلة أثناء الرفع — حاول تاني' });
  }
}

module.exports = handler;
module.exports.makeId = makeId;
module.exports.safeName = safeName;
module.exports.extOf = extOf;
module.exports.magicOk = magicOk;
module.exports.MAX_BYTES = MAX_BYTES;
