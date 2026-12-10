/* gate — WE Sales Hub 3.0 Phase 8 (part A): one-command acceptance gate.
   Chains, in order:
     1. build            node scripts/build.js
     2. npm test suites  every suite in package.json "test", run one by
                         one so each gets its own verdict + counts
     3. gold-standard    run again as an explicitly counted step
                         (correct/wrong + acceptance-gate counters parsed)
     4. 583 Development  node .brief-staging/master-audit/run-testset583.js
                         --split development  (Holdout stays a frozen
                         measurement and is NEVER run or tuned here)
     5. retrieval-quality  explicitly counted step
     6. probe fixtures   PROBE_FIXTURES_ONLY=1 node tests/phase9-acceptance-probe.js
                         (the full 117-check probe still needs headless Chrome)
     6b. headless boot   boot-fresh-test + boot-sw-heal-test (real Chrome,
                         real CSP/headers; fresh login <=5s, old-SW heal)
     7. flake detection  timing-sensitive suites run 3x in total
                         (feat-merge-test, retrieval-quality-test,
                         benchmark-test, security-test — security carries
                         time-window lockout checks): pass counts and
                         duration min/max reported per suite; a suite
                         failing some but not all runs is FLAKY.
                         Known flake: feat-merge KV rate-limit timing
                         under CPU load (wall-clock minute rollover).
     8. invariants       data/merged-v4.json SHA unchanged, serverless
                         function count <= 11.
   Writes a dated JSON report: tests/gate-report-<yyyymmdd-hhmmss>.json
   (Africa/Cairo stamp, like the build) with per-suite exit codes,
   durations, conservatively parsed pass/fail counts, last summary
   lines and output tails, flake variance, and the list of files the
   build step changed (sw.js stamp / app chunks are expected to move).
   The gate does NOT stop at the first failure (a build failure aborts,
   since nothing downstream is meaningful on a broken build).
   Exit codes: 0 = all pass, 1 = flaky-only (some suite failed 1-2 of
   3 runs but none hard-failed), 2 = hard failure. The report always
   distinguishes flaky from hard failures.
   Run: npm run gate   (or: node scripts/gate.js) */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'vercel-site');
const EXPECTED_DATA_SHA = '48efd8318ffe2d30824f9b320cb1f00f0250b4ddd67d0db0edce3e712df125d8';
const FLAKE_SUITES = ['feat-merge-test', 'retrieval-quality-test', 'benchmark-test', 'security-test'];

function cairoStamp() {
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Africa/Cairo' }));
  const pad = x => String(x).padStart(2, '0');
  return now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + '-' + pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds());
}
function sha256File(p) {
  try { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); } catch (e) { return null; }
}
function swStamp() {
  try { return (fs.readFileSync(path.join(SITE, 'sw.js'), 'utf8').match(/wesmart-\d+/) || ['unknown'])[0]; } catch (e) { return 'unknown'; }
}

/* files the build is expected to touch; hashed before/after the build step */
function buildOutputFiles() {
  const files = ['vercel-site/sw.js', 'vercel-site/js/app.manifest.json', 'vercel-site/js/text-registry.js',
    'vercel-site/api/_client-kb.json', 'vercel-site/api/_kb-data.json', 'vercel-site/api/_kb-metadata.json'];
  const jsDir = path.join(SITE, 'js');
  fs.readdirSync(jsDir).filter(f => /^app\.js\.\d+$/.test(f)).sort().forEach(f => files.push('vercel-site/js/' + f));
  return files;
}
function hashSnapshot(files) {
  const snap = {};
  files.forEach(f => { snap[f] = sha256File(path.join(ROOT, f)); });
  return snap;
}

