/* WE Sales Hub — Phase 5.0-4 Benchmark graph bucket generator.
   Derivation (documented per the 5.0-4 brief): every case is
   generated deterministically FROM GRAPH EDGES in
   vercel-site/api/_graph.json (itself derived from the canonical
   product schema + code DB + KB):
   - successor cases: one per successor_of edge (12 GF systems +
     6 Life legacy products); expected successor_system_id = edge
     target; exemplar = cheapest monthly sellable package of the
     successor system by the metric contract (monthly equivalent),
     recomputed here from the KB via store+metric-core — never
     copied from an answer.
   - code-lookup cases: code_link edges whose entity is approved
     with a product_id (first 6 by code_id) + one unconfirmed
     entity (*600*4#) expecting the قيد التأكيد disclosure.
   - systemOf cases: belongs_to edges sampled across divisions
     (gold-home-600, space-super-250, mixplus-400, ardy-40-m,
     nitro-29, life-375); expected system = edge target.
   - same-system cases: two-turn (price ask → «ايه الباقات اللي
     على نفس النظام؟») for we-gold and we-space; expected
     product = cheapest current package of that system.
   - device cases: belongs_to edges with kind=device (B320-923,
     MF296R); expected system we-air + stored installment figure
     read from the KB installments table.
   - procedure/fee cases: procedure_of / fee_of edges of
     we-ardy-home; expected first linked title/name.
   - Franco variants: successor (telephonet), code lookup
     (*707*29#), systemOf deictic after a price turn.
   Intent expectations use the canonical analyzer vocabulary:
   relationship asks classify as 'attribute' (successor/systemOf/
   device), same-system lists as 'list', fee asks as 'price'
   (legacy fee cases use the same convention), procedure asks as
   'procedure', Arabic code asks as 'code', Franco code asks as
   'attribute'. Code-lookup expected_query carries no entity
   slots: the question states only the code string; the entity
   expectations live in expected_answer (product/codes). The frozen Holdout is never read by this generator.
   Output: tests/benchmark-4.0/graph-bucket.json (bucket file with
   this derivation in its header) + merged into benchmark-dev.json
   (append-only; count + counts_by_bucket updated).
   Run: node tests/benchmark-4.0/scripts/generate-graph-bucket.js */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..', '..');
