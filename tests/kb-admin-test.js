/* kb-admin-test (WE Smart 3.0 Phase 4): Knowledge Manager + approval
   workflow + version history + conflict resolution + unified review
   queue + audit viewer + expiry handling.
   Covers: status-transition matrix (valid/invalid), direct-publish
   gate, reason enforcement for price/code/fee edits, restore
   round-trip, conflict resolution propagation (assistant facts +
   served data + disclosure stop), expiry (sweep, serving exclusion,
   expired disclosure, never recommended), te.eg accept/dismiss,
   review-queue aggregates, audit filters/export, viewer 403 matrix,
   provenance internal-only. */
'use strict';
const path = require('path');
const fs = require('fs');
const API = path.join(__dirname, '..', 'vercel-site', 'api');
const ROOT = path.join(__dirname, '..');
const { hashPassword } = require(path.join(API, '_auth'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env.AUTH_SECRET = 'test-' + 'secret-0123456789abcdef0123456789';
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
let ipSeq = 700;
function req(method, body, headers, query) {
  return { method: method, body: body, query: query || {}, headers: Object.assign({ 'x-forwarded-for': '10.7.0.' + (++ipSeq) }, headers || {}) };
}
function bearer(t) { return { authorization: 'Bearer ' + t }; }

let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra ? '— ' + extra : ''); } }