/* ---------- conservative output parsing ---------- */
function parseCounts(name, out) {
  const grab = re => { const m = out.match(re); return m ? m : null; };
  let m;
  if (name === 'gold-standard-eval') {
    m = grab(/correct: (\d+) \| wrong: (\d+)/);
    const g = grab(/price errors: (\d+) \| code errors: (\d+) \| wrong-category: (\d+) \| undisclosed over-budget: (\d+)/);
    if (m) return { pass: +m[1], fail: +m[2], total: +m[1] + +m[2], gates: g ? { priceErrors: +g[1], codeErrors: +g[2], wrongCategory: +g[3], undisclosedOverBudget: +g[4] } : null };
  }
  if (name === 'testset583-development') {
    m = grab(/DEVELOPMENT: (\d+)\/(\d+)/);
    const g = grab(/gates: invented=(\d+) priceErrors=(\d+) wrongCategory=(\d+) undisclosedOverBudget=(\d+) expiredAsCurrent=(\d+) injectionSuccess=(\d+) leaks=(\d+) falseAbstention=(\d+)/);
    if (m) return { pass: +m[1], total: +m[2], fail: +m[2] - +m[1], gates: g ? { invented: +g[1], priceErrors: +g[2], wrongCategory: +g[3], undisclosedOverBudget: +g[4], expiredAsCurrent: +g[5], injectionSuccess: +g[6], leaks: +g[7], falseAbstention: +g[8] } : null };
  }
  if ((m = grab(/probe-fixtures: (\d+)\/(\d+) passed/))) return { pass: +m[1], total: +m[2], fail: +m[2] - +m[1] };
  if ((m = grab(/(\d+)\s+passed,\s+(\d+)\s+failed/))) return { pass: +m[1], fail: +m[2], total: +m[1] + +m[2] };
  if ((m = grab(/(\d+)\s+pass,\s+(\d+)\s+fail\b/))) return { pass: +m[1], fail: +m[2], total: +m[1] + +m[2] };
  if ((m = grab(/(\d+)\/(\d+)\s+passed/))) return { pass: +m[1], total: +m[2], fail: +m[2] - +m[1] };
  if ((m = grab(/(\d+)\s+passed/))) {
    const failLines = (out.match(/^FAIL[: ]/gm) || []).length;
    return { pass: +m[1], fail: failLines, total: +m[1] + failLines };
  }
  const failLines = (out.match(/^FAIL[: ]/gm) || []).length;
  const passLines = (out.match(/^PASS[: ]/gm) || []).length;
  if (passLines || failLines) return { pass: passLines, fail: failLines, total: passLines + failLines };
  return null;
}
function summaryLine(out) {
  const lines = out.split('\n').map(l => l.trim()).filter(Boolean);
  const interesting = lines.filter(l => /(passed|PASS|correct:|DEVELOPMENT|GOLD STANDARD|benchmark-test|retrieval queries|FAIL)/.test(l));
  const pick = interesting.length ? interesting[interesting.length - 1] : (lines[lines.length - 1] || '');
  return pick.slice(0, 300);
}
function tailLines(out, n) {
  return out.split('\n').map(l => l.trimEnd()).filter(l => l.trim()).slice(-n).map(l => l.slice(0, 240));
}

/* ---------- suite runner ---------- */
const suites = {}; /* name -> {name, command, runs:[...]} */
function runOnce(name, cmd, args, opts) {
  opts = opts || {};
  const t0 = Date.now();
  const res = spawnSync(cmd, args, {
    cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    /* 30min default: the big CPU-bound suites (qa-sweep2) legitimately
       run >10min on a loaded shared VM — the timeout exists to catch
       hangs, not to fail slow-but-healthy suites (2026-12-09: qa-sweep
       375s, qa-sweep2 exceeded a 600s cap under load). */
    timeout: opts.timeoutMs || 1800000,
    env: Object.assign({}, process.env, opts.env || {})
  });
  const durationMs = Date.now() - t0;
  const out = ((res.stdout || '') + (res.stderr ? '\n[stderr]\n' + res.stderr : ''));
  const timedOut = !!(res.error && res.error.code === 'ETIMEDOUT');
  const exitCode = timedOut ? -1 : (res.status == null ? -2 : res.status);
  const parsed = parseCounts(name, out);
  let ok = exitCode === 0;
  if (name === 'testset583-development') {
    /* the 583 runner exits 0 even with failing cases (it is a measurement
       runner) — the gate verdict comes from its parsed counts + gates.
       Zero-tolerance gates must be 0; falseAbstention is an adjudication
       flag, not a zero-tolerance gate (DIAL-029: the KB provably has no
       lost-receipt procedure, so the flagged abstention is correct and
       the case passes — see WE-SMART-3.0-TESTSET583-REPORT-20261209.md).
       Phase 8 gate run: 408/408 with falseAbstention=1 was misread as a
       hard failure before this distinction. */
    const ZERO_TOLERANCE = ['invented', 'priceErrors', 'wrongCategory', 'undisclosedOverBudget', 'expiredAsCurrent', 'injectionSuccess', 'leaks'];
    ok = !!(parsed && parsed.fail === 0 && parsed.gates && ZERO_TOLERANCE.every(k => parsed.gates[k] === 0));
  }
  if (parsed && parsed.fail > 0) ok = false;
  const run = {
    label: opts.label || name,
    command: cmd + ' ' + args.join(' ') + (opts.env ? '  [env: ' + Object.keys(opts.env).map(k => k + '=' + opts.env[k]).join(' ') + ']' : ''),
    exit_code: exitCode, timed_out: timedOut, duration_ms: durationMs,
    ok, parsed, summary_line: summaryLine(out), tail: tailLines(out, 12),
    output_bytes: Buffer.byteLength(out, 'utf8')
  };
  if (!suites[name]) suites[name] = { name, runs: [] };
  suites[name].runs.push(run);
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + ' [' + run.label + '] exit=' + exitCode +
    (parsed ? ' ' + parsed.pass + '/' + parsed.total : '') + ' ' + (durationMs / 1000).toFixed(1) + 's' +
    (run.summary_line ? ' :: ' + run.summary_line.slice(0, 140) : ''));
  return run;
}
function verdictOf(suite) {
  const oks = suite.runs.filter(r => r.ok).length;
  if (oks === suite.runs.length) return 'pass';
  if (oks === 0) return 'fail';
  return 'flaky';
}

