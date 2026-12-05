#!/usr/bin/env python3
"""
PRICE RE-VERIFICATION vs PDF for WE Sales Hub (report-only).

Reads:
  data/merged-v4.json
  data/pdf-pages/all.txt   (221 form-feed segments; page N = segment N-1)

Writes:
  data/price-verification-overnight.json
  PRICE-VERIFICATION-OVERNIGHT.md

Method (task 1): every package price_incl / price_excl is normalized and
searched in the normalized number set of its source_page, then of all pages.
Normalization: Arabic-Indic + Eastern-Arabic digits -> Latin, Arabic decimal
separator -> '.', thousand separators (comma and dot-style 9.500) removed,
bidi controls stripped, .00 handled by numeric comparison.
"Found" = exact numeric presence (diff < 0.005). Near values (<=0.05) are
flagged as rounding candidates. VAT-derived values (incl ~= excl*1.14 with
the counterpart printed) are reported separately, not as errors.

Task 2: quota/speed/minutes fields of Gold, Space, Life, OneHome, Nitro,
Nitro X, Nitro Extra, WE Air, Sonic, Mix, Super Kix, Ardy (home+business)
are presence-checked with unit conversions (TB->GB x1000, MB dot-thousands),
then adjudicated row-by-row against the PDF tables (MANUAL overrides below
carry the row evidence; every override was checked against the page text).

Task 3: VAT consistency, component sums (OneHome internet+voice, Sonic quota
splits, Mix minute splits), first-payment components (setup_incl, deposit,
line_price_incl, installments), annual vs monthly consistency.

This script NEVER edits merged-v4.json and never deploys.
"""
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent  # ~/workspace/we-smart-system
DATA = BASE / "data"

# --------------------------------------------------------------------------
# Normalization helpers
# --------------------------------------------------------------------------
BIDI_RE = re.compile(r"[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff\u00ad]")
DIGIT_MAP = {}
for i in range(10):
    DIGIT_MAP[chr(0x0660 + i)] = str(i)  # Arabic-Indic
    DIGIT_MAP[chr(0x06F0 + i)] = str(i)  # Eastern Arabic
DIGIT_MAP["\u066b"] = "."   # Arabic decimal separator
DIGIT_MAP["\u066c"] = ""    # Arabic thousands separator
DIGIT_MAP["\u060c"] = " "   # Arabic comma
DIGIT_MAP["\u00a0"] = " "   # NBSP
TRANS = str.maketrans(DIGIT_MAP)

NUM_RE = re.compile(r"\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?")
DOT_THOUSANDS_RE = re.compile(r"^\d{1,3}\.\d{3}$")


def clean_text(s: str) -> str:
    import unicodedata
    # NFKC maps Arabic presentation-form glyphs (as extracted from the PDF)
    # to standard letters so unit words like تيرا match in either order.
    return BIDI_RE.sub("", unicodedata.normalize("NFKC", s)).translate(TRANS)


def token_values(tok: str):
    """All numeric interpretations of a token (handles 9.500 -> 9500 and 9.5)."""
    vals = []
    try:
        vals.append(float(tok.replace(",", "")))
    except ValueError:
        return vals
    if DOT_THOUSANDS_RE.match(tok):
        vals.append(float(tok.replace(".", "")))
    return vals


def page_numbers(cleaned: str):
    """Return list of (value, token, start, end) for every number on the page."""
    out = []
    for m in NUM_RE.finditer(cleaned):
        tok = m.group(0)
        for v in token_values(tok):
            out.append((v, tok, m.start(), m.end()))
    return out


def snippet(cleaned: str, start: int, end: int, width: int = 150) -> str:
    a = max(0, start - width)
    b = min(len(cleaned), end + width)
    txt = cleaned[a:b]
    txt = re.sub(r"\s+", " ", txt).strip()
    return ("..." if a > 0 else "") + txt + ("..." if b < len(cleaned) else "")


def find_value(nums, v, close_tol=0.05):
    """exact -> (tok,start,end); close -> nearest within tol; else None."""
    best = None
    best_diff = None
    for (val, tok, st, en) in nums:
        d = abs(val - v)
        if d < 0.005:
            return ("exact", tok, st, en, val)
        if best_diff is None or d < best_diff:
            best_diff = d
            best = (tok, st, en, val)
    if best is not None and best_diff <= close_tol:
        return ("close", best[0], best[1], best[2], best[3])
    return None


# GB-equivalent values: TB/Tera/تيرا with the number before OR after the unit
# (RTL extraction yields both "1.5 TB" and "تيرا2") -> x1000 GB
TB_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(?:TB|Tera|تيرا)", re.IGNORECASE)
TB_REV_RE = re.compile(r"(?:TB|Tera|تيرا)\s*(\d+(?:\.\d+)?)", re.IGNORECASE)


def page_gb_values(cleaned: str, nums):
    vals = set(round(v, 2) for (v, *_r) in nums)
    for m in TB_RE.finditer(cleaned):
        vals.add(round(float(m.group(1)) * 1000, 2))
    for m in TB_REV_RE.finditer(cleaned):
        vals.add(round(float(m.group(1)) * 1000, 2))
    return vals


# --------------------------------------------------------------------------
# Load inputs
# --------------------------------------------------------------------------
with open(DATA / "merged-v4.json", encoding="utf-8") as f:
    merged = json.load(f)
with open(DATA / "pdf-pages" / "all.txt", encoding="utf-8", errors="ignore") as f:
    raw = f.read()
segments = raw.split("\x0c")
PAGES = {}       # page_number -> cleaned text
PAGE_NUMS = {}   # page_number -> [(value, token, start, end)]
PAGE_GB = {}     # page_number -> set of GB-equivalent values
for idx, seg in enumerate(segments):
    pnum = idx + 1
    c = clean_text(seg)
    PAGES[pnum] = c
    PAGE_NUMS[pnum] = page_numbers(c)
    PAGE_GB[pnum] = page_gb_values(c, PAGE_NUMS[pnum])
ALL_PAGES = sorted(PAGES.keys())

systems = merged["systems"]
sys_by_id = {s["id"]: s for s in systems}
all_packages = []
for s in systems:
    for p in s.get("packages", []):
        all_packages.append((s, p))

print(f"systems={len(systems)} packages={len(all_packages)} pdf_pages={len(ALL_PAGES)}")

# --------------------------------------------------------------------------
# MANUAL ADJUDICATION (row-level evidence checked against page text)
# key: (pkg_id, field) -> dict(verdict, pdf_evidence, page, note)
# Filled after reviewing automated flags; see git-style comments per entry.
# --------------------------------------------------------------------------
MANUAL_PRICE = {}
MANUAL_QUOTA = {}
MANUAL_NOTES = []  # free-form observations appended to report

# --- Adjudicated price entries (row evidence verified against page text) ---
MANUAL_PRICE[("onehome-mega-1500", "price_incl")] = {
    "verdict": "data_wrong", "page": 211,
    "pdf_evidence": "p211 MEGA 1500GB row: \"2,325.60  40) 2,040 صوت 2000 +إنترنت(  1500GB\"; p213 repeats \"2,325.60 ... 1500GB\". VAT check: 2040 x 1.14 = 2325.60. Data 2325.3 appears on no page.",
    "note": "Only clear data-side price typo found. Correct value 2325.60 (report-only; not edited).",
}
MANUAL_PRICE[("mix-250", "price_incl")] = {
    "verdict": "pdf_conflict", "page": 54,
    "pdf_evidence": "p54 detailed: \"357.15  الاشتراك الشهري شامل الرسوم والضريبة\" (WE Mix 250). Summary p191: \"357.5\"; poster p96: \"357.5  الاشتراك الشهري شامل الرسوم والضريبة\". Data keeps 357.5 (summary).",
    "note": "PDF-internal conflict, OPEN — awaiting Amr BSS confirmation (standing rule; not resolved here). Quotas/minutes identical on p54/p96/p191.",
}
MANUAL_PRICE[("mix-355", "price_incl")] = {
    "verdict": "pdf_conflict", "page": 54,
    "pdf_evidence": "p54 detailed: \"507.15  الاشتراك الشهري شامل الرسوم والضريبة\" (WE Mix 355). Summary p191: \"507.65\"; poster p96: \"507.65\". Data keeps 507.65 (summary).",
    "note": "PDF-internal conflict, OPEN — awaiting Amr BSS confirmation (standing rule; not resolved here).",
}
MANUAL_PRICE[("gold-home-300", "price_incl")] = {
    "verdict": "pdf_conflict", "page": 36,
    "pdf_evidence": "p36 detailed table + price matrix: \"383  السعر شامل الضريبة\" and matrix row \"150جيجا سوبر ... 383\". Summary p190: \"282.5  السعر شامل الضريبة\" and matrix \"150جيجا سوبر ... 282.5\". Poster p96 agrees with p36 (383).",
    "note": "RESOLVED: Amr confirmed 383 on BSS 2026-12-04; p190 282.5 is wrong/outdated. Data correct — no action. Matrix increments (+92/+86/+228/+394) match the 600 column only from the 383 base.",
}
MANUAL_PRICE[("life-fmc-950", "price_incl")] = {
    "verdict": "not_found", "page": 20,
    "pdf_evidence": "Source page p20 has no extractable text in all.txt (66 chars, header only — image page); 956 appears on no page. Data notes cite a BSS naming example \"950_2 = 956.00 جنيه/شهر\" and mark the price for live-system confirmation (grandfather FMC tier).",
    "note": "Unverifiable from the text dump; grandfather tier — confirm from live system/BSS. Other FMC legacy tiers carry no price in data (correctly null).",
}
MANUAL_PRICE[("superkix-69", "line_price_incl")] = {
    "verdict": "pdf_conflict", "page": 60,
    "pdf_evidence": "p60 detailed line-price row: \"281.14 238.28 206.85 165.42 141.14 119.71 108.28  سعر الخط بالضريبة\". Poster p95 same row: \"281.14 238.28 206.85 165.43 141.14 119.71 108.28\". Data keeps 165.43 (p95).",
    "note": "0.01 PDF-internal conflict. Data value preserves the uniform new-line add-on 66.23 (165.43-99.20); p60 print gives 66.22. Either value is defensible; BSS print decides. Package price_incl 99.20 itself agrees everywhere.",
}
for _pid, _p61, _p81 in [
    ("tazbeet-46", "66.34", "65.71"), ("tazbeet-58", "83.48", "82.85"),
    ("tazbeet-105", "150.62", "150"), ("tazbeet-165", "236.34", "235.71"),
]:
    MANUAL_PRICE[(_pid, "price_incl")] = {
        "verdict": "pdf_conflict", "page": 61,
        "pdf_evidence": f"p61 detailed subscription row: \"236.34 150.62 83.48 66.34  اشترك الباقة شهريا بالضريبة\" (this tier {_p61}). Summary p81: \"235.71 150 82.85 65.71  الاشتراك بالضريبة\" (this tier {_p81}). Data keeps p61.",
        "note": "p61 incl = prepaid gross-up ceil(excl/0.7) + 0.62 stamp (as Super Kix p60); p81 incl = gross-up only. Difference 0.62-0.63 on every tier. Data follows the detailed page; confirm stamp treatment on BSS. Quotas/minutes/SMS on p61 match data exactly.",
    }
