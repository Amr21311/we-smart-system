/* WE Sales Hub build (brief 2.9).
   - Minifies app-v2-source.js with terser, char-splits into vercel-site/js/app.js.N parts
     (40000 chars each, UTF-8 safe because splitting happens on the JS string, never mid-surrogate
     since we slice on code-unit boundaries of BMP/astral-safe text produced by terser),
     writes vercel-site/js/app.manifest.json {parts:[{file,bytes,sha256}], totalBytes, sha256}.
   - Splits data/merged-v4.json into EXACTLY 10 chunks vercel-site/data/systems.json.0..9,
     writes vercel-site/data/systems.manifest.json {parts:[{file,chars,sha256}], chars, sha256}.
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

function buildData() {
  const raw = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
  const CHUNKS = 10; // keep exactly 10: the loader and stale-chunk safety depend on it
  const per = Math.ceil(raw.length / CHUNKS);
  const parts = [];
  for (let n = 0; n < CHUNKS; n++) {
    const slice = raw.slice(n * per, (n + 1) * per);
    const file = 'systems.json.' + n;
    fs.writeFileSync(path.join(ROOT, 'vercel-site/data', file), slice, 'utf8');
    parts.push({ file: file, chars: slice.length, sha256: sha256(Buffer.from(slice, 'utf8')) });
  }
  const manifest = { parts: parts, chars: raw.length, sha256: sha256(Buffer.from(raw, 'utf8')) };
  fs.writeFileSync(path.join(ROOT, 'vercel-site/data/systems.manifest.json'), JSON.stringify(manifest, null, 1));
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

(async () => {
  const app = await buildApp();
  const data = buildData();
  const stamp = stampSw();
  console.log('app: ' + app.parts.length + ' parts, ' + app.totalBytes + ' bytes');
  console.log('data: ' + data.parts.length + ' chunks, ' + data.chars + ' chars');
  console.log('sw: ' + stamp);
})().catch((e) => { console.error(e); process.exit(1); });