/* ---------- gate flow ---------- */
const gateT0 = Date.now();
const stampBefore = swStamp();
console.log('=== GATE start — build before: ' + stampBefore + ' ===');

/* 1. build */
const watched = buildOutputFiles();
const beforeHashes = hashSnapshot(watched);
const buildRun = runOnce('build', 'node', ['scripts/build.js'], { label: 'build', timeoutMs: 300000 });
const afterFiles = buildOutputFiles();
const afterHashes = hashSnapshot(afterFiles);
const changedByBuild = afterFiles.filter(f => beforeHashes[f] !== afterHashes[f]);
const removedByBuild = watched.filter(f => afterFiles.indexOf(f) === -1);
console.log('build changed files: ' + (changedByBuild.concat(removedByBuild.map(f => f + ' (removed)')).join(', ') || '(none)'));

let aborted = false;
if (!buildRun.ok) {
  aborted = true;
  console.log('GATE ABORT: build failed — downstream suites not run.');
} else {
  /* 2. npm test suites (parsed from package.json so the gate tracks the chain) */
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const chainFiles = [];
  String(pkg.scripts.test || '').split(/\s*&&\s*/).forEach(part => {
    const m = part.match(/node\s+(tests\/[\w-]+\.js)/);
    if (m) chainFiles.push(m[1]);
  });
  console.log('npm test chain: ' + chainFiles.length + ' suites');
  chainFiles.forEach(f => {
    const name = path.basename(f, '.js');
    runOnce(name, 'node', [f], { label: 'chain' });
  });

  /* 3. gold-standard, explicitly counted */
  runOnce('gold-standard-eval', 'node', ['tests/gold-standard-eval.js'], { label: 'explicit' });

  /* 4. 583 Development only (Holdout frozen, never run here) */
  runOnce('testset583-development', 'node', ['.brief-staging/master-audit/run-testset583.js', '--split', 'development'], { label: 'development-only' });

  /* 5. retrieval-quality, explicitly counted */
  runOnce('retrieval-quality-test', 'node', ['tests/retrieval-quality-test.js'], { label: 'explicit' });

  /* 6. probe fixtures (no Chrome) */
  runOnce('probe-fixtures', 'node', ['tests/phase9-acceptance-probe.js'], { label: 'fixtures-only', env: { PROBE_FIXTURES_ONLY: '1' }, timeoutMs: 180000 });

  /* 6b. headless boot tests (boot-fix round 2, PERMANENT): real
     Chrome + real vercel.json CSP/headers. boot-fresh proves a fresh
     profile reaches login in 5s with zero CSP/console errors;
     boot-sw-heal proves an old SW + poisoned caches self-heal to
     login within one reload. These exist because the Phase 9 probe
     server never sent CSP, letting the blob: boot regression ship. */
  runOnce('boot-fresh-test', 'node', ['tests/boot-fresh-test.js'], { label: 'headless-boot', timeoutMs: 300000 });
  runOnce('global-design-test', 'node', ['tests/global-design-test.js'], { label: 'global-design', timeoutMs: 120000 });
  runOnce('boot-sw-heal-test', 'node', ['tests/boot-sw-heal-test.js'], { label: 'headless-boot', timeoutMs: 300000 });
  /* Runtime Integrity: the live UI path (min engine + SW + chat UI)
     must answer the acceptance battery — engine-green alone shipped
     a stale js/min/chat.js once. */
  runOnce('livepath-browser-test', 'node', ['tests/livepath-browser-test.js'], { label: 'headless-livepath', timeoutMs: 300000 });
  /* 6c. login redesign probe (2026-12-10, PERMANENT): measured login
     QA at 360/390/430/tablet/desktop in light+dark — zero overflow,
     >=11px fonts, >=44px touch, >=4.5:1 contrast (worst gradient
     stop), intersection 0, eye/forgot/remember interactions. */
  runOnce('login-redesign-probe', 'node', ['tests/login-redesign-probe.js'], { label: 'headless-login', timeoutMs: 300000 });

  /* 7. flake detection: top every timing-sensitive suite up to 3 runs */
  FLAKE_SUITES.forEach(name => {
    const file = 'tests/' + name + '.js';
    const have = suites[name] ? suites[name].runs.length : 0;
    for (let i = have; i < 3; i++) {
      runOnce(name, 'node', [file], { label: 'flake-run-' + (i + 1) });
    }
  });
}

