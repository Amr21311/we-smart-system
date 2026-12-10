/* health-center-test (WE Smart 3.0 Phase 7): Data Health Center.
   Verifies every dashboard number against an INDEPENDENT recomputation
   from the raw KB files (_kb-data.json + _kb-metadata.json), the
   transparent score math, validity/expiry surfacing through real
   Phase 4 writes, stale-window behavior, JSON/CSV export + audit,
   issue jump targets, and the admin-only auth matrix. */
'use strict';
const path = require('path');
const fs = require('fs');
const API = path.join(__dirname, '..', 'vercel-site', 'api');
const ROOT = path.join(__dirname, '..');
const { hashPassword } = require(path.join(API, '_auth'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env.AUTH_SECRET = 'test' + '-secret-' + 'x'.repeat(40);
process.env.VIEWER_PW_HASH = hashPassword('viewer-test-pw');
delete process.env.KV_REST_API_URL;
delete process.env.KV_REST_API_TOKEN;
delete process.env.BLOB_READ_WRITE_TOKEN;

function mockRes() {
  return {
    statusCode: 0, body: null, headers: {}, sent: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.sent = b; return this; }
  };
}
let ipSeq = 500;
function req(method, body, headers, query) {
  return { method: method, body: body, query: query || {}, headers: Object.assign({ 'x-forwarded-for': '10.7.7.' + (++ipSeq) }, headers || {}) };
}
function bearer(t) { return { authorization: 'Bearer ' + t }; }

let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra ? '— ' + extra : ''); } }

/* ---------- independent recomputation from raw files ---------- */
const KB = JSON.parse(fs.readFileSync(path.join(API, '_kb-data.json'), 'utf8'));
const META = JSON.parse(fs.readFileSync(path.join(API, '_kb-metadata.json'), 'utf8'));
const health = require(path.join(API, '_health.js'));
function priceOf(p) { return p.price_incl != null ? p.price_incl : (p.price_egp != null ? p.price_egp : null); }
function recompute(today) {
  const facts = META.metadata.facts;
  const priceFact = {}, quotaFact = {};
  facts.forEach(f => {
    if (f.kind === 'price' && f.entity_type === 'package') priceFact[f.entity_id] = f;
    if (f.kind === 'quota' && f.entity_type === 'package') quotaFact[f.entity_id] = f;
  });
  /* effective price-fact value in base state = the pkg field the fact points at */
  const pkgById = {};
  KB.systems.forEach(s => (s.packages || []).concat(s.devices || []).forEach(p => { pkgById[p.id] = p; }));
  function factVal(f) { const p = pkgById[f.entity_id]; return p ? (p[f.field] != null ? p[f.field] : null) : null; }
  let total = 0, priced = 0, pricedIncl = 0, missNone = 0, missExcl = 0, missQ = 0, missS = 0, missC = 0;
  KB.systems.forEach(s => {
    (s.packages || []).concat(s.devices || []).forEach(p => {
      total++;
      const cat = p.kb_category || s.kb_category || 'systems';
      const eff = priceFact[p.id] ? factVal(priceFact[p.id]) : priceOf(p);
      if (eff != null) priced++;
      if (priceOf(p) != null) pricedIncl++;
      else if (eff == null) missNone++; else missExcl++;
      if (health.QUOTA_CATS[cat]) {
        const hasQ = health.QUOTA_FIELDS.some(f => p[f] != null && p[f] !== '' && p[f] !== 0) || (quotaFact[p.id] && factVal(quotaFact[p.id]) != null);
        if (!hasQ) missQ++;
      }
      if (health.SPEED_CATS[cat] && !health.SPEED_FIELDS.some(f => p[f] != null && p[f] !== '')) missS++;
      if (health.CODE_CATS[cat] && !p.code && !p.cancel_code && !(s.codes || []).length) missC++;
    });
  });
  const confs = META.registry.conflicts.filter(c => !c.duplicate_of);
  const open = confs.filter(c => c.status !== 'resolved');
  let high = 0, medium = 0;
  open.forEach(c => {
    const scope = c.id.indexOf('gold-staff-') === 0 ? 'staff' : (c.id.indexOf('billing-') === 0 ? 'billing' : ((c.scopes || [])[0] || 'price'));
    if (scope === 'price' || scope === 'staff' || scope === 'code') high++; else medium++;
  });
  const lowConf = facts.filter(f => f.confidence != null && f.confidence < 0.75).length;
  const stale180 = facts.filter(f => { const d = health.daysBetween(f.last_reviewed, today); return d == null || d > 180; }).length;
  return {
    facts: facts.length, total, priced, pricedIncl, missNone, missExcl, missQ, missS, missC,
    confTotal: confs.length, confOpen: open.length, confResolved: confs.length - open.length, high, medium, lowConf, stale180
  };
}

