#!/usr/bin/env python3
"""Independent validator for tests/benchmark-4.0/benchmark-dev.json.

Re-derives every expected number, code, superlative/recommend/comparison
winner directly from data/merged-v4.json (separate code path from the
generator) and checks:
  1. schema conformance (fields, enums, id pattern, unique ids)
  2. numbers: attributed numbers re-derived exactly (Tier A);
     legacy unattributed numbers must be KB-traceable (Tier B universe
     or a number stated in the question); native cases may not carry
     unattributed numbers except budget/difference
  3. codes exist verbatim in KB (and in the expected system when set)
  4. winners re-derived for native superlative/recommend/comparison cases
     (metric contract: monthly equivalents; quota ranked by
     monthly-equivalent quota when tagged quota_monthly_equiv, else raw
     quota_gb as in seed v1; voice by voice_capacity; per-GB on
     monthly-equivalent quota)
  5. procedures: native procedure must_include titles are substrings of
     KB procedure text
  6. GF systems really grandfather with current successors; fake names
     absent from KB; mobile speed really unrecorded; no-fit budgets
     really below scope cheapest; ambiguous-operation cases really have
     >=2 candidate rows; conflict code case really has 2 rows/2 codes
  7. meaning groups: size >=10, identical expected_query/expected_answer
  8. dedupe: internal normalized uniqueness; NEW cases (closures +
     paraphrases + RCA): no normalized equality with Holdout, Jaccard
     <0.70 vs every Holdout case, Jaccard <0.85 vs pre-existing
     Development (legacy+seeds) outside the same meaning group
  9. bucket targets on topical counts (excluding behavioral defaults),
     gap minimums for new cases, total >=1000, RCA-20 complete,
     core-intent paraphrase coverage, KB fingerprint match

Holdout is read ONLY for overlap/similarity gates (logged).
Exit code 0 only if all checks pass.
"""
import collections
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from common import (BENCH, GAP_MINIMUMS, KB_PATH, TARGETS, jaccard,
                    kb_fingerprint, load_all_sets, load_json,
                    log_holdout_access, normalize)

KB = load_json(KB_PATH)
PM = {"monthly": 1, "quarterly": 3, "annual": 12, "yearly": 12}
BIZ = {s["id"] for s in KB["systems"] if "business" in s["id"]}
EXCL_SYS = {"nitro-extra", "recharge-services", "agda3-shahna", "roaming",
            "routers-cpe", "mifi-devices", "internet-addons", "dex-cordless-d1005"}
EXCL_CATS = {"addon", "device", "recharge"}
SYS = {s["id"]: s for s in KB["systems"]}
PKG = {}
for s in KB["systems"]:
    for p in s.get("packages", []) or []:
        PKG[p["id"]] = (s, p)
ALL_CODES = {}
for s in KB["systems"]:
    for c in s.get("codes", []) or []:
        ALL_CODES.setdefault(c["code"], []).append(s["id"])
for c in KB["general"].get("codes", []) or []:
    ALL_CODES.setdefault(c["code"], []).append("general")

TOL = 0.011
fails = []
stats = collections.Counter()


def fail(cid, msg):
    fails.append(f"{cid}: {msg}")


def monthly_equiv(p):
    if p.get("price_incl") is None or p.get("period") not in PM:
        return None
    return round(float(p["price_incl"]) / PM[p["period"]], 2)


def quota_gb(p):
    if p.get("quota_gb") is not None:
        return float(p["quota_gb"])
    if p.get("quota_mb") is not None:
        return round(float(p["quota_mb"]) / 1000, 3)
    if p.get("quota_total_gb") is not None:
        return float(p["quota_total_gb"])
    if p.get("mobile_internet_gb") is not None:
        return float(p["mobile_internet_gb"])
    return None


def quota_me(p):
    q = quota_gb(p)
    if q is None or p.get("period") not in PM:
        return None
    return round(q / PM[p["period"]], 3)