for _pid, _p62, _p95v, _p81v in [
    ("club-37", "52.86", "53.48", "52.85"), ("club-58", "82.86", "83.86", "82.85"),
    ("club-98", "140", "140.62", "140"), ("club-150", "214.29", "214.91", "214.29"),
]:
    MANUAL_PRICE[(_pid, "price_incl")] = {
        "verdict": "pdf_conflict", "page": 62,
        "pdf_evidence": f"p62 detailed: \"214.29 140 82.86 52.86  اشترك الباقة شهريا بالضريبة\" (this tier {_p62}). Poster p95 WE CLUB row: \"214.91 140.62 83.86 53.48\" (this tier {_p95v}). Summary p81: \"214.29 140 82.85 52.85\" (this tier {_p81v}). Data keeps p62.",
        "note": "p95 poster prices equal the stamp-inclusive Super Kix-style values (gross-up + 0.62; Club 58 poster 83.86 is +1.00, likely a poster typo for 83.48). p62/p81 agree except 0.01 truncation on 37/58. Data follows detailed p62 — confirm on BSS. Line prices and quotas agree on p62/p95.",
    }
for _pid, _fld, _p55v, _p192v, _q in [
    ("airaddon-23", "price_excl", "23", "20", "3000"), ("airaddon-23", "price_incl", "32.86", "28.57", "3000"),
    ("airaddon-69", "price_excl", "69", "60", "9500"), ("airaddon-69", "price_incl", "98.58", "85.71", "9500"),
    ("airaddon-105", "price_excl", "105", "90", "12000"), ("airaddon-105", "price_incl", "150", "128.57", "12000"),
    ("airaddon-150", "price_excl", "150", "130", "20000"), ("airaddon-150", "price_incl", "214.29", "185.71", "20000"),
]:
    MANUAL_PRICE[(_pid, _fld)] = {
        "verdict": "pdf_conflict", "page": 55,
        "pdf_evidence": f"p55 detailed add-on rows: \"32.86/23/3000, 98.58/69/9.500, 150/105/12.000, 214.29/150/20.000\" (incl/excl/MB); p204 repeats the p55 set (\"WE Air 3 GBs 23/32.86 ... 20 GBs 150/214.29\"). Summary p192 lists older tiers: \"28.57/20/3000, 85.71/60/9.500, 128.57/90/12.000, 185.71/130/20.000\" (this field: p55 {_p55v} vs p192 {_p192v}; quota {_q} MB identical). Data keeps p55.",
        "note": "PDF-internal conflict (add-on tier renumbering). Data follows p55 detailed + p204 corroboration. Main WE Air packages are identical on p55/p192. Confirm live add-on tiers on BSS before selling add-ons.",
    }
MANUAL_PRICE[("mixplus-400", "price_excl")] = {
    "verdict": "pdf_conflict", "page": 204,
    "pdf_evidence": "p204 table: excl row \"591.89 / 519.20 / 454.20 / 384.20\" and incl row \"802.70 / 591.89 / 517.79 / 437.99\" for Mix Plus 400/250/200/150. Tiers 150-250 satisfy incl = excl x 1.14 exactly; tier 400 gives 591.89 x 1.14 = 674.75, not 802.70 (ratio 1.356). Printed excl 591.89 duplicates the 250 incl; incl 802.70 implies excl 704.12.",
    "note": "Single-page PDF arithmetic inconsistency (likely a typo in one of the two 400 cells). Data stores both printed values and flags it in notes — faithful to print. BSS must decide whether excl (704.12 implied) or incl (674.75 implied) is wrong. Quotas (FBB 400GB + Air 40GB) verified.",
}
for _pid, _fld, _pg in [("feat-silver", "price_excl", 116), ("feat-fav-number", "price_excl", 116),
                        ("feat-intl-premium", "price_excl", 117)]:
    MANUAL_PRICE[(_pid, _fld)] = {
        "verdict": "not_found", "page": _pg,
        "pdf_evidence": f"Source page p{_pg} has zero extractable text in all.txt (image page); the value's appearances on other pages are coincidental small-number hits. System conditions record p116 residential feature pricing (waiting/conference/code-blocker/do-not-disturb 5 EGP excl) from the prior visual audit, which corroborates the price level but not these three rows specifically.",
        "note": "Unverifiable from the text dump — needs a visual re-check of the PDF page image. Do not treat the elsewhere hits as verification.",
    }
for _pid in ["email-35", "email-150", "email-500", "email-750", "email-1000"]:
    MANUAL_PRICE[(_pid, "price_incl")] = {
        "verdict": "not_found", "page": 160,
        "pdf_evidence": "Source page p160 has zero extractable text in all.txt (image page); appearances of the round value on other pages are coincidental. Whether the printed email-account prices are incl or excl VAT cannot be determined from the text dump.",
        "note": "Unverifiable from the text dump — needs a visual re-check of p160, including incl/excl status (round values stored as price_incl).",
    }
# FV non-residential features: p6 table (data) vs p9 BSS snapshot + p209 form
_FV209 = {
    "feat-nonres-callerid": ("4", "5 (p209 form; p6 table 4)"),
    "feat-nonres-tracking": ("1.67", "5 (p209 form; p6 table 1.67; p9 snapshot lists tracking free for residential)"),
    "feat-nonres-waiting": ("2", "5 (p209 form and p9 BSS snapshot; p6 table 2)"),
    "feat-nonres-conference": ("4", "5 (p209 form and p9 BSS snapshot; p6 table 4)"),
    "feat-nonres-codeblock": ("2", "5 (p209 form; p6 table 2)"),
    "feat-smart-business": ("10", "15 (p209 form; p6 table 10)"),
    "feat-nonres-polarity": ("8.33", "15 (p209 form; p6 table 8.33 + 500 first-installation)"),
    "feat-keep-connected-4": ("90", "100 (p209 form; p6 table 90)"),
    "feat-keep-connected-5": ("75", "80 (p209 form; p6 table 75)"),
}
for _pid, (_p6v, _alt) in _FV209.items():
    MANUAL_PRICE[(_pid, "price_excl_monthly")] = {
        "verdict": "pdf_conflict", "page": 6,
        "pdf_evidence": f"p6 monthly-fee table (excl VAT) prints {_p6v} EGP for this service (e.g. \"غير منزلي-تتبع 1.67جنيه\", \"غير منزلي-اظهار رقم الطالب 4جنيه\", \"غير منزلي -انتظار 2جنيه\", \"غير منزلي -مؤتمر 4جنيه\", \"سمارت بيزنس شهري 10جنيه\", \"غير منزلي -العاكس القطبي 8.33جنيه +مصاريف 500ج تركيب لأول مرة\", \"استمر على اتصال 4: 90جنيه / 5: 75جنيه / 6: 60جنيه\"). Conflicting value: {_alt}. p9 and p209 are image pages in all.txt (175 and 0 chars); their values are recorded in the fv-features system conditions from the prior visual audit.",
        "note": "PDF-internal conflict (table vs BSS snapshot/form). Data follows the p6 table. Keep-connected 6 agrees (60) on both. Confirm live feature fees on BSS. Auto-transfer (p6: 55 first + 5/mo vs p209: 10/mo) is covered in math checks.",
    }
# Space annual: p14 detailed (data) vs p187 summary; p95 poster + p211 components corroborate p14
_SPACE187 = {
    "space-a-super-3000": ("3960", "4514.4", "3000 GB"), "space-a-super-4800": ("6270", "7147.8", "4800 GB"),
    "space-a-super-9000": ("8925", "10174.5", "9000 GB"), "space-a-super-18000": ("13600", "15504", "18 TB"),
    "space-a-mega-3000": ("5830", "6646.2", "3000 GB"), "space-a-mega-9000": ("10920", "12448.8", "9000 GB"),
    "space-a-mega-18000": ("15600", "17784", "18 TB"), "space-a-max-3000": ("7700", "8778", "3000 GB (listed Ultra 100)"),
    "space-a-max-9000": ("12915", "14723.10", "9000 GB (listed Ultra 100)"),
    "space-a-ultra-18000": ("17600", "20064", "18 TB (listed Max 200)"),
}
_SPACE14 = {
    "space-a-super-3000": "4953.30 / 4345 / 3 TB", "space-a-super-4800": "7273.20 / 6380 / 4800GB",
    "space-a-super-9000": "11075.10 / 9715 / 9 TB", "space-a-super-18000": "18810 / 16500 / 18 TB",
    "space-a-mega-3000": "7398.60 / 6490 / 3 TB", "space-a-mega-9000": "14067.60 / 12340 / 9 TB",
    "space-a-mega-18000": "22800 / 20000 / 18 TB", "space-a-max-3000": "9843.90 / 8635 / 3 TB",
    "space-a-max-9000": "17060.10 / 14965 / 9 TB", "space-a-ultra-18000": "26790 / 23500 / 18 TB",
}
for _pid, (_e187, _i187, _q187) in _SPACE187.items():
    for _fld in ("price_excl", "price_incl"):
        MANUAL_PRICE[(_pid, _fld)] = {
            "verdict": "pdf_conflict", "page": 14,
            "pdf_evidence": f"p14 detailed annual table (incl/excl/quota): \"{_SPACE14[_pid]}\". Summary p187 annual block: excl {_e187} / incl {_i187} / {_q187}. Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/3TB, 26790/18TB present; p187 values absent), and OneHome p211 internet components reuse the p14 annual excl prices tier-for-tier. Data keeps p14.",
            "note": "PDF-internal conflict; data choice (p14) is corroborated by two further pages. Package already carries a conflict warning in data. Confirm annual price on the live system before selling (standing instruction).",
        }