(async () => {
  const login = require(path.join(API, 'login.js'));
  const fo = require(path.join(API, 'fact-overrides.js'));
  const factstore = require(path.join(API, '_factstore.js'));
  const audit = require(path.join(API, '_audit.js'));
  const healthstore = require(path.join(API, '_healthstore.js'));
  const KBapi = require(path.join(API, '_kb.js'));
  factstore._reset(); audit._reset(); healthstore._reset();
  await KBapi.refreshFactOverrides(true);

  let r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }), r);
  const VT = r.body.token;
  r = mockRes(); await login(req('POST', { user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  const AT = r.body.token;

  async function hl(query, tok, method) {
    const res = mockRes();
    await fo._healthHandler(req(method || 'GET', null, bearer(tok || AT), query), res);
    return res;
  }

  /* ---------- auth matrix ---------- */
  r = mockRes(); await fo._healthHandler(req('GET', null, {}, { view: 'summary' }), r);
  t('health unauthenticated -> 401', r.statusCode === 401);
  r = await hl({ view: 'summary' }, VT);
  t('health viewer -> 403', r.statusCode === 403);
  r = await hl({ view: 'summary' }, 'forged.token.value');
  t('health forged -> 401', r.statusCode === 401);
  r = await hl({ view: 'summary' }, AT, 'POST');
  t('health POST -> 405', r.statusCode === 405);

  /* ---------- numbers vs independent recomputation ---------- */
  r = await hl({ view: 'summary' });
  t('health summary 200', r.statusCode === 200 && r.body.ok === true);
  const h = r.body.health;
  const exp = recompute(h.today);
  t('facts total matches metadata', h.facts.total === exp.facts, h.facts.total + ' vs ' + exp.facts);
  t('facts by_status Published = total (base)', h.facts.by_status.Published === exp.facts);
  t('facts current = total (base)', h.facts.by_state.current === exp.facts);
  t('low_confidence matches', h.facts.low_confidence === exp.lowConf, h.facts.low_confidence + ' vs ' + exp.lowConf);
  t('stale(180) matches', h.facts.stale === exp.stale180, h.facts.stale + ' vs ' + exp.stale180);
  t('packages total matches', h.packages.total === exp.total, h.packages.total + ' vs ' + exp.total);
  t('priced matches', h.packages.priced === exp.priced, h.packages.priced + ' vs ' + exp.priced);
  t('priced_incl matches', h.packages.priced_incl === exp.pricedIncl);
  t('missing_price = 58 headline', h.packages.missing_price.length === 58, String(h.packages.missing_price.length));
  t('missing split none/excl_only', h.packages.missing_price_no_fact === exp.missNone && h.packages.missing_price_excl_only === exp.missExcl,
    h.packages.missing_price_no_fact + '/' + h.packages.missing_price_excl_only + ' vs ' + exp.missNone + '/' + exp.missExcl);
  t('missing items tagged with price_gap', h.packages.missing_price.every(x => x.price_gap === 'none' || x.price_gap === 'excl_only'));
  t('missing_quota matches', h.packages.missing_quota.length === exp.missQ, h.packages.missing_quota.length + ' vs ' + exp.missQ);
  t('missing_speed matches', h.packages.missing_speed.length === exp.missS);
  t('missing_code matches', h.packages.missing_code.length === exp.missC);
  /* Phase 10: conflict counts recomputed from the registry file itself
     (the single source of truth) instead of hardcoded 67/60/7 — the
     registry legitimately moved to 69/59/10 when Phase 9 regenerated
     it, and a hardcoded pin would flag correct data as a failure. */
  const REG = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'conflict-registry.json'), 'utf8'));
  const regTotal = REG.counts.total, regOpen = REG.counts.open, regResolved = REG.counts.resolved;
  t('conflicts match registry file', h.conflicts.total === regTotal && h.conflicts.open === regOpen && h.conflicts.resolved === regResolved,
    h.conflicts.total + '/' + h.conflicts.open + '/' + h.conflicts.resolved + ' vs registry ' + regTotal + '/' + regOpen + '/' + regResolved);
  t('conflict severity matches', h.conflicts.by_severity.high === exp.high && h.conflicts.by_severity.medium === exp.medium,
    JSON.stringify(h.conflicts.by_severity) + ' vs ' + exp.high + '/' + exp.medium);
  t('conflict age buckets sum to open', (h.conflicts.by_age.le7 + h.conflicts.by_age.d8_30 + h.conflicts.by_age.gt30 + h.conflicts.by_age.unknown) === regOpen);
  t('oldest_open sorted desc + capped', h.conflicts.oldest_open.length <= 8 && h.conflicts.oldest_open.every((x, i, a) => i === 0 || (a[i - 1].age_days || 0) >= (x.age_days || 0)));
  t('teeg pending = 15', h.queue.teeg_pending === 15, String(h.queue.teeg_pending));
  t('queue total = docs+teeg+drafts', h.queue.total === h.queue.docs_pending + h.queue.teeg_pending + h.queue.drafts);

  /* ---------- score transparency ---------- */
  const comps = h.components;
  t('five components', comps.length === 5);
  comps.forEach(c => {
    const want = c.denominator ? Math.round((c.numerator / c.denominator) * 1000) / 10 : null;
    t('component ' + c.id + ' percent = num/den', c.percent === want, c.percent + ' vs ' + want);
  });
  const mean = Math.round(comps.reduce((a, c) => a + c.percent, 0) / comps.length * 10) / 10;
  t('score = plain mean of components', h.score === mean, h.score + ' vs ' + mean);
  t('price component = 402/433', comps[0].numerator === 402 && comps[0].denominator === 433);
  t('conflict component = resolved/total from registry', comps[4].numerator === regResolved && comps[4].denominator === regTotal, comps[4].numerator + '/' + comps[4].denominator + ' vs ' + regResolved + '/' + regTotal);
  t('definitions shipped', !!h.definitions.missing_price && !!h.definitions.score);

  /* ---------- issue jump targets ---------- */
  const issueIds = h.issues.map(i => i.id);
  t('issues include missing_price + conflicts', issueIds.includes('missing_price') && issueIds.includes('conflicts_open'));
  const mp = h.issues.find(i => i.id === 'missing_price');
  t('missing_price jump -> kbm flag', mp.jump.section === 'kbm' && mp.jump.flag === 'missing_price');
  const ch = h.issues.find(i => i.id === 'conflicts_high');
  t('conflicts_high jump -> sources', !!ch && ch.jump.section === 'sources' && ch.count === exp.high);
  t('every issue has jump + severity', h.issues.every(i => i.jump && i.jump.section && i.severity));

  /* ---------- stale window parameter ---------- */
  r = await hl({ view: 'summary', stale_days: '7' });
  t('stale_days=7 honored', r.body.health.stale_days === 7 && r.body.health.facts.stale === META.metadata.facts.filter(f => { const d = health.daysBetween(f.last_reviewed, r.body.health.today); return d == null || d > 7; }).length);

  /* ---------- validity surfacing via real Phase 4 writes ---------- */
  const today = factstore.todayCairo();
  function shift(days) { const d = new Date(Date.parse(today) + days * 86400000); return d.toISOString().slice(0, 10); }
  async function kbPost(body) {
    const res = mockRes();
    await fo._kbAdminHandler(req('POST', body, bearer(AT), {}), res);
    return res;
  }
  r = await kbPost({ op: 'set-validity', fact_key: 'pkg:ardy-40-m:price', valid_from: null, valid_to: shift(10), why: 'اختبار مركز الصحة' });
  t('set-validity +10d ok', r.statusCode === 200, JSON.stringify(r.body).slice(0, 200));
  r = await hl({ view: 'summary' });
  t('expiring_30 includes the fact', r.body.health.facts.expiring_30.some(x => x.fact_key === 'pkg:ardy-40-m:price' && x.days_left === 10),
    JSON.stringify(r.body.health.facts.expiring_30).slice(0, 200));
  r = await kbPost({ op: 'set-validity', fact_key: 'pkg:ardy-40-m:price', valid_from: null, valid_to: shift(-1), why: 'اختبار مركز الصحة — انتهاء' });
  t('set-validity -1d ok', r.statusCode === 200);
  r = await hl({ view: 'summary' });
  t('expired list includes the fact', r.body.health.facts.expired.some(x => x.fact_key === 'pkg:ardy-40-m:price'));
  t('by_state expired >= 1', (r.body.health.facts.by_state.expired || 0) >= 1);
  t('currency component dropped', r.body.health.components[1].numerator === exp.facts - 1, String(r.body.health.components[1].numerator));
  r = await kbPost({ op: 'set-validity', fact_key: 'pkg:ardy-40-m:price', valid_from: null, valid_to: null, why: 'استعادة بعد الاختبار' });
  t('validity window restored', r.statusCode === 200);
  /* Phase 4 lifecycle: an expired fact returns via direct publish with
     a reason (window alone does not resurrect it) */
  r = await kbPost({ op: 'transition', fact_key: 'pkg:ardy-40-m:price', to_status: 'Published', publish_direct: true, why: 'إعادة نشر بعد اختبار مركز الصحة' });
  t('direct publish restores fact', r.statusCode === 200, JSON.stringify(r.body).slice(0, 200));
  r = await hl({ view: 'summary' });
  t('expired cleared after restore', !r.body.health.facts.expired.some(x => x.fact_key === 'pkg:ardy-40-m:price'));
  t('currency back to full', r.body.health.components[1].numerator === exp.facts);

  /* ---------- feedback summary integration ---------- */
  const fb0 = r.body.health.feedback.feedback_open;
  const sub = mockRes();
  await fo._feedbackHandler(req('POST', { op: 'submit', question: 'سعر جولد 600', answer_excerpt: 'x', class_hint: 'wrong-price' }, bearer(VT), {}), sub);
  t('feedback submit ok', sub.statusCode === 200);
  r = await hl({ view: 'summary' });
  t('health feedback_open incremented', r.body.health.feedback.feedback_open === fb0 + 1, r.body.health.feedback.feedback_open + ' vs ' + (fb0 + 1));
  t('health feedback by class', r.body.health.feedback.feedback_open_by_class['wrong-price'] === 1);

  /* ---------- export ---------- */
  r = await hl({ view: 'export', format: 'json' });
  t('export json 200 + attachment', r.statusCode === 200 && /attachment/.test(r.headers['Content-Disposition'] || '') && !!r.body.health);
  r = await hl({ view: 'export', format: 'csv' });
  t('export csv 200 + csv type', r.statusCode === 200 && /text\/csv/.test(r.headers['Content-Type'] || ''));
  t('csv carries score + missing_price 58', /health_score/.test(r.sent) && /missing_price,58/.test(r.sent), (r.sent || '').slice(0, 300));
  const entries = await audit.read(50);
  t('exports audit-logged', entries.filter(e => e.action === 'health_export').length >= 2);

  /* ---------- synthetic _health unit checks (stale/expiring math) ---------- */
  const syn = health.buildHealth({
    rows: [
      { fact_key: 'a', kind: 'price', entity_type: 'package', entity_id: 'p1', entity_name: 'P1', system_name: 'S', status: 'Published', state: 'current', value: 100, last_reviewed: '2026-01-01', valid_to: '2026-12-20', low_confidence: false, conflicted: false, has_override: false },
      { fact_key: 'b', kind: 'price', entity_type: 'package', entity_id: 'p2', entity_name: 'P2', system_name: 'S', status: 'Draft', state: 'withdrawn', value: null, last_reviewed: null, valid_to: null, low_confidence: true, conflicted: false, has_override: true }
    ],
    conflicts: [{ id: 'c1', topic: 't', status: 'open', group: 'bss', scopes: ['price'], created: '2026-11-01' }],
    systems: [{ id: 's1', name_ar: 'S', division: 'Mobile', kb_category: 'mobile', codes: [], packages: [{ id: 'p1', name: 'P1', kb_category: 'mobile', price_incl: 100 }, { id: 'p2', name: 'P2', kb_category: 'mobile' }], devices: [] }],
    priceOf: priceOf, teeg: [], docCounts: {}, docs: [], today: '2026-12-09', kb_version: 'kb-test', staleDays: 180, feedbackSummary: null
  });
  t('synthetic: stale counts old + null review', syn.facts.stale === 2, String(syn.facts.stale));
  t('synthetic: expiring_30 catches 11d', syn.facts.expiring_30.length === 1 && syn.facts.expiring_30[0].days_left === 11);
  t('synthetic: missing price = p2 none', syn.packages.missing_price.length === 1 && syn.packages.missing_price[0].price_gap === 'none');
  t('synthetic: conflict age gt30 + high', syn.conflicts.by_age.gt30 === 1 && syn.conflicts.by_severity.high === 1);
  t('synthetic: drafts counted', syn.queue.drafts === 1);

  console.log('health-center-test: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('health-center-test crashed:', e); process.exit(1); });