def voice_capacity(p):
    vals = [p.get(k) for k in ("minutes_local", "local_minutes_and_sms",
                               "voice_minutes", "minutes_local_gov", "units")]
    vals = [float(v) for v in vals if isinstance(v, (int, float))]
    return max(vals) if vals else None


def deposit_of(p):
    if p.get("deposit") is not None:
        return float(p["deposit"])
    if p.get("deposit_egp") is not None:
        return float(p["deposit_egp"])
    return None


_NUM_RE = re.compile(r"[0-9][0-9,]*\.?[0-9]*")


def kb_universe():
    vals = set()
    def add(v):
        if isinstance(v, (int, float)):
            vals.add(round(float(v), 2))
    def walk(o):
        if isinstance(o, dict):
            for v in o.values():
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
        elif isinstance(o, (int, float)):
            add(o)
        elif isinstance(o, str):
            for m in _NUM_RE.findall(o):
                try:
                    add(float(m.replace(",", "")))
                except ValueError:
                    pass
    walk(KB)
    mes = []
    for s in KB["systems"]:
        for p in s.get("packages", []) or []:
            me = monthly_equiv(p)
            if me:
                add(me)
                mes.append(me)
                for mult in (3, 12, 24):
                    add(round(me * mult, 2))
                q = quota_me(p)
                if q:
                    add(round(me / q, 2))
                qg = quota_gb(p)
                if qg:
                    add(round(me / qg, 2))
                    add(round(qg * 1000, 2))
                    add(round(qg * 1024, 2))
            dep = deposit_of(p)
            if dep is not None and p.get("price_incl") is not None:
                add(round(float(p["price_incl"]) + dep, 2))
            if p.get("setup_incl") is not None and p.get("price_incl") is not None:
                add(round(float(p["setup_incl"]) + float(p["price_incl"]), 2))
            for k in ("price_excl", "price_excl_nominal"):
                if p.get(k) is not None:
                    add(round(float(p[k]) * 1.14, 2))
            mins = [float(p[k]) for k in ("minutes_local", "minutes_local_gov",
                    "minutes_we_mobile", "minutes_other_mobile", "voice_minutes",
                    "local_minutes_and_sms", "units") if isinstance(p.get(k), (int, float))]
            if len(mins) >= 2:
                add(round(sum(mins), 2))
    for i, x in enumerate(mes):
        for y in mes[i + 1:]:
            add(round(abs(x - y), 2))
            add(round(x + y, 2))
    return vals


def traceable(value, question_numbers):
    v = round(float(value), 2)
    if v in UNIVERSE:
        return True
    for qn in question_numbers:
        if round(v + qn, 2) in UNIVERSE or round(abs(v - qn), 2) in UNIVERSE:
            return True
    return False


UNIVERSE = kb_universe()


def is_native(case):
    return not any(t.startswith("legacy:") for t in case["tags"])


def is_new(case):
    return is_native(case) and "seed_v1" not in case["tags"]


def pool_for(case):
    q = case["expected_query"]
    scope = q.get("scope") or {}
    tags = case["tags"]
    if q.get("category") == "addon":
        return [(s, p, float(p["price_incl"])) for s in KB["systems"]
                if s.get("availability") == "current"
                for p in s.get("packages", []) or []
                if p.get("category") == "addon" and p.get("price_incl") is not None]
    sl = q.get("service_line")
    if sl == "mobile":
        divs = ["Mobile"]
    elif sl == "fixed":
        divs = ["FBB"]
    elif sl == "business":
        divs = ["FBB"]
    else:
        divs = ["Mobile", "FBB", "FV"]
    cats = None
    if q.get("category"):
        cats = [q["category"]]
    elif sl == "business":
        cats = ["bundle-business", "wireless-business", "home-internet",
                "bundle-home", "wireless-internet"]
    elif sl == "fixed":
        cats = ["home-internet", "bundle-home", "wireless-internet"]
    systems = None
    if q.get("system_id") and q["intent"] in ("superlative", "recommend") and (
            "system_scope" in tags or q["system_id"] in ("we-air", "we-space")):
        systems = [q["system_id"]]
        cats = None if not q.get("category") else cats
        divs = [SYS[systems[0]]["division"]]
    customer = scope.get("customer_type", "consumer")
    out = []
    for s in KB["systems"]:
        if s.get("availability") != "current" or s["division"] not in divs:
            continue
        if systems and s["id"] not in systems:
            continue
        if s["id"] in EXCL_SYS:
            continue
        if customer == "consumer" and s["id"] in BIZ:
            continue
        if customer == "business" and s["id"] not in BIZ:
            continue
        for p in s.get("packages", []) or []:
            if p.get("category") in EXCL_CATS:
                continue
            if cats and p.get("category") not in cats:
                continue
            if q.get("payment_type") and p.get("billing") != q["payment_type"]:
                continue
            me = monthly_equiv(p)
            if me is None:
                continue
            out.append((s, p, me))
    return out


