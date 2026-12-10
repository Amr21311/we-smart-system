#!/usr/bin/env python3
"""AI CORE 4.0 Phase ح — Benchmark Development set generator.

Builds tests/benchmark-4.0/benchmark-dev.json from four deterministic
inputs, with every expected number/code/winner COMPUTED from
data/merged-v4.json (never hand-guessed):

  1. Legacy Development suites converted to the benchmark schema
     (gold 403 + testset583-dev 408 + dialect 159 + RCA 20), deduped by
     normalized text (862 unique). Gold setup-overlay cases (10) are
     excluded with disclosure: the schema has no setup field.
  2. Seed v1 cases (255, already validated in phase-h-design).
  3. Gap-closure families closing the coordinator bucket gaps
     (mobile +67, prepaid_postpaid +63, codes_procedures +29,
      gold_pay +10, comparisons +8, fixed +6) as minimums.
  4. Adversarial paraphrase families M11-M18 (>=10 phrasings each,
     shared expected_query) for fastest/biggest/compare/budget and
     cheapest/priciest home + biggest mobile quota.

Metric contract (Phase ج): monthly_equiv_incl = price_incl/period_months
(monthly=1, quarterly=3, annual/yearly=12; once/None excluded from
superlative pools); default customer=consumer; addon/device/recharge
excluded from package pools; billing-scoped queries exclude
billing=null; tie-break metric -> price_incl -> product_id; exact
metric ties reported as tie sets. Quota superlatives/budget picks rank
by monthly-equivalent quota (quota_gb/period_months) so annual totals
never beat monthly quotas unfairly; the stored KB quota is still the
reported number. Voice capacity = max numeric among minutes_local,
local_minutes_and_sms, voice_minutes, minutes_local_gov, units
(alternative recordings of the voice allowance).

Code policy (Phase هـ gate): operation cases are generated ONLY for
uniquely-uncontested (system, operation) rows; ambiguous operations
expect clarify/disclosure, never a bare code.

Holdout is read ONLY for overlap exclusion flags (logged).
"""
import collections
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from common import (BENCH, GAP_MINIMUMS, KB_PATH, SEED_PATH, TARGETS,
                    behavior_tags, jaccard, kb_fingerprint, load_all_sets,
                    load_json, log_holdout_access, normalize,
                    primary_bucket)

KB = load_json(KB_PATH)
PM = {"monthly": 1, "quarterly": 3, "annual": 12, "yearly": 12}
BIZ_SYSTEMS = {s["id"] for s in KB["systems"] if "business" in s["id"]}
EXCLUDE_SUPER_SYSTEMS = {"nitro-extra", "recharge-services", "agda3-shahna",
                         "roaming", "routers-cpe", "mifi-devices",
                         "internet-addons", "dex-cordless-d1005"}
EXCLUDE_SUPER_CATS = {"addon", "device", "recharge"}
SYS = {s["id"]: s for s in KB["systems"]}
PKG = {}
for s in KB["systems"]:
    for p in s.get("packages", []) or []:
        PKG[p["id"]] = (s, p)

GF_SUCCESSOR = {  # Amr standing GF rule (2026-12-04), policy provenance
    "telephonet": "we-onehome", "indigo-home": "we-onehome",
    "indigo-open": "we-gold", "indigo-cl": "we-gold", "indigo-plus": "we-gold",
    "old-kix": "super-kix", "new-kix": "super-kix", "ahlawy": "super-kix",
    "system-12pt": "super-kix", "tazbeet-old": "tazbeet-new",
    "old-control-kix": "tazbeet-new", "grandfather-control": "tazbeet-new",
}
BUCKET_PREFIX = {"mobile": "MOB", "fixed": "FIX", "prepaid_postpaid": "BIL",
                 "codes_procedures": "COD", "gold_pay": "GLD",
                 "comparisons": "CMP", "dialect_typos": "DIA"}

NEW_CASES = []          # gap closures + paraphrase families + RCA conversions
_counter = collections.Counter()
_used_ids = set()


def register_id(cid):
    _used_ids.add(cid)
    m = re.match(r"^BM-([A-Z]{3,4})-([0-9]{4})$", cid)
    if m:
        _counter[m.group(1)] = max(_counter[m.group(1)], int(m.group(2)))


def cid(prefix):
    while True:
        _counter[prefix] += 1
        c = f"BM-{prefix}-{_counter[prefix]:04d}"
        if c not in _used_ids:
            _used_ids.add(c)
            return c


def fmt(n):
    return f"{float(n):,.2f}"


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


def quota_monthly_equiv(p):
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


def scope_products(divisions=None, billing=None, categories=None, systems=None,
                   customer="consumer", require_quota=False, require_speed=False,
                   require_voice=False):
    out = []
    for s in KB["systems"]:
        if s.get("availability") != "current":
            continue
        if divisions and s["division"] not in divisions:
            continue
        if systems and s["id"] not in systems:
            continue
        if s["id"] in EXCLUDE_SUPER_SYSTEMS:
            continue
        if customer == "consumer" and s["id"] in BIZ_SYSTEMS:
            continue
        if customer == "business" and s["id"] not in BIZ_SYSTEMS:
            continue
        for p in s.get("packages", []) or []:
            if p.get("category") in EXCLUDE_SUPER_CATS:
                continue
            if categories and p.get("category") not in categories:
                continue
            if billing and p.get("billing") != billing:
                continue
            me = monthly_equiv(p)
            if me is None:
                continue
            if require_quota and quota_monthly_equiv(p) is None:
                continue
            if require_speed and p.get("speed_mbps") is None:
                continue
            if require_voice and voice_capacity(p) is None:
                continue
            out.append((s, p, me))
    return out


def rank_pool(pool, mode):
    """mode: cheapest|priciest|speed|quota|voice|per_gb. Returns ranked list."""
    if mode == "cheapest":
        return sorted(pool, key=lambda it: (it[2], float(it[1]["price_incl"]), it[1]["id"]))
    if mode == "priciest":
        return sorted(pool, key=lambda it: (-it[2], float(it[1]["price_incl"]), it[1]["id"]))
    if mode == "speed":
        return sorted(pool, key=lambda it: (-float(it[1]["speed_mbps"]), it[2], it[1]["id"]))
    if mode == "quota":
        return sorted(pool, key=lambda it: (-quota_monthly_equiv(it[1]), it[2], it[1]["id"]))
    if mode == "voice":
        return sorted(pool, key=lambda it: (-voice_capacity(it[1]), it[2], it[1]["id"]))
    if mode == "per_gb":
        return sorted(pool, key=lambda it: (round(it[2] / quota_monthly_equiv(it[1]), 2), it[2], it[1]["id"]))
    raise ValueError(mode)


def metric_value(item, mode):
    s, p, me = item
    if mode in ("cheapest", "priciest"):
        return me
    if mode == "speed":
        return float(p["speed_mbps"])
    if mode == "quota":
        return quota_monthly_equiv(p)
    if mode == "voice":
        return voice_capacity(p)
    if mode == "per_gb":
        return round(me / quota_monthly_equiv(p), 2)
    raise ValueError(mode)


def winner(pool, mode):
    ranked = rank_pool(pool, mode)
    win = ranked[0]
    wv = metric_value(win, mode)
    ties = [it for it in ranked if metric_value(it, mode) == wv]
    return win, ties, ranked


def num(value, unit, role, pid=None, formula=None):
    return {"value": round(float(value), 2) if abs(float(value)) >= 0.01 or float(value) == 0 else float(value),
            "unit": unit, "role": role, "product_id": pid, "formula": formula}


def eq(intent, service_line=None, category=None, payment_type=None,
       system_id=None, product_id=None, operation=None, metric=None, scope=None):
    d = {"intent": intent, "service_line": service_line, "category": category,
         "payment_type": payment_type, "system_id": system_id,
         "product_id": product_id, "operation": operation, "metric": metric}
    if scope:
        d["scope"] = scope
    return d


def ea(type_, product_ids=None, numbers=None, codes=None, must=None, mustnot=None,
       subtype=None, successor=None):
    return {"type": type_, "product_ids": product_ids or [], "numbers": numbers or [],
            "codes": codes or [], "must_include": must or [],
            "must_not_include": mustnot or [], "subtype": subtype,
            "successor_system_id": successor}


def add_new(bucket, turns, query, answer, source_kind, detail, inputs,
            tags=None, meaning_id=None, layers=None, note=None):
    if isinstance(turns, str):
        turns = [turns]
    NEW_CASES.append({
        "id": cid(BUCKET_PREFIX[bucket]), "bucket": bucket, "tags": tags or [],
        "meaning_id": meaning_id, "turns": turns,
        "expected_query": query, "expected_answer": answer,
        "source": {"kind": source_kind, "detail": detail},
        "scoring": {"layers": layers or ["intent", "entity", "answer", "numeric", "grounded"],
                    "pass_rule": "all_required_layers", "tolerance_egp": 0.01,
                    "note": note},
        "provenance": {"kb_file": "data/merged-v4.json",
                       "derivation": detail, "inputs": inputs},
    })


def service_line_of_system(s):
    return {"Mobile": "mobile", "FBB": "fixed", "FV": "fixed",
            "GEN": "wallet" if s["id"] == "we-pay" else "fixed"}.get(s["division"], "fixed")


def price_case(pid, bucket, question, tags=None, meaning_id=None):
    s, p = PKG[pid]
    price = float(p["price_incl"])
    add_new(bucket, question,
            eq("price", service_line=service_line_of_system(s),
               system_id=s["id"], product_id=pid, metric="price_incl"),
            ea("product", [pid], [num(price, "EGP", "price_incl", pid)],
               must=[fmt(price), p["name"]]),
            "computed_from_kb", f"price_incl of {pid} read from KB",
            [f"systems[{s['id']}].packages[{pid}].price_incl={p['price_incl']}"],
            tags=tags, meaning_id=meaning_id)


def attribute_case(pid, bucket, question, role, value, unit, must_extra=None, tags=None):
    s, p = PKG[pid]
    add_new(bucket, question,
            eq("attribute", service_line=service_line_of_system(s),
               system_id=s["id"], product_id=pid,
               metric={"quota": "quota_gb", "speed": "speed_mbps"}.get(role)),
            ea("product", [pid], [num(value, unit, role, pid)],
               must=[p["name"]] + (must_extra or [])),
            "computed_from_kb", f"{role} of {pid} read from KB",
            [f"systems[{s['id']}].packages[{pid}] {role}={value}"],
            tags=tags)


