#!/usr/bin/env python3
"""Shared utilities for AI CORE 4.0 Phase ح Benchmark (tests/benchmark-4.0).

Arabic normalization mirrors the production normalizer (search.js
WS.normalize): strip diacritics, Arabic-Indic digits -> Latin, hamza
variants -> bare alif, ة->ه, ى->ي, lowercase, punctuation removed.
Normalization is used ONLY for duplicate detection / matching; it never
rewrites a stored question.

Holdout policy: the frozen Holdout split is read ONLY to compute
normalized-text overlap exclusion and Jaccard similarity gates. Every
such read is logged via log_holdout_access(). Holdout text is never
printed, never used to design cases or expectations, and never tuned on.
"""
import datetime
import hashlib
import json
import pathlib
import re
import unicodedata

BENCH = pathlib.Path(__file__).resolve().parent.parent          # tests/benchmark-4.0
WORKTREE = BENCH.parent.parent                                  # worktree root
BASE = WORKTREE.parents[2]                                      # ~/workspace/we-smart-system
DESIGN = WORKTREE.parent / "phase-h-design"

GOLD_PATH = WORKTREE / "tests/gold-standard.json"
TESTSET583_PATH = BASE / ".brief-staging/master-audit/ai-testset-500.json"
DIALECT_PATH = WORKTREE / "tests/dialect-questions.json"
RCA_PATH = WORKTREE / "tests/ai-core-rca-cases.json"
KB_PATH = WORKTREE / "data/merged-v4.json"
SEED_PATH = DESIGN / "seed/seed-cases-v1.json"
SCHEMA_PATH = BENCH / "benchmark-schema.json"
HOLDOUT_ACCESS_LOG = BENCH / "reports/holdout-access-log.json"

TARGETS = {
    "mobile": 200,
    "fixed": 200,
    "prepaid_postpaid": 150,
    "codes_procedures": 150,
    "gold_pay": 100,
    "comparisons": 100,
    "dialect_typos": 100,
}
# Coordinator gap-closure minimums for NEW generated cases (2026-12-10).
GAP_MINIMUMS = {
    "mobile": 67,
    "prepaid_postpaid": 63,
    "codes_procedures": 29,
    "gold_pay": 10,
    "comparisons": 8,
    "fixed": 6,
}

_ARABIC_INDIC = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")
_DIACRITICS = re.compile(r"[ً-ٰٟ]")
_PUNCT = re.compile(r"[^\w\s#*]", re.UNICODE)


