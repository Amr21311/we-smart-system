/* WE Sales Hub — Phase 5.0-4: emit the derived Knowledge Graph.
   Reads ONLY the canonical artifacts (product schema + code DB + KB
   data) and writes vercel-site/api/_graph.json (derived, with hash +
   stats). Deterministic: same canonical input → same hash. Wired
   into scripts/build.js (buildGraphArtifact) so every build
   re-derives it; tests/graph-integrity-test.js pins freshness by
   rebuilding in-memory and comparing hashes.
   Run standalone: node scripts/build-graph.js */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

function buildGraphArtifact() {
  const GC = require('./graph-core-source');
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel-site/api/_product-schema.json'), 'utf8'));
  const codeDb = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel-site/api/_code-db.json'), 'utf8'));
  const kb = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel-site/api/_kb-data.json'), 'utf8'));
  const g = GC.buildGraph({ schema, codeDb, kb });
  const v = GC.validateGraph(g);
  if (!v.ok) throw new Error('graph validation failed: ' + v.dangling.length + ' dangling, ' + v.missingMeta.length + ' missing edge metadata');
  const out = {
    generated_by: 'scripts/build-graph.js (derived from _product-schema.json + _code-db.json + _kb-data.json — do not edit)',
    version: g.version, hash: g.hash, stats: g.stats,
    nodes: g.nodes, edges: g.edges,
    indexes: g.indexes
  };
  const txt = JSON.stringify(out);
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_graph.json'), txt, 'utf8');
  return { hash: g.hash, nodes: g.nodes.length, edges: g.edges.length, bytes: Buffer.byteLength(txt, 'utf8') };
}

if (require.main === module) {
  const r = buildGraphArtifact();
  console.log('graph: ' + r.nodes + ' nodes, ' + r.edges + ' edges, hash ' + r.hash + ' (' + r.bytes + ' bytes)');
}
module.exports = { buildGraphArtifact };
