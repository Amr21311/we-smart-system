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
const audit = require('./_audit');
const ratelimit = require('./_ratelimit');

/* Phase 4: expiry materialization on the read path. Effective status
   is computed on every read, but materializing Published→Expired
   bumps kb_version so client chunk caches invalidate the day an
   offer expires. Runs at most once per Cairo calendar day per
   instance; every materialized expiry is audit-logged. */
let _sweepDay = '';
async function sweepIfNewDay() {
  const today = factstore.todayCairo();
  if (_sweepDay === today) return;
  _sweepDay = today;
  try {
    const swept = await factstore.sweepExpired('system');
    for (const k of swept) await audit.log('system', 'fact_expire', k, { fact_key: k.replace(/^meta:/, ''), why: 'انتهاء صلاحية تلقائي بتاريخ ' + today });
  } catch (e) { _sweepDay = ''; }
}

/* Employee-safe conflict overlay: registry projection + admin
   resolutions (status/adopted/resolution only — evidence stays
   internal to the admin worklist). */
function overlayConflicts(baseConflicts, resolutions) {
  return (baseConflicts || []).map(function (c) {
    const r = resolutions && resolutions[c.id];
    if (!r) return c;
    if (r.status === 'resolved') {
      return Object.assign({}, c, {
        status: 'resolved',
        adopted: r.adopted != null ? r.adopted : c.adopted,
        resolution: r.resolution != null ? r.resolution : c.resolution
      });
    }
    return Object.assign({}, c, { status: 'open' });
  });
}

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
  await sweepIfNewDay();
  const counter = await factstore.getVersion();
  const version = factstore.kbVersionString(counter);
  const cacheKey = version + '|' + factstore.todayCairo();
  if (_servedCache && _servedCache.version === cacheKey) return _servedCache;
  const base = JSON.parse(kb().text);
  base.kb_version = version;
  base.admin_layer = await factstore.adminLayer();
  base.num_overrides = await factstore.numProjection();
  /* Phase 4: validity projection + conflict-resolution overlay */
  const records = await factstore.getAllRecords();
  base.fact_validity = factstore.validityProjection(records, factstore.metaFacts(), factstore.recordKeyForFact);
  base.conflicts = overlayConflicts(base.conflicts, factstore.conflictResolutions(records));
  /* Phase هـ/ط browser transport: admin codeop:* decisions ride the
     served payload as a minimal display projection (operation/
     approval only — audit why/who stays admin-side) so the browser
     code-display lanes apply the same policy as the server.
     setFact bumps kb_version, so chunk caches invalidate on change. */
  base.code_decisions = {};
  Object.keys(records || {}).forEach(function (k) {
    if (k.indexOf('codeop:') !== 0) return;
    var v = (records[k] && records[k].value) || {};
    base.code_decisions[k] = { value: {
      code_id: v.code_id || k.slice(7), decision: v.decision || null,
      operation: v.operation || null, product_id: v.product_id || null,
      evidence_type: v.evidence_type || null, approval_status: v.approval_status || null,
      code_value_snapshot: v.code_value_snapshot != null ? v.code_value_snapshot : null,
      last_reviewed: v.last_reviewed || null
    } };
  });
  const text = JSON.stringify(base);
  _servedCache = {
    version: cacheKey,
    kb_version: version,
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
  return { parts: parts, chars: text.length, sha256: served.sha256, kb_version: served.kb_version || served.version };
}

async function handler(req, res) {
  if (req.method !== 'GET') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  if (await denyUnlessAuthed(req, res)) return;
  if (await ratelimit.enforce(req, res, 'data', 240)) return;
  res.setHeader('Cache-Control', 'private, max-age=0');
  const part = String((req.query && req.query.part) || 'manifest');
  try {
    if (part === 'manifest') { res.status(200).json(await manifest()); return; }
    /* Phase 9 perf P10: single-response knowledge load — manifest +
       full served text + coach in one envelope, replacing 12 requests
       on first load. The client verifies chars + SHA-256 before
       accepting and falls back to the chunked path on any mismatch.
       Same auth + rate limit + provenance scrubbing as every part. */
    if (part === 'all') {
      const served = await servedText();
      const coach = JSON.parse(JSON.stringify(kb().coach || null));
      if (coach && typeof coach === 'object') {
        coach.kb_version = served.kb_version;
        coach.reviewed_at = '2026-12-05';
        coach.phase5_note = 'أي رقم سوقي/تاريخي في الدليل لا يُعرض كعرض حالي إلا لو طابق باقة حالية قابلة للترشيح في قاعدة المعرفة.';
        const base = JSON.parse(served.text);
        coach.fact_validity = base.fact_validity || null;
      }
      let _bm = { build: null, builtAt: null };
      try { _bm = require('./_build.json'); } catch (e) {}
      res.status(200).json({ ok: true, kb_version: served.kb_version, sha256: served.sha256, chars: served.text.length, text: served.text, coach: coach, build: _bm.build, builtAt: _bm.builtAt });
      return;
    }
    if (part === 'coach') {
      const served = await servedText();
      const coach = JSON.parse(JSON.stringify(kb().coach || null));
      if (coach && typeof coach === 'object') {
        coach.kb_version = served.kb_version;
        coach.reviewed_at = '2026-12-05';
        coach.phase5_note = 'أي رقم سوقي/تاريخي في الدليل لا يُعرض كعرض حالي إلا لو طابق باقة حالية قابلة للترشيح في قاعدة المعرفة.';
        const base = JSON.parse(served.text);
        coach.fact_validity = base.fact_validity || null;
      }
      res.status(200).json(coach); return;
    }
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