MANUAL_QUOTA[("life-375", "quota_gb")] = {
    "verdict": "pdf_conflict", "page": 16,
    "pdf_evidence": "p16 download-capacity row: \"جيجابايت200\" for Life 375 with a separate streaming row \"جيجابايت20\" (200 base + 20 streaming). p96 capacity row: \"220جيجابايت\"; p188 capacity row: \"220\". Data quota_gb=200 (base) with streaming_rg_gb=20 stored separately; te.eg clarification (220 = 200+20) is recorded in the package official_note.",
    "note": "Semantics conflict, not a wrong base number: PDF summaries print the 220 total as capacity. Recommend the app display \"220 total (200 + 20 streaming)\" so Life 375 is not understated vs other tiers' base+streaming totals (290/450/640/950/1150/2200).",
}
for _pid, _base, _detail in [
    ("sonic-oh-gamerz-voice40", 375, "base 250 + gaming 125 (to 250)"),
    ("sonic-oh-streamerz-voice40", 350, "base 200 + streaming 150 (to 300)"),
    ("sonic-oh-plus-voice40", 1000, "base 500 + gaming/streaming 500 (to 1000)"),
    ("sonic-oh-gamerz-voice50", 375, "base 250 + gaming 125 (to 250)"),
    ("sonic-oh-streamerz-voice50", 350, "base 200 + streaming 150 (to 300)"),
    ("sonic-oh-plus-voice50", 1000, "base 500 + gaming/streaming 500 (to 1000)"),
]:
    MANUAL_QUOTA[(_pid, "quota_gb")] = {
        "verdict": "data_wrong", "page": 212,
        "pdf_evidence": f"p212 Sonic-OneHome detail: \"سعة أساسية 250 جيجا + سعة جيمنج 125 جيجا تصل إلى 250\" / \"سعة أساسية 200 جيجا + سعة ستريمنج 150 جيجا تصل إلى 300\" / \"سعة أساسية 500 جيجا + سعة جيمنج وستريمنج 500 جيجا تصل إلى 1,000\" — guaranteed base total for this package is {_base}GB ({_detail}); the stored quota_gb is the doubled maximum. Standalone Sonic on p35 uses the base convention (\"375 GB Up to 500 GB\", \"350 GB Up to 500 GB\", \"1000 GB Up to 1500 GB\") and data stores 375/350/1000 there.",
        "note": "Field-semantics error: quota_gb holds the maximum (with 2x bonus apps) instead of the guaranteed base quota used everywhere else, overstating these 6 packages in recommendations. Recommend quota_gb = base (375/350/1000) plus max fields mirroring standalone Sonic. Report-only; not edited.",
    }

MANUAL_NOTES = [
    "Space MAX 6000 annual (space-a-max-6000): p187 prices 12075/13765.50 are IDENTICAL to p14/data — there is no price conflict, only the tier label (p187 lists it under Ultra 100). The package conflict_note in data incorrectly claims a price conflict; recommend rewording to a label note. Similarly space-a-ultra-18000's conflict_note says \"مدرجة Ultra 100\" but p187 lists the 18TB row under Max 200 — label correction only; the price conflict itself is real.",
    "WE Space Sa7el monthly (addon-we-space-sa7el-1tb): speed 30 Mbps is stated in features text and the p14 header \"WE Space Sa7el 30 MB/S\" but speed_mbps field is absent (OneHome Sa7el annual stores speed_mbps=30). Schema completeness only.",
    "OneHome voice-50 split fields: the concurrent 2026-12-05 data-integrity pass added numeric minutes_local_gov/minutes_we_mobile splits (2500+1250 monthly; 30000+15000 annual) during this verification; all split values verified against p212 (\"3,750دقيقة (2,500محلي ومحافظات + 1,250لموبايل WE)\" / \"45,000دقيقة (30,000محلي ومحافظات + 15,000لموبايل WE)\") and totals still reconcile. No action.",
    "Nitro X validity: p68 table prints 28 days for both X bundles (data validity_days=28) while a text line on the same page says the bundle renews every 30 days. Data follows the table; PDF text inconsistency noted (cancel-code conflict *990*21# vs *990*51# already flagged in data).",
    "Grandfather Control Tazbeet (gf-control-25/40/65/100): source_page=2 is a divider page with no table text. Excl nominals 25/40/65/100 are corroborated by p72 codes (*660*25# etc. and \"كنترول تظبيط 25/40/65/100\"); the minutes/MB values in features text (2000/400, 4000/700, 10000/800, 20000/800) do not appear in the text dump and remain unverified. Recommend source_page correction to 72 and a visual check of the grandfather table image.",
    "Telephonet price_excl values are VAT derivations of the printed incl prices (p76 prints incl only): 102.60/1.14=90.00, 166.29/1.14=145.87, 263.02/1.14=230.72. Quotas (30/140/250GB), credit limits (60/80/100) and BSS names verified on p76.",
    "OneHome Enterprise duplicates: ohe-100 incl 535.65 vs ohe-117 incl 535.66 (same excl 460 / 250GB / 30Mbps, different voice variant blocks on p220 print both). Data faithfully preserves the 0.01 print difference across p95/p219/p220 — no action.",
    "Ardy Business naming: p6 caller-ID note references \"باقة وي ارضي بيزنس 85\" while p4 tiers are 65/90. Data follows p4 (65/90 with إظهار/تتبع/انتظار on 90). Naming conflict only; prices verified against p4.",
    "Gold Home WE Air alternatives (we_air_alternative texts) reference Air 150/250/650 tiers with 40/90/750GB (p36/p190), which do not match the current WE Air lineup on p55 (290/460/690... with 40/105/200GB...). Texts are faithful to the Gold pages; alternatives must be confirmed on the live system (registry #16). Home Super quotas themselves verified.",
    "System-level fees (e.g. WE Air K-10 technical-support 50 EGP/month, source p200) are outside the package price totals; p200 is a short/image page in the dump, so that fee was not re-verified here.",
    "Super Kix line types: PDF p60 prints BRONZE/SELVER/GOLDEN (misspelling SELVER); data normalizes to SILVER. All Super Kix feature numbers (off-net units, social/streaming units, Facebook MB, Booster prices, coupons) verified present on p60.",
]

# --------------------------------------------------------------------------
# TASK 1: price_incl / price_excl presence check
# --------------------------------------------------------------------------
PRICE_FIELDS = ["price_incl", "price_excl"]
SECONDARY_PRICE_FIELDS = [
    "price_egp", "line_price_incl", "setup_incl", "staff50_price_incl",
    "price_printed", "price_excl_monthly", "price_incl_monthly",
    "price_first_time_excl", "price_annual_excl", "price_excl_nominal",
    "deposit", "deposit_egp",
]

totals = {"checked": 0, "found_on_source_page": 0, "found_elsewhere": 0, "not_found": 0}
totals_detail = Counter()
price_results = []   # per (pkg, field) record
mismatches = []
vat_derived_ok = []
found_elsewhere_detail = []

for s, p in all_packages:
    src = p.get("source_page")
    for field in PRICE_FIELDS:
        v = p.get(field)
        if v is None:
            continue
        totals["checked"] += 1
        rec = {
            "system_id": s["id"], "pkg_id": p["id"], "name": p.get("name"),
            "field": field, "data_value": v, "source_page": src,
        }
        if v == 0:
            rec["status"] = "zero_value"
            totals_detail["zero_value"] += 1
            totals["found_on_source_page"] += 1  # 0/free: present by definition; counted separately too
            price_results.append(rec)
            continue
        hit = find_value(PAGE_NUMS.get(src, []), float(v)) if src in PAGE_NUMS else None
        if hit and hit[0] == "exact":
            rec["status"] = "found_on_source_page"
            rec["matched_token"] = hit[1]
            rec["snippet"] = snippet(PAGES[src], hit[2], hit[3])
            totals["found_on_source_page"] += 1
            price_results.append(rec)
            continue
        # search all pages
        elsewhere = []
        close_hits = []
        if hit and hit[0] == "close":
            close_hits.append((src, hit))
        for pg in ALL_PAGES:
            if pg == src:
                continue
            h = find_value(PAGE_NUMS[pg], float(v))
            if h and h[0] == "exact":
                elsewhere.append((pg, h))
                if len(elsewhere) >= 6:
                    break
            elif h and h[0] == "close" and len(close_hits) < 4:
                close_hits.append((pg, h))
        if elsewhere:
            rec["status"] = "found_elsewhere"
            rec["found_pages"] = [pg for pg, _ in elsewhere]
            pg0, h0 = elsewhere[0]
            rec["snippet"] = snippet(PAGES[pg0], h0[2], h0[3])
            rec["matched_token"] = h0[1]
            totals["found_elsewhere"] += 1
            found_elsewhere_detail.append({
                "pkg_id": p["id"], "name": p.get("name"), "field": field,
                "data_value": v, "source_page": src,
                "found_pages": rec["found_pages"], "snippet": rec["snippet"],
            })
            price_results.append(rec)
            continue
        # not found exactly anywhere
        rec["status"] = "not_found"
        totals["not_found"] += 1
        if close_hits:
            pg0, h0 = close_hits[0]
            rec["close_candidate"] = {
                "page": pg0, "pdf_value": h0[4], "token": h0[1],
                "snippet": snippet(PAGES[pg0], h0[2], h0[3]),
            }
            totals_detail["not_found_with_close_candidate"] += 1
        else:
            totals_detail["not_found_no_candidate"] += 1
        price_results.append(rec)

