/* Phase 5 harness: real API handlers + manifest-faithful client reload.
   The fetch stub answers api/data?part=manifest, part=<i>&v=<kb_version>
   and part=coach from the live data handler, records every URL, and lets
   a test prove that ONE S.loadKnowledge() after an approved edit is enough
   for every surface (chat/search/advisor/server facts) to see the new KB. */
'use strict';
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..', '..');
const API = path.join(ROOT, 'vercel-site', 'api');
const { hashPassword } = require(path.join(API, '_auth'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env.AUTH_SECRET = 'phase5-test-secret-0123456789abcdef0123456789abcdef';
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
let ipSeq = 900;
function req(method, body, headers, query) {
  return { method, body, query: query || {}, headers: Object.assign({ 'x-forwarded-for': '10.9.0.' + (++ipSeq) }, headers || {}) };
}
function bearer(t) { return { authorization: 'Bearer ' + t }; }
function strip(html) { return String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

async function boot() {
  const storeMap = {};
  global.localStorage = {
    getItem: k => (k in storeMap ? storeMap[k] : null),
    setItem: (k, v) => { storeMap[k] = String(v); },
    removeItem: k => { delete storeMap[k]; }
  };
  const login = require(path.join(API, 'login.js'));
  const data = require(path.join(API, 'data.js'));
  const fo = require(path.join(API, 'fact-overrides.js'));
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

  const urls = [];
  global.fetch = async url => {
    const u = String(url);
    urls.push(u);
    const q = {};
    const qs = u.split('?')[1] || '';
    qs.split('&').forEach(pair => { const i = pair.indexOf('='); if (i > 0) q[pair.slice(0, i)] = decodeURIComponent(pair.slice(i + 1)); });
    const res = mockRes();
    await data(req('GET', null, bearer(VT), q), res);
    const text = res.sent != null ? res.sent : JSON.stringify(res.body || {});
    return { ok: res.statusCode === 200, status: res.statusCode, text: () => Promise.resolve(text), json: () => Promise.resolve(JSON.parse(text)) };
  };

  const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
  const Search = require(path.join(ROOT, 'vercel-site/js/search.js'));
  const Adv = require(path.join(ROOT, 'vercel-site/js/advisor.js'));
  const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
  let WEText = null;
  try { WEText = require(path.join(ROOT, 'vercel-site/js/textedit.js')); } catch (e) { WEText = global.WEText || null; }

  async function kb(method, query, body, tok) {
    const res = mockRes();
    await fo._kbAdminHandler(req(method, body, bearer(tok || AT), query), res);
    return res;
  }
  async function factsPost(body, tok) {
    const res = mockRes();
    await fo(req('POST', body, bearer(tok || AT)), res);
    return res;
  }
  async function served() {
    const m = mockRes(); await data(req('GET', null, bearer(VT), { part: 'manifest' }), m);
    let text = '';
    for (let i = 0; i < m.body.parts.length; i++) {
      const p = mockRes(); await data(req('GET', null, bearer(VT), { part: String(i) }), p);
      text += p.sent;
    }
    return { manifest: m.body, data: JSON.parse(text), text };
  }
  async function reloadOnce() {
    const before = urls.length;
    await S.loadKnowledge();
    /* mirror the real app boot: WEText.load() applies the numeric mirror */
    const wt = WEText || global.WEText;
    if (wt && wt.setNumOverrides) { wt.setNumOverrides((S.state.K && S.state.K.num_overrides) || {}); if (wt.reapplyNums) wt.reapplyNums(); } else if (wt && wt.applyNumOverrides) wt.applyNumOverrides((S.state.K && S.state.K.num_overrides) || {});
    await KB.refreshFactOverrides(true);
    return urls.slice(before);
  }
  function answer(q, ctx) {
    const r = Chat.answer(S, q, ctx || {});
    return { r, text: strip(r && (r.html || r.text || '')), html: (r && r.html) || '' };
  }
  function parity(q) {
    const fm = Chat.factsMeta(S, q);
    const server = KB.renderFacts(KB.sanitizeMeta(fm.meta));
    return { fm, server, equal: server === fm.text };
  }
  return { ROOT, API, S, Search, Adv, Chat, KB, factstore, kb, factsPost, served, reloadOnce, answer, parity, urls, VT, AT, strip, addDays, today: factstore.todayCairo() };
}

module.exports = { boot, strip, addDays };
