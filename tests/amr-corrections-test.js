/* amr-corrections-test (2026-12-10): Amr's phone corrections round —
   (1) billing type changed for the WHOLE system from OUTSIDE (system
   card + system page header, one tap), not from inside packages;
   (2) assistant robot = compact movable icon only, no white band.
   Amr's scenario: from the systems list, change a system's type ->
   it appears under the new section, assistant/search filters respect
   it, and it survives reload/sync. */
'use strict';
const fs = require('fs');
const path = require('path');
const { boot } = require('./helpers/phase5-harness');

let pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + String(extra).slice(0, 400) : ''); }
}
function clone(x) { return JSON.parse(JSON.stringify(x)); }

(async () => {
  const H = await boot();
  const { S, Search, KB } = H;
  global.WEUI = global.WEUI || { esc: s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), $: () => null, $all: () => [], rerender: () => {} };
  const Admin = require(path.join(H.ROOT, 'vercel-site/js/admin.js'));
  const src = fs.readFileSync(path.join(H.ROOT, 'app-v2-source.js'), 'utf8');
  const css = fs.readFileSync(path.join(H.ROOT, 'vercel-site/css/style.css'), 'utf8');

  /* ---------- 1. outside control exists where Amr asked ---------- */
  t('outside: billingOutsideHtml defined + admin-gated', src.includes('function billingOutsideHtml(sys)') && src.includes("if (!isAdmin() || sys.division === 'GF'"));
  t('outside: mounted on the system card (systems list)', src.includes("'</div>' + billingOutsideHtml(sys) + '</div>'"));
  t('outside: mounted in the system page header (keystrip)', src.includes('trustSummaryHtml(sys) + billingOutsideHtml(sys)'));
  t('outside: card click never navigates when tapping the control', src.includes("closest('[data-billctl]')") && src.includes('bindBillingOutside(root)'));
  t('outside: admin exposes one-tap setter + binder', typeof Admin.setSystemBilling === 'function' && typeof Admin.bindBillingSeg === 'function');
  const seg = Admin.billingSegmented('we-mix', 'bill');
  t('outside: segmented offers كارت/فاتورة/شركات for the whole system', seg.includes('data-billseg="we-mix:card"') && seg.includes('data-billseg="we-mix:bill"') && seg.includes('data-billseg="we-mix:corp"') && seg.includes('كارت Prepaid') && seg.includes('فاتورة Postpaid'));
  t('outside: confirmed badge «✅ مؤكد يدويًا» after Amr sets it', src.includes('✅ مؤكد يدويًا'));
  t('outside: bulk queue kept as secondary view', src.includes("🧾 تصنيف الفوترة") || fs.readFileSync(path.join(H.ROOT, 'vercel-site/js/admin.js'), 'utf8').includes('🧾 تصنيف الفوترة'));
  t('outside: package exception stays secondary in package editor', fs.readFileSync(path.join(H.ROOT, 'vercel-site/js/admin.js'), 'utf8').includes('استثناء للباقة دي بس'));

  /* ---------- 2. Amr's scenario: change type from the list ---------- */
  async function applyLayer(layer, why) {
    const r = await H.factsPost({ action: 'apply-layer', layer, numSynced: true, why: why || 'billing_classify' });
    if (!r.body || !r.body.ok) throw new Error('apply-layer failed: ' + JSON.stringify(r.body));
    return r.body;
  }
  async function reload() { await H.reloadOnce(); }
  function layerWith(mut) { const l = clone(S.state.admin); mut(l); return l; }

  await reload();
  const sys = S.getSystem('we-mix');
  const pkg = (sys.packages || [])[0];
  const div = sys.division;
  const countsBefore = S.divisionGroupCounts(div);
  t('scenario: WE Mix starts in فاتورة section, unconfirmed', S.systemGroups(sys).includes('bill') && S.systemBillingState(sys).confirmed === false, JSON.stringify(S.systemBillingState(sys)));

  /* exactly what the outside one-tap control persists (setSystemBilling) */
  await applyLayer(layerWith(l => {
    const so = l.sysOverrides['we-mix'] || {};
    so.billing_group = 'card'; so.billing_confirmed = true; so._updated_at = '2026-12-10';
    l.sysOverrides['we-mix'] = so;
  }), 'billing_classify');
  await reload();

  const sys2 = S.getSystem('we-mix');
  t('scenario: system now under كارت section only', JSON.stringify(S.systemGroups(sys2)) === '["card"]', JSON.stringify(S.systemGroups(sys2)));
  const countsAfter = S.divisionGroupCounts(div);
  t('scenario: section counts moved with it', countsAfter.card.systems === countsBefore.card.systems + 1 && countsAfter.bill.systems === countsBefore.bill.systems - 1, JSON.stringify({ countsBefore, countsAfter }));
  t('scenario: confirmed + source «تصنيف يدوي — عمرو»', S.systemBillingState(sys2).confirmed === true && S.groupBasis(S.getPackage(pkg.id), sys2).basis === 'تصنيف يدوي — عمرو');
  const srv = KB._loadKb().systems.find(s => s.id === 'we-mix');
  t('scenario: server (assistant) group agrees', KB._groupOfPackage(srv.packages.find(p => p.id === pkg.id), srv) === 'card');
  const cardSearch = Search.searchAll(S, 'ميكس كارت', {});
  const billSearch = Search.searchAll(S, 'ميكس فاتورة', {});
  t('scenario: كارت search finds it, فاتورة search excludes it',
    JSON.stringify(cardSearch.packages || []).includes(pkg.id) && !JSON.stringify(billSearch.packages || []).includes(pkg.id));
  const a = H.answer('سعر WE Mix 250');
  t('scenario: assistant answers the moved system correctly', JSON.stringify(a).includes('357.50'), JSON.stringify(a).slice(0, 300));
  const filtCard = Search.searchAll(S, 'ميكس', { billing: 'card' });
  const filtBill = Search.searchAll(S, 'ميكس', { billing: 'bill' });
  t('scenario: billing filter (assistant retrieval) respects the outside set',
    JSON.stringify(filtCard.packages || []).includes(pkg.id) && !JSON.stringify(filtBill.packages || []).includes(pkg.id));
  t('scenario: client/server facts parity after the move', H.parity('سعر WE Mix 250').equal);

  /* survives another reload (sync) + re-import materialization */
  await reload();
  t('scenario: survives reload/sync', JSON.stringify(S.systemGroups(S.getSystem('we-mix'))) === '["card"]');
  const basePkg = S.state.K.systems.find(s => s.id === 'we-mix').packages.find(p => p.id === pkg.id);
  const saved = basePkg.billing_group; basePkg.billing_group = 'bill';
  t('scenario: manual type survives re-import materialization', S.groupOfPackage(S.getPackage(pkg.id), S.getSystem('we-mix')) === 'card');
  basePkg.billing_group = saved;

  /* ---------- 3. movable robot FAB, no white band ---------- */
  t('fab: compact 52px circle, touch-action none', /#aiFab\{width:52px;height:52px;inset-inline-end:12px;bottom:calc\(94px[^}]*touch-action:none/.test(css));
  t('fab: no reserve strip / white band (nav-only 88px reserve)', /padding-bottom:calc\(88px \+ env\(safe-area-inset-bottom\)\)/.test(css) && !/padding-bottom:calc\(178px/.test(css) && !/fab-greet-open\{padding-bottom:calc\(254px/.test(css));
  t('fab: content scrolls clear (140px bottom scroll padding)', /#view\{padding-bottom:140px\}/.test(css));
  t('fab: drag + snap-to-edge + persisted position', src.includes('initFabDrag') && src.includes('setPointerCapture') && src.includes('wesmart.fabPos') && src.includes("edge: edge"));
  t('fab: clamped above nav / below header', src.includes('FAB_NAV_RESERVE = 88') && src.includes('fabClampTop'));
  t('fab: dodges interactive elements on scroll-stop', src.includes('fabDodge') && src.includes('fab-scrolling'));
  t('fab: tap still opens assistant, drag does not', src.includes('fab._dragged') && src.includes("advMode = 'chat'; go('advisor')"));
  t('fab: keyboard arrows move it (a11y)', src.includes("'ArrowUp'") && src.includes("'ArrowLeft'"));
  t('fab: greeting never reserves layout space', !src.includes("classList.add('fab-greet-open')"));
  t('fab: outside billing control styles (44px targets via .adm-seg)', /\.we-billctl\{/.test(css) && /\.adm-seg \.btn\{min-height:44px/.test(css));

  console.log('amr-corrections: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
