/* Weekly te.eg official overlay: build artifacts must carry the latest
   checked date from data/official-prices.json while merged-v4 stays
   byte-immutable and price_incl is never touched. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function t(name, ok, extra) {
  if (ok) { pass++; } else { fail++; console.log('FAIL', name, extra || ''); }
}
const op = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/official-prices.json'), 'utf8'));
const baseRaw = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
t('merged-v4 SHA unchanged', crypto.createHash('sha256').update(baseRaw).digest('hex').indexOf('48efd831') === 0);
const K = JSON.parse(baseRaw);
const priceBefore = {};
K.systems.forEach((s) => (s.packages || []).forEach((p) => { priceBefore[p.id] = p.price_incl; }));
const applied = require('../scripts/official-overlay').applyOfficialOverlay(K);
t('overlay applied to every official-prices entry', applied === Object.keys(op.prices).length, applied + '/' + Object.keys(op.prices).length);
let checkedOk = true, priceOk = true, inclOk = true;
K.systems.forEach((s) => (s.packages || []).forEach((p) => {
  if (p.price_incl !== priceBefore[p.id]) priceOk = false;
  const off = op.prices[p.id];
  if (off) {
    if (!p.official || p.official.checked !== off.checked) checkedOk = false;
    if (!p.official || Math.abs(p.official.incl - Math.round(off.excl * 1.14 * 100) / 100) > 0.01) inclOk = false;
  }
}));
t('official.checked matches official-prices.json', checkedOk);
t('official.incl = excl x 1.14', inclOk);
t('price_incl untouched by overlay', priceOk);
const clientKb = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel-site/api/_client-kb.json'), 'utf8'));
const employee = JSON.parse(clientKb.text);
let siteChecked = '';
employee.systems.forEach((s) => (s.packages || []).forEach((p) => {
  if (p.official && p.official.checked > siteChecked) siteChecked = p.official.checked;
}));
t('built _client-kb carries latest checked date', siteChecked === op.checked_at, siteChecked + ' vs ' + op.checked_at);
console.log('official-overlay-test: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
