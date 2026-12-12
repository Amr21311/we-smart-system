/* WE Sales Hub — text registry builder (universal admin text editing).
   Scans the shipped sources for static user-facing text segments and emits
   vercel-site/js/text-registry.js: { "t<sha256-12>": "<default text>" }.
   The runtime annotator (js/textedit.js) matches DOM text nodes against
   this registry to assign stable data-tkey keys. Data-bound texts
   (system/package/coach fields) get data-path keys in templates instead;
   numbers/prices/codes are never registered (they stay data-driven).
   Run: node scripts/build-text-registry.js (also wired into build.js) */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
/* chat.js is deliberately excluded: it is the assistant answer engine.
   Its template fragments are answer content (numeric grounding lives
   there), never admin-editable text. Chat UI chrome texts live in
   app-v2-source.js renderChat and are covered. */
const SOURCES = [
  'app-v2-source.js',
  'vercel-site/js/admin.js',
  'vercel-site/js/kbadmin.js',
  'vercel-site/js/advisor.js',
  'vercel-site/js/forms.js',
  'vercel-site/js/search.js',
  'vercel-site/js/store.js',
  'vercel-site/js/auth.js',
  /* editability audit (2026-12-10): document-engine surfaces (Phase 3/6/7/9)
     and the text editor's own chrome join the registry */
  'vercel-site/js/doccore.js',
  'vercel-site/js/docengine.js',
  'vercel-site/js/textedit.js',
  'vercel-site/js/parser.js',
  'vercel-site/index.html'
];

function normalize(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}
function keyFor(norm) {
  return 't' + crypto.createHash('sha256').update(norm, 'utf8').digest('hex').slice(0, 12);
}

/* Extract JS string-literal text parts (single/double/template literals).
   Template ${...} expressions are skipped; each literal part is returned. */
function jsLiterals(src) {
  const parts = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; }
    if (c === "'" || c === '"' || c === '`') {
      const q = c; i++;
      let cur = '';
      while (i < n) {
        const ch = src[i];
        if (ch === '\\') { cur += src[i + 1] === 'n' ? '\n' : (src[i + 1] || ''); i += 2; continue; }
        if (q === '`' && ch === '$' && src[i + 1] === '{') {
          parts.push(cur); cur = '';
          let depth = 1; i += 2;
          while (i < n && depth > 0) { if (src[i] === '{') depth++; else if (src[i] === '}') depth--; i++; }
          continue;
        }
        if (ch === q) { i++; break; }
        if (q !== '`' && ch === '\n') break;
        cur += ch; i++;
      }
      parts.push(cur);
      continue;
    }
    i++;
  }
  return parts;
}

const ATTR_RE = /(?:placeholder|title|aria-label)\s*=\s*"([^"]*)"|(?:placeholder|title|aria-label)\s*=\s*'([^']*)'/g;

function segmentsFromText(text, out) {
  const raw = String(text || '');
  let m;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(raw)) !== null) out.push(m[1] != null ? m[1] : m[2]);
  const stripped = raw.replace(/<[^>]*>/g, '\n');
  stripped.split('\n').forEach(function (chunk) {
    /* literal fragments can start/end mid-tag (e.g. ">تفاصيل الباقة</button>") */
    out.push(chunk.replace(/^[\s<>"']+/, '').replace(/[<>"'\s]+$/, ''));
  });
}

const ARABIC = /[\u0600-\u06FF]/;
function keepSegment(norm) {
  if (!norm || norm.length < 2) return false;
  if (/[<>{}=;]/.test(norm)) return false;
  if (/^[.#\[]/.test(norm)) return false;
  if (norm.indexOf('://') !== -1) return false;
  if (/\.(js|css|json|png|jpg|svg|html)$/i.test(norm)) return false;
  if (/^[\d\s.,:%+\-–—/()#*•·|]+$/.test(norm)) return false;
  if (norm === 'use strict') return false;
  if (/\(max-width|\(min-width/.test(norm)) return false;
  if (/^(Escape|Enter|Tab|Shift|Control|Alt|Backspace|Delete|ArrowUp|ArrowDown|ArrowLeft|ArrowRight)$/.test(norm)) return false;
  if (ARABIC.test(norm)) return true;
  /* Latin UI text: needs a space or a capital start, and must not look like
     a code token / selector / css value. */
  if (!/[A-Za-z]{2,}/.test(norm)) return false;
  if (/^[a-z0-9_.\-]+$/.test(norm)) return false;
  if (norm.indexOf(' ') === -1 && !/^[A-Z]/.test(norm)) return false;
  if (/^(div|span|button|input|select|option|table|tr|td|th|ul|ol|li|p|a|b|i|h[1-6])$/i.test(norm)) return false;
  return true;
}

function scanFile(rel) {
  /* 5.0-7: admin-only surfaces may fence their chrome strings with
     TEXT-REGISTRY-EXCLUDE markers — they are not employee-facing
     editable text and must not inflate the precached registry
     (same principle as the chat.js exclusion above). */
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8')
    .replace(/\/\*TEXT-REGISTRY-EXCLUDE\*\/[\s\S]*?\/\*\/TEXT-REGISTRY-EXCLUDE\*\//g, '');
  const segs = [];
  if (/\.html$/.test(rel)) {
    segmentsFromText(src, segs);
  } else {
    jsLiterals(src).forEach(function (lit) { segmentsFromText(lit, segs); });
  }
  const kept = [];
  const seen = {};
  segs.forEach(function (s) {
    const norm = normalize(s);
    if (!keepSegment(norm)) return;
    if (seen[norm]) return;
    seen[norm] = true;
    kept.push(norm);
  });
  return kept;
}

function buildRegistry() {
  const registry = {};
  const perFile = {};
  let totalSegments = 0;
  SOURCES.forEach(function (rel) {
    const segs = scanFile(rel);
    perFile[rel] = segs.length;
    totalSegments += segs.length;
    segs.forEach(function (norm) { registry[keyFor(norm)] = norm; });
  });
  return { registry: registry, perFile: perFile, totalSegments: totalSegments, keys: Object.keys(registry).length };
}

function writeRegistry() {
  const out = buildRegistry();
  const body = '/* Generated by scripts/build-text-registry.js — do not edit by hand.\n' +
    '   Static UI text registry: stable key -> default text. Admin text\n' +
    '   overrides (js/textedit.js + /api/text-overrides) replace these at\n' +
    '   runtime; data-bound numbers/prices are never registered. */\n' +
    '(function (root) { root.WETextRegistry = ' + JSON.stringify(out.registry) + '; })(typeof window !== "undefined" ? window : globalThis);\n';
  fs.writeFileSync(path.join(ROOT, 'vercel-site/js/text-registry.js'), body, 'utf8');
  return out;
}

if (require.main === module) {
  const out = writeRegistry();
  console.log('text-registry: ' + out.keys + ' keys from ' + out.totalSegments + ' static segments');
  Object.keys(out.perFile).forEach(function (f) { console.log('  ' + f + ': ' + out.perFile[f]); });
}

module.exports = { buildRegistry: buildRegistry, writeRegistry: writeRegistry, scanFile: scanFile, normalize: normalize, keyFor: keyFor, SOURCES: SOURCES };
