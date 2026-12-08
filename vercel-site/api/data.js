/* GET /api/data?part=manifest|0..9|coach — authenticated knowledge delivery
   (Phase 4 security closure; Phase 2 central KB).
   The build writes the PROVENANCE-SCRUBBED employee KB to
   api/_client-kb.json (server-only). At request time this endpoint
   overlays the unified fact store: the served text carries kb_version,
   admin_layer (classic editor layer) and num_overrides, so every
   employee sees exactly what the admin published — no local-only truth.
   The manifest carries kb_version; clients key chunk URLs by it, so a
   version bump invalidates stale service-worker chunks. The served text
   is cached per kb_version. */
const crypto = require('crypto');
const { denyUnlessAuthed } = require('./_auth');
const factstore = require('./_factstore');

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

let _servedCache = null;
async function servedText() {
  const counter = await factstore.getVersion();
  const version = factstore.kbVersionString(counter);
  if (_servedCache && _servedCache.version === version) return _servedCache;
  const base = JSON.parse(kb().text);
  base.kb_version = version;
  base.admin_layer = await factstore.adminLayer();
  base.num_overrides = await factstore.numProjection();
  const text = JSON.stringify(base);
  _servedCache = {
    version: version,
    text: text,
    sha256: crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
  };
  return _servedCache;
}

async function manifest() {
  const served = await servedText();
  const text = served.text;
  const parts = [];
  for (let n = 0; n < CHUNKS; n++) {
    const slice = chunkOf(text, n);
    parts.push({ file: 'systems.json.' + n, chars: slice.length, sha256: crypto.createHash('sha256').update(Buffer.from(slice, 'utf8')).digest('hex') });
  }
  return { parts: parts, chars: text.length, sha256: served.sha256, kb_version: served.version };
}

async function handler(req, res) {
  if (req.method !== 'GET') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  if (denyUnlessAuthed(req, res)) return;
  res.setHeader('Cache-Control', 'private, max-age=0');
  const part = String((req.query && req.query.part) || 'manifest');
  try {
    if (part === 'manifest') { res.status(200).json(await manifest()); return; }
    if (part === 'coach') { res.status(200).json(kb().coach || null); return; }
    if (/^[0-9]$/.test(part)) {
      const served = await servedText();
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.status(200).send(chunkOf(served.text, parseInt(part, 10)));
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
module.exports._servedText = servedText;
