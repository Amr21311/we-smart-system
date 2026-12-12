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
   data file so the static output exposes no knowledge data.
   Phase 2 (L1/M1/M3): the employee base is PROVENANCE-SCRUBBED (no
   source_page/pages/internal notes), carries the materialized
   billing_group per package and the conflict-registry employee
   projection. merged-v4.json itself is never modified — its SHA is
   verified here and the build fails if it drifted. The leak check
   fails the build if any provenance marker survives the scrub. */
const MERGED_V4_SHA = '48efd8318ffe2d30824f9b320cb1f00f0250b4ddd67d0db0edce3e712df125d8';
function buildData() {
  const raw = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
  const rawSha = sha256(Buffer.from(raw, 'utf8'));
  if (rawSha !== MERGED_V4_SHA) {
    throw new Error('merged-v4.json SHA drifted: expected ' + MERGED_V4_SHA + ', got ' + rawSha + ' — the base layer must stay untouched (Phase 2 constraint).');
  }
  const K = JSON.parse(raw);
  /* Weekly te.eg overlay: latest official prices/dates from
     data/official-prices.json on the parsed copy only (base file immutable). */
  require('./official-overlay').applyOfficialOverlay(K);
  const { buildKbMetadata, writeKbFiles } = require('./build-kb-metadata');
  const { scrubKb, leakCheck } = require('./kb-scrub');
  const built = buildKbMetadata(K);
  const employee = scrubKb(K, { billingByPkg: built.billingByPkg, uncertainByPkg: built.uncertainByPkg, categoryByPkg: built.categoryByPkg, systemCategories: built.systemCategories, conflicts: built.employeeConflicts });
  const text = JSON.stringify(employee);
  leakCheck(text, 'employee KB payload (_client-kb.json)');
  const kbVersionBase = 'kb-' + sha256(Buffer.from(text, 'utf8')).slice(0, 12);
  writeKbFiles(kbVersionBase);
  const coach = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/sales-coach.json'), 'utf8'));
  const manifest = { chars: text.length, sha256: sha256(Buffer.from(text, 'utf8')) };
  const out = { text: text, coach: coach, sha256: manifest.sha256, chars: text.length, kb_version_base: kbVersionBase };
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_client-kb.json'), JSON.stringify(out), 'utf8');
  const dataDir = path.join(ROOT, 'vercel-site/data');
  if (fs.existsSync(dataDir)) {
    fs.readdirSync(dataDir).forEach((f) => fs.unlinkSync(path.join(dataDir, f)));
    try { fs.rmdirSync(dataDir); } catch (e) {}
  }
  return Object.assign(manifest, {
    kbVersionBase: kbVersionBase,
    facts: built.metadata.counts.facts,
    conflictsOpen: built.metadata.counts.conflicts_open,
    billingMaterialized: built.metadata.counts.billing_null_materialized
  });
}

