/* GET /api/data?part=manifest|0..9|coach — authenticated knowledge delivery
   (Phase 4 security closure, Amr's approved option ب).
   The KB no longer ships as public static files: the build writes it to
   api/_client-kb.json (server-only) and this endpoint serves it in the same
   10-chunk + manifest protocol the client loader already speaks, but only
   to requests carrying a valid signed token (any role). The service worker
   caches these authenticated responses for offline use after login. */
const crypto = require('crypto');
const { denyUnlessAuthed } = require('./_auth');

let KB = null;
function kb() {
  if (!KB) KB = require('./_client-kb.json');
  return KB;
}

const CHUNKS = 10;
function chunkOf(text, n) {
  const per = Math.ceil(text.length / CHUNKS);
  return text.slice(n * per, (n + 1) * per);
}

function manifest() {
  const text = kb().text;
  const parts = [];
  for (let n = 0; n < CHUNKS; n++) {
    const slice = chunkOf(text, n);
    parts.push({ file: 'systems.json.' + n, chars: slice.length, sha256: crypto.createHash('sha256').update(Buffer.from(slice, 'utf8')).digest('hex') });
  }
  return { parts: parts, chars: text.length, sha256: kb().sha256 };
}

async function handler(req, res) {
  if (req.method !== 'GET') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  if (denyUnlessAuthed(req, res)) return;
  res.setHeader('Cache-Control', 'private, max-age=0');
  const part = String((req.query && req.query.part) || 'manifest');
  try {
    if (part === 'manifest') { res.status(200).json(manifest()); return; }
    if (part === 'coach') { res.status(200).json(kb().coach || null); return; }
    if (/^[0-9]$/.test(part)) {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.status(200).send(chunkOf(kb().text, parseInt(part, 10)));
      return;
    }
    res.status(404).json({ ok: false, reason: 'not_found' });
  } catch (e) {
    res.status(500).json({ ok: false, reason: 'kb_unavailable' });
  }
}

module.exports = handler;
module.exports._manifest = manifest;
module.exports._chunkOf = chunkOf;
