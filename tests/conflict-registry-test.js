/* conflict-registry-test (WE Smart 3.0 Phase 2, H2/M3/M4/M5): the
   conflict registry is the single source of truth — Gold staff-price
   matrix conflicts + Mix Plus 400 registered OPEN awaiting Amr's BSS
   numbers with displayed prices UNCHANGED; conflict-02 (Life 375)
   closed at 220GB; the duplicate Mix entry deduped; data/conflicts.json
   generated from the registry so counts agree everywhere; assistant
   disclosure fires for Gold 600 staff + Mix Plus 400 on client AND
   server with byte-identical facts parity. */
'use strict';
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const API = path.join(ROOT, 'vercel-site', 'api');

let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra ? '— ' + extra : ''); } }

(async () => {
  const meta = require(path.join(API, '_kb-metadata.json'));
  const registry = meta.registry;
  const conflicts = registry.conflicts || [];
  const byId = {};
  conflicts.forEach(c => { byId[c.id] = c; });

  /* counts: 69 canonical (25 base −1 duplicate +3 gold-staff +42 billing: 2026-12-10 OneHome adoption added 2 resolved te.eg entries and resolved conflict-06 (Tazbeet 66.34) — was 67/60/7. (23 base −1 duplicate +3 gold-staff +42 billing:
     31 uncertain packages + 11 uncertain WE Air devices) */
  t('registry counts total 69 / open 59 / resolved 10', registry.counts.total === 69 && registry.counts.open === 59 && registry.counts.resolved === 10, JSON.stringify(registry.counts));
  t('registry entries incl. duplicates 70', registry.counts.entries_including_duplicates === 70);
  const canonical = conflicts.filter(c => !c.duplicate_of);
  t('canonical entries == 69', canonical.length === 69, String(canonical.length));
  t('open canonical == 59', canonical.filter(c => c.status === 'open').length === 59);

  /* H2: Gold staff matrix-vs-package conflicts, exact values */
  [['gold-staff-600', 452.41, 451.86], ['gold-staff-890', 664.72, 663.90], ['gold-staff-1200', 891.67, 890.58]].forEach(function (row) {
    const c = byId[row[0]];
    t(row[0] + ' registered open', !!c && c.status === 'open', c && c.status);
    const s = JSON.stringify(c || {});
    t(row[0] + ' carries both values ' + row[1] + '/' + row[2], s.includes(String(row[1])) && s.includes(String(row[2])), s.slice(0, 220));
    t(row[0] + ' awaits BSS', !!c && (c.needs_bss === true || /BSS/.test(s)));
    t(row[0] + ' disclosure fires', !!c && c.disclosure && c.disclosure.fires === true, JSON.stringify(c && c.disclosure));
  });

  /* M5: Mix Plus 400 */
  const mix400 = byId['conflict-10'];
  t('conflict-10 (Mix Plus 400) open', !!mix400 && mix400.status === 'open');
  const m400 = JSON.stringify(mix400 || {});
  t('conflict-10 values 802.70 / 591.89 / 674.75', m400.includes('802.7') && m400.includes('591.89') && m400.includes('674.75'), m400.slice(0, 260));
  t('conflict-10 disclosure fires', !!mix400 && mix400.disclosure && mix400.disclosure.fires === true);

  /* M4: conflict-02 Life 375 settled at 220GB */
  const c02 = byId['conflict-02'];
  t('conflict-02 resolved', !!c02 && c02.status === 'resolved', c02 && c02.status);
  t('conflict-02 adopted 220GB', !!c02 && JSON.stringify(c02).includes('220'), JSON.stringify(c02 || {}).slice(0, 220));

  /* M3 dedupe: one canonical Mix prices entry */
  const dup = byId['mix-prices-p54-p191'];
  t('duplicate Mix entry flagged duplicate_of conflict-14', !!dup && dup.duplicate_of === 'conflict-14', JSON.stringify(dup || {}).slice(0, 160));
  const mixCanonical = canonical.filter(c => /أسعار WE Mix/.test(c.topic || c.title || ''));
  t('exactly one canonical Mix prices entry', mixCanonical.length === 1, String(mixCanonical.length));

  /* single source: generated conflicts.json + payload agree with registry */
  const conflictsJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'conflicts.json'), 'utf8'));
  t('data/conflicts.json length == canonical registry', conflictsJson.length === canonical.length, conflictsJson.length + ' vs ' + canonical.length);
  const clientKb = JSON.parse(JSON.parse(fs.readFileSync(path.join(API, '_client-kb.json'), 'utf8')).text);
  t('employee payload conflicts == registry projection', clientKb.conflicts.length === canonical.length, String(clientKb.conflicts.length));
  t('employee projection carries no internal values/pages', !JSON.stringify(clientKb.conflicts).includes('"pages"') && !JSON.stringify(clientKb.conflicts).includes('source_ref'));
  const registryFile = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'conflict-registry.json'), 'utf8'));
  t('data/conflict-registry.json matches server registry counts', registryFile.counts && registryFile.counts.total === 69);

  /* displayed prices UNCHANGED (conflicts registered, never auto-fixed) */
  const merged = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'merged-v4.json'), 'utf8'));
  function pkg(id) { let f = null; merged.systems.forEach(s => (s.packages || []).concat(s.devices || []).forEach(p => { if (p.id === id) f = p; })); return f; }
  t('Mix Plus 400 shown price still 802.70', pkg('mixplus-400').price_incl === 802.7, String(pkg('mixplus-400').price_incl));
  t('Gold 600 staff50 still 452.41', pkg('gold-home-600').staff50_price_incl === 452.41);
  t('Gold 600 price_incl still 751.86', pkg('gold-home-600').price_incl === 751.86);

  /* disclosure fires in server facts */
  const factstore = require(path.join(API, '_factstore.js'));
  const KB = require(path.join(API, '_kb.js'));
  factstore._reset(); await KB.refreshFactOverrides(true);
  const g600 = KB.factsForRequest('سعر WE Gold 600');
  t('server facts Gold 600: both staff values + قيد التأكيد', g600.includes('452.41') && g600.includes('451.86') && g600.includes('قيد التأكيد'), g600.slice(0, 400));
  const mp400 = KB.factsForRequest('سعر WE Mix Plus 400');
  t('server facts Mix Plus 400: shown + computed + تنبيه تعارض', mp400.includes('802.7') && mp400.includes('674.75') && mp400.includes('تنبيه تعارض'), mp400.slice(0, 400));

  /* client disclosure + byte-identical facts parity */
  const storeMap = {};
  global.localStorage = {
    getItem: k => (k in storeMap ? storeMap[k] : null),
    setItem: (k, v) => { storeMap[k] = String(v); },
    removeItem: k => { delete storeMap[k]; }
  };
  /* production client payload carries the weekly official overlay; mirror it */
  const K = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'merged-v4.json'), 'utf8'));
  require(path.join(ROOT, 'scripts/official-overlay')).applyOfficialOverlay(K);
  const dataTxt = JSON.stringify(K);
  global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
  const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
  require(path.join(ROOT, 'vercel-site/js/search.js'));
  require(path.join(ROOT, 'vercel-site/js/advisor.js'));
  const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
  await S.loadKnowledge();
  const goldPkg = S.getPackage('gold-home-600');
  const disc = S.disclosureFor(goldPkg);
  t('client disclosureFor Gold 600 fires with both values', !!disc && disc.includes('452.41') && disc.includes('451.86'), String(disc));
  const mixPkg = S.getPackage('mixplus-400');
  const discM = S.disclosureFor(mixPkg);
  t('client disclosureFor Mix Plus 400 fires', !!discM && discM.includes('674.75'), String(discM));
  const lifePkg = S.getPackage('life-375') || S.getPackage('we-life-375');
  t('no disclosure for settled Life 375', !S.disclosureFor(lifePkg || { id: 'x' }));

  ['سعر WE Gold 600', 'سعر WE Mix Plus 400'].forEach(function (q) {
    const fm = Chat.factsMeta(S, q);
    const serverText = KB.renderFacts(KB.sanitizeMeta(fm.meta));
    t('facts parity [' + q + ']', serverText === fm.text, 'client=' + fm.text.slice(0, 160) + ' || server=' + serverText.slice(0, 160));
    t('client facts disclose [' + q + ']', fm.text.includes('تنبيه تعارض'), fm.text.slice(0, 200));
  });

  /* chat answer surfaces the warning (not buried under price_confirmed) */
  const ans = Chat.answer(S, 'سعر WE Gold 600', {});
  t('chat answer shows conflict warning for Gold 600', /chat-warn|قيد التأكيد/.test(ans.html), ans.html.slice(0, 300));
  const ansM = Chat.answer(S, 'سعر WE Mix Plus 400', {});
  t('chat answer shows conflict warning for Mix Plus 400', /chat-warn|تنبيه تعارض|تعارض في بيانات الشركة/.test(ansM.html), ansM.html.slice(0, 300));

  console.log('conflict-registry-test: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('conflict-registry-test crashed:', e); process.exit(1); });