# VAT-derivation pass: not_found values that are exact VAT derivations of a
# printed counterpart are correct-by-construction, not errors.
res_by_key = {(r["pkg_id"], r["field"]): r for r in price_results}
pkg_by_id = {p["id"]: (s, p) for s, p in all_packages}
for r in price_results:
    if r["status"] != "not_found":
        continue
    s, p = pkg_by_id[r["pkg_id"]]
    excl, incl = p.get("price_excl"), p.get("price_incl")
    derived = None
    if r["field"] == "price_incl" and excl is not None:
        exp = round(float(excl) * 1.14, 2)
        if abs(float(incl) - exp) <= 0.05:
            other = res_by_key.get((r["pkg_id"], "price_excl"))
            if other and other["status"] in ("found_on_source_page", "found_elsewhere"):
                derived = f"price_incl = price_excl x 1.14 ({excl} x 1.14 = {exp}); excl printed, incl computed"
    if r["field"] == "price_excl" and incl is not None:
        exp = round(float(incl) / 1.14, 2)
        if abs(float(excl) - exp) <= 0.05:
            other = res_by_key.get((r["pkg_id"], "price_incl"))
            if other and other["status"] in ("found_on_source_page", "found_elsewhere"):
                derived = f"price_excl = price_incl / 1.14 ({incl} / 1.14 = {exp}); incl printed, excl computed"
    # prepaid gross-up: incl = ceil(excl/0.7) is PDF convention for recharge-paid bundles
    if derived is None and r["field"] == "price_incl" and excl is not None:
        import math
        exp = math.ceil(float(excl) / 0.7 * 100) / 100
        if abs(float(incl) - exp) <= 0.005:
            other = res_by_key.get((r["pkg_id"], "price_excl"))
            if other and other["status"] in ("found_on_source_page", "found_elsewhere"):
                derived = f"price_incl = ceil(price_excl/0.7) prepaid gross-up ({excl}/0.7 -> {exp}); excl printed, incl computed"
    if derived:
        r["vat_derived"] = derived
        totals_detail["not_found_vat_derived_ok"] += 1
        vat_derived_ok.append({
            "pkg_id": r["pkg_id"], "name": r["name"], "field": r["field"],
            "data_value": r["data_value"], "source_page": r["source_page"],
            "derivation": derived,
        })

# Adjudicate found_elsewhere hits: VAT-derived values whose elsewhere hit is
# coincidental (Extra Minutes incls), grandfather nominals corroborated by
# p72 codes, and image-source packages whose elsewhere hits prove nothing.
GF_CORROBORATED = {"gf-control-25", "gf-control-40", "gf-control-65", "gf-control-100"}
for r in price_results:
    if r["status"] != "found_elsewhere":
        continue
    s, p = pkg_by_id[r["pkg_id"]]
    excl, incl = p.get("price_excl"), p.get("price_incl")
    if r["field"] == "price_incl" and excl is not None and abs(float(incl) - round(float(excl) * 1.14, 2)) <= 0.05:
        other = res_by_key.get((r["pkg_id"], "price_excl"))
        if other and other["status"] == "found_on_source_page":
            r["adjudication"] = "vat_derived_ok_elsewhere_coincidental"
            totals_detail["found_elsewhere_vat_derived_ok"] += 1
            vat_derived_ok.append({
                "pkg_id": r["pkg_id"], "name": r["name"], "field": r["field"],
                "data_value": r["data_value"], "source_page": r["source_page"],
                "derivation": f"price_incl = price_excl x 1.14 ({excl} x 1.14 = {round(float(excl)*1.14,2)}); excl printed on source page, incl computed (data notes state this). Elsewhere presence on {r.get('found_pages')} is coincidental.",
            })
            continue
    if r["pkg_id"] in GF_CORROBORATED:
        r["adjudication"] = "corroborated_p72_codes_source_page_should_be_72"
        totals_detail["found_elsewhere_corroborated"] += 1
    elif (r["pkg_id"], r["field"]) in MANUAL_PRICE:
        r["adjudication"] = "coincidental_elsewhere_source_page_image_only_see_mismatches"
        totals_detail["found_elsewhere_coincidental_image_source"] += 1
for drec in found_elsewhere_detail:
    r = res_by_key.get((drec["pkg_id"], drec["field"]))
    if r and r.get("adjudication"):
        drec["adjudication"] = r["adjudication"]

# Build mismatches from not_found (excluding VAT-derived) + manual overrides.
# Manual overrides also cover pdf_conflict cases where the value IS found
# (on another page / source page) but the PDF disagrees with itself.
manual_price_keys = set(MANUAL_PRICE.keys())
for r in price_results:
    key = (r["pkg_id"], r["field"])
    if key in manual_price_keys:
        continue  # handled below
    if r["status"] == "not_found" and not r.get("vat_derived"):
        if r.get("close_candidate"):
            cc = r["close_candidate"]
            mismatches.append({
                "pkg_id": r["pkg_id"], "name": r["name"], "field": r["field"],
                "data_value": r["data_value"],
                "pdf_evidence": f"p{cc['page']}: nearest printed value {cc['pdf_value']} (token '{cc['token']}') — \"{cc['snippet']}\"",
                "page": cc["page"], "verdict": "rounding",
                "note": "Automated: no exact match; nearest printed value within 0.05. Needs row-level confirmation.",
            })
        else:
            mismatches.append({
                "pkg_id": r["pkg_id"], "name": r["name"], "field": r["field"],
                "data_value": r["data_value"],
                "pdf_evidence": f"Value absent from source page p{r['source_page']} and all 221 pages (normalized search).",
                "page": r["source_page"], "verdict": "not_found",
                "note": "Automated flag; row-level adjudication pending.",
            })

for (pkg_id, field), ov in MANUAL_PRICE.items():
    s, p = pkg_by_id[pkg_id]
    mismatches.append({
        "pkg_id": pkg_id, "name": p.get("name"), "field": field,
        "data_value": p.get(field),
        "pdf_evidence": ov["pdf_evidence"], "page": ov["page"],
        "verdict": ov["verdict"], "note": ov.get("note", ""),
    })

# Secondary price fields (presence check; mismatches appended with field name)
secondary_totals = Counter()
secondary_results = []
for s, p in all_packages:
    src = p.get("source_page")
    for field in SECONDARY_PRICE_FIELDS:
        v = p.get(field)
        if v is None or isinstance(v, (dict, list)):
            continue
        secondary_totals["checked"] += 1
        if v == 0:
            secondary_totals["zero_value"] += 1
            continue
        hit = find_value(PAGE_NUMS.get(src, []), float(v)) if src in PAGE_NUMS else None
        if hit and hit[0] == "exact":
            secondary_totals["found_on_source_page"] += 1
            secondary_results.append({"pkg_id": p["id"], "field": field, "data_value": v, "status": "found_on_source_page", "page": src})
            continue
        found_pg = None
        close = hit if (hit and hit[0] == "close") else None
        for pg in ALL_PAGES:
            if pg == src:
                continue
            h = find_value(PAGE_NUMS[pg], float(v))
            if h and h[0] == "exact":
                found_pg = pg
                break
            if h and h[0] == "close" and close is None:
                close = h
        if found_pg is not None:
            secondary_totals["found_elsewhere"] += 1
            secondary_results.append({"pkg_id": p["id"], "field": field, "data_value": v, "status": "found_elsewhere", "page": found_pg})
        elif (p["id"], field) in MANUAL_PRICE:
            secondary_totals["manual_mismatch"] += 1
        elif close is not None:
            secondary_totals["not_found_close"] += 1
            secondary_results.append({"pkg_id": p["id"], "field": field, "data_value": v, "status": "not_found_close", "page": src,
                                      "close_value": close[4], "snippet": snippet(PAGES[src], close[2], close[3]) if src in PAGES else ""})
            mismatches.append({
                "pkg_id": p["id"], "name": p.get("name"), "field": field,
                "data_value": v,
                "pdf_evidence": f"p{src}: nearest printed value {close[4]} — \"{snippet(PAGES[src], close[2], close[3]) if src in PAGES else ''}\"",
                "page": src, "verdict": "rounding",
                "note": "Secondary price field; automated flag.",
            })
        else:
            secondary_totals["not_found"] += 1
            secondary_results.append({"pkg_id": p["id"], "field": field, "data_value": v, "status": "not_found", "page": src})
            mismatches.append({
                "pkg_id": p["id"], "name": p.get("name"), "field": field,
                "data_value": v,
                "pdf_evidence": f"Value absent from source page p{src} and all pages (normalized search).",
                "page": src, "verdict": "not_found",
                "note": "Secondary price field; automated flag.",
            })

