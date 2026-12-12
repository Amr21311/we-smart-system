/* WE Sales Hub — Phase 5.0-4 Knowledge Graph integrity suite.
   Proves the derived graph is a faithful, price-free projection of
   the canonical sources: reproducible hash, zero dangling edges,
   successor edges == the Amr-approved map exactly, product-level
   code links only where the code entity carries product_id,
   conflicts exposed 69 (59 open / 10 resolved), lifecycle counts
   reconciled with the product schema, NO price fields anywhere in
   the graph JSON, and admin fact overrides reflected by derivation
   while price overrides never enter the graph.
   Run: node tests/graph-integrity-test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
let failures = 0, total = 0;
function check(name, cond, extra) {
  total++;
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
}

const GC = require('../scripts/graph-core-source.js');
const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel-site/api/_product-schema.json'), 'utf8'));
const codeDb = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel-site/api/_code-db.json'), 'utf8'));
const kb = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel-site/api/_kb-data.json'), 'utf8'));

/* ---- reproducibility: two builds, same hash ---- */
const g1 = GC.buildGraph({ schema, codeDb, kb });
const g2 = GC.buildGraph({ schema: JSON.parse(JSON.stringify(schema)), codeDb: JSON.parse(JSON.stringify(codeDb)), kb: JSON.parse(JSON.stringify(kb)) });
check('build reproducibility: two builds same hash', g1.hash === g2.hash && !!g1.hash, g1.hash);
check('build reproducibility: node/edge counts stable', g1.nodes.length === g2.nodes.length && g1.edges.length === g2.edges.length);

/* ---- zero dangling edges ---- */
const nodeIds = new Set(g1.nodes.map(n => n.id));
const dangling = g1.edges.filter(e => !nodeIds.has(e.from) || !nodeIds.has(e.to));
check('zero dangling edges', dangling.length === 0, dangling.length + ' dangling');
const v = GC.validateGraph(g1);
check('validateGraph reports zero dangling', v.dangling.length === 0);
check('every edge carries source_type+last_reviewed+approval_status', g1.edges.every(e => 'source_type' in e && 'last_reviewed' in e && 'approval_status' in e && e.source_type && e.approval_status));

/* ---- belongs_to == 433 (422 packages + 11 devices) ---- */
const belongs = g1.edges.filter(e => e.type === 'belongs_to');
check('belongs_to count == 433', belongs.length === 433, String(belongs.length));
check('belongs_to reconciles with schema products', belongs.length === schema.products.length);
const prodNodes = g1.nodes.filter(n => n.type === 'product');
check('product nodes == 433', prodNodes.length === 433, String(prodNodes.length));
check('device products == 11', prodNodes.filter(n => n.kind === 'device').length === 11);

/* ---- successor edges == approved map exactly ---- */
const APPROVED = {
  'telephonet': 'we-onehome', 'indigo-home': 'we-onehome',
  'indigo-open': 'we-gold', 'indigo-cl': 'we-gold', 'indigo-plus': 'we-gold',
  'old-kix': 'super-kix', 'new-kix': 'super-kix', 'ahlawy': 'super-kix', 'system-12pt': 'super-kix',
  'tazbeet-old': 'tazbeet-new', 'old-control-kix': 'tazbeet-new', 'grandfather-control': 'tazbeet-new'
};
const LIFE_LEGACY = ['life-fmc-325', 'life-fmc-700', 'life-fmc-950', 'life-fmc-1250', 'life-fmc-1600', 'life-fmc-2500'];
const succEdges = g1.edges.filter(e => e.type === 'successor_of');
const sysSucc = {}, prodSucc = {};
succEdges.forEach(e => {
  const from = e.from.replace(/^(sys|prod):/, ''), to = e.to.replace(/^(sys|prod):/, '');
  if (e.from.indexOf('sys:') === 0) sysSucc[from] = to; else prodSucc[from] = to;
});
check('system successor edges == approved map (12)', Object.keys(sysSucc).length === 12 && Object.keys(APPROVED).every(k => sysSucc[k] === APPROVED[k]), JSON.stringify(sysSucc));
check('Life legacy successor edges == 6 → we-life', Object.keys(prodSucc).length === 6 && LIFE_LEGACY.every(id => prodSucc[id] === 'we-life'), JSON.stringify(prodSucc));
check('successorOf(telephonet) → we-onehome', (GC.successorOf(g1, 'telephonet') || {}).system_id === 'we-onehome');
check('successorOf(life-fmc-325) → we-life', (GC.successorOf(g1, 'life-fmc-325') || {}).system_id === 'we-life');
check('successorOf(current product) → null', GC.successorOf(g1, 'gold-home-600') === null);

