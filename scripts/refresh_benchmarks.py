#!/usr/bin/env python3
"""
Refresh the industry CMA benchmark snapshot used by the comparison feature.

Downloads the latest public Capital Market Assumptions from three providers,
maps each to the tool's 10 asset-class buckets, and writes web/lib/benchmarks.json.

Providers (all public, no auth):
  - BlackRock Investment Institute  -> single .xlsx workbook            (quarterly)
  - J.P. Morgan Asset Management    -> per-currency CSVs behind the
                                       interactive assumptions matrices  (annual)
  - State Street (SSGA)             -> Long-Term Asset Class Forecasts PDF (quarterly)

Why these three: they are the smoothest to extract (structured file or clean
tabular PDF) AND cover the buckets in USD (+ EUR/CHF where noted). Research
Affiliates is the closest methodological twin to our engine but its data API is
auth-gated (needs a headless browser), so it is intentionally excluded here and
kept as an offline sanity-check instead.

Usage:
  python scripts/refresh_benchmarks.py                  # download fresh, write JSON
  python scripts/refresh_benchmarks.py --dry-run        # parse + print, do not write
  python scripts/refresh_benchmarks.py --source-dir DIR # use already-downloaded files

Each provider is refreshed independently: if one cannot be fetched or parsed, its
previous snapshot block is kept, the others still update, and the exit code is 2.

Exit codes: 0 ok · 1 validation problem (out-of-range / unexpected null) ·
            2 at least one provider could not be refreshed (stale block kept)

Dependencies: openpyxl (BlackRock xlsx), pymupdf (SSGA PDF, read by coordinate).

NOTE ON COMPARABILITY (surface these in the UI, do not silently mix):
  - BlackRock & JPM returns are GEOMETRIC (compound); SSGA returns are ARITHMETIC
    (~0.5*sigma^2 higher for equities). JPM horizon is 10-15y, the others ~10y.
  - All figures are NOMINAL. Non-base-currency bonds are currency-hedged at JPM
    and BlackRock; SSGA equities are LOCAL-currency (no FX translation).
  - Mapping uses the closest provider proxy per bucket (see *_MAP dicts below).
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
import urllib.request
from datetime import date, datetime
from pathlib import Path

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = REPO_ROOT / "web" / "lib" / "benchmarks.json"

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) ParkviewCMA-benchmark-refresh/1.0"

# Bucket order mirrors web/lib/types.ts ASSET_DISPLAY_INFO
BUCKETS = [
    "liquidity", "bonds_global", "bonds_hy", "bonds_em", "inflation_linked",
    "equity_us", "equity_europe", "equity_japan", "equity_em", "absolute_return",
]

# BlackRock publishes one evergreen workbook URL (always the latest quarter).
BLACKROCK_URL = (
    "https://www.blackrock.com/blk-inst-c-assets/images/tools/"
    "blackrock-investment-institute/cma/blackrock-capital-market-assumptions.xlsx"
)

# J.P. Morgan's interactive assumptions matrices load one CSV per currency from an
# evergreen path (no edition year in the URL - the year is read from the header).
JPM_DATA_URL = (
    "https://am.jpmorgan.com/content/dam/jpm-am-aem/global/en/institutional/"
    "interactive-matrix/data/{ccy}.csv"
)


def _quarter(month: int) -> int:
    return (month - 1) // 3 + 1


def ssga_urls(today) -> list[str]:
    """SSGA publishes quarterly. Newest first, walking back a few quarters so an
    early-in-quarter run still finds the most recent edition. Two path patterns are
    in use (the 'ltacf' one since Q4 2026, 'multi-asset' before), so try both."""
    y, q = today.year, _quarter(today.month)
    base = "https://www.ssga.com/library-content/assets/pdf/global"
    out = []
    for _ in range(4):
        out.append(f"{base}/ltacf/{y}/long-term-asset-class-forecasts-q{q}-{y}.pdf")
        out.append(f"{base}/multi-asset/{y}/long-term-asset-class-forecasts-q{q}.pdf")
        q -= 1
        if q == 0:
            q, y = 4, y - 1
    return out


# Each source resolves to a date-derived list of candidate URLs (newest first);
# get_file() downloads the first that returns a valid file.
SOURCES = {
    "blackrock": {"cache": "blackrock-cma.xlsx", "urls": lambda d: [BLACKROCK_URL]},
    "jpm_usd": {"cache": "jpm-ltcma-usd.csv", "urls": lambda d: [JPM_DATA_URL.format(ccy="usd")]},
    "jpm_eur": {"cache": "jpm-ltcma-eur.csv", "urls": lambda d: [JPM_DATA_URL.format(ccy="eur")]},
    "jpm_chf": {"cache": "jpm-ltcma-chf.csv", "urls": lambda d: [JPM_DATA_URL.format(ccy="chf")]},
    "ssga": {"cache": "ssga-ltacf.pdf", "urls": ssga_urls},
}

# Which source files each provider needs
PROVIDER_SOURCES = {
    "blackrock": ["blackrock"],
    "jpmorgan": ["jpm_usd", "jpm_eur", "jpm_chf"],
    "ssga": ["ssga"],
}


def _looks_valid(suffix: str, data: bytes) -> bool:
    """Reject HTML error pages served with a 200."""
    if suffix == ".xlsx":
        return data.startswith(b"PK\x03\x04")
    if suffix == ".pdf":
        return data.startswith(b"%PDF")
    if suffix == ".csv":
        return b"Compound Return" in data[:2000]
    return False


# ---- bucket -> provider proxy maps -----------------------------------------
# A None entry means the provider has no comparable line in that currency
# (an expected, permanent gap). A label that is not found is an UNEXPECTED gap
# and fails validation unless listed in OPTIONAL_CELLS.

# BlackRock: match (currency, exact asset name in 'Starting point' sheet col C)
BLACKROCK_MAP = {
    "usd": {
        "liquidity": "US cash",
        "bonds_global": "US government (all maturities)",
        "bonds_hy": "US high yield",
        "bonds_em": "USD EM debt",
        "inflation_linked": "US inflation-linked government",
        "equity_us": "US large cap equities",
        "equity_europe": "Europe large cap equities",
        "equity_japan": "Japan large cap equities",
        "equity_em": "Emerging large cap equities",
        "absolute_return": "Hedge funds (global)",
    },
    "eur": {
        "liquidity": "EMU cash",
        "bonds_global": "EMU treasury bonds",
        "bonds_hy": "Global high yield bonds",
        "bonds_em": "USD EM debt",
        "inflation_linked": "EMU index-linked treasuries",
        "equity_us": "US large cap equities",
        "equity_europe": "Europe large cap equities",
        "equity_japan": "Japan large cap equities",
        "equity_em": "Emerging large cap equities",
        "absolute_return": "Hedge funds (global)",
    },
    "chf": {
        "liquidity": "Swiss cash",
        "bonds_global": "Swiss government bonds",
        "bonds_hy": "Global high yield bonds",
        "bonds_em": "USD EM debt",
        # Reference only: Switzerland has no domestic linker market, so
        # Parkview shows n/a; BlackRock's CHF book uses developed linkers.
        "inflation_linked": "Developed inflation-linked bonds",
        "equity_us": "US large cap equities",
        "equity_europe": "Europe large cap equities",
        "equity_japan": "Japan large cap equities",
        "equity_em": "Emerging large cap equities",
        "absolute_return": "Hedge funds (global)",
    },
}

# J.P. Morgan: exact row label (CSV column B); value = "Compound Return <edition>".
JPM_MAP = {
    "usd": {
        "liquidity": "U.S. Cash",
        "bonds_global": "U.S. Aggregate Bonds",
        "bonds_hy": "U.S. High Yield Bonds",
        "bonds_em": "Emerging Markets Sovereign Debt",
        "inflation_linked": "TIPS",
        "equity_us": "U.S. Large Cap",
        "equity_europe": "Euro Area Large Cap",
        "equity_japan": "Japanese Equity",
        "equity_em": "Emerging Markets Equity",
        "absolute_return": "Diversified Hedge Funds",
    },
    "eur": {
        "liquidity": "Euro Cash",
        "bonds_global": "Euro Government Bonds",
        "bonds_hy": "U.S. High Yield Bonds hedged",
        "bonds_em": "Emerging Markets Sovereign Debt hedged",
        "inflation_linked": "Euro Govt Inflation-Linked Bonds",
        "equity_us": "U.S. Large Cap",
        "equity_europe": "Euro Area Large Cap",
        "equity_japan": "Japanese Equity",
        "equity_em": "Emerging Markets Equity",
        "absolute_return": "Diversified Hedge Funds hedged",
    },
    "chf": {
        "liquidity": "Swiss Cash",
        "bonds_global": "Swiss Government Bonds",
        "bonds_hy": "U.S. High Yield Bonds hedged",
        "bonds_em": "Emerging Markets Sovereign Debt hedged",
        "inflation_linked": None,            # no inflation-linked line in the CHF matrix
        "equity_us": "U.S. Large Cap",
        "equity_europe": "Euro Area Large Cap",
        "equity_japan": "Japanese Equity",
        "equity_em": "Emerging Markets Equity",
        "absolute_return": "Diversified Hedge Funds hedged",
    },
}

# SSGA: anchor on the row's asset-class LABEL (or unambiguous benchmark) as an exact
# consecutive-word run, then read the 3rd numeric column (Long term, 10+ years) by
# coordinate. Label anchors disambiguate (e.g. "MSCI Euro" != "MSCI Europe").
SSGA_MAP = {
    "usd": {
        "liquidity": "US Cash",
        "bonds_global": "US Government Bond",
        "bonds_hy": "US High Yield Bond",
        "bonds_em": "Emerging Markets Bonds",
        "inflation_linked": "US TIPS Bond",
        "equity_us": "US Large Cap",
        "equity_europe": "MSCI Euro",        # kept for continuity (the MSCI Europe row is an alternative)
        "equity_japan": None,                # no standalone Japan equity (MSCI Pacific only)
        "equity_em": "Emerging Markets (EM)",
        "absolute_return": "Hedge Funds",
    },
    "eur": {
        "liquidity": "EMU Cash",
        "bonds_global": "Euro Government Bonds",
        "bonds_hy": "Euro High Yield Bonds",
        "bonds_em": None,                    # EMBI is USD only; no native-EUR EM HC line
        "inflation_linked": None,
        "equity_us": None,                   # local-ccy only; would need FX
        "equity_europe": "MSCI Euro",        # EUR-denominated -> valid for EUR base
        "equity_japan": None,
        "equity_em": None,
        "absolute_return": None,             # HFRI FoF is USD only
    },
    # SSGA's local-currency table has no Swiss lines - all null.
    "chf": {b: None for b in BUCKETS},
}

MAPS = {"blackrock": BLACKROCK_MAP, "jpmorgan": JPM_MAP, "ssga": SSGA_MAP}

# Shown as the cell's proxy text when the map entry is None
NULL_NOTE = {
    "blackrock": "no comparable line in this currency",
    "jpmorgan": "no comparable line in this currency's matrix",
    "ssga": "no native line in this currency",
}

# Mapped labels that may legitimately be absent from the provider's current file.
# The value is used if the row is published; a missing row is not a validation error.
OPTIONAL_CELLS = {
    # BlackRock stopped publishing a pre-tax Japan large-cap line in the USD/EUR/CHF
    # blocks (absent since the mid-2026 workbook; still present for HKD/SGD/INR).
    ("blackrock", "usd", "equity_japan"),
    ("blackrock", "eur", "equity_japan"),
    ("blackrock", "chf", "equity_japan"),
}

PROVIDER_META = {
    "blackrock": {
        "name": "BlackRock Investment Institute",
        "publication": "Capital Market Assumptions",
        "horizon": "10y",
        "return_basis": "geometric",
        "fees": "gross",
        "source_url": BLACKROCK_URL,
        "notes": "Nominal. Non-base-currency bond figures are currency-hedged; equities unhedged. "
                 "Uses the 'Starting point' base-case tab (ignores scenario and post-tax tabs). "
                 "No pre-tax Japan large-cap line is published for USD/EUR/CHF.",
    },
    "jpmorgan": {
        "name": "J.P. Morgan Asset Management",
        "publication": "Long-Term Capital Market Assumptions",
        "horizon": "10-15y",
        "return_basis": "geometric",
        "fees": "gross (alternatives net of manager fees)",
        "source_url": "https://am.jpmorgan.com/us/en/asset-management/institutional/insights/"
                      "portfolio-insights/ltcma/interactive-assumptions-matrices/",
        "notes": "Nominal compound returns from the interactive assumptions matrices. "
                 "Horizon is 10-15y (longer than our 10y). In the EUR and CHF matrices, "
                 "non-base-currency fixed income and hedge funds are currency-hedged; equities unhedged.",
    },
    "ssga": {
        "name": "State Street Investment Management",
        "publication": "Long-Term Asset Class Forecasts",
        "horizon": "10y+",
        "return_basis": "arithmetic",
        "fees": "gross",
        "source_url": "https://www.ssga.com/us/en/institutional/capabilities/multi-asset-solutions/asset-class-forecasts",
        "notes": "ARITHMETIC averages (~0.5*sigma^2 above geometric for equities), gross of fees, "
                 "LOCAL-currency (no FX translation). No standalone Japan equity. EUR coverage partial; no CHF lines.",
    },
}

VALID_RANGE = (-15.0, 25.0)  # plausible % p.a. expected return; outside => parse error

# ---------------------------------------------------------------------------
# Fetch
# ---------------------------------------------------------------------------

def get_file(key: str, source_dir: Path | None, cache_dir: Path, today) -> Path:
    """Download a source fresh (a refresh must never silently reuse an old file).
    With --source-dir, read the pre-downloaded file instead."""
    cache_name = SOURCES[key]["cache"]
    if source_dir is not None:
        p = source_dir / cache_name
        if p.exists():
            return p
        raise FileNotFoundError(f"--source-dir given but {p} not found")
    cache_dir.mkdir(parents=True, exist_ok=True)
    dest = cache_dir / cache_name
    errors = []
    for url in SOURCES[key]["urls"](today):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
            if not _looks_valid(dest.suffix, data):
                errors.append(f"{url} -> not a valid {dest.suffix} ({data[:8]!r})")
                continue
            dest.write_bytes(data)
            print(f"  {key}: fetched {url}")
            return dest
        except Exception as e:  # HTTPError / URLError / timeout -> try next candidate
            errors.append(f"{url} -> {e}")
    raise RuntimeError(f"{key}: no candidate URL worked:\n    " + "\n    ".join(errors))


def find_date(text: str, patterns: list[str]) -> str | None:
    for pat in patterns:
        m = re.search(pat, text, re.I)
        if m:
            return m.group(1)
    return None


def _ordinal(n: int) -> str:
    if 10 <= n % 100 <= 20:
        suffix = "th"
    else:
        suffix = {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suffix}"


# ---------------------------------------------------------------------------
# Parsers  -> ({currency: {bucket: {"value": float|None, "proxy": str}}}, as_of, publication)
# ---------------------------------------------------------------------------

def parse_blackrock(files: dict[str, Path]):
    import openpyxl
    wb = openpyxl.load_workbook(files["blackrock"], data_only=True, read_only=True)
    ws = next((w for w in wb.worksheets if w.title.strip().startswith("Starting point")), None)
    if ws is None:
        raise RuntimeError("BlackRock: 'Starting point' sheet not found")
    # build {(currency, asset): 10yr value}  -- col A=currency, C=asset, G=10yr return
    table = {}
    as_of = edition = None
    header_ok = False
    for r in ws.iter_rows(min_row=1, values_only=True):
        if not r:
            continue
        if as_of is None and isinstance(r[0], str) and "data as of" in r[0].lower():
            # e.g. "November 2026, data as of 30 September 2026"
            m = re.search(r"^(.*?),?\s*data as of (.+)$", r[0].strip(), re.I)
            if m:
                edition, as_of = m.group(1).strip() or None, m.group(2).strip()
        if len(r) < 7:
            continue
        if isinstance(r[0], str) and r[0].strip() == "Currency":
            # guard the column layout: C=Asset, G=10 year
            header_ok = str(r[2]).strip() == "Asset" and str(r[6]).strip() == "10 year"
        cur, asset, g = r[0], r[2], r[6]
        if isinstance(cur, str) and isinstance(asset, str) and isinstance(g, (int, float)):
            table[(cur.strip(), asset.strip())] = round(g * 100, 2)
    if not header_ok:
        raise RuntimeError("BlackRock: header row changed (expected Asset in col C, '10 year' in col G)")
    result = {}
    for cur, m in BLACKROCK_MAP.items():
        result[cur] = {}
        for bucket, asset in m.items():
            if asset is None:
                result[cur][bucket] = {"value": None, "proxy": NULL_NOTE["blackrock"]}
                continue
            val = table.get((cur.upper(), asset))
            proxy = asset if val is not None else (
                f"{asset}: not published for this currency in the current edition")
            result[cur][bucket] = {"value": val, "proxy": proxy}
    publication = f"Capital Market Assumptions ({edition})" if edition else None
    return result, _norm_date(as_of), publication


def parse_jpm(files: dict[str, Path]):
    """Per-currency CSV: col A section, col B asset, then
    'Compound Return <Y> (%)', 'Arithmetic Return <Y> (%)', 'Annualized Volatility (%)',
    'Compound Return <Y-1> (%)' (prior edition, for reference), then the correlation matrix.
    We take the current-edition compound return and read the edition year from the header."""
    result = {}
    edition = None
    for cur, mp in JPM_MAP.items():
        with open(files[f"jpm_{cur}"], newline="", encoding="iso-8859-1") as fh:
            rows = list(csv.reader(fh))
        header = [c.strip() for c in rows[0]]
        m_c = re.fullmatch(r"Compound Return (\d{4}) \(%\)", header[2])
        m_a = re.fullmatch(r"Arithmetic Return (\d{4}) \(%\)", header[3])
        if not (m_c and m_a and m_c.group(1) == m_a.group(1)):
            raise RuntimeError(f"JPM {cur}: unexpected header {header[:6]}")
        year = int(m_c.group(1))
        if edition is None:
            edition = year
        elif year != edition:
            raise RuntimeError(f"JPM: mixed editions across currency files ({edition} vs {year})")
        table = {r[1].strip(): r for r in rows[1:] if len(r) > 4 and r[1].strip()}
        result[cur] = {}
        for bucket, label in mp.items():
            if label is None:
                result[cur][bucket] = {"value": None, "proxy": NULL_NOTE["jpmorgan"]}
                continue
            r = table.get(label)
            if r is None:
                result[cur][bucket] = {"value": None, "proxy": f"{label}: not in the current matrix"}
                continue
            compound, arithmetic = float(r[2]), float(r[3])
            # A compound return can never exceed its arithmetic counterpart; if it does
            # we are reading the wrong column (e.g. the prior-edition reference column).
            if compound > arithmetic + 0.05:
                raise RuntimeError(
                    f"JPM {cur} '{label}': compound {compound} > arithmetic {arithmetic} - column layout changed")
            result[cur][bucket] = {"value": round(compound, 2), "proxy": label}
    # LTCMA data is always as of 30 September of the year before the edition year
    # (the "2027" edition was published in autumn 2026 on 30 Sep 2026 data).
    as_of = f"{edition - 1}-09-30"
    publication = f"{edition} Long-Term Capital Market Assumptions ({_ordinal(edition - 1996)} edition)"
    return result, as_of, publication


def parse_ssga(files: dict[str, Path]):
    # Coordinate-based: anchor on the row label, then read the 3rd numeric column
    # (Long term, 10+ years) by y-row. Robust across PDF text-tool versions, unlike
    # a -layout line heuristic (poppler vs xpdf serialize the equity rows differently).
    import fitz

    doc = fitz.open(files["ssga"])
    full_text = "".join(p.get_text() for p in doc)
    as_of = find_date(full_text, [r"as of ([A-Za-z]+ \d{1,2}, \d{4})"])
    m_q = re.search(r"\bQ([1-4]) (20\d\d)\b", full_text)
    publication = f"Long-Term Asset Class Forecasts (Q{m_q.group(1)} {m_q.group(2)})" if m_q else None
    floatre = re.compile(r"^-?\d+\.\d+$")
    pages_words = [p.get_text("words") for p in doc]  # (x0,y0,x1,y1,text,block,line,word)

    def row_value(anchor: str):
        toks = anchor.split()
        n = len(toks)
        for words in pages_words:
            for i in range(len(words) - n + 1):
                if all(words[i + k][4] == toks[k] for k in range(n)):
                    yc = (words[i][1] + words[i][3]) / 2
                    floats = sorted(
                        (w[0], float(w[4]))
                        for w in words
                        if floatre.match(w[4]) and abs((w[1] + w[3]) / 2 - yc) <= 3.0
                    )
                    vals = [v for _, v in floats]
                    if len(vals) >= 3:
                        return vals[2]  # Long term, 10+ years
        return None

    result = {}
    for cur, mp in SSGA_MAP.items():
        result[cur] = {}
        for bucket, anchor in mp.items():
            if anchor is None:
                result[cur][bucket] = {"value": None, "proxy": NULL_NOTE["ssga"]}
            else:
                result[cur][bucket] = {"value": row_value(anchor), "proxy": anchor}
    return result, _norm_date(as_of), publication


PARSERS = {"blackrock": parse_blackrock, "jpmorgan": parse_jpm, "ssga": parse_ssga}

_MONTHS = {m: i for i, m in enumerate(
    ["january", "february", "march", "april", "may", "june", "july",
     "august", "september", "october", "november", "december"], start=1)}


def _norm_date(raw: str | None) -> str | None:
    """Normalise '31 March 2026' / 'March 31, 2026' -> '2026-03-31'."""
    if not raw:
        return None
    raw = raw.strip().rstrip(".")
    m = re.search(r"(\d{1,2}) ([A-Za-z]+) (\d{4})", raw)          # 31 March 2026
    if m:
        d, mon, y = m.groups()
    else:
        m = re.search(r"([A-Za-z]+) (\d{1,2}),? (\d{4})", raw)    # March 31, 2026
        if not m:
            return raw
        mon, d, y = m.groups()
    mi = _MONTHS.get(mon.lower())
    return f"{y}-{mi:02d}-{int(d):02d}" if mi else raw


# ---------------------------------------------------------------------------
# Assemble + validate
# ---------------------------------------------------------------------------

def validate(provider: str, returns: dict) -> tuple[list[str], list[str]]:
    """Returns (errors, notes). Errors: missing bucket, out-of-range value, or a
    mapped row that has disappeared. Notes: tolerated gaps (OPTIONAL_CELLS)."""
    errors, notes = [], []
    for cur, buckets in returns.items():
        for b in BUCKETS:
            cell = buckets.get(b)
            if cell is None:
                errors.append(f"{provider}.{cur}.{b}: MISSING bucket")
                continue
            v = cell["value"]
            if v is None:
                if MAPS[provider][cur][b] is None:
                    continue                                   # permanent, expected gap
                if (provider, cur, b) in OPTIONAL_CELLS:
                    notes.append(f"{provider}.{cur}.{b}: not published ({cell['proxy']})")
                    continue
                errors.append(f"{provider}.{cur}.{b}: unexpected null (proxy='{cell['proxy']}')")
            elif not (VALID_RANGE[0] <= v <= VALID_RANGE[1]):
                errors.append(f"{provider}.{cur}.{b}: {v} out of range {VALID_RANGE}")
    return errors, notes


def main():
    ap = argparse.ArgumentParser(description="Refresh CMA benchmark snapshot")
    ap.add_argument("--source-dir", type=Path, help="use pre-downloaded files instead of fetching")
    ap.add_argument("--cache-dir", type=Path, default=REPO_ROOT / ".cache" / "benchmarks",
                    help="where downloads are written")
    ap.add_argument("--out", type=Path, default=OUT_PATH)
    ap.add_argument("--force", action="store_true", help="deprecated no-op (downloads are always fresh)")
    ap.add_argument("--dry-run", action="store_true", help="print summary, do not write")
    ap.add_argument("--today", help="ISO date stamp for 'generated' (default: today)")
    args = ap.parse_args()

    today = (
        datetime.strptime(args.today, "%Y-%m-%d").date() if args.today else date.today()
    )

    prev = None
    if args.out.exists():
        try:
            prev = json.loads(args.out.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            prev = None

    # Refresh each provider independently so one broken source cannot block the others.
    providers, failures = {}, {}
    all_errors, all_notes = [], []
    print("Refreshing providers...")
    for key, parser in PARSERS.items():
        try:
            files = {k: get_file(k, args.source_dir, args.cache_dir, today)
                     for k in PROVIDER_SOURCES[key]}
            returns, as_of, publication = parser(files)
            meta = dict(PROVIDER_META[key])
            if publication:
                meta["publication"] = publication
            meta["as_of"] = as_of or "unknown"
            meta["returns"] = returns
            errors, notes = validate(key, returns)
            all_errors += errors
            all_notes += notes
            providers[key] = meta
        except Exception as e:  # keep the previous block rather than lose the provider
            failures[key] = f"{type(e).__name__}: {e}"
            if prev and key in prev.get("providers", {}):
                providers[key] = prev["providers"][key]
                print(f"  !! {key} FAILED - keeping previous snapshot (as of {providers[key].get('as_of')})")
            else:
                raise

    # print summary table (USD)
    print("\n  bucket             | " + " | ".join(f"{k:>9}" for k in providers))
    print("  " + "-" * 56)
    for b in BUCKETS:
        cells = []
        for k in providers:
            v = providers[k]["returns"]["usd"][b]["value"]
            cells.append(f"{v:>9.2f}" if v is not None else f"{'--':>9}")
        print(f"  {b:18s} | " + " | ".join(cells))
    print()
    for k, p in providers.items():
        stale = "  [STALE - refresh failed]" if k in failures else ""
        print(f"  {k:9s} as_of {p['as_of']} | {p['publication']}{stale}")

    if all_notes:
        print("\n  NOTES (tolerated gaps):")
        for n in all_notes:
            print("   -", n)
    if all_errors:
        print("\n  VALIDATION ERRORS:")
        for w in all_errors:
            print("   -", w)
    if failures:
        print("\n  PROVIDER FAILURES (previous data kept):")
        for k, msg in failures.items():
            print(f"   - {k}: {msg}")

    exit_code = 2 if failures else (1 if all_errors else 0)

    doc = {
        "schema_version": 1,
        "generated": today.isoformat(),
        "disclaimer": "Public CMAs mapped to Parkview's 10 buckets via the closest provider proxy. "
                      "Bases differ (geometric vs arithmetic, 10y vs 10-15y, nominal, hedging, FX) "
                      "- see each provider's notes/return_basis before comparing.",
        "buckets": BUCKETS,
        "providers": providers,
    }

    if args.dry_run:
        print("\n[dry-run] not writing.")
        return exit_code

    # Avoid a no-op PR: if only the 'generated' timestamp would change, keep the
    # previous one so the file stays byte-identical and CI opens no pull request.
    if prev is not None and {k: v for k, v in doc.items() if k != "generated"} == {
        k: v for k, v in prev.items() if k != "generated"
    }:
        doc["generated"] = prev.get("generated", doc["generated"])
        print("\nNo data change (only timestamp) - preserving 'generated'.")

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"\nWrote {args.out}")
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
