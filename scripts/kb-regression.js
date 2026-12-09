/* WE Smart 3.0 Phase 2 — post-update regression hook (publish gate).
   Runs the core batteries that guard KB changes and exits nonzero when
   any suite fails. Run before publishing any knowledge-base change:
     node scripts/kb-regression.js        (or: npm run kb:regression)
   Env overrides (used by tests/update-pipeline-test.js):
     KB_REGRESSION_SUITES=a.js,b.js  — run only these suite files
     KB_REGRESSION_SKIP_SELF=1       — drop update-pipeline-test.js from
                                       the default list (recursion guard) */
'use strict';

var cp = require('child_process');
var path = require('path');

var ROOT = path.join(__dirname, '..');

var DEFAULT_SUITES = [
  'tests/kb-phase5-e2e-test.js',
  'tests/feat-merge-test.js',
  'tests/gold-standard-eval.js',
  'tests/dialect-eval.js',
  'tests/chat-test.js',
  'tests/advisor-budget-test.js',
  'tests/server-facts-test.js',
  'tests/gold-prices-test.js',
  'tests/security-test.js',
  'tests/kb-unification-test.js',
  'tests/provenance-leak-test.js',
  'tests/billing-materialization-test.js',
  'tests/conflict-registry-test.js',
  'tests/update-pipeline-test.js',
  'tests/fn-consolidation-test.js',
  'tests/doc-intelligence-test.js',
  'tests/kb-admin-test.js'
];
var SUITE_TIMEOUT_MS = Number(process.env.KB_REGRESSION_TIMEOUT_MS || 300000);

function suitesFromEnv() {
  if (process.env.KB_REGRESSION_SUITES) {
    return process.env.KB_REGRESSION_SUITES.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  }
  var list = DEFAULT_SUITES.slice();
  if (process.env.KB_REGRESSION_SKIP_SELF === '1') {
    list = list.filter(function (s) { return s !== 'tests/update-pipeline-test.js'; });
  }
  return list;
}

function main() {
  var suites = suitesFromEnv();
  var failures = [];
  var results = [];
  suites.forEach(function (suite) {
    var file = path.isAbsolute(suite) ? suite : path.join(ROOT, suite);
    process.stdout.write('kb-regression: ' + suite + ' ... ');
    var t0 = Date.now();
    var r = cp.spawnSync(process.execPath, [file], { cwd: ROOT, encoding: 'utf8', env: process.env, timeout: SUITE_TIMEOUT_MS, killSignal: 'SIGKILL' });
    var ms = Date.now() - t0;
    var timedOut = !!(r.error && r.error.code === 'ETIMEDOUT');
    results.push({ suite: suite, status: r.status, timed_out: timedOut, ms: ms });
    if (r.status === 0 && !timedOut) {
      process.stdout.write('PASS (' + ms + 'ms)\n');
    } else {
      process.stdout.write('FAIL (exit ' + r.status + (timedOut ? ', timeout ' + SUITE_TIMEOUT_MS + 'ms' : '') + ')\n');
      failures.push(suite);
      var out = String((r.stdout || '') + (r.stderr || ''));
      var tail = out.split('\n').slice(-25).join('\n');
      process.stdout.write(tail + '\n');
    }
  });
  var report = { at: new Date().toISOString(), suites: results, failures: failures };
  try { require('fs').writeFileSync(path.join(ROOT, 'tests/kb-regression-results.json'), JSON.stringify(report, null, 2)); } catch (e) {}
  if (failures.length) {
    process.stdout.write('kb-regression: FAILED — ' + failures.length + '/' + suites.length + ' suites: ' + failures.join(', ') + '\n');
    process.exit(1);
  }
  process.stdout.write('kb-regression: ALL ' + suites.length + ' SUITES PASS\n');
}

if (require.main === module) main();

module.exports = { suitesFromEnv: suitesFromEnv, DEFAULT_SUITES: DEFAULT_SUITES };