/* ---- code links: product-level ONLY where product_id set ---- */
const ents = codeDb.entities || [];
const withPid = ents.filter(e => e.product_id);
const prodCodeLinks = g1.edges.filter(e => e.type === 'code_link' && e.from.indexOf('prod:') === 0);
check('product code_links == entities with product_id (' + withPid.length + ')', prodCodeLinks.length === withPid.length, prodCodeLinks.length + ' vs ' + withPid.length);
check('every product code_link matches entity product_id', prodCodeLinks.every(e => {
  const ent = ents.find(x => 'code:' + x.code_id === e.to);
  return ent && ent.product_id === e.from.slice(5);
}));
const sysCodeLinks = g1.edges.filter(e => e.type === 'code_link' && e.from.indexOf('sys:') === 0);
const primarySys = ents.filter(e => e.system_id).length;
check('system code_links cover every primary system_id (' + primarySys + ')', sysCodeLinks.filter(e => !e.mirror).length === primarySys, String(sysCodeLinks.filter(e => !e.mirror).length));
check('code nodes == 264 entities', g1.nodes.filter(n => n.type === 'code').length === ents.length);
const lk = GC.codeLookup(g1, '*707*29#');
check('codeLookup(*707*29#) → super-kix activation', lk.length >= 1 && lk[0].system_id === 'super-kix' && lk[0].operation === 'activation', JSON.stringify(lk[0] || {}));
check('codesFor(superkix-29) product-level first', (GC.codesFor(g1, 'superkix-29')[0] || {}).product_id === 'superkix-29');
check('codeLookup(unknown) → []', GC.codeLookup(g1, '*000*00#').length === 0);

/* ---- conflicts exposed == 69 (59 open / 10 resolved) ---- */
const confNodes = g1.nodes.filter(n => n.type === 'conflict');
check('conflict nodes == 69', confNodes.length === 69, String(confNodes.length));
check('open conflicts == 59', confNodes.filter(n => n.status === 'open').length === 59);
check('resolved conflicts == 10', confNodes.filter(n => n.status === 'resolved').length === 10);
const confEdges = g1.edges.filter(e => e.type === 'conflict_about');
check('conflict_about edges all target real nodes', confEdges.every(e => nodeIds.has(e.to)));
const hasConf = (cid, target) => confEdges.some(e => e.from === 'conflict:' + cid && e.to === target);
check('billing-mixplus-400 → prod:mixplus-400', hasConf('billing-mixplus-400', 'prod:mixplus-400'));
check('conflict-05 (Nitro X cancel code) → sys:nitro-x', hasConf('conflict-05', 'sys:nitro-x'));
check('conflict-10 (Mix Plus 400) → prod:mixplus-400', hasConf('conflict-10', 'prod:mixplus-400'));
check('gold-staff-600 → both 600 variants', hasConf('gold-staff-600', 'prod:gold-home-600') && hasConf('gold-staff-600', 'prod:gold-standalone-600'));
check('conflict-04 (B320-923 installment) → device', hasConf('conflict-04', 'prod:dev-huawei-cat4-router-b320-923'));
check('conflictsFor(mixplus-400) surfaces open conflicts', GC.conflictsFor(g1, 'mixplus-400').some(c => c.status === 'open'));