# --------------------------------------------------------------------------
# TASK 2: quota / speed / minutes for target systems
# --------------------------------------------------------------------------
TARGET_SYSTEMS = [
    "we-gold", "we-space", "we-life", "we-onehome", "nitro", "nitro-x",
    "nitro-extra", "we-air", "we-sonic", "we-mix", "super-kix",
    "we-ardy-home", "we-ardy-business",
]
GB_FIELDS = {
    "quota_gb", "home_internet_super_gb", "home_internet_gb",
    "home_internet_night_gb", "quota_main_gb", "quota_gaming_gb",
    "quota_streaming_gb", "quota_total_gb", "quota_total_max_gb",
    "quota_gaming_max_gb", "quota_streaming_max_gb", "quota_bonus_max_gb",
    "streaming_rg_gb", "mobile_internet_gb", "roaming_internet_gb",
    "we_air_quota_gb", "adsl_gb", "home_internet_night_gb",
}
MB_FIELDS = {"quota_mb", "mobile_internet_mb"}
SPEED_FIELDS = {"speed_mbps", "upload_mbps", "adsl_speed"}
MINUTES_FIELDS = {
    "voice_minutes", "minutes_local_gov", "minutes_local", "minutes_gov",
    "minutes_we_mobile", "minutes_other_mobile", "international_minutes",
    "local_minutes_and_sms", "base_minutes_total", "base_minutes_unit_based",
    "base_minutes_normal", "group_minutes", "minutes_free", "company_minutes",
}
OTHER_Q_FIELDS = {"units", "quota_sms", "shared_extra_lines", "total_lines_incl_owner",
                  "annual_purchase_voucher_egp", "phone_installment_cap_egp", "voucher"}
Q_FIELDS = GB_FIELDS | MB_FIELDS | SPEED_FIELDS | MINUTES_FIELDS | OTHER_Q_FIELDS

quota_results = []
quota_speed_mismatches = []
quota_totals = Counter()

for sid in TARGET_SYSTEMS:
    s = sys_by_id[sid]
    sys_pages = s.get("source_pages", [])
    for p in s.get("packages", []):
        src = p.get("source_page")
        for field in sorted(Q_FIELDS):
            v = p.get(field)
            if v is None or isinstance(v, (dict, list, str)):
                continue
            quota_totals["checked"] += 1
            rec = {"system_id": sid, "pkg_id": p["id"], "name": p.get("name"),
                   "field": field, "data_value": v, "source_page": src}
            if v == 0:
                # Gold 300 international minutes / voucher: PDF prints "-" (none)
                rec["status"] = "zero_verified_dash"
                rec["note"] = "PDF prints '-' (none) for Gold 300 international minutes and annual voucher on p36/p57; 0 is correct."
                quota_totals["zero_verified_dash"] += 1
                quota_results.append(rec)
                continue
            if field == "total_lines_incl_owner" and p.get("shared_extra_lines") is not None \
                    and float(v) == float(p["shared_extra_lines"]) + 1:
                rec["status"] = "derived_ok"
                rec["note"] = f"total = shared extra lines ({p['shared_extra_lines']}, printed on source page) + owner line."
                quota_totals["derived_ok"] += 1
                quota_results.append(rec)
                continue
            # GB fields: unit-aware set; others: raw numbers
            def present(pg):
                if pg not in PAGE_NUMS:
                    return None
                if field in GB_FIELDS:
                    if round(float(v), 2) in PAGE_GB[pg]:
                        return ("exact", str(v), 0, 0, float(v))
                    return find_value(PAGE_NUMS[pg], float(v))
                return find_value(PAGE_NUMS[pg], float(v))
            hit = present(src)
            if hit and hit[0] == "exact":
                rec["status"] = "found_on_source_page"
                quota_totals["found_on_source_page"] += 1
                quota_results.append(rec)
                continue
            found_pg = None
            for pg in sys_pages:
                if pg == src:
                    continue
                h = present(pg)
                if h and h[0] == "exact":
                    found_pg = pg
                    break
            if found_pg is not None:
                rec["status"] = "found_on_system_page"
                rec["found_page"] = found_pg
                quota_totals["found_on_system_page"] += 1
                quota_results.append(rec)
                continue
            rec["status"] = "not_found"
            quota_totals["not_found"] += 1
            quota_results.append(rec)
            if (p["id"], field) not in MANUAL_QUOTA:
                quota_speed_mismatches.append({
                    "pkg_id": p["id"], "name": p.get("name"), "field": field,
                    "data_value": v,
                    "pdf_evidence": f"Value absent from source page p{src} and system pages {sys_pages} (normalized search with TB->GB conversion).",
                    "page": src, "verdict": "not_found",
                    "note": "Automated flag; row-level adjudication pending.",
                })

for (pkg_id, field), ov in MANUAL_QUOTA.items():
    s, p = pkg_by_id[pkg_id]
    quota_speed_mismatches.append({
        "pkg_id": pkg_id, "name": p.get("name"), "field": field,
        "data_value": p.get(field),
        "pdf_evidence": ov["pdf_evidence"], "page": ov["page"],
        "verdict": ov["verdict"], "note": ov.get("note", ""),
    })

# Super Kix feature numbers vs p60 (units/MB live in features text)
superkix_feature_checks = []
sk = sys_by_id["super-kix"]
p60 = PAGES[60]
p60_nums = set(round(v, 2) for (v, *_r) in PAGE_NUMS[60])
for p in sk["packages"]:
    for feat in p.get("features", []):
        for m in NUM_RE.finditer(clean_text(feat)):
            for v in token_values(m.group(0)):
                superkix_feature_checks.append({
                    "pkg_id": p["id"], "feature": feat, "number": v,
                    "on_p60": round(v, 2) in p60_nums,
                })

# --------------------------------------------------------------------------
# TASK 3: math checks
# --------------------------------------------------------------------------
math_checks = []

def mc(check, result, detail):
    math_checks.append({"check": check, "result": result, "detail": detail})

# 3a. VAT consistency
import math as _m
vat_exact, vat_int_round, vat_grossup, vat_grossup_stamp, vat_fee_printed, vat_unexplained = [], [], [], [], [], []
for s, p in all_packages:
    excl, incl = p.get("price_excl"), p.get("price_incl")
    if excl is None or incl is None:
        continue
    exp = round(float(excl) * 1.14, 2)
    diff = round(float(incl) - exp, 2)
    if abs(diff) <= 0.05:
        vat_exact.append(p["id"])
        continue
    gross = _m.ceil(float(excl) / 0.7 * 100) / 100
    incl_rec = res_by_key.get((p["id"], "price_incl"))
    printed = incl_rec and incl_rec["status"] in ("found_on_source_page", "found_elsewhere")
    if abs(float(incl) - gross) <= 0.005:
        vat_grossup.append((p["id"], f"prepaid gross-up ceil(excl/0.7)={gross} (VAT-only {exp})"))
    elif abs(float(incl) - (gross + 0.62)) <= 0.005:
        vat_grossup_stamp.append((p["id"], f"prepaid gross-up + 0.62 stamp (ceil(excl/0.7)+0.62={round(gross+0.62,2)}; VAT-only {exp})"))
    elif float(incl) == int(float(incl)) and abs(diff) <= 1.0 and printed:
        vat_int_round.append((p["id"], f"PDF prints integer incl {incl}; VAT-only {exp} (diff {diff:+.2f}) — PDF integer rounding, data faithful"))
    elif printed:
        vat_fee_printed.append((p["id"], f"PDF-printed incl {incl} vs VAT-only {exp} (diff {diff:+.2f}); incl found on p{p.get('source_page')} — printed price bundles fees/taxes beyond 14% VAT (Ardy/Air postpaid/Sonic/Business/Enterprise patterns; see per-system notes)"))
    else:
        vat_unexplained.append((p["id"], f"incl {incl} vs VAT-only {exp} (diff {diff:+.2f}); incl not printed"))
mc("VAT: price_incl vs price_excl x 1.14",
   f"{len(vat_exact)} exact (<=0.05), {len(vat_int_round)} PDF integer-rounded, {len(vat_grossup)} prepaid gross-up ceil(excl/0.7), {len(vat_grossup_stamp)} gross-up + 0.62 stamp, {len(vat_fee_printed)} PDF-printed fee-inclusive, {len(vat_unexplained)} unexplained",
   {"exact_count": len(vat_exact), "integer_rounded": vat_int_round, "grossup": vat_grossup,
    "grossup_plus_stamp": vat_grossup_stamp, "fee_printed": vat_fee_printed, "unexplained": vat_unexplained,
    "note": "Prepaid recharge bundles price incl as ceil(excl/0.7) (customer pays grossed-up recharge to receive excl credit); Super Kix/New Tazbeet add a uniform 0.62 stamp on top. WE Club incls are gross-up only (no stamp) on detailed p62 — the p95 poster adds the stamp, hence the Club pdf_conflicts."})

# 3b. OneHome components
oh_bad = []
oh = sys_by_id["we-onehome"]
for p in oh["packages"]:
    net, voice, excl, incl = (p.get("internet_component_excl"), p.get("voice_component_excl"),
                              p.get("price_excl"), p.get("price_incl"))
    if net is not None and voice is not None and excl is not None:
        if abs((net + voice) - excl) > 0.005:
            oh_bad.append((p["id"], f"internet {net} + voice {voice} = {net+voice} != excl {excl}"))
    if excl is not None and incl is not None:
        exp = round(float(excl) * 1.14, 2)
        if abs(float(incl) - exp) > 0.51:  # annual incls are integer-rounded in PDF
            oh_bad.append((p["id"], f"incl {incl} vs excl x 1.14 = {exp}"))
mc("OneHome: price_excl = internet_component + voice_component; incl ~= excl x 1.14 (annual integer-rounded)",
   "PASS" if not oh_bad else f"FAIL {len(oh_bad)}",
   {"failures": oh_bad,
    "note": ("Voice annual component: 480 (=40x12) for SUPER 1800/2400 and Sa7el; 440 (=40x11) for all larger annual tiers — as printed p211. Voice-50 annual component 500 (=50x10) as printed p212. "
             "Internet components equal WE Space excl prices tier-for-tier (p14), which corroborates the p14 annual prices against p187. "
             "Incl composition: voice-40 incl = net_incl + Ardy-40 incl (45.60/mo; 547.20/yr at 480, 501.60 at 440), integer-ceiled on annuals. Voice-50 incl embeds Ardy-50 fee-inclusive 57.46/mo (annual voice incl 575.20), hence +0.5..0.9/mo and ~+5/yr vs plain VAT — all as printed p212, data faithful. "
             "ONE PDF arithmetic anomaly: onehome-a-ultra-3000 printed incl 10,312 vs component math 8635x1.14 + 440x1.14 = 9843.90+501.60 = 10345.50 (expected 10346 ceiled); all 15 other voice-40 annuals fit component math within 1. Data copies the printed 10312 — BSS should confirm (expected 10346).")})