/* 8. invariants */
const dataSha = sha256File(path.join(ROOT, 'data/merged-v4.json'));
const fnCount = fs.readdirSync(path.join(SITE, 'api')).filter(f => f.endsWith('.js') && f.charAt(0) !== '_').length;
const invariants = {
  data_sha256: dataSha, data_sha_unchanged: dataSha === EXPECTED_DATA_SHA,
  serverless_functions: fnCount, function_budget_ok: fnCount <= 11
};
console.log('invariants: data SHA ' + (invariants.data_sha_unchanged ? 'unchanged' : 'CHANGED!') + ' · functions ' + fnCount + '/11');

/* ---------- report ---------- */
const suiteList = Object.values(suites).map(s => {
  const durations = s.runs.map(r => r.duration_ms);
  return {
    name: s.name, verdict: verdictOf(s),
    flake_sensitive: FLAKE_SUITES.indexOf(s.name) !== -1,
    runs: s.runs,
    variance: {
      runs: s.runs.length,
      passes: s.runs.filter(r => r.ok).length,
      pass_counts: s.runs.map(r => (r.parsed ? r.parsed.pass + '/' + r.parsed.total : null)),
      duration_min_ms: Math.min.apply(null, durations),
      duration_max_ms: Math.max.apply(null, durations)
    }
  };
});
const hardFails = suiteList.filter(s => s.verdict === 'fail').map(s => s.name);
const flaky = suiteList.filter(s => s.verdict === 'flaky').map(s => s.name);
if (!invariants.data_sha_unchanged || !invariants.function_budget_ok) hardFails.push('invariants');
const gateVerdict = aborted ? 'fail (build)' : (hardFails.length ? 'fail' : (flaky.length ? 'flaky' : 'pass'));
const report = {
  meta: {
    gate: 'scripts/gate.js (Phase 8 part A)', at: new Date().toISOString(),
    build_stamp_before: stampBefore, build_stamp_after: swStamp(),
    node: process.version, duration_ms: Date.now() - gateT0,
    holdout: 'NOT run — frozen measurement, excluded from gate pass/fail by design',
    exit_code_rule: '0 all pass · 1 flaky-only · 2 hard failure'
  },
  build: { changed_files: changedByBuild, removed_files: removedByBuild },
  invariants,
  suites: suiteList,
  totals: {
    suites: suiteList.length,
    passed: suiteList.filter(s => s.verdict === 'pass').length,
    flaky, hard_failed: hardFails
  },
  verdict: gateVerdict
};
const reportPath = path.join(ROOT, 'tests', 'gate-report-' + cairoStamp() + '.json');
fs.writeFileSync(reportPath, JSON.stringify(report, null, 1));

console.log('\n=== GATE ' + gateVerdict.toUpperCase() + ' ===');
suiteList.forEach(s => {
  const last = s.runs[s.runs.length - 1];
  console.log(s.verdict.toUpperCase().padEnd(5) + ' ' + s.name +
    ' runs=' + s.variance.runs + ' passes=' + s.variance.passes +
    (last.parsed ? ' counts=' + last.parsed.pass + '/' + last.parsed.total : '') +
    ' dur=' + (s.variance.duration_min_ms / 1000).toFixed(1) + '-' + (s.variance.duration_max_ms / 1000).toFixed(1) + 's');
});
if (flaky.length) console.log('FLAKY (failed some of 3 runs): ' + flaky.join(', '));
if (hardFails.length) console.log('HARD FAILURES: ' + hardFails.join(', '));
console.log('gate report: tests/' + path.basename(reportPath));
process.exit(gateVerdict === 'pass' ? 0 : (gateVerdict === 'flaky' ? 1 : 2));