/* ---- lifecycle counts match schema ---- */
const sysNodes = g1.nodes.filter(n => n.type === 'system');
check('system nodes == 63', sysNodes.length === 63);
check('current systems == 51', sysNodes.filter(n => n.availability_status === 'current').length === 51);
check('grandfather systems == 12', sysNodes.filter(n => n.availability_status === 'grandfather').length === 12);
check('grandfather products == 46', prodNodes.filter(n => n.availability_status === 'grandfather').length === 46);
check('procedure nodes == 102', g1.nodes.filter(n => n.type === 'procedure').length === 102);
check('fee nodes == 51', g1.nodes.filter(n => n.type === 'fee').length === 51);
check('proceduresFor(we-ardy-home) non-empty', GC.proceduresFor(g1, 'we-ardy-home').length >= 1);
check('feesFor(we-ardy-home) non-empty', GC.feesFor(g1, 'we-ardy-home').length >= 1);
check('productsOf(we-gold) == schema product_ids', GC.productsOf(g1, 'we-gold').length === schema.systems.find(s => s.system_id === 'we-gold').product_ids.length);
check('systemOf(gold-home-600) → we-gold', (GC.systemOf(g1, 'gold-home-600') || {}).system_id === 'we-gold');
check('devicesFor(we-air) == 11', GC.devicesFor(g1, 'we-air').length === 11);
check('relatedSystems(we-ardy-home) includes we-onehome (cross_ref)', GC.relatedSystems(g1, 'we-ardy-home').some(s => s.system_id === 'we-onehome'));
check('cross_ref never acts as successor (we-ardy-home → onehome is related only)', GC.successorOf(g1, 'we-ardy-home') === null && GC.relatedSystems(g1, 'we-ardy-home').some(s => s.system_id === 'we-onehome'));
check('successor_of edges originate only from grandfather nodes', succEdges.every(e => { const n = g1.nodes.find(x => x.id === e.from); return n && n.availability_status === 'grandfather'; }));

/* ---- NO price fields anywhere in graph JSON (structural scan) ---- */
const graphJson = JSON.stringify({ nodes: g1.nodes, edges: g1.edges, indexes: g1.indexes, stats: g1.stats });
const PRICE_KEYS = ['price_incl', 'price_excl', 'price', 'amount_incl', 'amount_excl', 'amount', 'setup_incl', 'deposit', 'staff_price', 'monthly12', 'down20', 'down50', 'cash_incl'];
function scanKeys(obj, pathStr, hits) {
  if (!obj || typeof obj !== 'object') return;
  Object.keys(obj).forEach(k => {
    if (PRICE_KEYS.indexOf(k) !== -1) hits.push(pathStr + '.' + k);
    scanKeys(obj[k], pathStr + '.' + k, hits);
  });
}
const priceHits = [];
scanKeys(JSON.parse(graphJson), 'graph', priceHits);
check('NO price fields anywhere in graph JSON', priceHits.length === 0, priceHits.slice(0, 5).join(','));
check('graph JSON carries no known price values (452.41/450.30)', graphJson.indexOf('452.41') === -1 && graphJson.indexOf('450.30') === -1);

/* ---- admin-override reflection ---- */
const schema2 = JSON.parse(JSON.stringify(schema));
const renamed = schema2.products.find(p => p.product_id === 'gold-home-600');
renamed.name = 'WE Gold Home 600 — اسم معدل أدمن';
renamed.price = { incl: 9999.99 };
const g3 = GC.buildGraph({ schema: schema2, codeDb, kb });
const node3 = g3.nodes.find(n => n.id === 'prod:gold-home-600');
check('admin rename reflected in derivation', !!node3 && node3.label.indexOf('اسم معدل أدمن') !== -1, node3 && node3.label);
check('admin price override does NOT enter graph', JSON.stringify(g3).indexOf('9999.99') === -1);
check('rename changes graph hash', g3.hash !== g1.hash);

/* ---- emitted artifact freshness ---- */
const emittedPath = path.join(ROOT, 'vercel-site/api/_graph.json');
check('api/_graph.json exists', fs.existsSync(emittedPath));
if (fs.existsSync(emittedPath)) {
  const emitted = JSON.parse(fs.readFileSync(emittedPath, 'utf8'));
  check('emitted _graph.json hash == fresh derivation (freshness)', emitted.hash === g1.hash, emitted.hash + ' vs ' + g1.hash);
  check('emitted stats reconcile (belongs_to 433)', emitted.stats && emitted.stats.edges_by_type && emitted.stats.edges_by_type.belongs_to === 433);
}

/* ---- byte parity of shipped copies ---- */
const srcTxt = fs.readFileSync(path.join(ROOT, 'scripts/graph-core-source.js'), 'utf8');
['vercel-site/js/graph-core.js', 'vercel-site/api/_graph-core.js'].forEach(rel => {
  const p = path.join(ROOT, rel);
  check(rel + ' byte-identical to source (+header)', fs.existsSync(p) && fs.readFileSync(p, 'utf8').endsWith(srcTxt));
});

console.log('\ngraph-integrity: ' + (total - failures) + '/' + total + ' PASS');
process.exit(failures ? 1 : 0);