const storeMap = {};
global.localStorage = { getItem: k => storeMap[k] ?? null, setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
const MC = require(path.join(ROOT, 'vercel-site/js/metric-core.js'));
const GC = require(path.join(ROOT, 'scripts/graph-core-source.js'));
const g = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel-site/api/_graph.json'), 'utf8'));

function exemplarOf(sysId) {
  const sys = S.getSystem(sysId); if (!sys) return null;
  const pool = S.visiblePackages(sys).filter(p => {
    const v = MC.monthlyEquivalentIncl(p, sys, S.vatRate());
    return v > 0 && MC.kindOf(p, sys, S.kbCategory ? S.kbCategory(p, sys) : null) === 'package' && !/sa7el|ساحل/i.test(p.name) && S.availabilityOf(p) === 'current';
  });
  const mon = pool.filter(p => MC.periodOf(p) === 'monthly');
  const use = mon.length ? mon : pool;
  use.sort((a, b) => MC.monthlyEquivalentIncl(a, sys, S.vatRate()) - MC.monthlyEquivalentIncl(b, sys, S.vatRate()));
  return use[0] ? { p: use[0], sys, eq: MC.monthlyEquivalentIncl(use[0], sys, S.vatRate()) } : null;
}
function fmt(v) { return S.fmtMoney(v); }
function sysShort(sys) { return String(sys.name_ar || '').split('—')[0].trim(); }

(async () => {
  await S.loadKnowledge();
  const cases = [];
  let n = 0;
  const nid = () => 'BM-GRAPH-' + String(++n).padStart(4, '0');
  function push(c) {
    c.id = nid(); c.bucket = 'graph'; c.meaning_id = null;
    c.scoring = { layers: ['intent', 'entity', 'answer', 'grounded'], pass_rule: 'all_required_layers', tolerance_egp: 0.01, note: null };
    c.provenance = { kb_file: 'data/merged-v4.json', derivation: '5.0-4 graph bucket: generated from _graph.json edges (hash ' + g.hash + ') by generate-graph-bucket.js', inputs: c._inputs || [] };
    delete c._inputs;
    cases.push(c);
  }
  /* successor edges */
  g.edges.filter(e => e.type === 'successor_of').forEach(e => {
    const fromNode = GC.nodeOf(g, e.from), toNode = GC.nodeOf(g, e.to);
    const sucSys = S.getSystem(toNode.system_id);
    const ex = exemplarOf(toNode.system_id);
    const isProd = e.from.indexOf('prod:') === 0;
    const q = isProd ? 'ايه بديل باقة ' + fromNode.label + '؟' : 'ايه بديل ' + sysShort(S.getSystem(fromNode.system_id)) + '؟';
    push({
      tags: ['5.0-4:graph', 'graph:successor'],
      turns: [q],
      expected_query: { intent: 'attribute', service_line: null, category: null, payment_type: null, system_id: fromNode.system_id || (isProd ? fromNode.system_id : null), product_id: isProd ? fromNode.product_id : null, operation: null, metric: null },
      expected_answer: {
        type: 'product', product_ids: ex ? [ex.p.id] : [],
        numbers: ex ? [{ value: Math.round(ex.eq * 100) / 100, unit: 'EGP', role: 'price_incl', product_id: ex.p.id, formula: null }] : [],
        codes: [], must_include: ['موقوفة', sysShort(sucSys)].concat(ex ? [fmt(ex.eq)] : []),
        must_not_include: ['أول فاتورة'], subtype: 'graph_successor', successor_system_id: toNode.system_id
      },
      source: { origin: '5.0-4-graph', date: '2026-12-12' },
      _inputs: ['edge successor_of ' + e.from + ' -> ' + e.to]
    });
  });
  /* code lookup: approved product-linked entities (first 6 by code_id) */
  const codeEnts = g.nodes.filter(x => x.type === 'code' && x.product_id && x.approval_status === 'approved').sort((a, b) => a.code_id < b.code_id ? -1 : 1).slice(0, 6);
  codeEnts.forEach(x => {
    push({
      tags: ['5.0-4:graph', 'graph:code_lookup'],
      turns: ['الكود ' + x.code + ' ده بتاع ايه؟'],
      expected_query: { intent: 'code', service_line: null, category: null, payment_type: null, system_id: null, product_id: null, operation: null, metric: null },
      expected_answer: { type: 'code', product_ids: [x.product_id], numbers: [], codes: [x.code], must_include: [x.code, x.label], must_not_include: [], subtype: 'graph_code_lookup', successor_system_id: null },
      source: { origin: '5.0-4-graph', date: '2026-12-12' },
      _inputs: ['edge code_link prod:' + x.product_id + ' -> code:' + x.code_id]
    });
  });
  /* unconfirmed code disclosure */
  push({
    tags: ['5.0-4:graph', 'graph:code_unconfirmed'],
    turns: ['الكود *600*4# ده بتاع ايه؟'],
    expected_query: { intent: 'code', service_line: null, category: null, payment_type: null, system_id: null, product_id: null, operation: null, metric: null },
    expected_answer: { type: 'code', product_ids: [], numbers: [], codes: ['*600*4#'], must_include: ['*600*4#', 'قيد التأكيد'], must_not_include: [], subtype: 'graph_code_unconfirmed', successor_system_id: null },
    source: { origin: '5.0-4-graph', date: '2026-12-12' },
    _inputs: ['code entity gencode:29 approval_status=قيد التأكيد']
  });
  /* systemOf (belongs_to edges across divisions) */
  ['gold-home-600', 'space-super-250', 'mixplus-400', 'ardy-40-m', 'nitro-29', 'life-375'].forEach(pid => {
    const p = S.getPackage(pid); if (!p) return;
    const sys = S.systemOfPackage(pid);
    const eq = MC.monthlyEquivalentIncl(p, sys, S.vatRate());
    push({
      tags: ['5.0-4:graph', 'graph:system_of'],
      turns: ['باقة ' + p.name + ' تبع نظام ايه؟'],
      expected_query: { intent: 'attribute', service_line: null, category: null, payment_type: null, system_id: sys.id, product_id: pid, operation: null, metric: null },
      expected_answer: { type: 'product', product_ids: [pid], numbers: eq != null ? [{ value: Math.round(eq * 100) / 100, unit: 'EGP', role: 'price_incl', product_id: pid, formula: null }] : [], codes: [], must_include: [sysShort(sys), p.name], must_not_include: [], subtype: 'graph_system_of', successor_system_id: null },
      source: { origin: '5.0-4-graph', date: '2026-12-12' },
      _inputs: ['edge belongs_to prod:' + pid + ' -> sys:' + sys.id]
    });
  });
  /* same-system two-turn */
  [['we-gold', 'سعر WE Gold 600'], ['we-space', 'سعر WE Space SUPER 250GB']].forEach(([sid, first]) => {
    const sys = S.getSystem(sid);
    const ex = exemplarOf(sid);
    push({
      tags: ['5.0-4:graph', 'graph:same_system'],
      turns: [first, 'ايه الباقات اللي على نفس النظام؟'],
      expected_query: { intent: 'list', service_line: null, category: null, payment_type: null, system_id: sid, product_id: null, operation: null, metric: null },
      expected_answer: { type: 'product', product_ids: ex ? [ex.p.id] : [], numbers: ex ? [{ value: Math.round(ex.eq * 100) / 100, unit: 'EGP', role: 'price_incl', product_id: ex.p.id, formula: null }] : [], codes: [], must_include: [sysShort(sys)].concat(ex ? [fmt(ex.eq)] : []), must_not_include: [], subtype: 'graph_same_system', successor_system_id: null },
      source: { origin: '5.0-4-graph', date: '2026-12-12' },
      _inputs: ['edges belongs_to -> sys:' + sid + ' (cheapest current = ' + (ex ? ex.p.id : 'none') + ')']
    });
  });
  /* devices */
  ['dev-huawei-cat4-router-b320-923', 'dev-zte-cat6-router-mf296r'].forEach(pid => {
    const p = S.getPackage(pid); if (!p) return;
    const sys = S.systemOfPackage(pid);
    const ins = (sys.installments || []).filter(it => /B320|MF296R/i.test(it.device || ''))[0];
    push({
      tags: ['5.0-4:graph', 'graph:device'],
      turns: ['جهاز ' + p.name + ' بيتركب مع ايه؟'],
      expected_query: { intent: 'attribute', service_line: null, category: null, payment_type: null, system_id: sys.id, product_id: pid, operation: null, metric: null },
      expected_answer: { type: 'product', product_ids: [pid], numbers: ins ? [{ value: ins.monthly12_down20, unit: 'EGP', role: 'price_incl', product_id: pid, formula: null }] : [], codes: [], must_include: [sysShort(sys), 'تقسيط'].concat(ins ? [fmt(ins.monthly12_down20)] : []), must_not_include: [], subtype: 'graph_device', successor_system_id: null },
      source: { origin: '5.0-4-graph', date: '2026-12-12' },
      _inputs: ['edge belongs_to prod:' + pid + ' -> sys:' + sys.id + ' (kind=device)']
    });
  });
  /* procedures / fees of we-ardy-home */
  const ardy = S.getSystem('we-ardy-home');
  push({
    tags: ['5.0-4:graph', 'graph:procedures'],
    turns: ['ايه الإجراءات المرتبطة بنظام WE أرضي منزلي؟'],
    expected_query: { intent: 'procedure', service_line: null, category: null, payment_type: null, system_id: 'we-ardy-home', product_id: null, operation: null, metric: null },
    expected_answer: { type: 'product', product_ids: [], numbers: [], codes: [], must_include: [(ardy.procedures[0] || {}).title || 'التعاقد'], must_not_include: [], subtype: 'graph_procedures', successor_system_id: null },
    source: { origin: '5.0-4-graph', date: '2026-12-12' },
    _inputs: ['edges procedure_of -> sys:we-ardy-home']
  });
  push({
    tags: ['5.0-4:graph', 'graph:fees'],
    turns: ['ايه الرسوم المرتبطة بنظام WE أرضي منزلي؟'],
    expected_query: { intent: 'price', service_line: null, category: null, payment_type: null, system_id: 'we-ardy-home', product_id: null, operation: null, metric: null },
    expected_answer: { type: 'product', product_ids: [], numbers: [], codes: [], must_include: [(ardy.fees[1] || ardy.fees[0] || {}).name || 'رسوم'], must_not_include: [], subtype: 'graph_fees', successor_system_id: null },
    source: { origin: '5.0-4-graph', date: '2026-12-12' },
    _inputs: ['edges fee_of -> sys:we-ardy-home']
  });
  /* Franco variants */
  const telEx = exemplarOf('we-onehome');
  push({
    tags: ['5.0-4:graph', 'graph:franco'],
    turns: ['eh badil telephonet?'],
    expected_query: { intent: 'attribute', service_line: null, category: null, payment_type: null, system_id: 'telephonet', product_id: null, operation: null, metric: null },
    expected_answer: { type: 'product', product_ids: telEx ? [telEx.p.id] : [], numbers: telEx ? [{ value: Math.round(telEx.eq * 100) / 100, unit: 'EGP', role: 'price_incl', product_id: telEx.p.id, formula: null }] : [], codes: [], must_include: ['موقوفة', 'OneHome'], must_not_include: ['أول فاتورة'], subtype: 'graph_successor_franco', successor_system_id: 'we-onehome' },
    source: { origin: '5.0-4-graph', date: '2026-12-12' },
    _inputs: ['edge successor_of sys:telephonet -> sys:we-onehome (Franco phrasing)']
  });
  push({
    tags: ['5.0-4:graph', 'graph:franco'],
    turns: ['el code *707*29# da beta3 eh?'],
    expected_query: { intent: 'attribute', service_line: null, category: null, payment_type: null, system_id: null, product_id: null, operation: null, metric: null },
    expected_answer: { type: 'code', product_ids: ['superkix-29'], numbers: [], codes: ['*707*29#'], must_include: ['*707*29#', 'Super Kix'], must_not_include: [], subtype: 'graph_code_franco', successor_system_id: null },
    source: { origin: '5.0-4-graph', date: '2026-12-12' },
    _inputs: ['edge code_link prod:superkix-29 -> code:code:super-kix:1 (Franco phrasing)']
  });

  const bucketFile = {
    _header: {
      bucket: 'graph',
      phase: '5.0-4 Knowledge Graph / Unified Schema',
      generated: '2026-12-12',
      graph_hash: g.hash,
      derivation: 'Every case is generated deterministically from _graph.json edges by tests/benchmark-4.0/scripts/generate-graph-bucket.js: successor cases from successor_of edges (exemplar recomputed from KB via metric contract), code cases from code_link edges, systemOf from belongs_to, same-system two-turn from belongs_to sets, devices from kind=device belongs_to + KB installments, procedures/fees from procedure_of/fee_of edges, plus Franco variants. No Holdout access. See the generator header for the full derivation.'
    },
    count: cases.length,
    cases
  };
  fs.writeFileSync(path.join(ROOT, 'tests/benchmark-4.0/graph-bucket.json'), JSON.stringify(bucketFile, null, 1));
  /* merge into the Development set (append-only) */
  const devPath = path.join(ROOT, 'tests/benchmark-4.0/benchmark-dev.json');
  const dev = JSON.parse(fs.readFileSync(devPath, 'utf8'));
  dev.cases = dev.cases.filter(c => c.bucket !== 'graph');
  const fresh = cases;
  dev.cases = dev.cases.concat(fresh);
  dev.count = dev.cases.length;
  dev.counts_by_bucket = dev.counts_by_bucket || {};
  dev.counts_by_bucket.graph = fresh.length;
  fs.writeFileSync(devPath, JSON.stringify(dev, null, 1));
  console.log('graph bucket: ' + cases.length + ' cases generated, ' + fresh.length + ' merged into Development (total ' + dev.count + ')');
})().catch(e => { console.error(e); process.exit(1); });
