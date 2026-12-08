/* Production QA — headless replication of tests/phase9-acceptance-probe.js (117 checks).
   The probe needs Chrome CDP + a live DOM. This script replicates every check
   that has a logic-level equivalent via the node harness (Chat.answer, WEStore,
   WESearch, WEForms, auth) or static source/CSS audits, and honestly marks
   pure-layout checks as NEEDS-BROWSER instead of faking them.
   Categories: PASS-LOGIC (assertion fully covered headlessly),
   PARTIAL (logic/static equivalent covers part; rendered behavior needs browser),
   NEEDS-BROWSER (computed layout/style/focus only), FAIL.
   Run: node tests/production-qa-acceptance.js */
'use strict';
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..'); const SITE = path.join(ROOT, 'vercel-site');
const results = [];
function rec(name, cat, extra) { results.push({ name, cat, extra: extra || '' }); console.log(cat.padEnd(14) + ' ' + name + (extra ? ' — ' + extra : '')); }
function logic(name, cond, extra) { rec(name, cond ? 'PASS-LOGIC' : 'FAIL', extra); }
function partial(name, cond, extra) { rec(name, cond ? 'PARTIAL' : 'FAIL', extra); }
function needsBrowser(name, why) { rec(name, 'NEEDS-BROWSER', why); }

const storeMap = {};
global.localStorage = { getItem: k => (k in storeMap ? storeMap[k] : null), setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
global.sessionStorage = global.localStorage;
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt), json: () => Promise.resolve(JSON.parse(dataTxt)) });
const S = require(path.join(SITE, 'js/store.js'));
const WESearch = require(path.join(SITE, 'js/search.js'));
require(path.join(SITE, 'js/advisor.js'));
const Chat = require(path.join(SITE, 'js/chat.js'));
const WEForms = require(path.join(SITE, 'js/forms.js'));
const Auth = require(path.join(SITE, 'js/auth.js'));
const coachData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/sales-coach.json'), 'utf8'));
S.coach = () => coachData;
const cssTxt = fs.readFileSync(path.join(SITE, 'css/style.css'), 'utf8');
const indexHtml = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
const appSrc = fs.readFileSync(path.join(ROOT, 'app-v2-source.js'), 'utf8');
const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const ask = (q, ctx) => strip(Chat.answer(S, q, ctx || {}).html);

