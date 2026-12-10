// Build-time fetch of pinned pdf.js standard fonts + cmaps (self-hosted at runtime).
// Repo cannot carry these binaries through the push tool; Vercel fetches them at build.
const fs = require('fs');
(async () => {
  try {
    const r = await fetch('https://data.jsdelivr.com/v1/package/npm/pdfjs-dist@4.2.67/flat');
    const j = await r.json();
    const files = j.files.map(f => f.name).filter(n => n.startsWith('/standard_fonts/') || n.startsWith('/cmaps/'));
    let ok = 0;
    for (const n of files) {
      const dest = 'js/vendor' + n;
      fs.mkdirSync(dest.split('/').slice(0, -1).join('/'), { recursive: true });
      const res = await fetch('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.2.67' + n);
      if (!res.ok) { console.warn('skip', n, res.status); continue; }
      fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
      ok++;
    }
    console.log('pdf.js assets fetched:', ok, '/', files.length);
  } catch (e) {
    console.warn('pdf.js asset fetch failed (continuing without):', e.message);
  }
})();
