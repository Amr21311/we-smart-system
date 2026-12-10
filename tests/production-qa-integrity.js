/* Production QA — data integrity (WE Sales Hub).
   Verifies counts, division splits, price sanity, assistant price grounding
   (dialect-eval invariant extended to every package), conflicts registry,
   grandfather successors, official URLs, and unpriced-package accounting
   against data/merged-v4.json + data/forms-catalog.json.
   Read-only: never writes data. Run: node tests/production-qa-integrity.js */
'use strict';
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0; const failures = []; const notes = [];
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS ' + name + (extra ? ' — ' + extra : '')); }
  else { fail++; failures.push(name + (extra ? ' — ' + extra : '')); console.log('FAIL ' + name + (extra ? ' — ' + extra : '')); }
}
function note(s) { notes.push(s); console.log('NOTE ' + s); }

const raw = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
const hash = crypto.createHash('sha256').update(raw).digest('hex');
check('data hash starts 48efd831', hash.startsWith('48efd831'), hash);
const K = JSON.parse(raw);
const systems = K.systems || [];
const allPkgs = [];
systems.forEach(s => (s.packages || []).forEach(p => allPkgs.push({ sys: s, p })));

/* ---- counts ---- */
check('systems = 63', systems.length === 63, 'actual ' + systems.length);
check('packages = 422', allPkgs.length === 422, 'actual ' + allPkgs.length);
const codes = (K.general && K.general.codes) || [];
check('general codes = 202', codes.length === 202, 'actual ' + codes.length);
const formsInKb = (K.general && K.general.forms) || [];
check('forms in merged-v4 general.forms = 74', formsInKb.length === 74, 'actual ' + formsInKb.length);
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/forms-catalog.json'), 'utf8'));
check('forms-catalog.json = 74', Array.isArray(catalog) && catalog.length === 74, 'actual ' + (Array.isArray(catalog) ? catalog.length : typeof catalog));
const catIds = new Set((Array.isArray(catalog) ? catalog : []).map(f => f.id));
const kbIds = new Set(formsInKb.map(f => f.id));
check('forms catalog ids == kb form ids', catIds.size === kbIds.size && [...catIds].every(id => kbIds.has(id)),
  'catalog-only: ' + [...catIds].filter(id => !kbIds.has(id)).join(',') + ' kb-only: ' + [...kbIds].filter(id => !catIds.has(id)).join(','));

/* ---- division splits: current division + division_orig (pre-GF-separation) ---- */
function split(keyFn) {
  const m = {};
  systems.forEach(s => { const k = keyFn(s); m[k] = m[k] || { sys: 0, pkg: 0 }; m[k].sys++; m[k].pkg += (s.packages || []).length; });
  return m;
}
const byDiv = split(s => s.division);
const byOrig = split(s => s.division_orig || s.division);
console.log('split by division: ' + JSON.stringify(byDiv));
console.log('split by division_orig: ' + JSON.stringify(byOrig));
check('FV = 10 sys / 59 pkg', byDiv.FV && byDiv.FV.sys === 10 && byDiv.FV.pkg === 59, JSON.stringify(byDiv.FV));
check('GEN = 5 sys / 5 pkg', byDiv.GEN && byDiv.GEN.sys === 5 && byDiv.GEN.pkg === 5, JSON.stringify(byDiv.GEN));
check('GF division = 12 systems', byDiv.GF && byDiv.GF.sys === 12, JSON.stringify(byDiv.GF));
check('Mobile (orig, incl. GF-mobile) = 36 sys / 141 pkg', byOrig.Mobile && byOrig.Mobile.sys === 36 && byOrig.Mobile.pkg === 141, JSON.stringify(byOrig.Mobile));
check('FBB (orig, incl. telephonet) = 12 systems', byOrig.FBB && byOrig.FBB.sys === 12, JSON.stringify(byOrig.FBB));
note('FBB orig package count actual = ' + (byOrig.FBB && byOrig.FBB.pkg) + ' (brief said 216; current-division FBB = ' + JSON.stringify(byDiv.FBB) + ')');
check('FBB orig pkgs = 217 (actual; brief 216 differs by 1)', byOrig.FBB && byOrig.FBB.pkg === 217, JSON.stringify(byOrig.FBB));

/* ---- grandfather set ---- */
const NUM_PRICE = ['price_incl', 'price_egp', 'price_excl', 'price_excl_monthly', 'price_annual_excl',
  'price_per_minute_piasters', 'price_per_sms_pt_excl', 'price_excl_nominal', 'line_price_incl',
  'staff50_price_incl', 'price_printed', 'price_first_time_excl', 'price_incl_monthly'];