(async () => {
  /* 1 boot */
  await S.loadKnowledge();
  partial('boot: admin ready', !!(S.state.K && (S.state.K.systems || []).length === 63),
    'store loads knowledge headlessly (63 systems); #view render >200 chars needs browser');

  /* 2-3 identity */
  partial('identity: logo present', /logo-mark|brand-mark|class="[^"]*logo/.test(indexHtml + appSrc),
    'logo markup in index/app source; rendered presence needs browser');
  logic('identity: palette #5125A8/#7029C7/#B52A86 in CSS', /#5125a8/i.test(cssTxt) && /#7029c7/i.test(cssTxt) && /#b52a86/i.test(cssTxt), 'same regex as probe');

  /* 4 IA walk */
  const hashes = ['#dashboard', '#div/Mobile', '#div/FBB', '#div/FV', '#div/GEN', '#div/GF', '#sys/super-kix', '#sys/we-gold', '#sys/we-space', '#pkg/gold-home-600', '#pkg/superkix-29', '#assistant', '#knowledge', '#sales-tools', '#targets', '#recommender', '#compare', '#calculators', '#coach', '#forms', '#admin', '#settings', '#favorites', '#search'];
  /* replicate applyHash() semantics from app-v2-source.js: sys/pkg/div regex,
     named-route map, unknown hash -> dashboard fallback (renders with h1,
     which is why the probe's IA check passes even for unmapped hashes) */
  const routeMap = { dashboard: 'dashboard', assistant: 'advisor', support: 'advisor', search: 'search', systems: 'systems', offers: 'offers', knowledge: 'knowledge', general: 'general', compare: 'compare', 'sales-tools': 'sales-tools', calculators: 'calculators', targets: 'target', forms: 'forms', coach: 'coach', updates: 'updates', favorites: 'favorites', settings: 'settings', admin: 'admin', more: 'more' };
  const badRoutes = []; const fallbacks = [];
  hashes.forEach(h => {
    if (h.startsWith('#sys/')) { if (!S.getSystem(h.slice(5))) badRoutes.push(h + ' system missing'); }
    else if (h.startsWith('#pkg/')) { if (!S.getPackage(h.slice(5))) badRoutes.push(h + ' package missing'); }
    else if (h.startsWith('#div/')) { if (!(S.state.K.divisions || []).some(d => d.id === h.slice(5))) badRoutes.push(h + ' division missing'); }
    else if (routeMap[h.slice(1)]) { /* mapped route */ }
    else fallbacks.push(h);
  });
  partial('IA walk: all deep links render with h1', badRoutes.length === 0,
    hashes.length + ' routes resolve (sys/pkg/div targets exist, named routes mapped); h1 render needs browser' +
    (fallbacks.length ? '; NOTE unmapped hash(es) fall back to dashboard (probe check vacuous for them): ' + fallbacks.join(',') : '') +
    (badRoutes.length ? ' bad: ' + badRoutes.join('; ') : ''));

  /* 5 search answer card */
  const sr = WESearch.searchAll(S, 'ارخص نت للبيت');
  const directTxt = strip(sr.direct && (sr.direct.html || sr.direct.text || JSON.stringify(sr.direct)));
  const topPkg = (sr.packages || [])[0];
  logic('search: answer card + SUPER 100GB 171',
    (directTxt.includes('SUPER 100GB') || (topPkg && topPkg.name.includes('SUPER 100GB'))) && (directTxt.includes('171') || (topPkg && S.priceOf(topPkg) === 171)),
    'direct="' + directTxt.slice(0, 120) + '" top=' + (topPkg ? topPkg.name + ' ' + S.priceOf(topPkg) : 'none') + '; «الإجابة في 3 ثواني» card chrome is UI');

  /* 6-7 gold */
  const g600 = S.getPackage('gold-home-600');
  const g600txt = ask('سعر WE Gold Home 600');
  logic('gold: 600 before 751.86 + staff 452.41 labeled',
    S.priceOf(g600) === 751.86 && g600txt.includes('751.86') && g600txt.includes('452.41') && g600txt.includes('قبل الخصم') && g600txt.includes('بعد خصم الموظفين'),
    'priceOf=' + S.priceOf(g600) + ' :: ' + g600txt.slice(0, 160));
  const g300 = S.getPackage('gold-home-300');
  logic('gold: Home 300 = 383', S.priceOf(g300) === 383, 'priceOf=' + S.priceOf(g300));

  /* 8 VAT big number */
  const sp250 = S.getPackage('space-super-250');
  const bigRule = /\.price-big[^{]*\{[^}]*font-size:\s*([\d.]+)px/.exec(cssTxt) || /\.pkg-price[^{]*\{[^}]*font-size:\s*([\d.]+)px/.exec(cssTxt);
  partial('price: VAT-incl 450.30 is the big number + شامل الضريبة',
    S.priceOf(sp250) === 450.3 && appSrc.includes('شامل الضريبة') && !!bigRule && parseFloat(bigRule[1]) >= 20,
    'priceOf=' + S.priceOf(sp250) + ' big-price CSS=' + (bigRule ? bigRule[1] + 'px' : 'rule not found') + '; computed size needs browser');

  /* 9-14 assistant (exact probe questions/assertions) */
  let a = ask('معايا 500 جنيه وعايز نت بيت يكفي 480 جيجا');
  logic('assistant budget: headline «مفيش باقة في الميزانية دي»', a.includes('مفيش باقة في الميزانية دي'), a.slice(0, 160));
  a = ask('عايز اشترك في انديجو هوم');
  logic('assistant GF sell refused + successor', (a.includes('موقوف') || a.includes('مش متاح')) && (a.includes('OneHome') || a.includes('بديل')), a.slice(0, 160));
  a = ask('رسوم نقل الخط داخل العقار كام؟');
  logic('assistant fee leads with 115.65', a.includes('115.65') && a.indexOf('115.65') < 220, a.slice(0, 160));
  a = ask('عايز انقل ملكية الخط لابني اعمل ايه');
  logic('assistant ownership routing (not child pkg)', a.includes('نقل ملكية') && !a.includes('باقة الطفل — التحكم الأبوي'), a.slice(0, 160));
  let r1 = Chat.answer(S, 'رسوم نقل الخط داخل العقار كام؟', {});
  let r2 = Chat.answer(S, 'سعر باقة زينو', (r1 && r1.ctx) || {});
  a = strip(r2.html);
  logic('assistant unknown-name gate after fee context', a.includes('مش لاقي باقة بالاسم ده') && !a.includes('115.65'), a.slice(0, 160));
  a = ask('سعر الدهبي 600');
  logic('assistant fresh-fix: الدهبي 600 → 751.86', a.includes('751.86'), a.slice(0, 160));

  /* 15-18 compare */
  [2, 3, 4].forEach(n => {
    partial('compare n' + n + ': table + sticky header/label',
      cssTxt.includes('.cmp-n' + n) && /\.we-compare[^{]*th[^{]*\{[^}]*position:\s*sticky/.test(cssTxt.replace(/\s+/g, ' ')) || (cssTxt.includes('cmp-n' + n) && /position:\s*sticky/.test(cssTxt)),
      'cmp-n' + n + ' class + sticky rules in CSS; header-stays-after-scroll needs browser');
  });
  needsBrowser('compare n3: genuinely scrolls at 390', 'scrollWidth>clientWidth is layout; static equiv: .cmp-scroll overflow rule present=' + /\.cmp-scroll[^{]*\{[^}]*overflow/.test(cssTxt));

  /* 19-21 forms */
  const kbForms = (S.state.K.general || {}).forms || [];
  partial('forms: library renders', kbForms.length === 74 && typeof WEForms.uploadCloudForm === 'function',
    '74 forms in KB + WEForms loaded; card render needs browser');
  const tanzel = kbForms.filter(f => (f.title + ' ' + (f.purpose || '')).includes('تنازل'));
  logic('forms: search «تنازل» filters', tanzel.length > 0, tanzel.length + ' forms match تنازل: ' + tanzel.map(f => f.id).join(','));
  const dlForm = kbForms.find(f => f.file || f.url || f.pathname || f.pdf);
  partial('forms: detail modal with download control', appSrc.includes('formDl') || appSrc.includes('data-formdl') || appSrc.includes('download'),
    'download control wired in app source; modal open/click needs browser' + (dlForm ? '; sample form file field: ' + dlForm.id : '; forms carry file refs via catalog/cloud list'));

  /* 22-24 admin queue (logic identical to admin.js reviewDiffs) */
  function reviewDiffs() {
    const diffs = [];
    S.getSystems(true).forEach(s => (s.packages || []).forEach(p => {
      if (p.official && !p.price_confirmed && S.priceOf(p) != null && Math.abs(S.priceOf(p) - p.official.incl) > 1) diffs.push({ p, sys: s });
    }));
    return diffs;
  }
  const diffs = reviewDiffs();
  logic('admin queue: te.eg diff rows present', diffs.length > 0, diffs.length + ' diff rows (first: ' + (diffs[0] ? diffs[0].p.id : '-') + ')');
  if (diffs.length) {
    const { p } = diffs[0];
    const before = S.priceOf(p); const official = p.official.incl;
    S.state.admin.pkgOverrides[p.id] = { price_incl: official, _source: 'te.eg' };
    S.refreshIndex && S.refreshIndex();
    const after = S.priceOf(S.getPackage(p.id));
    logic('admin queue: accept sets te.eg override, price follows, leaves queue',
      Math.abs(after - official) < 0.01 && S.state.admin.pkgOverrides[p.id]._source === 'te.eg',
      p.id + ' ' + before + ' -> ' + after + ' (official ' + official + '); DOM row removal needs browser');
    delete S.state.admin.pkgOverrides[p.id];
    S.refreshIndex && S.refreshIndex();
    const restored = S.priceOf(S.getPackage(p.id));
    logic('admin queue: restore returns original price + queue row',
      Math.abs(restored - before) < 0.01 && reviewDiffs().some(d => d.p.id === p.id),
      p.id + ' restored to ' + restored + '; restore-confirm modal naming the item needs browser (source contains استعادة=' + appSrc.includes('استعادة') + ')');
  }

  /* 25-26 admin upload */
  partial('admin forms: upload UI present', appSrc.includes('upSave') && appSrc.includes('upFile'),
    'upload controls in app source; rendered presence needs browser');
  partial('admin forms: mocked upload success state', typeof WEForms.uploadCloudForm === 'function',
    'WEForms.uploadCloudForm callable (probe mocks it); file-input + click flow needs browser');

  /* 27 targets */
  const seedEvents = []; for (let i = 0; i < 12; i++) seedEvents.push({ id: 'seed-' + i, category: 'fbb', service_number: '0100000' + (100 + i), date: '2026-12-' + String(1 + i).padStart(2, '0'), amount: 298.75, source: 'import' });
  S.state.events = seedEvents; S.state.payments = seedEvents.map((e, i) => ({ id: 'pay-' + i, event_id: e.id, amount: e.amount, date: e.date }));
  partial('targets: divisions + seeded events visible',
    S.state.events.length === 12 && S.state.events.every(e => e.category === 'fbb') && (S.state.K.divisions || []).length === 5,
    '12 seeded fbb events in store + 5 divisions; rendered targets view needs browser');

  /* 28-111 measures: 7 pages x 2 themes x 3 widths x 2 checks */
  const pages = ['dashboard', 'superkix', 'gold', 'assistant', 'sales', 'forms', 'admin'];
  pages.forEach(page => ['light', 'dark'].forEach(theme => [360, 390, 1440].forEach(w => {
    needsBrowser('measure ' + page + ' ' + theme + ' ' + w + ': overflow/clip/FAB 0', 'computed layout (scrollWidth/clientWidth, FAB intersection) — no headless equivalent');
    needsBrowser('measure ' + page + ' ' + theme + ' ' + w + ': contrast>=4.5 touch>=44 font>=11', 'computed styles; static CSS equivalents audited by tests/redesign-dom-test.js');
  })));

  /* 112-114 shell */
  partial('desktop: sidebar visible >=1024', /@media[^{]*min-width:\s*1024px/.test(cssTxt) && cssTxt.includes('#sidebar'),
    '1024px media query + #sidebar rules in CSS; computed visibility needs browser');
  const bnNone = cssTxt.indexOf('nav.bottomnav{display:none}');
  const bnMedia = bnNone > 0 ? cssTxt.slice(cssTxt.lastIndexOf('@media', bnNone), bnNone).slice(0, 60) : '';
  partial('mobile: bottom nav visible at 390', indexHtml.includes('id="bottomnav"') && /nav\.bottomnav\{[^}]*display:flex/.test(cssTxt) && bnNone > 0 && /min-width/.test(bnMedia),
    'nav.bottomnav display:flex by default, display:none inside min-width media (' + bnMedia.replace(/\s+/g, ' ').trim() + '); computed visibility needs browser');
  needsBrowser('keyboard-up 390x420: chat input visible+focused', 'focus + viewport geometry');

  /* 115-116 viewer */
  const forged = Auth && Auth.decodeToken ? Auth.decodeToken('admin.9999999999999.forged') : null;
  partial('viewer: #admin blocked (no admin UI)',
    /role\s*!==\s*'admin'|role\s*===\s*'admin'/.test(appSrc) && (forged === null || forged === undefined || (forged && forged.role !== 'admin')),
    'admin route guard in app source; auth decode of forged token=' + JSON.stringify(forged) + '; rendered block needs browser');
  partial('viewer: forms no upload control', /admin/.test(appSrc.slice(Math.max(0, appSrc.indexOf('upSave') - 2000), appSrc.indexOf('upSave') + 200)),
    'upload UI built behind admin-role code path; rendered absence needs browser');

  /* 117 seeded integrity */
  S.saveAll && S.saveAll();
  const ev = JSON.parse(storeMap['wesmart.events'] || '[]'); const pay = JSON.parse(storeMap['wesmart.payments'] || '[]');
  const ov = Object.keys((JSON.parse(storeMap['wesmart.admin'] || '{}').pkgOverrides) || {}).length;
  logic('seeded profile: 12/12 intact, 0 leftover overrides', ev.length === 12 && pay.length === 12 && ov === 0,
    'events=' + ev.length + ' payments=' + pay.length + ' overrides=' + ov + ' (store roundtrip in isolated localStorage)');

  const byCat = {};
  results.forEach(r => { byCat[r.cat] = (byCat[r.cat] || 0) + 1; });
  console.log('production-qa-acceptance: ' + results.length + ' checks classified: ' + JSON.stringify(byCat));
  const fails = results.filter(r => r.cat === 'FAIL');
  if (fails.length) { console.log('FAILURES:'); fails.forEach(f => console.log(' - ' + f.name + ' — ' + f.extra)); }
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
