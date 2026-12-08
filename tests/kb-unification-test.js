/* kb-unification-test (WE Smart 3.0 Phase 2, H1): ONE server-side fact
   store backs every admin edit path. A classic-editor-style edit sent
   through the unified API must reach the employee payload (/api/data)
   AND the server facts (_kb.js); viewer writes are 403; the old
   localStorage-only publish path is gone (saveAdmin is cache-only,
   persistAdmin is the only publish route); pre-existing local overrides
   migrate to the server on first admin load. */
'use strict';
const path = require('path');
const fs = require('fs');
const API = path.join(__dirname, '..', 'vercel-site', 'api');
const SITE = path.join(__dirname, '..', 'vercel-site');
const { hashPassword } = require(path.join(API, '_auth'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env.AUTH_SECRET = 'kb-unification-test-secret-32-chars-xx';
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
let ipSeq = 200;
function req(method, body, headers, query) {
  return { method: method, body: body, query: query || {}, headers: Object.assign({ 'x-forwarded-for': '10.2.0.' + (++ipSeq) }, headers || {}) };
}
function bearer(t) { return { authorization: 'Bearer ' + t }; }

let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra ? '— ' + extra : ''); } }

async function employeePayload(data, tok) {
  let r = mockRes(); await data(req('GET', null, bearer(tok), { part: 'manifest' }), r);
  const manifest = r.body;
  let joined = '';
  for (let i = 0; i < manifest.parts.length; i++) {
    const rr = mockRes(); await data(req('GET', null, bearer(tok), { part: String(i) }), rr);
    joined += String(rr.sent);
  }
  return { manifest: manifest, payload: JSON.parse(joined), text: joined };
}