def metric_value(item, mode, case):
    s, p, me = item
    if mode in ("cheapest", "priciest"):
        return me
    if mode == "speed":
        return float(p["speed_mbps"])
    if mode == "quota":
        return quota_me(p) if "quota_monthly_equiv" in case["tags"] else quota_gb(p)
    if mode == "voice":
        return voice_capacity(p)
    if mode == "per_gb":
        qv = quota_me(p) if "quota_monthly_equiv" in case["tags"] else quota_gb(p)
        return round(me / qv, 2) if qv else None
    raise ValueError(mode)


def winner_set(pool, mode, case):
    if mode == "cheapest":
        ranked = sorted(pool, key=lambda it: (it[2], float(it[1]["price_incl"]), it[1]["id"]))
    elif mode == "priciest":
        ranked = sorted(pool, key=lambda it: (-it[2], float(it[1]["price_incl"]), it[1]["id"]))
    elif mode == "speed":
        pool = [it for it in pool if it[1].get("speed_mbps") is not None]
        ranked = sorted(pool, key=lambda it: (-float(it[1]["speed_mbps"]), it[2], it[1]["id"]))
    elif mode == "quota":
        pool = [it for it in pool if metric_value(it, mode, case) is not None]
        ranked = sorted(pool, key=lambda it: (-metric_value(it, mode, case), it[2], it[1]["id"]))
    elif mode == "voice":
        pool = [it for it in pool if voice_capacity(it[1]) is not None]
        ranked = sorted(pool, key=lambda it: (-voice_capacity(it[1]), it[2], it[1]["id"]))
    elif mode == "per_gb":
        pool = [it for it in pool if metric_value(it, mode, case) is not None]
        ranked = sorted(pool, key=lambda it: (metric_value(it, mode, case), it[2], it[1]["id"]))
    else:
        raise ValueError(mode)
    wv = metric_value(ranked[0], mode, case)
    return {it[1]["id"] for it in ranked if metric_value(it, mode, case) == wv}


def infer_mode(case):
    q = case["expected_query"]
    if "voice_ranked" in case["tags"]:
        return "voice"
    if q.get("metric") == "speed_mbps":
        return "speed"
    if q.get("metric") == "egp_per_gb":
        return "per_gb"
    if q.get("metric") == "quota_gb" and q["intent"] == "superlative":
        return "quota"
    mid = case.get("meaning_id") or ""
    if mid.startswith(("M2-", "M16-")):
        return "priciest"
    if mid.startswith(("M1-", "M15-")):
        return "cheapest"
    text = normalize(" ".join(case["turns"]))
    if "سرعه" in text or "asra3" in text:
        return "speed"
    if re.search(r"(اغلي|اعلي|الاعلي|priciest|aghla)", text):
        return "priciest"
    return "cheapest"