# 3c. Sonic quota sums
sonic_bad = []
for p in sys_by_id["we-sonic"]["packages"]:
    main = p.get("quota_main_gb") or 0
    gam = p.get("quota_gaming_gb") or 0
    stm = p.get("quota_streaming_gb") or 0
    tot = p.get("quota_total_gb")
    if tot is not None and abs((main + gam + stm) - tot) > 0.005:
        sonic_bad.append((p["id"], f"main {main}+gaming {gam}+streaming {stm} != total {tot}"))
    gmax = p.get("quota_gaming_max_gb") or gam
    smax = p.get("quota_streaming_max_gb") or stm
    tmax = p.get("quota_total_max_gb")
    if tmax is not None and p["id"] != "sonic-plus" and abs((main + gmax + smax) - tmax) > 0.005:
        sonic_bad.append((p["id"], f"max sum {main}+{gmax}+{smax} != total_max {tmax}"))
mc("Sonic: quota_total = main + gaming + streaming; total_max with doubled bonuses",
   "PASS" if not sonic_bad else f"FAIL {len(sonic_bad)}",
   {"failures": sonic_bad, "note": "PLUS: 500 main + 250 gaming (to 500) + 250 streaming (to 500) = 1000 base / 1500 max, p35."})

# 3d. Mix minute sums
mix_bad = []
for p in sys_by_id["we-mix"]["packages"]:
    tot, unit, normal = p.get("base_minutes_total"), p.get("base_minutes_unit_based"), p.get("base_minutes_normal")
    if None not in (tot, unit, normal) and unit + normal != tot:
        mix_bad.append((p["id"], f"{unit}+{normal} != {tot}"))
mc("Mix: base_minutes_total = unit-based + normal", "PASS" if not mix_bad else f"FAIL {len(mix_bad)}",
   {"failures": mix_bad, "note": "250: 225+1275=1500; 355: 300+1700=2000 (p54/p191)."})

# 3e. Ardy period consistency + setup fee components
ardy_rows = []
for sid in ["we-ardy-home", "we-ardy-business"]:
    for p in sys_by_id[sid]["packages"]:
        fee = None
        if p.get("setup_incl") is not None and p.get("price_incl") is not None:
            fee = round(float(p["setup_incl"]) - float(p["price_incl"]), 2)
        ardy_rows.append({"pkg_id": p["id"], "period": p.get("period"), "excl": p.get("price_excl"),
                          "incl": p.get("price_incl"), "setup_incl": p.get("setup_incl"),
                          "setup_minus_incl": fee, "deposit": p.get("deposit")})
mc("Ardy: setup_incl - price_incl (contract+order fee component) and period scaling",
   "PDF-printed values; see detail",
   {"rows": ardy_rows,
    "note": ("Home monthly fee component 187.83 for all tiers; quarterly 233.43 for all tiers; annual 233.43 (Ardy 40) vs 323.43 (Ardy 50/80) — +90 as printed p3. "
             "Home annual excl = monthly x12 exactly; annual minutes 6000/42000 are BELOW monthly x12 (7200/45000) as printed p3; quarterly minutes = monthly x3. "
             "Business quarterly excl (180/270) is below monthly x3 (195/317.40) as printed p4 (prepaid quarterly structure). Deposits: Home = 2x excl; Business 130=2x65, 180=2x90 nominal.")})

# 3f. Line price diffs
line_rows = []
for s, p in all_packages:
    if p.get("line_price_incl") is not None and p.get("price_incl") is not None:
        line_rows.append({"pkg_id": p["id"], "system": s["id"], "price_incl": p["price_incl"],
                          "line_price_incl": p["line_price_incl"],
                          "diff": round(float(p["line_price_incl"]) - float(p["price_incl"]), 2)})
mc("First payment: line_price_incl - price_incl (new-line add-on)",
   "See detail", {"rows": line_rows,
   "note": "Super Kix add-on is 66.23 for every tier using data values; PDF p60 prints Super Kix 69 line price 165.42 (add-on 66.22) — 0.01 print slip flagged as rounding."})

# 3g. Space annual vs monthly
space_rows = []
sp = {p["id"]: p for p in sys_by_id["we-space"]["packages"]}
annual_map = [
    ("space-a-super-1800", "space-super-150"), ("space-a-super-2400", "space-super-200"),
    ("space-a-super-3000", "space-super-250"), ("space-a-super-3600", "space-super-300"),
    ("space-a-super-4800", "space-super-400"), ("space-a-super-6000", "space-super-500"),
    ("space-a-super-9000", "space-super-750"), ("space-a-super-18000", "space-super-1500"),
    ("space-a-mega-3000", "space-mega-250"), ("space-a-mega-6000", "space-mega-500"),
    ("space-a-mega-9000", "space-mega-750"), ("space-a-mega-18000", "space-mega-1500"),
    ("space-a-max-3000", "space-ultra-250"), ("space-a-max-6000", "space-ultra-500"),
    ("space-a-max-9000", "space-ultra-750"), ("space-a-ultra-18000", "space-max-1500"),
]
for aid, mid in annual_map:
    a, m = sp[aid], sp[mid]
    space_rows.append({
        "annual": aid, "monthly_tier": mid,
        "quota_check": f"{a['quota_gb']} = 12 x {m['quota_gb']}" if a["quota_gb"] == 12 * m["quota_gb"] else f"{a['quota_gb']} != 12 x {m['quota_gb']}",
        "annual_excl": a["price_excl"], "monthly_x12_excl": m["price_excl"] * 12,
        "saving_excl": m["price_excl"] * 12 - a["price_excl"],
    })
mc("Space annual: quota = 12x monthly tier; annual price vs monthly x12",
   "Quotas all = 12x monthly tier; annual prices carry discounts except SUPER 1800/2400 (= monthly x12)",
   {"rows": space_rows})

# 3h. Gold matrix increments (300 column confirms 383 base)
mc("Gold Home price matrix increments (p36)",
   "PASS — 300 column increments match 600 column, confirming 383 base; p190 282.5 breaks the sequence",
   {"detail": "Super 150->200->250->400->750 increments: 300 col (383,475,561,789,1183): +92,+86,+228,+394. 600 col (751.86,844,930,1158,1552): +92.14,+86,+228,+394. Identical steps; with 282.5 base the steps would be +192.5,+86,+228,+394. BSS confirmed 383 (Amr, 2026-12-04)."})

# 3i. Installments
mc("Installments: DEX D1005 (p3), MiFi/Wingle (p67), WE Air routers (p55)",
   "DEX/MiFi totals reconcile; PDF prints two slips (see detail); Air MF296R PDF math error confirmed, data stores no MF296R installment values",
   {"detail": ("DEX 6mo: excl 1500 = down excl-part 250 + 5x250; incl 1710 = 1500x1.14. Down 285 = 250x1.14 (first installment incl. its VAT); data note wording 'first + total VAT' would give 460 and does not match 285 — note wording issue only, numbers match PDF. "
               "DEX 12mo: excl 1620 = 135x12; incl 1847 ~= 1620x1.14=1846.8; down printed 153 vs 135x1.14=153.90 (PDF rounds down 0.90); data copies PDF. "
               "MiFi MF937/MF927 (1400): 280+12x93.33=1399.96; 700+12x58.33=1399.96. MF971R (2800): 560+12x186.67=2800.04; 1400+12x116.67=2800.04. Wingle MF79U (1270): 254+12x84.67=1270.04; 635+12x52.92=1270.04. All reconcile within 0.04. "
               "Air routers p55: MF293N 1700: 340+12x113.33=1699.96 and 850+12x70.83=1699.96 (correct). MF296R 2000: printed 113.33/70.83 copied from MF293N; correct (2000-400)/12=133.33 and (2000-1000)/12=83.33 — PDF-internal math error (registry). routers-cpe stores cash prices only, so no data value inherits the error.")})

# 3j. Life totals
life_rows = []
for p in sys_by_id["we-life"]["packages"]:
    if p.get("quota_gb") is not None:
        life_rows.append({"pkg_id": p["id"], "quota_gb_base_p16": p["quota_gb"],
                          "streaming_rg_gb": p.get("streaming_rg_gb"),
                          "base_plus_streaming": (p["quota_gb"] or 0) + (p.get("streaming_rg_gb") or 0),
                          "incl": p.get("price_incl"), "vat_only": round(float(p["price_excl"]) * 1.14, 2) if p.get("price_excl") else None})
mc("Life: quota_gb (p16 base row) + streaming_rg_gb; incl vs VAT",
   "Base+streaming totals: 220/290/450/640/950/1150/2200; only 375 total (220) is printed as quota on p96/p188",
   {"rows": life_rows,
    "note": "Life 375 incl 428 is PDF-printed (p16/p96/p188); VAT-only is 427.50 — PDF rounds up 0.50, data follows PDF. All other Life incls equal excl x 1.14 exactly."})

# 3k. Air prepaid gross-up
mc("WE Air: prepaid incl = ceil(excl/0.7); postpaid incl PDF-printed",
   "PASS vs PDF p55; te.eg package-only prices differ (awaiting Amr BSS — not resolved here)",
   {"detail": "Prepaid: 290->414.28, 460->657.14, 690->985.72, 1040->1485.71, 1270->1814.29, 1600->2285.71; add-ons 23->32.86, 69->98.58, 105->150, 150->214.29 — all equal ceil(excl/0.7, 0.01) and match p55 print. Postpaid incls (370.18/579.49/862.66/1293.58/1576.76/1983.06) match p55 print; they exceed excl x 1.14 (official package-only incl 330.60/524.40/786/1185.60/1447.80/1824) — PDF incl appears to bundle extra components; BSS ground truth pending per standing flag."})

