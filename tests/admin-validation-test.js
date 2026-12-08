/* Admin numeric-validation tests — run: node tests/admin-validation-test.js
   Permanent regression for the live defect of 2026-12-08: typing «abc» in
   «السعر شامل الضريبة» (WE Ardy 40, 45.6) saved as null instead of being
   blocked, because type=number sanitized the text to '' and the old
   validator skipped empty values. The fix renders numeric fields as text
   inputs (inputmode=decimal) and validates the raw text strictly. */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + extra : ''); }
}

const Admin = require(path.join(ROOT, 'vercel-site/js/admin.js'));
const parse = Admin.parseAdminNumber;
const validate = Admin.validateNumericValue;

/* ---- parser: strict decimals only ---- */
check('parse: 45.6 ok', parse('45.6').ok && parse('45.6').value === 45.6);
check('parse: 0 ok (zero prices exist in the data model)', parse('0').ok && parse('0').value === 0);
check('parse: abc rejected (the live defect)', !parse('abc').ok);
check('parse: 12abc rejected', !parse('12abc').ok);
check('parse: 1e rejected', !parse('1e').ok);
check('parse: 1e5 rejected (no scientific notation)', !parse('1e5').ok);
check('parse: 1.2.3 rejected', !parse('1.2.3').ok);
check('parse: NaN rejected', !parse('NaN').ok);
check('parse: Infinity rejected', !parse('Infinity').ok);
check('parse: empty is empty, not a number', parse('').ok && parse('').empty && parse('  ').empty);
check('parse: Arabic-Indic digits normalized', parse('٤٥٫٦').ok && parse('٤٥٫٦').value === 45.6);
check('parse: spaces trimmed', parse(' 57.46 ').ok && parse(' 57.46 ').value === 57.46);
check('parse: .5 accepted', parse('.5').ok && parse('.5').value === 0.5);

/* ---- field rules (base = WE Ardy 40: price_incl 45.6, price_excl 40) ---- */
check('rule: abc in price_incl blocked (exact live scenario)', validate('price_incl', 'abc', 45.6) === 'not-a-number');
check('rule: clearing price_incl that has a value blocked', validate('price_incl', '', 45.6) === 'price-required');
check('rule: clearing price_excl that has a value blocked', validate('price_excl', '', 40) === 'price-required');
check('rule: negative price blocked', validate('price_incl', '-5', 45.6) === 'negative');
check('rule: negative quota blocked', validate('quota_gb', '-1', 100) === 'negative');
check('rule: valid price edit allowed', validate('price_incl', '50.25', 45.6) === '');
check('rule: zero price allowed (model has 0-priced packages)', validate('price_incl', '0', 45.6) === '');
check('rule: clearing optional deposit allowed (null is legitimate)', validate('deposit', '', 300) === '');
check('rule: clearing optional quota allowed', validate('quota_gb', '', 100) === '');
check('rule: empty price on unpriced package allowed (add/edit unpriced)', validate('price_incl', '', null) === '');
check('rule: abc in optional field blocked too', validate('deposit', 'abc', null) === 'not-a-number');
check('rule: extra price-like field required-if-present', validate('staff50_price_incl', '', 452.41) === 'price-required');
check('rule: Arabic digits price edit allowed', validate('price_incl', '٤٥٫٦', 45.6) === '');

/* ---- error messages name the field ---- */
check('msg: not-a-number names the field', Admin.numericErrorMessage('price_incl', 'not-a-number').includes('السعر شامل الضريبة'));
check('msg: price-required explains restore path', Admin.numericErrorMessage('price_incl', 'price-required').includes('استعادة الأصلي'));
check('msg: negative explains >= 0', Admin.numericErrorMessage('quota_gb', 'negative').includes('صفر أو أكبر'));

/* ---- wiring: editors use raw-text numeric inputs + strict parser ---- */
const src = fs.readFileSync(path.join(ROOT, 'vercel-site/js/admin.js'), 'utf8');
check('wire: no type=number numeric inputs remain in admin editors', !src.includes('type="number"'));
check('wire: numeric inputs are text + inputmode=decimal + data-num', (src.match(/data-num="1"/g) || []).length >= 2 && src.includes('inputmode="decimal"'));
check('wire: package save validates with true-original base values', src.includes("invalidNumberField($('#modalRoot'), function (k) { return rawBase[k]; })") && src.includes('rawBase'));
check('wire: add-package save validates', src.includes("invalidNumberField($('#modalRoot'), null)"));
check('wire: saves parse via parseAdminNumber, never parseFloat', src.includes('parseAdminNumber(v).value') && !src.includes('parseFloat('));
check('wire: blocked save focuses + marks the field', src.includes("setAttribute('aria-invalid', 'true')") && src.includes('bad.input.focus()'));
check('wire: validator no longer relies on validity.badInput', !src.includes('validity.badInput'));

console.log('\nADMIN VALIDATION TEST: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
