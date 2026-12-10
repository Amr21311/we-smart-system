/* GET /api/forms-download — authenticated form download (Phase 4).
   ?file=<name>  built-in form file/part from the bundled forms/ directory
                 (strict name validation — no slashes, no traversal).
   ?blob=<path>  cloud form proxied from Vercel Blob after token check.
   Any valid role may download; unauthenticated requests get 401 and the
   static /forms/* URLs redirect here (vercel.json), so forms are never
   fetchable without login. Files are bundled via vercel.json includeFiles. */
const fs = require('fs');
const path = require('path');
const { denyUnlessAuthed } = require('./_auth');
const ratelimit = require('./_ratelimit');

const NAME_RE = /^[^\s\/\\][^\/\\]*$/;

function contentTypeOf(name) {
  const n = String(name || '').toLowerCase();
  if (/\.pdf(\.|$)/.test(n)) return 'application/pdf';
  if (/\.png$/.test(n)) return 'image/png';
  if (/\.jpe?g$/.test(n)) return 'image/jpeg';
  if (/\.docx$/.test(n)) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (/\.xlsx$/.test(n)) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (/\.b64\.\d+$/.test(n)) return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}

/* L6 (Phase 9): RFC 5987 Content-Disposition — ASCII fallback with
   quotes/backslashes/non-ASCII neutralized, plus filename*=UTF-8''
   carrying the exact (Arabic) name. */
function contentDisposition(name) {
  const raw = String(name || 'form');
  const ascii = raw.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_') || 'form';
  const encoded = encodeURIComponent(raw).replace(/['()*]/g, function (c) {
    return '%' + c.charCodeAt(0).toString(16).toUpperCase();
  });
  return 'attachment; filename="' + ascii + '"; filename*=UTF-8\'\'' + encoded;
}

function safeBuiltinName(name) {
  const n = String(name || '');
  if (!n || n.indexOf('..') !== -1 || !NAME_RE.test(n)) return null;
  return n;
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') { res.status(405).json({ error: 'الطريقة غير مدعومة' }); return; }
  if (await denyUnlessAuthed(req, res)) return;
  if (await ratelimit.enforce(req, res, 'forms-download', 120)) return;
  const q = req.query || {};
  try {
    if (q.blob) {
      const pathname = String(q.blob);
      if (!/^forms\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(pathname) || pathname.indexOf('..') !== -1) {
        res.status(400).json({ error: 'مسار النموذج غير صحيح' }); return;
      }
      const { list } = require('@vercel/blob');
      const r = await list({ prefix: pathname, limit: 5 });
      const b = (r.blobs || []).find(function (x) { return x.pathname === pathname; });
      if (!b) { res.status(404).json({ error: 'النموذج مش موجود' }); return; }
      const resp = await fetch(b.url);
      if (!resp.ok) { res.status(502).json({ error: 'تعذر تحميل النموذج' }); return; }
      const buf = Buffer.from(await resp.arrayBuffer());
      res.setHeader('Content-Type', contentTypeOf(pathname));
      res.setHeader('Content-Disposition', contentDisposition(pathname.split('/').pop()));
      res.status(200).send(buf);
      return;
    }
    const name = safeBuiltinName(q.file);
    if (!name) { res.status(400).json({ error: 'اسم الملف غير صحيح' }); return; }
    /* Vercel bundles forms/** via includeFiles; resolve from the project
       root (cwd on Vercel, repo layout in tests) with a __dirname fallback. */
    const candidates = [path.join(process.cwd(), 'forms', name), path.join(__dirname, '..', 'forms', name)];
    let buf = null;
    for (let i = 0; i < candidates.length && !buf; i++) {
      try { buf = fs.readFileSync(candidates[i]); } catch (e) {}
    }
    if (!buf) { res.status(404).json({ error: 'النموذج مش موجود' }); return; }
    res.setHeader('Content-Type', contentTypeOf(name));
    res.setHeader('Content-Disposition', contentDisposition(name));
    res.status(200).send(buf);
  } catch (e) {
    res.status(500).json({ error: 'تعذر تحميل النموذج' });
  }
}

module.exports = handler;
module.exports.safeBuiltinName = safeBuiltinName;
module.exports.contentTypeOf = contentTypeOf;
module.exports.contentDisposition = contentDisposition;