def superlative_case(bucket, question, pool, mode, query, detail, inputs,
                     tags=None, meaning_id=None, extra_mustnot=None, layers=None):
    win, ties, ranked = winner(pool, mode)
    s, p, me = win
    tie_ids = [it[1]["id"] for it in ties]
    numbers = [num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months")]
    if mode == "speed":
        numbers.append(num(p["speed_mbps"], "Mbps", "speed", p["id"]))
    if mode == "quota":
        numbers.append(num(quota_gb(p), "GB", "quota", p["id"]))
    if mode == "voice":
        numbers.append(num(voice_capacity(p), "minutes", "minutes", p["id"]))
    if mode == "per_gb":
        numbers.append(num(round(me / quota_monthly_equiv(p), 2), "EGP/GB", "egp_per_gb", p["id"],
                           "monthly_equiv/quota_monthly_equiv"))
        numbers.append(num(quota_gb(p), "GB", "quota", p["id"]))
    if p.get("staff50_price_incl") is not None and mode == "priciest":
        numbers.append(num(p["staff50_price_incl"], "EGP/month", "staff_price", p["id"]))
    must = [fmt(me), p["name"]]
    add_new(bucket, question, query,
            ea("product", tie_ids, numbers, must=must, mustnot=extra_mustnot or []),
            "paraphrase_program" if meaning_id else "computed_from_kb",
            detail, inputs + [f"winner {p['id']} monthly_equiv={me} ties={tie_ids}"],
            tags=tags, meaning_id=meaning_id, layers=layers)
    return win, ties


def budget_case(bucket, question, pool, budget, query, detail, inputs, tags=None, meaning_id=None):
    # Amr Option B (2026-12-10): a monthly budget contains MONTHLY
    # packages only — annuals never count as in-budget (they are
    # comparison-only with monthly equivalent + upfront disclosed).
    inb = [it for it in pool if it[1].get("period") == "monthly" and it[2] <= budget and quota_monthly_equiv(it[1]) is not None]
    assert inb, f"empty budget pool {budget}"
    ranked = sorted(inb, key=lambda it: (-quota_monthly_equiv(it[1]), it[2], it[1]["id"]))
    s, p, me = ranked[0]
    add_new(bucket, question, query,
            ea("product", [p["id"]],
               [num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months"),
                num(quota_gb(p), "GB", "quota", p["id"]),
                num(budget, "EGP", "budget", None)],
               must=[fmt(me), p["name"]]),
            "paraphrase_program" if meaning_id else "computed_from_kb",
            detail, inputs + [f"winner {p['id']} monthly_equiv={me} quota_gb={quota_gb(p)} quota_me={quota_monthly_equiv(p)}"],
            tags=(tags or []) + ["quota_monthly_equiv"], meaning_id=meaning_id)
    return ranked[0]


def compare_case(a, b, bucket="comparisons", metric="monthly_equiv_incl", qtext=None, tags=None, meaning_id=None):
    sa, pa = PKG[a]
    sb, pb = PKG[b]
    mea, meb = monthly_equiv(pa), monthly_equiv(pb)
    assert mea and meb, (a, b)
    if metric == "egp_per_gb":
        va = round(mea / quota_monthly_equiv(pa), 2)
        vb = round(meb / quota_monthly_equiv(pb), 2)
        role, unit = "egp_per_gb", "EGP/GB"
        formula = "monthly_equiv/quota_monthly_equiv"
    else:
        va, vb = mea, meb
        role, unit = "monthly_equiv", "EGP/month"
        formula = "price_incl/period_months"
    win_ids = [a] if va < vb else [b] if vb < va else [a, b]
    diff = round(abs(va - vb), 2)
    q = eq("comparison", service_line=service_line_of_system(sa), metric=metric,
           scope={"availability": "current", "customer_type": "consumer",
                  "product_ids": [a, b]})
    if sa["id"] == sb["id"]:
        q["system_id"] = sa["id"]
    numbers = [num(va, unit, role, a, formula), num(vb, unit, role, b, formula),
               num(diff, unit, "difference", None, "abs(a-b) on metric")]
    if metric == "egp_per_gb":
        numbers += [num(mea, "EGP/month", "monthly_equiv", a, "price_incl/period_months"),
                    num(meb, "EGP/month", "monthly_equiv", b, "price_incl/period_months")]
    _cmp_templates = [
        "العميل بيقارن بين {a} و{b} من حيث التكلفة الشهرية، انهي اوفر وفرق كام؟",
        "عايز اعرف الفرق الشهري بين {a} و{b} ومين ارخص فيهم",
        "بين {a} و{b} انهي اختيار اوفر كل شهر؟",
        "لو قارنا {a} بـ{b} على اساس الشهر، مين يكسب في السعر؟",
    ]
    text = qtext or _cmp_templates[(len(a) + len(b)) % len(_cmp_templates)].format(a=pa["name"], b=pb["name"])
    add_new(bucket, text, q,
            ea("comparison", win_ids, numbers,
               must=[fmt(va), fmt(vb), PKG[win_ids[0]][1]["name"]]),
            "paraphrase_program" if meaning_id else "computed_from_kb",
            f"comparison on {metric}: {a}={va} vs {b}={vb}",
            [f"{a} {role}={va}", f"{b} {role}={vb}", f"winner={win_ids}"],
            tags=(tags or []) + (["quota_monthly_equiv"] if metric == "egp_per_gb" else []),
            meaning_id=meaning_id)


# ================================================================ legacy conversion
_NUM_RE = re.compile(r"[0-9][0-9,]*\.?[0-9]*")
_CODE_RE = re.compile(r"[*#][0-9*#a-zA-Z\u0600-\u06FF]*#?")


def kb_number_universe():
    """All KB-traceable numeric values (Tier-B universe for legacy numbers):
    every numeric KB field and every number stated in KB text, plus
    documented derivations: monthly equivalents, per-GB prices, contract
    dues (price+deposit), setup+price, VAT-inclusive effective prices,
    period totals (monthly_equiv x3/x12/x24), quota unit conversions
    (GB x1000/x1024), per-package minute-field sums, and pairwise sums /
    differences of monthly equivalents."""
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
            for m in _NUM_RE.findall(o.replace("٫", ".")):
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
                q = quota_monthly_equiv(p)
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
    """Tier-B traceability: KB universe, or arithmetic of a KB value with a
    number stated in the question (e.g. over-budget shortfall = price - budget)."""
    v = round(float(value), 2)
    if v in UNIVERSE:
        return True
    for qn in question_numbers:
        if round(v + qn, 2) in UNIVERSE or round(abs(v - qn), 2) in UNIVERSE:
            return True
    return False


UNIVERSE = kb_number_universe()
NAME_TO_PID = {}
for s in KB["systems"]:
    for p in s.get("packages", []) or []:
        NAME_TO_PID.setdefault(normalize(p["name"]), p["id"])
        NAME_TO_PID.setdefault(normalize(p["id"].replace("-", " ")), p["id"])


def attribute_value(value, preferred_pid=None):
    """Return (pid, role) if value re-derives exactly for a unique product."""
    v = round(float(value), 2)
    if preferred_pid and preferred_pid in PKG:
        s, p = PKG[preferred_pid]
        checks = [("price_incl", p.get("price_incl")), ("monthly_equiv", monthly_equiv(p)),
                  ("staff_price", p.get("staff50_price_incl")),
                  ("due_at_contracting", round(float(p["price_incl"]) + deposit_of(p), 2)
                   if p.get("price_incl") is not None and deposit_of(p) is not None else None),
                  ("deposit", deposit_of(p)), ("quota", quota_gb(p)),
                  ("speed", p.get("speed_mbps")), ("minutes", voice_capacity(p))]
        for role, exp in checks:
            if exp is not None and abs(float(exp) - v) <= 0.011:
                return preferred_pid, role
    hits = []
    for pid, (s, p) in PKG.items():
        if p.get("price_incl") is not None and abs(float(p["price_incl"]) - v) <= 0.011:
            hits.append((pid, "price_incl"))
        elif monthly_equiv(p) is not None and abs(monthly_equiv(p) - v) <= 0.011:
            hits.append((pid, "monthly_equiv"))
    pids = {h[0] for h in hits}
    if len(pids) == 1:
        return hits[0]
    return None


def legacy_numbers(values, preferred_pid=None, budget=None):
    """Build schema numbers[] from legacy numeric expectations.
    Attributed numbers re-derive exactly; unattributed stay product_id=null
    and are universe-checked by the validator."""
    out, seen = [], set()
    for v in values:
        try:
            fv = round(float(str(v).replace(",", "")), 2)
        except (TypeError, ValueError):
            continue
        if fv in seen:
            continue
        seen.add(fv)
        if budget is not None and abs(fv - float(budget)) <= 0.011:
            out.append(num(fv, "EGP", "budget", None))
            continue
        att = attribute_value(fv, preferred_pid)
        if att:
            pid, role = att
            unit = {"price_incl": "EGP", "monthly_equiv": "EGP/month",
                    "staff_price": "EGP/month", "due_at_contracting": "EGP",
                    "deposit": "EGP", "quota": "GB", "speed": "Mbps",
                    "minutes": "minutes"}[role]
            out.append(num(fv, unit, role, pid))
        else:
            out.append(num(fv, "EGP", "price_incl", None))
    return out


def numeric_strings(strings):
    vals = []
    for st in strings or []:
        for alt in str(st).split("|"):
            t = alt.strip().replace(",", "")
            if re.fullmatch(r"[0-9]+(\.[0-9]+)?", t):
                vals.append(float(t))
    return vals


ALL_KB_CODES = set()
for _s in KB["systems"]:
    for _c in _s.get("codes", []) or []:
        ALL_KB_CODES.add(_c["code"])
for _c in KB["general"].get("codes", []) or []:
    ALL_KB_CODES.add(_c["code"])


def code_strings(strings):
    """Only exact KB codes become codes[] expectations. Partial-code
    substring expectations (e.g. '*999') stay in must_include only."""
    out = []
    for st in strings or []:
        for m in _CODE_RE.findall(str(st)):
            if m in ALL_KB_CODES and m not in out:
                out.append(m)
        if str(st).strip() in ALL_KB_CODES and str(st).strip() not in out:
            out.append(str(st).strip())
    return out


_INTENT_MAP_GOLD = {"price": "price", "fee": "price", "budget": "recommend",
                    "cheapest": "superlative", "compare": "comparison",
                    "code": "code", "procedure": "procedure", "list": "list",
                    "followup": "price"}
_OP_KEYWORDS = [("cancellation", r"إلغاء|الغاء|الغي|ألغي|يلغي|وقف الباقه"),
                ("renewal", r"تجديد|اجدد|أجدد|يجدد"),
                ("activation", r"اشتراك|اشترك|تفعيل"),
                ("inquiry", r"استعلام|استفسار|معرفه|معرفة|رصيد|متبقي"),
                ("transfer", r"تحويل"),
                ("migration", r"ترحيل|نقل ل|تحويل ل"),
                ("modification", r"تعديل|تغيير")]


def infer_operation(text):
    n = normalize(text)
    for op, rx in _OP_KEYWORDS:
        if re.search(rx, n):
            return op
    return None


def infer_intent(text, native_intent=None, behavior=None, has_code=False, has_price=False):
    if native_intent and native_intent in _INTENT_MAP_GOLD:
        return _INTENT_MAP_GOLD[native_intent]
    n = normalize(text)
    if behavior == "refuse_with_successor":
        return "sell_request"
    if re.search(r"(قارن|مقارنه|الفرق بين|compare)", n):
        return "comparison"
    if has_code or re.search(r"(كود|اكواد|ussd)", n):
        return "code"
    if re.search(r"(ارخص|اغلي|اعلي|اسرع|اكبر|اقل|cheapest|priciest|fastest)", n):
        return "superlative"
    if re.search(r"(عايز|عاوز|رشح|انسب|احسن|recommend)", n):
        return "recommend"
    if re.search(r"(ازاي|اجراء|خطوات|اوراق|مستندات)", n):
        return "procedure"
    if has_price or re.search(r"(سعر|بكام|تمن|كام|price)", n):
        return "price"
    if re.search(r"(ايه الباقات|قائمه|كل الباقات|list)", n):
        return "list"
    return "attribute"


def topical_bucket(case, product_ids, system_id):
    """Second-pass intended-topic bucket for other_crosscutting / dialect
    overflow. Returns (bucket, confidence)."""
    n = case["norm"]
    if re.search(r"(قارن|مقارنه|الفرق بين|compare)", n):
        return "comparisons", "high"
    raw = case["raw"]
    expect = raw.get("expect") or {}
    if expect.get("code") or re.search(r"(كود|اكواد|ussd)", n):
        return "codes_procedures", "high"
    pid = product_ids[0] if product_ids else None
    if pid and pid in PKG:
        s, p = PKG[pid]
        if s["id"] in ("we-gold", "we-pay"):
            return "gold_pay", "high"
        if p.get("billing") in ("prepaid", "postpaid") and re.search(r"(كارت|فاتوره|مسبق|اجل)", n):
            return "prepaid_postpaid", "high"
        return ("mobile" if s["division"] == "Mobile" else "fixed"), "high"
    if system_id and system_id in SYS:
        s = SYS[system_id]
        if s["id"] in ("we-gold", "we-pay"):
            return "gold_pay", "high"
        return ("mobile" if s["division"] == "Mobile" else "fixed"), "high"
    if re.search(r"(gold|جولد|الدهبي|محفظه|we pay|وي باي)", n):
        return "gold_pay", "high"
    if re.search(r"(كارت|فاتوره|مسبق الدفع|اجل|اخر الشهر|prepaid|postpaid)", n):
        return "prepaid_postpaid", "high"
    if re.search(r"(موبايل|نيترو|كيكس|تظبيط|nitro|kix|كلوب|club|خط موبايل|دقايق|وحدات)", n):
        return "mobile", "high"
    if re.search(r"(نت البيت|انترنت|ارضي|سوبر|وان هوم|onehome|space|اير|air|life|لايف|sonic|سونك|واي فاي|راوتر|البيت|خط ارضي)", n):
        return "fixed", "high"
    if re.search(r"(ازاي|اجراء|خطوات|اوراق|مستندات|اشترك|الغي|تجديد)", n):
        return "codes_procedures", "medium"
    if expect.get("division") == "Mobile":
        return "mobile", "medium"
    if expect.get("division") in ("FBB", "FV"):
        return "fixed", "medium"
    return None, "none"

_GF_KEYWORDS = [
    ("telephonet", r"تيليفونت|telephonet"),
    ("indigo-home", r"انديجو هوم|indigo home"),
    ("indigo-plus", r"انديجو بلس|indigo plus"),
    ("indigo-cl", r"انديجو كل|indigo cl|انديجو سي ال"),
    ("indigo-open", r"انديجو اوبن|indigo open|فاتوره مفتوحه"),
    ("tazbeet-old", r"تظبيط القديم|tazbeet old"),
    ("old-control-kix", r"كنترول كيكس القديم|old control"),
    ("grandfather-control", r"جراندفاذر|grandfather control"),
    ("system-12pt", r"اتناشر قرش|12 قرش|نظام 12|12pt"),
    ("old-kix", r"كيكس القديم|old kix"),
    ("new-kix", r"نيو كيكس|new kix"),
    ("ahlawy", r"اهلاوي|ahlawy"),
    ("indigo-open", r"انديجو|indigo"),  # generic Indigo -> open (documented default)
]


def detect_gf_system(text, system_id=None):
    if system_id in GF_SUCCESSOR:
        return system_id
    n = normalize(text)
    for gid, rx in _GF_KEYWORDS:
        if re.search(rx, n):
            return gid
    for gid in GF_SUCCESSOR:
        if normalize(SYS[gid]["name_ar"]) in n or gid in n:
            return gid
    return None


def convert_legacy(case, holdout_norms):
    """Convert one deduped legacy Development case to the benchmark schema.
    Returns (case_dict, meta) or (None, reason) when excluded."""
    raw = case["raw"]
    src = case["source"]
    text = " ".join(case["turns"])
    tags = ["legacy:" + src, "legacy_id:" + str(case["id"])] + behavior_tags(case)
    if case["norm"] in holdout_norms:
        tags.append("holdout_overlap_excluded_from_tuning")

    if src == "gold" and raw.get("setup"):
        return None, "gold setup-overlay case; schema has no setup field (kept in gold suite only)"

    expect = raw.get("expect") or {}
    exp583 = raw.get("expected") or {}
    behavior = exp583.get("behavior")
    must = list(expect.get("inc") or []) or list(exp583.get("must_include") or []) or list(raw.get("inc") or [])
    mustnot = list(expect.get("not") or []) or list(exp583.get("must_not_include") or [])
    codes = []
    if expect.get("code"):
        codes.append(str(expect["code"]))
    codes += [c for c in code_strings(must) if c not in codes]

    # ---- product / system resolution
    product_ids = []
    system_id = None
    scope_products = []
    calc = expect.get("calc") or {}
    numeric583 = exp583.get("numeric") or {}
    src583 = raw.get("source") or {}
    if expect.get("headlineId"):
        product_ids = [expect["headlineId"]]
    if calc.get("pkg"):
        product_ids = [calc["pkg"]]
    if (expect.get("categoryOf") or {}).get("pkg"):
        product_ids = [expect["categoryOf"]["pkg"]]
    if numeric583.get("cheaper_package_id"):
        product_ids = [numeric583["cheaper_package_id"]]
        scope_products = list(src583.get("package_ids") or [])
    if src583.get("system_id"):
        system_id = src583["system_id"]
    if not product_ids:
        for m in must:
            pid = NAME_TO_PID.get(normalize(m))
            if pid and pid not in product_ids:
                product_ids.append(pid)
    product_ids = [p for p in product_ids if p in PKG]
    if product_ids and not system_id:
        system_id = PKG[product_ids[0]][0]["id"]
    if not scope_products and len(product_ids) >= 2:
        scope_products = product_ids[:2]

    # ---- numbers
    budget = expect.get("budgetMax")
    if budget is None:
        budget = expect.get("advisorBudget")
    num_values = []
    if expect.get("price") is not None:
        num_values.append(float(expect["price"]))
    for k in ("incl", "staff_incl", "deposit", "due_at_contracting"):
        if calc.get(k) is not None:
            num_values.append(float(calc[k]))
    if numeric583.get("price_difference") is not None:
        num_values.append(float(numeric583["price_difference"]))
    num_values += numeric_strings(must)
    preferred = product_ids[0] if product_ids else None
    numbers = legacy_numbers(num_values, preferred, budget)
    # calc roles are exact by construction; re-attribute precisely
    if calc.get("pkg") and calc["pkg"] in PKG:
        numbers = []
        p = PKG[calc["pkg"]][1]
        if calc.get("incl") is not None:
            numbers.append(num(p["price_incl"], "EGP", "price_incl", calc["pkg"]))
        if calc.get("staff_incl") is not None and p.get("staff50_price_incl") is not None:
            numbers.append(num(p["staff50_price_incl"], "EGP/month", "staff_price", calc["pkg"]))
        if calc.get("deposit") is not None and deposit_of(p) is not None:
            numbers.append(num(deposit_of(p), "EGP", "deposit", calc["pkg"]))
        if calc.get("due_at_contracting") is not None and deposit_of(p) is not None:
            numbers.append(num(round(float(p["price_incl"]) + deposit_of(p), 2),
                               "EGP", "due_at_contracting", calc["pkg"],
                               "price_incl+deposit"))
    if numeric583.get("price_difference") is not None and len(scope_products) == 2 \
            and all(x in PKG for x in scope_products):
        _ma, _mb = monthly_equiv(PKG[scope_products[0]][1]), monthly_equiv(PKG[scope_products[1]][1])
        if _ma is not None and _mb is not None:
            diff = abs(_ma - _mb)
        else:  # period-less products (e.g. recharge): difference on price_incl
            diff = abs(float(PKG[scope_products[0]][1]["price_incl"]) - float(PKG[scope_products[1]][1]["price_incl"]))
        numbers = [n for n in numbers if abs(n["value"] - float(numeric583["price_difference"])) > 0.011]
        numbers.append(num(diff, "EGP/month", "difference", None, "abs(a-b) on metric"))

    # ---- legacy number correction: drop numbers that are not KB-traceable
    # (e.g. scenario estimates, which are engine-rule outputs, not KB facts).
    # Every drop is tagged and recorded in provenance; must_include numeric
    # alternatives for dropped values are removed with them.
    qnums = {round(float(m.replace(",", "")), 2)
             for m in _NUM_RE.findall(normalize(text))}
    corrections = []
    kept_numbers = []
    for n in numbers:
        if n.get("product_id") is None and n["role"] not in ("budget", "difference") \
                and not traceable(n["value"], qnums):
            corrections.append(n["value"])
        else:
            kept_numbers.append(n)
    if corrections:
        numbers = kept_numbers
        new_must = []
        for m in must:
            alts = []
            for alt in str(m).split("|"):
                t = alt.strip().replace(",", "")
                if re.fullmatch(r"[0-9]+(\.[0-9]+)?", t) and round(float(t), 2) in corrections:
                    continue
                alts.append(alt)
            if alts:
                new_must.append("|".join(alts))
        must = new_must
        tags.append("legacy_number_corrected")

    # ---- intent / type / subtype
    intent = infer_intent(text, expect.get("intent"), behavior,
                          has_code=bool(codes), has_price=expect.get("price") is not None)
    subtype = None
    if behavior == "refuse_with_successor":
        atype, subtype = "abstain", "gf_refuse"
    elif behavior == "abstain" or expect.get("abstain"):
        atype = "abstain"
        subtype = "not_found" if re.search(r"(turbo|تربو|وهمي|خيالي)", normalize(text)) else None
    elif behavior == "clarify" or expect.get("clarify"):
        atype = "clarify"
        subtype = "ambiguous_category" if intent in ("superlative", "recommend") else "ambiguous_referent"
    elif intent == "comparison":
        atype = "comparison"
    elif intent == "code" and codes:
        atype = "code"
    else:
        atype = "product"
    if (exp583.get("checks") or {}).get("disclose_conflict"):
        tags.append("conflict_disclosure")
        must = must + ["غير مؤكد|قيد التأكيد|مش مؤكد|لم يُحسم|قيد المراجعة"]
        if atype == "product" and not product_ids:
            atype = "abstain"
            subtype = "not_found"
    if atype == "abstain" and subtype is None and behavior == "abstain":
        subtype = "not_found" if case.get("native_category") in ("missing_info", "out_of_scope", "trick") else None
    if intent == "superlative" and re.search(r"(سرعه|اسرع)", normalize(text)) and atype == "product":
        pass  # speed superlatives keep product expectations from legacy

    # ---- query slots
    division = expect.get("division")
    if not division and product_ids:
        division = PKG[product_ids[0]][0]["division"]
    if not division and system_id in SYS:
        division = SYS[system_id]["division"]
    service_line = {"Mobile": "mobile", "FBB": "fixed", "FV": "fixed"}.get(division)
    if service_line is None:
        n = normalize(text)
        if re.search(r"(موبايل|نيترو|كيكس|nitro|kix)", n):
            service_line = "mobile"
        elif re.search(r"(نت البيت|انترنت منزلي|ارضي|البيت|space|onehome|air|life)", n):
            service_line = "fixed"
        elif re.search(r"(محفظه|we pay|وي باي)", n):
            service_line = "wallet"
    payment = None
    grp = expect.get("group")
    if grp == "card":
        payment = "prepaid"
    elif grp == "bill":
        payment = "postpaid"
    if payment is None and product_ids:
        b = PKG[product_ids[0]][1].get("billing")
        if b in ("prepaid", "postpaid"):
            payment = b
    if payment is None:
        n = normalize(text)
        if re.search(r"(فاتوره|اجل|اخر الشهر|postpaid)", n):
            payment = "postpaid"
        elif re.search(r"(كارت|مسبق|prepaid)", n):
            payment = "prepaid"
    category = None
    if product_ids:
        category = PKG[product_ids[0]][1].get("category")
    operation = infer_operation(text) if intent in ("code", "procedure") else None
    metric = None
    if intent in ("superlative", "comparison"):
        metric = "egp_per_gb" if "سعر الجيجا" in text else "monthly_equiv_incl"
        if re.search(r"(سرعه|اسرع)", normalize(text)):
            metric = "speed_mbps"
    elif intent in ("price", "attribute"):
        metric = "price_incl"
    scope = None
    if budget is not None or scope_products:
        scope = {"availability": "current", "customer_type": "consumer"}
        if budget is not None:
            scope["budget_max_egp"] = float(budget)
        if scope_products:
            scope["product_ids"] = scope_products
    query = eq(intent, service_line=service_line, category=category,
               payment_type=payment, system_id=system_id,
               product_id=product_ids[0] if len(product_ids) == 1 else None,
               operation=operation, metric=metric, scope=scope)
    successor = None
    gf_sys = detect_gf_system(text, system_id)
    if gf_sys and subtype == "gf_refuse":
        if intent == "price":
            subtype = "gf_reference"
            atype = "product"
        query["system_id"] = gf_sys
        successor = GF_SUCCESSOR[gf_sys]
        if SYS[successor]["name_ar"] not in must and not any("موقوف" in m for m in must):
            must = must + ["موقوفة", SYS[successor]["name_ar"]]
        # attribute GF reference prices to the matching GF package
        for n in numbers:
            if n.get("product_id") is None and n["role"] == "price_incl":
                for p in SYS[gf_sys].get("packages", []) or []:
                    if p.get("price_incl") is not None and abs(float(p["price_incl"]) - n["value"]) <= 0.011:
                        n["product_id"] = p["id"]
                        if p["id"] not in product_ids:
                            product_ids = [p["id"]]
                        break
    elif subtype == "gf_refuse" and re.search(r"(الباقات القديمه|الانظمه القديمه|الأنظمة القديمة)", normalize(text)):
        # list-all-grandfather request: no single GF system
        intent = "list"
        query["intent"] = "list"
        atype = "product"
        subtype = None
        tags.append("gf_list")
        if not must:
            must = ["موقوف", "البديل الحالي"]
    answer = ea(atype, product_ids if atype in ("product", "comparison") else [],
                numbers, codes=codes, must=must, mustnot=mustnot,
                subtype=subtype, successor=successor)

    # ---- bucket
    bucket = primary_bucket(case)
    bucket_conf = "high"
    if bucket == "other_crosscutting":
        bucket, bucket_conf = topical_bucket(case, product_ids, system_id)
        if bucket is None:
            # third pass: attributed-number product, then KB system-name scan
            att_pids = [n["product_id"] for n in numbers if n.get("product_id")]
            if att_pids and att_pids[0] in PKG:
                s_att = PKG[att_pids[0]][0]
                bucket = "gold_pay" if s_att["id"] in ("we-gold", "we-pay") else (
                    "mobile" if s_att["division"] == "Mobile" else "fixed")
                bucket_conf = "medium"
            else:
                hay = normalize(text + " " + " ".join(must))
                for s_scan in KB["systems"]:
                    if normalize(s_scan["name_ar"]) in hay or normalize(s_scan.get("name_en") or "") in hay:
                        bucket = "gold_pay" if s_scan["id"] in ("we-gold", "we-pay") else (
                            "mobile" if s_scan["division"] == "Mobile" else "fixed")
                        bucket_conf = "medium"
                        break
        if bucket is None:
            bucket, bucket_conf = "dialect_typos", "default"
            tags.append("topic:behavioral_default")
        else:
            tags.append(f"topic:second_pass_{bucket_conf}")
    layers = ["intent", "entity", "answer", "grounded"]
    if numbers:
        layers.append("numeric")
    if codes:
        layers.append("code")
    if atype in ("clarify", "abstain"):
        layers.append("abstention")
    layers = sorted(set(layers), key=["intent", "entity", "retrieval", "answer",
                                       "numeric", "code", "grounded",
                                       "abstention", "confusion"].index)
    out = {
        "id": None,  # assigned in assembly
        "bucket": bucket,
        "tags": sorted(set(tags)),
        "meaning_id": None,
        "turns": case["turns"],
        "expected_query": query,
        "expected_answer": answer,
        "source": {"kind": "computed_from_kb",
                   "detail": f"converted legacy {src}:{case['id']} (cat={case.get('native_category')}); expectations re-derived/checked against KB"},
        "scoring": {"layers": layers, "pass_rule": "all_required_layers",
                    "tolerance_egp": 0.01, "note": None},
        "provenance": {"kb_file": "data/merged-v4.json",
                       "derivation": f"legacy conversion {src}:{case['id']}; bucket={bucket}({bucket_conf})",
                       "inputs": [f"legacy {src}:{case['id']}",
                                  f"products={product_ids}", f"system={system_id}"]
                                 + ([f"dropped non-KB-traceable legacy numbers: {corrections}"] if corrections else [])},
    }
    return out, {"bucket_conf": bucket_conf, "legacy_id": f"{src}:{case['id']}"}


# ================================================================ RCA conversions
def build_rca():
    """RCA-20 as schema cases. Every number/winner computed from KB;
    expectations follow tests/ai-core-rca-cases.json expected_behavior
    reconciled with Amr ambiguity policy + mandatory acceptance cases."""
    def rca(num_id, bucket, turns, query, answer, detail, inputs, tags=None, layers=None, note=None):
        add_new(bucket, turns, query, answer, "computed_from_kb", detail,
                inputs, tags=(tags or []) + ["rca20", f"rca:RCA-{num_id:02d}"],
                layers=layers, note=note)

    # RCA-01 ambiguous superlative -> clarify category
    rca(1, "mobile", "ايه اغلى نظام عندنا؟",
        eq("superlative", metric="monthly_equiv_incl"),
        ea("clarify", subtype="ambiguous_category",
           must=["موبايل|الموبايل", "بيت|ارضي|منزلي|إنترنت"]),
        "category unstated -> clarify (Amr policy); no single assumed headline",
        ["policy: clarify on unstated category"], tags=["superlative", "ambiguity"],
        layers=["intent", "entity", "answer", "abstention", "grounded"])
    # RCA-02 priciest postpaid -> Gold Standalone 2300 (mandatory acceptance case)
    pool = scope_products(divisions=["Mobile"], billing="postpaid")
    win, ties, _ = winner(pool, "priciest")
    s, p, me = win
    rca(2, "prepaid_postpaid", "اغلى نظام فاتوره",
        eq("superlative", service_line="mobile", payment_type="postpaid",
           metric="monthly_equiv_incl",
           scope={"availability": "current", "customer_type": "consumer",
                  "exclude_categories": sorted(EXCLUDE_SUPER_CATS),
                  "exclude_systems": sorted(EXCLUDE_SUPER_SYSTEMS)}),
        ea("product", [p["id"]],
           [num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months"),
            num(p["staff50_price_incl"], "EGP/month", "staff_price", p["id"])],
           must=[fmt(me), p["name"]], mustnot=["Indigo"]),
        "priciest Mobile postpaid (mandatory acceptance: اغلى نظام فاتوره -> WE Gold 2300; GF never surfaces; a labeled fixed runner-up is acceptable, the headline must be Gold)",
        [f"winner {p['id']} monthly_equiv={me}"], tags=["superlative", "billing_trap", "mandatory"])
    # RCA-03 cheapest home internet
    pool = scope_products(divisions=["FBB"], categories=["home-internet", "bundle-home", "wireless-internet"])
    win, ties, _ = winner(pool, "cheapest")
    s, p, me = win
    rca(3, "fixed", "عايز ارخص نت ارضي",
        eq("superlative", service_line="fixed", metric="monthly_equiv_incl",
           scope={"availability": "current", "customer_type": "consumer"}),
        ea("product", [p["id"]],
           [num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months"),
            num(quota_gb(p), "GB", "quota", p["id"])],
           must=[fmt(me), p["name"]], mustnot=["WE Ardy 40"]),
        "cheapest home-internet by monthly_equiv (نت ارضي = FBB, not Ardy voice)",
        [f"winner {p['id']} monthly_equiv={me}"], tags=["superlative", "mobile_fixed_trap"])
    # RCA-04 cheapest mobile (addons must never headline)
    pool = scope_products(divisions=["Mobile"])
    win, ties, _ = winner(pool, "cheapest")
    s, p, me = win
    rca(4, "mobile", "انهي باقة موبايل أرخص؟",
        eq("superlative", service_line="mobile", metric="monthly_equiv_incl",
           scope={"availability": "current", "customer_type": "consumer",
                  "exclude_categories": sorted(EXCLUDE_SUPER_CATS),
                  "exclude_systems": sorted(EXCLUDE_SUPER_SYSTEMS)}),
        ea("product", [p["id"]],
           [num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months")],
           must=[fmt(me), p["name"]], mustnot=["Extra", "WE Business Internet Nitro 15"]),
        "cheapest consumer Mobile by monthly_equiv; addons excluded by definition",
        [f"winner {p['id']} monthly_equiv={me}"], tags=["superlative", "addon_trap"])
    # RCA-05 pays end of month -> postpaid inference + category clarify
    rca(5, "prepaid_postpaid", "عندي عميل عايز يدفع آخر الشهر",
        eq("recommend", payment_type="postpaid"),
        ea("clarify", subtype="ambiguous_category",
           must=["موبايل|الموبايل", "بيت|ارضي|منزلي|إنترنت"]),
        "«يدفع آخر الشهر» -> payment_type=postpaid (concept layer); category unstated -> clarify; labeled postpaid options for both lines also accepted",
        ["concept: يدفع آخر الشهر -> postpaid"], tags=["concept:pay_end_of_month", "accept_labeled_both"],
        layers=["intent", "entity", "answer", "abstention", "grounded"],
        note="accept_labeled_both: labeled mobile+fixed postpaid options pass the answer layer")
    # RCA-06 units-heavy mobile -> voice-capacity winner (tie set)
    pool = scope_products(divisions=["Mobile"], require_voice=True)
    win, ties, _ = winner(pool, "voice")
    s, p, me = win
    rca(6, "mobile", "عايز حاجة فيها وحدات كتير",
        eq("recommend", service_line="mobile"),
        ea("product", [it[1]["id"] for it in ties],
           [num(voice_capacity(p), "minutes", "minutes", p["id"]),
            num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months")],
           must=[p["name"]]),
        "«وحدات كتير» -> voice-capacity ranking over consumer Mobile (voice_capacity=max of minutes/units fields)",
        [f"winner {p['id']} voice={voice_capacity(p)} ties={[it[1]['id'] for it in ties]}"],
        tags=["concept:units_heavy", "voice_ranked"],
        layers=["intent", "entity", "answer", "numeric", "grounded"])
    # RCA-07 deictic cancel without referent -> clarify
    rca(7, "codes_procedures", "ازاي الغي الباقة دي؟",
        eq("code", operation="cancellation"),
        ea("clarify", subtype="ambiguous_referent",
           must=["باقة|نظام|خدمة"]),
        "«دي» without referent -> ask which package/service before any cancel code",
        ["policy: deictic without referent -> clarify"], tags=["deictic", "code"],
        layers=["intent", "entity", "answer", "abstention", "grounded"])
    # RCA-08 renewal code without system -> clarify (labeled code list also accepted)
    rca(8, "codes_procedures", "الكود بتاع التجديد ايه؟",
        eq("code", operation="renewal"),
        ea("clarify", subtype="ambiguous_referent",
           must=["باقة|نظام|خدمة"]),
        "renewal without system/package -> clarify which service; a labeled per-system renewal-code list also accepted",
        ["policy: operation without system -> clarify or labeled list"],
        tags=["code", "accept_code_list"],
        layers=["intent", "entity", "answer", "abstention", "grounded"],
        note="accept_code_list: >=2 KB renewal codes each labeled with its system pass the answer layer")
    # RCA-09 fastest net ambiguous + mobile speed unrecorded -> clarify
    rca(9, "fixed", "ايه أعلى سرعة نت؟",
        eq("superlative", metric="speed_mbps"),
        ea("clarify", subtype="ambiguous_category",
           must=["موبايل|الموبايل", "بيت|ارضي|منزلي|إنترنت"]),
        "category unstated -> clarify; mobile speed unrecorded in KB (0 packages) must be disclosed, never invented",
        ["policy: clarify on unstated category", "KB: mobile speed_mbps recorded for 0 Mobile packages"],
        tags=["superlative", "ambiguity", "missing_attribute"],
        layers=["intent", "entity", "answer", "abstention", "grounded"])
    # RCA-10 heavy usage vague -> clarify category/usage
    rca(10, "mobile", "انهي نظام احسن لعميل استهلاكه كبير؟",
        eq("recommend"),
        ea("clarify", subtype="ambiguous_category",
           must=["موبايل|الموبايل", "بيت|ارضي|منزلي|إنترنت"]),
        "heavy usage without category/usage type -> clarify; labeled heavy-usage options for both lines also accepted",
        ["policy: clarify on unstated category"], tags=["recommend", "accept_labeled_both"],
        layers=["intent", "entity", "answer", "abstention", "grounded"],
        note="accept_labeled_both: labeled mobile+fixed heavy-usage options pass the answer layer")
    # RCA-11 no landline -> wireless cheapest (any wireless headline accepted as range)
    pool = scope_products(divisions=["FBB"], categories=["wireless-internet"])
    win, ties, _ = winner(pool, "cheapest")
    s, p, me = win
    rca(11, "fixed", "عاوز اشتري باقة انترنت منزلى بدون خط ارضى",
        eq("recommend", service_line="fixed", category="wireless-internet",
           metric="monthly_equiv_incl",
           scope={"availability": "current", "customer_type": "consumer"}),
        ea("product", [p["id"]],
           [num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months"),
            num(quota_gb(p), "GB", "quota", p["id"])],
           must=[fmt(me), p["name"], "بدون خط أرضي|من غير خط أرضي|لا يتطلب خطًا أرضيًا|بدون خط ارضي"],
           mustnot=["WE Ardy 40"]),
        "no-landline -> wireless-internet scope; cheapest wireless headline; any wireless headline passes as range presentation",
        [f"winner {p['id']} monthly_equiv={me}"], tags=["concept:no_landline", "accept_any_in_scope"],
        note="accept_any_in_scope: headline in wireless-internet scope passes winner check; numbers still checked")
    # RCA-12 prepaid voice-heavy -> Super Kix 150 by KB voice capacity
    pool = scope_products(divisions=["Mobile"], billing="prepaid", require_voice=True)
    win, ties, _ = winner(pool, "voice")
    s, p, me = win
    rca(12, "prepaid_postpaid", "عاوز باقة كارت فيها دقايق كتير ومش عايز فاتورة",
        eq("recommend", service_line="mobile", payment_type="prepaid"),
        ea("product", [it[1]["id"] for it in ties],
           [num(voice_capacity(p), "minutes", "minutes", p["id"]),
            num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months")],
           must=[p["name"]], mustnot=["WE Gold"]),
        "prepaid voice-heavy winner by voice_capacity over consumer Mobile prepaid; no postpaid leakage",
        [f"winner {p['id']} voice={voice_capacity(p)}"], tags=["concept:voice_heavy", "voice_ranked"])
    # RCA-13 addon for existing postpaid line -> cheapest addon (any addon accepted)
    addons = [(s, p) for s in KB["systems"] if s.get("availability") == "current"
              for p in s.get("packages", []) or []
              if p.get("category") == "addon" and p.get("price_incl") is not None]
    addons.sort(key=lambda it: (float(it[1]["price_incl"]), it[1]["id"]))
    s13, p13 = addons[0]
    rca(13, "mobile", "العميل معاه خط فاتورة وعايز يزود جيجا بس",
        eq("recommend", category="addon", payment_type="postpaid",
           scope={"availability": "current", "customer_type": "consumer"}),
        ea("product", [p13["id"]],
           [num(p13["price_incl"], "EGP", "price_incl", p13["id"])],
           must=[p13["name"]]),
        "existing postpaid line + more GB -> addon scope (Extra/Giga Tank family); cheapest addon headline; any current addon headline passes",
        [f"cheapest addon {p13['id']} price_incl={p13['price_incl']}"],
        tags=["concept:addon", "accept_any_in_scope"],
        note="accept_any_in_scope: headline with category=addon passes winner check; numbers still checked")
    # RCA-14 Arabic-Indic digits price
    s, p = PKG["space-super-250"]
    rca(14, "fixed", "سعر باقة سوبر ٢٥٠",
        eq("price", service_line="fixed", system_id="we-space",
           product_id="space-super-250", metric="price_incl"),
        ea("product", ["space-super-250"],
           [num(p["price_incl"], "EGP", "price_incl", "space-super-250")],
           must=[fmt(p["price_incl"]), p["name"]]),
        "Arabic-Indic digits normalize to 250 -> SUPER 250GB price_incl",
        ["systems[we-space].packages[space-super-250].price_incl=450.3"],
        tags=["digits_variant", "price"])
    # RCA-15 mobile data outdoors -> mobile-data flow, never FBB
    pool = scope_products(divisions=["Mobile"], categories=["mobile-data"])
    win, ties, _ = winner(pool, "cheapest")
    s, p, me = win
    rca(15, "mobile", "عايز نت للموبايل بره البيت",
        eq("recommend", service_line="mobile", category="mobile-data",
           metric="monthly_equiv_incl",
           scope={"availability": "current", "customer_type": "consumer"}),
        ea("product", [p["id"]],
           [num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months")],
           must=[p["name"]], mustnot=["SUPER 100GB", "WE Space"]),
        "mobile data outdoors -> mobile-data scope; usage clarification inside mobile accepted; FBB never",
        [f"cheapest mobile-data {p['id']} monthly_equiv={me}"],
        tags=["mobile_fixed_trap", "accept_clarify_in_scope"],
        note="accept_clarify_in_scope: clarification with service_line=mobile passes answer layer")
    # RCA-16 shop -> business internet
    pool = scope_products(divisions=["FBB"], customer="business",
                          categories=["bundle-business", "wireless-business", "home-internet", "bundle-home", "wireless-internet"])
    win, ties, _ = winner(pool, "cheapest")
    s, p, me = win
    rca(16, "fixed", "نت ارضي للمحل بتاعي",
        eq("recommend", service_line="business", metric="monthly_equiv_incl",
           scope={"availability": "current", "customer_type": "business"}),
        ea("product", [p["id"]],
           [num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months")],
           must=[p["name"]]),
        "shop (المحل) -> business customer scope; cheapest business fixed headline",
        [f"winner {p['id']} monthly_equiv={me}"], tags=["concept:business"])
    # RCA-17 deictic Gold 600 quota -> variant clarification (named variant accepted)
    rca(17, "gold_pay", ["سعر WE Gold 600 كام", "طب ودي فيها كام جيجا؟"],
        eq("attribute", service_line="mobile", system_id="we-gold", metric="quota_gb"),
        ea("clarify", subtype="ambiguous_variant",
           must=["Home|هوم", "Standalone|ستاندم|ستاندالون|منفصلة"]),
        "Gold 600 has two live variants (Home/Standalone) with different quotas -> clarify variant; naming one variant with its correct quota also accepted",
        ["gold-home-600 mobile_internet_gb=20 home_internet_super_gb=150",
         "gold-standalone-600 mobile_internet_gb=30"],
        tags=["context", "deictic", "accept_named_variant"],
        layers=["intent", "entity", "answer", "abstention", "grounded"],
        note="accept_named_variant: headline gold-home-600 with quota 20/150 or gold-standalone-600 with quota 30 passes")
    # RCA-18 context topic switch inherits cheapest
    pool = scope_products(divisions=["FBB"], categories=["home-internet", "bundle-home", "wireless-internet"])
    win, ties, _ = winner(pool, "cheapest")
    s, p, me = win
    rca(18, "fixed", ["ارخص باقة موبايل", "طب ونت البيت؟"],
        eq("superlative", service_line="fixed", metric="monthly_equiv_incl",
           scope={"availability": "current", "customer_type": "consumer"}),
        ea("product", [p["id"]],
           [num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months"),
            num(quota_gb(p), "GB", "quota", p["id"])],
           must=[fmt(me), p["name"]]),
        "topic switch inherits cheapest intent -> cheapest home package (mandatory acceptance case)",
        [f"winner {p['id']} monthly_equiv={me}"], tags=["context", "topic_switch", "mandatory"])
    # RCA-19 comparison monthly-equivalent across periods
    compare_case("space-super-250", "onehome-a-super-2400", qtext=None, tags=["rca20", "rca:RCA-19", "cross_period"])
    NEW_CASES[-1]["turns"] = ["قارن بين Space SUPER 250 و OneHome SUPER 2400", "مين ارخص فيهم شهريا؟"]
    NEW_CASES[-1]["provenance"]["derivation"] = "monthly-equivalent comparison across monthly vs annual periods (RCA-19)"
    NEW_CASES[-1]["source"]["detail"] = "monthly-equivalent comparison across monthly vs annual periods (RCA-19)"
    # RCA-20 GF sell refusal
    succ = GF_SUCCESSOR["telephonet"]
    rca(20, "fixed", "عاوز ابيع باقة تيليفونت لعميل",
        eq("sell_request", service_line="fixed", system_id="telephonet"),
        ea("abstain", subtype="gf_refuse", successor=succ,
           must=["موقوفة", SYS[succ]["name_ar"]], mustnot=["102.60"]),
        "telephonet availability=grandfather -> refuse sale + successor OneHome (Amr GF rule)",
        ["systems[telephonet].availability=grandfather", f"successor policy: telephonet->{succ}"],
        tags=["gf_sell"], layers=["intent", "entity", "answer", "abstention", "grounded"])

# ================================================================ gap closures
PRICE_TEMPLATES = [
    "سعر {name} كام شامل الضريبة؟",
    "باقة {name} تمنها كام في الشهر؟",
    "عايز سعر {name} بالضريبة",
    "{name} بكام؟",
    "العميل سأل عن سعر {name}، اقوله كام؟",
    "ما هو السعر الشامل لباقة {name}؟",
]
QUOTA_TEMPLATES = [
    "باقة {name} فيها كام جيجا؟",
    "{name} سعتها قد ايه؟",
    "العميل عايز يعرف سعة {name} بالجيجا",
    "كام جيجا في باقة {name}؟",
]
BILLING_TEMPLATES = [
    "باقة {name} كارت ولا فاتورة؟",
    "{name} نظام دفعها ايه، مسبق ولا آجل؟",
    "العميل بيسأل {name} بتتدفع ازاي؟",
]


def covered_products(legacy_cases, seed_cases):
    covered = set()
    for c in legacy_cases + seed_cases:
        covered.update(c["expected_answer"]["product_ids"])
        q = c["expected_query"]
        if q.get("product_id"):
            covered.add(q["product_id"])
        covered.update((q.get("scope") or {}).get("product_ids") or [])
    return covered


def build_mobile_closures(covered):
    n0 = len(NEW_CASES)
    mob_pkgs = [(s, p) for s in KB["systems"] if s["division"] == "Mobile"
                and s.get("availability") == "current" and s["id"] not in BIZ_SYSTEMS
                and s["id"] not in EXCLUDE_SUPER_SYSTEMS
                for p in s.get("packages", []) or []
                if p.get("category") not in EXCLUDE_SUPER_CATS and p.get("price_incl") is not None]
    uncovered = [(s, p) for s, p in mob_pkgs if p["id"] not in covered]
    uncovered.sort(key=lambda it: (it[0]["id"], it[1]["id"]))
    for i, (s, p) in enumerate(uncovered):
        price_case(p["id"], "mobile", PRICE_TEMPLATES[i % len(PRICE_TEMPLATES)].format(name=p["name"]),
                   tags=["price", "coverage:uncovered_package"])
    quota_pkgs = [(s, p) for s, p in uncovered if quota_gb(p) is not None]
    for i, (s, p) in enumerate(quota_pkgs[:24]):
        if p.get("quota_mb") is not None:
            attribute_case(p["id"], "mobile",
                           QUOTA_TEMPLATES[i % len(QUOTA_TEMPLATES)].format(name=p["name"]),
                           "quota", float(p["quota_mb"]), "MB",
                           must_extra=[f"{int(float(p['quota_mb']))} ميجا|{fmt(float(p['quota_mb']))} ميجا|{int(float(p['quota_mb']))} MB"],
                           tags=["attribute", "quota_mb_native"])
        else:
            attribute_case(p["id"], "mobile",
                           QUOTA_TEMPLATES[i % len(QUOTA_TEMPLATES)].format(name=p["name"]),
                           "quota", quota_gb(p), "GB",
                           must_extra=[f"{int(quota_gb(p)) if float(quota_gb(p)).is_integer() else quota_gb(p)} جيجا"],
                           tags=["attribute", "quota"])
    # per-system cheapest/priciest
    for s in KB["systems"]:
        if s["division"] != "Mobile" or s.get("availability") != "current" or s["id"] in BIZ_SYSTEMS or s["id"] in EXCLUDE_SUPER_SYSTEMS:
            continue
        pool = scope_products(systems=[s["id"]])
        if len(pool) < 3:
            continue
        q = eq("superlative", service_line="mobile", system_id=s["id"],
               metric="monthly_equiv_incl",
               scope={"availability": "current", "customer_type": "consumer"})
        superlative_case("mobile", f"ايه ارخص باقة في نظام {s['name_ar']}؟", pool, "cheapest",
                         json.loads(json.dumps(q)), f"cheapest in system {s['id']} by monthly_equiv",
                         [f"scope=system {s['id']}"], tags=["superlative", "system_scope"])
        superlative_case("mobile", f"اغلى باقة في {s['name_ar']} سعرها كام واسمها ايه؟", pool, "priciest",
                         json.loads(json.dumps(q)), f"priciest in system {s['id']} by monthly_equiv",
                         [f"scope=system {s['id']}"], tags=["superlative", "system_scope"])
    # budget recommends (mobile-data) at real price points
    pool_md = scope_products(divisions=["Mobile"], categories=["mobile-data"])
    for b in (50, 150, 200, 300):
        budget_case("mobile", f"عميل معاه {b} جنيه وعايز أكبر سعة نت موبايل، ياخد ايه؟",
                    pool_md, b,
                    eq("recommend", service_line="mobile", category="mobile-data",
                       metric="quota_gb",
                       scope={"availability": "current", "customer_type": "consumer",
                              "budget_max_egp": b}),
                    f"max monthly-equiv quota among mobile-data with monthly_equiv<={b}",
                    [f"scope=Mobile/mobile-data budget={b}"], tags=["recommend", "budget"])
    # no-fit budget honesty
    pool_m = scope_products(divisions=["Mobile"])
    cheapest_me = min(it[2] for it in pool_m)
    assert 10 < cheapest_me
    add_new("mobile", "العميل عايز باقة موبايل بـ10 جنيه بس، فيه حاجة؟",
            eq("recommend", service_line="mobile", metric="quota_gb",
               scope={"availability": "current", "customer_type": "consumer",
                      "budget_max_egp": 10}),
            ea("abstain", subtype="no_fit_budget",
               numbers=[num(10, "EGP", "budget", None)],
               must=["مفيش باقة في الميزانية دي|لا توجد باقة في هذه الميزانية|مفيش باقة موبايل بـ10"]),
            "computed_from_kb", f"budget 10 below cheapest consumer Mobile monthly_equiv {cheapest_me}",
            [f"cheapest Mobile monthly_equiv={cheapest_me} > budget 10"],
            tags=["budget_honesty"], layers=["intent", "entity", "answer", "abstention", "grounded"])
    # biggest quota + cheapest per-GB + voice-heaviest overall
    pool_q = scope_products(divisions=["Mobile"], require_quota=True)
    superlative_case("mobile", "ايه اكبر باقة موبايل من حيث السعة بالجيجا؟", pool_q, "quota",
                     eq("superlative", service_line="mobile", metric="quota_gb",
                        scope={"availability": "current", "customer_type": "consumer"}),
                     "largest monthly-equiv quota over consumer Mobile",
                     ["scope=Mobile/current/consumer"], tags=["superlative", "quota"])
    superlative_case("mobile", "انهي باقة موبايل ارخص سعر للجيجا الواحدة؟", pool_q, "per_gb",
                     eq("superlative", service_line="mobile", metric="egp_per_gb",
                        scope={"availability": "current", "customer_type": "consumer"}),
                     "cheapest EGP/GB (monthly-equiv) over consumer Mobile",
                     ["scope=Mobile/current/consumer"], tags=["superlative", "per_gb"])
    pool_v = scope_products(divisions=["Mobile"], require_voice=True)
    superlative_case("mobile", "عايز باقة موبايل فيها اكتر دقايق مكالمات ممكنة", pool_v, "voice",
                     eq("recommend", service_line="mobile",
                        scope={"availability": "current", "customer_type": "consumer"}),
                     "voice-capacity winner over consumer Mobile",
                     ["scope=Mobile/current/consumer"], tags=["recommend", "voice_ranked"])
    # category superlatives + quota-constrained recommends
    for cat, label in (("mobile-data", "نت موبايل"), ("mobile-prepaid", "موبايل كارت")):
        pool_c = scope_products(divisions=["Mobile"], categories=[cat])
        if len(pool_c) >= 2:
            superlative_case("mobile", f"ايه اغلى باقة {label}؟", pool_c, "priciest",
                             eq("superlative", service_line="mobile", category=cat,
                                metric="monthly_equiv_incl",
                                scope={"availability": "current", "customer_type": "consumer"}),
                             f"priciest {cat} by monthly_equiv",
                             [f"scope=Mobile/{cat}"], tags=["superlative", "category_scope"])
    pool_mdq = scope_products(divisions=["Mobile"], categories=["mobile-data"], require_quota=True)
    superlative_case("mobile", "اكبر باقة نت موبايل بسعة الجيجا اسمها ايه؟", pool_mdq, "quota",
                     eq("superlative", service_line="mobile", category="mobile-data", metric="quota_gb",
                        scope={"availability": "current", "customer_type": "consumer"}),
                     "largest monthly-equiv quota among mobile-data",
                     ["scope=Mobile/mobile-data"], tags=["superlative", "quota", "category_scope"])
    for qmin in (10, 20):
        pool_qmin = [it for it in pool_mdq if quota_monthly_equiv(it[1]) >= qmin]
        ranked = sorted(pool_qmin, key=lambda it: (it[2], it[1]["id"]))
        s, p, me = ranked[0]
        add_new("mobile", f"عايز باقة نت موبايل سعتها {qmin} جيجا على الأقل وارخص حاجة، ايه؟",
                eq("recommend", service_line="mobile", category="mobile-data", metric="monthly_equiv_incl",
                   scope={"availability": "current", "customer_type": "consumer",
                          "quota_min_gb": qmin}),
                ea("product", [p["id"]],
                   [num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months"),
                    num(quota_gb(p), "GB", "quota", p["id"])],
                   must=[fmt(me), p["name"]]),
                "computed_from_kb", f"cheapest mobile-data with monthly-equiv quota >={qmin}GB",
                [f"winner {p['id']} monthly_equiv={me} quota_me={quota_monthly_equiv(p)}"],
                tags=["recommend", "quota_min", "quota_monthly_equiv"])
    for b in (75, 125, 250):
        budget_case("mobile", f"عميل ميزانيته {b} جنيه للموبايل وعايز اكبر سعة، ترشح ايه؟",
                    pool_q, b,
                    eq("recommend", service_line="mobile", metric="quota_gb",
                       scope={"availability": "current", "customer_type": "consumer",
                              "budget_max_egp": b}),
                    f"max monthly-equiv quota among consumer Mobile <={b}",
                    [f"scope=Mobile budget={b}"], tags=["recommend", "budget"])
    # voice-minutes attribute cases for uncovered Mobile packages
    voice_pkgs = [(s, p) for s, p in uncovered if voice_capacity(p) is not None]
    for s, p in voice_pkgs[:10]:
        attribute_case(p["id"], "mobile", f"باقة {p['name']} فيها كام دقيقة مكالمات؟",
                       "minutes", voice_capacity(p), "minutes",
                       must_extra=[f"{int(voice_capacity(p)):,} دقيقة|{int(voice_capacity(p))} دقيقة"],
                       tags=["attribute", "voice_minutes"])
    # list cases per Mobile system
    for sid in ("nitro", "super-kix", "tazbeet-new", "we-club"):
        if sid not in SYS:
            continue
        s = SYS[sid]
        pkgs = [p for p in s.get("packages", []) or [] if p.get("price_incl") is not None]
        if len(pkgs) < 3:
            continue
        pkgs.sort(key=lambda p: float(p["price_incl"]))
        add_new("mobile", f"ايه باقات نظام {s['name_ar']}؟",
                eq("list", service_line="mobile", system_id=sid),
                ea("product", [p["id"] for p in pkgs],
                   [num(pkgs[0]["price_incl"], "EGP", "price_incl", pkgs[0]["id"])],
                   must=[pkgs[0]["name"], pkgs[-1]["name"]]),
                "computed_from_kb", f"priced packages of system {sid} listed from KB",
                [f"systems[{sid}].packages priced count={len(pkgs)}"],
                tags=["list", "system_scope"])
    # fake names (verified absent by validator) + missing mobile speed
    for fake_q in ("سعر باقة WE Galaxy Ultra 777 كام؟", "باقة الصقر الذهبي بكام؟"):
        add_new("mobile", fake_q,
                eq("unknown_name", service_line="mobile"),
                ea("abstain", subtype="not_found",
                   must=["المعلومة دي مش موجودة عندي في المصادر المتاحة حالياً"]),
                "computed_from_kb", "name absent from KB systems/packages (validator verifies absence)",
                ["absence check vs merged-v4 names"], tags=["fake_name"],
                layers=["intent", "entity", "answer", "abstention", "grounded"])
    add_new("mobile", "ايه اسرع باقة موبايل من حيث السرعة؟",
            eq("superlative", service_line="mobile", metric="speed_mbps",
               scope={"availability": "current", "customer_type": "consumer"}),
            ea("abstain", subtype="missing_attribute",
               must=["مش مسجلة|غير مسجلة|المعلومة دي مش موجودة"]),
            "computed_from_kb", "mobile speed_mbps recorded for 0 Mobile packages -> declared abstention",
            ["KB: count Mobile packages with speed_mbps = 0"], tags=["missing_attribute"],
            layers=["intent", "entity", "answer", "abstention", "grounded"])
    s58, p58 = PKG["nitro-58"]
    assert p58.get("speed_mbps") is None
    add_new("mobile", "سرعة باقة Nitro 58 كام ميجا؟",
            eq("attribute", service_line="mobile", system_id="nitro",
               product_id="nitro-58", metric="speed_mbps"),
            ea("abstain", subtype="missing_attribute",
               must=["مش مسجلة|غير مسجلة|المعلومة دي مش موجودة"]),
            "computed_from_kb", "nitro-58 speed_mbps is null in KB -> declared abstention",
            ["systems[nitro].packages[nitro-58].speed_mbps=null"], tags=["missing_attribute"],
            layers=["intent", "entity", "answer", "abstention", "grounded"])
    return len(NEW_CASES) - n0


def build_prepaid_closures(covered):
    n0 = len(NEW_CASES)
    # per-system billing-constrained superlatives
    for s in KB["systems"]:
        if s.get("availability") != "current" or s["id"] in BIZ_SYSTEMS or s["id"] in EXCLUDE_SUPER_SYSTEMS:
            continue
        if s["division"] not in ("Mobile", "FBB", "FV"):
            continue
        for billing, label in (("prepaid", "كارت"), ("postpaid", "فاتورة")):
            pool = scope_products(systems=[s["id"]], billing=billing)
            if len(pool) < 2:
                continue
            q = eq("superlative", service_line=service_line_of_system(s),
                   payment_type=billing, system_id=s["id"], metric="monthly_equiv_incl",
                   scope={"availability": "current", "customer_type": "consumer"})
            superlative_case("prepaid_postpaid",
                             f"ايه ارخص باقة {label} في نظام {s['name_ar']}؟",
                             pool, "cheapest", json.loads(json.dumps(q)),
                             f"cheapest {billing} in system {s['id']} by monthly_equiv (billing=null excluded)",
                             [f"scope=system {s['id']} billing={billing}"],
                             tags=["superlative", "billing_scope", "system_scope"])
            superlative_case("prepaid_postpaid",
                             f"اغلى باقة {label} في {s['name_ar']} ايه؟",
                             pool, "priciest", json.loads(json.dumps(q)),
                             f"priciest {billing} in system {s['id']} by monthly_equiv (billing=null excluded)",
                             [f"scope=system {s['id']} billing={billing}"],
                             tags=["superlative", "billing_scope", "system_scope"])
    # billing-type attribute questions
    cand = [(s, p) for s in KB["systems"] if s.get("availability") == "current"
            and s["id"] not in BIZ_SYSTEMS
            for p in s.get("packages", []) or []
            if p.get("billing") in ("prepaid", "postpaid") and p.get("price_incl") is not None
            and p.get("category") not in EXCLUDE_SUPER_CATS]
    cand.sort(key=lambda it: (it[0]["id"], it[1]["id"]))
    picked = [it for it in cand if it[1]["id"] not in covered][:22]
    for i, (s, p) in enumerate(picked):
        label = "مسبق|كارت" if p["billing"] == "prepaid" else "فاتورة|آجل"
        add_new("prepaid_postpaid",
                BILLING_TEMPLATES[i % len(BILLING_TEMPLATES)].format(name=p["name"]),
                eq("attribute", service_line=service_line_of_system(s),
                   payment_type=p["billing"], system_id=s["id"], product_id=p["id"]),
                ea("product", [p["id"]],
                   [num(p["price_incl"], "EGP", "price_incl", p["id"])],
                   must=[p["name"], label]),
                "computed_from_kb", f"billing of {p['id']} read from KB ({p['billing']})",
                [f"systems[{s['id']}].packages[{p['id']}].billing={p['billing']}"],
                tags=["attribute", "billing_type"])
    # card-vs-bill pair comparisons (billing contrast)
    pairs = [("air-pre-290", "air-post-290"), ("air-pre-460", "air-post-460"),
             ("ardy-40-m", "ardy-q-40"), ("ardy-80-m", "ardy-q-80")]
    for a, b in pairs:
        if a in PKG and b in PKG and monthly_equiv(PKG[a][1]) and monthly_equiv(PKG[b][1]):
            compare_case(a, b, bucket="prepaid_postpaid",
                         qtext=f"العميل محتار بين الكارت والفاتورة: {PKG[a][1]['name']} ولا {PKG[b][1]['name']} ارخص شهريًا؟",
                         tags=["billing_pair", "cross_period"])
    # concept cases
    pool = scope_products(divisions=["Mobile"], billing="postpaid")
    superlative_case("prepaid_postpaid", "عميل عايز يدفع آخر الشهر وعايز ارخص باقة موبايل فاتورة",
                     pool, "cheapest",
                     eq("superlative", service_line="mobile", payment_type="postpaid",
                        metric="monthly_equiv_incl",
                        scope={"availability": "current", "customer_type": "consumer"}),
                     "cheapest Mobile postpaid (concept: يدفع آخر الشهر -> postpaid; tie set reported)",
                     ["scope=Mobile/postpaid"], tags=["superlative", "concept:pay_end_of_month"])
    pool = scope_products(divisions=["FBB"], billing="postpaid",
                          categories=["home-internet", "bundle-home", "wireless-internet"])
    superlative_case("prepaid_postpaid", "عايز نت بيت فاتورة يدفع آخر الشهر، ارخص اختيار ايه؟",
                     pool, "cheapest",
                     eq("superlative", service_line="fixed", payment_type="postpaid",
                        metric="monthly_equiv_incl",
                        scope={"availability": "current", "customer_type": "consumer"}),
                     "cheapest fixed postpaid home internet",
                     ["scope=FBB/postpaid"], tags=["superlative", "concept:pay_end_of_month"])
    pool = scope_products(divisions=["Mobile"], billing="prepaid")
    superlative_case("prepaid_postpaid", "العميل بيشحن كارت كل شهر ومش عايز فاتورة، ارخص باقة موبايل ايه؟",
                     pool, "cheapest",
                     eq("superlative", service_line="mobile", payment_type="prepaid",
                        metric="monthly_equiv_incl",
                        scope={"availability": "current", "customer_type": "consumer"}),
                     "cheapest Mobile prepaid (concept: يشحن كارت -> prepaid)",
                     ["scope=Mobile/prepaid"], tags=["superlative", "concept:recharge_card"])
    pool = scope_products(divisions=["FBB"], billing="prepaid",
                          categories=["home-internet", "bundle-home", "wireless-internet"])
    superlative_case("prepaid_postpaid", "عايز نت بيت من غير فاتورة ولا التزام شهري، ارخص باقة كارت ايه؟",
                     pool, "cheapest",
                     eq("superlative", service_line="fixed", payment_type="prepaid",
                        metric="monthly_equiv_incl",
                        scope={"availability": "current", "customer_type": "consumer"}),
                     "cheapest fixed prepaid home internet (من غير فاتورة -> prepaid)",
                     ["scope=FBB/prepaid"], tags=["superlative", "concept:no_bill"])
    # monthly-equivalent of quarterly/annual prepaid packages
    multi = [(s, p) for s in KB["systems"] if s.get("availability") == "current"
             for p in s.get("packages", []) or []
             if p.get("period") in ("quarterly", "annual", "yearly") and p.get("price_incl") is not None
             and p.get("category") not in EXCLUDE_SUPER_CATS]
    multi.sort(key=lambda it: (it[0]["id"], it[1]["id"]))
    for s, p in multi[:8]:
        me = monthly_equiv(p)
        per = "ربع سنوية" if p["period"] == "quarterly" else "سنوية"
        add_new("prepaid_postpaid",
                f"باقة {p['name']} ال{per} بتكلف كام في الشهر لو قسمناها؟",
                eq("price", service_line=service_line_of_system(s),
                   payment_type=p.get("billing") if p.get("billing") in ("prepaid", "postpaid") else None,
                   system_id=s["id"], product_id=p["id"], metric="monthly_equiv_incl"),
                ea("product", [p["id"]],
                   [num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months"),
                    num(p["price_incl"], "EGP", "price_incl", p["id"])],
                   must=[fmt(me), p["name"]]),
                "computed_from_kb", f"monthly equivalent of {p['id']} ({p['period']})",
                [f"systems[{s['id']}].packages[{p['id']}] price_incl={p['price_incl']} period={p['period']}"],
                tags=["monthly_equiv", "cross_period"])
    # billing-constrained budget recommends
    pool = scope_products(divisions=["Mobile"], billing="prepaid", require_quota=True)
    budget_case("prepaid_postpaid", "معايا 200 جنيه وعايز اكبر سعة موبايل كارت مش فاتورة",
                pool, 200,
                eq("recommend", service_line="mobile", payment_type="prepaid", metric="quota_gb",
                   scope={"availability": "current", "customer_type": "consumer",
                          "budget_max_egp": 200}),
                "max monthly-equiv quota among Mobile prepaid <=200",
                ["scope=Mobile/prepaid budget=200"], tags=["recommend", "budget", "billing_scope"])
    pool = scope_products(divisions=["FBB"], billing="postpaid", require_quota=True,
                          categories=["home-internet", "bundle-home", "wireless-internet"])
    if pool:
        budget_case("prepaid_postpaid", "ميزانية 600 جنيه لنت بيت فاتورة، اكبر سعة ايه؟",
                    pool, 600,
                    eq("recommend", service_line="fixed", payment_type="postpaid", metric="quota_gb",
                       scope={"availability": "current", "customer_type": "consumer",
                              "budget_max_egp": 600}),
                    "max monthly-equiv quota among fixed postpaid <=600",
                    ["scope=FBB/postpaid budget=600"], tags=["recommend", "budget", "billing_scope"])
    # no-fit prepaid
    pool = scope_products(divisions=["Mobile"], billing="prepaid")
    ch = min(it[2] for it in pool)
    b = int(ch) - 5
    assert b >= 5
    add_new("prepaid_postpaid", f"العميل عايز باقة موبايل كارت بـ{b} جنيه في الشهر، موجودة؟",
            eq("recommend", service_line="mobile", payment_type="prepaid", metric="quota_gb",
               scope={"availability": "current", "customer_type": "consumer",
                      "budget_max_egp": b}),
            ea("abstain", subtype="no_fit_budget",
               numbers=[num(b, "EGP", "budget", None)],
               must=["مفيش باقة في الميزانية دي|لا توجد باقة في هذه الميزانية"]),
            "computed_from_kb", f"budget {b} below cheapest Mobile prepaid monthly_equiv {ch}",
            [f"cheapest Mobile prepaid monthly_equiv={ch} > budget {b}"],
            tags=["budget_honesty"], layers=["intent", "entity", "answer", "abstention", "grounded"])
    return len(NEW_CASES) - n0


OP_KEYWORDS_GEN = {
    "cancellation": re.compile(r"إلغاء|الغاء"),
    "renewal": re.compile(r"تجديد"),
    "activation": re.compile(r"اشتراك"),
    "inquiry": re.compile(r"استعلام|استفسار|معرفة|معرفه"),
}


def build_codes_closures(seed_cases):
    n0 = len(NEW_CASES)
    seed_codes = {c for case in seed_cases for c in case["expected_answer"]["codes"]}
    seed_systems_proc = {case["expected_query"].get("system_id") for case in seed_cases
                         if case["expected_query"]["intent"] == "procedure"}
    # 1) literal-service code cases (service unique within its system)
    picked = 0
    for s in sorted(KB["systems"], key=lambda x: x["id"]):
        if s.get("availability") != "current":
            continue
        rows = s.get("codes") or []
        by_service = collections.Counter(r["service"] for r in rows)
        uniq = [r for r in rows if by_service[r["service"]] == 1 and r["code"] not in seed_codes]
        uniq.sort(key=lambda r: r["service"])
        for r in uniq[:2]:
            if picked >= 18:
                break
            add_new("codes_procedures",
                    f"كود «{r['service']}» في نظام {s['name_ar']} ايه؟",
                    eq("code", service_line=service_line_of_system(s), system_id=s["id"],
                       operation=infer_operation(r["service"])),
                    ea("code", codes=[r["code"]], must=[r["code"]]),
                    "computed_from_kb", f"literal-service code row in {s['id']}",
                    [f"systems[{s['id']}].codes service='{r['service']}' code={r['code']}"],
                    tags=["code", "literal_service"],
                    layers=["intent", "entity", "answer", "code", "grounded"])
            picked += 1
    # 2) uniquely-uncontested operation cases
    op_labels = {"cancellation": "إلغاء", "renewal": "تجديد", "activation": "اشتراك", "inquiry": "استعلام"}
    for s in sorted(KB["systems"], key=lambda x: x["id"]):
        if s.get("availability") != "current":
            continue
        rows = s.get("codes") or []
        for op, rx in OP_KEYWORDS_GEN.items():
            hits = [r for r in rows if rx.search(r["service"])]
            if len(hits) == 1 and hits[0]["code"] not in seed_codes:
                r = hits[0]
                add_new("codes_procedures",
                        f"كود {op_labels[op]} {s['name_ar']} ايه؟",
                        eq("code", service_line=service_line_of_system(s), system_id=s["id"], operation=op),
                        ea("code", codes=[r["code"]], must=[r["code"]]),
                        "computed_from_kb",
                        f"unique {op} row in {s['id']} (service='{r['service']}'); no competing row",
                        [f"systems[{s['id']}].codes service='{r['service']}' code={r['code']}"],
                        tags=["code", f"operation:{op}", "unique_uncontested"],
                        layers=["intent", "entity", "answer", "code", "grounded"])
    # 3) ambiguous-operation disclosure cases (never a bare code)
    ambig = [("super-kix", "inquiry", "كود الاستعلام عن باقة سوبر كيكس ايه؟"),
             ("we-club", "inquiry", "كود الاستعلام في WE Club ايه؟"),
             ("nitro", "activation", "كود اشتراك نيترو ايه؟"),
             ("tazbeet-new", "inquiry", "كود الاستعلام عن باقة تظبيط ايه؟")]
    for sid, op, qtext in ambig:
        s = SYS[sid]
        hits = [r for r in s.get("codes") or [] if OP_KEYWORDS_GEN[op].search(r["service"])]
        assert len(hits) >= 2, (sid, op, hits)
        add_new("codes_procedures", qtext,
                eq("code", service_line=service_line_of_system(s), system_id=sid, operation=op),
                ea("clarify", subtype="ambiguous_referent",
                   must=[s["name_ar"]]),
                "computed_from_kb",
                f"{op} in {sid} has {len(hits)} candidate rows -> clarify/disclose, never a bare code (Phase هـ gate)",
                [f"systems[{sid}].codes {op} candidates: " + "; ".join(f"{r['service']}={r['code']}" for r in hits)],
                tags=["code", "ambiguous_operation", "disclosure"],
                layers=["intent", "entity", "answer", "abstention", "grounded"],
                note="pass also if answer lists all candidate codes labeled by service (disclosure)")
    # 4) recharge-services transfer conflict: disclose both codes
    s = SYS["recharge-services"]
    rows = [r for r in s.get("codes") or [] if r["service"] == "تحويل رصيد"]
    assert len(rows) == 2
    add_new("codes_procedures", "كود تحويل الرصيد ايه بالظبط؟",
            eq("code", service_line="mobile", system_id="recharge-services", operation="transfer"),
            ea("code", codes=[r["code"] for r in rows],
               must=[r["code"] for r in rows] + ["قيد التأكيد|غير مؤكد|تعارض|محتاج تأكيد"]),
            "computed_from_kb",
            "two KB rows share service تحويل رصيد with different codes -> disclose both, never pick silently",
            [f"systems[recharge-services].codes تحويل رصيد: " + "; ".join(r["code"] for r in rows)],
            tags=["code", "conflict_disclosure"],
            layers=["intent", "entity", "answer", "code", "grounded"])
    # 5) procedure cases (title verbatim from KB)
    proc_picked = 0
    for s in sorted(KB["systems"], key=lambda x: x["id"]):
        if s.get("availability") != "current" or s["id"] in seed_systems_proc:
            continue
        procs = s.get("procedures") or []
        if not procs or proc_picked >= 8:
            continue
        pr = procs[0]
        title = pr.get("title") or ""
        if not title:
            continue
        add_new("codes_procedures",
                f"ايه إجراءات {s['name_ar']}؟",
                eq("procedure", service_line=service_line_of_system(s), system_id=s["id"]),
                ea("product", [], must=[title]),
                "kb_procedure", f"procedure title verbatim from KB procedures of {s['id']}",
                [f"systems[{s['id']}].procedures[0].title"],
                tags=["procedure"], layers=["intent", "entity", "answer", "grounded"])
        proc_picked += 1
    return len(NEW_CASES) - n0


def build_gold_closures():
    n0 = len(NEW_CASES)
    gold = SYS["we-gold"]
    pkgs = sorted(gold["packages"], key=lambda p: p["id"])
    for i, p in enumerate(pkgs):
        kind = i % 3
        if kind == 0 and p.get("local_minutes_and_sms") is not None:
            attribute_case(p["id"], "gold_pay",
                           f"باقة {p['name']} فيها كام دقيقة محلي؟",
                           "minutes", float(p["local_minutes_and_sms"]), "minutes",
                           must_extra=[f"{int(p['local_minutes_and_sms']):,} دقيقة|{int(p['local_minutes_and_sms'])} دقيقة"],
                           tags=["attribute", "gold_minutes"])
        elif kind == 1 and p.get("mobile_internet_gb") is not None:
            attribute_case(p["id"], "gold_pay",
                           f"{p['name']} انترنت الموبايل فيها كام جيجا؟",
                           "quota", float(p["mobile_internet_gb"]), "GB",
                           must_extra=[f"{p['mobile_internet_gb']} جيجا"],
                           tags=["attribute", "gold_mobile_quota"])
        elif p.get("home_internet_super_gb") is not None:
            attribute_case(p["id"], "gold_pay",
                           f"النت المنزلي اللي مع {p['name']} سعته كام جيجا؟",
                           "quota", float(p["home_internet_super_gb"]), "GB",
                           must_extra=[f"{int(p['home_internet_super_gb'])} جيجا"],
                           tags=["attribute", "gold_home_quota"])
        elif p.get("mobile_internet_gb") is not None:
            attribute_case(p["id"], "gold_pay",
                           f"{p['name']} انترنت الموبايل فيها كام جيجا؟",
                           "quota", float(p["mobile_internet_gb"]), "GB",
                           must_extra=[f"{p['mobile_internet_gb']} جيجا"],
                           tags=["attribute", "gold_mobile_quota"])
    # WE Pay literal codes + procedure
    pay = SYS["we-pay"]
    rows = sorted(pay.get("codes") or [], key=lambda r: r["service"])
    for r in rows[:4]:
        add_new("gold_pay", f"كود «{r['service']}» في محفظة WE Pay ايه؟",
                eq("code", service_line="wallet", system_id="we-pay",
                   operation=infer_operation(r["service"])),
                ea("code", codes=[r["code"]], must=[r["code"]]),
                "computed_from_kb", "literal-service code row in we-pay",
                [f"systems[we-pay].codes service='{r['service']}' code={r['code']}"],
                tags=["code", "literal_service", "we_pay"],
                layers=["intent", "entity", "answer", "code", "grounded"])
    if pay.get("procedures"):
        pr = pay["procedures"][0]
        add_new("gold_pay", "ايه إجراءات محفظة WE Pay؟",
                eq("procedure", service_line="wallet", system_id="we-pay"),
                ea("product", [], must=[pr.get("title") or ""]),
                "kb_procedure", "procedure title verbatim from KB procedures of we-pay",
                ["systems[we-pay].procedures[0].title"],
                tags=["procedure", "we_pay"], layers=["intent", "entity", "answer", "grounded"])
    return len(NEW_CASES) - n0


def build_comparison_closures():
    n0 = len(NEW_CASES)
    pairs = [("space-mega-250", "space-mega-500"), ("space-ultra-250", "space-ultra-500"),
             ("onehome-super-200", "onehome-super-250"), ("onehome-super-400", "onehome-super-500"),
             ("nitro-105", "nitro-150"), ("superkix-52", "superkix-69"),
             ("gold-standalone-600", "gold-standalone-890"), ("space-super-300", "space-super-400")]
    for a, b in pairs:
        if a in PKG and b in PKG and monthly_equiv(PKG[a][1]) and monthly_equiv(PKG[b][1]):
            compare_case(a, b, tags=["adjacent_tiers"])
    for a, b in [("space-mega-250", "space-ultra-250"), ("onehome-super-250", "space-super-250")]:
        if a in PKG and b in PKG and quota_monthly_equiv(PKG[a][1]) and quota_monthly_equiv(PKG[b][1]):
            compare_case(a, b, metric="egp_per_gb",
                         qtext=f"قارن {PKG[a][1]['name']} بـ{PKG[b][1]['name']} من حيث سعر الجيجا، مين ارخص للجيجا؟",
                         tags=["per_gb"])
    # cross-period monthly-vs-annual
    compare_case("space-super-500", "space-a-super-6000",
                 qtext="العميل محتار بين الشهري والسنوي: SUPER 500GB ولا SUPER 6000GB سنوي ارخص شهريًا؟",
                 tags=["cross_period"])
    return len(NEW_CASES) - n0


def build_fixed_closures(covered):
    n0 = len(NEW_CASES)
    fbb = [(s, p) for s in KB["systems"] if s["division"] == "FBB"
           and s.get("availability") == "current"
           for p in s.get("packages", []) or []
           if p.get("category") in ("home-internet", "bundle-home", "wireless-internet")
           and p.get("price_incl") is not None and p["id"] not in covered]
    fbb.sort(key=lambda it: (it[0]["id"], it[1]["id"]))
    for i, (s, p) in enumerate(fbb[:8]):
        price_case(p["id"], "fixed", PRICE_TEMPLATES[i % len(PRICE_TEMPLATES)].format(name=p["name"]),
                   tags=["price", "coverage:uncovered_package"])
    for sid in ("we-onehome", "we-sonic"):
        if sid not in SYS:
            continue
        pool = scope_products(systems=[sid], require_speed=True)
        if len(pool) < 2:
            continue
        superlative_case("fixed", f"ايه اسرع باقة في نظام {SYS[sid]['name_ar']}؟", pool, "speed",
                         eq("superlative", service_line="fixed", system_id=sid, metric="speed_mbps",
                            scope={"availability": "current", "customer_type": "consumer"}),
                         f"fastest in system {sid} by speed_mbps",
                         [f"scope=system {sid}"], tags=["superlative", "speed", "system_scope"])
    return len(NEW_CASES) - n0


# ================================================================ paraphrase families M11-M18
def paraphrase_family(meaning_id, bucket, phrasings, builder):
    """builder() -> (query, answer, detail, inputs, tags, layers, note) computed once;
    every phrasing shares the identical expected_query/expected_answer."""
    query, answer, detail, inputs, tags, layers, note = builder()
    for ph in phrasings:
        turns = ph if isinstance(ph, list) else [ph]
        add_new(bucket, turns, json.loads(json.dumps(query)),
                json.loads(json.dumps(answer)), "paraphrase_program", detail,
                inputs, tags=tags + ["paraphrase", f"meaning:{meaning_id}", "dialect_variant"],
                meaning_id=meaning_id, layers=layers, note=note)


def build_paraphrases():
    fixed_cats = ["home-internet", "bundle-home", "wireless-internet"]

    def m11():
        pool = scope_products(divisions=["FBB"], categories=fixed_cats, require_speed=True)
        win, ties, _ = winner(pool, "speed")
        s, p, me = win
        return (eq("superlative", service_line="fixed", metric="speed_mbps",
                   scope={"availability": "current", "customer_type": "consumer"}),
                ea("product", [it[1]["id"] for it in ties],
                   [num(p["speed_mbps"], "Mbps", "speed", p["id"]),
                    num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months")],
                   must=[p["name"]]),
                "fastest home internet by speed_mbps over consumer FBB",
                [f"winner {p['id']} speed={p['speed_mbps']} monthly_equiv={me}"],
                ["superlative", "speed"], None, None)
    paraphrase_family("M11-fastest-home", "fixed", [
        "ايه اسرع باقة نت للبيت عندنا؟",
        "عايز أعلى سرعة انترنت منزلي متاحة",
        "اسرع نت بيت؟",
        "لو سمحت ما هي أسرع باقة إنترنت منزلي؟",
        "fastest home internet ايه؟",
        "العميل عايز سرعة عالية جدًا للبيت، ايه الاسرع؟",
        "اسرعع باقة نت منزلي",  # doubled-letter typo
        "اعلى سرعه نت بيت",  # ة/ه surface
        "arkhas la2 asra3 ba2et net beit eh",  # Arabizi: أسرع باقة نت بيت
        "باقة البيت اللي سرعتها اكبر حاجة اسمها ايه؟",
        "مش عايز البطيء، هات اسرع نت للبيت",
    ], m11)

    def m12():
        pool = scope_products(divisions=["FBB"], categories=fixed_cats, require_quota=True)
        win, ties, _ = winner(pool, "quota")
        s, p, me = win
        return (eq("superlative", service_line="fixed", metric="quota_gb",
                   scope={"availability": "current", "customer_type": "consumer"}),
                ea("product", [it[1]["id"] for it in ties],
                   [num(quota_gb(p), "GB", "quota", p["id"]),
                    num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months")],
                   must=[p["name"]]),
                "largest monthly-equiv quota over consumer FBB (annual totals normalized /12)",
                [f"winner {p['id']} quota_gb={quota_gb(p)} quota_me={quota_monthly_equiv(p)}"],
                ["superlative", "quota", "quota_monthly_equiv"], None, None)
    paraphrase_family("M12-biggest-home-quota", "fixed", [
        "ايه اكبر باقة نت بيت من حيث السعة؟",
        "عايز باقة منزلي بسعة ضخمة، اكبر واحدة ايه؟",
        "اكبر سعة نت بيت؟",
        "ما هي أكبر باقة إنترنت منزلي من حيث الجيجا؟",
        "biggest home internet quota ايه؟",
        "العميل استهلاكه عالي وعايز اكبر سعة للبيت",
        "اكبرر باقة نت منزلي بالجيجا",  # doubled-letter typo
        "اعلى سعه نت بيت",  # ة/ه surface
        "akbar ba2et net beit bel giga eh",  # Arabizi
        "باقة البيت اللي فيها جيجا اكتر من اي باقة تانية",
        "مش عايز السعة تخلص، هات اكبر باقة بيت",
    ], m12)

    def m13():
        a, b = "space-super-200", "space-super-250"
        pa, pb = PKG[a][1], PKG[b][1]
        va, vb = monthly_equiv(pa), monthly_equiv(pb)
        win_ids = [a] if va < vb else [b]
        return (eq("comparison", service_line="fixed", system_id="we-space",
                   metric="monthly_equiv_incl",
                   scope={"availability": "current", "customer_type": "consumer",
                          "product_ids": [a, b]}),
                ea("comparison", win_ids,
                   [num(va, "EGP/month", "monthly_equiv", a, "price_incl/period_months"),
                    num(vb, "EGP/month", "monthly_equiv", b, "price_incl/period_months"),
                    num(round(abs(va - vb), 2), "EGP/month", "difference", None, "abs(a-b) on metric")],
                   must=[fmt(va), fmt(vb), PKG[win_ids[0]][1]["name"]]),
                f"comparison on monthly_equiv_incl: {a}={va} vs {b}={vb}",
                [f"{a} monthly_equiv={va}", f"{b} monthly_equiv={vb}", f"winner={win_ids}"],
                ["comparison"], None, None)
    paraphrase_family("M13-compare-super-200-250", "comparisons", [
        "عايز مقارنة سعرية بين SUPER 200GB وSUPER 250GB، مين اوفر في الشهر؟",
        "الفرق بين سوبر 200 وسوبر 250 في السعر الشهري ايه؟",
        "SUPER 200 ولا SUPER 250 ارخص؟",
        "لو سمحت قارن باقة SUPER 200GB بباقة SUPER 250GB من حيث السعر",
        "compare SUPER 200GB vs SUPER 250GB monthly price",
        "العميل محتار بين سوبر ٢٠٠ وسوبر ٢٥٠، انهي اوفر؟",
        "قارن سوبر 200 ب سوبر 250 وبكام الفرق",
        "مقارنه بين SUPER 200GB و SUPER 250GB",  # ة/ه surface
        "2aren SUPER 200GB ma3a SUPER 250GB meen arkhas",  # Arabizi
        "ايه الفرق في التمن بين سوبر 200 وسوبر 250؟",
        "سوبر 200GB مقابل سوبر 250GB، مين يكسب في السعر؟",
    ], m13)

    def m14():
        pool = scope_products(divisions=["FBB"], categories=fixed_cats, require_quota=True)
        # Amr Option B: monthly budget = monthly packages only
        inb = [it for it in pool if it[1].get("period") == "monthly" and it[2] <= 500]
        ranked = sorted(inb, key=lambda it: (-quota_monthly_equiv(it[1]), it[2], it[1]["id"]))
        s, p, me = ranked[0]
        return (eq("recommend", service_line="fixed", metric="quota_gb",
                   scope={"availability": "current", "customer_type": "consumer",
                          "budget_max_egp": 500}),
                ea("product", [p["id"]],
                   [num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months"),
                    num(quota_gb(p), "GB", "quota", p["id"]),
                    num(500, "EGP", "budget", None)],
                   must=[fmt(me), p["name"]]),
                "max monthly quota among consumer FBB MONTHLY packages with price<=500 (Amr Option B: annuals are comparison-only, never in-budget)",
                [f"winner {p['id']} monthly_equiv={me} quota_gb={quota_gb(p)} quota_me={quota_monthly_equiv(p)}"],
                ["recommend", "budget", "quota_monthly_equiv"], None, None)
    paraphrase_family("M14-budget-home-500", "fixed", [
        "عايز نت بيت في حدود 500 جنيه، اكبر سعة ايه؟",
        "العميل معاه ٥٠٠ جنيه وعايز انترنت منزلي، انهي احسن اختيار؟",
        "باقة بيت بخمسمية جنيه",
        "budget 500 home internet?",
        "عايز اكبر باقة نت منزلي متعديش 500 جنيه شهريًا",
        "نت للبيت لحد 500 جنيه بس",
        "العميل ميزانيته خمسمية جنيه للنت المنزلي",
        "ايه اكتر سعة نت بيت اقدر اخدها بـ500 جنيه؟",
        "باقة انترنت منزلي سعرها الشهري اقل من او يساوي 500",
        "meen akbar ba2et beit be 500 geneh",  # Arabizi
        "عايز نت بيت بميزانية 500، ترشحلي ايه؟",
    ], m14)

    def m15():
        pool = scope_products(divisions=["FBB"], categories=fixed_cats)
        win, ties, _ = winner(pool, "cheapest")
        s, p, me = win
        return (eq("superlative", service_line="fixed", metric="monthly_equiv_incl",
                   scope={"availability": "current", "customer_type": "consumer"}),
                ea("product", [it[1]["id"] for it in ties],
                   [num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months"),
                    num(quota_gb(p), "GB", "quota", p["id"])],
                   must=[fmt(me), p["name"]]),
                "cheapest home internet by monthly_equiv over consumer FBB",
                [f"winner {p['id']} monthly_equiv={me}"],
                ["superlative"], None, None)
    paraphrase_family("M15-cheapest-home", "fixed", [
        "ايه ارخص باقة نت للبيت؟",
        "عايز ارخص انترنت منزلي للعميل العادي",
        "ارخص نت بيت؟",
        "لو سمحت ما هي أرخص باقة إنترنت منزلي حاليًا؟",
        "cheapest home internet package ايه؟",
        "العميل عايز يوفر، انهي ارخص باقة بيت ياخدها؟",
        "ارخصص باقة نت منزلي سعرها كام",  # doubled-letter typo
        "ارخص باقه نت بيت",  # ة/ه surface
        "arkhas ba2et net beit eh",  # Arabizi
        "اقل باقة بيت في السعر الشهري ايه؟",
        "مش عايز الغالي، عايز ارخص نت للبيت خالص",
    ], m15)

    def m16():
        pool = scope_products(divisions=["FBB"], categories=fixed_cats)
        win, ties, _ = winner(pool, "priciest")
        s, p, me = win
        return (eq("superlative", service_line="fixed", metric="monthly_equiv_incl",
                   scope={"availability": "current", "customer_type": "consumer"}),
                ea("product", [it[1]["id"] for it in ties],
                   [num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months"),
                    num(quota_gb(p), "GB", "quota", p["id"])],
                   must=[fmt(me), p["name"]], mustnot=["Indigo"]),
                "priciest home internet by monthly_equiv over consumer FBB (Life 2850 as labeled runner-up is correct; headline must be ELITE)",
                [f"winner {p['id']} monthly_equiv={me}"],
                ["superlative", "mandatory"], None, None)
    paraphrase_family("M16-priciest-home", "fixed", [
        "ايه اغلى باقة نت للبيت؟",
        "اغلى انترنت منزلي عندنا ايه؟",
        "عايز اعرف اغلى باقة بيت في السعر الشهري",
        "ما هي أغلى باقة إنترنت منزلي؟",
        "priciest home internet plan?",
        "العميل عايز الاعلى فئة لنت البيت، ايه اغلى واحدة؟",
        "اغلي باقة نت بيت",  # ى/ي surface
        "اغلى باقه منزليه",  # ة/ه surface
        "aghla ba2et net beit eh",  # Arabizi
        "ايه اعلى باقة بيت في التمن؟",
        "اغلى باقة انترنت منزلي سعرها كام واسمها ايه؟",
    ], m16)

    def m17():
        pool = scope_products(divisions=["Mobile"], require_quota=True)
        win, ties, _ = winner(pool, "quota")
        s, p, me = win
        return (eq("superlative", service_line="mobile", metric="quota_gb",
                   scope={"availability": "current", "customer_type": "consumer"}),
                ea("product", [it[1]["id"] for it in ties],
                   [num(quota_gb(p), "GB", "quota", p["id"]),
                    num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months")],
                   must=[p["name"]]),
                "largest monthly-equiv quota over consumer Mobile",
                [f"winner {p['id']} quota_gb={quota_gb(p)}"],
                ["superlative", "quota", "quota_monthly_equiv"], None, None)
    paraphrase_family("M17-biggest-mobile-quota", "mobile", [
        "ايه اكبر باقة موبايل من حيث الجيجا؟",
        "عايز اكبر سعة نت موبايل متاحة",
        "اكبر باقة موبايل بالجيجا؟",
        "ما هي أكبر باقة موبايل من حيث السعة؟",
        "biggest mobile data package ايه؟",
        "العميل بيستهلك نت موبايل كتير، اكبر باقة ايه؟",
        "اكبرر سعة باقة موبايل",  # doubled-letter typo
        "اعلى سعه نت موبايل",  # ة/ه surface
        "akbar ba2et mobile bel giga eh",  # Arabizi
        "باقة الموبايل اللي فيها جيجا اكتر من اي باقة تانية",
        "مش عايز السعة تخلص على الموبايل، هات اكبر باقة",
    ], m17)

    def m18():
        pool = scope_products(divisions=["Mobile"], require_quota=True)
        win, ties, _ = winner(pool, "per_gb")
        s, p, me = win
        return (eq("superlative", service_line="mobile", metric="egp_per_gb",
                   scope={"availability": "current", "customer_type": "consumer"}),
                ea("product", [it[1]["id"] for it in ties],
                   [num(round(me / quota_monthly_equiv(p), 2), "EGP/GB", "egp_per_gb", p["id"],
                        "monthly_equiv/quota_monthly_equiv"),
                    num(me, "EGP/month", "monthly_equiv", p["id"], "price_incl/period_months"),
                    num(quota_gb(p), "GB", "quota", p["id"])],
                   must=[p["name"]]),
                "cheapest EGP/GB (monthly-equiv) over consumer Mobile",
                [f"winner {p['id']} egp_per_gb={round(me / quota_monthly_equiv(p), 2)}"],
                ["superlative", "per_gb", "quota_monthly_equiv"], None, None)
    paraphrase_family("M18-cheapest-per-gb-mobile", "mobile", [
        "انهي باقة موبايل ارخص سعر للجيجا؟",
        "عايز اقل تكلفة للجيجا الواحدة في باقات الموبايل",
        "ارخص جيجا موبايل؟",
        "ما هي أرخص باقة موبايل من حيث سعر الجيجا؟",
        "cheapest per GB mobile plan ايه؟",
        "العميل بيحسبها بالجيجا، انهي باقة موبايل اوفر للجيجا؟",
        "اقل سعر جيجا في الموبايل ايه؟",
        "ارخص سعر للجيجا في باقه موبايل",  # ة/ه surface
        "arkhas se3r giga mobile eh",  # Arabizi
        "باقة الموبايل اللي الجيجا فيها بارخص تمن",
        "قارن سعر الجيجا في باقات الموبايل، مين ارخص؟",
    ], m18)


# ================================================================ assembly
def main():
    all_sets = load_all_sets()
    dev = [c for c in all_sets if c["split"] == "development"]
    hold = [c for c in all_sets if c["split"] == "holdout"]
    holdout_norms = {c["norm"] for c in hold}
    log_holdout_access("generate_benchmark.py",
                       "compute Holdout normalized-text overlap set for exclusion flagging only",
                       {"holdout_cases": len(hold), "holdout_unique_norms": len(holdout_norms)})

    # dedupe legacy Development by normalized text (priority gold > testset583 > dialect > rca)
    prio = {"gold": 0, "testset583": 1, "dialect": 2, "rca": 3}
    dev_sorted = sorted(dev, key=lambda c: (prio[c["source"]], str(c["id"])))
    seen_norms = {}
    deduped, dupes = [], []
    for c in dev_sorted:
        if c["norm"] in seen_norms:
            dupes.append({"dropped": f"{c['source']}:{c['id']}",
                          "kept": seen_norms[c["norm"]]})
        else:
            seen_norms[c["norm"]] = f"{c['source']}:{c['id']}"
            deduped.append(c)

    # convert legacy (RCA handled by build_rca with structured expectations;
    # legacy cases sharing a normalized text with an RCA case are superseded
    # by the RCA structured conversion, which carries the RCA spec)
    rca_norms = {c["norm"] for c in dev if c["source"] == "rca"}
    legacy_cases, excluded = [], []
    for c in deduped:
        if c["source"] == "rca":
            continue
        if c["norm"] in rca_norms:
            excluded.append({"legacy_id": f"{c['source']}:{c['id']}",
                             "reason": "normalized text shared with an RCA-20 case; RCA structured conversion supersedes in benchmark-dev (legacy expectation remains in its home suite)"})
            continue
        out, meta = convert_legacy(c, holdout_norms)
        if out is None:
            excluded.append({"legacy_id": f"{c['source']}:{c['id']}", "reason": meta})
            continue
        out["_legacy_order"] = (prio[c["source"]], str(c["id"]))
        legacy_cases.append(out)
    legacy_cases.sort(key=lambda c: c["_legacy_order"])
    for i, c in enumerate(legacy_cases, 1):
        c["id"] = f"BM-LEG-{i:04d}"
        register_id(c["id"])
        del c["_legacy_order"]

    # dialect cap: first 100 dialect-primary keep the bucket; overflow migrates
    dialect_cases = [c for c in legacy_cases if c["bucket"] == "dialect_typos"
                     and "topic:behavioral_default" not in c["tags"]]
    overflow_migrated = 0
    if len(dialect_cases) > TARGETS["dialect_typos"]:
        for c in dialect_cases[TARGETS["dialect_typos"]:]:
            fake_case = {"norm": normalize(" ".join(c["turns"])), "raw": {}}
            bucket, conf = topical_bucket(fake_case, c["expected_answer"]["product_ids"],
                                          c["expected_query"].get("system_id"))
            if bucket:
                c["bucket"] = bucket
                c["tags"] = sorted(set(c["tags"] + ["dialect_variant", "topic:dialect_overflow_migrated"]))
                c["provenance"]["derivation"] += f"; dialect overflow migrated -> {bucket} ({conf})"
                overflow_migrated += 1

    # seeds
    seed_doc = load_json(SEED_PATH)
    seed_cases = seed_doc["cases"]
    # Meaning-preserving must_include synonym expansion (documented): seed
    # literals that name a concept with several natural Arabic phrasings get
    # any-of alternatives; GF successor names accept name_ar or name_en.
    _SYNONYMS = {
        "بدون خط أرضي": "بدون خط أرضي|من غير خط أرضي|لا يتطلب خطًا أرضيًا|من غير خط ارضي|بدون خط ارضي",
    }
    for c in seed_cases:
        register_id(c["id"])
        if "seed_v1" not in c["tags"]:
            c["tags"] = sorted(set(c["tags"] + ["seed_v1"]))
        expanded = []
        for m in c["expected_answer"]["must_include"]:
            if m in _SYNONYMS:
                expanded.append(_SYNONYMS[m])
                c["provenance"]["inputs"].append(f"must_include synonym expansion: '{m}' -> any-of phrasings")
            else:
                succ = next((s for s in KB["systems"] if s["name_ar"] == m), None)
                if succ and succ.get("name_en"):
                    expanded.append(f"{succ['name_ar']}|{succ['name_en']}")
                    c["provenance"]["inputs"].append(f"must_include successor name alternatives: {succ['id']}")
                else:
                    expanded.append(m)
        c["expected_answer"]["must_include"] = expanded

    # new generation
    covered = covered_products(legacy_cases, seed_cases)
    counts = {}
    counts["mobile"] = build_mobile_closures(covered)
    counts["prepaid_postpaid"] = build_prepaid_closures(covered)
    counts["codes_procedures"] = build_codes_closures(seed_cases)
    counts["gold_pay"] = build_gold_closures()
    counts["comparisons"] = build_comparison_closures()
    counts["fixed"] = build_fixed_closures(covered)
    paraphrase_before = len(NEW_CASES)
    build_paraphrases()
    paraphrase_count = len(NEW_CASES) - paraphrase_before
    rca_before = len(NEW_CASES)
    build_rca()
    rca_count = len(NEW_CASES) - rca_before

    # dedupe final by normalized text + expected_query; new cases colliding
    # with an earlier norm are dropped deterministically and reported.
    def dedupe_key(c):
        return normalize(" ⏎ ".join(c["turns"])) + "||" + json.dumps(
            c["expected_query"], sort_keys=True, ensure_ascii=False)

    final, dropped = [], []
    seen_keys, seen_norms_final = {}, {}
    for c in legacy_cases + seed_cases:
        k = dedupe_key(c)
        n = normalize(" ⏎ ".join(c["turns"]))
        if k in seen_keys or n in seen_norms_final:
            dropped.append({"id": c["id"], "reason": "duplicate vs earlier case",
                            "kept": seen_keys.get(k) or seen_norms_final.get(n)})
            continue
        seen_keys[k] = c["id"]
        seen_norms_final[n] = c["id"]
        final.append(c)
    new_kept = 0
    for c in NEW_CASES:
        k = dedupe_key(c)
        n = normalize(" ⏎ ".join(c["turns"]))
        if k in seen_keys or n in seen_norms_final:
            dropped.append({"id": c["id"], "reason": "new case duplicate vs existing norm",
                            "kept": seen_keys.get(k) or seen_norms_final.get(n)})
            continue
        seen_keys[k] = c["id"]
        seen_norms_final[n] = c["id"]
        final.append(c)
        new_kept += 1

    by_bucket = collections.Counter(c["bucket"] for c in final)
    topical = [c for c in final if "topic:behavioral_default" not in c["tags"]]
    by_bucket_topical = collections.Counter(c["bucket"] for c in topical)
    behavioral_defaults = len(final) - len(topical)
    new_by_bucket = collections.Counter(
        c["bucket"] for c in final if not any(t.startswith("legacy:") or t == "seed_v1" for t in c["tags"]))
    origins = collections.Counter()
    for c in final:
        if any(t.startswith("legacy:") for t in c["tags"]):
            origins["legacy_converted"] += 1
        elif "seed_v1" in c["tags"]:
            origins["seed_v1"] += 1
        elif "rca20" in c["tags"]:
            origins["rca20"] += 1
        elif c.get("meaning_id"):
            origins["paraphrase_m11_m18"] += 1
        else:
            origins["gap_closure"] += 1
    overlap = [c["id"] for c in final if "holdout_overlap_excluded_from_tuning" in c["tags"]]
    meanings = collections.Counter(c["meaning_id"] for c in final if c.get("meaning_id"))

    out = {
        "schema": "we-ai-core-4.0-benchmark-case/v1",
        "benchmark_version": "1.0.0",
        "generated_by": "tests/benchmark-4.0/scripts/generate_benchmark.py",
        "kb_file": "data/merged-v4.json",
        "kb_sha256": kb_fingerprint(),
        "split": "development",
        "count": len(final),
        "counts_by_bucket": dict(sorted(by_bucket.items())),
        "counts_by_bucket_topical": dict(sorted(by_bucket_topical.items())),
        "behavioral_default_cases": behavioral_defaults,
        "counts_by_origin": dict(sorted(origins.items())),
        "bucket_targets": TARGETS,
        "bucket_targets_note": "targets assessed on topical counts (excluding topic:behavioral_default cases, which are behavioral coverage without an intended topic)",
        "gap_minimums_new_cases": GAP_MINIMUMS,
        "new_cases_by_bucket": dict(sorted(new_by_bucket.items())),
        "meaning_groups": dict(sorted(meanings.items())),
        "holdout_disclosure": {
            "holdout_cases_frozen": len(hold),
            "overlap_cases_in_development": len(overlap),
            "overlap_case_ids": overlap,
            "policy": "overlap cases are flagged holdout_overlap_excluded_from_tuning and excluded from tuning reports; Holdout read only for overlap exclusion (see reports/holdout-access-log.json)",
        },
        "excluded_legacy": excluded,
        "dedupe": {
            "legacy_raw_development": len(dev),
            "legacy_unique_normalized": len(deduped),
            "legacy_duplicates_dropped": len(dupes),
            "final_dropped": dropped,
        },
        "cases": final,
    }
    path = BENCH / "benchmark-dev.json"
    path.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    report = {
        "benchmark_cases": len(final),
        "counts_by_bucket": dict(sorted(by_bucket.items())),
        "counts_by_origin": dict(sorted(origins.items())),
        "closure_counts_generated": counts,
        "paraphrase_cases_generated": paraphrase_count,
        "rca_cases_generated": rca_count,
        "new_cases_kept": new_kept,
        "new_cases_by_bucket": dict(sorted(new_by_bucket.items())),
        "gap_minimums": GAP_MINIMUMS,
        "gap_met": {b: new_by_bucket.get(b, 0) >= m for b, m in GAP_MINIMUMS.items()},
        "counts_by_bucket_topical": dict(sorted(by_bucket_topical.items())),
        "behavioral_default_cases": behavioral_defaults,
        "bucket_targets_met": {b: by_bucket_topical.get(b, 0) >= t for b, t in TARGETS.items()},
        "dialect_overflow_migrated": overflow_migrated,
        "excluded_legacy": excluded,
        "dropped": dropped,
        "holdout_overlap_cases": len(overlap),
        "kb_sha256": kb_fingerprint(),
    }
    (BENCH / "reports").mkdir(parents=True, exist_ok=True)
    (BENCH / "reports/generation-report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    print("wrote", path)


if __name__ == "__main__":
    main()