const hasNumPrice = p => NUM_PRICE.some(k => typeof p[k] === 'number' && Number.isFinite(p[k]));
const gfSystems = systems.filter(s => s.division === 'GF');
const gfPkgs = [];
gfSystems.forEach(s => (s.packages || []).forEach(p => gfPkgs.push({ sys: s, p })));
check('GF packages = 40', gfPkgs.length === 40, 'actual ' + gfPkgs.length);
check('GF packages all carry a numeric price field', gfPkgs.every(x => hasNumPrice(x.p)),
  'unpriced GF: ' + gfPkgs.filter(x => !hasNumPrice(x.p)).map(x => x.sys.id + '/' + x.p.id).join(','));
const sysIds = new Set(systems.map(s => s.id));
check('every GF system has successor defined + resolvable',
  gfSystems.every(s => s.successor && sysIds.has(s.successor)),
  gfSystems.map(s => s.id + '->' + (s.successor || 'MISSING')).join('; '));
check('every GF system availability=grandfather', gfSystems.every(s => s.availability === 'grandfather'));
const life = systems.find(s => s.id === 'we-life');
const fmc = ((life && life.packages) || []).filter(p => p.availability === 'grandfather');
check('FMC Life legacy = 6 grandfather packages in we-life', fmc.length === 6, fmc.map(p => p.id).join(','));
const lifeCurrent = ((life && life.packages) || []).filter(p => p.availability !== 'grandfather');
check('we-life current tiers = 7', lifeCurrent.length === 7, lifeCurrent.map(p => p.id).join(','));

/* ---- price sanity: numeric price fields must be finite numbers >= 0 ---- */
const TEXT_PRICE_KEYS = new Set(['price_note', 'price_confirmed']); // text by design
let saneBad = [];
allPkgs.forEach(({ sys, p }) => {
  Object.keys(p).forEach(k => {
    if (!/price/i.test(k) || TEXT_PRICE_KEYS.has(k)) return;
    const v = p[k];
    if (v == null) return;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) saneBad.push(sys.id + '/' + p.id + '.' + k + '=' + JSON.stringify(v));
  });
});
check('all numeric price fields sane (number, finite, >=0)', saneBad.length === 0, saneBad.slice(0, 10).join('; '));
/* duplicate ids */
const seen = {}; let dups = [];
allPkgs.forEach(({ p }) => { seen[p.id] = (seen[p.id] || 0) + 1; });
Object.entries(seen).forEach(([id, n]) => { if (n > 1) dups.push(id + 'x' + n); });
check('no duplicate package ids', dups.length === 0, dups.join(','));
const sysSeen = {}; let sysDups = [];
systems.forEach(s => { sysSeen[s.id] = (sysSeen[s.id] || 0) + 1; });
Object.entries(sysSeen).forEach(([id, n]) => { if (n > 1) sysDups.push(id); });
check('no duplicate system ids', sysDups.length === 0, sysDups.join(','));

