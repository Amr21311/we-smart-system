/* GET /api/forms-list — public list of cloud forms (Vercel Blob).
   Blobs live under forms/; each form's metadata sidecar under forms-meta/<id>.json.
   Returns [{id, pathname, url, size, uploadedAt, title, division, purpose, filename}]. */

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
        url: b.url,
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