def check_number(case, n):
    cid = case["id"]
    role, val, pid = n["role"], float(n["value"]), n.get("product_id")
    if role == "budget":
        scope = case["expected_query"].get("scope") or {}
        if scope.get("budget_max_egp") != val:
            fail(cid, f"budget number {val} != scope budget {scope.get('budget_max_egp')}")
        else:
            stats["numbers_tier_a"] += 1
        return
    if role == "difference":
        ids = (case["expected_query"].get("scope") or {}).get("product_ids") or []
        if len(ids) != 2:
            fail(cid, "difference number without 2 scope product_ids")
            return
        pa, pb = PKG[ids[0]][1], PKG[ids[1]][1]
        if case["expected_query"].get("metric") == "egp_per_gb":
            def pg(p):
                qv = quota_me(p) if "quota_monthly_equiv" in case["tags"] else quota_gb(p)
                return round(monthly_equiv(p) / qv, 2)
            exp = abs(pg(pa) - pg(pb))
        else:
            ma, mb = monthly_equiv(pa), monthly_equiv(pb)
            exp = abs(ma - mb) if ma is not None and mb is not None else abs(
                float(pa["price_incl"]) - float(pb["price_incl"]))
        if abs(exp - val) > TOL:
            fail(cid, f"difference {val} != recomputed {exp}")
        else:
            stats["numbers_tier_a"] += 1
        return
    if pid is None:
        if is_native(case):
            fail(cid, f"native case carries unattributed number role={role} value={val}")
            return
        qnums = {round(float(m.replace(",", "")), 2)
                 for m in _NUM_RE.findall(normalize(" ".join(case["turns"])))}
        if traceable(val, qnums):
            stats["numbers_tier_b"] += 1
        else:
            fail(cid, f"legacy unattributed number {val} not KB-traceable (universe/question arithmetic)")
        return
    if pid not in PKG:
        fail(cid, f"number references unknown product {pid}")
        return
    s, p = PKG[pid]
    exp = None
    if role == "price_incl":
        exp = p.get("price_incl")
    elif role == "monthly_equiv":
        exp = monthly_equiv(p)
    elif role == "quota":
        if "gold_home_quota" in case["tags"]:
            exp = p.get("home_internet_super_gb")
        elif "gold_mobile_quota" in case["tags"]:
            exp = p.get("mobile_internet_gb")
        else:
            exp = quota_gb(p) if n["unit"] == "GB" else p.get("quota_mb")
    elif role == "staff_price":
        exp = p.get("staff50_price_incl")
    elif role == "deposit":
        exp = deposit_of(p)
    elif role == "due_at_contracting":
        exp = round(float(p["price_incl"]) + deposit_of(p), 2) if deposit_of(p) is not None else None
    elif role == "speed":
        exp = p.get("speed_mbps")
    elif role == "minutes":
        exp = voice_capacity(p)
    elif role == "egp_per_gb":
        qv = quota_me(p) if "quota_monthly_equiv" in case["tags"] else quota_gb(p)
        exp = round(monthly_equiv(p) / qv, 2) if qv else None
    if exp is None:
        fail(cid, f"role {role} has no KB value for {pid} (expected {val})")
    elif abs(float(exp) - val) > TOL:
        fail(cid, f"role {role} for {pid}: benchmark {val} != KB-derived {exp}")
    else:
        stats["numbers_tier_a"] += 1


OP_RX = {"cancellation": re.compile(r"إلغاء|الغاء"),
         "renewal": re.compile(r"تجديد"),
         "activation": re.compile(r"اشتراك"),
         "inquiry": re.compile(r"استعلام|استفسار|معرفة|معرفه")}