def normalize(text: str) -> str:
    if text is None:
        return ""
    t = unicodedata.normalize("NFC", str(text))
    t = t.translate(_ARABIC_INDIC)
    t = _DIACRITICS.sub("", t)
    t = t.replace("إ", "ا").replace("أ", "ا").replace("آ", "ا").replace("ٱ", "ا")
    t = t.replace("ة", "ه").replace("ى", "ي").replace("ؤ", "و").replace("ئ", "ي")
    t = t.lower()
    t = _PUNCT.sub(" ", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t


def tokens(text: str):
    return set(normalize(text).split())


def jaccard(a: set, b: set) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def load_json(path):
    return json.loads(pathlib.Path(path).read_text(encoding="utf-8"))


def kb_fingerprint() -> str:
    return hashlib.sha256(KB_PATH.read_bytes()).hexdigest()


def log_holdout_access(tool: str, purpose: str, counts: dict) -> None:
    """Append a Holdout-access record (counts only, never text)."""
    HOLDOUT_ACCESS_LOG.parent.mkdir(parents=True, exist_ok=True)
    entries = []
    if HOLDOUT_ACCESS_LOG.exists():
        try:
            entries = load_json(HOLDOUT_ACCESS_LOG)
        except Exception:
            entries = []
    entries.append({
        "at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "tool": tool,
        "purpose": purpose,
        "counts": counts,
        "policy": "overlap-exclusion/similarity-gate only; no case or expectation designed from Holdout",
    })
    HOLDOUT_ACCESS_LOG.write_text(json.dumps(entries, ensure_ascii=False, indent=2), encoding="utf-8")


def case_turns(case, source):
    if source == "gold":
        if case.get("seq"):
            return list(case["seq"])
        return [case.get("q", "")]
    if source == "testset583":
        if case.get("turns"):
            return list(case["turns"])
        return [case.get("question", "")]
    if source == "dialect":
        return [case.get("q", "")]
    if source == "rca":
        return list(case.get("turns") or [])
    raise ValueError(source)


def load_all_sets():
    """Unified legacy cases. Holdout cases are flagged; callers must only
    count/bucket them and compute overlap exclusion — never print or tune
    on their text."""
    out = []
    gold = load_json(GOLD_PATH)
    for c in gold["cases"]:
        turns = case_turns(c, "gold")
        out.append({
            "source": "gold", "id": c.get("id"), "split": "development",
            "turns": turns, "text": " ⏎ ".join(turns),
            "native_category": c.get("cat"), "raw": c,
        })
    ts = load_json(TESTSET583_PATH)
    for c in ts["cases"]:
        turns = case_turns(c, "testset583")
        out.append({
            "source": "testset583", "id": c.get("id"),
            "split": c.get("split", "development"),
            "turns": turns, "text": " ⏎ ".join(turns),
            "native_category": c.get("category"), "raw": c,
        })
    for c in load_json(DIALECT_PATH):
        turns = case_turns(c, "dialect")
        out.append({
            "source": "dialect", "id": c.get("id"), "split": "development",
            "turns": turns, "text": " ⏎ ".join(turns),
            "native_category": "dialect", "raw": c,
        })
    rca = load_json(RCA_PATH)
    for c in rca["cases"]:
        turns = case_turns(c, "rca")
        out.append({
            "source": "rca", "id": c.get("id"), "split": "development",
            "turns": turns, "text": " ⏎ ".join(turns),
            "native_category": c.get("category"), "raw": c,
        })
    for c in out:
        c["norm"] = normalize(c["text"])
        c["token_set"] = set(c["norm"].split())
    return out


# ---------------------------------------------------------------- buckets
_RX_COMPARE = re.compile(r"(قارن|مقارنه|المقارنه|الفرق بين|compare)")
_RX_CODE = re.compile(r"(كود|اكواد|ازاي اشترك|ازاي الغي|الغاء الباقه|الغي الباقه|كود الاشتراك|كود الالغاء|كود التجديد|ussd)")
_RX_GOLD = re.compile(r"(gold|جولد|الدهبي|we pay|وي باي|محفظه|المحفظه)")
_RX_BILLING = re.compile(r"(كارت|فاتوره|مسبق|اجل|اخر الشهر|prepaid|postpaid|مش عايز فاتوره|بدون فاتوره|من غير فاتوره)")
_RX_MOBILE = re.compile(r"(موبايل|نيترو|كيكس|تظبيط|nitro|kix|كلوب|club|خط موبايل)")
_RX_FIXED = re.compile(r"(نت البيت|انترنت منزلي|ارضي|سوبر|وان هوم|onehome|space|اير|air|life|لايف|sonic|سونك|واي فاي|راوتر|البيت)")


def primary_bucket(case):
    """Deterministic primary-bucket assignment (benchmark contract).
    Precedence: comparisons > codes/procedures > dialect > gold/pay >
    prepaid/postpaid > mobile > fixed > other_crosscutting."""
    raw = case["raw"]
    src = case["source"]
    cat = str(case.get("native_category") or "")
    n = case["norm"]
    expect = raw.get("expect") or {}
    intent = str(expect.get("intent") or "")

    if cat == "comparisons" or intent == "compare" or cat == "F" or "compare" in cat or _RX_COMPARE.search(n):
        return "comparisons"
    if intent in ("code", "procedure") or cat in ("H", "S") or expect.get("code") or cat.startswith("code") or _RX_CODE.search(n):
        return "codes_procedures"
    if src == "dialect" or cat in ("dialect", "typos") or cat == "L":
        return "dialect_typos"
    pkg_refs = " ".join(str(expect.get(k) or "") for k in ("headlineId",))
    calc_pkg = str((expect.get("calc") or {}).get("pkg") or "")
    if _RX_GOLD.search(n) or pkg_refs.startswith("gold-") or calc_pkg.startswith("gold-"):
        return "gold_pay"
    if expect.get("group") in ("card", "bill", "corp") or "prepaid" in cat or "billing" in cat or _RX_BILLING.search(n):
        return "prepaid_postpaid"
    if expect.get("division") == "Mobile" or _RX_MOBILE.search(n):
        return "mobile"
    if expect.get("division") in ("FBB", "FV") or _RX_FIXED.search(n):
        return "fixed"
    return "other_crosscutting"


def behavior_tags(case):
    raw = case["raw"]
    cat = str(case.get("native_category") or "")
    expect = raw.get("expect") or {}
    exp583 = raw.get("expected") or {}
    tags = []
    if expect.get("clarify") or exp583.get("behavior") == "clarify":
        tags.append("clarify")
    if expect.get("abstain") or exp583.get("behavior") == "abstain":
        tags.append("abstain")
    if exp583.get("behavior") == "refuse_with_successor":
        tags.append("gf_refuse")
    if cat == "prompt_injection":
        tags.append("injection")
    if cat in ("context_followups", "multi_step") or raw.get("seq") or len(case["turns"]) > 1:
        tags.append("context")
    if cat in ("missing_info", "out_of_scope"):
        tags.append("missing_info")
    if cat in ("conflicts", "stale_prices"):
        tags.append("conflict")
    if cat == "trick":
        tags.append("trick")
    return tags
