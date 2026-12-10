/* GET /api/forms-list — authenticated list of cloud forms (Vercel Blob).
   Phase 4: requires a valid signed token (any role); the list is no longer
   public. Blobs live under forms/; metadata sidecars under forms-meta/<id>.json.
   Returns [{id, pathname, size, uploadedAt, title, division, purpose, filename}].
   H2 (Phase 9): the raw public blob `url` is NEVER returned — downloads
   go exclusively through the token-checked /api/forms-download proxy,
   so a leaked list response cannot become a permanent public link. */
const { denyUnlessAuthed } = require('./_auth');
const ratelimit = require('./_ratelimit');

function idFromPathname(pathname) {
  const base = String(pathname || '').split('/').pop() || '';
  const dash = base.indexOf('-');
  return dash > 0 ? base.slice(0, dash) : base;
}

/* Pure merge of blob list + metadata sidecars (unit-tested). */
function mergeForms(blobs, metas) {
  const byId = {};
  (metas || []).forEach(function (m) { if (m && m.id) byId[m.id] = m; });
  const byPath = {};
  (metas || []).forEach(function (m) { if (m && m.pathname) byPath[m.pathname] = m; });
  return (blobs || [])
    .filter(function (b) { return b && b.pathname && b.pathname.indexOf('forms/') === 0; })
    .map(function (b) {
      const id = idFromPathname(b.pathname);
      const m = byPath[b.pathname] || byId[id] || {};
      return {
        id: m.id || id,
        pathname: b.pathname,
        size: b.size || 0,
        uploadedAt: m.uploadedAt || b.uploadedAt || null,
        title: m.title || (b.pathname.split('/').pop() || 'نموذج'),
        division: m.division || 'GEN',
        purpose: m.purpose || '',
        filename: m.filename || (b.pathname.split('/').pop() || '')
      };
    })
    .sort(function (a, b) { return String(b.uploadedAt || '').localeCompare(String(a.uploadedAt || '')); });
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') { res.status(405).json({ error: 'الطريقة غير مدعومة' }); return; }
  if (await denyUnlessAuthed(req, res)) return;
  if (await ratelimit.enforce(req, res, 'forms-list', 120)) return;
  try {
    const { list } = require('@vercel/blob');
    const [files, metas] = await Promise.all([
      list({ prefix: 'forms/', limit: 1000 }),
      list({ prefix: 'forms-meta/', limit: 1000 })
    ]);
    const metaJsons = await Promise.all((metas.blobs || []).map(async function (b) {
      try {
        const r = await fetch(b.url);
        if (!r.ok) return null;
        return await r.json();
      } catch (e) { return null; }
    }));
    res.status(200).json(mergeForms(files.blobs || [], metaJsons.filter(Boolean)));
  } catch (e) {
    res.status(500).json({ error: 'تعذر تحميل قائمة النماذج السحابية' });
  }
}

module.exports = handler;
module.exports.mergeForms = mergeForms;
module.exports.idFromPathname = idFromPathname;
