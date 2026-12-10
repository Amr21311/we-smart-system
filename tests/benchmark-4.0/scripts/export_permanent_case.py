#!/usr/bin/env python3
"""Phase ط permanent-case export: turn a benchmark failure (or an admin
correction) into a permanent regression case in the export format
(permanent-case-export.schema.json).

Usage:
  python3 scripts/export_permanent_case.py --from-run BM-MOB-0001
  python3 scripts/export_permanent_case.py --from-run BM-MOB-0001 --out exports/

The exported case preserves the failing case's exact turns and
expected_query slots (Phase ط rule: every defect becomes a permanent
test in its exact phrasing). Expectations are NOT copied from the
observed answer; they stay KB-derived and must re-pass
scripts/validate_benchmark.py after being appended to benchmark-dev.json
(new id assigned by the generator's counters on next regeneration, or
manually with the next free BM-<PREFIX>-NNNN id).
"""
import argparse
import datetime
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from common import BENCH, kb_fingerprint, load_json


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--from-run", required=True, help="benchmark case id from reports/benchmark-run.json")
    ap.add_argument("--out", default=str(BENCH / "exports"))
    ap.add_argument("--kind", default="benchmark_failure",
                    choices=["benchmark_failure", "admin_correction", "user_report", "rca_defect"])
    args = ap.parse_args()

    doc = load_json(BENCH / "benchmark-dev.json")
    case = next((c for c in doc["cases"] if c["id"] == args.from_run), None)
    if case is None:
        print(f"case {args.from_run} not found in benchmark-dev.json")
        return 1
    run = load_json(BENCH / "reports/benchmark-run.json")
    rec = next((r for r in run["records"] if r["id"] == args.from_run), None)
    export = {
        "export_version": "1.0.0",
        "exported_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "kb_sha256": kb_fingerprint(),
        "origin": {
            "kind": args.kind,
            "detail": f"exported from benchmark run; pass={rec['pass'] if rec else 'unknown'}",
            "source_case_id": args.from_run,
            "failure_layer": rec["attribution"] if rec else None,
            "observed_answer_excerpt": (rec["answer_text"][:400] if rec else None),
        },
        "case": case,
        "validation": {
            "validator": "tests/benchmark-4.0/scripts/validate_benchmark.py",
            "verdict": "PENDING",
            "notes": "append to benchmark-dev.json with a fresh id, then re-run the validator; expectations must re-derive from KB",
        },
    }
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"permanent-{args.from_run}.json"
    path.write_text(json.dumps(export, ensure_ascii=False, indent=2), encoding="utf-8")
    print("wrote", path)
    return 0


if __name__ == "__main__":
    sys.exit(main())