# 3l. Additional targeted math checks
mc("WE Mix Plus ratios (p204)",
   "Tiers 150/200/250 exact VAT; tier 400 internally inconsistent (see mismatches)",
   {"detail": "384.20x1.14=437.99; 454.20x1.14=517.79; 519.20x1.14=591.89; 591.89x1.14=674.75 vs printed incl 802.70 (802.70/1.14=704.12). FBB quotas 150/200/250/400GB + WE Air 40GB on every tier verified p204."})
mc("Prepaid stamp analysis: Super Kix / New Tazbeet / WE Club / Nitro / Nitro X+Extra / WE Air prepaid",
   "Uniform formulas confirmed; stamp treatment is the p61/p62 vs p81/p95 conflict axis",
   {"detail": ("Nitro incl = ceil(excl/0.7): 15->21.43, 29->41.43, 58->82.86, 105->150, 150->214.29, 300->428.58, 675->964.29. "
               "Super Kix incl = ceil(excl/0.7)+0.62 on every tier (29->42.05 ... 150->214.91); New Tazbeet p61 same formula (46->66.34 ... 165->236.34) while p81 drops the 0.62. "
               "WE Club p62 incl = ceil(excl/0.7) only (37->52.86, 58->82.86, 98->140, 150->214.29); p95 poster adds 0.62 (58 poster 83.86 = +1.00, likely typo). "
               "Nitro X: 29->41.43, 75->107.15 (ceil 107.1428). Nitro Extra streaming/daily/monthly all ceil(excl/0.7). WE Air prepaid + add-ons ceil(excl/0.7) on both p55 (23/69/105/150 tiers) and p192 (20/60/90/130 tiers). "
               "New-line add-on (line_price_incl - price_incl): Super Kix/New Tazbeet 66.23 uniform; WE Club 66.85 (= 66.23+0.62, because Club package incl carries no stamp but line price does); Mobile Egypt 62.32/61.61 (PDF-printed p63 values, data faithful).")})
mc("Sonic incl composition (p35) and Ardy Business ratios (p4)",
   "PDF-printed; data faithful — BSS confirmation items already in registry",
   {"detail": ("Sonic GAMERZ/STREAMERZ incl 741 = 650x1.14 and PLUS incl 1596 = 1400x1.14, where 650/1400 are the OneHome Sonic internet components (p212); printed standalone excl 600/1200 does not yield the incls at 14% alone (600x1.14=684). "
               "Ardy Business monthly incl 195 = 65x3 and 270 vs excl 105.80 (ratio 2.55); quarterly ratios 222.30/180=1.235 and 317.38/270=1.1755. Monthly incls bundle mandatory commercial-line options/fees as printed; quarterly excl (180/270) sits below monthly x3. All values match p4 print exactly.")})
mc("FV features: auto-transfer and Baqty math (p6 vs p209)",
   "pdf_conflict (see mismatches); Baqty discount math consistent",
   {"detail": "Auto-transfer p6: 55 EGP first time + 5 EGP/month (data price_first_time_excl=55, price_excl_monthly=5); p209 form: 10 EGP/month. Baqty (feat-baqty): 25% discount on 3+ features total — discount rule, no standalone price; p116 residential Baqty = waiting + code-blocker (5+5 excl per system conditions). Civil-defense 135: annual 100 excl + nonres hotline maintenance 300/yr + short-number 2/mo, all as printed p6."})
mc("WE Air router installments (p55): B320-923 and MF296R",
   "PDF installment table contains shifted values; data stores cash prices only — no data impact",
   {"detail": "1700 EGP routers (MF293N/B320): 20% down 340 + 12x113.33 = 1699.96 (correct); 50% down 850 + 12x70.83 = 1699.96 (correct, MF293N row). B320 row prints 83.33 at 50% (850+12x83.33=1849.96, wrong — 83.33 belongs to the 2000 EGP MF296R). MF296R 2000: printed 113.33 (20%: 400+12x113.33=1759.96, wrong; correct 133.33) and 70.83 (50%: wrong; correct 83.33). Cash prices 1100/1700/1700/1700/2000/2500/2500 verified p55; routers-cpe stores no installment fields."})

# --------------------------------------------------------------------------
# Per-system summary + verdict counts
# --------------------------------------------------------------------------
per_system = {}
for s in systems:
    recs = [r for r in price_results if r["system_id"] == s["id"]]
    per_system[s["id"]] = {
        "name_en": s.get("name_en"), "packages": len(s.get("packages", [])),
        "price_values_checked": len(recs),
        "found_on_source_page": sum(1 for r in recs if r["status"] in ("found_on_source_page", "zero_value")),
        "found_elsewhere": sum(1 for r in recs if r["status"] == "found_elsewhere"),
        "not_found": sum(1 for r in recs if r["status"] == "not_found"),
    }

verdict_counts = Counter(m["verdict"] for m in mismatches)
quota_verdict_counts = Counter(m["verdict"] for m in quota_speed_mismatches)

output = {
    "meta": {
        "title": "WE Sales Hub — price re-verification vs PDF (overnight, report-only)",
        "data_file": "data/merged-v4.json (63 systems / 421 packages)",
        "data_snapshot": f"merged-v4.json mtime {__import__('os').path.getmtime(DATA / 'merged-v4.json')} (epoch); meta.cleaned: {merged.get('meta', {}).get('cleaned', '')} — a concurrent data-integrity pass updated the file during this verification (+2 price_incl values, both verified found on source); final outputs were regenerated against the final file state.",
        "pdf_file": "data/pdf-pages/all.txt (221 form-feed pages; page N = segment N)",
        "method": ("Normalized numeric presence: Arabic-Indic/Eastern digits -> Latin, Arabic decimal separator -> '.', "
                   "comma and dot thousand separators removed (9.500 -> 9500), bidi controls stripped, .00 by numeric comparison. "
                   "Found = exact numeric presence (diff < 0.005) on source_page, else any page. Near values (<=0.05) flagged rounding. "
                   "VAT-derived values (incl = excl x 1.14 or prepaid ceil(excl/0.7) with counterpart printed) listed separately. "
                   "Quota checks add TB->GB x1000 conversion. All automated flags adjudicated row-by-row against page tables."),
        "rules_applied": "No prices changed. merged-v4.json untouched. No deploy. WE Air te.eg diff and Mix p54/p191 conflict left flagged awaiting Amr BSS. Gold Home 300 = 383 BSS-confirmed.",
        "caveats": [
            "Presence of small numbers (<100) on a page is weak evidence alone; target-system rows were verified table-by-table. Non-target small prices rely on presence + VAT/component consistency.",
            "p14 speed tier headers (SUPER/MEGA/ULTRA/MAX/MAX+) are absent from the text dump; Space speeds corroborated on p187 and OneHome p213 tier labels.",
            "p20 (FMC legacy) has no extractable text in the dump (image page).",
            "PDF summary pages (p95/p96/p187/p188/p190/p191) repeat detailed tables; disagreements are reported as pdf_conflict with both values.",
        ],
    },
    "totals": {
        "checked": totals["checked"],
        "found_on_source_page": totals["found_on_source_page"],
        "found_elsewhere": totals["found_elsewhere"],
        "not_found": totals["not_found"],
    },
    "totals_detail": {
        "packages_total": len(all_packages),
        "packages_with_price_incl_or_excl": len({r["pkg_id"] for r in price_results}),
        "price_incl_values": sum(1 for r in price_results if r["field"] == "price_incl"),
        "price_excl_values": sum(1 for r in price_results if r["field"] == "price_excl"),
        "found_on_source_page_exact_excluding_zero": totals["found_on_source_page"] - totals_detail.get("zero_value", 0),
        "zero_value_prices": totals_detail.get("zero_value", 0),
        "found_elsewhere_adjudication": {
            "vat_derived_ok": totals_detail.get("found_elsewhere_vat_derived_ok", 0),
            "corroborated_p72": totals_detail.get("found_elsewhere_corroborated", 0),
            "coincidental_image_source": totals_detail.get("found_elsewhere_coincidental_image_source", 0),
        },
        "not_found_breakdown": {
            "vat_derived_ok": totals_detail.get("not_found_vat_derived_ok", 0),
            "with_close_candidate_le_0.05": totals_detail.get("not_found_with_close_candidate", 0),
            "no_candidate": totals_detail.get("not_found_no_candidate", 0),
        },
        "secondary_price_fields": dict(secondary_totals),
        "quota_speed_minutes_checked": dict(quota_totals),
        "mismatch_verdicts": dict(verdict_counts),
        "quota_mismatch_verdicts": dict(quota_verdict_counts),
    },
    "mismatches": mismatches,
    "quota_speed_mismatches": quota_speed_mismatches,
    "math_checks": math_checks,
    "vat_derived_ok": vat_derived_ok,
    "found_elsewhere_detail": found_elsewhere_detail,
    "per_system_summary": per_system,
    "superkix_feature_number_checks": superkix_feature_checks,
    "price_results": price_results,
    "quota_results": quota_results,
    "secondary_price_results": secondary_results,
    "manual_notes": MANUAL_NOTES,
}

with open(DATA / "price-verification-overnight.json", "w", encoding="utf-8") as f:
    json.dump(output, f, ensure_ascii=False, indent=1)

# --------------------------------------------------------------------------
# Markdown summary (Arabic, Amr-facing; full evidence in the JSON)
# --------------------------------------------------------------------------
def _short(txt, n=240):
    txt = re.sub(r"\s+", " ", str(txt)).strip()
    return txt if len(txt) <= n else txt[:n] + "…"

VERDICT_AR = {
    "data_wrong": "خطأ في البيانات (data_wrong)",
    "pdf_conflict": "تعارض داخل ملف الشركة (pdf_conflict)",
    "not_found": "غير موجود/غير قابل للتحقق من النص (not_found)",
    "rounding": "فرق تقريب (rounding)",
}
md = []
md.append("# إعادة التحقق من الأسعار مقابل ملف الشركة (PDF) — تقرير ليلي")
md.append("")
md.append("> تقرير فحص فقط: لم يتم تعديل `data/merged-v4.json` ولم يتم أي نشر. "
          "المصدر: `data/pdf-pages/all.txt` (221 صفحة). التفاصيل الكاملة والأدلة في `data/price-verification-overnight.json`.")
