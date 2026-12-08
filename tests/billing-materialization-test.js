/* billing-materialization-test (WE Smart 3.0 Phase 2, M1): the 159
   billing-null packages carry explicit stored billing_group
   (card 54 / bill 68 / corp 37) with internal billing_basis evidence;
   unknown = 0; the 31 uncertain classifications are open registry
   conflicts, not guesses; stored group wins over the runtime
   classifier (now suggestion-only); admin correction through the
   unified fact store flips both payload and server facts. */
'use strict';
const path = require('path');
const fs = require('fs');
const API = path.join(__dirname, '..', 'vercel-site', 'api');
const SITE = path.join(__dirname, '..', 'vercel-site');
const ROOT = path.join(__dirname, '..');
const { hashPassword } = require(path.join(API, '_auth'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env.AUTH_SECRET = 'billing-materialization-secret-32-ch-x';
process.env.VIEWER_PW_HASH = hashPassword('viewer-test-pw');
delete process.env.KV_REST_API_URL;
delete process.env.KV_REST_API_TOKEN;

function mockRes() {
  return {
    statusCode: 0, body: null, headers: {}, sent: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.sent = b; return this; }
  };
}
let ipSeq = 400;
function req(method, body, headers, query) {
  return { method: method, body: body, query: query || {}, headers: Object.assign({ 'x-forwarded-for': '10.4.0.' + (++ipSeq) }, headers || {}) };
}
function bearer(t) { return { authorization: 'Bearer ' + t }; }

let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra ? '— ' + extra : ''); } }

