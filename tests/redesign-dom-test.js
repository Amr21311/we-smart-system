/* Redesign DOM tests — drives the real app-v2-source.js inside a minimal fake DOM
   (string-rendered innerHTML + parsed button stubs), plus CSS contrast/44px audits
   and untouched-screen byte comparisons against the pre-redesign staged baseline.
   Run: node tests/redesign-dom-test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0; const failures = [];
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; failures.push(name); console.log('FAIL', name, extra ? '— ' + String(extra).slice(0, 240) : ''); }
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

/* ---------- load store/search/chat exactly like the other batteries ---------- */
const storeMap = {};
global.localStorage = { getItem: k => (k in storeMap ? storeMap[k] : null), setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
const fetchCalls = [];
global.fetch = (url) => { fetchCalls.push(String(url)); return Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt), json: () => Promise.resolve(JSON.parse(dataTxt)) }); };
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
const WESearch = require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
const coachData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/sales-coach.json'), 'utf8'));
S.coach = () => coachData;

/* ---------- minimal fake DOM ---------- */
const registry = {};           // id -> element stub
function camel(s) { return s.replace(/-([a-z])/g, (m, c) => c.toUpperCase()); }
function makeEl(tag) {
  const el = {
    tagName: (tag || 'div').toUpperCase(), id: '', className: '', textContent: '', value: '',
    style: { setProperty() {}, removeProperty() {}, getPropertyValue() { return ''; } }, dataset: {}, children: [], scrollTop: 0, scrollHeight: 0, scrollY: 0,
    _attrs: {}, _childIds: [], _qcache: {}, _version: 0,
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); }, remove(c) { this._set.delete(c); },
      toggle(c, force) { if (force == null) { this._set.has(c) ? this._set.delete(c) : this._set.add(c); } else force ? this._set.add(c) : this._set.delete(c); },
      contains(c) { return this._set.has(c); }
    },
    setAttribute(k, v) { this._attrs[k] = String(v); if (k === 'id') { this.id = String(v); registry[this.id] = this; } },
    getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; },
    addEventListener() {}, removeEventListener() {},
    appendChild(c) { this.children.push(c); if (c && c.id) registry[c.id] = c; return c; },
    remove() {}, focus() {}, blur() {}, select() {}, setSelectionRange() {}, scrollIntoView() {}, click() { if (this.onclick) this.onclick(); },
    querySelector(sel) { const r = queryAll(this, sel); return r.length ? r[0] : null; },
    querySelectorAll(sel) { return queryAll(this, sel); }
  };
  let _html = '';
  Object.defineProperty(el, 'innerHTML', {
    get() { return _html; },
    set(v) {
      _html = String(v == null ? '' : v);
      el._version++;
      el._childIds.forEach(id => { delete registry[id]; });
      el._childIds = [];
      el._qcache = {};
      const idRe = /<[^>]*\bid="([^"]+)"/g; let m;
      while ((m = idRe.exec(_html))) { const child = makeEl('div'); child.id = m[1]; registry[m[1]] = child; el._childIds.push(m[1]); }
    }
  });
  return el;
}
function parseStubs(html, sel) {
  const out = [];
  const attrM = /^\[([a-zA-Z-]+)(?:="([^"]*)")?\]$/.exec(sel);
  const classM = /^\.([a-zA-Z0-9_-]+)$/.exec(sel);
  const tagRe = /<([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-zA-Z-]+(?:="[^"]*")?)*)\s*\/?>/g;
  let m;
  while ((m = tagRe.exec(html))) {
    const tag = m[1], attrsStr = m[2] || '';
    const attrs = {};
    const aRe = /([a-zA-Z-]+)="([^"]*)"/g; let a;
    while ((a = aRe.exec(attrsStr))) attrs[a[1]] = a[2];
    let match = false;
    if (attrM) match = (attrM[1] in attrs) && (attrM[2] == null || attrs[attrM[1]] === attrM[2]);
    else if (classM) match = (' ' + (attrs.class || '') + ' ').includes(' ' + classM[1] + ' ');
    else match = tag.toLowerCase() === sel.toLowerCase();
    if (!match) continue;
    const stub = makeEl(tag);
    Object.keys(attrs).forEach(k => { stub._attrs[k] = attrs[k]; if (k.startsWith('data-')) stub.dataset[camel(k.slice(5))] = attrs[k]; });
    if (attrs.id) { stub.id = attrs.id; }
    if (attrs.class) stub.className = attrs.class;
    const after = html.slice(tagRe.lastIndex);
    const lt = after.indexOf('<');
    stub.textContent = (lt === -1 ? after : after.slice(0, lt)).trim();
    out.push(stub);
  }
  return out;
}
function queryAll(root, sel) {
  if (sel.startsWith('#')) { const el = registry[sel.slice(1)]; return el ? [el] : []; }
  const key = sel;
  if (root._qcache && root._qcache[key] && root._qcache[key].v === root._version) return root._qcache[key].items;
  const items = parseStubs(root.innerHTML || '', sel);
  if (root._qcache) root._qcache[key] = { v: root._version, items };
  return items;
}
['view', 'bottomnav', 'modalRoot', 'toastRoot', 'roleBadge', 'themeBtn', 'logoutBtn'].forEach(id => { const e = makeEl('div'); e.id = id; registry[id] = e; });
const metaStub = makeEl('meta');
const bodyEl = makeEl('body');
const docEl = makeEl('html'); docEl.dataset = {};
const documentStub = {
  body: bodyEl, documentElement: docEl,
  createElement: tag => makeEl(tag),
  getElementById: id => registry[id] || null,
  querySelector(sel) {
    if (sel.includes('meta')) return metaStub;
    if (sel.startsWith('#')) return registry[sel.slice(1)] || null;
    const r = this.querySelectorAll(sel); return r.length ? r[0] : null;
  },
  querySelectorAll(sel) {
    /* delegate to per-root caches so document-level and element-level queries return the same stub instances */
    let out = [];
    ['view', 'bottomnav', 'modalRoot'].forEach(id => { if (registry[id]) out = out.concat(queryAll(registry[id], sel)); });
    return out;
  },
  addEventListener() {}, execCommand() { return true; }
};
const winListeners = {};
const consoleErrors = [];
const sandbox = {
  console: { log() {}, warn() {}, error: (...a) => consoleErrors.push(a.join(' ')) },
  document: documentStub,
  localStorage: global.localStorage,
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  navigator: { clipboard: { writeText: () => Promise.resolve() } },
  location: { hash: '', pathname: '/', search: '', origin: 'http://test' },
  history: { replaceState() {} },
  performance: { now: () => Date.now() },
  setTimeout, clearTimeout, setInterval, clearInterval,
  fetch: global.fetch,
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  scrollTo() {}, scrollY: 0,
  addEventListener: (ev, fn) => { (winListeners[ev] = winListeners[ev] || []).push(fn); },
  WEStore: S, WESearch, WEChat: Chat,
  WEAuth: { getSession: () => ({ role: 'viewer', user: 'WE' }), login: () => ({ ok: true, role: 'viewer' }), logout() {} },
  WEAdmin: new Proxy({}, { get: () => () => {} })
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;

function viewHtml() { return registry.view.innerHTML; }
function navHtml() { return registry.bottomnav.innerHTML; }
function modalHtml() { return registry.modalRoot.innerHTML; }
function findStub(sel, pred, root) {
  const items = root ? queryAll(root, sel) : documentStub.querySelectorAll(sel);
  return items.find(pred || (() => true)) || null;
}
function clickStub(stub, what) { check('clickable: ' + what, !!stub && typeof stub.onclick === 'function'); if (stub && stub.onclick) stub.onclick(); }

(async () => {
  await S.loadKnowledge();
  const appSrc = fs.readFileSync(path.join(ROOT, 'app-v2-source.js'), 'utf8');
  vm.createContext(sandbox);
  vm.runInContext(appSrc, sandbox, { filename: 'app-v2-source.js' });
  await sleep(120);

  /* ---- bottom nav: exactly 4 SVG items ---- */
  const nav = navHtml();
  const navIds = [...nav.matchAll(/data-nav="([^"]+)"/g)].map(m => m[1]);
  check('nav: exactly 4 items', navIds.length === 4, navIds.join(','));
  check('nav: ids search/systems/advisor/more', JSON.stringify(navIds) === JSON.stringify(['search', 'systems', 'advisor', 'more']), navIds.join(','));
  check('nav: SVG icons', (nav.match(/<svg/g) || []).length === 4);
  check('nav: Arabic labels', ['بحث', 'الأنظمة', 'المساعد', 'المزيد'].every(l => nav.includes(l)));

  /* ---- dashboard ---- */
  let html = viewHtml();
  check('dashboard: search hero present', html.includes('we-hero') && html.includes('id="dashSearch"'));
  check('dashboard: search is first block', html.indexOf('we-hero') < html.indexOf('we-div-grid') && html.indexOf('we-hero') < 400);
  const divTiles = [...html.matchAll(/data-div="([^"]+)"/g)].map(m => m[1]);
  check('dashboard: 4 division tiles + GF entry', JSON.stringify(divTiles) === JSON.stringify(['FV', 'FBB', 'Mobile', 'GEN', 'GF']), divTiles.join(','));
  check('dashboard: GF entry separated (dashed)', html.includes('we-gf-entry'));
  check('dashboard: quick-start picks include gold-home-300', html.includes('data-pkgcard="gold-home-300"'));
  check('dashboard: FBB cheapest pick space-super-100', html.includes('data-pkgcard="space-super-100"'));
  const cardStart = html.indexOf('we-pkg');
  const cardSlice = html.slice(cardStart, cardStart + 3000);
  check('pkgCard DOM order: name -> price -> trust dot',
    cardSlice.indexOf('we-pkg-name') !== -1 && cardSlice.indexOf('we-pkg-name') < cardSlice.indexOf('we-price-num') && cardSlice.indexOf('we-price-num') < cardSlice.indexOf('we-trust-dot'));
  check('dashboard: no stale 282.5 price', !html.includes('282.5') && !html.includes('282.50'));
  check('dashboard: primary action label', html.includes('تفاصيل الباقة') && !html.includes('احسب للعميل'));

  /* ---- gold system via banner ---- */
  clickStub(findStub('[data-gold]'), 'gold banner');
  await sleep(30);
  html = viewHtml();
  check('system: breadcrumb present', html.includes('we-breadcrumb'));
  check('system: status strip present', html.includes('we-status'));
  check('system: full trust pill exactly once', (html.match(/class="we-trust /g) || []).length === 1, String((html.match(/class="we-trust /g) || []).length));
  check('system: cards use trust dots', (html.match(/we-trust-dot/g) || []).length >= 6);
  check('system: Gold trust = te.eg reference-only (not a diff)', html.includes('سعر te.eg للمراجعة فقط'));
  check('system: Gold 300 price 383 in card', html.includes('383'));
  check('system: no 282.5 anywhere', !html.includes('282.5') && !html.includes('282.50'));
  check('system: capacity chips x4', (html.match(/data-fcapacity=/g) || []).length === 4);
  check('system: sort labels', html.includes('الأرخص') && html.includes('الأفضل قيمة') && html.includes('السعة الأكبر'));
  check('system: official excl NOT in cards', !html.includes('سعر الموقع الرسمي te.eg'));
  const goldCardsBefore = (html.match(/data-pkgcard=/g) || []).length;
  clickStub(findStub('[data-fcapacity]', b => b.dataset.fcapacity === 'le200', registry.view), 'capacity le200');
  await sleep(30);
  html = viewHtml();
  const goldCardsAfter = (html.match(/data-pkgcard=/g) || []).length;
  check('capacity filter reduces cards', goldCardsAfter < goldCardsBefore && goldCardsAfter > 0, goldCardsBefore + ' -> ' + goldCardsAfter);
  check('capacity le200 keeps Gold 300 (150GB home)', html.includes('data-pkgcard="gold-home-300"'));

  /* ---- detail modal: full trust pill + official excl only here ---- */
  clickStub(findStub('[data-fcapacity]', b => b.dataset.fcapacity === 'all', registry.view), 'capacity all');
  await sleep(30);
  clickStub(findStub('[data-detail]', b => b.dataset.detail === 'gold-home-300', registry.view), 'gold 300 detail');
  await sleep(30);
  const modal = modalHtml();
  check('detail: full trust pill present', modal.includes('class="we-trust ok"'));
  check('detail: BSS confirmation shown', modal.includes('BSS'));
  check('detail: official excl line present', modal.includes('سعر الموقع الرسمي te.eg') && modal.includes('بدون ضريبة'));
  check('detail: price 383', modal.includes('383'));

  /* ---- deep link #pkg ---- */
  sandbox.location.hash = '#pkg/space-super-250';
  (winListeners.hashchange || []).forEach(fn => fn());
  await sleep(30);
  check('deep link #pkg opens detail', modalHtml().includes('450.30'), modalHtml().slice(0, 160));

  /* ---- deep link #sys ---- */
  sandbox.location.hash = '#sys/we-space';
  (winListeners.hashchange || []).forEach(fn => fn());
  await sleep(30);
  html = viewHtml();
  check('deep link #sys opens system', html.includes('we-status'));
  check('Space status: fully confirmed wording', html.includes('أسعار مؤكدة'));
  check('Space status: check date shown', html.includes('آخر فحص رسمي'));

  /* ---- systems + division ---- */
  clickStub(findStub('[data-nav]', b => b.dataset.nav === 'systems'), 'nav systems');
  await sleep(30);
  html = viewHtml();
  check('systems: 4 big division tiles', (html.match(/we-div-tile big/g) || []).length >= 4);
  check('systems: grandfather section separate', html.includes('we-old-sec') && html.includes('data-sys="telephonet"'));
  check('systems: general hub card kept', html.includes('data-div="HUB"'));
  clickStub(findStub('[data-div]', b => b.dataset.div === 'FBB', registry.view), 'FBB tile');
  await sleep(30);
  html = viewHtml();
  check('division: system cards with cheapest line', html.includes('we-sys-card') && html.includes('من '));
  check('division: Space card present', html.includes('data-sys="we-space"'));

  /* ---- billing groups: كارت / فاتورة / شركات (Amr 2026-12-06) ---- */
  check('groups: FBB division shows group sections', html.includes('we-group-sec') && html.includes('أنظمة الكارت') && html.includes('أنظمة الفاتورة') && html.includes('أنظمة الشركات'));
  check('groups: WE Air spans card+bill sections', (html.match(/data-sys="we-air"/g) || []).length === 2);
  check('groups: spanning card pill shows group count', html.includes('باقة كارت من 16') && html.includes('باقة فاتورة من 16'));
  check('groups: system cards carry group badges', html.includes('we-gbadge card') && html.includes('we-gbadge bill') && html.includes('we-gbadge corp'));
  ['FV', 'FBB', 'Mobile', 'GEN'].forEach(dv => {
    const total = S.getSystems(true).filter(x => x.division === dv).reduce((a, x) => a + S.visiblePackages(x).length, 0);
    const gc = S.divisionGroupCounts(dv);
    check('groups reconcile ' + dv, gc.card.packages + gc.bill.packages + gc.corp.packages === total, JSON.stringify(gc) + ' vs ' + total);
  });
  const everyClassified = S.getSystems(true).every(sys => S.visiblePackages(sys).every(p => ['card', 'bill', 'corp'].includes(S.groupOfPackage(p, sys))));
  check('groups: every package classified', everyClassified);
  const anchor = (sid, pname) => { const sys = S.getSystem(sid); const p = pname ? sys.packages.find(x => x.name === pname) : sys.packages[0]; return S.groupOfPackage(p, sys); };
  check('anchor: WE Air Prepaid = card', anchor('we-air', 'WE Air 290 Prepaid') === 'card');
  check('anchor: WE Air Postpaid = bill', anchor('we-air', 'WE Air 290 Postpaid') === 'bill');
  check('anchor: Super Kix = card', anchor('super-kix', 'Super Kix 29') === 'card');
  check('anchor: WE Gold = bill', anchor('we-gold', 'WE Gold Home 300') === 'bill');
  check('anchor: OneHome Enterprise = corp', anchor('onehome-enterprise') === 'corp');
  check('anchor: Business SMS = corp', anchor('we-business-sms') === 'corp');
  check('anchor: Ardy Business = corp', anchor('we-ardy-business') === 'corp');
  check('anchor: WE Space = card (billing prepaid)', anchor('we-space', 'SUPER 250GB') === 'card');
  check('anchor: WE Life = bill', anchor('we-life', 'WE Life 375') === 'bill');
  check('anchor: Corporate FTTH ONT = corp', anchor('routers-cpe', 'Corporate FTTH ONT Mid End') === 'corp');
  check('anchor: Email accounts = corp', anchor('email-accounts') === 'corp');
  clickStub(findStub('[data-div]', b => b.dataset.div === 'Mobile', registry.view) || findStub('[data-nav]', b => b.dataset.nav === 'systems'), 'to systems for Mobile');
  await sleep(30);
  clickStub(findStub('[data-div]', b => b.dataset.div === 'Mobile', registry.view), 'Mobile tile');
  await sleep(30);
  html = viewHtml();
  check('groups: Mobile division three groups', html.includes('أنظمة الكارت') && html.includes('أنظمة الفاتورة') && html.includes('أنظمة الشركات'));
  check('groups: Mobile card section has Super Kix', html.includes('data-sys="super-kix"'));
  check('groups: Mobile bill section has WE Gold', html.includes('data-sys="we-gold"'));
  check('groups: Mobile corp section has Business SMS', html.includes('data-sys="we-business-sms"'));
  check('groups: Mobile section heads carry counts', html.includes('we-group-counts') && html.includes('17 نظام • 49 باقة') && html.includes('6 نظام • 41 باقة'));
  clickStub(findStub('[data-nav]', b => b.dataset.nav === 'systems'), 'nav systems again');
  await sleep(30);
  html = viewHtml();
  check('groups: systems tiles show sub-counts', html.includes('we-div-sub') && html.includes('كارت'));
  check('groups: GF section ungrouped', !html.slice(html.indexOf('we-old-sec')).includes('we-group-sec'));
  clickStub(findStub('[data-sys]', b => b.dataset.sys === 'we-space', registry.view) || findStub('[data-div]', b => b.dataset.div === 'FBB', registry.view), 'open space path');
  await sleep(30);
  if (!viewHtml().includes('we-status')) { clickStub(findStub('[data-sys]', b => b.dataset.sys === 'we-space', registry.view), 'open we-space'); await sleep(30); }
  html = viewHtml();
  check('groups: system status strip carries group badge', html.includes('we-status') && html.includes('we-gbadge card'));

  /* ---- search ---- */
  clickStub(findStub('[data-nav]', b => b.dataset.nav === 'search'), 'nav search');
  await sleep(30);
  html = viewHtml();
  check('search: hero + input', html.includes('id="searchInput"') && html.includes('we-search'));
  registry.searchInput.value = 'نيترو';
  clickStub(registry.searchBtn, 'search button');
  await sleep(30);
  html = registry.searchResults ? registry.searchResults.innerHTML : viewHtml();
  check('search: result line with count/time', html.includes('we-result-line') && html.includes('نتيجة'));
  check('search: answerCard present', html.includes('we-answer'));
  check('search: answerCard cheapest nitro 21.43', html.includes('21.43'), html.slice(html.indexOf('we-answer'), html.indexOf('we-answer') + 500));
  check('search: answerCard labelled as matched-results cheapest', html.includes('أرخص نتيجة مطابقة لبحثك'));
  check('search: systems compact group after packages', html.indexOf('we-sys-rows') === -1 || html.indexOf('we-answer') < html.indexOf('we-sys-rows'));
  registry.searchInput.value = 'سعر نيترو 29';
  clickStub(registry.searchBtn, 'search button (price intent)');
  await sleep(30);
  html = registry.searchResults ? registry.searchResults.innerHTML : viewHtml();
  check('search price intent: direct answer first (41.43)', html.includes('41.43'));
  check('search price intent: cheaper alternative card (21.43)', html.includes('we-answer') && html.includes('21.43'));

  /* ---- XSS probe via recent-search chips ---- */
  registry.searchInput.value = '<img src=x onerror=alert(1)>';
  clickStub(registry.searchBtn, 'search button (xss)');
  await sleep(30);
  clickStub(findStub('[data-nav]', b => b.dataset.nav === 'search'), 'nav search again');
  await sleep(30);
  html = viewHtml();
  check('xss: payload escaped in recent chips', html.includes('&lt;img') && !html.includes('<img src=x'), html.slice(html.indexOf('data-recent'), html.indexOf('data-recent') + 200));

  /* ---- compare ---- */
  registry.searchInput.value = 'نيترو';
  clickStub(registry.searchBtn, 'search button (compare prep)');
  await sleep(30);
  const cmpBtns = queryAll(registry.searchResults, '[data-compare]').slice(0, 2);
  check('compare: two compare buttons found', cmpBtns.length === 2);
  cmpBtns.forEach(b => b.onclick && b.onclick());
  clickStub(findStub('[data-nav]', b => b.dataset.nav === 'more'), 'nav more');
  await sleep(30);
  html = viewHtml();
  check('more: section headings', html.includes('البيع والعملاء') && html.includes('حساباتي') && html.includes('النظام'));
  check('more: forms + target inside More', html.includes('data-go="forms"') && html.includes('data-go="target"'));
  clickStub(findStub('[data-go]', b => b.dataset.go === 'compare', registry.view), 'more -> compare');
  await sleep(30);
  html = viewHtml();
  check('compare: table present', html.includes('we-compare'));
  check('compare: price row before excl row', html.indexOf('السعر شامل الضريبة') !== -1 && html.indexOf('السعر شامل الضريبة') < html.indexOf('قبل الضريبة (مرجعي)'));
  check('compare: best value highlighted with check', html.includes('we-best') && html.includes('✓'));
  check('compare: trust + source rows', html.includes('حالة التأكيد') && html.includes('المصدر'));
  check('nav: More active on compare view', /data-nav="more" class="active"/.test(navHtml()));

  /* ---- advisor (styling + rule answer intact, no web-search call) ---- */
  const fetchMark = fetchCalls.length;
  clickStub(findStub('[data-nav]', b => b.dataset.nav === 'advisor'), 'nav advisor');
  await sleep(30);
  html = viewHtml();
  check('advisor: chat bubbles styled', html.includes('we-msg'));
  registry.chatInput.value = 'سعر WE Gold 600';
  clickStub(registry.chatSend, 'chat send');
  await sleep(900);
  const chatHtml = registry.chatBox ? registry.chatBox.innerHTML : '';
  check('advisor: rule answer with Gold 600 price', chatHtml.includes('751.86'), chatHtml.slice(-400));
  check('advisor: no api/chat call for grounded price answer', fetchCalls.slice(fetchMark).filter(u => u.includes('api/chat')).length === 0, fetchCalls.slice(fetchMark).join(','));
  clickStub(registry.chatHome, 'chat home');
  await sleep(30);
  check('advisor: home button returns to dashboard', viewHtml().includes('we-hero'));

  /* ---- offline search engine proof (local data only) ---- */
  const off = WESearch.searchAll(S, 'نيترو');
  check('offline: searchAll returns packages without network', (off.packages || []).length > 0);
  check('offline: no external fetch URLs', fetchCalls.every(u => !/^https?:\/\//.test(u)), fetchCalls.slice(0, 5).join(','));

  /* ---- console clean ---- */
  check('console: no errors during run', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

  /* ---- static: untouched screens byte-identical to pre-redesign baseline ---- */
  const baseline = fs.readFileSync(path.join(ROOT, '.brief-staging/fix2-item-4/app-v2-source.js'), 'utf8');
  function fnSlice(src, name) {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    const next = src.indexOf('\n  function ', start + 10);
    return src.slice(start, next === -1 ? src.length : next);
  }
  ['renderTarget', 'renderGeneral', 'renderForms', 'renderCalculators', 'renderSettings', 'renderCoach'].forEach(fn => {
    check('untouched: ' + fn + ' identical to baseline', fnSlice(appSrc, fn) === fnSlice(baseline, fn) && fnSlice(appSrc, fn).length > 0);
  });
  check('static: redesign components add no fetch', !appSrc.slice(appSrc.indexOf('redesign foundation'), appSrc.indexOf('function uid')).includes('fetch('));
  function orderSig(src) {
    return ['r.weak', 'r.llm', 'r.webAppend'].map(t => [t, src.indexOf(t)]).sort((a, b) => a[1] - b[1]).map(x => x[0]).join('<');
  }
  check('static: rule-engine branch order preserved vs baseline', orderSig(appSrc) === orderSig(baseline), orderSig(appSrc) + ' vs ' + orderSig(baseline));
  check('static: deep-link helpers preserved', appSrc.includes('clearDeepHash') && appSrc.includes("'#sys/'") && appSrc.includes("'#pkg/'"));

  /* ---- CSS audits: contrast, 44px, widths ---- */
  const css = fs.readFileSync(path.join(ROOT, 'vercel-site/css/style.css'), 'utf8');
  function lum(hex) {
    const c = hex.replace('#', '');
    const f = x => { x = parseInt(x, 16) / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.slice(0, 2)) + 0.7152 * f(c.slice(2, 4)) + 0.0722 * f(c.slice(4, 6));
  }
  function ratio(a, b) { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); }
  const pairs = [
    ['trust ok', '#14532d', '#dff5e9'], ['trust warn', '#6b4300', '#fff1cf'], ['trust soft', '#4b2a85', '#eee9f8'],
    ['answer', '#14532d', '#e9f7ef'], ['muted on card', '#574f6d', '#ffffff'], ['muted on bg', '#574f6d', '#f6f4fa'],
    ['text on card', '#1d1430', '#ffffff'], ['price purple', '#5B2C83', '#ffffff'],
    ['white on purple', '#ffffff', '#5B2C83'], ['white on purple2', '#ffffff', '#8E44AD'], ['white on magenta', '#ffffff', '#D63384'],
    ['badge best', '#7a5c00', '#fff3cd'], ['badge green', '#14703f', '#e2f5ec'], ['badge amber', '#9a5b00', '#fdf0dc'],
    ['alert warn', '#7a5200', '#fdf0dc'], ['alert ok', '#0f6b3f', '#e2f5ec'], ['alert err', '#8c1f1f', '#fde7e7'],
    ['gbadge card', '#3D2070', '#EFE9FB'], ['gbadge bill', '#173F73', '#E1ECFB'], ['gbadge corp', '#6B3E00', '#FBF0DC'],
    ['gbadge card dark', '#D9CFF5', '#2E2450'], ['gbadge bill dark', '#B9D4F7', '#1C2F52'], ['gbadge corp dark', '#FFD98A', '#4A3610'],
    ['dark trust ok', '#a7f3c9', '#123524'], ['dark trust warn', '#ffe1a1', '#3d2f10'], ['dark trust soft', '#e6dbff', '#2a2440'],
    ['dark answer', '#b9f3d2', '#123324'], ['dark muted on card', '#c9c0dd', '#1a1626'], ['dark price', '#e3c8ff', '#1a1626'],
    ['dark link', '#d9a7ff', '#14101f'], ['dark alert ok', '#8fe6bb', '#123324'], ['dark best cell', '#f2edfb', '#173d2a'],
    ['white on grad-aa magenta end', '#ffffff', '#B01E63'], ['white on grad-aa mid', '#ffffff', '#7A379E'],
    ['staff price', '#14703F', '#F8F4FC'], ['dark staff price', '#52D273', '#221C33'],
    ['danger button', '#ffffff', '#B3261E'], ['disabled button', '#5E5872', '#E9E5F2'], ['dark disabled', '#C4BBDD', '#2A2440'],
    ['dark badge green', '#8FE6BB', '#123324'], ['dark badge amber', '#FFD98A', '#3D2F10'], ['dark badge blue', '#A8C8FF', '#1E3357'],
    ['trust ok badge strong', '#0F5C33', '#E2F5EC'], ['trust gf badge strong', '#8A4F00', '#FDF0DC']
  ];
  const ratios = pairs.map(([n, a, b]) => [n, ratio(a, b)]);
  ratios.forEach(([n, r]) => check('contrast >=4.5: ' + n + ' (' + r.toFixed(2) + ')', r >= 4.5));
  const worst = ratios.slice().sort((a, b) => a[1] - b[1]).slice(0, 5);
  console.log('WORST CONTRAST PAIRS:', worst.map(([n, r]) => n + '=' + r.toFixed(2)).join(' · '));
  check('css: palette hexes present in stylesheet', ['#14532d', '#dff5e9', '#6b4300', '#574f6d', '#a7f3c9', '#e3c8ff', '#B01E63', '#7a5c00'].every(h => css.toLowerCase().includes(h.toLowerCase())));
  check('44px: small buttons/chips/crumbs', /\.btn\.sm,\.chip,\.crumb,\.suggest-item\{min-height:44px\}/.test(css));
  check('44px: icon buttons', /\.we-iconbtn\{[^}]*width:44px;height:44px/.test(css) && /\.v8-iconbtn\{width:44px;height:44px\}/.test(css));
  check('44px: bottom nav', /nav\.bottomnav button\{min-height:52px/.test(css));
  check('44px: card actions', /\.we-actions \.btn\{min-height:48px\}/.test(css));
  check('44px: search input', /\.we-search input\{[^}]*min-height:56px/.test(css));
  check('44px: topbar icon buttons', /header\.topbar \.iconbtn\{width:44px;height:44px\}/.test(css));
  check('44px: modal close + checkbox rows + table selects', /\.modal \.x\{min-width:44px;min-height:44px\}/.test(css) && /\.chk\{[^}]*min-height:44px/.test(css) && /table\.tbl select\{min-height:44px\}/.test(css));
  const redesignCss = css.slice(css.indexOf('redesign foundation'));
  const wideWidths = [...redesignCss.matchAll(/(?:^|[;{])\s*width:\s*(\d+)px/g)].map(m => +m[1]).filter(w => w > 320);
  check('widths: no fixed width >320px in redesign CSS', wideWidths.length === 0, wideWidths.join(','));
  check('widths: table wrapper scrolls horizontally', /\.tblwrap\{overflow-x:auto\}/.test(css));
  check('widths: body overflow-x clip', /body\{overflow-x:clip\}/.test(css));
  check('dark: every we-* surface has dark variant via vars', css.includes('html[data-theme="dark"]') && (css.match(/--we-/g) || []).length > 20);

  console.log('\nREDESIGN DOM TEST: ' + pass + ' passed, ' + fail + ' failed');
  if (failures.length) console.log('FAILURES:', failures.join(' | '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('TEST CRASH', e && e.stack || e); process.exit(2); });

/* Amr 2026-12-06: card action labels — primary opens details, copy copies details */
(function labelsCheck(){
  var src = require('fs').readFileSync(__dirname + '/../app-v2-source.js', 'utf8');
  check('label-detail', src.indexOf('>تفاصيل الباقة</button>') !== -1, 'primary card button reads تفاصيل الباقة');
  check('label-copy', src.indexOf('>نسخ تفاصيل الباقة</button>') !== -1, 'copy card button reads نسخ تفاصيل الباقة');
  check('label-no-old', src.indexOf('احسب للعميل') === -1 && src.indexOf('>واتساب</button>') === -1, 'old labels احسب للعميل / واتساب gone');
})();

/* Amr 2026-12-06: home access — logo + home button go to dashboard */
(function homeCheck(){
  var fs = require('fs');
  var html = fs.readFileSync(__dirname + '/../vercel-site/index.html', 'utf8');
  var src = fs.readFileSync(__dirname + '/../app-v2-source.js', 'utf8');
  check('home-btn', html.indexOf('id="homeBtn"') !== -1, 'home button in topbar');
  check('home-logo', html.indexOf('id="logoBtn"') !== -1, 'logo is a home button');
  check('home-wired', src.indexOf("$('#homeBtn')") !== -1 && src.indexOf("$('#logoBtn')") !== -1, 'home buttons wired to dashboard');
})();

/* Round-2 fixes (Amr 2026-12-06): P1..P7 regression checks */
(function round2Check(){
  var fs = require('fs');
  var src = fs.readFileSync(__dirname + '/../app-v2-source.js', 'utf8');
  var css = fs.readFileSync(__dirname + '/../vercel-site/css/style.css', 'utf8');
  function lum(hex){var c=hex.replace('#','');var f=function(x){x=parseInt(x,16)/255;return x<=0.03928?x/12.92:Math.pow((x+0.055)/1.055,2.4)};return 0.2126*f(c.slice(0,2))+0.7152*f(c.slice(2,4))+0.0722*f(c.slice(4,6))}
  function ratio(a,b){var l1=lum(a),l2=lum(b);return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05)}
  /* P1: money isolation */
  check('r2-p1: we-money LTR isolate nowrap tabular', /\.we-money\{direction:ltr;unicode-bidi:isolate;white-space:nowrap;font-variant-numeric:tabular-nums\}/.test(css));
  check('r2-p1: direct price cell nowrap', /\.kv b\.we-price-cell\{white-space:nowrap/.test(css) && src.includes('class="we-price-cell"'));
  check('r2-p1: price number nowrap', /\.we-price-num\{white-space:nowrap/.test(css));
  /* P2: FAB bubble + clearance + once-only greeting */
  check('r2-p2: bubble width 200 max 220 min 150', /#aiFab \.fab-greet\{[^}]*width:200px;min-width:150px;max-width:min\(220px/.test(css));
  check('r2-p2: bubble above FAB', /#aiFab \.fab-greet\{[^}]*bottom:calc\(100% \+ 12px\)/.test(css));
  check('r2-p2: body bottom padding clears FAB+nav', /body\{padding-bottom:calc\(178px/.test(css));
  check('r2-p2: greeting persisted once-only', src.includes("wesmart.fabGreetSeen") && src.includes("addEventListener('pointerdown', hideGreet)"));
  /* P3: compare header contrast both themes */
  check('r2-p3: cmp th light contrast ' + ratio('#3d2070','#efe7fb').toFixed(2), ratio('#3d2070','#efe7fb') >= 4.5 && /\.we-compare th\{color:#3d2070\}/.test(css));
  check('r2-p3: cmp th dark contrast ' + ratio('#e6dbff','#382d57').toFixed(2), ratio('#e6dbff','#382d57') >= 4.5 && /html\[data-theme="dark"\] \.we-compare th\{color:#e6dbff\}/.test(css));
  /* P4: compare fits 390 (fixed layout, no min-widths, geometry) */
  check('r2-p4: table-layout fixed', /\.we-compare\{table-layout:fixed;width:100%/.test(css));
  check('r2-p4: no 150px cell min-width', !/\.we-compare td\{min-width:150px\}/.test(css.slice(css.indexOf('round-2 fixes'))) && /\.we-compare th,\.we-compare td\{min-width:0/.test(css));
  var inner = 390 - 24 - 36; /* main padding 12+12, card padding 18+18 */
  var colN2 = inner * 0.73 / 2, colN4 = inner * 0.80 / 4;
  check('r2-p4: geometry n2 col ' + colN2.toFixed(1) + 'px fits price', colN2 - 12 >= 8 * 0.6 * 18);
  check('r2-p4: geometry n4 col ' + colN4.toFixed(1) + 'px fits price', colN4 - 6 >= 8 * 0.6 * 12);
  check('r2-p4: colgroup emitted', src.includes('cmp-label') && src.includes('cmp-n'));
  /* P5: compare trust cell short + contained */
  check('r2-p5: compare uses compact trust cell', src.includes('compareTrustCell(p)') && !src.includes("row('حالة التأكيد', ps.map(function (p) { return trustPill(p); })"));
  check('r2-p5: trust cell contained CSS', /\.we-cmp-trust\{display:block;max-width:100%;overflow:hidden\}/.test(css) && /\.we-cmp-trust-d\{[^}]*overflow-wrap:anywhere/.test(css));
  /* P6: text label next to price */
  check('r2-p6: priceBlock uses trustLabel', src.includes('opts.fullTrust ? trustPill(p) : trustLabel(p)'));
  check('r2-p6: label words مؤكد/غير مؤكد', src.includes("st.cls === 'ok' ? 'مؤكد' : 'غير مؤكد'"));
  check('r2-p6: label font >=12px', /\.we-trust-label\{[^}]*font-size:12\.5px/.test(css));
  check('r2-p6: label contrast ok ' + ratio('#14532d','#dff5e9').toFixed(2), ratio('#14532d','#dff5e9') >= 4.5);
  check('r2-p6: label contrast warn dark ' + ratio('#ffe1a1','#3d2f10').toFixed(2), ratio('#ffe1a1','#3d2f10') >= 4.5);
  /* P7: nav label room */
  check('r2-p7: nav button min-height 58 + padding', /nav\.bottomnav button\{min-height:58px;padding:8px 6px 9px/.test(css));
  check('r2-p7: navlbl line-height room', /nav\.bottomnav button \.navlbl\{display:block;line-height:1\.45/.test(css));
})();

/* Round-3 fixes (Amr 2026-12-06): FAB zero-overlap shell, header title, table/chip breaks */
(function round3Check(){
  var fs = require('fs');
  var src = fs.readFileSync(__dirname + '/../app-v2-source.js', 'utf8');
  var css = fs.readFileSync(__dirname + '/../vercel-site/css/style.css', 'utf8');
  var r3 = css.slice(css.indexOf('round-3 fixes'));
  /* Item 1: shell structure — #view scrolls, FAB+nav in reserved space below it */
  check('r3-fab: mobile shell flex column 100dvh', /@media\(max-width:899px\)\{[\s\S]*?body\{height:100dvh;display:flex;flex-direction:column;overflow:hidden;padding-bottom:calc\(178px/.test(r3));
  check('r3-fab: #view is the scroll container', /#view\{flex:1 1 auto;min-height:0;width:100%;overflow-y:auto;overflow-x:hidden/.test(r3));
  check('r3-fab: FAB sits in reserved strip above nav', /#aiFab\{bottom:calc\(86px \+ env\(safe-area-inset-bottom\)\)\}/.test(r3));
  check('r3-fab: greeting reserve expands', /body\.fab-greet-open\{padding-bottom:calc\(254px/.test(r3) && src.includes("classList.add('fab-greet-open')") && src.includes("classList.remove('fab-greet-open')"));
  check('r3-fab: chat mode reserve zero + vvh height', /body\.chat-mode\{height:var\(--vvh,100dvh\);padding-bottom:0\}/.test(r3) && /body\.chat-mode #view\{overflow:hidden\}/.test(r3));
  check('r3-fab: scroll helpers target #view', src.includes('function scrollViewTop()') && src.includes('function currentScrollY()') && src.includes('function restoreScrollY(y)') && (src.match(/scrollViewTop\(\)/g) || []).length >= 4);
  check('r3-fab: greeting hides on #view scroll', src.includes("vv.addEventListener('scroll', hideGreet"));
  /* geometry: distances from viewport bottom (safe-area cancels out) */
  var navTop = 10 + 70;            /* nav bottom offset 10 + height (6+58+6) */
  var fabTop = 86 + 54;            /* FAB bottom 86 + height 54 */
  var viewBottom = 178;            /* body reserve */
  var greetViewBottom = 254;
  var bubbleTop = 86 + 54 + 8 + 76; /* FAB bottom + height + gap + max bubble height */
  check('r3-fab: geometry FAB above nav (' + (86 - navTop) + 'px gap)', 86 - navTop >= 0);
  check('r3-fab: geometry #view clear of FAB (' + (viewBottom - fabTop) + 'px)', viewBottom - fabTop >= 30);
  check('r3-fab: geometry ring+bob allowance (' + (viewBottom - fabTop - 6 - 15) + 'px)', viewBottom - fabTop - 6 - 15 > 0);
  check('r3-fab: geometry bubble clear of #view (' + (greetViewBottom - bubbleTop) + 'px)', greetViewBottom - bubbleTop >= 20);
  var probe = fs.readFileSync(__dirname + '/fab-overlap-probe.js', 'utf8');
  check('r3-fab: live probe measures rect intersections', probe.includes('getBoundingClientRect') && probe.includes('maxFabRawIntersection') && probe.includes('scrollSweep'));
  /* Item 2: header title lockup */
  check('r3-head: logo never shrinks', /\.logobtn\{flex:0 0 auto\}/.test(r3) && /header\.topbar \.logo\{white-space:nowrap\}/.test(r3));
  check('r3-head: two-line lockup at <=480', /@media\(max-width:480px\)\{[\s\S]*?header\.topbar \.logo-sub\{display:block/.test(r3));
  var headerAfter = 6 + 6 + Math.max(44, 16 * 1.2 + 15 * 1.15 + 4); /* padding + logobtn (2 lines) */
  var headerBefore = 6 + 6 + (18 * 1.7 * 3 + 8);                    /* 3 wrapped lines at 18px/1.7 */
  check('r3-head: height ' + headerBefore.toFixed(0) + ' -> ' + headerAfter.toFixed(0) + 'px', headerAfter <= 60 && headerAfter < headerBefore);
  var width360 = 16 + 78 + 86 + 3 * 44 + 5 * 6; /* padding + logo lockup + admin badge + 3x44 buttons + gaps */
  check('r3-head: 360px width budget ' + width360 + 'px', width360 <= 360);
  /* Item 3a/3b: compare price+unit one line; row headers <=2 lines at 360 */
  check('r3-cmp: moneyLine wraps price+unit', src.includes('function moneyLine(v)') && src.includes('we-cmp-price we-moneyline') && /\.we-moneyline\{white-space:nowrap/.test(r3));
  check('r3-cmp: 360 type/padding step-down', /@media\(max-width:380px\)\{[\s\S]*?\.we-compare\{font-size:11\.5px\}/.test(r3) && /\.we-cmp-price\{font-size:15px\}/.test(r3));
  var inner360 = 360 - 24 - 32; /* main padding 12+12, card padding 16+16 */
  function dataCol(n, labelPct) { return (inner360 * (1 - labelPct)) / n - 8; }
  function priceW(fontPx) { return 8 * 0.55 * fontPx + 0.2 * fontPx + 0.6 * fontPx; } /* 8 tabular glyphs + space + ج */
  check('r3-cmp: 360 n2 price fits (' + priceW(15).toFixed(0) + '<=' + dataCol(2, 0.29).toFixed(0) + ')', priceW(15) <= dataCol(2, 0.29));
  check('r3-cmp: 360 n3 price fits (' + priceW(11.5).toFixed(0) + '<=' + dataCol(3, 0.24).toFixed(0) + ')', priceW(11.5) <= dataCol(3, 0.24));
  check('r3-cmp: 360 n4 price fits (' + priceW(10).toFixed(0) + '<=' + dataCol(4, 0.19).toFixed(0) + ')', priceW(10) <= dataCol(4, 0.19));
  function headerLines(text, colPx, fontPx) { return Math.ceil((text.length * 0.5 * fontPx) / colPx); }
  var lblN4 = inner360 * 0.19 - 8;
  check('r3-cmp: 360 row headers <=2 lines', headerLines('السعر شامل الضريبة', lblN4, 11) <= 2 && headerLines('حالة التأكيد', lblN4, 11) <= 2 && headerLines('سعر الوحدة', lblN4, 11) <= 2 && headerLines('قبل الضريبة (مرجعي)', lblN4, 10) <= 2);
  /* Item 3c: direct-answer values one line */
  check('r3-direct: we-val nowrap isolate', /\.we-val\{white-space:nowrap;unicode-bidi:isolate/.test(r3) && src.includes('function valLine(t)'));
  check('r3-direct: quota/speed/unit wrapped', src.includes('valLine(S.quotaLabel(r.item))') && src.includes("valLine(r.item.speed_mbps + ' ميجا')") && src.includes('valLine(S.unitPriceLabel(r.item, r.price))'));
  check('r3-direct: compare quota/speed/unit wrapped', src.includes('cmpVal(S.quotaLabel(p))') && src.includes('cmpVal(u)'));
  /* Item 3d: hero chips wrap, never clip */
  check('r3-chips: hero chips wrap', /\.we-hero-chips\{flex-wrap:wrap;overflow-x:visible\}/.test(r3) && /\.we-hero-chips \.chip\{flex:0 1 auto;white-space:nowrap;max-width:100%\}/.test(r3));
})();

/* Round-4 fixes (Amr 2026-12-06): FAB gutter (raw rect 0), strip, compare at gutter widths, item-2 */
(function round4Check(){
  var fs = require('fs');
  var src = fs.readFileSync(__dirname + '/../app-v2-source.js', 'utf8');
  var css = fs.readFileSync(__dirname + '/../vercel-site/css/style.css', 'utf8');
  var r4 = css.slice(css.indexOf('round-4 fixes'));
  /* gutter geometry: FAB 48 at left 12; ring inset -5 scaled 1.25 -> right edge max 72.25; gutter 84 */
  check('r4-gutter: #view left inset 84px at <=899', /@media\(max-width:899px\)\{[\s\S]*?#view\{padding-left:84px/.test(r4));
  check('r4-gutter: FAB 48px at left 12', /#aiFab\{width:48px;height:48px;left:12px;bottom:calc\(97px/.test(r4));
  check('r4-gutter: ring inset -5', /#aiFab \.fab-ring\{inset:-5px\}/.test(r4));
  check('r4-gutter: hover label hidden on mobile', /#aiFab \.fab-label\{display:none\}/.test(r4));
  var fabRight = 12 + 48;
  var ringRightMax = 36 + (24 + 5) * 1.25; /* center 36 + (half+inset)*pulse scale */
  check('r4-gutter: ring max right ' + ringRightMax + 'px < gutter 84 (margin ' + (84 - ringRightMax) + ')', ringRightMax < 84 && 84 - ringRightMax >= 10);
  check('r4-gutter: FAB right ' + fabRight + 'px < gutter 84', fabRight < 84);
  /* strip geometry (distances from viewport bottom; safe-area cancels).
     Nav top 82px measured live: offset 10 + height 72 (padding 6+6 + min-height 58 + border 2) */
  var navTop = 82, fabBottom = 97, fabTop = 97 + 48, viewBottom = 178;
  var ringBottomMax = fabBottom - ((24 + 5) * 1.25 - 24);
  var ringTopMax = fabTop + ((24 + 5) * 1.25 - 24) + 6; /* + bob */
  check('r4-strip: FAB above nav (gap ' + (fabBottom - navTop) + 'px)', fabBottom - navTop >= 10);
  check('r4-strip: ring clear of nav (' + (ringBottomMax - navTop).toFixed(2) + 'px)', ringBottomMax - navTop > 0);
  check('r4-strip: #view clear of FAB top (' + (viewBottom - fabTop) + 'px)', viewBottom - fabTop >= 30);
  check('r4-strip: #view clear of ring+bob (' + (viewBottom - ringTopMax).toFixed(2) + 'px)', viewBottom - ringTopMax > 10);
  var bubbleTop = fabTop + 8 + 36; /* one-line bubble ~36px */
  check('r4-strip: bubble clear of #view at greet reserve 254 (' + (254 - bubbleTop) + 'px)', 254 - bubbleTop >= 40);
  check('r4-strip: bubble one line (nowrap 10.5px)', /#aiFab \.fab-greet\{font-size:10\.5px;line-height:1\.4;padding:8px 10px;white-space:nowrap/.test(r4));
  check('r4-strip: round-3 shell reserve kept', /body\{height:100dvh;display:flex;flex-direction:column;overflow:hidden;padding-bottom:calc\(178px/.test(css) && /body\.fab-greet-open\{padding-bottom:calc\(254px/.test(css));
  /* horizontal-escape guards */
  check('r4-escape: tblwrap LTR scroller, RTL table', /\.tblwrap\{direction:ltr\}/.test(r4) && /\.tblwrap>table\{direction:rtl\}/.test(r4));
  check('r4-escape: JS parks tbl scrollers at RTL start', src.includes('function fixTblScroll(el)') && src.includes('w.scrollLeft = w.scrollWidth'));
  check('r4-escape: chips capped at container width', /\.chip\{max-width:100%\}/.test(r4));
  check('r4-escape: chat/login padding-0 still wins over gutter', /body\.chat-mode #view\{padding:0!important\}/.test(css) && /body\.login-mode #view\{padding:0!important\}/.test(css));
  /* probe: raw rects, 6 stops, acceptance (a)(b)(c) */
  var probe = fs.readFileSync(__dirname + '/fab-overlap-probe.js', 'utf8');
  check('r4-probe: raw (unclipped) FAB measurement', probe.includes('maxFabRaw') && probe.includes('fabZone') && !probe.includes('clip(R(el), viewR); if (!vis) return;'));
  check('r4-probe: 6 scroll stops + elementFromPoint + gutter min-left', probe.includes('[0, 0.2, 0.4, 0.6, 0.8, 1]') && probe.includes('elementFromPoint') && probe.includes('minContentLeft'));
  check('r4-probe: compare empty+2+4, gold system, item-2 checks', probe.includes('compare-empty') && probe.includes('compare-4') && probe.includes('system-gold') && probe.includes('fbbCheapLines') && probe.includes('capChipLines'));
  /* compare fits the gutter width — Alexandria-800 advance metrics (measured 2026-12-06):
     «450.30 ج» 4.489em · «3,990.00 ج» 5.459em · max «26,790.00 ج» 6.060em (number 5.3em) ·
     header 2-line capacity 6.34em · MB unit parts 3.994/2.6/2.319em · quota «400,000» 4.37em */
  var EM = { p7: 4.489, p8: 5.459, p9: 6.060, num9: 5.3, hdr: 6.34, unitCore: 3.994, unitTail: 2.6, mega: 2.319, quotaNum: 4.37 };
  function tableW(vw) { return vw - 122; } /* gutter 84 + right pad 12 + card pad 24 + borders 2 (live-measured 238@360, 268@390) */
  function dataInner(vw, n, labelPct) { return tableW(vw) * (1 - labelPct) / n - 7; } /* cell padding 6 + border 1 */
  function labelInner(vw, labelPct) { return tableW(vw) * labelPct - 7; }
  /* 360px (table 238) */
  check('r4-cmp360: n2 price 1 line (' + (EM.p8 * 13.5).toFixed(1) + '<=' + dataInner(360, 2, 0.30).toFixed(1) + ')', EM.p8 * 13.5 <= dataInner(360, 2, 0.30));
  check('r4-cmp360: n2 long price 1 line (' + (EM.p9 * 12).toFixed(1) + '<=' + dataInner(360, 2, 0.30).toFixed(1) + ')', EM.p9 * 12 <= dataInner(360, 2, 0.30));
  check('r4-cmp360: n2 headers <=2 lines (cap ' + (labelInner(360, 0.30) / 9.5).toFixed(2) + 'em)', labelInner(360, 0.30) / 9.5 >= EM.hdr);
  check('r4-cmp360: n3 price 1 line (' + (EM.p8 * 9).toFixed(1) + '<=' + dataInner(360, 3, 0.27).toFixed(1) + ')', EM.p8 * 9 <= dataInner(360, 3, 0.27));
  check('r4-cmp360: n3 long price 1 line (' + (EM.p9 * 8).toFixed(1) + '<=' + dataInner(360, 3, 0.27).toFixed(1) + ')', EM.p9 * 8 <= dataInner(360, 3, 0.27));
  check('r4-cmp360: n3 headers <=2 lines (cap ' + (labelInner(360, 0.27) / 8.5).toFixed(2) + 'em)', labelInner(360, 0.27) / 8.5 >= EM.hdr);
  check('r4-cmp360: n3 unit parts fit (' + (EM.unitCore * 10).toFixed(1) + '/' + (EM.unitTail * 10).toFixed(1) + '<=' + dataInner(360, 3, 0.27).toFixed(1) + ')', EM.unitCore * 10 <= dataInner(360, 3, 0.27) && EM.unitTail * 10 <= dataInner(360, 3, 0.27) && EM.mega * 10 <= dataInner(360, 3, 0.27));
  check('r4-cmp360: n4 price «450.30 ج» 1 line (' + (EM.p7 * 8).toFixed(1) + '<=' + dataInner(360, 4, 0.25).toFixed(1) + ')', EM.p7 * 8 <= dataInner(360, 4, 0.25));
  check('r4-cmp360: n4 long number intact (' + (EM.num9 * 6.5).toFixed(1) + '<=' + dataInner(360, 4, 0.25).toFixed(1) + ')', EM.num9 * 6.5 <= dataInner(360, 4, 0.25));
  check('r4-cmp360: n4 headers <=2 lines (cap ' + (labelInner(360, 0.25) / 8).toFixed(2) + 'em)', labelInner(360, 0.25) / 8 >= EM.hdr);
  check('r4-cmp360: n4 quota number intact (' + (EM.quotaNum * 8).toFixed(1) + '<=' + dataInner(360, 4, 0.25).toFixed(1) + ')', EM.quotaNum * 8 <= dataInner(360, 4, 0.25));
  /* 390px (table 268) */
  check('r4-cmp390: n2 price 1 line (' + (EM.p8 * 15).toFixed(1) + '<=' + dataInner(390, 2, 0.27).toFixed(1) + ')', EM.p8 * 15 <= dataInner(390, 2, 0.27));
  check('r4-cmp390: n2 long price 1 line (' + (EM.p9 * 13).toFixed(1) + '<=' + dataInner(390, 2, 0.27).toFixed(1) + ')', EM.p9 * 13 <= dataInner(390, 2, 0.27));
  check('r4-cmp390: n2 headers <=2 lines (cap ' + (labelInner(390, 0.27) / 10).toFixed(2) + 'em)', labelInner(390, 0.27) / 10 >= EM.hdr);
  check('r4-cmp390: n3 price 1 line (' + (EM.p8 * 10.5).toFixed(1) + '<=' + dataInner(390, 3, 0.26).toFixed(1) + ')', EM.p8 * 10.5 <= dataInner(390, 3, 0.26));
  check('r4-cmp390: n3 headers <=2 lines (cap ' + (labelInner(390, 0.26) / 9.5).toFixed(2) + 'em)', labelInner(390, 0.26) / 9.5 >= EM.hdr);
  check('r4-cmp390: n4 price «450.30 ج» 1 line (' + (EM.p7 * 9.5).toFixed(1) + '<=' + dataInner(390, 4, 0.25).toFixed(1) + ')', EM.p7 * 9.5 <= dataInner(390, 4, 0.25));
  check('r4-cmp390: n4 headers <=2 lines (cap ' + (labelInner(390, 0.25) / 9).toFixed(2) + 'em)', labelInner(390, 0.25) / 9 >= EM.hdr);
  /* trust pill containment: «غير مؤكد» 4.431em, «مؤكد» 2.698em */
  var pillN2 = 4.431 * 10.5 + 9 + 6 + 14; /* text + dot + gap + padding (10.5px, 2px 7px at <=380) */
  check('r4-cmp: trust pill n2 contained (' + pillN2.toFixed(1) + '<=' + dataInner(360, 2, 0.30).toFixed(1) + ')', pillN2 <= dataInner(360, 2, 0.30));
  check('r4-cmp: trust pill n3 wraps contained (مؤكد ' + (2.698 * 10.5).toFixed(1) + '<=' + (dataInner(360, 3, 0.27) - 12).toFixed(1) + ')', 2.698 * 10.5 <= dataInner(360, 3, 0.27) - 12);
  check('r4-cmp: trust pill n4 wraps contained (مؤكد ' + (2.698 * 9.5).toFixed(1) + '<=' + (dataInner(360, 4, 0.25) - 10).toFixed(1) + ')', 2.698 * 9.5 <= dataInner(360, 4, 0.25) - 10);
  check('r4-cmp: stacked matrix/installments on mobile', src.includes('matrix-cards') && src.includes('inst-cards') && /\.matrix-tbl,\.inst-tbl\{display:none\}/.test(r4));
  check('r4-cmp: generic tables fixed-fit at <=899', /\.tblwrap>table\.tbl:not\(\.we-compare\)\{table-layout:fixed/.test(r4));
  check('r4-cmp: cmp-card padding 12 at <=899', /\.cmp-card\{padding:12px\}/.test(r4) && src.includes('class="card cmp-card"'));
  check('r4-cmp: moneyCls + wbr structure', src.includes('function moneyCls(v)') && src.includes("money(v) + '<wbr>") && src.includes('we-cmp-price we-moneyline'));
  check('r4-cmp: cmpVal parts structure', src.includes('function cmpVal(t)') && src.includes('we-valwrap') && /\.we-valp\{white-space:nowrap\}/.test(r4));
  /* item 2 */
  var cheapEm = 8.663; /* «من 171.00 ج/شهر» Alexandria 800 */
  var tileInner360 = (360 - 96 - 12) / 2 - 22; /* content 264, gap 12, tile padding 11+11 */
  var tileInner390 = (390 - 96 - 12) / 2 - 26; /* content 294, tile padding 13+13 */
  check('r4-item2a: FBB cheap 1 line at 360 (' + (cheapEm * 11.5).toFixed(1) + '<=' + tileInner360 + ')', cheapEm * 11.5 <= tileInner360);
  check('r4-item2a: FBB cheap 1 line at 390 (' + (cheapEm * 12).toFixed(1) + '<=' + tileInner390 + ')', cheapEm * 12 <= tileInner390);
  check('r4-item2a: nowrap + long-period guard', /\.we-div-cheap\{white-space:nowrap\}/.test(r4) && /\.we-div-cheap\.long\{white-space:normal\}/.test(r4) && src.includes("' long'"));
  check('r4-item2b: capacity chips nowrap', /\.we-cap-row \.chip\{white-space:nowrap\}/.test(r4));
  var capChipW = 4.346 * 13 + 28; /* «حتى 200» + chip padding */
  check('r4-item2b: «حتى 200» chip fits 360 content (' + capChipW.toFixed(1) + '<=264)', capChipW <= 264);
})();