function stampSw(appParts) {
  const p = path.join(ROOT, 'vercel-site/sw.js');
  let sw = fs.readFileSync(p, 'utf8');
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Africa/Cairo' }));
  const pad = (x) => String(x).padStart(2, '0');
  const stamp = 'wesmart-' + now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds());
  sw = sw.replace(/var CACHE = 'wesmart-[^']*';/, "var CACHE = '" + stamp + "';");
  /* Phase 9 (P6): keep the precached app.js.* part list in sync with the
     parts this build actually emitted, between the APP_PARTS markers. */
  if (appParts && appParts.length) {
    const list = appParts.map((f) => "'js/" + f + "'").join(', ');
    sw = sw.replace(/\/\*APP_PARTS\*\/[\s\S]*?\/\*\/APP_PARTS\*\//, '/*APP_PARTS*/' + list + '/*/APP_PARTS*/');
  }
  /* 5.0-0 (Phase ج flag): derive the precached eager-script list from
     index.html itself, between the CORE_MIN markers, so a newly added
     eager script (metric-core, query-core) can never again be missing
     from the offline boot shell. Admin-only lazy scripts are not in
     index.html and stay runtime-cached. */
  const indexHtml = fs.readFileSync(path.join(ROOT, 'vercel-site/index.html'), 'utf8');
  const eagerMin = [];
  const minRe = /<script[^>]+src="(js\/min\/[\w-]+\.js)"/g;
  let mm;
  /* 5.0-5 precache discipline: xlsx-loader + sw-register are eager
     tags but not boot-shell critical — runtime SWR caches them on
     first online visit; excluding them keeps precache <= 450,000. */
  const PRECACHE_EXCLUDE = { 'js/min/xlsx-loader.js': 1, 'js/min/sw-register.js': 1 };
  while ((mm = minRe.exec(indexHtml)) !== null) { if (eagerMin.indexOf(mm[1]) === -1 && !PRECACHE_EXCLUDE[mm[1]]) eagerMin.push(mm[1]); }
  if (!eagerMin.length) throw new Error('build: no eager js/min scripts found in index.html for SW CORE');
  const minList = eagerMin.map((f) => "'" + f + "'").join(', ');
  sw = sw.replace(/\/\*CORE_MIN\*\/[\s\S]*?\/\*\/CORE_MIN\*\//, '/*CORE_MIN*/' + minList + '/*/CORE_MIN*/');
  fs.writeFileSync(p, sw);
  /* Runtime-integrity: one build identity for FE, API and diagnostics.
     build.json is fetched no-cache by the client for the FE↔API↔KB
     compatibility check; api/_build.json is the server's copy. */
  const buildMeta = JSON.stringify({ build: stamp, builtAt: new Date().toISOString() });
  fs.writeFileSync(path.join(ROOT, 'vercel-site/build.json'), buildMeta);
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_build.json'), buildMeta);
  return stamp;
}

/* Phase 9 perf (P4): minified copies of the readable js/* sources.
   Sources stay readable (tests require them directly); the site loads
   js/min/*.js. Terser mangles only IIFE-local names — cross-file
   globals are window properties and are never renamed. */
const MINIFY_FILES = ['theme-init', 'xlsx-loader', 'auth', 'metric-core', 'store', 'parser', 'query-core', 'needs-core', 'reco-core', 'context-core', 'graph-core', 'procedures-core', 'sales-core', 'code-db-core', 'code-db-data', 'search', 'advisor', 'chat', 'forms', 'doccore', 'docengine', 'quality-core', 'kbadmin', 'admin', 'text-registry', 'textedit', 'app-loader', 'sw-register'];

/* AI CORE 4.0 Phase أ: canonical typed query analyzer. The single
   source scripts/query-core-source.js is copied byte-identically to
   the browser (js/query-core.js, loaded before search.js/chat.js)
   and the server (api/_query-core.js) so understanding can never
   drift between copies. tests/query-core-test.js enforces parity. */
function buildQueryCore() {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/query-core-source.js'), 'utf8');
  const header = '/* GENERATED by scripts/build.js from scripts/query-core-source.js — do not edit. */\n';
  const out = header + src;
  fs.writeFileSync(path.join(ROOT, 'vercel-site/js/query-core.js'), out, 'utf8');
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_query-core.js'), out, 'utf8');
  return { bytes: Buffer.byteLength(out, 'utf8'), sha256: sha256(Buffer.from(out, 'utf8')).slice(0, 12) };
}

/* AI 5.0-1: Customer Needs Understanding Engine core. The single
   source scripts/needs-core-source.js is copied byte-identically to
   the browser (js/needs-core.js, loaded before chat.js) and the
   server (api/_needs-core.js). tests/needs-core-test.js enforces
   parity + the 8 brief acceptance examples. */
function buildNeedsCore() {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/needs-core-source.js'), 'utf8');
  const header = '/* GENERATED by scripts/build.js from scripts/needs-core-source.js — do not edit. */\n';
  const out = header + src;
  fs.writeFileSync(path.join(ROOT, 'vercel-site/js/needs-core.js'), out, 'utf8');
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_needs-core.js'), out, 'utf8');
  return { bytes: Buffer.byteLength(out, 'utf8'), sha256: sha256(Buffer.from(out, 'utf8')).slice(0, 12) };
}

/* AI 5.0-2: Intelligent Recommendation Engine core. Single source
   scripts/reco-core-source.js copied byte-identically to browser
   (js/reco-core.js) and server (api/_reco-core.js).
   tests/reco-core-test.js enforces parity + mode behavior. */
function buildRecoCore() {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/reco-core-source.js'), 'utf8');
  const header = '/* GENERATED by scripts/build.js from scripts/reco-core-source.js — do not edit. */\n';
  const out = header + src;
  fs.writeFileSync(path.join(ROOT, 'vercel-site/js/reco-core.js'), out, 'utf8');
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_reco-core.js'), out, 'utf8');
  return { bytes: Buffer.byteLength(out, 'utf8'), sha256: sha256(Buffer.from(out, 'utf8')).slice(0, 12) };
}

/* AI 5.0-3: Advanced Context Manager core. Single source
   scripts/context-core-source.js copied byte-identically to browser
   (js/context-core.js) and server (api/_context-core.js).
   tests/context-core-test.js enforces parity + state behavior. */
function buildContextCore() {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/context-core-source.js'), 'utf8');
  const header = '/* GENERATED by scripts/build.js from scripts/context-core-source.js — do not edit. */\n';
  const out = header + src;
  fs.writeFileSync(path.join(ROOT, 'vercel-site/js/context-core.js'), out, 'utf8');
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_context-core.js'), out, 'utf8');
  return { bytes: Buffer.byteLength(out, 'utf8'), sha256: sha256(Buffer.from(out, 'utf8')).slice(0, 12) };
}

/* AI 5.0-4: Knowledge Graph core. Single source
   scripts/graph-core-source.js copied byte-identically to browser
   (js/graph-core.js) and server (api/_graph-core.js). The derived
   api/_graph.json artifact is emitted by buildGraphArtifact below
   (after the canonical schema/KB/code-db artifacts exist).
   tests/graph-integrity-test.js enforces parity + freshness. */
function buildGraphCore() {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/graph-core-source.js'), 'utf8');
  const header = '/* GENERATED by scripts/build.js from scripts/graph-core-source.js — do not edit. */\n';
  const out = header + src;
  fs.writeFileSync(path.join(ROOT, 'vercel-site/js/graph-core.js'), out, 'utf8');
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_graph-core.js'), out, 'utf8');
  return { bytes: Buffer.byteLength(out, 'utf8'), sha256: sha256(Buffer.from(out, 'utf8')).slice(0, 12) };
}

/* AI 5.0-5: Procedures Assistant core. Single source
   scripts/procedures-core-source.js copied byte-identically to
   browser (js/procedures-core.js, lazy-loaded by chat.js) and
   server (api/_procedures-core.js). tests/procedures-core-test.js
   enforces parity + canonical reconciliation. */
function buildProceduresCore() {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/procedures-core-source.js'), 'utf8');
  const glue = fs.readFileSync(path.join(ROOT, 'scripts/procedures-glue-source.js'), 'utf8');
  const header = '/* GENERATED by scripts/build.js from scripts/procedures-core-source.js + scripts/procedures-glue-source.js — do not edit. */\n';
  const out = header + src + '\n' + glue;
  fs.writeFileSync(path.join(ROOT, 'vercel-site/js/procedures-core.js'), out, 'utf8');
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_procedures-core.js'), out, 'utf8');
  return { bytes: Buffer.byteLength(out, 'utf8'), sha256: sha256(Buffer.from(out, 'utf8')).slice(0, 12) };
}

/* AI 5.0-6: Sales Intelligence core. Single source
   scripts/sales-core-source.js + scripts/sales-glue-source.js copied
   byte-identically to browser (js/sales-core.js, lazy-loaded by
   chat.js) and server (api/_sales-core.js).
   tests/sales-intelligence-test.js enforces parity + fit/claims. */
function buildSalesCore() {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/sales-core-source.js'), 'utf8');
  const glue = fs.readFileSync(path.join(ROOT, 'scripts/sales-glue-source.js'), 'utf8');
  const header = '/* GENERATED by scripts/build.js from scripts/sales-core-source.js + scripts/sales-glue-source.js — do not edit. */\n';
  const out = header + src + '\n' + glue;
  fs.writeFileSync(path.join(ROOT, 'vercel-site/js/sales-core.js'), out, 'utf8');
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_sales-core.js'), out, 'utf8');
  return { bytes: Buffer.byteLength(out, 'utf8'), sha256: sha256(Buffer.from(out, 'utf8')).slice(0, 12) };
}

/* AI 5.0-7: Quality & Learning Center core. Single source
   scripts/quality-core-source.js copied byte-identically to browser
   (js/quality-core.js, admin-lazy bundle only — never eager, never
   precached) and server (api/_quality-core.js).
   tests/quality-center-test.js enforces parity + metric math. */
function buildQualityCore() {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/quality-core-source.js'), 'utf8');
  const header = '/* GENERATED by scripts/build.js from scripts/quality-core-source.js — do not edit. */\n';
  const out = header + src;
  fs.writeFileSync(path.join(ROOT, 'vercel-site/js/quality-core.js'), out, 'utf8');
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_quality-core.js'), out, 'utf8');
  return { bytes: Buffer.byteLength(out, 'utf8'), sha256: sha256(Buffer.from(out, 'utf8')).slice(0, 12) };
}

/* AI CORE 4.0 Phase ج: canonical metric contract. The single source
   scripts/metric-core-source.js is copied byte-identically to the
   browser (js/metric-core.js, loaded before store.js) and the
   server (api/_metric-core.js) so every ranking/comparison/budget
   number is computed by one contract on both sides.
   tests/metric-core-test.js enforces parity. */
function buildMetricCore() {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/metric-core-source.js'), 'utf8');
  const header = '/* GENERATED by scripts/build.js from scripts/metric-core-source.js — do not edit. */\n';
  const out = header + src;
  fs.writeFileSync(path.join(ROOT, 'vercel-site/js/metric-core.js'), out, 'utf8');
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_metric-core.js'), out, 'utf8');
  return { bytes: Buffer.byteLength(out, 'utf8'), sha256: sha256(Buffer.from(out, 'utf8')).slice(0, 12) };
}

/* AI CORE 4.0 Phase هـ (Wave 3 wiring): canonical code display-policy
   core. The single source scripts/code-db-core-source.js is copied
   byte-identically to the browser (js/code-db-core.js, loaded before
   chat.js) and the server (api/_code-db-core.js) so code-answer
   decisions can never drift between copies.
   tests/code-display-test.js enforces parity. */
function buildCodeDbCore() {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/code-db-core-source.js'), 'utf8');
  const header = '/* GENERATED by scripts/build.js from scripts/code-db-core-source.js — do not edit. */\n';
  const out = header + src;
  fs.writeFileSync(path.join(ROOT, 'vercel-site/js/code-db-core.js'), out, 'utf8');
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_code-db-core.js'), out, 'utf8');
  return { bytes: Buffer.byteLength(out, 'utf8'), sha256: sha256(Buffer.from(out, 'utf8')).slice(0, 12) };
}

/* Phase هـ browser data: compact code-db projection the chat display
   policy consumes (approval/operation lanes only — every code string
   is copied verbatim from data/code-db.json, never re-valued). The
   server keeps the full api/_code-db.json (byte-identical copy of
   data/code-db.json, refreshed here so parity cannot drift). */
function buildCodeDbData() {
  const zlib = require('zlib');
  const raw = fs.readFileSync(path.join(ROOT, 'data/code-db.json'), 'utf8');
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_code-db.json'), raw, 'utf8');
  const db = JSON.parse(raw);
  /* Slim projection: system_name_ar/service_line/successor are
     uniform per system — ship them once in a systems map; the core
     hydrates them back so browser projections stay byte-identical
     to the full server artifact. general_category varies per
     entity and stays inline. */
  const systems = {};
  (db.entities || []).forEach((e) => {
    const k = e.system_id || '';
    if (!systems[k]) systems[k] = { system_name_ar: e.system_name_ar, service_line: e.service_line, successor: e.successor };
  });
  const compact = (db.entities || []).map((e) => ({
    code_id: e.code_id, code: e.code, usage: e.usage,
    system_id: e.system_id,
    general_category: e.general_category,
    operation: e.operation, operation_candidates: e.operation_candidates,
    approval_status: e.approval_status, confidence: e.confidence,
    product_id: e.product_id, product_link_candidates: e.product_link_candidates,
    aliases: e.aliases, validity: e.validity
  }));
  const js = '/* GENERATED by scripts/build.js from data/code-db.json — do not edit. */\n' +
    '(function (root) { root.WECodeDbData = { entities: ' + JSON.stringify(compact) + ', systems: ' + JSON.stringify(systems) + ' }; })(typeof window !== \'undefined\' ? window : globalThis);\n';
  fs.writeFileSync(path.join(ROOT, 'vercel-site/js/code-db-data.js'), js, 'utf8');
  return { entities: compact.length, bytes: Buffer.byteLength(js, 'utf8'), gzip: zlib.gzipSync(Buffer.from(js, 'utf8'), { level: 9 }).length };
}
async function buildMinified() {
  const terser = require('terser');
  const zlib = require('zlib');
  const outDir = path.join(ROOT, 'vercel-site/js/min');
  fs.mkdirSync(outDir, { recursive: true });
  let rawTotal = 0, minTotal = 0, gzRaw = 0, gzMin = 0;
  for (const name of MINIFY_FILES) {
    const srcPath = path.join(ROOT, 'vercel-site/js', name + '.js');
    const src = fs.readFileSync(srcPath, 'utf8');
    const out = await terser.minify(src, { compress: true, mangle: true });
    if (out.error) throw out.error;
    fs.writeFileSync(path.join(outDir, name + '.js'), out.code, 'utf8');
    rawTotal += Buffer.byteLength(src, 'utf8');
    minTotal += Buffer.byteLength(out.code, 'utf8');
    gzRaw += zlib.gzipSync(Buffer.from(src, 'utf8'), { level: 9 }).length;
    gzMin += zlib.gzipSync(Buffer.from(out.code, 'utf8'), { level: 9 }).length;
  }
  return { files: MINIFY_FILES.length, rawTotal, minTotal, gzRaw, gzMin };
}

/* Phase 9 perf (P5): prebuilt server retrieval index. Generated from
   the runtime builder over the _kb-data.json this build just wrote;
   _retrieval.js uses it only when its kb_fingerprint matches the live
   KB exactly (admin overrides fall back to the runtime build). */
function buildRetrievalIndex() {
  const zlib = require('zlib');
  ['../vercel-site/api/_retrieval', '../vercel-site/api/_kb', '../vercel-site/api/_kb-data.json', '../vercel-site/api/_retrieval-index.json', '../vercel-site/api/_code-db-core', '../vercel-site/api/_code-db.json', '../vercel-site/api/_product-schema-slim.json'].forEach((m) => {
    try { delete require.cache[require.resolve(m)]; } catch (e) {}
  });
  const R = require('../vercel-site/api/_retrieval');
  const ser = R._serializeIndex();
  if (!ser) throw new Error('retrieval index serialization failed (KB unavailable)');
  const txt = JSON.stringify(ser);
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_retrieval-index.json'), txt, 'utf8');
  return { docs: ser.docs.length, bytes: Buffer.byteLength(txt, 'utf8'), gzip: zlib.gzipSync(Buffer.from(txt, 'utf8'), { level: 9 }).length };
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
  require('./official-overlay').applyOfficialOverlay(K);
  const coach = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/sales-coach.json'), 'utf8'));
  const { buildKbMetadata } = require('./build-kb-metadata');
  const { scrubKb, leakCheck } = require('./kb-scrub');
  const built = buildKbMetadata(K);
  /* server KB copy: same scrub + billing bake as the employee payload
     (facts rendered from it must never carry provenance either) */
  const scrubbed = scrubKb(K, { billingByPkg: built.billingByPkg, uncertainByPkg: built.uncertainByPkg, categoryByPkg: built.categoryByPkg, systemCategories: built.systemCategories, conflicts: built.employeeConflicts });
  const out = {
    systems: scrubbed.systems,
    general: { codes: (scrubbed.general || {}).codes || [], procedures: (scrubbed.general || {}).procedures || [], fees: (scrubbed.general || {}).fees || [], forms: (scrubbed.general || {}).forms || [] },
    divisions: (scrubbed.divisions || []).map((d) => ({ id: d.id, name_ar: d.name_ar, name_en: d.name_en || '', description: d.description || '', icon: d.icon || '' })),
    synonyms: scrubbed.synonyms || {},
    /* editability audit: server overlays need meta (VAT) + usage profiles */
    meta: scrubbed.meta || {},
    usage_profiles: scrubbed.usage_profiles || [],
    conflicts: scrubbed.conflicts || [],
    coach: (coach.scenarios || []).map((s) => ({ id: s.id, title: s.title, goal: s.goal, steps: s.steps, say: s.say, avoid: s.avoid, source: s.source }))
  };
  const txt = JSON.stringify(out);
  leakCheck(txt, 'server KB copy (_kb-data.json)');
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_kb-data.json'), txt, 'utf8');
  return { bytes: Buffer.byteLength(txt, 'utf8'), systems: out.systems.length, coach: out.coach.length };
}

(async () => {
  const textReg = require('./build-text-registry').writeRegistry();
  /* Phase 2: the employee-facing text registry must carry no provenance */
  require('./kb-scrub').leakCheck(fs.readFileSync(path.join(ROOT, 'vercel-site/js/text-registry.js'), 'utf8'), 'employee text registry (text-registry.js)');
  const cspScripts = verifyCspHashes();
  const app = await buildApp();
  const qcore = buildQueryCore();
  const mcore = buildMetricCore();
  const ncore = buildNeedsCore();
  console.log('needs-core:', ncore.bytes, 'bytes sha', ncore.sha256);
  const rcore = buildRecoCore();
  console.log('reco-core:', rcore.bytes, 'bytes sha', rcore.sha256);
  const ctxcore = buildContextCore();
  console.log('context-core:', ctxcore.bytes, 'bytes sha', ctxcore.sha256);
  const gcore = buildGraphCore();
  console.log('graph-core:', gcore.bytes, 'bytes sha', gcore.sha256);
  const pcore = buildProceduresCore();
  console.log('procedures-core:', pcore.bytes, 'bytes sha', pcore.sha256);
  const score = buildSalesCore();
  const qlcore = buildQualityCore();
  console.log('quality-core:', qlcore.bytes, 'bytes sha', qlcore.sha256);
  const qsnap = require('./build-quality').buildQualitySnapshot();
  console.log('quality snapshot: api/_quality.json ' + qsnap.metrics + ' metrics, benchmark ' + qsnap.benchmark_pass.num + '/' + qsnap.benchmark_pass.den + ' (' + qsnap.bytes + ' bytes)');
  console.log('sales-core:', score.bytes, 'bytes sha', score.sha256);
  const ccore = buildCodeDbCore();
  const cdata = buildCodeDbData();
  /* Wave 3 ordering: buildData emits the product schema (full + slim
     projection) via writeKbFiles BEFORE any schema consumer runs —
     buildKbData, the minified browser copies and the retrieval index
     all read artifacts this build just wrote. */
  const data = buildData();
  const kb = buildKbData();
  /* 5.0-4 derived graph artifact: built from the canonical schema /
     code-db / KB files this build just wrote (fingerprint pinned by
     tests/graph-integrity-test.js — a stale graph fails the gate) */
  const graphArt = require('./build-graph').buildGraphArtifact();
  console.log('graph: api/_graph.json ' + graphArt.nodes + ' nodes, ' + graphArt.edges + ' edges, hash ' + graphArt.hash + ' (' + graphArt.bytes + ' bytes)');
  const min = await buildMinified();
  const ridx = buildRetrievalIndex();
  const stamp = stampSw(app.parts.map((p) => p.file));
  console.log('csp: inline-script hashes verified (' + cspScripts + ' inline script(s))');
  console.log('app: ' + app.parts.length + ' parts, ' + app.totalBytes + ' bytes');
  console.log('query-core: canonical analyzer copied to js/query-core.js + api/_query-core.js (' + qcore.bytes + ' bytes, sha256 ' + qcore.sha256 + ')');
  console.log('metric-core: canonical metric contract copied to js/metric-core.js + api/_metric-core.js (' + mcore.bytes + ' bytes, sha256 ' + mcore.sha256 + ')');
  console.log('code-db-core: canonical code policy copied to js/code-db-core.js + api/_code-db-core.js (' + ccore.bytes + ' bytes, sha256 ' + ccore.sha256 + '); browser data ' + cdata.entities + ' entities, ' + cdata.bytes + ' bytes (' + cdata.gzip + ' gzip)');
  console.log('product-schema: slim server projection api/_product-schema-slim.json emitted before consumers (see build-product-schema log on standalone runs)');
  console.log('min: ' + min.files + ' js files minified to js/min/ (gzip ' + min.gzRaw + ' -> ' + min.gzMin + ' bytes)');
  console.log('retrieval-index: ' + ridx.docs + ' docs, ' + ridx.bytes + ' bytes (' + ridx.gzip + ' gzip)');
  console.log('data: api/_client-kb.json (server-only, provenance-scrubbed), ' + data.chars + ' chars, sha256 ' + data.sha256.slice(0, 8) + ', kb ' + data.kbVersionBase);
  console.log('kb: api/_kb-data.json ' + kb.bytes + ' bytes (' + kb.systems + ' systems, ' + kb.coach + ' coach scenarios)');
  console.log('kb-meta: ' + data.facts + ' facts, billing materialized ' + data.billingMaterialized + ', open conflicts ' + data.conflictsOpen + ' (registry-generated)');
  console.log('sw: ' + stamp);
  console.log('text-registry: ' + textReg.keys + ' keys from ' + textReg.totalSegments + ' static segments');
})().catch((e) => { console.error(e); process.exit(1); });