(async () => {
  const merged = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'merged-v4.json'), 'utf8'));
  const meta = require(path.join(API, '_kb-metadata.json'));
  const pkgsMeta = meta.metadata.packages || {};
  const counts = meta.metadata.counts || {};

  /* materialization counts */
  t('counts: 159 billing-null materialized', counts.billing_null_materialized === 159, JSON.stringify(counts));
  t('counts: card 54 / bill 68 / corp 37', counts.billing_null_counts && counts.billing_null_counts.card === 54 && counts.billing_null_counts.bill === 68 && counts.billing_null_counts.corp === 37);
  t('counts: 42 uncertain (31 packages + 11 WE Air devices)', counts.billing_uncertain === 42, String(counts.billing_uncertain));

  /* every billing-null package has stored group + basis; unknown = 0 */
  const nullPkgs = [];
  let unknown = 0, missingBasis = 0, groupCounts = { card: 0, bill: 0, corp: 0 };
  merged.systems.forEach(function (s) {
    (s.packages || []).concat(s.devices || []).forEach(function (p) {
      const m = pkgsMeta[p.id];
      if (!m || !m.billing_group) { unknown++; return; }
      if (p.billing == null) {
        nullPkgs.push(p.id);
        groupCounts[m.billing_group]++;
        if (!m.billing_basis) missingBasis++;
      }
    });
  });
  t('unknown billing = 0 across all packages/devices', unknown === 0, String(unknown));
  t('159 billing-null packages found in base', nullPkgs.length === 159, String(nullPkgs.length));
  t('materialized split card54/bill68/corp37', groupCounts.card === 54 && groupCounts.bill === 68 && groupCounts.corp === 37, JSON.stringify(groupCounts));
  t('every materialized package carries billing_basis evidence', missingBasis === 0, String(missingBasis));

  /* uncertain ones are registry conflicts, marked unconfirmed */
  const billingConflicts = (meta.registry.conflicts || []).filter(c => String(c.id).indexOf('billing-') === 0);
  t('registry has 42 billing conflicts (31 packages + 11 devices)', billingConflicts.length === 42, String(billingConflicts.length));
  t('billing conflicts all open + need BSS', billingConflicts.every(c => c.status === 'open' && (c.needs_bss === true || /BSS/.test(JSON.stringify(c)))));
  t('billing conflicts carry classifier evidence', billingConflicts.every(c => JSON.stringify(c).length > 80));
  t('billing conflicts do not fire customer disclosure (internal)', billingConflicts.every(c => !c.disclosure || c.disclosure.fires !== true));

  /* employee payload bakes stored groups */
  const clientKb = JSON.parse(JSON.parse(fs.readFileSync(path.join(API, '_client-kb.json'), 'utf8')).text);
  let baked = 0, bakedMissing = 0;
  clientKb.systems.forEach(function (s) {
    (s.packages || []).concat(s.devices || []).forEach(function (p) {
      if (p.billing_group) baked++; else bakedMissing++;
    });
  });
  t('employee payload bakes billing_group on every package', bakedMissing === 0 && baked > 400, baked + '/' + (baked + bakedMissing));
  t('employee payload carries no billing_basis', !JSON.stringify(clientKb).includes('billing_basis'));

  /* stored group wins over classifier suggestion (client + server) */
  const storeMap = {};
  global.localStorage = {
    getItem: k => (k in storeMap ? storeMap[k] : null),
    setItem: (k, v) => { storeMap[k] = String(v); },
    removeItem: k => { delete storeMap[k]; }
  };
  global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(JSON.stringify(clientKb)), json: () => Promise.resolve(clientKb) });
  delete require.cache[require.resolve(path.join(SITE, 'js', 'store.js'))];
  const S = require(path.join(SITE, 'js', 'store.js'));
  await S.loadKnowledge();
  const probe = { id: 'probe-pkg', name: 'Probe', billing: 'prepaid', billing_group: 'corp' };
  t('client groupOfPackage prefers stored billing_group', S.groupOfPackage(probe) === 'corp', S.groupOfPackage(probe));
  t('client suggestGroupBasis stays classifier-only', typeof S.suggestGroupBasis === 'function');
  const pools = S.divisionGroupCounts('Mobile');
  const poolTotal = pools.card.packages + pools.bill.packages + pools.corp.packages;
  t('division pools computed from stored groups', poolTotal > 100, JSON.stringify(pools));

  const KB = require(path.join(API, '_kb.js'));
  t('server groupOfPackage prefers stored billing_group', KB._groupOfPackage(probe) === 'corp', KB._groupOfPackage(probe));

  /* admin correction through the unified store */
  const login = require(path.join(API, 'login.js'));
  const facts = require(path.join(API, 'fact-overrides.js'));
  const factstore = require(path.join(API, '_factstore.js'));
  const audit = require(path.join(API, '_audit.js'));
  const ratelimit = require(path.join(API, '_ratelimit.js'));
  factstore._reset(); audit._reset(); ratelimit._reset(); await KB.refreshFactOverrides(true);
  let r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }), r);
  const VT = r.body.token;
  r = mockRes(); await login(req('POST', { user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  const AT = r.body.token;

  /* pick a billing-null package materialized as bill; correct to card */
  const targetId = nullPkgs.find(id => pkgsMeta[id].billing_group === 'bill');
  t('correction target exists (bill-materialized)', !!targetId, String(targetId));
  const targetPkg = (() => { let f = null; merged.systems.forEach(s => (s.packages || []).concat(s.devices || []).forEach(p => { if (p.id === targetId) f = p; })); return f; })();
  r = mockRes(); await facts(req('POST', { key: 'pkg:' + targetId + ':billing_group', value: 'card', why: 'billing_correction' }, bearer(AT)), r);
  t('admin billing_group correction accepted', r.statusCode === 200 && r.body.ok === true, JSON.stringify(r.body).slice(0, 200));
  await KB.refreshFactOverrides(true);
  const factsText = KB.factsForRequest('سعر ' + targetPkg.name);
  t('server facts label corrected package as card systems', factsText.includes('أنظمة الكارت'), factsText.slice(0, 300));

  r = mockRes(); await facts(req('GET', null, bearer(VT), { view: 'layer' }), r);
  t('employee layer reflects billing correction', r.body.admin_layer.pkgOverrides[targetId] && r.body.admin_layer.pkgOverrides[targetId].billing_group === 'card');

  /* raw billing correction also flips the group */
  r = mockRes(); await facts(req('POST', { key: 'pkg:' + targetId + ':billing', value: 'postpaid', why: 'billing_correction' }, bearer(AT)), r);
  t('admin raw billing correction accepted', r.statusCode === 200 && r.body.ok === true, JSON.stringify(r.body).slice(0, 200));
  await KB.refreshFactOverrides(true);
  const factsText2 = KB.factsForRequest('سعر ' + targetPkg.name);
  t('explicit billing_group record still wins over raw billing', factsText2.includes('أنظمة الكارت'), factsText2.slice(0, 300));

  /* invalid group + viewer write rejected */
  r = mockRes(); await facts(req('POST', { key: 'pkg:' + targetId + ':billing_group', value: 'banana' }, bearer(AT)), r);
  t('invalid billing_group value -> 400', r.statusCode === 400, String(r.statusCode));
  r = mockRes(); await facts(req('POST', { key: 'pkg:' + targetId + ':billing_group', value: 'corp' }, bearer(VT)), r);
  t('viewer billing correction -> 403', r.statusCode === 403, String(r.statusCode));

  console.log('billing-materialization-test: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('billing-materialization-test crashed:', e); process.exit(1); });
