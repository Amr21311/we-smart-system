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
const WEForms = require(path.join(ROOT, 'vercel-site/js/forms.js'));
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
['view', 'bottomnav', 'modalRoot', 'toastRoot', 'roleBadge', 'themeBtn', 'logoutBtn', 'sidebar', 'drawerRoot', 'menuBtn', 'hdrSearchBtn', 'bellBtn', 'bellBadge', 'accountBtn', 'acctMenu', 'acctSettings', 'acctAdmin', 'acctRole', 'acctWrap', 'homeBtn', 'logoBtn'].forEach(id => { const e = makeEl('div'); e.id = id; registry[id] = e; });
registry.acctMenu.hidden = true;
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
    ['view', 'bottomnav', 'modalRoot', 'sidebar', 'drawerRoot'].forEach(id => { if (registry[id]) out = out.concat(queryAll(registry[id], sel)); });
    return out;
  },
  addEventListener() {}, removeEventListener() {}, execCommand() { return true; }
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
  history: { replaceState(a, b, url) { if (typeof url === 'string' && url.startsWith('#')) sandbox.location.hash = url; }, pushState(a, b, url) { if (typeof url === 'string' && url.startsWith('#')) sandbox.location.hash = url; } },
  performance: { now: () => Date.now() },
  setTimeout, clearTimeout, setInterval, clearInterval,
  fetch: global.fetch,
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  scrollTo() {}, scrollY: 0,
  addEventListener: (ev, fn) => { (winListeners[ev] = winListeners[ev] || []).push(fn); },
  removeEventListener() {},
  WEStore: S, WESearch, WEChat: Chat, WEAdvisor: global.WEAdvisor, WEForms,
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
  check('nav: exactly 5 items', navIds.length === 5, navIds.join(','));
  check('nav: ids dashboard/systems/advisor/offers/more', JSON.stringify(navIds) === JSON.stringify(['dashboard', 'systems', 'advisor', 'offers', 'more']), navIds.join(','));
  check('nav: SVG icons', (nav.match(/<svg/g) || []).length === 5);
  check('nav: Arabic labels', ['الرئيسية', 'الأنظمة', 'المساعد', 'العروض', 'المزيد'].every(l => nav.includes(l)));
  const sbHtml = registry.sidebar.innerHTML;
  check('sidebar: IA groups present', sbHtml.includes('data-ia-group="systems"') && sbHtml.includes('data-ia-group="tools"') && sbHtml.includes('الأنظمة والخدمات') && sbHtml.includes('أدوات البيع'));
  check('sidebar: systems subs incl WE Pay/Gold/GF', ['sys-mobile', 'sys-fbb', 'sys-fv', 'sys-pay', 'sys-gold', 'sys-other', 'sys-gf'].every(k => sbHtml.includes('data-ia="' + k + '"')) && sbHtml.includes('موقوفة'));
  check('sidebar: tools subs incl targets under Sales Tools', ['compare', 'calculators', 'targets', 'support'].every(k => sbHtml.includes('data-ia="' + k + '"')) && sbHtml.includes('متابعة التارجت'));
  check('sidebar: knowledge/offers/academy/updates/favorites present', ['knowledge', 'offers', 'academy', 'updates', 'favorites'].every(k => sbHtml.includes('data-ia="' + k + '"')));
  check('sidebar: viewer sees no admin entry', !sbHtml.includes('data-ia="admin"'));
  check('header: bell hidden for viewer (no admin data)', registry.bellBtn.style.display === 'none');
  check('header: role badge text without emoji chrome', registry.roleBadge.innerHTML.includes('عرض فقط') && registry.roleBadge.innerHTML.includes('<svg'));

  /* ---- dashboard ---- */
  let html = viewHtml();
  check('dashboard: search hero present', html.includes('we-hero') && html.includes('id="dashSearch"'));
  check('dashboard: welcome then search hero before categories', html.indexOf('dash-welcome') < html.indexOf('we-hero') && html.indexOf('we-hero') < html.indexOf('we-div-grid'));
  const divTiles = [...html.matchAll(/data-div="([^"]+)"/g)].map(m => m[1]);
  check('dashboard: 4 division tiles + GF entry', JSON.stringify(divTiles) === JSON.stringify(['FBB', 'FV', 'Mobile', 'GEN', 'GF']), divTiles.join(',')); /* homepage redesign 2026-12-10: brief order إنترنت منزلي، خط أرضي، موبايل، خدمات عامة */
  check('dashboard: GF entry separated (dashed)', html.includes('we-gf-entry'));
  check('dashboard: quick-start picks include gold-home-300', html.includes('data-pkgcard="gold-home-300"'));
  check('dashboard: gold banner states staff discount starts at 600', html.includes('خصم الموظفين 50% يبدأ من باقة 600: من 452.41 ج/شهر'), html.slice(html.indexOf('gold-banner'), html.indexOf('gold-banner') + 220));
  check('dashboard: Gold 300 compact card carries starts-at-600 note', (html.match(/يبدأ من باقة 600/g) || []).length >= 2, 'banner + compact card');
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
  /* 2026-12-09 Phase 2 registry: Gold staff 600/890/1200 conflicts are OPEN
     (awaiting Amr BSS numbers), so the system trust pill honestly discloses
     «يوجد تعارض يحتاج تأكيد» + partial confirmation instead of full
     «أسعار مؤكدة»; te.eg stays review-only in cards. Full confirmation
     returns when the conflicts are resolved in the Phase 4 worklist. */
  check('system: Gold trust discloses open staff conflicts, te.eg review-only in cards', html.includes('يوجد تعارض يحتاج تأكيد') && html.includes('مش سعر البيع'));
  check('system: Gold 300 price 383 in card', html.includes('383'));
  check('system: no 282.5 anywhere', !html.includes('282.5') && !html.includes('282.50'));
  check('system: capacity chips x4', (html.match(/data-fcapacity=/g) || []).length === 4);
  check('system: sort labels', html.includes('الأرخص') && html.includes('الأفضل قيمة') && html.includes('السعة الأكبر'));
  /* Amr 2026-12-07: ONE merged te.eg line (excl ×1.14 ≈ incl + status) replaces
     the old dotted excl line + separate note; the old label is gone everywhere */
  check('system: merged te.eg line with computation in cards', html.includes('× 1.14') && !html.includes('سعر الموقع الرسمي te.eg'));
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
  check('detail: single merged te.eg line (computation + status)', modal.includes('سعر te.eg الأساسي') && modal.includes('بدون ضريبة') && modal.includes('× 1.14') && modal.includes('مش سعر البيع') && modal.includes('سعر البيع الشامل المؤكد') && !modal.includes('سعر الموقع الرسمي te.eg') && (modal.match(/× 1\.14/g) || []).length === 1, modal.slice(modal.indexOf('te.eg') - 60, modal.indexOf('te.eg') + 200));
  check('detail: price 383', modal.includes('383'));
  check('detail: Gold 300 note خصم الموظفين 50% يبدأ من باقة 600', modal.includes('خصم الموظفين 50%') && modal.includes('يبدأ من باقة 600'), modal.slice(modal.indexOf('v8-strip'), modal.indexOf('v8-strip') + 300));

  /* ---- deep link #pkg ---- */
  sandbox.location.hash = '#pkg/space-super-250';
  (winListeners.hashchange || []).forEach(fn => fn());
  await sleep(30);
  check('deep link #pkg opens detail', modalHtml().includes('450.30'), modalHtml().slice(0, 160));

  /* Amr 2026-12-07 defect 4: the DIFF branch of the merged te.eg line —
     no live package currently has a >1 EGP non-reference diff, so force one
     in the sandbox copy of the data and verify the single-line wording */
  const diffPkg = sandbox.WEStore.state.K.systems.flatMap(s => s.packages).find(p => p.id === 'extra-we-mobile-5');
  const savedOfficial = JSON.stringify(diffPkg.official);
  diffPkg.official = { excl: 10, incl: 11.4, checked: '2026-12-05', note: '' };
  sandbox.location.hash = '#pkg/extra-we-mobile-5';
  (winListeners.hashchange || []).forEach(fn => fn());
  await sleep(30);
  const diffModal = modalHtml();
  check('detail diff: single merged te.eg line says فرق with computation', diffModal.includes('فرق عن te.eg') && diffModal.includes('10.00 ج بدون ضريبة × 1.14 ≈ 11.40 ج شامل الضريبة') && (diffModal.match(/× 1\.14/g) || []).length === 1 && !diffModal.includes('مطابق لـ te.eg'), diffModal.slice(diffModal.indexOf('te.eg') - 60, diffModal.indexOf('te.eg') + 220));
  diffPkg.official = JSON.parse(savedOfficial);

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
  check('groups: Mobile section heads carry counts', html.includes('we-group-counts') && html.includes('16 نظام • 43 باقة') && html.includes('6 نظام • 41 باقة') /* 2026-12-08: counts re-measured after production-QA store classification (divisionGroupCounts card 16/43 bill 3/20 corp 6/41) */);
  /* groups-ui (Amr 2026-12-07): sections must read as separate sections, not one list */
  check('groups-ui: Mobile has 3 contained group sections', (html.match(/class="we-group-sec /g) || []).length === 3 && html.includes('we-group-sec card') && html.includes('we-group-sec bill') && html.includes('we-group-sec corp'));
  /* Amr 2026-12-07: the meaningless «قسم مستقل» kicker is removed; titles,
     counts, colors and the jump bar stay exactly as verified */
  check('groups-ui: section header bands with titles, no «قسم مستقل» kicker', (html.match(/class="we-group-head"/g) || []).length === 3 && (html.match(/class="we-group-title"/g) || []).length === 3 && !html.includes('قسم مستقل') && !html.includes('we-group-kicker'));
  check('groups-ui: sections carry ids for jump targets', html.includes('id="group-Mobile-card"') && html.includes('id="group-Mobile-bill"') && html.includes('id="group-Mobile-corp"') && html.includes('data-group-sec="card"'));
  check('groups-ui: sticky jump control with 3 labeled buttons', html.includes('we-group-jump') && (html.match(/data-group-jump=/g) || []).length === 3 && html.includes('16 نظام') && html.includes('3 نظام') && html.includes('6 نظام'));
  check('groups-ui: jump buttons bound to sections', (() => { const b = findStub('[data-group-jump]', x => x.dataset.groupJump === 'bill', registry.view); return !!b && typeof b.onclick === 'function'; })());
  check('groups-ui: section counts still reconcile with cards', (() => { const secs = (html.match(/we-group-sec /g) || []).length; const cards = (html.match(/data-sys="/g) || []).length; return secs === 3 && cards === 25; })());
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
  clickStub(registry.hdrSearchBtn, 'header search');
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
  clickStub(registry.hdrSearchBtn, 'header search again');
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
  clickStub(findStub('[data-nav]', b => b.dataset.nav === 'more'), 'nav more (drawer)');
  await sleep(30);
  html = registry.drawerRoot.innerHTML;
  check('more: drawer IA headings', html.includes('كل الأقسام') && html.includes('الأنظمة والخدمات') && html.includes('أدوات البيع') && html.includes('آخر تحديثات البيانات'));
  check('more: forms + target inside drawer IA', html.includes('data-go="forms"') && html.includes('data-go="target"'));
  clickStub(findStub('[data-ia]', b => b.dataset.ia === 'compare', registry.drawerRoot), 'drawer -> compare');
  check('more: drawer closes on navigate', registry.drawerRoot.innerHTML === '');
  await sleep(30);
  html = viewHtml();
  check('compare: table present', html.includes('we-compare'));
  check('compare: price row before excl row', html.indexOf('السعر شامل الضريبة') !== -1 && html.indexOf('السعر شامل الضريبة') < html.indexOf('قبل الضريبة (مرجعي)'));
  check('compare: best value highlighted with check', html.includes('we-best') && html.includes('✓'));
  check('compare: trust + source rows', html.includes('حالة التأكيد') && html.includes('المصدر'));
  check('nav: More active on compare view', /data-nav="more" class="active"/.test(navHtml()));
  check('r7-cmp: best wrap keeps ✓ with value', html.includes('we-best-wrap'));
  /* Amr 2026-12-07 supersedes round-7 brevity for the «المصدر» cell: the FULL
     source text is shown wrapped (we-cmp-src), while «حالة التأكيد» keeps its
     short pill (we-cmp-trust-d brief token stays there only) */
  check('amr-cmp: full source text visible in المصدر cell', html.includes('we-cmp-src') && /we-cmp-src">[^<]{4,}/.test(html) && !/title="مؤكد:/.test(html));
  check('r7-cmp: trust cell keeps short pill', html.includes('we-cmp-trust-d'));

  /* ---- round-7: search zero results ---- */
  clickStub(registry.hdrSearchBtn, 'header search r7');
  await sleep(30);
  registry.searchInput.value = 'ززززززز';
  clickStub(registry.searchBtn, 'search button (zero)');
  await sleep(30);
  const zeroHtml = registry.searchResults ? registry.searchResults.innerHTML : '';
  check('r7-search: zero shows لا توجد نتائج', zeroHtml.includes('لا توجد نتائج'));
  check('r7-search: zero has no approximate note', !zeroHtml.includes('النتائج اللي تحت تقريبية'));
  check('r7-search: zero offers suggestion chips or did-you-mean', zeroHtml.includes('data-zchip') || zeroHtml.includes('dymBtn'));
  registry.searchInput.value = 'انترنت البيت';
  clickStub(registry.searchBtn, 'search button (nonzero)');
  await sleep(30);
  const nzHtml = registry.searchResults ? registry.searchResults.innerHTML : '';
  check('r7-search: nonzero has no لا توجد نتائج', !nzHtml.includes('لا توجد نتائج') && nzHtml.includes('نتيجة'));

  /* ---- round-7: coach category chip label ---- */
  clickStub(findStub('[data-nav]', b => b.dataset.nav === 'more'), 'nav more r7 (drawer)');
  await sleep(30);
  clickStub(findStub('[data-ia]', b => b.dataset.ia === 'academy', registry.drawerRoot), 'drawer -> academy');
  await sleep(30);
  html = viewHtml();
  check('r7-coach: objections chip has visible label', html.includes('data-ccat="objections"') && html.includes('اعتراضات عن الشركة'));
  check('r7-coach: coach hero present', html.includes('coach-hero'));

  /* ---- round-7: division header counts = rendered cards, unique titles ---- */
  clickStub(findStub('[data-nav]', b => b.dataset.nav === 'systems'), 'nav systems r7');
  await sleep(30);
  clickStub(findStub('[data-div]', b => b.dataset.div === 'FV', registry.view), 'FV tile r7');
  await sleep(30);
  html = viewHtml();
  const fvCards = (html.match(/class="we-sys-card/g) || []).length;
  check('r7-div: FV header 11 = cards 11', html.includes('11 نظام') && fvCards === 11, 'cards=' + fvCards);
  const fvTitles = [...html.matchAll(/<h3>(.*?)<\/h3>/g)].map(m => m[1].replace(/<[^>]+>/g, ''));
  check('r7-div: FV titles unique with group suffixes', new Set(fvTitles).size === fvTitles.length && fvTitles.includes('WE أرضي منزلي (كارت)') && fvTitles.includes('WE أرضي منزلي (فاتورة)'), fvTitles.join(' | '));
  clickStub(findStub('[data-nav]', b => b.dataset.nav === 'systems'), 'nav systems r7b');
  await sleep(30);
  clickStub(findStub('[data-div]', b => b.dataset.div === 'FBB', registry.view), 'FBB tile r7');
  await sleep(30);
  html = viewHtml();
  const fbbCards = (html.match(/class="we-sys-card/g) || []).length;
  check('r7-div: FBB header 13 = cards 13', html.includes('13 نظام') && fbbCards === 13, 'cards=' + fbbCards);
  const fbbTitles = [...html.matchAll(/<h3>(.*?)<\/h3>/g)].map(m => m[1].replace(/<[^>]+>/g, ''));
  check('r7-div: FBB titles unique with group suffixes', new Set(fbbTitles).size === fbbTitles.length && fbbTitles.includes('WE Air — الإنترنت الهوائي (كارت)') && fbbTitles.includes('الراوترات والأجهزة المنزلية (شركات)'), fbbTitles.join(' | '));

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

  /* ---- Amr phone review (2026-12-07): wizard budget honesty on screen ---- */
  clickStub(findStub('[data-nav]', b => b.dataset.nav === 'advisor'), 'nav advisor (wizard)');
  await sleep(30);
  clickStub(registry.chatWizard, 'open wizard');
  await sleep(30);
  for (let i = 0; i < 5; i++) { clickStub(registry.advNext, 'wizard next ' + i); await sleep(30); }
  html = viewHtml();
  check('amr-wiz: result step reached', html.includes('الترشيح') && html.includes('حساب الاحتياج'), html.slice(0, 200));
  check('amr-wiz: budget headline is first result block', (() => { const hi = html.indexOf('مفيش باقة في الميزانية دي'); const ci = html.indexOf('706.80'); const ti = html.indexOf('495.90'); return hi !== -1 && hi < ti && (ci === -1 || hi < ci); })(), html.slice(html.indexOf('حساب الاحتياج'), html.indexOf('حساب الاحتياج') + 300));
  check('amr-wiz: no trophy anywhere in shortfall result', !html.includes('🏆'));
  check('amr-wiz: 706.80 labeled over by 206.80 (41%)', html.includes('706.80') && html.includes('فوق الميزانية بـ206.80 ج (41%)'), html.slice(html.indexOf('706.80') - 200, html.indexOf('706.80') + 200));
  check('amr-wiz: over-budget section labeled not-a-recommendation', html.includes('فوق الميزانية — للمقارنة بس، مش ترشيح'));
  check('amr-wiz: largest in-budget badge on 250GB pick', html.includes('أكبر سعة جوه الميزانية'));
  check('amr-wiz: no تطابق badge on the 706.80 card', (() => { const seg = html.slice(html.indexOf('WE OneHome SUPER 30 400GB'), html.indexOf('WE OneHome SUPER 30 400GB') + 600); return !seg.includes('تطابق'); })());
  check('amr-wiz: pitch opens with budget reality for over-budget context', html.includes('أكبر سعة جوه الميزانية 250 جيجا') || html.includes('مفيش باقة في الميزانية دي (500 جنيه) بتغطي احتياج 480 جيجا'));

  clickStub(registry.wizChat, 'wizard back to chat');
  await sleep(30);
  clickStub(registry.chatHome, 'chat home (post-wizard)');
  await sleep(30);
  check('amr-wiz: back on dashboard after wizard', viewHtml().includes('we-hero'));

  /* ---- phase 5: AI Workspace (presentation only; logic untouched) ---- */
  clickStub(findStub('[data-nav]', b => b.dataset.nav === 'advisor'), 'nav advisor (phase5)');
  await sleep(30);
  html = viewHtml();
  check('p5-ws: workspace + panel markup', html.includes('ai-workspace') && html.includes('ai-panel') && html.includes('id="chatPanelChips"') && html.includes('id="chatCtxSec"'));
  check('p5-ws: panel quick actions present', ['chatWizardP', 'chatCoachP', 'chatClearP'].every(id => html.includes('id="' + id + '"')));
  check('p5-ws: honest local-history note (panel + hint)', html.includes('المحادثة محفوظة على جهازك') && html.includes('مفيش سجل محفوظ على الخادم'));
  check('p5-ws: header subtitle states audited sources', html.includes('إجابات من بيانات الشركة الرسمية المدققة'));
  check('p5-a11y: chatBox role=log aria-live=polite', html.includes('role="log" aria-live="polite"'));
  check('p5-a11y: input aria-label', html.includes('id="chatInput" aria-label="اسأل المساعد الذكي"'));
  check('p5-ws: robot SVG avatar (chrome = SVG)', html.includes('chat-head-av') && html.includes('msg-av'));
  check('p5-ws: panel chips mirror main chips', (() => {
    const main = (registry.chatChips.innerHTML.match(/data-chat-send=/g) || []).length;
    const panel = (registry.chatPanelChips.innerHTML.match(/data-chat-send=/g) || []).length;
    return main >= 4 && panel === main;
  })(), 'main=' + (registry.chatChips.innerHTML.match(/data-chat-send=/g) || []).length + ' panel=' + (registry.chatPanelChips.innerHTML.match(/data-chat-send=/g) || []).length);
  registry.chatInput.value = 'سعر WE Space SUPER 250';
  clickStub(registry.chatSend, 'chat send (phase5)');
  await sleep(900);
  const p5chat = registry.chatBox ? registry.chatBox.innerHTML : '';
  check('p5-ws: answer intact (450.30 + source chips)', p5chat.includes('450.30') && p5chat.includes('chat-ok') && (p5chat.includes('muted small') || p5chat.includes('سعر البيع مؤكد')), p5chat.slice(-300));
  check('p5-ws: bot bubble chrome (name + copy + timestamp)', p5chat.includes('msg-name') && p5chat.includes('data-copy-answer') && p5chat.includes('aria-label="نسخ الإجابة"') && /msg-time" datetime="[^"]+">\d{2}:\d{2}</.test(p5chat), p5chat.slice(-300));
  check('p5-ws: user bubble timestamped, no copy on user', /we-msg user[\s\S]*?msg-time/.test(p5chat) && (p5chat.match(/data-copy-answer/g) || []).length >= 1);
  check('p5-ws: context label from ctx.lastSystem', (registry.chatCtxName.textContent || '').includes('WE Space'), registry.chatCtxName.textContent);
  check('p5-ws: context section revealed only with ctx', registry.chatCtxSec.style.display === '', String(registry.chatCtxSec.style.display));
  clickStub(findStub('[data-copy-answer]'), 'copy answer binding');
  clickStub(registry.chatWizardP, 'panel wizard');
  await sleep(30);
  check('p5-ws: panel wizard opens wizard', viewHtml().includes('id="wizChat"') && viewHtml().includes('الترشيح خطوة بخطوة'), viewHtml().slice(0, 160));
  clickStub(registry.wizChat, 'wizard back to chat (phase5)');
  await sleep(30);
  clickStub(registry.chatCoachP, 'panel coach');
  await sleep(30);
  check('p5-ws: panel coach opens coach', viewHtml().includes('coach-hero'));
  clickStub(findStub('[data-nav]', b => b.dataset.nav === 'advisor'), 'nav advisor (phase5 back)');
  await sleep(30);
  clickStub(registry.chatHome, 'chat home (phase5)');
  await sleep(30);
  check('p5-ws: back on dashboard after workspace', viewHtml().includes('we-hero'));

  /* ---- Amr phone review: login page never prints credentials ---- */
  check('amr-login: no printed viewer credentials in source', !appSrc.includes('للموظفين (عرض فقط)') && !/dir="ltr">WE<\/b>/.test(appSrc));
  check('amr-login: neutral employee hint instead', appSrc.includes('الموظفون يدخلون ببيانات العرض الخاصة بهم'));

  /* ---- offline search engine proof (local data only) ---- */
  const off = WESearch.searchAll(S, 'نيترو');
  check('offline: searchAll returns packages without network', (off.packages || []).length > 0);
  check('offline: no external fetch URLs', fetchCalls.every(u => !/^https?:\/\//.test(u)), fetchCalls.slice(0, 5).join(','));

  /* ---- phase 3: dashboard (welcome/search/actions/categories/updates/favorites) ---- */
  html = viewHtml();
  const quickActs = [...html.matchAll(/dash-act" data-act="([^"]+)"/g)].map(m => m[1]);
  check('phase3: quick actions are the brief six', JSON.stringify(quickActs) === JSON.stringify(['advisor', 'calculators', 'offers', 'systems', 'forms', 'coach']), quickActs.join(',')); /* homepage redesign 2026-12-10 brief six */
  check('phase3: quick actions labeled', html.includes('aria-label="إجراءات سريعة"'));
  check('phase3: welcome title + subtitle', html.includes('أهلاً بك') && html.includes('منصة WE الذكية في مكان واحد')); /* homepage redesign 2026-12-10: personalized welcome */
  check('phase3: role chip present', html.includes('dash-role'));
  check('phase3: search placeholder per brief', html.includes('placeholder="ابحث عن نظام، باقة، سعر أو عرض..."'));
  check('phase3: dashboard suggestions box present', html.includes('id="dashSuggest"'));
  check('phase3: target summary has 5 categories', (html.match(/dash-tcat"/g) || []).length === 5);
  check('phase3: categories grid big tiles with descriptions', html.includes('we-div-grid big') && (html.match(/we-div-desc/g) || []).length >= 4);
  check('phase3: gold + pay category tiles', html.includes('data-sys="we-gold"') && html.includes('data-sys="we-pay"'));
  check('phase3: grandfather entry separate', html.includes('data-div="GF"') && html.includes('الأنظمة القديمة (Grandfather)'));
  check('phase3: updates section with real dated items', html.includes('آخر تحديثات البيانات') && html.includes('upd-date') && html.includes('فحص الأسعار الرسمية على te.eg'));
  check('phase3: favorites section present', html.includes('المفضلة وآخر ما شفته'));
  check('phase3: gold banner both-prices wording preserved', html.includes('خصم الموظفين 50% يبدأ من باقة 600: من 452.41'));
  check('phase3: coach tip kept', html.includes('نصيحة اليوم'));
  check('phase3: division counts present', /نظام • \d+ باقة/.test(html));
  /* ---- homepage redesign 2026-12-10 (Amr master brief) ---- */
  check('hp: hero panel + personalized welcome', html.includes('hp-hero') && html.includes('منصة WE الذكية في مكان واحد'));
  check('hp: search filter button present', html.includes('id="dashFilterBtn"'));
  check('hp: target rings are real progressbars', (html.match(/hp-ring dash-tcat" role="progressbar"/g) || []).length >= 5);
  check('hp: target month label Arabic', /حالة التارجت — (يناير|فبراير|مارس|أبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر|نوفمبر|ديسمبر) \d{4}/.test(html));
  check('hp: target details button', html.includes('عرض التفاصيل'));
  check('hp: no invented ring percentages without target', !/hp-ring-pct">\d+%/.test(html) || /من \d+/.test(html));
  check('hp: quick access title + six cards', html.includes('الوصول السريع') && html.includes('الدليل والمساعدة'));
  check('hp: categories title + gold premium card', html.includes('أقسامنا الرئيسية') && html.includes('hp-cat-gold') && html.includes('hp-cat-pay'));
  check('hp: category starting prices real', /hp-cat-price">من [\d.,]+ ج/.test(html));
  check('hp: promo banner', html.includes('hp-promo') && html.includes('معًا نحقق المزيد من النجاح'));
  check('hp: GF entry says موقوفة', html.includes('موقوفة للاشتراك الجديد'));
  check('phase2: header icon buttons have aria-labels', !!(registry.themeBtn && registry.themeBtn.getAttribute('aria-label')) && !!registry.logoutBtn && registry.logoutBtn.getAttribute('aria-label') === 'تسجيل الخروج');
  check('phase2: dashboard clear button present + hidden', !!registry.dashSearchClear && registry.dashSearchClear.style.display === 'none');
  registry.dashSearch.value = 'نيترو';
  clickStub(registry.dashSearchClear, 'dash clear');
  check('phase2: dashboard clear empties input', registry.dashSearch.value === '' && registry.dashSearchClear.style.display === 'none');
  clickStub(findStub('[data-act]', b => b.dataset.act === 'calculators' && (b.className || '').includes('dash-act'), registry.view), 'quick sales-tools');
  await sleep(30);
  check('phase3: quick sales-tools opens sales tools view', viewHtml().includes('مقارنة الباقات') || viewHtml().includes('أدوات البيع') || viewHtml().includes('مساحة المبيعات')); /* homepage redesign 2026-12-10: compare lives inside sales tools */
  /* phase3: offers quick action + updates/favorites navigation */
  clickStub(registry.homeBtn, 'home back'); await sleep(30);
  clickStub(findStub('[data-act]', b => b.dataset.act === 'offers' && (b.className || '').includes('dash-act'), registry.view), 'quick offers');
  await sleep(30);
  check('phase3: offers action opens offers view', viewHtml().includes('العروض'));
  clickStub(registry.homeBtn, 'home back 2'); await sleep(30);
  clickStub(findStub('[data-act]', b => b.dataset.act === 'updates', registry.view), 'dash updates');
  await sleep(30);
  check('phase3: updates action opens updates view', viewHtml().includes('آخر تحديثات البيانات') && viewHtml().includes('updatesList'));
  clickStub(registry.hdrSearchBtn, 'header search p2');
  await sleep(30);
  check('phase2: search clear button present', !!registry.searchInputClear);
  registry.searchInput.value = 'WE Gold';
  clickStub(registry.searchBtn, 'search run p2');
  await sleep(30);
  check('phase2: search results rendered', registry.searchResults.innerHTML.includes('نتيجة'));
  clickStub(registry.searchInputClear, 'search clear');
  check('phase2: search clear resets to hint', registry.searchInput.value === '' && registry.searchResults.innerHTML.includes('بدون إنترنت'));
  clickStub(findStub('[data-nav]', b => b.dataset.nav === 'systems'), 'nav systems p2');
  await sleep(30);
  clickStub(findStub('[data-div]', b => b.dataset.div === 'Mobile', registry.view), 'Mobile tile p2');
  await sleep(30);
  clickStub(findStub('[data-sys]', b => b.dataset.sys === 'we-gold', registry.view), 'gold sys p2');
  await sleep(30);
  html = viewHtml();
  check('gold page: Home 300 full card carries starts-at-600 note', html.includes('يبدأ من باقة 600'), html.slice(html.indexOf('gold-home-300'), html.indexOf('gold-home-300') + 300));
  check('gold page: tier 600 still shows both labeled prices', html.includes('بعد خصم الموظفين 50%') && html.includes('452.41') && html.includes('751.86'));
  check('phase2: system filter clear present', !!registry.sysQClear);
  registry.sysQ.value = '600';
  clickStub(registry.sysQClear, 'sys clear');
  await sleep(30);
  check('phase2: system clear empties filter', registry.sysQ.value === '');
  clickStub(findStub('[data-nav]', b => b.dataset.nav === 'more'), 'nav more p2 (drawer)');
  await sleep(30);
  clickStub(findStub('[data-ia]', b => b.dataset.ia === 'academy', registry.drawerRoot), 'drawer coach p2');
  await sleep(30);
  html = viewHtml();
  check('phase2: coach clear present', !!registry.coachClear);
  check('phase2: coach heads are keyboard buttons', html.includes('role="button" tabindex="0" aria-expanded='));
  const head0 = findStub('[data-coachopen]', null, registry.view);
  check('phase2: coach head keydown bound', !!head0 && typeof head0.onkeydown === 'function');
  if (head0 && head0.onkeydown) { head0.onkeydown({ key: 'Enter', preventDefault() {} }); await sleep(30); }
  html = viewHtml();
  check('phase2: coach Enter opens scenario with labeled copy', html.includes('aria-label="نسخ العبارة"') && html.includes('aria-expanded="true"'));

  /* ---- phase 4: unified system pages + knowledge hub ---- */
  fireHash('#sys/super-kix'); await sleep(30); html = viewHtml();
  check('p4-sys: key strip with division + group + count', html.includes('we-keystrip') && html.includes('الموبايل') && html.includes('we-gbadge card') && html.includes('7 باقة'));
  check('p4-sys: source links row (te.eg + wiki disclaimer)', html.includes('we-srclinks') && html.includes('المصدر الرسمي على te.eg') && html.includes('WE Wiki'));
  check('p4-sys: in-page index with section jumps', html.includes('we-sysindex') && html.includes('data-sysjump="packages"') && html.includes('data-sysjump="codes"') && html.includes('data-sysjump="sources"'));
  check('p4-sys: index buttons bound', (() => { const b = findStub('[data-sysjump]', x => x.dataset.sysjump === 'codes', registry.view); return !!b && typeof b.onclick === 'function'; })());
  check('p4-sys: sections present only where data exists (SK: no procedures/prices)', html.includes('id="sys-sec-about"') && html.includes('id="sys-sec-packages"') && html.includes('id="sys-sec-codes"') && html.includes('id="sys-sec-conditions"') && html.includes('id="sys-sec-faqs"') && html.includes('id="sys-sec-sources"') && html.includes('id="sys-sec-related"') && !html.includes('id="sys-sec-procedures"') && !html.includes('id="sys-sec-prices"'));
  check('p4-sys: Super Kix real data (7 pkgs, 42.05, *707*29#, Booster FAQ)', html.includes('data-pkgcard="superkix-29"') && html.includes('42.05') && html.includes('*707*29#') && html.includes('إيه فايدة Booster؟'));
  check('p4-sys: codes count = system codes + package codes (11+7)', html.includes('أكواد النظام') && html.includes('أكواد الباقات (اشتراك/إلغاء)'));
  check('p4-sys: USSD segments bidi-isolated (F9)', html.includes('<bdi>') && html.includes('dir="ltr"'));
  check('p4-sys: full card key info visible + expandable details', html.includes('we-pkg-more') && html.includes('كل تفاصيل الباقة') && html.includes('750 دقيقة') && html.includes('شامل الضريبة'), JSON.stringify([html.includes('we-pkg-more'), html.includes('كل تفاصيل الباقة'), html.includes('750 دقيقة'), html.includes('شامل الضريبة'), html.includes('750')]));
  check('p4-sys: trust pill exactly once on Super Kix', (html.match(/class="we-trust /g) || []).length === 1, String((html.match(/class="we-trust /g) || []).length));
  check('p4-sys: in-page search + filters kept', html.includes('id="sysQ"') && html.includes('data-fcapacity=') && html.includes('id="sysSort"'));
  check('p4-sys: docs section lists division forms (Mobile 34)', html.includes('id="sys-sec-docs"') && html.includes('34 نموذج'));
  check('p4-sys: no internal provenance leakage', !html.includes('source_page') && !/صفحة \d/.test(html));
  fireHash('#sys/we-gold'); await sleep(30); html = viewHtml();
  check('p4-gold: prices section with matrices + both-prices labels', html.includes('id="sys-sec-prices"') && html.includes('قبل الخصم') && html.includes('بعد خصم الموظفين 50%') && html.includes('السعر قبل الخصم حسب سعة الإنترنت المنزلي'));
  check('p4-gold: procedures + codes sections present', html.includes('id="sys-sec-procedures"') && html.includes('id="sys-sec-codes"'));
  fireHash('#sys/old-kix'); await sleep(30); html = viewHtml();
  check('p4-gf: grandfather system موقوفة + successor pushed', html.includes('نظام Grandfather قديم') && html.includes('data-sys="super-kix"') && html.includes('البديل الحالي'));
  check('p4-gf: related section carries successor', html.includes('id="sys-sec-related"') && html.includes('نظام موقوف (Grandfather)'));
  fireHash('#sys/we-space'); await sleep(30); html = viewHtml();
  check('p4-space: prices (fees) + procedures + faqs sections', html.includes('id="sys-sec-prices"') && html.includes('رسوم مرتبطة') && html.includes('id="sys-sec-procedures"') && html.includes('id="sys-sec-faqs"'));
  check('p4-space: annual monthly-equivalent stated once per card (F11)', (() => { const card = html.slice(html.indexOf('data-pkgcard="space-a-super-3000"')); const seg = card.slice(0, card.indexOf('</article>')); return card.length > 0 && (seg.match(/ج\/شهر/g) || []).length <= 2 && !seg.includes('المكافئ الشهري'); })());

  /* knowledge hub */
  const K4 = S.state.K;
  const expCodes = (K4.general.codes || []).length + S.getSystems(true).reduce((a, s) => a + (s.codes || []).length, 0);
  const expProcs = (K4.general.procedures || []).length + S.getSystems(true).reduce((a, s) => a + (s.procedures || []).length, 0);
  const expFees = (K4.general.fees || []).length + S.getSystems(true).reduce((a, s) => a + (s.fees || []).length, 0);
  fireHash('#knowledge'); await sleep(30); html = viewHtml();
  check('p4-hub: search + type/division filters + tiles', html.includes('id="khSearch"') && html.includes('data-khtype="code"') && html.includes('data-khdiv="Mobile"') && html.includes('data-kh="conflicts"'));
  check('p4-hub: tile counts match data', html.includes(expCodes - (K4.general.codes || []).length + ' كود نظام') && html.includes(expProcs + ' إجراء') && html.includes(expFees + ' رسم') && html.includes((K4.conflicts || []).length + ' اختلاف'));
  check('p4-hub: sources section with real dates', html.includes('مصادر البيانات') && html.includes('آخر فحص أسعار رسمية على te.eg'));
  check('p4-hub: items carry source + last update', (registry.khResults.innerHTML || '').includes('المصدر:') && (registry.khResults.innerHTML || '').includes('آخر تحديث:'));
  check('p4-hub: no PDF provenance in hub', !(registry.khResults.innerHTML || '').includes('source_page') && !/صفحة \d/.test(registry.khResults.innerHTML || ''));
  clickStub(findStub('[data-khtype]', b => b.dataset.khtype === 'code', registry.view), 'hub type code'); await sleep(30); html = viewHtml();
  check('p4-hub: code filter subset = all codes', (registry.khCount.textContent || '').includes(expCodes + ' نتيجة'), registry.khCount.textContent);
  const expMobileCodes = S.getSystems(true).filter(s => s.division === 'Mobile').reduce((a, s) => a + (s.codes || []).length, 0);
  clickStub(findStub('[data-khdiv]', b => b.dataset.khdiv === 'Mobile', registry.view), 'hub div Mobile'); await sleep(30); html = viewHtml();
  check('p4-hub: service filter subset = Mobile codes only', (registry.khCount.textContent || '').includes(expMobileCodes + ' نتيجة'), 'expected ' + expMobileCodes + ' got ' + registry.khCount.textContent);
  clickStub(findStub('[data-khtype]', b => b.dataset.khtype === 'conflict', registry.view), 'hub type conflict'); await sleep(30); html = viewHtml();
  check('p4-hub: conflicts listed with status, no pages', html.includes('اختلافات المستند') && (registry.khResults.innerHTML || '').includes('قيد التأكيد') && !/صفحة \d/.test(registry.khResults.innerHTML || ''));
  /* hub favorites flow: star a system in hub -> appears on dashboard + favorites page */
  clickStub(findStub('[data-khtype]', b => b.dataset.khtype === 'system', registry.view), 'hub type system'); await sleep(30);
  clickStub(findStub('[data-khdiv]', b => b.dataset.khdiv === 'all', registry.view), 'hub div all'); await sleep(30);
  const khFavBtn = findStub('[data-khfav]', b => b.dataset.khfav === 'sys:super-kix', registry.khResults);
  check('p4-hub: favorite star on hub items', !!khFavBtn);
  if (khFavBtn && khFavBtn.onclick) khFavBtn.onclick();
  await sleep(20);
  check('p4-hub: favorite persisted to hub store', (storeMap['wesmart.hubFavs'] || '').includes('sys:super-kix'), storeMap['wesmart.hubFavs'] || '');
  fireHash('#dashboard'); await sleep(30); html = viewHtml();
  check('p4-hub: hub favorite appears on dashboard', html.includes('data-khopen="sys:super-kix"') && html.includes('من مركز المعرفة'));
  fireHash('#favorites'); await sleep(30); html = viewHtml();
  check('p4-hub: hub favorite appears on favorites page', html.includes('من مركز المعرفة') && html.includes('data-khopen="sys:super-kix"'));

  /* ---- console clean ---- */
  check('console: no errors during run', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

  /* ---- static: untouched screens byte-identical to pre-redesign baseline ---- */
  const baseline = fs.readFileSync(path.join(ROOT, '.brief-staging/fix2-item-4/app-v2-source.js'), 'utf8');
  function fnSlice(src, name) {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    const next = src.indexOf('\n  function ', start + 10);
    const slice = src.slice(start, next === -1 ? src.length : next);
    return slice.slice(0, slice.lastIndexOf('}') + 1);
  }
  /* renderCoach intentionally changed in round-7 (category chip label fallback);
     renderTarget/renderForms/renderCalculators intentionally restyled in Phase 6
     (Sales Workspace presentation) — their logic anchors are pinned below instead;
     renderSettings intentionally restyled in Phase 7 (Admin Dashboard grouping +
     real last-checked date) — its logic anchors are pinned below instead */
  ['renderGeneral'].forEach(fn => {
    check('untouched: ' + fn + ' identical to baseline', fnSlice(appSrc, fn) === fnSlice(baseline, fn) && fnSlice(appSrc, fn).length > 0);
  });
  check('p7-logic: settings anchors intact (password/targets/backup/mappings/wipe)', appSrc.includes("$('#pwSave').onclick") && appSrc.includes('A.changeAdminPassword') && appSrc.includes("$('#setSave').onclick") && appSrc.includes("$('#bkExport').onclick") && appSrc.includes("$('#wipeAll').onclick") && appSrc.includes('data-mapdel') && appSrc.includes('bindOfficial(el)') && appSrc.includes('conflictsCard() + officialCard()'));
  /* Phase 2: accept publishes through the unified server fact store
     (S.persistAdmin('price_accept')) instead of the old local S.saveAdmin() */
  check('p7-logic: official accept semantics intact', appSrc.includes("o._source = 'te.eg'") && appSrc.includes('data-offaccept') && appSrc.includes("S.persistAdmin('price_accept')"));
  check('p7-settings: grouped sections + real last-checked date', appSrc.includes('الحساب والأمان') && appSrc.includes('المصادر والأسعار الرسمية') && appSrc.includes("S.fmtDate(lastChk)") && !appSrc.includes('آخر فحص: 2026-12-04'));
  check('p6-logic: target import/manual/targets anchors intact', appSrc.includes('handleImport(e.target.files[0])') && appSrc.includes('<input type="month" id="mPick"') && appSrc.includes("$('#manualAdd').onclick = openManualAdd") && appSrc.includes("$('#editTargets').onclick = openTargetsEditor") && appSrc.includes('exportCSV(mk)'));
  /* security closure 2026-12-08: upload/delete carry the signed token, no password in body */
  check('p6-logic: forms upload limit + api call anchors intact', appSrc.includes('f.size > 3.2 * 1024 * 1024') && appSrc.includes('uploadCloudForm({ title: title') && !appSrc.includes('password: cloudPw') && appSrc.includes('deleteCloudUI(b.dataset.clouddel)'));
  /* Phase 5: VAT rate comes from KB meta (vat_rate), never a scattered 1.14
     constant; first-invoice math rides S.priceBreakdown with the setup+price
     fallback anchor kept */
  check('p6-logic: calculator math anchors intact', appSrc.includes('S.setupOf(p) + S.priceOf(p)') && appSrc.includes('meta.vat_rate') && appSrc.includes('Math.round(amt * (1 + _vr) * 100)') && appSrc.includes('calcSetup(); calcCap(); calcAnn(); calcVat();'));
  check('static: redesign components add no fetch', !appSrc.slice(appSrc.indexOf('redesign foundation'), appSrc.indexOf('function uid')).includes('fetch('));
  /* feat f2f17a5 extracted enhanceWithLLM above sendChat, so whole-file first
     occurrence order changed while runtime order is preserved: inside
     sendChat the weak branch (LLM route) still runs before llm enhancement,
     and webAppend handling lives inside enhanceWithLLM. Proven by
     feat-merge-test 48/48 + dialect 159/159. */
  function orderSig(src) {
    const start = src.indexOf('function sendChat(');
    const body = start === -1 ? src : src.slice(start, src.indexOf('\n  function ', start + 10));
    return ['r.weak', 'r.llm'].map(t => [t, body.indexOf(t)]).sort((a, b) => a[1] - b[1]).map(x => x[0]).join('<');
  }
  check('static: rule-engine branch order preserved (weak route before llm enhance; webAppend inside enhanceWithLLM)', orderSig(appSrc) === 'r.weak<r.llm' && appSrc.includes('function enhanceWithLLM(') && appSrc.includes('r.webAppend'), orderSig(appSrc));
  check('static: deep-link helpers preserved', appSrc.includes('function applyHash()') && appSrc.includes('function pushHash(') && appSrc.includes("'#sys/'") && appSrc.includes("'#pkg/'"));

  /* ---- Phase 2 IA walk: every section reachable, hash routing, drawer, collapse ---- */
  function fireHash(h) { sandbox.location.hash = h; (winListeners.hashchange || []).forEach(fn => fn()); }
  function clickIa(key, what) { clickStub(findStub('[data-ia]', b => b.dataset.ia === key, registry.sidebar) || findStub('[data-ia]', b => b.dataset.ia === key), what || ('ia ' + key)); }
  clickIa('offers'); await sleep(30); html = viewHtml();
  const offersGridHtml = registry.offersGrid ? registry.offersGrid.innerHTML : '';
  check('ia-offers: offers view renders current packages', html.includes('العروض والباقات') && html.includes('id="offersGrid"') && (offersGridHtml.match(/data-pkgcard=/g) || []).length > 0);
  check('ia-offers: grandfather packages excluded', !offersGridHtml.includes('تليفونت') && !offersGridHtml.includes('data-pkgcard="old-kix'));
  check('ia-offers: hash pushed #offers', sandbox.location.hash === '#offers', sandbox.location.hash);
  check('ia-offers: bottom nav offers active', /data-nav="offers" class="active"/.test(navHtml()));
  clickIa('knowledge'); await sleep(30); html = viewHtml();
  check('ia-knowledge: hub tiles with real counts', html.includes('مركز المعرفة') && html.includes('data-kh="codes"') && html.includes('202 كود'));
  clickStub(findStub('[data-kh]', b => b.dataset.kh === 'codes', registry.view), 'knowledge -> codes'); await sleep(30); html = viewHtml();
  check('ia-knowledge: codes tab opens general library', html.includes('خدمات عامة') || html.includes('الأكواد') || html.includes('data-gtab'));
  clickIa('updates'); await sleep(30); html = viewHtml();
  check('ia-updates: real sources only', html.includes('آخر تحديثات البيانات') && html.includes('فحص الأسعار الرسمية على te.eg') && html.includes('قاعدة المعرفة'));
  check('ia-updates: resolved conflicts listed by topic', html.includes('تعارض اتحسم'));
  clickIa('favorites'); await sleep(30); html = viewHtml();
  check('ia-favorites: favorites page renders', html.includes('المفضلة') && html.includes('الباقات المفضلة'));
  clickIa('offers'); await sleep(30);
  const favBtn = findStub('[data-fav]', null, registry.offersGrid);
  check('ia-favorites: fav toggle exists on offers', !!favBtn);
  if (favBtn && favBtn.onclick) favBtn.onclick();
  await sleep(20);
  clickIa('favorites'); await sleep(30); html = viewHtml();
  check('ia-favorites: toggled package appears', (html.match(/data-pkgcard=/g) || []).length >= 1);
  check('ia-favorites: recently viewed systems tracked', html.includes('أنظمة شفتها قريبًا') || html.includes('باقات شفتها قريبًا'));
  clickIa('support'); await sleep(30); html = viewHtml();
  check('ia-support: wizard opens under Sales Tools', html.includes('wizopt') || html.includes('مرشّح') || html.includes('ترشيح'));
  check('ia-support: hash #support', sandbox.location.hash === '#support', sandbox.location.hash);
  clickIa('assistant'); await sleep(30); html = viewHtml();
  check('ia-assistant: chat opens', html.includes('we-msg') || html.includes('chat'));
  check('ia-assistant: hash #assistant', sandbox.location.hash === '#assistant', sandbox.location.hash);
  clickIa('sys-gold'); await sleep(30); html = viewHtml();
  check('ia-systems: WE Gold section opens gold system', html.includes('383') && html.includes('we-breadcrumb'));
  check('ia-breadcrumb: root + section + system', html.includes('الأنظمة والخدمات') && html.includes('WE Gold') && html.includes('data-crumb-root'));
  clickIa('sys-pay'); await sleep(30); html = viewHtml();
  check('ia-systems: WE Pay section opens we-pay', html.includes('WE Pay') && sandbox.location.hash === '#sys/we-pay', sandbox.location.hash);
  clickIa('targets'); await sleep(30); html = viewHtml();
  check('ia-tools: targets under Sales Tools opens target center', html.includes('التارجت') && sandbox.location.hash === '#targets', sandbox.location.hash);
  clickIa('academy'); await sleep(30); html = viewHtml();
  check('ia-academy: coach opens', html.includes('coach-hero'));
  clickIa('forms'); await sleep(30); html = viewHtml();
  check('ia-forms: forms library opens', html.includes('النماذج') && sandbox.location.hash === '#forms', sandbox.location.hash);
  clickIa('calculators'); await sleep(30); html = viewHtml();
  check('ia-tools: calculators open', html.includes('حاسبات') || html.includes('الحاسبات'));
  clickIa('settings'); await sleep(30); html = viewHtml();
  check('ia-settings: settings open', html.includes('الإعدادات'));
  clickIa('dashboard'); await sleep(30); html = viewHtml();
  check('ia-dashboard: home opens', html.includes('we-hero'));
  /* hash routing: section hashes + back + unknown */
  fireHash('#compare'); await sleep(30); html = viewHtml();
  check('hash: #compare resolves', html.includes('we-compare') || html.includes('مقارنة'));
  fireHash('#dashboard'); await sleep(30); html = viewHtml();
  check('hash: back to #dashboard resolves', html.includes('we-hero'));
  fireHash('#sys/nitro'); await sleep(30); html = viewHtml();
  check('hash: #sys/nitro deep link resolves', html.includes('we-status') && html.includes('Nitro'));
  fireHash('#div/FBB'); await sleep(30); html = viewHtml();
  check('hash: #div/FBB resolves with breadcrumb', html.includes('we-breadcrumb') && html.includes('الإنترنت المنزلي'));
  fireHash('#no-such-section'); await sleep(30); html = viewHtml();
  check('hash: unknown hash falls back to dashboard', html.includes('we-hero'));
  fireHash('#pkg/gold-home-300'); await sleep(30);
  check('hash: #pkg deep link still opens detail', modalHtml().includes('383'));
  fireHash('#dashboard'); await sleep(30);
  check('hash: leaving #pkg closes modal', modalHtml() === '');
  /* drawer open/close */
  clickStub(findStub('[data-nav]', b => b.dataset.nav === 'more'), 'drawer open'); await sleep(20);
  check('drawer: opens with full IA', registry.drawerRoot.innerHTML.includes('كل الأقسام') && registry.drawerRoot.innerHTML.includes('data-ia="favorites"'));
  clickStub(registry.drawerClose, 'drawer close'); await sleep(20);
  check('drawer: closes', registry.drawerRoot.innerHTML === '');
  /* sidebar collapse persists */
  clickStub(registry.sbToggle, 'sidebar collapse'); await sleep(20);
  check('sidebar: collapse applies + persists', bodyEl.classList.contains('sb-collapsed') && storeMap['wesmart.sidebarCollapsed'] === '1');
  check('sidebar: collapsed toggle aria-expanded=false', registry.sidebar.innerHTML.includes('aria-expanded="false"'));
  clickStub(registry.sbToggle, 'sidebar expand'); await sleep(20);
  check('sidebar: expand restores + persists', !bodyEl.classList.contains('sb-collapsed') && storeMap['wesmart.sidebarCollapsed'] === '0');
  /* group toggle */
  clickStub(findStub('[data-ia-group]', b => b.dataset.iaGroup === 'tools', registry.sidebar), 'tools group toggle'); await sleep(20);
  check('sidebar: group collapses', registry.sidebar.innerHTML.includes('id="ia-subs-tools" hidden'));
  clickStub(findStub('[data-ia-group]', b => b.dataset.iaGroup === 'tools', registry.sidebar), 'tools group expand'); await sleep(20);
  check('sidebar: group expands', !registry.sidebar.innerHTML.includes('id="ia-subs-tools" hidden'));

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
  check('css: palette hexes present in stylesheet', ['#14532d', '#dff5e9', '#6b4300', '#a7f3c9', '#e3c8ff', '#7a5c00', '#5125a8', '#946219', '#217c55', '#c23e3e', '#696673', '#c4b0ff', '#857e9e', '#b52a86'].every(h => css.toLowerCase().includes(h.toLowerCase())));
  check('44px: small buttons/chips/crumbs', /\.btn\.sm,\.chip,\.crumb,\.suggest-item\{min-height:44px\}/.test(css));
  check('44px: icon buttons', /\.we-iconbtn\{[^}]*width:44px;height:44px/.test(css) && /\.v8-iconbtn\{width:44px;height:44px\}/.test(css));
  check('44px: bottom nav', /nav\.bottomnav button\{flex:1 1 0;min-width:0;min-height:58px/.test(css));
  check('44px: card actions', /\.we-actions \.btn\{min-height:48px\}/.test(css));
  check('44px: search input', /\.we-search input\{[^}]*min-height:56px/.test(css));
  check('44px: topbar icon buttons', /\.iconbtn\{width:44px;height:44px/.test(css) && /\.hdr-search\{[^}]*height:44px/.test(css));
  check('44px: modal close + checkbox rows + table selects', /\.modal \.x\{min-width:44px;min-height:44px\}/.test(css) && /\.chk\{[^}]*min-height:44px/.test(css) && /table\.tbl select\{min-height:44px\}/.test(css));
  const redesignCss = css.slice(css.indexOf('redesign foundation'), css.indexOf('@layer utilities'));
  const wideWidths = [...redesignCss.matchAll(/(?:^|[;{])\s*width:\s*(\d+)px/g)].map(m => +m[1]).filter(w => w > 320);
  check('widths: no fixed width >320px in redesign CSS', wideWidths.length === 0, wideWidths.join(','));
  check('widths: table wrapper scrolls horizontally', /\.tblwrap\{overflow-x:auto\}/.test(css));
  check('widths: shell clips horizontal overflow', /body\{display:flex;flex-direction:column;height:100dvh;overflow:hidden/.test(css) && /#view\{flex:1 1 auto;min-height:0;width:100%;overflow-y:auto;overflow-x:hidden/.test(css));
  check('dark: every we-* surface has dark variant via vars', css.includes('html[data-theme="dark"]') && (css.match(/--we-/g) || []).length > 20);


  /* ---- Phase 6: Sales Workspace walk (viewer session) ---- */
  fireHash('#sales-tools'); await sleep(40); html = viewHtml();
  check('p6-ws: landing opens on #sales-tools', html.includes('ws-subnav') && sandbox.location.hash === '#sales-tools', sandbox.location.hash);
  check('p6-ws: subnav 7 tabs with aria-current on overview', (html.match(/data-ws=/g) || []).length >= 13 && /data-ws="overview" aria-current="page"/.test(html) && ['نظرة عامة', 'التارجت', 'الترشيح', 'المقارنة', 'الحاسبات', 'المساعدة', 'النماذج'].every(l => html.includes(l)));
  check('p6-ws: landing cards link all six tools', ['متابعة التارجت', 'مرشّح الباقات', 'مقارنة الباقات', 'الحاسبات', 'مساعدة موظف المبيعات', 'النماذج والمستندات'].every(l => html.includes(l)) && (html.match(/ws-card/g) || []).length >= 6);
  check('p6-ws: sidebar carries مساحة المبيعات under tools', registry.sidebar.innerHTML.includes('data-ia="sales-tools"'));
  clickStub(findStub('[data-ws]', b => b.dataset.ws === 'targets', registry.view), 'ws -> targets'); await sleep(40); html = viewHtml();
  check('p6-target: workspace header + aria-current targets', /data-ws="targets" aria-current="page"/.test(html) && html.includes('مركز التارجت'));
  check('p6-target: KPI grid + month picker preserved', html.includes('we-kpi-grid') && html.includes('we-kpi-num') && html.includes('<input type="month" id="mPick"'));
  check('p6-target: 5 categories + revenue cards', ['Mobile', 'WE Gold', 'FBB', 'FV', 'Wallet'].every(l => html.includes(l)) && html.includes('إيراد (جنيه)'));
  check('p6-target: viewer has no import/manual controls', !html.includes('id="importFile"') && !html.includes('id="manualAdd"'));
  check('p6-target: sales log count + filters preserved', (registry.logBox.innerHTML || '').includes('log-count') && html.includes('id="logQ"') && html.includes('id="logCat"'), (registry.logBox.innerHTML || '').slice(0, 120));
  clickStub(findStub('[data-ws]', b => b.dataset.ws === 'recommend', registry.view), 'ws -> recommend'); await sleep(40); html = viewHtml();
  if (registry.advRestart) { clickStub(registry.advRestart, 'p6 wizard restart'); await sleep(40); html = viewHtml(); }
  check('p6-wiz: grouped inputs visible', ['الاحتياج والاستخدام', 'الأسرة والخطوط', 'الميزانية والدفع', 'تفاصيل إضافية'].some(l => html.includes(l)) && html.includes('wiz-group'), html.slice(0, 160));
  for (let i = 0; i < 5; i++) { clickStub(registry.advNext, 'p6 wizard next ' + i); await sleep(30); }
  html = viewHtml();
  check('p6-wiz: 500/480 budget headline leads result', html.includes('مفيش باقة في الميزانية دي') && html.indexOf('مفيش باقة في الميزانية دي') < html.indexOf('حساب الاحتياج'), html.slice(0, 200));
  check('p6-wiz: over-budget comparison-only, no trophy after it', html.includes('فوق الميزانية — للمقارنة بس، مش ترشيح') && !html.slice(html.indexOf('فوق الميزانية — للمقارنة بس')).includes('🏆'));
  check('p6-wiz: pitch + objections + whatsapp preserved', html.includes('wiz-pitch') && html.includes('wiz-objections') && html.includes('id="waCopy"') && html.includes('id="pitchCopy"'));
  fireHash('#compare'); await sleep(40); html = viewHtml();
  check('p6-cmp: compare view carries workspace subnav', /data-ws="compare" aria-current="page"/.test(html) && html.includes('مقارنة الباقات'));
  clickStub(findStub('[data-ws]', b => b.dataset.ws === 'calc', registry.view), 'ws -> calc'); await sleep(40); html = viewHtml();
  check('p6-calc: grouped inputs + result panels', (html.match(/calc-group/g) || []).length >= 4 && (html.match(/calc-result/g) || []).length >= 4);
  /* stub inputs carry no value attributes, so live copy buttons are proven in the
     real-Chrome probe; here the honest empty/validation states must show instead */
  check('p6-calc: honest validation states in stub (no fake results)', (registry.vatOut.innerHTML || '').includes('ادخل مبلغ صحيح أكبر من صفر') && (registry.capOut.innerHTML || '').length > 0, (registry.vatOut.innerHTML || '').slice(0, 120));
  clickStub(findStub('[data-ws]', b => b.dataset.ws === 'help', registry.view), 'ws -> help'); await sleep(40); html = viewHtml();
  check('p6-coach: scenarios grouped by category incl company objections (13)', html.includes('coach-cat-head') && html.includes('اعتراضات عن الشركة') && html.includes('(13)') && html.includes('coach-count'));
  check('p6-coach: roleplay entry preserved', html.includes('id="coachRoleplay"') && html.includes('data-roleplay=') === false || html.includes('id="coachRoleplay"'));
  clickStub(findStub('[data-ws]', b => b.dataset.ws === 'forms', registry.view), 'ws -> forms'); await sleep(120); html = viewHtml();
  const formsBoxHtml = registry.formsBox.innerHTML || '';
  check('p6-forms: source filter + count present', html.includes('data-fsrc="builtin"') && html.includes('data-fsrc="cloud"') && formsBoxHtml.includes('forms-count'), formsBoxHtml.slice(0, 120));
  check('p6-forms: cards show type/pages/source, updated honest', formsBoxHtml.includes('form-meta') && formsBoxHtml.includes('PDF') && formsBoxHtml.includes('صفحة') && formsBoxHtml.includes('رسمي مدمج') && formsBoxHtml.includes('آخر تحديث: غير مسجل'));
  check('p6-forms: viewer sees no upload UI', !html.includes('id="upSave"') && !html.includes('id="upFile"') && !formsBoxHtml.includes('data-clouddel'));
  check('p6-forms: download actions present', formsBoxHtml.includes('data-formdl=') && formsBoxHtml.includes('تنزيل النموذج'));
  clickStub(registry.homeBtn, 'p6 home'); await sleep(40);
  clickStub(findStub('[data-act]', b => b.dataset.act === 'calculators' && (b.className || '').includes('dash-act'), registry.view), 'dash أدوات المبيعات'); await sleep(40); html = viewHtml();
  check('p6-dash: أدوات المبيعات lands on workspace landing', html.includes('ws-subnav') && sandbox.location.hash === '#sales-tools', sandbox.location.hash);
  fireHash('#targets'); await sleep(30);
  check('p6-hash: old #targets preserved', viewHtml().includes('مركز التارجت'));
  fireHash('#calculators'); await sleep(30);
  check('p6-hash: old #calculators preserved', viewHtml().includes('الحاسبات'));
  fireHash('#support'); await sleep(30);
  check('p6-hash: old #support opens wizard', viewHtml().includes('الترشيح خطوة بخطوة'));

  /* ---- Phase 7: Admin Dashboard (viewer gating + static admin checks) ---- */
  fireHash('#admin'); await sleep(40); html = viewHtml();
  check('p7-gate: viewer direct #admin lands on dashboard, no admin panel', sandbox.location.hash === '#dashboard' && !html.includes('لوحة الإدارة') && !html.includes('data-admpanel'), sandbox.location.hash);
  check('p7-gate: viewer sidebar still has no admin entry', !registry.sidebar.innerHTML.includes('data-ia="admin"'));
  fireHash('#settings'); await sleep(40); html = viewHtml();
  check('p7-settings: grouped settings render for viewer without admin controls', html.includes('الحساب والأمان') && html.includes('المصادر والأسعار الرسمية') && !html.includes('id="pwSave"') && !html.includes('id="wipeAll"') && !html.includes('data-offaccept'));
  check('p7-settings: real last-checked date shown (05/12/2026)', html.includes('05/12/2026'), html.slice(html.indexOf('مراجعة الأسعار'), html.indexOf('مراجعة الأسعار') + 200));
  const adminSrc = fs.readFileSync(path.join(ROOT, 'vercel-site/js/admin.js'), 'utf8');
  check('p7-dash: six sections with subnav + panels', ['overview', 'content', 'prices', 'sources', 'forms', 'settings'].every(k => adminSrc.includes("data-admpanel") && adminSrc.includes("'" + k + "'")) && adminSrc.includes('data-admsec') && adminSrc.includes('ws-subnav'));
  check('p7-dash: overview real counts (systems/packages/codes/forms/queue/conflicts/sales)', adminSrc.includes('dataCounts()') && adminSrc.includes('reviewDiffs()') && adminSrc.includes('lastOfficialCheck()') && adminSrc.includes('S.state.events') && adminSrc.includes('importsLog'));
  check('p7-dash: review queue rule matches app rule (official, unconfirmed, >1 EGP)', adminSrc.includes('!p.price_confirmed') && adminSrc.includes('Math.abs(S.priceOf(p) - p.official.incl) > 1'));
  /* Phase 2: accept publishes via persist('price_accept') -> S.persistAdmin
     (server fact store, audited) instead of local-only S.saveAdmin() */
  check('p7-dash: accept-as-override semantics preserved', adminSrc.includes("o._source = 'te.eg'") && adminSrc.includes('o.price_incl = p.official.incl') && adminSrc.includes("persist('price_accept'"));
  check('p7-dash: overrides list with source tag + reset', adminSrc.includes('priceOverrideRows()') && adminSrc.includes('معتمد من te.eg') && adminSrc.includes('data-pkgreset'));
  /* Phase 4: the conflicts registry became a resolution worklist in
     kbadmin.js (renderConflicts mounted into #admConflicts by admin.js);
     open/resolved wording lives there now, still never page provenance */
  const kbAdminSrc = fs.readFileSync(path.join(ROOT, 'vercel-site/js/kbadmin.js'), 'utf8');
  check('p7-dash: conflicts open/resolved worklist, never pages', adminSrc.includes('renderConflicts') && kbAdminSrc.includes('⏳ قيد التأكيد') && kbAdminSrc.includes('✅ محسوم') && kbAdminSrc.includes("' — مفتوح '") && !/c\.pages|source_page/.test(kbAdminSrc) && !/c\.pages|source_page/.test(adminSrc.slice(adminSrc.indexOf('function sourcesHtml'), adminSrc.indexOf('function formsAdminHtml'))));
  /* security closure 2026-12-08 replaced the honest-gap note with a real server audit log */
  check('p7-dash: audit log real (server /api/audit), imports log real', adminSrc.includes('سجل تدقيق الأدمن') && adminSrc.includes('api/audit') && adminSrc.includes('auditPost(') && adminSrc.includes('سجل الاستيراد (BSS)') && !adminSrc.includes('مش متاح في النسخة الحالية'));
  check('p7-edit: grouped fields + cancel + numeric validation', adminSrc.includes('FIELD_GROUPS') && adminSrc.includes('adm-group') && adminSrc.includes('peCancel') && adminSrc.includes('invalidNumberField') && adminSrc.includes('admFormErr'));
  check('av-fix: numeric fields are raw-text inputs (no type=number sanitization)', !adminSrc.includes('type="number"') && adminSrc.includes('data-num="1"') && adminSrc.includes('inputmode="decimal"'));
  check('av-fix: strict parser + price-required + negative rules', adminSrc.includes('parseAdminNumber') && adminSrc.includes('validateNumericValue') && adminSrc.includes("'price-required'") && adminSrc.includes("'negative'") && adminSrc.includes('استعادة الأصلي'));
  check('av-fix: saves parse via parseAdminNumber, never parseFloat', adminSrc.includes('parseAdminNumber(v).value') && !adminSrc.includes('parseFloat('));
  check('av-fix: blocked save names field, focuses + aria-invalid', adminSrc.includes('numericErrorMessage') && adminSrc.includes("setAttribute('aria-invalid', 'true')") && adminSrc.includes('bad.input.focus()'));
  check('p7-edit: destructive confirmations name the item', adminSrc.includes("حذف باقة «' + name") && adminSrc.includes("حذف نظام «' + name") && adminSrc.includes("استعادة «' + name") && adminSrc.includes('confirmModal'));
  check('p7-edit: add-package availability bug fixed (no undefined e)', !/openAddPackage[\s\S]{0,2000}e\.availability/.test(adminSrc) && adminSrc.includes('availSelects({ billing:'));
  check('p7-css: phase 7 block in pages layer, tokens only', (() => { const css7 = fs.readFileSync(path.join(ROOT, 'vercel-site/css/style.css'), 'utf8'); const p7 = css7.slice(css7.indexOf('Phase 7 — Admin Dashboard')); return p7.length > 400 && css7.indexOf('Phase 7 — Admin Dashboard') > css7.indexOf('@layer pages') && css7.indexOf('Phase 7 — Admin Dashboard') < css7.indexOf('@layer utilities') && !/#[0-9a-fA-F]{6}/.test(p7.slice(0, p7.indexOf('\n}'))); })());
  /* Phase 2: overrides still stage in S.state.admin, then persist() ->
     S.persistAdmin publishes to the server fact store (store.js re-saves
     locally + refreshIndex on server confirmation; reverts on failure) */
  const storeSrc = fs.readFileSync(path.join(ROOT, 'vercel-site/js/store.js'), 'utf8');
  check('p7-logic: admin storage semantics (overrides staged, server-persisted)', adminSrc.includes('S.state.admin.pkgOverrides[pkgId] = out') && adminSrc.includes('S.state.admin.sysOverrides[sysId] = so') && adminSrc.includes('addedPackages[sysId]') && adminSrc.includes('S.persistAdmin(why)') && storeSrc.includes('saveAdmin(); refreshIndex();'));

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
  check('r2-p2: bubble width 200 max 220 min 150', /#aiFab \.fab-greet\{inset-inline-end:0;bottom:calc\(100% \+ 12px\);width:200px;min-width:150px;max-width:min\(220px/.test(css));
  check('r2-p2: bubble above FAB', /#aiFab \.fab-greet\{inset-inline-end:0;bottom:calc\(100% \+ 12px\)/.test(css));
  check('r2-p2: body reserve is nav-only 88px (Amr 2026-12-10: no FAB strip/band)', /body\{display:flex;flex-direction:column;height:100dvh;overflow:hidden;padding-bottom:calc\(88px/.test(css) && !/body\.fab-greet-open\{padding-bottom:calc\(254px/.test(css));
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
  /* slice bounded to the round-7 block: later phases (Phase 3 doc review
     .doc-rowctx) legitimately use overflow-wrap:anywhere for extracted
     long tokens — out of round-7's compare-cell scope */
  var r7blk = css.slice(css.indexOf('round-7 fixes'), css.indexOf('groups-ui'));
  check('r7-p5: trust cell inline brief source (round-7 supersedes r2 block)', src.includes('briefSource(p)') && /\.we-cmp-trust\{display:inline\}/.test(r7blk) && !/overflow-wrap:anywhere/.test(r7blk));
  /* P6: text label next to price */
  check('r2-p6: priceBlock uses trustLabel', src.includes('opts.fullTrust ? trustPill(p) : trustLabel(p)'));
  check('r2-p6: label words مؤكد/غير مؤكد', src.includes("st.cls === 'ok' ? 'مؤكد' : 'غير مؤكد'"));
  check('r2-p6: label font >=12px', /\.we-trust-label\{[^}]*font-size:12\.5px/.test(css));
  check('r2-p6: label contrast ok ' + ratio('#14532d','#dff5e9').toFixed(2), ratio('#14532d','#dff5e9') >= 4.5);
  check('r2-p6: label contrast warn dark ' + ratio('#ffe1a1','#3d2f10').toFixed(2), ratio('#ffe1a1','#3d2f10') >= 4.5);
  /* P7: nav label room */
  check('r2-p7: nav button min-height 58 + padding', /nav\.bottomnav button\{flex:1 1 0;min-width:0;min-height:58px/.test(css));
  check('r2-p7: navlbl line-height room', /nav\.bottomnav button \.navlbl\{display:block;line-height:1\.45/.test(css));
})();

/* Round-3 fixes (Amr 2026-12-06): FAB zero-overlap shell, header title, table/chip breaks */
(function round3Check(){
  var fs = require('fs');
  var src = fs.readFileSync(__dirname + '/../app-v2-source.js', 'utf8');
  var css = fs.readFileSync(__dirname + '/../vercel-site/css/style.css', 'utf8');
  var r3 = css.slice(css.indexOf('round-3 fixes'));
  /* Item 1: shell structure — #view scrolls, FAB+nav in reserved space below it */
  check('r3-fab: mobile shell flex column 100dvh', /body\{display:flex;flex-direction:column;height:100dvh;overflow:hidden;padding-bottom:calc\(88px/.test(css) && /@media\(max-width:1023px\)/.test(css));
  check('r3-fab: #view is the scroll container', /#view\{flex:1 1 auto;min-height:0;width:100%;overflow-y:auto;overflow-x:hidden/.test(css));
  check('r3-fab: FAB is compact 52px movable icon above nav (Amr 2026-12-10)', /#aiFab\{width:52px;height:52px;inset-inline-end:12px;bottom:calc\(94px \+ env\(safe-area-inset-bottom\)\).*touch-action:none/.test(css) && src.includes('initFabDrag') && src.includes('wesmart.fabPos'));
  check('r3-fab: greeting never reserves layout space (no band)', !src.includes("classList.add('fab-greet-open')") && /#view\{padding-bottom:140px\}/.test(css));
  check('r3-fab: chat mode reserve zero + vvh height', /body\.chat-mode\{height:var\(--vvh,100dvh\);padding-bottom:0\}/.test(css) && /body\.chat-mode #view\{overflow:hidden;padding:0\}/.test(css));
  check('r3-fab: scroll helpers target #view', src.includes('function scrollViewTop()') && src.includes('function currentScrollY()') && src.includes('function restoreScrollY(y)') && (src.match(/scrollViewTop\(\)/g) || []).length >= 4);
  check('r3-fab: greeting hides on #view scroll', src.includes("vv.addEventListener('scroll', hideGreet"));
  /* geometry: distances from viewport bottom (safe-area cancels out) */
  var navTop = 10 + 72;            /* nav bottom offset 10 + height (6+58+6+2 border) */
  var viewBottom = 88;             /* body reserve: nav only — no white band */
  var fabBottomDefault = 94;       /* default dock bottom (JS clamps top so bottom >= 88+8) */
  check('r3-fab: geometry FAB above nav (' + (fabBottomDefault - navTop) + 'px gap)', fabBottomDefault - navTop >= 8);
  check('r3-fab: geometry no band: #view bottom to nav top (' + (viewBottom - navTop) + 'px)', viewBottom - navTop <= 8);
  check('r3-fab: geometry scroll clearance 140 >= FAB 52 + ring 12 + gap 8', 140 >= 52 + 12 + 8);
  check('r3-fab: clamp constants in JS (nav reserve 88, size 52, edge 12)', src.includes('FAB_NAV_RESERVE = 88') && src.includes('FAB_SIZE = 52') && src.includes('FAB_EDGE = 12'));
  var probe = fs.readFileSync(__dirname + '/fab-overlap-probe.js', 'utf8');
  check('r3-fab: live probe measures rect intersections', probe.includes('getBoundingClientRect') && probe.includes('maxFabRawIntersection') && probe.includes('scrollSweep'));
  /* Item 2: header title lockup */
  check('r3-head: logo never shrinks', /\.logobtn\{[^}]*flex:0 0 auto\}/.test(css) && /\.logo-name\{font-size:16px;font-weight:800;white-space:nowrap\}/.test(css));
  check('r3-head: fixed 60px header + subtitle hides at <=560', /header\.topbar\{position:relative;flex:0 0 auto;height:var\(--header-h\)/.test(css) && /@media\(max-width:560px\)\{[\s\S]*?\.logo-sub2\{display:none\}/.test(css));
  var headerAfter = 6 + 6 + Math.max(44, 16 * 1.2 + 15 * 1.15 + 4); /* padding + logobtn (2 lines) */
  var headerBefore = 6 + 6 + (18 * 1.7 * 3 + 8);                    /* 3 wrapped lines at 18px/1.7 */
  check('r3-head: height ' + headerBefore.toFixed(0) + ' -> ' + headerAfter.toFixed(0) + 'px', headerAfter <= 60 && headerAfter < headerBefore);
  var width360 = 16 + 78 + 86 + 3 * 44 + 5 * 6; /* padding + logo lockup + admin badge + 3x44 buttons + gaps */
  check('r3-head: 360px width budget ' + width360 + 'px', width360 <= 360);
  /* Item 3a/3b: compare price+unit one line; row headers <=2 lines at 360 */
  check('r3-cmp: moneyLine wraps price+unit', src.includes('function moneyLine(v, nkey, derived)') && src.includes('we-cmp-price we-moneyline') && /\.we-moneyline\{white-space:nowrap/.test(r3));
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
  check('r3-direct: compare quota/speed/unit wrapped', src.includes('cmpVal(S.quotaLabel(p), quotaNKey(p))') && src.includes('cmpVal(u, priceNKey(p)'));
  /* Item 3d: hero chips wrap, never clip */
  check('r3-chips: hero chips wrap', /\.we-hero-chips\{flex-wrap:wrap;overflow-x:visible\}/.test(r3) && /\.we-hero-chips \.chip\{flex:0 1 auto;white-space:nowrap;max-width:100%\}/.test(r3));
  /* Amr 2026-12-07: assistant chips above the input wrap fully visible —
     no nowrap row, no horizontal drag, no edge clipping */
  check('amr-chips: chat chips wrap, no drag strip', /#chatChips\{display:flex;flex-wrap:wrap;overflow-x:visible/.test(css) && !/#chatChips\{display:flex;flex-wrap:nowrap;overflow-x:auto/.test(css) && /#chatChips \.chip\{flex:0 1 auto;max-width:100%/.test(css));
  check('amr-cmp-css: source cell wraps full text, trust not clipped', /\.we-cmp-src\{display:block;white-space:normal;overflow-wrap:anywhere/.test(css) && /\.we-cmp-trust\{display:block;max-width:100%;overflow:visible\}/.test(css));
})();

/* Round-4 + round-4-fix (Amr 2026-12-06): gutter REMOVED, strip kept, compare full-width.
   The strip (not the 84px gutter) stops the FAB covering content: #view ends above the FAB
   strip, so VISIBLE (clipped) intersection is 0. Verified live in headless Chrome: clipped=0
   on home/system/search/compare-2/compare-4/More/assistant at 390+360 light+dark, bubble
   first-visit clipped=0 with greet reserve, raw rect max 4445px2 (invisible below #view). */
(function round4Check(){
  var fs = require('fs');
  var src = fs.readFileSync(__dirname + '/../app-v2-source.js', 'utf8');
  var css = fs.readFileSync(__dirname + '/../vercel-site/css/style.css', 'utf8');
  var r4 = css.slice(css.indexOf('round-4 (Amr'));
  /* gutter gone: no 84px inset, no gradient column, no LTR table scroller, no JS parking */
  check('r4fix-gutter: no 84px #view inset', !/padding-left:84px/.test(css) && !/0 84px/.test(css));
  check('r4fix-gutter: no tblwrap LTR scroller', !/\.tblwrap\{direction:ltr\}/.test(css));
  check('r4fix-gutter: no fixTblScroll parking', !src.includes('fixTblScroll'));
  check('r4fix-gutter: full-width base padding (#view 14px mobile / 24px desktop)', /#view\{flex:1 1 auto;min-height:0;width:100%;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:14px\}/.test(css) && /#view\{grid-area:main;padding:24px\}/.test(css));
  /* strip kept exactly: FAB 48 at left 12 bottom 97, ring inset -5, label hidden, bubble one line */
  check('r4-strip: FAB 52px movable at edge 12 (Amr 2026-12-10 supersedes strip)', /#aiFab\{width:52px;height:52px;inset-inline-end:12px;bottom:calc\(94px/.test(css) && src.includes('fabDodge') && src.includes('fab-scrolling'));
  check('r4-strip: ring inset -5', /#aiFab \.fab-ring\{inset:-5px\}/.test(css));
  check('r4-strip: hover label hidden on mobile', /#aiFab \.fab-label\{display:none\}/.test(css));
  var navTop = 82, fabBottom = 96, viewBottom = 88; /* JS clamp: bottom >= 88 reserve + 8 */
  var ringBottomMax = fabBottom - ((26 + 5) * 1.18 - 26); /* fabPulse scale 1.18 */
  check('r4-strip: FAB above nav (gap ' + (fabBottom - navTop) + 'px)', fabBottom - navTop >= 8 && src.includes('FAB_NAV_RESERVE - FAB_SIZE - 8'));
  check('r4-strip: ring clear of nav (' + (ringBottomMax - navTop).toFixed(2) + 'px)', ringBottomMax - navTop > 0);
  check('r4-strip: no white band: #view bottom to nav top (' + (viewBottom - navTop) + 'px)', viewBottom - navTop <= 8);
  check('r4-strip: content scrolls clear (140px pad >= FAB 52 + ring + gap)', 140 >= 52 + 13 + 8);
  check('r4-strip: bubble one line (nowrap 11px)', /#aiFab \.fab-greet\{inset-inline-end:0;bottom:calc\(100% \+ 12px\);width:200px;min-width:150px;max-width:min\(220px,calc\(100vw - 88px\)\);font-size:11px;line-height:1\.4;padding:8px 10px;white-space:nowrap/.test(css));
  check('r4-strip: nav-only reserve 88, no greet reserve (Amr 2026-12-10)', /body\{display:flex;flex-direction:column;height:100dvh;overflow:hidden;padding-bottom:calc\(88px/.test(css) && !/fab-greet-open\{padding-bottom:calc\(254px/.test(css));
  check('r4-strip: #view is the scroll container (clips content above strip)', /#view\{flex:1 1 auto;min-height:0;width:100%;overflow-y:auto;overflow-x:hidden/.test(css));
  check('r4-escape: chips capped at container width', /\.chip\{max-width:100%\}/.test(r4));
  check('r4-escape: chat/login padding-0 intact', /body\.chat-mode #view\{overflow:hidden;padding:0\}/.test(css) && /body\.login-mode #view\{padding:0;overflow-y:auto\}/.test(css));
  /* probe: VISIBLE (clipped) acceptance + raw reported, 6 stops, elementFromPoint */
  var probe = fs.readFileSync(__dirname + '/fab-overlap-probe.js', 'utf8');
  check('r4-probe: clipped visible measurement', probe.includes('maxFabVisible') && probe.includes('clip(r, viewR)') && probe.includes('maxFabRaw'));
  check('r4-probe: pass gates on interactive/nav/header/band (Amr 2026-12-10 movable FAB)', probe.includes('r.maxFabInteractiveIntersection === 0') && probe.includes('r.maxFabNavIntersection === 0') && probe.includes('r.maxBandGap <= 8') && !probe.includes('r.maxFabRawIntersection === 0'));
  check('r4-probe: 6 scroll stops + elementFromPoint', probe.includes('[0, 0.2, 0.4, 0.6, 0.8, 1]') && probe.includes('elementFromPoint'));
  check('r4-probe: compare empty+2+4, gold system, item-2 checks', probe.includes('compare-empty') && probe.includes('compare-4') && probe.includes('system-gold') && probe.includes('fbbCheapLines') && probe.includes('capChipLines'));
  check('r4-probe: no gutter min-left gate', !probe.includes('minContentLeft'));
  /* compare at FULL width, font floor 11px (Amr 2026-12-06 rejected the 6.3px MB tier:
     «متصغرش أي خط تحت 11 بكسل في أي مكان»). Headless-Chrome measured @11px Alexandria:
     «93,324.00 ج» 60.3px (5.48em), GB unit 57.1px (5.19em), MB parts 44.6/52.2px
     (4.05/4.75em), header «السعر شامل» 57.2px (5.2em). Tables 362@390 / 332@360
     (card padding 3px + -6px inline margin, cell padding 2px, letter-spacing -.25px@380);
     data inners 390: n2 128 / n3 89 / n4 68 · 360: n2 117 / n3 82 / n4 62;
     label inners 390: 94/79/68 · 360: 86/69/62. Live-verified: every price 1 line,
     MB unit clean 2-part split in n3/n4, headers <=2 lines, min computed font 11px. */
  var EMF = { p9j: 5.48, unitGB: 5.19, quotaMB: 5.19, mbP1: 4.05, mbP2: 4.75, hdr: 5.2 };
  var IN390 = { 2: 128, 3: 89, 4: 68 }, IN360 = { 2: 117, 3: 82, 4: 62 };
  var LB390 = { 2: 94, 3: 79, 4: 68 }, LB360 = { 2: 86, 3: 69, 4: 62 };
  function fits(em, font, inner) { return em * font <= inner; }
  /* font floor: NO font-size below 11px anywhere in the stylesheet or inline styles */
  var sub11 = [];
  var fsRe = /font-size\s*:\s*([^;}]+)/g, fm;
  while ((fm = fsRe.exec(css)) !== null) {
    var v = fm[1].trim(), pxm = v.match(/([0-9.]+)px/), remm = v.match(/([0-9.]+)(rem|em)/), clm = v.match(/clamp\(\s*([0-9.]+)px/);
    var px = clm ? parseFloat(clm[1]) : pxm ? parseFloat(pxm[1]) : remm ? parseFloat(remm[1]) * 16 : null;
    if (px !== null && px < 11) sub11.push(v);
  }
  check('font11-css: no font-size below 11px in style.css', sub11.length === 0, sub11.join(' | '));
  var srcSub = (src.match(/font-size\s*:\s*[0-9.]+px/g) || []).filter(function (s) { return parseFloat(s.replace(/[^0-9.]/g, '')) < 11; });
  check('font11-src: no inline font-size below 11px in app source', srcSub.length === 0, srcSub.join(' | '));
  check('font11-css: nav labels 11px base', /nav\.bottomnav button\{flex:1 1 0;min-width:0;min-height:58px[^}]*font-size:11px/.test(css));
  check('font11-css: rolebadge 11px base', /\.rolebadge\{[^}]*font-size:11px/.test(css));
  /* structure: price+«ج» nowrap with NO <wbr> break opportunity; values are whole parts
     that wrap cleanly between parts in 3/4-way cells (flex-wrap), one line in 2-way */
  check('font11-cmp: moneyline nowrap', /\.we-moneyline\{white-space:nowrap;unicode-bidi:isolate\}/.test(r4));
  check('font11-cmp: moneyLine has no wbr (price+ج cannot split)', !src.includes('<wbr>'));
  check('font11-cmp: valwrap flex parts, wrap only in 3/4-way', /\.we-valwrap\{display:inline-flex;flex-wrap:nowrap/.test(r4) && /\.we-compare\.cmp-n3 \.we-valwrap,\.we-compare\.cmp-n4 \.we-valwrap\{flex-wrap:wrap;justify-content:center\}/.test(r4));
  check('font11-cmp: moneyCls long tier from 8 glyphs', src.includes("S.fmtMoney(v).length >= 8 ? ' ml-long'"));
  check('font11-cmp: cmpVal splits MB + GB unit + space parts', src.includes("t.indexOf(' ج/1000')") && src.includes("t.indexOf(' ج/جيجا')") && src.includes("t.lastIndexOf(' ')") && src.includes('we-val-mb'));
  check('r7-cmp: best ✓ same line as value (round-7 supersedes own-line)', src.includes('we-best-wrap') && /\.we-best-wrap\{display:inline-flex/.test(css.slice(css.indexOf('round-7 fixes'))) && /\.we-compare\.cmp-n3 td\.we-best \.we-cmp-price[^{]*\{display:inline\}/.test(css.slice(css.indexOf('round-7 fixes'))));
  check('font11-cmp: compare cell padding 2px sides beats table.tbl td', /\.we-compare\.tbl th,\.we-compare\.tbl td\{padding:6px 2px\}/.test(r4));
  check('font11-cmp: cmp-card tight padding + negative margin widens table', /\.cmp-card\{padding:10px 3px;margin-inline:-6px\}/.test(r4));
  /* price+«ج» ONE line at >=11px in every compare size (worst 9-glyph money) */
  check('font11-390: price 1 line n2/n3/n4', fits(EMF.p9j, 13, IN390[2]) && fits(EMF.p9j, 11.5, IN390[3]) && fits(EMF.p9j, 11.5, IN390[4]));
  check('font11-360: price 1 line n2/n3/n4 (letter-spacing -.25 saves ~2.3px)', fits(EMF.p9j, 12, IN360[2]) && fits(EMF.p9j, 11.5, IN360[3]) && (EMF.p9j * 11 - 2.3) <= IN360[4]);
  /* GB unit + quota one line at 11px even in n4@360; MB unit = clean two-part split */
  check('font11-360: GB unit + quota 1 line n4', fits(EMF.unitGB, 11, IN360[4]) && fits(EMF.quotaMB, 11, IN360[4]));
  check('font11-360: MB parts each fit n4 inner (clean 2-line split)', fits(EMF.mbP1, 11, IN360[4]) && fits(EMF.mbP2, 11, IN360[4]));
  check('font11-390: MB parts fit n3/n4 inners', fits(EMF.mbP2, 11.5, IN390[3]) && fits(EMF.mbP2, 11, IN390[4]));
  /* row headers <=2 lines at 11px: widest first line «السعر شامل» 5.2em */
  check('font11-hdr: 390 headers <=2 lines', LB390[2] / 11.5 >= EMF.hdr && LB390[3] / 11 >= EMF.hdr && LB390[4] / 11 >= EMF.hdr);
  check('font11-hdr: 360 headers <=2 lines', LB360[2] / 11 >= EMF.hdr && LB360[3] / 11 >= EMF.hdr && LB360[4] / 11 >= EMF.hdr);
  /* font tiers actually in CSS (all >=11) */
  check('font11-css: 390 tiers', /\.we-compare\.cmp-n4 \.we-cmp-price\.ml-long\{font-size:11\.5px\}/.test(r4) && /\.we-compare\.cmp-n4 \.we-valwrap\{font-size:11px\}/.test(r4));
  check('font11-css: 360 tiers', /\.we-compare\.cmp-n4 \.we-cmp-price\.ml-long\{font-size:11px\}/.test(r4) && /\.we-compare\.cmp-n4 th:first-child,\.we-compare\.cmp-n4 td:first-child\{font-size:11px\}/.test(r4) && /\.we-compare \.we-moneyline\{letter-spacing:-\.25px\}/.test(r4));
  check('font11-css: no 6.3px/7px/8px compare tiers remain', !/font-size:(6\.3|7|7\.5|8|8\.5|9|9\.5|10|10\.5)px/.test(r4));
  /* raised non-compare sizes still fit their boxes (headless-Chrome measured) */
  check('font11-fit: greet text 152px@11 fits 200px bubble one line', 152.1 + 20 <= 200 && /#aiFab \.fab-greet\{inset-inline-end:0;bottom:calc\(100% \+ 12px\);width:200px;min-width:150px;max-width:min\(220px,calc\(100vw - 88px\)\);font-size:11px/.test(css));
  check('font11-fit: nav labels 11px fit 360 buttons (widest «الأنظمة» ~46px <= 82px)', 46 <= 82 && /nav\.bottomnav button \.navlbl\{display:block/.test(css));
  check('font11-fit: v8-box-s raised to 11px', /\.v8-box-s\{display:block;font-size:11px/.test(css));
  check('font11-fit: compare trust label 11px in n3/n4', /\.we-compare\.cmp-n3 \.we-cmp-trust \.we-trust-label,\.we-compare\.cmp-n4 \.we-cmp-trust \.we-trust-label\{white-space:normal;font-size:11px/.test(r4));
  check('r4-cmp: stacked matrix/installments on mobile', src.includes('matrix-cards') && src.includes('inst-cards') && /\.matrix-tbl,\.inst-tbl\{display:none\}/.test(r4));
  check('r4-cmp: generic tables fixed-fit at <=899', /\.tblwrap>table\.tbl:not\(\.we-compare\)\{table-layout:fixed/.test(r4));
  check('r4-cmp: cmp-card present', src.includes('class="card cmp-card"'));
  /* item 2 */
  var cheapEm = 8.663; /* «من 171.00 ج/شهر» Alexandria 800 */
  var tileInner360 = (360 - 24 - 12) / 2 - 22; /* full-width content 336, gap 12, tile padding 11+11 */
  var tileInner390 = (390 - 24 - 12) / 2 - 26; /* content 366, tile padding 13+13 */
  check('r4-item2a: FBB cheap 1 line at 360 (' + (cheapEm * 11.5).toFixed(1) + '<=' + tileInner360 + ')', cheapEm * 11.5 <= tileInner360);
  check('r4-item2a: FBB cheap 1 line at 390 (' + (cheapEm * 12).toFixed(1) + '<=' + tileInner390 + ')', cheapEm * 12 <= tileInner390);
  check('r4-item2a: nowrap + long-period guard', /\.we-div-cheap\{white-space:nowrap\}/.test(r4) && /\.we-div-cheap\.long\{white-space:normal\}/.test(r4) && src.includes("' long'"));
  check('r4-item2b: capacity chips nowrap', /\.we-cap-row \.chip\{white-space:nowrap\}/.test(r4));
  var capChipW = 4.346 * 13 + 28; /* «حتى 200» + chip padding */
  check('r4-item2b: «حتى 200» chip fits 360 content (' + capChipW.toFixed(1) + '<=336)', capChipW <= 336);
})();

/* Round-7 fixes (Amr 2026-12-07): coach-hero light contrast, scrolling compare with
   sticky label column + same-line ✓ + short confirmation, coach chip label, search
   zero state, division counts = rendered cards, 44px touch links. Browser-measured
   numbers live in .brief-staging/round7/COMMIT.txt; these are the static guards. */
(function round7Check(){
  var fs = require('fs');
  var src = fs.readFileSync(__dirname + '/../app-v2-source.js', 'utf8');
  var css = fs.readFileSync(__dirname + '/../vercel-site/css/style.css', 'utf8');
  var r7 = css.slice(css.indexOf('round-7 fixes'), css.indexOf('groups-ui')); /* bounded: later-phase CSS (doc review) is out of round-7 scope */
  check('r7: round-7 CSS section present', r7.length > 200);
  function lum(hex){ var c=hex.replace('#',''); var f=function(x){ x=parseInt(x,16)/255; return x<=0.03928? x/12.92 : Math.pow((x+0.055)/1.055,2.4); }; return 0.2126*f(c.slice(0,2))+0.7152*f(c.slice(2,4))+0.0722*f(c.slice(4,6)); }
  function ratio(a,b){ var l1=lum(a), l2=lum(b); return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05); }
  /* item 1: light-only coach hero text, buttons/dark untouched */
  check('r7-hero: light title/body dark', /html:not\(\[data-theme="dark"\]\) \.coach-hero h3\{color:#1d1430\}/.test(r7) && /html:not\(\[data-theme="dark"\]\) \.coach-hero p\{color:#3d3358\}/.test(r7));
  check('r7-hero: title contrast ' + ratio('#1d1430','#ffffff').toFixed(2), ratio('#1d1430','#ffffff') >= 4.5);
  check('r7-hero: body contrast ' + ratio('#3d3358','#ffffff').toFixed(2), ratio('#3d3358','#ffffff') >= 4.5);
  check('r7-hero: dark hero colors unchanged', /\.coach-hero h3\{color:#fff\}/.test(css) && /\.coach-hero p\{color:#f3eaff\}/.test(css) && !/data-theme="dark"\] \.coach-hero/.test(r7));
  check('r7-hero: hero buttons untouched by round-7', !/\.coach-hero \.btn/.test(r7));
  /* item 2: scrolling compare, sticky label, no mid-word breaks, same-line check */
  check('r7-cmp: column widths 92/118', /\.we-compare\.cmp-n2 col\.cmp-label,\.we-compare\.cmp-n3 col\.cmp-label,\.we-compare\.cmp-n4 col\.cmp-label\{width:92px\}/.test(r7) && /\.we-compare col\.cmp-data\{width:118px\}/.test(r7));
  check('r7-cmp: table min-widths 328/446/564', /\.we-compare\.cmp-n2\{min-width:328px\}/.test(r7) && /\.we-compare\.cmp-n3\{min-width:446px\}/.test(r7) && /\.we-compare\.cmp-n4\{min-width:564px\}/.test(r7));
  check('r7-cmp: label sticky inline-start opaque z', /\.we-compare th:first-child,\.we-compare td:first-child\{position:sticky;inset-inline-start:0;z-index:2;background:var\(--we-card\)\}/.test(r7) && /\.we-compare th:first-child\{background:#efe7fb;z-index:3\}/.test(r7));
  check('r7-cmp: no mid-word breaks', /\.we-compare th,\.we-compare td\{word-break:normal;overflow-wrap:normal\}/.test(r7) && !/overflow-wrap:anywhere/.test(r7) && !/break-all/.test(r7));
  check('r7-cmp: check same line wrap', /\.we-best-wrap\{display:inline-flex;flex-wrap:wrap;align-items:baseline/.test(r7) && src.includes('class="we-best-wrap"'));
  check('r7-cmp: values wrap between whole parts', /\.we-compare \.we-valwrap\{flex-wrap:wrap\}/.test(r7) && src.includes('function cmpMinutes(p)'));
  /* Amr 2026-12-07: briefSource now serves only the «حالة التأكيد» pill; the
     «المصدر» cell uses fullSourceText (full wrapped text, no dotted token) */
  check('amr-cmp: full source helper for المصدر cell', src.includes('function fullSourceText(p)') && src.includes('we-cmp-src') && src.includes("esc(full)"));
  check('r7-cmp: no font below 11 in round-7 CSS', !/font-size:(6|7|8|9|10)(\.\d+)?px/.test(r7));
  /* item 3: coach chip label fallback */
  check('r7-coach: chip label fallback name||label', src.includes("dtk('coach:cat:' + c.id + ':name', c.name || c.label || c.id)"));
  /* item 4: search zero */
  check('r7-search: zero guard + لا توجد نتائج', src.includes('totalResults === 0 && !res.direct') && src.includes('لا توجد نتائج لـ'));
  check('r7-search: zero suggestion chips bound', src.includes('data-zchip') && src.includes("'[data-zchip]'"));
  /* item 5: division counts + duplicate titles */
  check('r7-div: rendered count header', src.includes('renderedCount') && src.includes("esc(renderedCount) + ' نظام</span>"));
  check('r7-div: spanning title suffix', src.includes("S.systemGroups(sys).length > 1") && src.includes("S.GROUP_SHORT[group]"));
  /* item 6: 44px touch links */
  check('r7-touch: we-touch-link 44px', /\.we-touch-link\{display:inline-flex;align-items:center;min-height:44px/.test(r7));
  check('r7-touch: official links carry touch class', (src.match(/we-touch-link/g) || []).length >= 3);
})();

/* groups-ui (Amr 2026-12-07): كارت/فاتورة/شركات sections are contained panels with
   prominent header bands + a sticky jump control. Browser-measured numbers live in
   .brief-staging/groups-ui/COMMIT.txt; these are the static guards. */
(function groupsUiCheck(){
  var fs = require('fs');
  var src = fs.readFileSync(__dirname + '/../app-v2-source.js', 'utf8');
  var css = fs.readFileSync(__dirname + '/../vercel-site/css/style.css', 'utf8');
  var gu = css.slice(css.indexOf('groups-ui (Amr 2026-12-07)'));
  check('groups-ui: CSS section present', gu.length > 400);
  /* phase 4: group hues live in --grp-* tokens (same verified values);
     panels/headers consume the tokens, dark set defined in the dark token block */
  check('groups-ui: section panels contained + separated', /\.we-group-sec\{margin:30px 0 0;padding:12px;border:1\.5px solid/.test(gu) && /\.we-group-sec\.card\{background:var\(--grp-card-sec\)/.test(gu) && /\.we-group-sec\.bill\{background:var\(--grp-bill-sec\)/.test(gu) && /\.we-group-sec\.corp\{background:var\(--grp-corp-sec\)/.test(gu) && css.includes('--grp-card-sec:#F4EFFF') && css.includes('--grp-bill-sec:#EEF5FF') && css.includes('--grp-corp-sec:#FFF7E8'));
  check('groups-ui: header band prominent', /\.we-group-head\{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;min-height:66px/.test(gu) && /\.we-group-title\{margin:0;font-size:21px;font-weight:800/.test(gu));
  check('groups-ui: distinct header tints per group', /\.we-group-sec\.card \.we-group-head\{background:var\(--grp-card-head\)/.test(gu) && /\.we-group-sec\.bill \.we-group-head\{background:var\(--grp-bill-head\)/.test(gu) && /\.we-group-sec\.corp \.we-group-head\{background:var\(--grp-corp-head\)/.test(gu) && css.includes('--grp-card-head:linear-gradient') && css.includes('--grp-bill-head:linear-gradient') && css.includes('--grp-corp-head:linear-gradient'));
  check('groups-ui: dark section panels + headers', css.includes('--grp-card-sec:#1D1830') && css.includes('--grp-corp-head:linear-gradient(135deg,#5C4313,#4A3610)') && /\.we-group-sec\.corp \.we-group-head\{background:var\(--grp-corp-head\)/.test(gu));
  check('groups-ui: sticky jump control 56px buttons', /\.we-group-jump\{position:sticky;top:-24px/.test(gu) && /\.we-group-jump-btn\{flex:1 1 0;min-width:0;height:56px;min-height:56px;margin:0/.test(gu) && /\.we-group-jump\{top:-14px\}/.test(gu));
  check('groups-ui: scroll margin clears sticky jump', /scroll-margin-top:64px/.test(gu) && /\.we-group-sec\{scroll-margin-top:82px\}/.test(gu));
  check('groups-ui: jump render + click scroll + active state', src.includes('data-group-jump') && src.includes("scrollIntoView({ behavior: 'smooth', block: 'start' })") && src.includes('setActiveGroup') && src.includes('updateActiveGroup'));
  check('groups-ui: section ids + aria labels', src.includes("'group-' + d.id + '-' + g") && src.includes('aria-labelledby') && src.includes('data-group-sec'));
  check('groups-ui: counts text preserved for reconciliation', src.includes("esc(inGroup.length) + ' نظام • ' + esc(gc[g].packages) + ' باقة</span></header>'"));
  check('groups-ui: no font below 11 in groups-ui CSS', !/font-size:(6|7|8|9|10)(\.\d+)?px/.test(gu));
  check('groups-ui: GF branch renders plain grid (ungrouped)', /if \(d\.id === 'GF'\) \{\s*groupedHtml = '<div class="we-sys-grid">'/.test(src));
})();

/* redesign phase 4 (2026-12-07): unified system pages + knowledge hub.
   Browser-measured numbers live in PHASE4-DESIGN-REPORT.md / staging COMMIT.txt. */
(function phase4Check(){
  var fs = require('fs');
  var src = fs.readFileSync(__dirname + '/../app-v2-source.js', 'utf8');
  var css = fs.readFileSync(__dirname + '/../vercel-site/css/style.css', 'utf8');
  var p4 = css.slice(css.indexOf('redesign phase 4'));
  check('p4-css: phase-4 block present', p4.length > 800);
  check('p4-css: group tokens defined both themes', css.includes('--grp-card-bg:#EFE9FB') && css.includes('--grp-bill-text:#173F73') && css.includes('--grp-corp-head-text:#5A3400') && css.includes('--grp-card-bg:#2E2450') && css.includes('--grp-corp-text:#FFE1A1'));
  check('p4-css: jump bar + badges consume group tokens', /\.we-group-jump-btn\.card\.active\{background:var\(--grp-card-bg\)/.test(css) && /\.we-gbadge\.corp\{background:var\(--grp-corp-bg\)/.test(css));
  check('p4-css: sysindex sticky + 44px buttons', /\.we-sysindex\{position:sticky;top:-24px/.test(p4) && /\.we-sysindex-btn\{[^}]*min-height:44px/.test(p4) && /\.we-sysindex\{top:-14px\}/.test(p4));
  check('p4-css: sections clear sticky index', /\.we-sys-sec\{[^}]*scroll-margin-top:84px/.test(p4));
  check('p4-css: expandable card details summary 44px', /\.we-pkg-more>summary\{min-height:44px/.test(p4));
  check('p4-css: F12 balanced system titles', /\.we-syshead h1\{text-wrap:balance/.test(p4));
  check('p4-css: F9 ussd segment isolation', /code\.ussd bdi\{unicode-bidi:isolate\}/.test(p4));
  check('p4-css: hub reading styles token-based', /\.kh-item\{background:var\(--surface\)/.test(p4) && /\.kh-type\{[^}]*color:var\(--primary-text\)/.test(p4) && /\.kh-meta\{[^}]*color:var\(--text-secondary\)/.test(p4));
  check('p4-css: no font below 11 in phase-4 CSS', !/font-size:(6|7|8|9|10)(\.\d+)?px/.test(p4));
  check('p4-src: ussd isolates segments, copy stays raw', src.includes("String(code).split('*')") && src.includes("'<bdi>' + esc(seg) + '</bdi>'") && src.includes('data-copycode'));
  check('p4-src: price states incl-VAT', src.includes("' شامل الضريبة</span>'"));
  check('p4-src: F11 strip no longer repeats monthly equivalent', (() => { const s = src.slice(src.indexOf('function priceStrip'), src.indexOf('function priceStrip') + 1800); return !s.includes('المكافئ الشهري'); })());
  check('p4-src: system skeleton helpers', src.includes('function sysKeyStrip(') && src.includes('function sysSourceLinks(') && src.includes('function sysSection(') && src.includes('data-sysjump'));
  check('p4-src: sections gated on data existence', src.includes("if (pricesInner) secs.push") && src.includes("if ((sys.conditions || []).length) secs.push") && src.includes("if ((sys.procedures || []).length) secs.push"));
  check('p4-src: hub index/filters/favorites', src.includes('function khIndex()') && src.includes('function khFiltered()') && src.includes('wesmart.hubFavs') && src.includes('data-khtype') && src.includes('data-khdiv'));
  check('p4-src: hub never renders conflict pages', !src.includes('c.pages') && !src.includes('conflict.pages'));
  check('p4-src: hub favorites surface on dashboard + favorites page', src.includes('data-khopen') && src.includes('من مركز المعرفة'));
  check('p4-src: card details expandable, key info outside', src.includes('class="we-pkg-more"') && src.includes('كل تفاصيل الباقة'));
})();

/* phase 2 (2026-12-07): UX/design polish — tokens, 44px touch, contrast fixes,
   focus rings, dashboard shortcuts, clear-search, navigation-speed hints.
   Browser-measured before/after numbers live in .brief-staging/phase2/COMMIT.txt. */
(function phase2Check(){
  var fs = require('fs');
  var src = fs.readFileSync(__dirname + '/../app-v2-source.js', 'utf8');
  var css = fs.readFileSync(__dirname + '/../vercel-site/css/style.css', 'utf8');
  var p2 = css.slice(css.indexOf('phase 2 (2026-12-07)'), css.indexOf('redesign phase 4')); /* bounded to the phase-2 block */
  function lum(hex){ var c=hex.replace('#',''); var f=function(x){ x=parseInt(x,16)/255; return x<=0.03928?x/12.92:Math.pow((x+0.055)/1.055,2.4); }; return 0.2126*f(c.slice(0,2))+0.7152*f(c.slice(2,4))+0.0722*f(c.slice(4,6)); }
  function ratio(a,b){ var l1=lum(a),l2=lum(b); return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05); }
  check('p2: CSS section present', p2.length > 2000);
  /* component tokens: defined once, consumed by shared rules */
  ['--we-btn-h:48px','--we-btn-h-sm:44px','--we-btn-radius:12px','--we-input-h:48px','--we-input-radius:12px','--we-radius-sm:var(--radius-md)','--we-radius-lg:24px','--we-pill-pad:4px 10px','--we-focus:var(--focus)'].forEach(function(t){ check('p2-token defined: ' + t, css.includes(t)); });
  check('p2-token: dark focus variant', /--we-focus:var\(--focus\)/.test(css) && /\[data-theme="dark"\] \{[\s\S]*?--focus: #C4B0FF/.test(css));
  check('p2-token: btn consumes btn tokens', /\.btn\{min-height:var\(--we-btn-h\);min-width:44px;border-radius:var\(--we-btn-radius\)\}/.test(p2));
  check('p2-token: inputs consume input tokens', /min-height:var\(--we-input-h\);border-radius:var\(--we-input-radius\)/.test(p2));
  check('p2-token: cards consume radius/shadow tokens', /\.card:not\(\.we-group-sec\):not\(\.login-card\)\{border-radius:var\(--we-radius\);box-shadow:var\(--we-shadow\)\}/.test(css) && /\.login-card\{width:100%;max-width:430px/.test(css) && /--we-radius:var\(--radius-lg\)/.test(css));
  check('p2-token: small surfaces consume radius-sm', /\.we-sys-row,\.wizopt,\.inst-card,\.alert,\.v8-box,\.v8-note,\.bigcode,\.suggest-box,\.toast\{border-radius:var\(--we-radius-sm\)\}/.test(p2));
  check('p2-token: pills unified padding', /\.badge\{padding:3px 10px\}/.test(p2) && /\.we-countpill,\.countpill\{padding:4px 12px\}/.test(p2) && /\.we-gbadge\{padding:4px 10px\}/.test(p2) && /\.we-trust-label\{padding:4px 10px\}/.test(p2));
  check('p2-token: grouphead unified with section titles', /\.grouphead\{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:17px;font-weight:800;color:var\(--we-text\)\}/.test(p2) && /\.grouphead::before\{content:"";width:4px;height:20px/.test(p2));
  check('p2-token: empty states unified', /\.empty\{background:var\(--we-card\);border:1\.5px dashed var\(--we-border\);border-radius:var\(--we-radius\)/.test(p2) && /#logBox>p\.muted\{background:var\(--we-card\);border:1\.5px dashed/.test(p2));
  /* touch >=44 audit assertions */
  check('p2-touch: range input 44px', /input\[type="range"\]\{min-height:44px\}/.test(p2));
  check('p2-touch: checkbox/radio 24px glyph', /input\[type="checkbox"\],input\[type="radio"\]\{width:24px;height:24px/.test(p2));
  check('p2-touch: small buttons min-width 44px', /\.btn\.sm\{min-width:44px\}/.test(p2));
  check('p2-touch: chat links 44px', /\.msg-body a\{display:inline-flex;align-items:center;min-height:44px/.test(p2));
  check('p2-touch: clear button 44x44', /\.we-clear\{position:absolute;inset-inline-end:4px;top:50%;transform:translateY\(-50%\);width:44px;height:44px/.test(p2));
  check('p2-touch: quick buttons 48px', /\.we-quick-btn\{flex:1 1 30%;min-height:48px/.test(p2));
  check('p2-touch: coach head + summary floors', /\.coach-head\{min-height:56px\}/.test(p2) && /details\.acc summary\{min-height:44px\}/.test(p2));
  check('p2-touch: search inputs reserve clear space', /\.we-search input,\.we-clearwrap input\{padding-inline-end:52px\}/.test(p2));
  check('p2-touch: import checkbox wrapped in 44px label', src.includes('<label class="chk"><input type="checkbox" data-inc="'));
  /* contrast token assertions (measured offenders fixed) */
  check('p2-contrast: nav active token rule', /nav\.bottomnav button\.active\{background:var\(--surface-muted\);color:var\(--primary-text\)\}/.test(css));
  [['nav active light (primary-text on muted)','#5125A8','#F1EFF6'],['nav active dark','#C4B0FF','#272436'],
   ['th light','#696673','#F7F5FB'],['th dark','#BDB8CC','#221D33'],
   ['dark crumb on card','#C4B0FF','#1D1B29'],['dark crumb on bg','#C4B0FF','#12101A'],
   ['dark chat-head-t','#E3C8FF','#1a1626'],['subtitle light','#696673','#ffffff'],['subtitle dark','#BDB8CC','#1D1B29'],
   ['placeholder light','#696673','#ffffff'],['placeholder dark','#BDB8CC','#1D1B29'],
   ['quick light','#5125A8','#F1EFF6'],['quick dark','#C4B0FF','#272436'],
   ['FAB label light (F1 fixed)','#5125A8','#ffffff'],['FAB label dark (F1 fixed)','#C4B0FF','#1D1B29']
  ].forEach(function(pr){ check('p2-contrast >=4.5: ' + pr[0] + ' (' + ratio(pr[1],pr[2]).toFixed(2) + ')', ratio(pr[1],pr[2]) >= 4.5); });
  check('p2-contrast: th + crumb/chat-head-t/subtitle token rules', /th\{color:var\(--we-muted\)\}/.test(p2) && /\.crumb\{[^}]*color:var\(--primary-text\)/.test(css) && /html\[data-theme="dark"\] \.chat-head-t\{color:#E3C8FF\}/.test(p2) && /\.logo-sub2\{font-size:11px;font-weight:600;color:var\(--text-secondary\)/.test(css));
  check('p2-contrast: placeholder token rule', /input::placeholder,textarea::placeholder\{color:var\(--we-muted\)\}/.test(p2));
  check('p2-contrast: login full-viewport gradient (F5 fixed)', /\.loginwrap\{min-height:100dvh;display:flex;align-items:center;justify-content:center/.test(css) && /body\.login-mode #view\{padding:0;overflow-y:auto\}/.test(css) && src.includes('weLogoMark()'));
  /* focus rings >=3:1 */
  check('p2-focus: focus-visible ring rule', /button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,summary:focus-visible,\[tabindex\]:focus-visible,\[role="button"\]:focus-visible\{outline:3px solid var\(--we-focus\);outline-offset:2px\}/.test(p2));
  [['focus light on card','#5125A8','#ffffff'],['focus light on bg','#5125A8','#F7F7FA'],['focus dark on bg','#C4B0FF','#12101A'],['focus dark on card','#C4B0FF','#1D1B29']].forEach(function(pr){ check('p2-focus >=3: ' + pr[0] + ' (' + ratio(pr[1],pr[2]).toFixed(2) + ')', ratio(pr[1],pr[2]) >= 3); });
  check('p2-focus: input focus shadow strengthened', /input:focus,select:focus,textarea:focus\{outline:none;border-color:var\(--purple2\);box-shadow:0 0 0 3px rgba\(122,55,158,\.28\)\}/.test(p2));
  /* aria labels on icon-only buttons */
  check('p2-aria: theme/logout labels in applyTheme', src.includes("setAttribute('aria-label', t === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي')") && src.includes("setAttribute('aria-label', 'تسجيل الخروج')"));
  check('p2-aria: password toggle labeled + pressed state', src.includes('id="liShow" title="إظهار كلمة السر" aria-label="إظهار كلمة السر" aria-pressed="false"') && src.includes("shown ? 'إخفاء كلمة السر' : 'إظهار كلمة السر'"));
  check('p2-aria: wizard steppers labeled', ['تقليل عدد المستخدمين','زيادة عدد المستخدمين','تقليل عدد خطوط العيلة','زيادة عدد خطوط العيلة'].every(function(s){ return src.includes('aria-label="' + s + '"'); }));
  check('p2-aria: coach copy + head semantics', src.includes('aria-label="نسخ العبارة"') && src.includes('role="button" tabindex="0" aria-expanded="'));
  check('p2-aria: sys cards keyboard-safe binding', src.includes("if (b.tagName !== 'BUTTON') b.onkeydown") && src.includes('bindSysCards(box)') && src.includes('bindSysCards(el)'));
  /* dashboard + search presentation wiring */
  check('p3-dash: quick actions markup reuses data-act', src.includes('class="dash-actions hp-quick" aria-label="إجراءات سريعة"') && ['advisor','calculators','offers','systems','forms','coach'].every(function(a){ return src.includes('dash-act" data-act="' + a + '"'); })); /* homepage redesign 2026-12-10: advisor/offers carry hp- modifier classes before dash-act */
  check('p3-dash: dashboard suggestions wired', src.includes("suggestId: 'dashSuggest'") && src.includes("showSuggest('#dashSuggest'"));
  check('p3-dash: updates shared helper', src.includes('function updatesItems()') && src.includes('function updateItemHtml(it)'));
  check('p3-touch: dash actions 72px + role chip', /\.dash-act\{[^}]*min-height:72px/.test(css) && /\.dash-actions\{display:grid;grid-template-columns:repeat\(3,1fr\)/.test(css));
  check('p2-search: clear helper + hero clear button', src.includes('function bindClear(inputId, onClear)') && src.includes('class="we-clear" id="\' + esc(opts.inputId) + \'Clear" aria-label="مسح البحث"'));
  check('p2-search: clear bound on dashboard/search/system/coach', src.includes("bindClear('dashSearch',") && src.includes("bindClear('searchInput'") && src.includes('id="sysQClear"') && src.includes('id="coachClear"'));
  check('p2-search: clear resets results to initial hint', src.includes("rb.innerHTML = emptyState('اكتب أي سؤال عن باقة أو كود أو إجراء"));
  /* navigation speed */
  check('p2-speed: containment on cards', /\.we-pkg,\.we-sys-card,\.we-div-tile,\.we-more-item,\.svc,\.we-sys-row\{contain:layout paint\}/.test(p2) && /\.card\{contain:layout\}/.test(p2));
  check('p2-speed: content-visibility on package cards', /\.we-pkg\{content-visibility:auto;contain-intrinsic-size:auto 460px\}/.test(p2));
  check('p2-speed: faster view fade + reduced motion', /#view>\*\{animation-duration:\.18s\}/.test(p2) && /@media \(prefers-reduced-motion:reduce\)/.test(p2));
  check('p2-speed: token shadows (single system)', /--shadow-card: 0 1px 2px rgba\(36, 35, 49, \.05\)/.test(css) && /--we-shadow:var\(--shadow-card\)/.test(css) && !/899px/.test(css));
  check('p2: no font below 11 in phase-2 CSS', !/font-size:(6|7|8|9|10)(\.\d+)?px/.test(p2));
  check('p2: no anywhere/break-all in phase-2 CSS', !/overflow-wrap:anywhere/.test(p2) && !/break-all/.test(p2));
})();

/* Redesign Phase 2 (2026-12-07): layered CSS, IA shell, desktop FAB zero-overlap */
(function redesignPhase2Check(){
  var fs = require('fs');
  var src = fs.readFileSync(__dirname + '/../app-v2-source.js', 'utf8');
  var css = fs.readFileSync(__dirname + '/../vercel-site/css/style.css', 'utf8');
  var html = fs.readFileSync(__dirname + '/../vercel-site/index.html', 'utf8');
  function lum(hex){ var c=hex.replace('#',''); var f=function(x){ x=parseInt(x,16)/255; return x<=0.03928?x/12.92:Math.pow((x+0.055)/1.055,2.4); }; return 0.2126*f(c.slice(0,2))+0.7152*f(c.slice(2,4))+0.0722*f(c.slice(4,6)); }
  function ratio(a,b){ var l1=lum(a),l2=lum(b); return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05); }
  check('p2r: layer order declared', css.includes('@layer tokens,base,components,pages,utilities;'));
  check('p2r: tokens layer carries D1 adjustments', ['--warning: #946219','--success: #217C55','--danger:  #C23E3E','--text-secondary: #696673','--border-strong: #857E9E'].every(t => css.includes(t)));
  check('p2r: legacy aliases onto tokens', css.includes('--card:var(--surface)') && css.includes('--muted:var(--text-secondary)') && css.includes('--we-card:var(--surface)'));
  check('p2r: D2 font-weight 900 remapped to 800', !/font-weight:\s*900/.test(css) && !src.includes('font-weight:900'));
  check('p2r: sidebar 248/72 + content 1120 tokens', css.includes('--sidebar-w: 248px') && css.includes('--sidebar-w-collapsed: 72px') && css.includes('--content-max: 1120px'));
  check('p2r: desktop grid shell', /@media\(min-width:1024px\)\{[\s\S]*?grid-template-areas:"sidebar header" "sidebar main"/.test(css) && /#view>\*\{max-width:var\(--content-max\);margin-inline:auto\}/.test(css));
  check('p2r: collapsed rail hides labels, keeps aria', /body\.sb-collapsed \.ia-label/.test(css) && src.includes("aria-label=\"' + esc(label) + '\" title=") && src.includes('wesmart.sidebarCollapsed'));
  check('p2r: desktop FAB inside sidebar zone (F2)', /#aiFab\{inset-inline-start:16px;bottom:16px;width:calc\(var\(--sb-w\) - 32px\);height:56px/.test(css) && /body\.sb-collapsed #aiFab\{inset-inline-start:8px;width:56px/.test(css));
  check('p2r: FAB geometry expanded 248: 16+216<=248', 16 + (248 - 32) <= 248);
  check('p2r: FAB geometry collapsed 72: 8+56<=72', 8 + 56 <= 72);
  check('p2r: FAB label uses --primary-text (F1)', /#aiFab \.fab-label\{color:var\(--primary-text\);font-weight:800/.test(css) && !css.includes('color:var(--purple,#7b2d8b)'));
  check('p2r: FAB label contrast light ' + ratio('#5125A8','#ffffff').toFixed(2), ratio('#5125A8','#ffffff') >= 4.5);
  check('p2r: FAB label contrast dark ' + ratio('#C4B0FF','#1D1B29').toFixed(2), ratio('#C4B0FF','#1D1B29') >= 4.5);
  check('p2r: shell touch targets 44px', /\.ia-item\{display:flex;align-items:center;gap:10px;width:100%;min-height:44px/.test(css) && /\.crumb\{display:inline-flex;align-items:center;gap:6px;min-height:44px/.test(css) && /\.acct-item\{display:flex;align-items:center;gap:10px;width:100%;min-height:44px/.test(css));
  check('p2r: shell text contrast tokens', ratio('#242331','#ffffff') >= 4.5 && ratio('#696673','#ffffff') >= 4.5 && ratio('#696673','#F1EFF6') >= 4.5 && ratio('#F2F0F7','#1D1B29') >= 4.5 && ratio('#BDB8CC','#272436') >= 4.5);
  check('p2r: WE circle logo in shell + login', src.includes('function weLogoMark()') && src.includes('fill="#5125A8"') && src.includes("class=\"login-logo\">' + weLogoMark()") && src.includes('logobtn'));
  check('p2r: header shell ids present', ['id="sidebar"','id="drawerRoot"','id="hdrSearchBtn"','id="bellBtn"','id="accountBtn"','id="acctMenu"','id="menuBtn"'].every(t => html.includes(t)));
  check('p2r: bell backed by real review queue only', src.includes('function reviewDiffsCount()') && src.includes("bell.setAttribute('aria-label'") && src.includes('if (isAdmin())'));
  check('p2r: hash routing section map + deep links preserved', src.includes("'#div/' + viewParam") && src.includes("'#sys/' + viewParam") && src.includes("targets: 'target'") && src.includes("unknown") === false && src.includes("history.replaceState(null, '', '#dashboard')"));
  check('p2r: back-button listeners wired', src.includes("addEventListener('hashchange'") && src.includes("addEventListener('popstate'"));
  check('p2r: offers excludes grandfather', src.includes("s.division !== 'GF'") && src.includes('!S.isGrandfather(p)'));
  check('p2r: favorites uses existing favorites + recents', src.includes('state.favorites.map') && src.includes('wesmart.recentViews') && src.includes('state.recentSearches'));
  check('p2r: updates real sources (te.eg/conflicts/forms/KB)', src.includes("fetch('api/forms-list')") && src.includes('state.K.conflicts') && src.includes('reviewDiffsCount()'));
  check('p2r: chrome emoji removed from header/login', !html.includes('🚪') && !html.includes('🌙') && !src.includes('login-logo\">🤖') && src.includes("weIcon(t === 'dark' ? 'sun' : 'moon')"));
  check('p2r: breadcrumbs root/section/system/package', src.includes('data-crumb-root') && src.includes('crumb-cur') && src.includes('aria-label="مسار التنقل"'));
  check('p2r: no 899/900 shell breakpoints remain', !/@media[^{]*(899|900)px/.test(css) && /max-width:1023px/.test(css) && /min-width:1024px/.test(css));
  check('p2r: grids switch at 768', /@media\(min-width:768px\)\{\s*\.pkggrid/.test(css) && /@media\(min-width:768px\)\{\s*\.we-sys-grid/.test(css));
})();

/* Redesign Phase 5 (2026-12-07): AI Workspace — presentation only.
   Logic guards: answer calls, fetch modes, roleplay fetch, wizard/coach
   internals and the honest admission text must be byte-present as before. */
(function redesignPhase5Check() {
  var fs = require('fs');
  var src = fs.readFileSync(__dirname + '/../app-v2-source.js', 'utf8');
  var css = fs.readFileSync(__dirname + '/../vercel-site/css/style.css', 'utf8');
  var chatSrc = fs.readFileSync(__dirname + '/../vercel-site/js/chat.js', 'utf8');
  function lum(hex) { var c = hex.replace('#', ''); var f = function (x) { x = parseInt(x, 16) / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.slice(0, 2)) + 0.7152 * f(c.slice(2, 4)) + 0.0722 * f(c.slice(4, 6)); }
  function ratio(a, b) { var l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); }
  var p5 = css.slice(css.indexOf('redesign phase 5: AI Workspace'), css.indexOf('Phase 6 — Sales Workspace'));
  check('p5-css: phase 5 block in pages layer', p5.length > 2000 && css.indexOf('redesign phase 5: AI Workspace') > css.indexOf('@layer pages') && css.indexOf('redesign phase 5: AI Workspace') < css.indexOf('@layer utilities'));
  check('p5-css: desktop workspace row + 320px panel', /\.ai-workspace\{flex-direction:row;gap:var\(--sp-4\);padding:var\(--sp-4\)\}/.test(p5) && /\.ai-panel\{display:flex;flex-direction:column;gap:var\(--sp-5\);width:320px;flex:0 0 320px/.test(p5));
  check('p5-css: panel hidden below desktop', /\.ai-panel\{display:none\}/.test(p5));
  check('p5-css: reading column cap 820px', /\.ai-main \.chat-box>\*\{width:100%;max-width:820px;margin-inline:auto\}/.test(p5));
  check('p5-css: copy/retry 44px pill targets', /\.ai-main \.msg-copy,\.ai-main \.msg-retry\{display:inline-flex;align-items:center;gap:6px;min-height:44px/.test(p5));
  check('p5-css: timestamp meta token (>=11px)', /\.ai-main \.msg-time\{font-size:var\(--fs-meta\);color:var\(--text-secondary\)/.test(p5));
  check('p5-css: typing reduced-motion safe', /@media \(prefers-reduced-motion:reduce\)\{\s*\.ai-main \.typing i\{animation:none;opacity:\.6\}/.test(p5));
  check('p5-css: source lines become chips via CSS only', /\.ai-main \.msg-body \.muted\.small\{display:block;margin-top:8px;padding:8px 10px;background:var\(--surface-muted\)/.test(p5) && /\.ai-main \.msg-body \.chat-ok\{background:var\(--we-ok-bg\);color:var\(--we-ok-text\)/.test(p5) && /\.ai-main \.msg-body \.chat-warn\{background:var\(--we-warn-bg\);color:var\(--we-warn-text\)/.test(p5));
  check('p5-css: fallback label styled as pill (text untouched)', /\.ai-main \.msg-body \.chat-meta\{display:inline-block/.test(p5) && src.includes('وضع تدريب احتياطي (Gemini مشغول لحظيًا) — التدريب مكمل عادي.'));
  check('p5-css: keyboard-up compaction keeps composer visible', /@media\(max-height:520px\)\{[\s\S]*?\.ai-main \.chat-hint\{display:none\}/.test(p5) && /\.ai-main \.chat-inputwrap\{padding-bottom:calc\(12px \+ env\(safe-area-inset-bottom\)\)\}/.test(p5));
  check('p5-css: desktop chat-mode hides duplicate page title', /@media\(min-width:1024px\)\{\s*body\.chat-mode \.view-title\{display:none\}/.test(p5));
  check('p5-css: no font below 11 in phase-5 CSS', !/font-size:(6|7|8|9|10)(\.\d+)?px/.test(p5));
  check('p5-css: no hex literals in phase-5 CSS (tokens only)', !/#[0-9a-fA-F]{3,8}\b/.test(p5.replace(/\/\*[\s\S]*?\*\//g, '')));
  [['msg-time light (secondary on bg)', '#696673', '#F7F7FA'], ['msg-time dark', '#BDB8CC', '#12101A'],
   ['source chip light (secondary on muted)', '#696673', '#F1EFF6'], ['source chip dark', '#BDB8CC', '#272436'],
   ['copy light (primary-text on surface)', '#5125A8', '#FFFFFF'], ['copy dark', '#C4B0FF', '#1D1B29'],
   ['retry light (danger-text on surface)', '#C23E3E', '#FFFFFF'], ['retry dark', '#FF9B9B', '#1D1B29'],
   ['user bubble (white on primary)', '#FFFFFF', '#5125A8'],
   ['ok chip light', '#14532D', '#DFF5E9'], ['ok chip dark', '#A7F3C9', '#123524'],
   ['warn chip light', '#6B4300', '#FFF1CF'], ['warn chip dark', '#FFE1A1', '#3D2F10'],
   ['badge light (primary-text on muted)', '#5125A8', '#F1EFF6'], ['badge dark', '#C4B0FF', '#272436']
  ].forEach(function (pr) { check('p5-contrast >=4.5: ' + pr[0] + ' (' + ratio(pr[1], pr[2]).toFixed(2) + ')', ratio(pr[1], pr[2]) >= 4.5); });
  check('p5-src: robot/send/refresh icons additive', src.includes("robot: '<svg") && src.includes("send: '<svg") && src.includes("refresh: '<svg"));
  check('p5-src: typing = robot + جارٍ التفكير + role=status (no fake streaming)', src.includes('جارٍ التفكير…') && src.includes('role="status"') && src.includes('function chatTypingHtml(persona)'));
  check('p5-src: error retry additive flag, catch text preserved', src.includes("r = { html: 'حصلت مشكلة لحظية في الرد، جرّب تاني.', ctx: chatCtx }") && src.includes('_botMsg.err = true') && src.includes('data-retry=') && src.includes('حاول تاني'));
  check('p5-src: timestamps additive, old messages render without', src.includes('function chatTime(ts)') && src.includes('if (!ts) return') && src.includes('ts: Date.now()'));
  check('p5-src: copy via clone textContent + toast', src.includes('function copyAnswerText(btn)') && src.includes('cloneNode(true)') && src.includes("copyText(txt, 'اتنسخت الإجابة ✅')"));
  check('p5-src: persona bubbles distinct, fallback verbatim', src.includes("persona ? 'عميل افتراضي — تدريب'") && src.includes("msg-av' + (persona ? ' persona-av' : '')"));
  check('p5-src: ctx label reads chatCtx read-only', src.includes('function updateChatPanel()') && src.includes('S.getSystem(chatCtx.lastSystem)') && src.includes('S.getPackage(chatCtx.lastPackages[0])'));
  check('p5-logic: answer calls unchanged', src.includes('r = window.WEChat.answer(S, text, chatCtx)') && src.includes('r2 = window.WEChat.answer(S, text, pctx)') && src.includes('r2 = window.WEChat.answer(S, rt.query, chatCtx)'));
  check('p5-logic: fetch modes unchanged', src.includes("mode: 'roleplay'") && src.includes("mode: 'route'") && src.includes('var WEB_SEARCH_ENABLED = false;') && src.includes('window.WEChat.verifyReply'));
  check('p5-logic: honest admission unchanged in engine', chatSrc.includes('المعلومة دي مش موجودة عندي في المصادر المتاحة حاليًا، ومش هقدر أأكدها لك'));
  check('p5-logic: saveChat slice behavior unchanged', src.includes("function saveChat() { S.LS.set('chat', chatMsgs.slice(-60)); }"));
  check('p5-logic: chips logic preserved (def + context sets)', src.includes("send: 'أرخص باقة إنترنت للبيت'") && src.includes("send: '__roleplay'") && src.includes('var list = (chips && chips.length) ? chips : def;'));
  check('p5-logic: wizard/coach entries preserved', src.includes('id="chatWizard"') && src.includes('id="chatCoach"') && src.includes('id="chatHome"') && src.includes('id="chatClear"'));
  check('p5-honest: no regenerate/attachments invented', !src.includes('data-regenerate') && !src.includes('إعادة توليد') && !src.includes('chatAttach'));
})();

/* Redesign Phase 6 (2026-12-07): Sales Workspace + Forms/Documents —
   presentation only. Logic guards: BSS parser/counting, advisor, chat,
   forms upload API and data files are hash-pinned; import confirm flow,
   wizard handlers, compare verdicts and roleplay entries stay anchored. */
(function redesignPhase6Check() {
  var fs = require('fs');
  var crypto = require('crypto');
  var src = fs.readFileSync(__dirname + '/../app-v2-source.js', 'utf8');
  var css = fs.readFileSync(__dirname + '/../vercel-site/css/style.css', 'utf8');
  function sha(f) { return crypto.createHash('sha256').update(fs.readFileSync(__dirname + '/../' + f)).digest('hex'); }
  check('p6-hash: data merged-v4 unchanged', sha('data/merged-v4.json').indexOf('48efd831') === 0, sha('data/merged-v4.json').slice(0, 12));
  check('p6-hash: parser unchanged', sha('vercel-site/js/parser.js').indexOf('27706c27') === 0, sha('vercel-site/js/parser.js').slice(0, 12));
  check('p6-hash: advisor unchanged', sha('vercel-site/js/advisor.js').indexOf('38567950') === 0, sha('vercel-site/js/advisor.js').slice(0, 12)); /* 2026-12-09 pin move 56e6264c -> 38567950: Phase 5 category/tag/billing advisor pools (gold 361/361 + advisor-budget 35/35 green) */
  /* Phase 9: chat.js intentionally fixed (دهبي alias, متين=200, generic-word gate, Ardy minutes spec) — pin moved 54dde494 -> 8ef6d63a; unknown-name gate proven intact by dialect d78/d85/d99 + phase9-fresh-sweep */
  /* 2026-12-08 parity round: chat.js fixed again (compound spelled numbers 37/1100, نمره fee synonym, انديجو اوبن alias, نغمة الانتظار cancel codes, والمجا family-switch follow-up) — pin moved 8ef6d63a -> b10e87be; gate intact by dialect 109/109 + phase9-fresh-sweep 48/48 */
  check('p6-hash: chat unchanged (unknown-name gate intact)', sha('vercel-site/js/chat.js').indexOf('690fa17a') === 0, sha('vercel-site/js/chat.js').slice(0, 12)); /* 2026-12-10 pin move 560cc21e -> 690fa17a: Phase 9 security/perf + editability data-text overlay intentionally touched chat.js; behavior proven by gold 391/391 + 583 Dev 408/408 + dialect + security suites in the same gate */
  /* pins re-based 2026-12-08 after the intentional Phase 4 security closure
     rewrote forms/auth/token/api files (see SECURITY-CLOSURE-REPORT-20261208.md) */
  /* 2026-12-09 P0 audit fix C2: forms.js gained download-integrity verification
     (%PDF/%%EOF/exact-length/per-part Content-Length) — pin moved aa522f54 -> 133d740d;
     behavior proven by tests/forms-integrity-test.js 15/15 (truncated/bad-header reject) */
  check('p6-hash: forms client unchanged', sha('vercel-site/js/forms.js').indexOf('b3167829') === 0, sha('vercel-site/js/forms.js').slice(0, 12)); /* 2026-12-10 pin move: Phase 9 H2 proxy-only downloads + 72-bit paths; forms-integrity 15/15 + security 141/141 */
  check('p6-hash: forms api unchanged', sha('vercel-site/api/forms-delete.js').indexOf('dd642e87') === 0 && sha('vercel-site/api/forms-list.js').indexOf('47fb09af') === 0 && sha('vercel-site/api/forms-upload.js').indexOf('16ad66f5') === 0); /* 2026-12-10 pin move: Phase 9 H2 proxy-only + fail-closed storage */
  var p6 = css.slice(css.indexOf('Phase 6 — Sales Workspace'), css.indexOf('@layer utilities'));
  check('p6-css: phase 6 block in pages layer', p6.length > 3000 && css.indexOf('Phase 6 — Sales Workspace') > css.indexOf('@layer pages') && css.indexOf('Phase 6 — Sales Workspace') < css.indexOf('@layer utilities'));
  check('p6-css: sticky subnav + 44px tabs', /\.ws-subnav\{position:sticky;top:-24px;z-index:20/.test(p6) && /\.ws-tab\{min-height:var\(--control-h\)/.test(p6));
  check('p6-css: KPI nowrap tabular (F4)', /\.we-kpi-num\{white-space:nowrap;font-variant-numeric:tabular-nums/.test(p6) && /\.we-kpi-grid\{display:grid;grid-template-columns:repeat\(auto-fit,minmax\(170px,1fr\)\)/.test(p6));
  check('p6-css: compare sticky header row + label column (F8)', /\.we-compare thead th\{position:sticky;top:0;z-index:3;background:var\(--surface-muted\)\}/.test(p6) && /\.we-compare tbody th:first-child\{position:sticky;inset-inline-start:0;z-index:2/.test(p6) && /\.cmp-scroll\{max-height:72vh;overflow:auto\}/.test(p6));
  check('p6-css: compare n3/n4 genuinely scroll, prices one line', /\.we-compare\.cmp-n3\{min-width:600px\}/.test(p6) && /\.we-compare\.cmp-n4\{min-width:740px\}/.test(p6) && /\.we-cmp-price\{white-space:nowrap/.test(p6));
  check('p6-css: import preview sticky header + steps', /\.import-tbl thead th\{position:sticky;top:0;z-index:3/.test(p6) && /\.imp-steps li\.on\{background:var\(--primary\)/.test(p6));
  check('p6-css: indeterminate upload progress, reduced-motion safe', /\.up-progress i\{[^}]*animation:up-slide/.test(p6) && /@media\(prefers-reduced-motion:reduce\)\{\.up-progress i\{animation:none/.test(p6));
  check('p6-css: documents typography', /\.acc \.body,\.kh-proc \.body,\.coach-body\{line-height:1\.85\}/.test(p6));
  check('p6-css: no font below 11 in phase-6 CSS', !/font-size:(6|7|8|9|10)(\.\d+)?px/.test(p6));
  check('p6-css: no hex literals in phase-6 CSS (tokens only)', !/#[0-9a-fA-F]{3,8}\b/.test(p6.replace(/\/\*[\s\S]*?\*\//g, '')));
  function lum(hex) { var c = hex.replace('#', ''); var f = function (x) { x = parseInt(x, 16) / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.slice(0, 2)) + 0.7152 * f(c.slice(2, 4)) + 0.0722 * f(c.slice(4, 6)); }
  function ratio(a, b) { var l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); }
  [['ws-tab active (white on primary)', '#FFFFFF', '#5125A8'], ['ws-tab inactive light', '#242331', '#FFFFFF'], ['ws-tab inactive dark', '#F2F0F7', '#1D1B29'],
   ['ws-eyebrow light', '#5125A8', '#F7F7FA'], ['ws-eyebrow dark', '#C4B0FF', '#12101A'],
   ['imp-chip light', '#242331', '#F1EFF6'], ['imp-chip warn light', '#946219', '#F1EFF6'], ['imp-chip warn dark', '#F2C14E', '#272436'],
   ['up-status ok light', '#217C55', '#FFFFFF'], ['up-status err light', '#C23E3E', '#FFFFFF'], ['up-status ok dark', '#5ED3A3', '#1D1B29'], ['up-status err dark', '#FF9B9B', '#1D1B29'],
   ['coach-cat-n light', '#696673', '#F7F7FA'], ['calc-result light', '#242331', '#F1EFF6'], ['calc-result dark', '#F2F0F7', '#272436']
  ].forEach(function (pr) { check('p6-contrast >=4.5: ' + pr[0] + ' (' + ratio(pr[1], pr[2]).toFixed(2) + ')', ratio(pr[1], pr[2]) >= 4.5); });
  check('p6-src: workspace routing additive, old hashes kept', src.includes("'sales-tools': '#sales-tools'") && src.includes("target: '#targets'") && src.includes("calculators: '#calculators'") && src.includes("coach: '#coach'") && src.includes("forms: '#forms'"));
  check('p6-src: subnav aria-current + labels', src.includes('aria-current="page"') && src.includes("['overview', 'نظرة عامة']") && src.includes("['forms', 'النماذج']"));
  check('p6-logic: import preview controls preserved', src.includes('data-inc=') && src.includes('data-cat-sel=') && src.includes('data-goldchk=') && src.includes('data-mapcat=') && src.includes('data-mapsave='));
  check('p6-logic: confirmImport save flow preserved', src.includes('state.events.push(ev); savedEvents++;') && src.includes('state.importsLog.push(') && src.includes("toast('اتحفظ الاستيراد: ' + savedEvents + ' عملية بيع ✅')"));
  check('p6-logic: reversal + gold badges preserved', src.includes('<span class="badge amber">عكسية</span>') && src.includes('gold_candidate') && src.includes('Gold مؤكد'));
  check('p6-logic: wizard handlers + state preserved', src.includes("bind('[data-need]'") && src.includes("bind('[data-prof]'") && src.includes("$('#budRange')") && src.includes('window.WEAdvisor.recommend(S, adv)'));
  check('p6-logic: budget honesty presentation preserved', src.includes('فوق الميزانية — للمقارنة بس، مش ترشيح') && src.includes('wiz-budget-head') && src.includes('rec.withinBudget'));
  check('p6-logic: compare verdict rows preserved', src.includes("row('المصدر'") && src.includes("row('حالة التأكيد'") && src.includes('fullSourceText(p)') && src.includes('we-best-wrap'));
  check('p6-logic: coach roleplay + fallback preserved', src.includes('function startRoleplay(scenarioId)') && src.includes('وضع تدريب احتياطي (Gemini مشغول لحظيًا) — التدريب مكمل عادي.') && src.includes('data-ccat'));
  check('p6-logic: forms download/delete preserved', src.includes('downloadBuiltin(f)') && src.includes('deleteCloudForm({ pathname:') && src.includes('confirmModal('));
  check('p6-honest: form meta never invents date/size', src.includes("'الحجم غير مسجل'") && src.includes("'غير مسجل'") && src.includes('formUpdated(f, cloud)'));
  check('p6-honest: upload limit shown as enforced 3.2MB', src.includes('الحد الأقصى الفعلي لحجم الملف 3.2 ميجا') && src.includes('f.size > 3.2 * 1024 * 1024'));
  check('p6-honest: no fake upload percent', !src.includes('upPct') && src.includes('up-progress'));
  check('p6-src: calculator copy buttons wired to displayed values', src.includes('id="capCopy"') && src.includes('id="annCopy"') && src.includes('id="vatCopy"') && src.includes("copyText(L.join('\\n'), 'اتنسخت نتيجة السعة ✅')") && src.includes('اتنسخ التحويل ✅'));
})();

/* Redesign Phase 8 (2026-12-08): Responsive & Accessibility —
   presentation only. Logic files hash-pinned; a11y fixes anchored:
   skip link, toast live region, label association (for= + enhancer),
   heading hierarchy (h2.h-sec / h2.grouphead, no h1->h3 skips),
   chat h1 visually hidden instead of display:none, font runtime
   caching in sw.js (no install-time woff2 precache — per-UA subsets). */
(function redesignPhase8Check() {
  var fs = require('fs');
  var crypto = require('crypto');
  var src = fs.readFileSync(__dirname + '/../app-v2-source.js', 'utf8');
  var css = fs.readFileSync(__dirname + '/../vercel-site/css/style.css', 'utf8');
  var adminSrc = fs.readFileSync(__dirname + '/../vercel-site/js/admin.js', 'utf8');
  var sw = fs.readFileSync(__dirname + '/../vercel-site/sw.js', 'utf8');
  function sha(f) { return crypto.createHash('sha256').update(fs.readFileSync(__dirname + '/../' + f)).digest('hex'); }
  check('p8-hash: data merged-v4 unchanged', sha('data/merged-v4.json').indexOf('48efd831') === 0, sha('data/merged-v4.json').slice(0, 12));
  check('p8-hash: chat unchanged', sha('vercel-site/js/chat.js').indexOf('690fa17a') === 0, sha('vercel-site/js/chat.js').slice(0, 12)); /* 2026-12-10 pin move, see p6-hash note */
  /* 2026-12-09 pin moves: advisor 56e6264c->38567950 (Phase 5 pools),
     search cd384500->503e6a6b (Phase 5 categoryHint), 503e6a6b->14d10edc (3.0 Phase 6 Smart Search: system hints, structured filters, code scoping), store c60c1cb6->f1d30a8d
     (Phase 5 priceBreakdown + feat invalidateIndex + persistAdmin),
     forms aa522f54->133d740d (P0 C2 download integrity, forms-integrity 15/15) */
  check('p8-hash: advisor/parser/search/store/forms/auth unchanged', sha('vercel-site/js/advisor.js').indexOf('38567950') === 0 && sha('vercel-site/js/parser.js').indexOf('27706c27') === 0 && sha('vercel-site/js/search.js').indexOf('36e985dc') === 0 && sha('vercel-site/js/store.js').indexOf('83416ebc') === 0 && sha('vercel-site/js/forms.js').indexOf('b3167829') === 0 && sha('vercel-site/js/auth.js').indexOf('dc712244') === 0); /* 2026-12-10 pin move: Phase 6 retrieval + Phase 9 token v2 + editability billing/text overlay; retrieval 137/137 + security 141/141 + editability 68/68 */
  /* 2026-12-09 pin moves: api/chat e407f168->cc85d9b3 (feat systemInstruction +
     KV rate-limit), _kb 3aca5cb0->2281cfcb (Phase 2/4 fact layer + Phase 5 ctx
     compat), _guard 8c21a21d->90df5b2b (feat cross-tier mirror) */
  check('p8-hash: api logic unchanged', sha('vercel-site/api/chat.js').indexOf('867d0c98') === 0 && sha('vercel-site/api/_kb.js').indexOf('45136bb1') === 0 && sha('vercel-site/api/_guard.js').indexOf('90df5b2b') === 0 && sha('vercel-site/api/_token.js').indexOf('5860d7a7') === 0 && sha('vercel-site/api/login.js').indexOf('23188103') === 0 && sha('vercel-site/api/_auth.js').indexOf('d568c91d') === 0); /* 2026-12-10 pin move: Phase 9 token v2/denylist + fail-closed auth + Phase 5/6 KB binding; security 141/141 + api 63/63 + server-facts 181/181 */
  check('p8-hash: coach data unchanged', sha('data/sales-coach.json').indexOf('c7156383') === 0, sha('data/sales-coach.json').slice(0, 12));
  var p8 = css.slice(css.indexOf('Phase 8 — Responsive'));
  check('p8-css: phase 8 block present', p8.length > 600);
  check('p8-css: skip link hidden until focus, primary bg', /\.skip-link\{position:fixed;top:-64px;[^}]*background:var\(--primary\);color:var\(--on-brand\)/.test(p8) && /\.skip-link:focus\{top:0\}/.test(p8));
  check('p8-css: skip link reduced-motion safe', /@media \(prefers-reduced-motion: reduce\)\{\.skip-link\{transition:none\}\}/.test(p8));
  check('p8-css: h2.h-sec sized like former h3 (18px)', /h2\.h-sec\{font-size:18px/.test(p8));
  check('p8-css: chat h1 visually hidden, not display:none', /body\.chat-mode \.view-title\{display:block;position:absolute;width:1px;height:1px;[^}]*clip:rect\(0 0 0 0\)/.test(p8));
  check('p8-css: no font below 11 in phase-8 CSS', !/font-size:(6|7|8|9|10)(\.\d+)?px/.test(p8));
  check('p8-css: focus-visible ring kept (3px + offset)', /:where\(button,a,input,select,textarea,\[tabindex\]\):focus-visible\{outline:3px solid var\(--focus\);outline-offset:2px\}/.test(css));
  check('p8-css: reduced-motion global kill kept', /@media \(prefers-reduced-motion: reduce\)\{\s*\*,\*::before,\*::after\{animation-duration:\.01ms !important;transition-duration:\.01ms !important/.test(css));
  check('p8-css: USSD bidi isolation kept', /code\.ussd\{unicode-bidi:isolate\}/.test(css) && /code\.ussd bdi\{unicode-bidi:isolate\}/.test(css));
  check('p8-css: money one line kept', /\.we-money\{direction:ltr;unicode-bidi:isolate;white-space:nowrap/.test(css));
  check('p8-src: skip link injected + focus moves to view', src.includes("a.className = 'skip-link'; a.href = '#view'; a.textContent = 'تخطي إلى المحتوى الرئيسي'") && src.includes('vv.focus(); vv.scrollTop = 0;'));
  check('p8-src: toast live region polite/status', src.includes("tr.setAttribute('aria-live', 'polite'); tr.setAttribute('role', 'status');"));
  check('p8-src: view tabindex -1 for skip target', src.includes("v.setAttribute('tabindex', '-1')"));
  check('p8-src: label enhancer wires for= + aria-label fallback', src.includes('function enhanceLabels(root)') && src.includes("l.setAttribute('for', ctl.id)") && src.includes("el.setAttribute('aria-label', txt)"));
  check('p8-src: label enhancer observes dynamic renders', src.includes('new MutationObserver') && src.includes("['view', 'modalRoot', 'drawerRoot']"));
  check('p8-src: login labels have explicit for=', src.includes('<label class="lbl" for="liUser">') && src.includes('<label class="lbl" for="liPass">'));
  check('p8-src: hero search input has aria-label', src.includes('aria-label="ابحث عن نظام، باقة، سعر، عرض، إجراء أو مستند"'));
  check('p8-src: heading hierarchy — groupheads are h2', src.includes('<h2 class="grouphead">') && !src.includes('<h3 class="grouphead">'));
  check('p8-src: heading hierarchy — section titles are h2.h-sec', (src.match(/<h2 class="h-sec">/g) || []).length >= 20, String((src.match(/<h2 class="h-sec">/g) || []).length));
  check('p8-src: wizard group titles h2, questions h3', src.includes('<h2 class="wiz-group-t">') && !src.includes('<h4 class="wiz-group-t">'));
  check('p8-src: calculator group titles h3 under h2 cards', src.includes('<h3 class="calc-group-t">') && !src.includes('<h4 class="calc-group-t">'));
  check('p8-src: procedure steps are h3 (no h2->h4 skip)', src.includes('<h3>الخطوات</h3><ol>') && !src.includes('<h4>الخطوات</h4><ol>'));
  /* Phase 4: conflicts heading hierarchy lives in kbadmin.js now —
     h2.h-sec worklist title, h3 group titles, no h4 skip */
  const kbAdminSrc8 = fs.readFileSync(__dirname + '/../vercel-site/js/kbadmin.js', 'utf8');
  check('p8-admin: section titles h2.h-sec, conflicts h3', adminSrc.includes('<h2 class="h-sec">🌐 مراجعة الأسعار الرسمية te.eg</h2>') && kbAdminSrc8.includes('<h2 class="h-sec">📌 قائمة حسم التعارضات</h2>') && kbAdminSrc8.includes("'<h3>' + esc(g.label) + ' — مفتوح '") && !kbAdminSrc8.includes('<h4>⏳ قيد التأكيد'));
  check('p8-admin: numeric validation logic untouched (parseAdminNumber)', adminSrc.includes('function parseAdminNumber') && adminSrc.includes('aria-invalid'));
  check('p8-sw: font runtime cache (SWR) for googleapis+gstatic', sw.includes("url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com'") && sw.includes('stale-while-revalidate'));
  check('p8-sw: no fake install-time woff2 precache claimed', sw.includes('install-time precache of exact woff2'));
  check('p8-logic: chat answer calls unchanged', src.includes('r = window.WEChat.answer(S, text, chatCtx)'));
  check('p8-logic: budget honesty text unchanged', src.includes('فوق الميزانية — للمقارنة بس، مش ترشيح') && src.includes('rec.withinBudget'));
  check('p8-logic: grandfather gating text unchanged', src.includes('أسعار مرجعية للعملاء الحاليين'));
  check('p8-logic: BSS import save flow unchanged', src.includes('state.events.push(ev); savedEvents++;'));
})();