(async () => {
  const login = require(path.join(API, 'login.js'));
  const data = require(path.join(API, 'data.js'));
  const facts = require(path.join(API, 'fact-overrides.js'));
  const factstore = require(path.join(API, '_factstore.js'));
  const audit = require(path.join(API, '_audit.js'));
  const ratelimit = require(path.join(API, '_ratelimit.js'));
  const KB = require(path.join(API, '_kb.js'));
  factstore._reset(); audit._reset(); ratelimit._reset();
  await KB.refreshFactOverrides(true);

  let r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }), r);
  const VT = r.body.token;
  r = mockRes(); await login(req('POST', { user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  const AT = r.body.token;
  t('tokens issued', !!VT && !!AT);

  /* baseline */
  const base = await employeePayload(data, VT);
  const baseVersion = base.manifest.kb_version;
  t('baseline payload has kb_version + overlay keys', !!baseVersion && base.payload.admin_layer && base.payload.num_overrides);
  const factsBefore = KB.factsForRequest('سعر WE Gold 600');
  t('baseline facts show base Gold 600 price 751.86', factsBefore.includes('751.86'), factsBefore.slice(0, 200));

  /* classic-editor-style edit through the unified API (apply-layer) */
  const layer = JSON.parse(JSON.stringify(base.payload.admin_layer));
  layer.pkgOverrides = layer.pkgOverrides || {};
  layer.pkgOverrides['gold-home-600'] = { price_incl: 760, _updated_at: '2026-12-08' };
  r = mockRes(); await facts(req('POST', { action: 'apply-layer', layer: layer, numSynced: true, why: 'price_edit' }, bearer(AT)), r);
  t('apply-layer admin write ok', r.statusCode === 200 && r.body.ok === true, JSON.stringify(r.body).slice(0, 200));
  t('kb_version bumped after approved write', r.body.kb_version && r.body.kb_version !== baseVersion, r.body.kb_version + ' vs ' + baseVersion);
  t('apply-layer reports the changed key', (r.body.changed || []).indexOf('pkg:gold-home-600:price_incl') !== -1, JSON.stringify(r.body.changed));

  /* employee payload reflects the edit */
  const after = await employeePayload(data, VT);
  t('employee payload kb_version advanced', after.manifest.kb_version === r.body.kb_version);
  /* numeric package fields travel via num_overrides (the client mirrors
     them into pkgOverrides through textedit, as before Phase 2) */
  const numRec = after.payload.num_overrides['pkg:gold-home-600:price_incl'];
  t('employee payload num_overrides carries the edit', numRec && numRec.value === 760, JSON.stringify(after.payload.num_overrides).slice(0, 200));

  /* server facts reflect the edit */
  await KB.refreshFactOverrides(true);
  const factsAfter = KB.factsForRequest('سعر WE Gold 600');
  t('server facts show edited price 760', factsAfter.includes('760'), factsAfter.slice(0, 300));
  t('server facts no longer show 751.86 for Gold 600', !factsAfter.includes('751.86'), factsAfter.slice(0, 300));

  /* audit trail old→new */
  r = mockRes(); await facts(req('GET', null, bearer(AT), { key: 'pkg:gold-home-600:price_incl' }), r);
  t('record carries old_value 751.86 + why', r.body.record && r.body.record.old_value === 751.86 && r.body.record.why === 'price_edit', JSON.stringify(r.body.record).slice(0, 300));
  t('record carries who/when', !!r.body.record.updated_by && !!r.body.record.updated_at);

  /* viewer write → 403, forged → 401 */
  r = mockRes(); await facts(req('POST', { key: 'pkg:gold-home-600:price_incl', value: 1 }, bearer(VT)), r);
  t('viewer single-fact write -> 403', r.statusCode === 403, String(r.statusCode));
  r = mockRes(); await facts(req('POST', { action: 'apply-layer', layer: layer }, bearer(VT)), r);
  t('viewer apply-layer -> 403', r.statusCode === 403, String(r.statusCode));
  r = mockRes(); await facts(req('POST', { key: 'pkg:gold-home-600:price_incl', value: 1 }, bearer('forged.token')), r);
  t('forged token write -> 401', r.statusCode === 401, String(r.statusCode));
  r = mockRes(); await facts(req('DELETE', { key: 'pkg:gold-home-600:price_incl' }, bearer(VT)), r);
  t('viewer archive -> 403', r.statusCode === 403, String(r.statusCode));

  /* te.eg review accept routes through the same store with source_type */
  const layer2 = JSON.parse(JSON.stringify(after.payload.admin_layer));
  /* a real synced client carries the numeric mirror in its layer */
  layer2.pkgOverrides['gold-home-600'] = { price_incl: 760, _updated_at: '2026-12-08', _source: 'تعديل أدمن — بيانات الشركة' };
  layer2.pkgOverrides['gold-home-890'] = { price_incl: 1111.5, _updated_at: '2026-12-08', _source: 'te.eg' };
  r = mockRes(); await facts(req('POST', { action: 'apply-layer', layer: layer2, numSynced: true, why: 'price_accept' }, bearer(AT)), r);
  t('te.eg accept apply-layer ok', r.statusCode === 200 && r.body.ok === true);
  r = mockRes(); await facts(req('GET', null, bearer(AT), { key: 'pkg:gold-home-890:price_incl' }), r);
  t('te.eg accept record source_type=te.eg', r.body.record && r.body.record.source_type === 'te.eg', JSON.stringify(r.body.record).slice(0, 200));

  /* ---------- behavioral: client store publishes via persistAdmin ---------- */
  const storeMap = {};
  global.localStorage = {
    getItem: k => (k in storeMap ? storeMap[k] : null),
    setItem: (k, v) => { storeMap[k] = String(v); },
    removeItem: k => { delete storeMap[k]; }
  };
  global.WEAuth = {
    getSession: () => ({ role: 'admin' }),
    authHeaders: h => Object.assign({}, h || {}, { authorization: 'Bearer ' + AT })
  };
  function routerFetch(url, opts) {
    opts = opts || {};
    const u = String(url);
    const q = {};
    const qs = u.split('?')[1] || '';
    qs.split('&').forEach(function (kv) { const p = kv.split('='); if (p[0]) q[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ''); });
    const handler = u.indexOf('api/data') === 0 ? data : u.indexOf('api/fact-overrides') === 0 ? facts : null;
    if (!handler) return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}), text: () => Promise.resolve('') });
    const mres = mockRes();
    const mreq = req(opts.method || 'GET', opts.body ? JSON.parse(opts.body) : null, opts.headers || {}, q);
    return handler(mreq, mres).then(function () {
      const text = mres.sent != null ? String(mres.sent) : JSON.stringify(mres.body == null ? '' : mres.body);
      return {
        ok: mres.statusCode >= 200 && mres.statusCode < 300, status: mres.statusCode,
        json: () => Promise.resolve(typeof mres.body === 'object' && mres.body !== null ? mres.body : JSON.parse(text)),
        text: () => Promise.resolve(text)
      };
    });
  }
  global.fetch = routerFetch;
  delete require.cache[require.resolve(path.join(SITE, 'js', 'store.js'))];
  const S = require(path.join(SITE, 'js', 'store.js'));
  global.WETextRegistry = {};
  const WEText = require(path.join(SITE, 'js', 'textedit.js'));
  await S.loadKnowledge();
  /* the client mirrors payload num_overrides into pkgOverrides (textedit) */
  WEText._internals.applyNumOverrides(S.state.K.num_overrides || {});
  t('client loaded server layer (Gold 600 = 760)', S.priceOf(S.getPackage('gold-home-600')) === 760, String(S.priceOf(S.getPackage('gold-home-600'))));
  t('client kbVersion tracked', !!S.state.kbVersion);

  /* mutate + persistAdmin publishes; a fresh client sees it */
  S.state.admin.pkgOverrides['gold-home-1200'] = { price_incl: 1555.5, _updated_at: '2026-12-08' };
  const okPersist = await S.persistAdmin('price_edit');
  t('persistAdmin resolves true after server confirm', okPersist === true);
  const fresh = await employeePayload(data, VT);
  t('fresh employee payload sees client-published edit', fresh.payload.num_overrides['pkg:gold-home-1200:price_incl'] && fresh.payload.num_overrides['pkg:gold-home-1200:price_incl'].value === 1555.5);

  /* saveAdmin alone must NOT publish (local cache only) */
  S.state.admin.pkgOverrides['gold-home-1500'] = { price_incl: 1999, _updated_at: '2026-12-08' };
  S.saveAdmin();
  const afterLocalOnly = await employeePayload(data, VT);
  t('saveAdmin alone does not publish to server', !(afterLocalOnly.payload.num_overrides['pkg:gold-home-1500:price_incl']));

  /* failed publish reverts to server baseline (no silent local publish) */
  const realFetch = global.fetch;
  global.fetch = () => Promise.reject(new Error('offline'));
  const okFail = await S.persistAdmin('price_edit');
  t('persistAdmin resolves false when server unreachable', okFail === false);
  t('failed publish reverts local layer to baseline', !(S.state.admin.pkgOverrides['gold-home-1500']));
  global.fetch = realFetch;

  /* ---------- migration of pre-existing local overrides ---------- */
  factstore._reset(); await KB.refreshFactOverrides(true);
  Object.keys(storeMap).forEach(k => delete storeMap[k]);
  storeMap['wesmart.admin'] = JSON.stringify({
    pkgOverrides: { 'gold-home-2300': { price_incl: 2600, _updated_at: '2026-12-01' } },
    sysOverrides: {}, pkgCustomFields: {}, sysCustomFields: {}, addedPackages: {}, addedSystems: [], hiddenPackages: {}, hiddenSystems: {}
  });
  delete require.cache[require.resolve(path.join(SITE, 'js', 'store.js'))];
  const S2 = require(path.join(SITE, 'js', 'store.js'));
  await S2.loadKnowledge();
  if (S2.state._migrationPromise) await S2.state._migrationPromise;
  const migrated = await employeePayload(data, VT);
  t('pre-existing local override migrated to server', migrated.payload.num_overrides['pkg:gold-home-2300:price_incl'] && migrated.payload.num_overrides['pkg:gold-home-2300:price_incl'].value === 2600);
  t('migration flag set after migration', storeMap['wesmart.kbMigratedV3'] === 'true' || JSON.parse(storeMap['wesmart.kbMigratedV3'] || 'false') === true, storeMap['wesmart.kbMigratedV3']);

  /* ---------- static: local-only publish path is gone ---------- */
  const adminSrc = fs.readFileSync(path.join(SITE, 'js', 'admin.js'), 'utf8');
  t('admin.js publishes via persistAdmin', adminSrc.includes('persistAdmin'));
  t('admin.js has no saveAdmin+refreshIndex+auditPost local publish', !/S\.saveAdmin\(\);\s*S\.refreshIndex\(\);\s*auditPost\('price_edit'/.test(adminSrc));
  const storeSrc = fs.readFileSync(path.join(SITE, 'js', 'store.js'), 'utf8');
  t('store.js exposes persistAdmin', /persistAdmin/.test(storeSrc) && /api\/fact-overrides/.test(storeSrc));

  console.log('kb-unification-test: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('kb-unification-test crashed:', e); process.exit(1); });