(async () => {
  const login = require(path.join(API, 'login.js'));
  const data = require(path.join(API, 'data.js'));
  const fo = require(path.join(API, 'fact-overrides.js'));
  const auditApi = require(path.join(API, 'audit.js'));
  const factstore = require(path.join(API, '_factstore.js'));
  const audit = require(path.join(API, '_audit.js'));
  const ratelimit = require(path.join(API, '_ratelimit.js'));
  const KB = require(path.join(API, '_kb.js'));
  factstore._reset(); audit._reset(); ratelimit._reset(); await KB.refreshFactOverrides(true);

  let r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }), r);
  const VT = r.body.token;
  r = mockRes(); await login(req('POST', { user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  const AT = r.body.token;

  async function kb(method, query, body, tok) {
    const res = mockRes();
    await fo._kbAdminHandler(req(method, body, bearer(tok || AT), query), res);
    return res;
  }
  async function servedData(tok) {
    const m = mockRes(); await data(req('GET', null, bearer(tok || VT), { part: 'manifest' }), m);
    let text = '';
    for (let i = 0; i < m.body.parts.length; i++) {
      const p = mockRes(); await data(req('GET', null, bearer(tok || VT), { part: String(i) }), p);
      text += p.sent;
    }
    return JSON.parse(text);
  }

  /* ---------- counts + facts browsing ---------- */
  r = await kb('GET', { view: 'counts' });
  t('counts 200', r.statusCode === 200);
  const metaDoc = require('../vercel-site/api/_kb-metadata.json');
  t('counts facts_total matches metadata', r.body.counts.facts_total === metaDoc.metadata.facts.length, String(r.body.counts.facts_total));
  const openExpected = (metaDoc.registry.conflicts || []).filter(c => c.status !== 'resolved').length;
  t('counts conflicts open matches registry', r.body.counts.conflicts_open === openExpected, String(r.body.counts.conflicts_open));
  t('counts teeg 15', r.body.counts.queue.teeg === 15, String(r.body.counts.queue.teeg));
  r = await kb('GET', { view: 'facts', flag: 'conflicted', limit: '5' });
  t('conflicted filter finds scoped conflicted facts', r.body.total >= 20 && r.body.total < 100, String(r.body.total));
  t('conflicted facts are scoped (staff/billing/price only)', (r.body.facts || []).every(f => f.confirmation_status === 'conflicted'));
  r = await kb('GET', { view: 'facts', kind: 'price', q: 'gold-home-600' });
  t('facts search by key', r.body.facts.some(f => f.fact_key === 'pkg:gold-home-600:price'));
  r = await kb('GET', { view: 'fact', key: 'pkg:gold-home-600:price' });
  t('fact detail value', r.body.fact.value === 751.86, String(r.body.fact.value));
  t('fact detail provenance internal (admin sees source_ref)', !!(r.body.base_fact && r.body.base_fact.source_ref));
  t('fact detail related conflict', (r.body.related_conflicts || []).some(c => c.id === 'gold-staff-600'));

  /* ---------- reason enforcement + edit propagation ---------- */
  r = await kb('POST', {}, { op: 'set-fact', fact_key: 'pkg:nitro-29:price', value: 45 });
  t('price edit without why rejected', r.statusCode === 400 && r.body.reason === 'why_required', r.statusCode + ' ' + JSON.stringify(r.body));
  r = await kb('POST', {}, { op: 'set-fact', fact_key: 'pkg:nitro-29:price', value: 45, why: 'BSS test price' });
  t('price edit with why ok', r.statusCode === 200 && r.body.fact.value === 45, JSON.stringify(r.body).slice(0, 200));
  let served = await servedData();
  t('edit served in /api/data layer', served.num_overrides && served.num_overrides['pkg:nitro-29:price_incl'] && served.num_overrides['pkg:nitro-29:price_incl'].value === 45, JSON.stringify(served.num_overrides && served.num_overrides['pkg:nitro-29:price_incl']));
  const facts1 = KB.factsForRequest('سعر نيترو 29', { packages: ['nitro-29'], systems: [], listSystem: null, codes: [], procedures: [], fees: [], usage: false });
  t('assistant facts serve edited price', facts1.includes('45'), facts1.slice(0, 200));

  /* ---------- restore round-trip ---------- */
  r = await kb('POST', {}, { op: 'set-fact', fact_key: 'pkg:nitro-29:price', value: 50, why: 'second edit' });
  t('second edit ok', r.statusCode === 200 && r.body.fact.value === 50);
  r = await kb('GET', { view: 'fact', key: 'pkg:nitro-29:price' });
  const valHist = (r.body.timeline || []).filter(x => x.source === 'value');
  t('history retained (2+ entries)', valHist.length >= 2, String(valHist.length));
  const idx45 = valHist.find(x => x.new === 45);
  t('history has the 45 version', !!idx45);
  r = await kb('POST', {}, { op: 'restore', fact_key: 'pkg:nitro-29:price', source: 'value', history_index: idx45.index, why: 'restore test' });
  t('restore ok', r.statusCode === 200 && r.body.fact.value === 45, JSON.stringify(r.body.fact && r.body.fact.value));
  r = await kb('GET', { view: 'fact', key: 'pkg:nitro-29:price' });
  t('history grows after restore (never deleted)', (r.body.timeline || []).filter(x => x.source === 'value').length >= 3);

  /* ---------- transition matrix ---------- */
  const TK = 'pkg:nitro-58:price';
  r = await kb('GET', { view: 'fact', key: TK });
  const startStatus = r.body.fact.status;
  r = await kb('POST', {}, { op: 'transition', fact_key: TK, to_status: 'Draft' });
  t('invalid transition Published/Verified->Draft rejected', r.statusCode === 400 && r.body.reason === 'bad_transition', r.statusCode + ' from ' + startStatus);
  r = await kb('POST', {}, { op: 'transition', fact_key: TK, to_status: 'Published', publish_direct: true });
  t('direct publish without why rejected', r.statusCode === 400 && r.body.reason === 'why_required');
  r = await kb('POST', {}, { op: 'transition', fact_key: TK, to_status: 'Published', publish_direct: true, why: 'matrix test' });
  t('direct publish with why ok', r.statusCode === 200 && r.body.fact.status === 'Published');
  r = await kb('POST', {}, { op: 'transition', fact_key: TK, to_status: 'Verified' });
  t('Published->Verified rejected', r.statusCode === 400);
  r = await kb('POST', {}, { op: 'transition', fact_key: TK, to_status: 'Expired', why: 'matrix' });
  t('Published->Expired ok', r.statusCode === 200 && r.body.fact.state === 'expired', JSON.stringify(r.body.fact && r.body.fact.state));
  r = await kb('POST', {}, { op: 'transition', fact_key: TK, to_status: 'Published' });
  t('Expired->Published rejected (must go via Draft)', r.statusCode === 400);
  r = await kb('POST', {}, { op: 'transition', fact_key: TK, to_status: 'Draft', why: 'matrix' });
  t('Expired->Draft ok', r.statusCode === 200 && r.body.fact.state === 'withdrawn');
  served = await servedData();
  t('withdrawn package in validity projection', !!(served.fact_validity && served.fact_validity.packages['nitro-58'] && served.fact_validity.packages['nitro-58'].state === 'withdrawn'));
  r = await kb('POST', {}, { op: 'transition', fact_key: TK, to_status: 'Pending Review', why: 'matrix' });
  t('Draft->Pending Review ok', r.statusCode === 200);
  r = await kb('POST', {}, { op: 'transition', fact_key: TK, to_status: 'Published', why: 'matrix' });
  t('Pending->Published rejected (must verify first)', r.statusCode === 400);
  r = await kb('POST', {}, { op: 'transition', fact_key: TK, to_status: 'Verified', why: 'matrix' });
  t('Pending->Verified ok', r.statusCode === 200);
  r = await kb('POST', {}, { op: 'transition', fact_key: TK, to_status: 'Published', why: 'matrix' });
  t('Verified->Published ok', r.statusCode === 200 && r.body.fact.state === 'current');
  served = await servedData();
  t('republished package leaves validity projection', !(served.fact_validity && served.fact_validity.packages['nitro-58']));

  /* ---------- validity + expiry sweep + disclosure ---------- */
  const EK = 'pkg:space-max-1500:price';
  r = await kb('POST', {}, { op: 'set-validity', fact_key: EK, valid_to: '2026-01-01', why: 'expiry test' });
  t('set-validity ok', r.statusCode === 200 && r.body.fact.state === 'expired', JSON.stringify(r.body.fact && r.body.fact.state));
  r = await kb('GET', { view: 'expired' });
  t('expired list contains the fact', (r.body.facts || []).some(f => f.fact_key === EK));
  const recs1 = await factstore.getAllRecords();
  t('sweep materialized Expired status', !!(recs1['meta:' + EK] && recs1['meta:' + EK].value.approval_status === 'Expired'), JSON.stringify(recs1['meta:' + EK] && recs1['meta:' + EK].value));
  served = await servedData();
  t('expired package in served validity projection', !!(served.fact_validity && served.fact_validity.packages['space-max-1500'] && served.fact_validity.packages['space-max-1500'].state === 'expired'));
  const factsExp = KB.factsForRequest('سعر WE Space MAX 1500', { packages: ['space-max-1500'], systems: [], listSystem: 'we-space', codes: [], procedures: [], fees: [], usage: true });
  t('server facts disclose expired', factsExp.includes('عرض منتهي'), factsExp.slice(0, 300));
  const listLine = factsExp.split('\n').find(l => l.indexOf('باقات ') === 0) || '';
  t('expired excluded from system price list facts', listLine.indexOf('MAX 1500') === -1, listLine.slice(0, 200));
  /* client parity + recommendation exclusion */
  const storeMap = {};
  global.localStorage = { getItem: k => (k in storeMap ? storeMap[k] : null), setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
  const servedText = JSON.stringify(served);
  global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(servedText) });
  const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
  require(path.join(ROOT, 'vercel-site/js/search.js'));
  require(path.join(ROOT, 'vercel-site/js/advisor.js'));
  const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
  const coachData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/sales-coach.json'), 'utf8'));
  S.coach = () => coachData;
  await S.loadKnowledge();
  const expPkg = S.getPackage('space-max-1500');
  t('client validityState expired', S.validityState(expPkg) === 'expired', S.validityState(expPkg));
  t('client isSellable false for expired', S.isSellable(expPkg) === false);
  const fm = Chat.factsMeta(S, 'سعر WE Space MAX 1500');
  t('client facts disclose expired (parity wording)', fm.text.includes('عرض منتهي'), fm.text.slice(0, 300));
  const parityServer = KB.renderFacts(KB.sanitizeMeta(fm.meta));
  t('client/server facts parity with expired package', parityServer === fm.text, parityServer === fm.text ? '' : 'client=' + fm.text.slice(0, 160) + ' || server=' + parityServer.slice(0, 160));
  const ans = Chat.answer(S, 'عايز باقة نت للبيت 1500 جيجا', {});
  const ansText = typeof ans === 'string' ? ans : (ans && (ans.html || ans.text)) || '';
  t('expired offer not recommended', ansText.indexOf('MAX 1500') === -1 || ansText.indexOf('منتهي') !== -1, ansText.slice(0, 300));
  const ans2 = Chat.answer(S, 'سعر WE Space MAX 1500', {});
  const ans2Text = typeof ans2 === 'string' ? ans2 : (ans2 && (ans2.html || ans2.text)) || '';
  t('direct ask discloses expired', ans2Text.indexOf('منتهي') !== -1, ans2Text.slice(0, 300));
  /* cleanup expiry so later suites in this file see clean state */
  r = await kb('POST', {}, { op: 'transition', fact_key: EK, to_status: 'Draft', why: 'cleanup' });
  r = await kb('POST', {}, { op: 'set-validity', fact_key: EK, valid_from: null, valid_to: null, why: 'cleanup' });
  r = await kb('POST', {}, { op: 'transition', fact_key: EK, to_status: 'Published', publish_direct: true, why: 'cleanup' });
  t('expiry cleanup republishes', r.statusCode === 200 && r.body.fact.state === 'current');

  /* ---------- conflict resolution: Gold staff ---------- */
  const _K0 = KB._loadKb();
  const _goldSys = _K0.systems.find(s => s.id === 'we-gold');
  const _gold600 = _goldSys.packages.find(p => p.id === 'gold-home-600');
  const discBefore = KB._disclosureFor(_gold600, _goldSys);
  t('gold staff disclosure fires before resolution', !!discBefore, String(discBefore));
  r = await kb('POST', {}, { op: 'resolve-conflict', conflict_id: 'gold-staff-600', choice: { mode: 'matrix' } });
  t('resolve without evidence rejected', r.statusCode === 400 && r.body.reason === 'evidence_required');
  r = await kb('POST', {}, { op: 'resolve-conflict', conflict_id: 'gold-staff-600', choice: { mode: 'matrix' }, evidence: 'BSS screen 2026-12-09' });
  t('gold-staff-600 resolved', r.statusCode === 200 && r.body.conflict.status === 'resolved', JSON.stringify(r.body).slice(0, 200));
  await KB.refreshFactOverrides(true);
  const _b1 = await factstore.getBundle();
  t('staff price now matrix value 451.86', KB._effectiveValue('pkg:gold-home-600:staff50_price_incl', _b1.num) === 451.86, String(KB._effectiveValue('pkg:gold-home-600:staff50_price_incl', _b1.num)));
  t('standalone staff price aligned', KB._effectiveValue('pkg:gold-standalone-600:staff50_price_incl', _b1.num) === 451.86);
  t('applied package object carries resolved staff price', _gold600.staff50_price_incl === 451.86, String(_gold600.staff50_price_incl));
  const discAfter = KB._disclosureFor(_gold600, _goldSys);
  t('disclosure stops after resolution', discAfter === null, String(discAfter));
  served = await servedData();
  const c600 = (served.conflicts || []).find(c => c.id === 'gold-staff-600');
  t('served conflicts overlay resolved', !!c600 && c600.status === 'resolved' && !c600.evidence, JSON.stringify(c600 && c600.status));
  r = await kb('POST', {}, { op: 'resolve-conflict', conflict_id: 'gold-staff-600', choice: { mode: 'field' }, evidence: 'again' });
  t('double resolve rejected 409', r.statusCode === 409);
  r = await kb('POST', {}, { op: 'reopen-conflict', conflict_id: 'gold-staff-600', why: 'test reopen' });
  t('reopen ok', r.statusCode === 200 && r.body.conflict.status === 'open');
  r = await kb('POST', {}, { op: 'resolve-conflict', conflict_id: 'gold-staff-600', choice: { mode: 'field' }, evidence: 'BSS confirms field value 452.41' });
  await KB.refreshFactOverrides(true);
  const _b2 = await factstore.getBundle();
  t('re-resolve with field value', r.statusCode === 200 && KB._effectiveValue('pkg:gold-home-600:staff50_price_incl', _b2.num) === 452.41);
  t('matrix cell aligned to field value', KB._effectiveValue('matrix:we-gold:gold_home_staff50_price_incl:150:600', _b2.num) === 452.41, String(KB._effectiveValue('matrix:we-gold:gold_home_staff50_price_incl:150:600', _b2.num)));

  /* ---------- conflict resolution: Mix Plus 400 ---------- */
  r = await kb('POST', {}, { op: 'resolve-conflict', conflict_id: 'conflict-10', choice: { mode: 'computed' }, evidence: 'BSS confirms computed incl' });
  t('conflict-10 resolved', r.statusCode === 200 && r.body.conflict.status === 'resolved');
  await KB.refreshFactOverrides(true);
  const _b3 = await factstore.getBundle();
  t('mixplus-400 price now 674.75', KB._effectiveValue('pkg:mixplus-400:price_incl', _b3.num) === 674.75, String(KB._effectiveValue('pkg:mixplus-400:price_incl', _b3.num)));

  /* ---------- conflict resolution: billing ---------- */
  r = await kb('GET', { view: 'conflicts', status: 'open' });
  const billingGroup = (r.body.groups || []).find(g => g.id === 'billing');
  t('billing group has 42 open', billingGroup && billingGroup.open === 42, String(billingGroup && billingGroup.open));
  const bTarget = billingGroup.items[0];
  const bPkg = bTarget.affected.packages[0];
  r = await kb('POST', {}, { op: 'resolve-conflict', conflict_id: bTarget.id, choice: { group: 'bill' }, evidence: 'BSS billing screen' });
  t('billing conflict resolved', r.statusCode === 200 && r.body.conflict.status === 'resolved');
  served = await servedData();
  t('billing_group served as bill', served.admin_layer && served.admin_layer.pkgOverrides && served.admin_layer.pkgOverrides[bPkg] && served.admin_layer.pkgOverrides[bPkg].billing_group === 'bill', JSON.stringify(served.admin_layer && served.admin_layer.pkgOverrides && served.admin_layer.pkgOverrides[bPkg]));
  r = await kb('GET', { view: 'conflicts', status: 'open' });
  t('billing open drops to 41', (r.body.groups.find(g => g.id === 'billing') || {}).open === 41);

  /* ---------- te.eg accept + dismiss ---------- */
  r = await kb('GET', { view: 'review-queue' });
  t('queue aggregates', r.body.counts.total === r.body.counts.docs_pending + r.body.counts.teeg + r.body.counts.drafts);
  const teeg0 = r.body.teeg[0];
  r = await kb('POST', {}, { op: 'teeg-accept', pkg_id: teeg0.pkg_id });
  t('teeg accept ok', r.statusCode === 200 && r.body.value === teeg0.official_incl, JSON.stringify(r.body).slice(0, 160));
  served = await servedData();
  t('teeg price served', served.num_overrides && served.num_overrides['pkg:' + teeg0.pkg_id + ':price_incl'] && served.num_overrides['pkg:' + teeg0.pkg_id + ':price_incl'].value === teeg0.official_incl);
  r = await kb('GET', { view: 'review-queue' });
  t('teeg count drops after accept', r.body.counts.teeg === 14, String(r.body.counts.teeg));
  const teeg1 = r.body.teeg[0];
  r = await kb('POST', {}, { op: 'teeg-dismiss', pkg_id: teeg1.pkg_id, why: 'checked BSS, ours is right' });
  t('teeg dismiss ok', r.statusCode === 200);
  r = await kb('GET', { view: 'review-queue' });
  t('teeg count drops after dismiss', r.body.counts.teeg === 13, String(r.body.counts.teeg));

  /* ---------- add draft -> review queue -> publish ---------- */
  r = await kb('POST', {}, { op: 'add-fact', kind: 'code', system_id: 'nitro', value: { service: 'كود اختبار المرحلة 4', code: '*9999#' }, why: 'phase4 test code' });
  t('add code draft ok', r.statusCode === 200 && r.body.status === 'Draft', JSON.stringify(r.body).slice(0, 160));
  const draftKey = r.body.key;
  served = await servedData();
  const nitroSys = (served.systems || []).find(s => s.id === 'nitro');
  const layerCodes = JSON.stringify(served.admin_layer || {});
  t('draft code not served to employees', layerCodes.indexOf('*9999#') === -1);
  r = await kb('GET', { view: 'review-queue' });
  t('draft appears in review queue', (r.body.drafts || []).some(d => d.fact_key === draftKey));
  r = await kb('POST', {}, { op: 'review-draft', fact_key: draftKey, decision: 'publish' });
  t('draft publish without why rejected', r.statusCode === 400);
  r = await kb('POST', {}, { op: 'review-draft', fact_key: draftKey, decision: 'publish', why: 'verified test code' });
  t('draft publish ok', r.statusCode === 200 && r.body.status === 'Published');
  served = await servedData();
  t('published code now served', JSON.stringify(served.admin_layer || {}).indexOf('*9999#') !== -1);
  r = await kb('POST', {}, { op: 'add-package', system_id: 'nitro', package: { name: 'باقة اختبار مرحلة 4', price_incl: '99', period: 'monthly' }, why: 'phase4 test pkg', publish: true });
  t('add package direct publish ok', r.statusCode === 200 && r.body.status === 'Published', JSON.stringify(r.body).slice(0, 200));
  served = await servedData();
  t('new package served in layer', JSON.stringify(served.admin_layer || {}).indexOf('باقة اختبار مرحلة 4') !== -1);
  r = await kb('POST', {}, { op: 'add-package', system_id: 'nitro', package: { name: 'باقة مسودة مرحلة 4', price_incl: '88', period: 'monthly' }, why: 'draft pkg' });
  t('add package draft ok', r.statusCode === 200 && r.body.status === 'Draft');
  served = await servedData();
  t('draft package not served', JSON.stringify(served.admin_layer || {}).indexOf('باقة مسودة مرحلة 4') === -1);

  /* ---------- audit viewer ---------- */
  let ar = mockRes(); await auditApi(req('GET', null, bearer(AT), { action: 'conflict_resolve' }), ar);
  t('audit filter by action', ar.statusCode === 200 && ar.body.entries.length >= 3 && ar.body.entries.every(e => e.action === 'conflict_resolve'), JSON.stringify(ar.body.entries && ar.body.entries.length));
  t('audit entries carry conflict_id', ar.body.entries.some(e => e.conflict_id === 'gold-staff-600'));
  ar = mockRes(); await auditApi(req('GET', null, bearer(AT), { fact: 'nitro-29' }), ar);
  t('audit filter by fact', ar.body.entries.length >= 2 && ar.body.entries.some(e => e.fact_key === 'pkg:nitro-29:price'), JSON.stringify(ar.body.entries && ar.body.entries.length));
  ar = mockRes(); await auditApi(req('GET', null, bearer(AT), { format: 'csv' }), ar);
  t('audit CSV export', ar.statusCode === 200 && String(ar.headers['Content-Disposition'] || '').indexOf('we-audit-log.csv') !== -1 && String(ar.sent || '').indexOf('fact_key') !== -1);
  ar = mockRes(); await auditApi(req('GET', null, bearer(AT), { from: '2999-01-01' }), ar);
  t('audit date filter future empty', ar.body.entries.length === 0);
  const allAudit = await audit.read(500);
  t('audit completeness: publish_direct logged', allAudit.some(e => e.action === 'fact_publish_direct'));
  t('audit completeness: expire logged', allAudit.some(e => e.action === 'fact_expire'));
  t('audit completeness: price_accept logged', allAudit.some(e => e.action === 'price_accept'));
  t('audit completeness: transitions logged', allAudit.some(e => e.action === 'fact_transition'));

  /* ---------- viewer 403 matrix + unauthenticated ---------- */
  for (const view of ['counts', 'facts', 'fact', 'entities', 'conflicts', 'review-queue', 'expired']) {
    r = await kb('GET', { view: view, key: 'pkg:nitro-29:price' }, null, VT);
    t('viewer kb-admin GET ' + view + ' 403', r.statusCode === 403, String(r.statusCode));
  }
  for (const op of ['set-fact', 'transition', 'set-validity', 'restore', 'archive', 'add-package', 'add-system', 'add-fact', 'resolve-conflict', 'reopen-conflict', 'teeg-accept', 'teeg-dismiss', 'review-draft']) {
    r = await kb('POST', {}, { op: op, fact_key: 'pkg:nitro-29:price', value: 1, why: 'x', conflict_id: 'gold-staff-600', evidence: 'x', pkg_id: 'nitro-29', system_id: 'nitro', kind: 'code', package: { name: 'x', price_incl: '1' }, system: { name_ar: 'x', division: 'Mobile' }, decision: 'publish', to_status: 'Published', history_index: 0 }, VT);
    t('viewer kb-admin POST ' + op + ' 403', r.statusCode === 403, String(r.statusCode));
  }
  r = mockRes(); await fo._kbAdminHandler(req('GET', null, {}, { view: 'counts' }), r);
  t('unauthenticated kb-admin 401', r.statusCode === 401, String(r.statusCode));
  ar = mockRes(); await auditApi(req('GET', null, bearer(VT), {}), ar);
  t('viewer audit 403', ar.statusCode === 403, String(ar.statusCode));

  /* ---------- provenance stays internal ---------- */
  served = await servedData(VT);
  const servedStr = JSON.stringify(served);
  t('employee payload has no source_ref', servedStr.indexOf('source_ref') === -1);
  t('employee payload has no PDF provenance', servedStr.indexOf('All In One') === -1 && servedStr.indexOf('source_ref') === -1 && servedStr.indexOf('7-11-2026') === -1);
  t('employee payload has no conflict evidence', servedStr.indexOf('BSS screen 2026-12-09') === -1);
  t('employee payload carries fact_validity', !!served.fact_validity);

  console.log('kb-admin-test: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