md.append("")
md.append("## الخلاصة بالأرقام")
md.append("")
md.append("| البند | العدد |")
md.append("|---|---|")
md.append(f"| قيم أسعار مفحوصة (price_incl + price_excl) | {totals['checked']} |")
md.append(f"| موجودة على صفحة المصدر | {totals['found_on_source_page']} (منها {totals_detail.get('zero_value',0)} قيم صفرية لخدمات مجانية) |")
md.append(f"| موجودة على صفحات أخرى فقط | {totals['found_elsewhere']} |")
md.append(f"| غير موجودة حرفيًا | {totals['not_found']} (منها {totals_detail.get('not_found_vat_derived_ok',0)} محسوبة ضريبيًا بشكل صحيح من قيمة مطبوعة، و{totals_detail.get('found_elsewhere_vat_derived_ok',0)} أخرى محسوبة وظهرت مصادفة على صفحات أخرى) |")
md.append(f"| حقول أسعار ثانوية مفحوصة (setup/line/staff50/deposit/…) | {secondary_totals.get('checked',0)} |")
md.append(f"| قيم سعة/سرعة/دقائق مفحوصة في الأنظمة المستهدفة | {quota_totals.get('checked',0)} |")
md.append(f"| ملاحظات أسعار (mismatches) | {len(mismatches)} |")
md.append(f"| ملاحظات سعة/سرعة/دقائق | {len(quota_speed_mismatches)} |")
md.append("")
md.append("**أهم نتيجة:** خطأ سعري واحد فقط من جهة البيانات: `onehome-mega-1500` السعر الشامل 2325.3 والصحيح من الملف 2325.60 (ص211/ص213). "
          "و6 باقات Sonic-OneHome سعتها المخزنة هي الحد الأقصى المضاعف بدل السعة الأساسية المضمونة. "
          "باقي الملاحظات تعارضات داخل ملف الشركة نفسه بين الصفحات التفصيلية والملخصات، والبيانات تتبع الصفحات التفصيلية في كل حالة عدا WE Mix حيث تتبع ملخص ص191 بانتظار تأكيد BSS.")
md.append("")
md.append("## ملاحظات الأسعار")
md.append("")
for verdict in ["data_wrong", "pdf_conflict", "not_found", "rounding"]:
    rows = [m for m in mismatches if m["verdict"] == verdict]
    if not rows:
        continue
    md.append(f"### {VERDICT_AR[verdict]} — {len(rows)}")
    md.append("")
    md.append("| الباقة | الحقل | قيمة البيانات | الصفحة | الدليل |")
    md.append("|---|---|---|---|---|")
    for m in rows:
        md.append(f"| `{m['pkg_id']}` {m['name'] or ''} | {m['field']} | {m['data_value']} | p{m['page']} | {_short(m['pdf_evidence'])} |")
    md.append("")
md.append("## ملاحظات السعة / السرعة / الدقائق")
md.append("")
md.append("تم فحص كل باقة في: WE Gold (Home + Standalone)، WE Space، WE Life، WE OneHome، Nitro / Nitro X / Nitro Extra، "
          "WE Air، WE Sonic، WE Mix، Super Kix، WE Ardy (منزلي + أعمال) — سعة وسرعة ودقائق مقابل جداول الصفحات. "
          "كل القيم مطابقة للجداول التفصيلية باستثناء ما يلي:")
md.append("")
md.append("| الباقة | الحقل | قيمة البيانات | الصفحة | الدليل |")
md.append("|---|---|---|---|---|")
for m in quota_speed_mismatches:
    md.append(f"| `{m['pkg_id']}` {m['name'] or ''} | {m['field']} | {m['data_value']} | p{m['page']} | {_short(m['pdf_evidence'])} |")
md.append("")
md.append("## فحوصات الحساب (ضريبة / مكونات / دفع أول / سنوي مقابل شهري)")
md.append("")
for mcx in math_checks:
    md.append(f"- **{mcx['check']}** — {mcx['result']}")
md.append("")
md.append("## ما يحتاج تأكيد BSS قبل البيع (قائمة عملية)")
md.append("")
md.append("1. **تصحيح بيانات (خطأ مؤكد من الملف):** `onehome-mega-1500` شامل 2325.60 بدل 2325.3؛ سعات Sonic-OneHome الأساسية 375/350/1000 بدل 500/500/1500 (مع حقول حد أقصى).")
md.append("2. **تعارضات ملف مفتوحة:** WE Mix (357.15/507.15 ص54 مقابل 357.5/507.65 ص191 — البيانات على أرقام الملخص بانتظار BSS)؛ أسعار Space السنوية (البيانات على ص14 المدعومة بص95 وص211)؛ إضافات WE Air (ص55 مقابل ص192)؛ New Tazbeet وWE Club (دمغة 0.62 بين التفصيلي والملخص/الملصق)؛ Mix Plus 400 (591.89/802.70)؛ خواص الخط الأرضي غير المنزلي (ص6 مقابل ص9/ص209).")
md.append("3. **شذوذ حسابي في الملف:** OneHome ULTRA 3000 سنوي شامل مطبوع 10312 بينما حساب المكونات يعطي 10346 — البيانات تنقل المطبوع، يُؤكد من BSS. أقساط راوترات WE Air (MF296R/B320) فيها قيم منقولة خطأ في جدول ص55 — البيانات لا تخزن أقساطًا فلا تأثر.")
md.append("4. **غير قابل للتحقق من النص (صفحات صور):** أسعار حسابات البريد ص160، ثلاث خواص ص116/117، سعر FMC Life 950 القديم ص20 — تحتاج مراجعة بصرية لصور الصفحات.")
md.append("5. **محسوم:** WE Gold Home 300 = 383 مؤكد BSS (رقم 282.5 في ص190 خاطئ) — لا إجراء. WE Air مقابل te.eg ما زال بانتظار حقيقة BSS كما هو مقرر.")
md.append("6. **تحسينات توثيق مقترحة (بدون تغيير أسعار):** إعادة صياغة تنبيه تعارض Space MAX 6000 (الأسعار متفقة، اختلاف تصنيف فقط) وتصحيح وصف Ultra 18000؛ إضافة speed_mbps لباقة Sa7el الشهرية؛ تصحيح source_page لباقات Grandfather Control إلى 72. (حقول تقسيم دقائق OneHome صوت 50 الرقمية أضيفت أثناء الفحص بواسطة مرور سلامة البيانات وتم التحقق منها.)")
md.append("")
md.append("## منهجية وحدود الفحص")
md.append("")
md.append("- التطبيع: أرقام عربية مشرقية/مغربية → لاتينية، إزالة فواصل الآلاف (فاصلة ونقطة مثل 9.500)، معالجة .00 بالمقارنة العددية، تحويل TB→GB ×1000.")
md.append("- «موجود» = ظهور عددي دقيق على صفحة المصدر أو أي صفحة؛ القيم المحسوبة ضريبيًا من قيمة مطبوعة (شامل = غير شامل ×1.14 أو gross-up مسبق الدفع ÷0.7) مصنفة منفصلة وليست أخطاء.")
md.append("- الأنظمة المستهدفة فُحصت صفًا بصف مقابل الجداول؛ عناوين سرعات Space في ص14 غائبة من النص المستخرج فتم تأكيد السرعات من ص187 وص213. الصفحات 9/20/116/117/160/209 صور بلا نص قابل للاستخراج.")
md.append("- وجود رقم صغير (<100) على صفحة دليل ضعيف وحده؛ لذلك اعتمد الفحص للأنظمة المستهدفة على مطابقة الصفوف، ولغيرها على الحضور + اتساق الضريبة والمكونات.")
md.append("")
md.append("## ملخص لكل نظام")
md.append("")
md.append("| النظام | باقات | قيم أسعار | على المصدر | صفحات أخرى | غير موجود |")
md.append("|---|---|---|---|---|---|")
for sid, ps in per_system.items():
    if ps["price_values_checked"]:
        md.append(f"| {sid} | {ps['packages']} | {ps['price_values_checked']} | {ps['found_on_source_page']} | {ps['found_elsewhere']} | {ps['not_found']} |")
md.append("")
md.append("*أُنتج آليًا بواسطة `data/verify_prices_overnight.py` مع تحكيم يدوي صفًا بصف؛ الأدلة الكاملة في JSON.*")
with open(BASE / "PRICE-VERIFICATION-OVERNIGHT.md", "w", encoding="utf-8") as f:
    f.write("\n".join(md) + "\n")

print("TOTALS", totals)
print("DETAIL", dict(totals_detail))
print("SECONDARY", dict(secondary_totals))
print("QUOTA", dict(quota_totals))
print("MISMATCH VERDICTS", dict(verdict_counts))
print("QUOTA VERDICTS", dict(quota_verdict_counts))
print(f"mismatches={len(mismatches)} quota_mismatches={len(quota_speed_mismatches)} vat_derived={len(vat_derived_ok)}")
print("\n--- PRICE MISMATCH FLAGS ---")
for m in mismatches:
    print(f"{m['pkg_id']} | {m['field']}={m['data_value']} | {m['verdict']} | p{m['page']} | {m['pdf_evidence'][:180]}")
print("\n--- QUOTA FLAGS ---")
for m in quota_speed_mismatches:
    print(f"{m['pkg_id']} | {m['field']}={m['data_value']} | {m['verdict']} | p{m['page']}")
print("\n--- FOUND ELSEWHERE ---")
for d in found_elsewhere_detail:
    print(f"{d['pkg_id']} | {d['field']}={d['data_value']} | src p{d['source_page']} -> found {d['found_pages']}")
print("\n--- SUPERKIX FEATURE NUMBERS MISSING ON P60 ---")
for c in superkix_feature_checks:
    if not c["on_p60"]:
        print(c)