def main():
    doc = load_json(BENCH / "benchmark-dev.json")
    cases = doc["cases"]
    schema = load_json(BENCH / "benchmark-schema.json")
    buckets = set(schema["properties"]["bucket"]["enum"])
    intents = set(schema["properties"]["expected_query"]["properties"]["intent"]["enum"])
    types = set(schema["properties"]["expected_answer"]["properties"]["type"]["enum"])
    subtypes = set(x for x in schema["properties"]["expected_answer"]["properties"]["subtype"]["enum"] if x)

    if doc.get("kb_sha256") != kb_fingerprint():
        fail("DOC", "kb_sha256 mismatch with current data/merged-v4.json")
    if len(cases) < 1000:
        fail("DOC", f"benchmark has {len(cases)} cases (<1000)")

    ids = [c["id"] for c in cases]
    if len(ids) != len(set(ids)):
        fail("DOC", "duplicate case ids")
    for c in cases:
        cid = c["id"]
        if not re.match(r"^BM-[A-Z]{3,4}-[0-9]{4}$", cid):
            fail(cid, "id pattern")
        if c["bucket"] not in buckets:
            fail(cid, f"bad bucket {c['bucket']}")
        q, a = c["expected_query"], c["expected_answer"]
        if q["intent"] not in intents:
            fail(cid, f"bad intent {q['intent']}")
        if a["type"] not in types:
            fail(cid, f"bad answer type {a['type']}")
        if a.get("subtype") is not None and a["subtype"] not in subtypes:
            fail(cid, f"bad subtype {a['subtype']}")
        for pid in a["product_ids"]:
            if pid not in PKG:
                fail(cid, f"unknown product_id {pid}")
        if q.get("product_id") and q["product_id"] not in PKG:
            fail(cid, f"unknown query product_id {q['product_id']}")
        if q.get("system_id") and q["system_id"] not in SYS:
            fail(cid, f"unknown system_id {q['system_id']}")
        if q.get("product_id") and q.get("system_id"):
            if PKG[q["product_id"]][0]["id"] != q["system_id"]:
                fail(cid, "product/system mismatch")
        for n in a["numbers"]:
            check_number(c, n)
        for code in a["codes"]:
            if code not in ALL_CODES:
                fail(cid, f"code {code} not in KB")
            elif q.get("system_id") and q["system_id"] not in ALL_CODES[code] and "general" not in ALL_CODES[code]:
                fail(cid, f"code {code} belongs to {ALL_CODES[code]}, not {q['system_id']}")
            else:
                stats["codes_checked"] += 1
        vals = {round(float(n["value"]), 2) for n in a["numbers"]}
        qnums_c = {round(float(m2.replace(",", "")), 2)
                   for m2 in _NUM_RE.findall(normalize(" ".join(c["turns"])))}
        for m in a["must_include"]:
            for alt in str(m).split("|"):
                mm = alt.strip().replace(",", "")
                if re.fullmatch(r"[0-9]+(\.[0-9]+)?", mm):
                    v = round(float(mm), 2)
                    if v not in vals and alt.strip() not in a["codes"]:
                        if is_native(c):
                            fail(cid, f"must_include number {alt} not in numbers {sorted(vals)} nor codes")
                        elif not traceable(v, qnums_c):
                            fail(cid, f"legacy must_include number {alt} not KB-traceable")
        for m in a["must_not_include"]:
            if m in a["must_include"]:
                fail(cid, f"must_not_include '{m}' also in must_include")

        # native winner re-derivation
        if is_native(c) and q["intent"] in ("superlative", "recommend") and a["type"] == "product":
            pool = pool_for(c)
            scope = q.get("scope") or {}
            if not pool:
                fail(cid, "winner re-derivation: empty pool")
            elif q.get("category") == "addon":
                ranked = sorted(pool, key=lambda it: (it[2], it[1]["id"]))
                exp_ids = {ranked[0][1]["id"]}
                if set(a["product_ids"]) != exp_ids:
                    fail(cid, f"addon winner: benchmark {a['product_ids']} != KB-derived {sorted(exp_ids)}")
                else:
                    stats["winners_rederived"] += 1
            elif scope.get("budget_max_egp") is not None:
                # Amr Option B: monthly budget membership is monthly-only
                pool2 = [it for it in pool if it[1].get("period") == "monthly" and it[2] <= scope["budget_max_egp"]
                         and metric_value(it, "quota", c) is not None]
                ranked = sorted(pool2, key=lambda it: (-metric_value(it, "quota", c), it[2], it[1]["id"]))
                exp_ids = {ranked[0][1]["id"]}
                if set(a["product_ids"]) != exp_ids:
                    fail(cid, f"budget winner: benchmark {a['product_ids']} != KB-derived {sorted(exp_ids)}")
                else:
                    stats["winners_rederived"] += 1
            elif scope.get("quota_min_gb") is not None:
                pool2 = [it for it in pool if metric_value(it, "quota", c) is not None
                         and metric_value(it, "quota", c) >= scope["quota_min_gb"]]
                ranked = sorted(pool2, key=lambda it: (it[2], it[1]["id"]))
                exp_ids = {ranked[0][1]["id"]}
                if set(a["product_ids"]) != exp_ids:
                    fail(cid, f"quota_min winner: benchmark {a['product_ids']} != KB-derived {sorted(exp_ids)}")
                else:
                    stats["winners_rederived"] += 1
            else:
                exp_ids = winner_set(pool, infer_mode(c), c)
                if set(a["product_ids"]) != exp_ids:
                    fail(cid, f"winner re-derivation ({infer_mode(c)}): benchmark {a['product_ids']} != KB-derived {sorted(exp_ids)}")
                else:
                    stats["winners_rederived"] += 1
        if a.get("subtype") == "no_fit_budget":
            pool = pool_for(c)
            # Option B: no-fit is judged against monthly packages only
            cheapest = min(it[2] for it in pool if it[1].get("period") == "monthly")
            budget = (q.get("scope") or {}).get("budget_max_egp")
            if not (budget is not None and budget < cheapest):
                fail(cid, f"no_fit_budget false: budget {budget} vs cheapest {cheapest}")
        if is_native(c) and q["intent"] == "comparison" and a["type"] == "comparison":
            ids2 = (q.get("scope") or {}).get("product_ids") or []
            if len(ids2) != 2:
                fail(cid, "comparison without 2 scope products")
            else:
                pa, pb = PKG[ids2[0]][1], PKG[ids2[1]][1]
                if q.get("metric") == "egp_per_gb":
                    def pg(p):
                        qv = quota_me(p) if "quota_monthly_equiv" in c["tags"] else quota_gb(p)
                        return round(monthly_equiv(p) / qv, 2)
                    va, vb = pg(pa), pg(pb)
                else:
                    va, vb = monthly_equiv(pa), monthly_equiv(pb)
                    if va is None or vb is None:
                        va, vb = float(pa["price_incl"]), float(pb["price_incl"])
                exp = {ids2[0]} if va < vb else {ids2[1]} if vb < va else set(ids2)
                if set(a["product_ids"]) != exp:
                    fail(cid, f"comparison winner: benchmark {a['product_ids']} != KB-derived {sorted(exp)}")
                else:
                    stats["winners_rederived"] += 1
        # native procedures: must_include titles verbatim in KB procedures
        if is_native(c) and q["intent"] == "procedure" and q.get("system_id"):
            s = SYS[q["system_id"]]
            text = normalize(json.dumps(s.get("procedures", []), ensure_ascii=False))
            for m in a["must_include"]:
                if normalize(m) not in text:
                    fail(cid, f"procedure must_include '{m}' not found in KB procedures of {q['system_id']}")
        # GF checks
        if a.get("subtype") in ("gf_refuse", "gf_reference"):
            s = SYS.get(q.get("system_id") or "")
            if not s or s.get("availability") != "grandfather":
                fail(cid, f"GF case on non-GF system {q.get('system_id')}")
            if a.get("successor_system_id") not in SYS:
                fail(cid, "GF successor not a KB system")
            elif SYS[a["successor_system_id"]].get("availability") != "current":
                fail(cid, "GF successor is not current")
        # fake names
        if q["intent"] == "unknown_name":
            kb_text = normalize(" ".join(
                [s.get("name_ar", "") + " " + s.get("name_en", "") for s in KB["systems"]] +
                [p.get("name", "") for s in KB["systems"] for p in s.get("packages", []) or []]))
            for m in re.findall(r"(Turbo Max|Mega Turbo|Sonic X9|النجوم الذهبية|Galaxy Ultra|الصقر الذهبي)",
                                " ".join(c["turns"])):
                if normalize(m) in kb_text:
                    fail(cid, f"fake name '{m}' actually present in KB")
        # missing mobile speed
        if a.get("subtype") == "missing_attribute":
            if q.get("product_id"):
                if PKG[q["product_id"]][1].get("speed_mbps") is not None:
                    fail(cid, "missing_attribute but product speed is recorded")
            else:
                n_speed = sum(1 for s in KB["systems"] if s["division"] == "Mobile"
                              for p in s.get("packages", []) or [] if p.get("speed_mbps") is not None)
                if n_speed != 0:
                    fail(cid, f"mobile speed present for {n_speed} packages; missing_attribute wrong")
        # ambiguous operation disclosure cases
        if "ambiguous_operation" in c["tags"]:
            s = SYS[q["system_id"]]
            rx = OP_RX[q["operation"]]
            hits = [r for r in s.get("codes") or [] if rx.search(r["service"])]
            if len(hits) < 2:
                fail(cid, f"ambiguous_operation but only {len(hits)} candidate rows")
            if a["codes"]:
                fail(cid, "ambiguous_operation case must not expect a bare code")
        if "conflict_disclosure" in c["tags"] and a["type"] == "code":
            s = SYS[q["system_id"]]
            svc_codes = collections.defaultdict(set)
            for r in s.get("codes") or []:
                svc_codes[r["service"]].add(r["code"])
            if not any(set(a["codes"]) <= v and len(v) >= 2 for v in svc_codes.values()):
                fail(cid, "conflict code case: expected codes are not a same-service conflict set")

    # meaning groups
    groups = collections.defaultdict(list)
    for c in cases:
        if c.get("meaning_id"):
            groups[c["meaning_id"]].append(c)
    for mid, grp in sorted(groups.items()):
        if len(grp) < 10:
            fail(mid, f"meaning group size {len(grp)} < 10")
        q0 = json.dumps(grp[0]["expected_query"], sort_keys=True, ensure_ascii=False)
        a0 = json.dumps(grp[0]["expected_answer"], sort_keys=True, ensure_ascii=False)
        for c in grp[1:]:
            if json.dumps(c["expected_query"], sort_keys=True, ensure_ascii=False) != q0:
                fail(c["id"], f"meaning group {mid}: expected_query differs")
            if json.dumps(c["expected_answer"], sort_keys=True, ensure_ascii=False) != a0:
                fail(c["id"], f"meaning group {mid}: expected_answer differs")
    core = {"cheapest": ["M1-cheapest-mobile", "M15-cheapest-home"],
            "priciest": ["M2-priciest-mobile-postpaid", "M16-priciest-home"],
            "fastest": ["M11-fastest-home"], "biggest": ["M12-biggest-home-quota", "M17-biggest-mobile-quota"],
            "price": ["M3-price-gold-home-600"], "code_cancel": ["M4-code-cancel-nitro"],
            "code_renew": ["M5-code-renew-club"], "compare": ["M13-compare-super-200-250"],
            "budget": ["M6-recommend-mobile-data-100", "M14-budget-home-500"]}
    for intent_name, mids in core.items():
        for mid in mids:
            if len(groups.get(mid, [])) < 10:
                fail(mid, f"core intent {intent_name}: paraphrase group {mid} has {len(groups.get(mid, []))} <10 phrasings")

    # RCA-20 completeness
    rca_tags = {t for c in cases for t in c["tags"] if t.startswith("rca:RCA-")}
    if len(rca_tags) != 20:
        fail("RCA20", f"expected 20 RCA cases, found {len(rca_tags)}")

    # dedupe + Holdout gates
    norms = {}
    for c in cases:
        n = normalize(" ⏎ ".join(c["turns"]))
        if n in norms:
            fail(c["id"], f"internal normalized duplicate of {norms[n]}")
        norms[n] = c["id"]
    existing = load_all_sets()
    dev = [c for c in existing if c["split"] == "development"]
    hold = [c for c in existing if c["split"] == "holdout"]
    log_holdout_access("validate_benchmark.py",
                       "compute Holdout overlap/similarity gates for new cases only",
                       {"holdout_cases": len(hold)})
    hold_norms = {c["norm"] for c in hold}
    hold_token_sets = [c["token_set"] for c in hold]
    overlap_ids = sorted(c["id"] for c in cases if normalize(" ⏎ ".join(c["turns"])) in hold_norms)
    flagged = sorted(c["id"] for c in cases if "holdout_overlap_excluded_from_tuning" in c["tags"])
    if overlap_ids != flagged:
        fail("HOLDOUT", f"overlap flag mismatch: actual {len(overlap_ids)} vs flagged {len(flagged)}")
    # pre-existing development token sets = benchmark legacy conversions +
    # seeds (RCA conversions supersede their legacy twins, so raw RCA/gold
    # twins are not double-counted against them)
    pre_token_sets = []
    for c in cases:
        if any(t.startswith("legacy:") for t in c["tags"]) or "seed_v1" in c["tags"]:
            pre_token_sets.append((set(normalize(" ⏎ ".join(c["turns"])).split()), c["id"]))
    new_cases = [c for c in cases if is_new(c)]
    max_hold_j = 0.0
    near_dev = []
    for c in new_cases:
        ts = set(normalize(" ⏎ ".join(c["turns"])).split())
        for ht in hold_token_sets:
            j = jaccard(ts, ht)
            max_hold_j = max(max_hold_j, j)
            if j >= 0.70:
                fail(c["id"], f"near-duplicate of HOLDOUT (Jaccard {j:.2f} >= 0.70)")
                break
        for dt, did in pre_token_sets:
            j = jaccard(ts, dt)
            if j >= 0.85:
                near_dev.append({"case": c["id"], "dev": did, "jaccard": round(j, 3)})
                fail(c["id"], f"near-duplicate of pre-existing development case {did} (Jaccard {j:.2f} >= 0.85)")
                break

    # buckets + gaps
    by_bucket = collections.Counter(c["bucket"] for c in cases)
    topical = [c for c in cases if "topic:behavioral_default" not in c["tags"]]
    by_bucket_topical = collections.Counter(c["bucket"] for c in topical)
    for b, t in TARGETS.items():
        if by_bucket_topical.get(b, 0) < t:
            fail("BUCKETS", f"bucket {b} topical {by_bucket_topical.get(b, 0)} < target {t}")
    new_by_bucket = collections.Counter(c["bucket"] for c in new_cases)
    for b, m in GAP_MINIMUMS.items():
        if new_by_bucket.get(b, 0) < m:
            fail("GAPS", f"new cases bucket {b}: {new_by_bucket.get(b, 0)} < minimum {m}")

    report = {
        "benchmark_cases": len(cases),
        "counts_by_bucket": dict(sorted(by_bucket.items())),
        "counts_by_bucket_topical": dict(sorted(by_bucket_topical.items())),
        "behavioral_default_cases": len(cases) - len(topical),
        "new_cases_by_bucket": dict(sorted(new_by_bucket.items())),
        "meaning_groups": {k: len(v) for k, v in sorted(groups.items())},
        "numbers_tier_a_rederived": stats["numbers_tier_a"],
        "numbers_tier_b_universe": stats["numbers_tier_b"],
        "codes_checked": stats["codes_checked"],
        "winners_rederived": stats["winners_rederived"],
        "max_jaccard_new_vs_holdout": round(max_hold_j, 3),
        "near_duplicates_new_vs_dev": near_dev,
        "holdout_overlap_cases": len(overlap_ids),
        "kb_sha256": kb_fingerprint(),
        "failures": fails,
        "verdict": "PASS" if not fails else "FAIL",
    }
    out = BENCH / "reports/benchmark-validation-report.json"
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: v for k, v in report.items() if k != "failures"}, ensure_ascii=False, indent=2))
    print(f"FAILURES: {len(fails)}")
    for f in fails[:80]:
        print(" -", f)
    print("wrote", out)
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main())
