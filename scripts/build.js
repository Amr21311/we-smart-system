/* WE Sales Hub build (brief 2.9).
   - Minifies app-v2-source.js with terser, char-splits into vercel-site/js/app.js.N parts
     (40000 chars each, UTF-8 safe because splitting happens on the JS string, never mid-surrogate
     since we slice on code-unit boundaries of BMP/astral-safe text produced by terser),
     writes vercel-site/js/app.manifest.json {parts:[{file,bytes,sha256}], totalBytes, sha256}.
   - Writes data/merged-v4.json server-only to vercel-site/api/_client-kb.json
     (Phase 4: served chunked by the authenticated /api/data endpoint; the
     public static output carries no knowledge data).
   - Stamps vercel-site/sw.js CACHE = 'wesmart-<yyyymmddhhmmss>' (Africa/Cairo wall time).
   Run: node scripts/build.js   (or: npm run build) */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function buildApp() {
  const terser = require('terser');
  const src = fs.readFileSync(path.join(ROOT, 'app-v2-source.js'), 'utf8');
  const out = await terser.minify(src, { compress: true, mangle: true });
  if (out.error) throw out.error;
  const code = out.code;
  const PART = 40000;
  const parts = [];
  for (let i = 0, n = 0; i < code.length; i += PART, n++) {
    const slice = code.slice(i, i + PART);
    const buf = Buffer.from(slice, 'utf8');
    const file = 'app.js.' + n;
    fs.writeFileSync(path.join(ROOT, 'vercel-site/js', file), buf);
    parts.push({ file: file, bytes: buf.length, sha256: sha256(buf) });
  }
  // remove stale higher-numbered parts from previous builds
  for (let n = parts.length; ; n++) {
    const p = path.join(ROOT, 'vercel-site/js', 'app.js.' + n);
    if (!fs.existsSync(p)) break;
    fs.unlinkSync(p);
  }
  const manifest = {
    parts: parts,
    totalBytes: parts.reduce((a, p) => a + p.bytes, 0),
    sha256: sha256(Buffer.from(code, 'utf8'))
  };
  fs.writeFileSync(path.join(ROOT, 'vercel-site/js/app.manifest.json'), JSON.stringify(manifest, null, 1));
  return manifest;
}

/* Phase 4 security closure: the KB is no longer emitted as public static
   files. The build writes it server-only to api/_client-kb.json (bundled
   into the /api/data function via require) and removes every stale public
   data file so the static output exposes no knowledge data. */
function buildData() {
  const raw = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
  const coach = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/sales-coach.json'), 'utf8'));
  const manifest = { chars: raw.length, sha256: sha256(Buffer.from(raw, 'utf8')) };
  const out = { text: raw, coach: coach, sha256: manifest.sha256, chars: raw.length };
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_client-kb.json'), JSON.stringify(out), 'utf8');
  const dataDir = path.join(ROOT, 'vercel-site/data');
  if (fs.existsSync(dataDir)) {
    fs.readdirSync(dataDir).forEach((f) => fs.unlinkSync(path.join(dataDir, f)));
    try { fs.rmdirSync(dataDir); } catch (e) {}
  }
  return manifest;
}

function stampSw() {
  const p = path.join(ROOT, 'vercel-site/sw.js');
  let sw = fs.readFileSync(p, 'utf8');
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Africa/Cairo' }));
  const pad = (x) => String(x).padStart(2, '0');
  const stamp = 'wesmart-' + now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds());
  sw = sw.replace(/var CACHE = 'wesmart-[^']*';/, "var CACHE = '" + stamp + "';");
  fs.writeFileSync(p, sw);
  return stamp;
}

/* CSP inline-script hash verification (fix2 item 2): recompute the sha256 of every
   inline <script> in the shipped index.html and fail the build unless the CSP in
   vercel.json carries exactly those hashes (no missing, no orphans). */
function verifyCspHashes() {
  const html = fs.readFileSync(path.join(ROOT, 'vercel-site/index.html'), 'utf8');
  const inline = [];
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    inline.push('sha256-' + crypto.createHash('sha256').update(Buffer.from(m[1], 'utf8')).digest('base64'));
  }
  const vj = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel-site/vercel.json'), 'utf8'));
  let csp = '';
  (vj.headers || []).forEach((h) => (h.headers || []).forEach((x) => { if (x.key === 'Content-Security-Policy') csp = x.value; }));
  if (!csp) throw new Error('CSP check: no Content-Security-Policy found in vercel.json');
  const inCsp = (csp.match(/'sha256-[A-Za-z0-9+/=]+'/g) || []).map((s) => s.slice(1, -1));
  const missing = inline.filter((h) => inCsp.indexOf(h) === -1);
  const orphans = inCsp.filter((h) => inline.indexOf(h) === -1);
  if (missing.length || orphans.length) {
    throw new Error('CSP hash mismatch — inline scripts missing from CSP: [' + missing.join(', ') + ']; orphan hashes in CSP: [' + orphans.join(', ') + ']. Regenerate hashes from vercel-site/index.html or move the scripts to external files.');
  }
  return inline.length;
}

/* Phase 3a: server KB copy for api/_kb.js — generated from the same source
   files the browser build uses, so server facts can never drift from the
   shipped knowledge data. */
function buildKbData() {
  const K = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8'));
  const coach = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/sales-coach.json'), 'utf8'));
  const out = {
    systems: K.systems,
    general: { codes: (K.general || {}).codes || [], procedures: (K.general || {}).procedures || [], fees: (K.general || {}).fees || [] },
    synonyms: K.synonyms || {},
    coach: (coach.scenarios || []).map((s) => ({ id: s.id, title: s.title, goal: s.goal, steps: s.steps, say: s.say, avoid: s.avoid, source: s.source }))
  };
  const txt = JSON.stringify(out);
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_kb-data.json'), txt, 'utf8');
  return { bytes: Buffer.byteLength(txt, 'utf8'), systems: out.systems.length, coach: out.coach.length };
}

(async () => {
  const textReg = require('./build-text-registry').writeRegistry();
  const cspScripts = verifyCspHashes();
  const app = await buildApp();
  const data = buildData();
  const kb = buildKbData();
  const stamp = stampSw();
  console.log('csp: inline-script hashes verified (' + cspScripts + ' inline script(s))');
  console.log('app: ' + app.parts.length + ' parts, ' + app.totalBytes + ' bytes');
  console.log('data: api/_client-kb.json (server-only), ' + data.chars + ' chars, sha256 ' + data.sha256.slice(0, 8));
  console.log('kb: api/_kb-data.json ' + kb.bytes + ' bytes (' + kb.systems + ' systems, ' + kb.coach + ' coach scenarios)');
  console.log('sw: ' + stamp);
  console.log('text-registry: ' + textReg.keys + ' keys from ' + textReg.totalSegments + ' static segments');
})().catch((e) => { console.error(e); process.exit(1); });
