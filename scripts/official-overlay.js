/* Weekly te.eg official-price overlay (2026-12-12).
   data/merged-v4.json is the immutable audited base layer (SHA-guarded in
   build.js); its embedded `official` fields freeze at the 2026-12-05 check.
   The weekly re-check writes data/official-prices.json, and every build
   path that materializes package data applies this overlay on the parsed
   copy so the site, server KB, kb-metadata and product schema all show the
   latest checked date/prices without mutating the base file.
   Only `official` is replaced — price_incl (our audited/BSS price) is never
   touched; diffs stay in the admin review queue. Packages absent from
   official-prices.json keep their base official (unverified, not removed). */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let cached = null;

function loadOfficialPrices() {
  if (cached) return cached;
  const p = path.join(ROOT, 'data/official-prices.json');
  cached = JSON.parse(fs.readFileSync(p, 'utf8'));
  return cached;
}

function applyOfficialOverlay(K) {
  const op = loadOfficialPrices();
  const prices = op.prices || {};
  let applied = 0;
  (K.systems || []).forEach((s) => {
    (s.packages || []).forEach((pkg) => {
      const off = prices[pkg.id];
      if (!off) return;
      pkg.official = {
        excl: off.excl,
        incl: off.incl,
        checked: off.checked || op.checked_at,
        note: off.note || ''
      };
      applied++;
    });
  });
  return applied;
}

module.exports = { applyOfficialOverlay: applyOfficialOverlay, loadOfficialPrices: loadOfficialPrices };
