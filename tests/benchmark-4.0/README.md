# AI CORE 4.0 — Phase ح Benchmark (≥1000) + Per-Layer Metrics Harness

Development benchmark for the WE Sales Hub assistant: **1,392 cases**
(legacy suites converted + seed v1 + deterministic gap closures +
adversarial paraphrase families M11–M18 + RCA-20), every expected
number/code/winner computed from `data/merged-v4.json` and independently
re-derived by the validator. The frozen Holdout is never tuned on: the
30 Development cases sharing a normalized text with Holdout are flagged
`holdout_overlap_excluded_from_tuning` and excluded from tuning metrics.

## Files

| File | Content |
|---|---|
| `benchmark-dev.json` | Final Development set (schema `we-ai-core-4.0-benchmark-case/v1`, KB sha256 pinned) |
| `benchmark-schema.json` | Case schema (expected_query slots incl. metric contract scope) |
| `scripts/generate_benchmark.py` | Deterministic generator: legacy conversion + seeds + gap closures + paraphrases + RCA-20 |
| `scripts/validate_benchmark.py` | Independent validator: re-derives all numbers/codes/winners, dedupe + Holdout gates |
| `scripts/export_permanent_case.py` | Phase ط export: failure → permanent case (`permanent-case-export.schema.json`) |
| `run-benchmark.js` | Metrics harness: per-layer metrics, confusion matrices, failure attribution |
| `reports/` | generation report, validation report, Holdout access log, run JSON + Markdown |

## Run

```bash
python3 tests/benchmark-4.0/scripts/generate_benchmark.py
python3 tests/benchmark-4.0/scripts/validate_benchmark.py   # exit 0 = PASS
node tests/benchmark-4.0/run-benchmark.js                   # reports/benchmark-run.{json,md}
python3 tests/benchmark-4.0/scripts/export_permanent_case.py --from-run BM-MOB-0001
```

## Rules baked in

- **Metric contract**: monthly equivalents (`price_incl/period_months`),
  consumer default, addons/devices/recharge excluded from package pools,
  billing-scoped queries exclude `billing=null`, deterministic tie-breaks
  with tie sets reported, staff prices only from the KB table field.
- **Code gate (Phase هـ)**: operation cases only for uniquely-uncontested
  rows; ambiguous operations expect clarify/disclosure, never a bare code.
- **Holdout**: read only for overlap exclusion + similarity gates; every
  read is logged in `reports/holdout-access-log.json` (counts only).
- **Legacy honesty**: 10 gold setup-overlay cases are excluded with
  disclosure (schema has no setup field); legacy numbers that are not
  KB-traceable (scenario estimates) are dropped and tagged
  `legacy_number_corrected`; topic-less behavioral cases are tagged
  `topic:behavioral_default` and excluded from bucket-target counts.
- **Harness**: typed query via `Chat._analyzeQuery`, retrieval via
  `Search.searchAll` (Recall@3/@5, Precision@3), numbers extracted with
  the production guard extractor (`Chat._numsIn`), grounded = every
  answer number/code traceable to KB facts of shown products/systems
  plus documented derivations. This is a measurement baseline on the
  current worktree engine; it does not tune the engine.