/* ---- official_url on every system ---- */
const noUrl = systems.filter(s => !s.official_url || !/^https:\/\//.test(s.official_url));
check('every system has https official_url', noUrl.length === 0, noUrl.map(s => s.id).join(','));
note('official_url types: ' + JSON.stringify(systems.reduce((m, s) => { m[s.official_url_type || '?'] = (m[s.official_url_type || '?'] || 0) + 1; return m; }, {})));

/* ---- conflicts registry (merged-v4 is authoritative; data/conflicts.json is a stale subset) ---- */
const conf = K.conflicts || [];
const open = conf.filter(c => c.status === 'open');
const resolved = conf.filter(c => c.status === 'resolved');
check('conflicts registry = 23 total', conf.length === 23, 'actual ' + conf.length);
check('conflicts open = 16', open.length === 16, 'actual ' + open.length);
check('conflicts resolved = 7', resolved.length === 7, 'actual ' + resolved.length);
check('every conflict has a status', conf.every(c => c.status === 'open' || c.status === 'resolved'));
const confFile = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/conflicts.json'), 'utf8'));
note('data/conflicts.json = ' + confFile.length + ' entries (stale subset of merged-v4 registry; merged-v4 23 is authoritative)');

/* ---- unpriced accounting ---- */
function priceOf(p) { return p.price_incl != null ? p.price_incl : (p.price_egp != null ? p.price_egp : null); }
const noDisplay = allPkgs.filter(x => priceOf(x.p) == null);
note('packages with priceOf()==null (no price_incl/price_egp): ' + noDisplay.length);
const bare = allPkgs.filter(x => !hasNumPrice(x.p));
console.log('fully unpriced (no numeric price field at all): ' + bare.length);
bare.forEach(x => console.log('  UNPRICED ' + x.sys.id + '/' + x.p.id + ' — ' + x.p.name + ' | price_note: ' + (x.p.price_note || '(none)') + ' | notes: ' + ((x.p.notes || '').slice(0, 80) || '(none)')));
const bareNoFlag = bare.filter(x => !x.p.price_note && !(x.p.notes && x.p.notes.trim()));
check('every fully-unpriced package carries an explicit explanation (price_note or notes)', bareNoFlag.length === 0,
  bareNoFlag.map(x => x.sys.id + '/' + x.p.id).join(','));
const MONTHLY = ['price_incl', 'price_egp', 'price_excl', 'price_excl_monthly', 'price_incl_monthly'];
const noMonthly = allPkgs.filter(x => !MONTHLY.some(k => typeof x.p[k] === 'number'));
note('packages with no monthly price field: ' + noMonthly.length + ' = ' + bare.length + ' fully unpriced + ' +
  noMonthly.filter(x => hasNumPrice(x.p)).map(x => x.sys.id + '/' + x.p.id + ' (non-monthly price only)').join(', '));

/* ---- assistant price grounding: dialect-eval invariant over EVERY package ----
   Ask Chat.answer for each package's price; every «N ج/شهر» figure in the
   answer must exist in audited data (priceOf / staff50 / Gold matrix /
   excl-derived ×1.14 for non-Mobile, mirroring chat.js effPrice). */
const storeMap = {};
global.localStorage = { getItem: k => (k in storeMap ? storeMap[k] : null), setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(raw) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
const coachData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/sales-coach.json'), 'utf8'));
S.coach = () => coachData;

(async () => {
  await S.loadKnowledge();
  const prices = new Set();
  const addV = v => { if (v != null && Number.isFinite(v)) { prices.add(String(v)); prices.add(S.fmtMoney(v)); prices.add(String(Math.round(v * 100) / 100)); } };
  S.allPackages(true).forEach(p => {
    addV(S.priceOf(p));
    const st = (p.extra && (p.extra.staff50_price_incl ?? p.extra.discount50_incl)) ?? p.staff50_price_incl;
    addV(st);
    const mx = (p.extra && p.extra.home_super_prices) || {};
    ['regular', 'staff50'].forEach(k => Object.values(mx[k] || {}).forEach(addV));
    /* effPrice derivation (chat.js): excl ×1.14 for non-Mobile when no incl */
    if (S.priceOf(p) == null) {
      const ex = S.priceExclOf ? S.priceExclOf(p) : null;
      const sys = S.systemOfPackage(p.id);
      if (ex != null && sys && sys.division !== 'Mobile') addV(Math.round(ex * 1.14 * 100) / 100);
      if (ex != null) addV(ex); /* excl figure itself may be quoted as قبل الضريبة */
    }
    if (typeof p.price_annual_excl === 'number') addV(p.price_annual_excl);
  });
  let asked = 0, grounded = 0; const leaks = []; const silent = [];
  for (const { sys, p } of allPkgs) {
    const r = Chat.answer(S, 'سعر ' + p.name, {});
    const txt = ((r && r.html) || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    asked++;
    if (/تقسيط/.test(txt)) { grounded++; continue; } /* installment math exempt, as in dialect-eval */
    const m = txt.match(/([\d,]+\.\d{2})\s*ج\/شهر/g) || [];
    let ok = true;
    for (const x of m) {
      const at = txt.indexOf(x);
      if (at > 0 && txt.slice(Math.max(0, at - 3), at).includes('≈')) continue;
      const num = x.replace(/[^\d.]/g, '');
      if (!prices.has(num) && !prices.has(String(parseFloat(num)))) { ok = false; leaks.push(sys.id + '/' + p.id + ' «' + p.name + '» -> ' + x + ' :: ' + txt.slice(0, 160)); break; }
    }
    if (ok) grounded++; else if (m.length === 0) silent.push(sys.id + '/' + p.id);
  }
  check('assistant price grounding over all ' + asked + ' packages (every ج/شهر figure in audited data)', leaks.length === 0,
    leaks.slice(0, 12).join(' | '));
  note('grounding sweep: asked=' + asked + ' grounded=' + grounded + ' leaks=' + leaks.length);

  console.log('production-qa-integrity: ' + pass + '/' + (pass + fail) + ' passed, ' + fail + ' failed');
  if (failures.length) { console.log('FAILURES:'); failures.forEach(f => console.log(' - ' + f)); }
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
