"""
Default values endpoint.

Exposes all default input values for the frontend.
Loads dynamically from Supabase if available, with fallback to hardcoded values.
"""

import copy
import os
import time
import json
import logging
from typing import Optional, Dict, Any
from fastapi import APIRouter

logger = logging.getLogger(__name__)

router = APIRouter()

# ---- Hardcoded fallback defaults (original source of truth) ----
INPUT_DEFAULTS = {
    "macro": {
        # Q2 2026 defaults — direct forecasts back-solved through building blocks
        "us": {
            "inflation_forecast": 3.00,
            "rgdp_growth": 1.20,
            "tbill_forecast": 4.02,           # 0.3*3.60 + 0.7*4.20
            "population_growth": 0.40,
            "productivity_growth": 1.20,
            "my_ratio": 2.1,
            "current_headline_inflation": 3.00,
            "long_term_inflation": 3.00,
            "current_tbill": 3.60,
            "country_factor": 0.00,
        },
        "eurozone": {
            "inflation_forecast": 2.00,
            "rgdp_growth": 1.00,
            "tbill_forecast": 2.59,           # 0.3*2.10 + 0.7*2.80
            "population_growth": 0.10,
            "productivity_growth": 1.49,
            "my_ratio": 2.3,
            "current_headline_inflation": 2.00,
            "long_term_inflation": 2.00,
            "current_tbill": 2.10,
            "country_factor": -0.20,
        },
        "japan": {
            "inflation_forecast": 1.50,
            "rgdp_growth": 0.80,
            "tbill_forecast": 1.75,
            "population_growth": -0.20,
            "productivity_growth": 1.59,
            "my_ratio": 2.3,
            "current_headline_inflation": 1.50,
            "long_term_inflation": 1.50,
            "current_tbill": 1.62,
            "country_factor": -0.50,
        },
        "em": {
            "inflation_forecast": 4.00,
            "rgdp_growth": 3.40,
            "tbill_forecast": 4.00,
            "population_growth": 1.00,
            "productivity_growth": 2.44,
            "my_ratio": 1.5,
            "current_headline_inflation": 4.00,
            "long_term_inflation": 4.00,
            "current_tbill": 4.00,
            # Negative country factor reflects structurally suppressed EM short
            # rates (financial repression / capital controls) — needed so the
            # 10y avg lands on 4% rather than the ~7% implied by RGDP + Inflation.
            "country_factor": -3.40,
        },
        "switzerland": {
            # CHF base currency only; not part of Global RGDP weights.
            # Calibrated mid-2026: CPI 0.5% (FSO), SNB policy 0%, 10y Eidgenosse 0.4%.
            "inflation_forecast": 0.85,       # 0.3*0.50 + 0.7*1.00
            "rgdp_growth": 1.20,
            "tbill_forecast": 0.60,           # 0.3*0.00 + 0.7*0.85
            "population_growth": 0.70,
            "productivity_growth": 1.00,
            "my_ratio": 2.2,
            "current_headline_inflation": 0.50,
            "long_term_inflation": 1.00,      # SNB price stability (0-2%); LT expectations ~1%
            "current_tbill": 0.00,            # SNB policy rate (SARON ~-0.04%)
            # Strongly negative: safe-haven franc keeps Swiss short rates
            # structurally below the RGDP + Inflation equilibrium.
            "country_factor": -1.20,
        },
    },
    "bonds": {
        # Each bucket describes its reference index, read from the pages of
        # index-tracking funds on 17 Dec 2026 (yield, duration, maturity, coupon).
        # The current term premium is not an input: the model derives it as
        # current_yield - E[T-Bill] (- credit_spread for high yield).
        # fair_term_premium is the fair premium at the index's own maturity:
        # a 10-year fair premium scaled by maturity / 10.
        # coupon_rate and price set the Income Return only (coupon / price).
        # price is in % of par: published for HY and US TIPS, otherwise
        # estimated from the index's coupon, yield and maturity.
        "global": {
            # ICE US Treasury Core Bond Index (iShares GOVT)
            "usd": {
                "current_yield": 4.95,
                "duration": 5.5,
                "maturity": 7.5,
                "fair_term_premium": 0.75,    # 1.00 at 10 years
                "coupon_rate": 3.31,
                "price": 90.0,                # estimated
            },
            # Bloomberg Euro Treasury Bond Index (iShares Core EUR Govt Bond)
            "eur": {
                "current_yield": 3.66,
                "duration": 6.8,
                "maturity": 8.5,
                "fair_term_premium": 0.45,    # 0.50 at 10 years
                "coupon_rate": 2.39,
                "price": 90.8,                # estimated
            },
            # SBI Domestic Government 7-15 (iShares Swiss Domestic Government Bond 7-15)
            "chf": {
                "current_yield": 0.50,
                "duration": 9.8,
                "maturity": 10.3,
                # Flat Swiss curve: the implied term premium is slightly negative
                "fair_term_premium": 0.20,
                "coupon_rate": 0.99,
                "price": 104.9,               # estimated
            },
        },
        # ICE BofA US High Yield Index (index characteristics on the SPDR SPHY page)
        "hy": {
            # Matched Treasury par yield (4.82) + option-adjusted spread (3.59).
            # The index yield to worst is 8.50; the 0.09 gap is call-option cost.
            "current_yield": 8.41,
            "duration": 3.1,                  # option-adjusted
            "maturity": 4.6,
            # The term premium is duration risk only: yield - T-Bill - credit spread.
            # Credit risk is captured by the credit spread (earned as carry and
            # repriced) and credit_loss.
            "fair_term_premium": 0.45,        # 1.00 at 10 years
            "credit_spread": 3.59,            # option-adjusted spread
            "fair_credit_spread": 4.00,
            "default_rate": 3.40,
            "recovery_rate": 40.0,
            "coupon_rate": 6.85,
            "price": 94.74,                   # published index average price
        },
        # J.P. Morgan EMBI Global Diversified Core Index (iShares EMB)
        "em": {
            "current_yield": 7.38,
            "duration": 6.2,
            "maturity": 10.4,
            # EM model adds em_spread=2% on top of the US T-Bill internally;
            # the yield above that base rate is the term premium.
            "fair_term_premium": 1.05,        # 1.00 at 10 years
            "default_rate": 3.40,
            "recovery_rate": 55.0,
            "coupon_rate": 5.63,
            "price": 87.6,                    # estimated
        },
        "inflation_linked": {
            # Current real term premium is derived: real yield - (E[T-Bill] - E[Inflation]).
            # Bloomberg 1-10 Year US TIPS Index (index characteristics on the SPDR TIPX page);
            # real yield is the US Treasury 5-year par real yield (matches the 4.6-year maturity).
            "usd": {
                "current_real_yield": 2.71,
                "duration": 4.2,
                "maturity": 4.6,
                "fair_real_term_premium": 0.35,   # 0.80 at 10 years
                "inflation_beta": 1.00,
                "index_lag_drag": 0.10,
                "liquidity_technical": 0.05,
                "coupon_rate": 1.40,
                "price": 94.41,               # published index average price
            },
            # Bloomberg Euro Government Inflation-Linked Bond Index (iShares IBCI)
            "eur": {
                "current_real_yield": 1.86,
                "duration": 7.2,
                "maturity": 7.8,
                "fair_real_term_premium": 0.10,
                "inflation_beta": 1.00,
                "index_lag_drag": 0.15,
                "liquidity_technical": 0.10,
                "coupon_rate": 1.02,
                "price": 93.9,                # estimated
            },
        },
    },
    "equity": {
        # Q2 2026 RA equity defaults
        "us": {
            "dividend_yield": 1.10,
            "current_caey": 2.50,           # CAPE ~40
            "fair_caey": 4.30,              # CAPE ~23
            "real_eps_growth": 1.80,
            "regional_eps_growth": 1.60,
            "reversion_speed": 100,
        },
        "europe": {
            "dividend_yield": 2.80,
            "current_caey": 4.40,
            "fair_caey": 4.30,              # basically at fair value
            "real_eps_growth": 1.20,
            "regional_eps_growth": 1.60,
            "reversion_speed": 100,
        },
        "japan": {
            "dividend_yield": 1.90,
            "current_caey": 3.70,
            "fair_caey": 3.70,              # at fair value
            "real_eps_growth": 0.80,
            "regional_eps_growth": 1.60,
            "reversion_speed": 100,
        },
        "em": {
            "dividend_yield": 2.20,
            "current_caey": 3.80,           # CAPE ~26 — currently rich vs fair
            "fair_caey": 5.80,              # CAPE ~17
            "real_eps_growth": 3.00,
            "regional_eps_growth": 2.80,
            "reversion_speed": 100,
        },
    },
    "absolute_return": {
        "trading_alpha": 1.00,
        "beta_market": 0.30,
        "beta_size": 0.10,
        "beta_value": 0.05,
        "beta_profitability": 0.05,
        "beta_investment": 0.05,
        "beta_momentum": 0.10,
    },
}

# ---- Grinold-Kroner equity defaults (values in percentage points / ratios) ----
INPUT_DEFAULTS_GK_EQUITY = {
    # Q2 2026 GK equity defaults
    "us": {
        "dividend_yield": 1.10,
        "net_buyback_yield": 1.30,
        "revenue_growth": 6.20,        # auto-computed: inflation 3.0 + GDP 1.2 + wedge 2.0
        "revenue_gdp_wedge": 2.00,
        "margin_change": -0.50,
        "current_pe": 21.3,
        "target_pe": 22.7,
    },
    "europe": {
        "dividend_yield": 2.80,
        "net_buyback_yield": 0.70,
        "revenue_growth": 3.50,        # inflation 2.0 + GDP 1.0 + wedge 0.5
        "revenue_gdp_wedge": 0.50,
        "margin_change": 0.00,
        "current_pe": 14.9,
        "target_pe": 16.4,
    },
    "japan": {
        "dividend_yield": 1.90,
        "net_buyback_yield": 1.40,
        "revenue_growth": 2.80,        # inflation 1.5 + GDP 0.8 + wedge 0.5
        "revenue_gdp_wedge": 0.50,
        "margin_change": 0.30,
        "current_pe": 21.9,
        "target_pe": 22.1,
    },
    "em": {
        "dividend_yield": 2.20,
        "net_buyback_yield": -0.60,
        "revenue_growth": 7.90,        # inflation 4.0 + GDP 3.4 + wedge 0.5
        "revenue_gdp_wedge": 0.50,
        "margin_change": 0.00,
        "current_pe": 11.7,
        "target_pe": 15.0,
    },
}

# Everything a saved default can replace: the inputs above plus the
# Grinold-Kroner equity inputs (kept under "equity_gk")
BASE_DEFAULTS: Dict[str, Any] = {**INPUT_DEFAULTS, "equity_gk": INPUT_DEFAULTS_GK_EQUITY}

# ---- In-memory cache for Supabase defaults ----
_cached_defaults: Optional[Dict[str, Any]] = None
_cached_updated_at: Optional[str] = None
_cache_timestamp: float = 0.0
_CACHE_TTL_SECONDS = 300  # 5 minutes


def _deep_merge(base: Dict[str, Any], updates: Dict[str, Any]) -> Dict[str, Any]:
    """Recursively merge updates into base (updates take precedence)."""
    merged = dict(base)
    for key, value in updates.items():
        if isinstance(value, dict) and isinstance(merged.get(key), dict):
            merged[key] = _deep_merge(merged[key], value)
        else:
            merged[key] = value
    return merged


def _get_supabase_client():
    """Get a Supabase client for fetching defaults."""
    try:
        from supabase import create_client
        url = os.getenv("SUPABASE_URL") or os.getenv("NEXT_PUBLIC_SUPABASE_URL")
        key = os.getenv("SUPABASE_SERVICE_KEY") or os.getenv("SUPABASE_KEY") or os.getenv("NEXT_PUBLIC_SUPABASE_ANON_KEY")
        if url and key:
            return create_client(url, key)
    except Exception as e:
        logger.warning("Could not create Supabase client: %s", e)
    return None


def invalidate_defaults_cache():
    """Invalidate the in-memory cache so next request fetches fresh data."""
    global _cached_defaults, _cached_updated_at, _cache_timestamp
    _cached_defaults = None
    _cached_updated_at = None
    _cache_timestamp = 0.0


def get_current_defaults() -> Dict[str, Any]:
    """
    Get the current defaults, loading from Supabase if available.
    Saved values (quarterly refresh) are merged onto BASE_DEFAULTS.
    Falls back to BASE_DEFAULTS. Cached in memory with a 5-minute TTL.
    """
    global _cached_defaults, _cached_updated_at, _cache_timestamp

    now = time.time()

    # Return cached if still valid
    if _cached_defaults is not None and (now - _cache_timestamp) < _CACHE_TTL_SECONDS:
        return _cached_defaults

    # Try loading from Supabase
    try:
        client = _get_supabase_client()
        if client:
            result = client.table("default_assumptions").select("defaults_json, updated_at").eq("id", 1).execute()
            if result.data and len(result.data) > 0:
                db_defaults = result.data[0]["defaults_json"]
                if isinstance(db_defaults, str):
                    db_defaults = json.loads(db_defaults)
                # Merge saved values onto the code defaults so fields the
                # refresh never touched keep their code values
                _cached_defaults = _with_computed_forecasts(_deep_merge(BASE_DEFAULTS, db_defaults or {}))
                _cached_updated_at = result.data[0].get("updated_at")
                _cache_timestamp = now
                logger.info("Loaded defaults from Supabase")
                return _cached_defaults
    except Exception as e:
        logger.warning("Could not load from Supabase, using hardcoded: %s", e)

    # Fallback to hardcoded
    _cached_defaults = BASE_DEFAULTS
    _cached_updated_at = None
    _cache_timestamp = now
    return _cached_defaults


def get_defaults_updated_at() -> Optional[str]:
    """When the saved defaults were last changed, or None if the code defaults are in use."""
    get_current_defaults()
    return _cached_updated_at


# Fields the model calculates itself; used directly only when a user sets them
_DIRECT_FORECAST_KEYS = {"inflation_forecast", "rgdp_growth", "tbill_forecast"}


def _changed_fields(current: Dict[str, Any], base: Dict[str, Any], keep_as_is: set) -> Dict[str, Any]:
    """Fields whose value differs from base, converted to model units (÷100 unless in keep_as_is)."""
    out: Dict[str, Any] = {}
    for key, value in current.items():
        base_value = base.get(key)
        if not isinstance(value, (int, float)) or not isinstance(base_value, (int, float)):
            continue
        if abs(value - base_value) > 1e-9:
            out[key] = value if key in keep_as_is else value / 100
    return out


def engine_default_updates(equity_model: str = "ra") -> Dict[str, Any]:
    """
    The saved defaults that differ from the code defaults, in the engine's
    override structure and units (decimals), for CMEEngine(default_updates=...).
    """
    current = get_current_defaults()
    if current is BASE_DEFAULTS:
        return {}
    return _engine_updates_from(current, equity_model)


def _with_computed_forecasts(defaults: Dict[str, Any]) -> Dict[str, Any]:
    """
    Set each region's inflation, real GDP and T-Bill forecast to what the
    model computes from the (saved) building blocks, so the forecasts shown
    as defaults match the ones the calculation uses.
    """
    # A copy: the merged dict shares nested dicts with BASE_DEFAULTS
    defaults = copy.deepcopy(defaults)
    try:
        from ra_stress_tool.main import CMEEngine
        forecasts = CMEEngine(default_updates=_engine_updates_from(defaults)).compute_macro_forecasts()
    except Exception as e:
        logger.warning("Could not compute macro forecasts from saved defaults: %s", e)
        return defaults

    def pct(x: Any) -> float:
        return round(float(getattr(x, "value", x)) * 100, 2)

    for region, fields in defaults.get("macro", {}).items():
        f = forecasts.get(region)
        if not isinstance(fields, dict) or not isinstance(f, dict):
            continue
        fields["inflation_forecast"] = pct(f["inflation"])
        fields["rgdp_growth"] = pct(f["rgdp_growth"])
        fields["tbill_forecast"] = pct(f["tbill_rate"])
    return defaults


def _engine_updates_from(current: Dict[str, Any], equity_model: str = "ra") -> Dict[str, Any]:
    """
    Fields of current that differ from BASE_DEFAULTS, in the engine's override
    structure and units.

    Unit rules match the frontend's getOverrides: percentages ÷ 100, except
    years (duration, maturity), ratios (my_ratio, inflation_beta, GK P/Es)
    and the absolute-return betas.
    """
    updates: Dict[str, Any] = {}

    for region, fields in current.get("macro", {}).items():
        base = BASE_DEFAULTS["macro"].get(region)
        if not isinstance(fields, dict) or not isinstance(base, dict):
            continue
        changed = _changed_fields(
            {k: v for k, v in fields.items() if k not in _DIRECT_FORECAST_KEYS}, base, {"my_ratio"}
        )
        if changed:
            updates.setdefault("macro", {})[region] = changed

    bonds, base_bonds = current.get("bonds", {}), BASE_DEFAULTS["bonds"]
    years = {"duration", "maturity"}
    for name, engine_key in (("hy", "bonds_hy"), ("em", "bonds_em")):
        if not isinstance(bonds.get(name), dict):
            continue
        changed = _changed_fields(bonds[name], base_bonds[name], years)
        if changed:
            updates[engine_key] = changed
    for name, engine_key, keep in (
        ("global", "bonds_global", years),
        ("inflation_linked", "inflation_linked", years | {"inflation_beta"}),
    ):
        for regime, fields in (bonds.get(name) or {}).items():
            base = base_bonds[name].get(regime)
            if not isinstance(fields, dict) or not isinstance(base, dict):
                continue
            changed = _changed_fields(fields, base, keep)
            if changed:
                updates.setdefault(engine_key, {})[regime] = changed

    # Equity: the section for the model in use (dividend yield is one engine field)
    if equity_model == "gk":
        section, base_section, keep = current.get("equity_gk", {}), BASE_DEFAULTS["equity_gk"], {"current_pe", "target_pe"}
    else:
        section, base_section, keep = current.get("equity", {}), BASE_DEFAULTS["equity"], set()
    for region, fields in (section or {}).items():
        base = base_section.get(region)
        if not isinstance(fields, dict) or not isinstance(base, dict):
            continue
        changed = _changed_fields(fields, base, keep)
        if changed:
            updates[f"equity_{region}"] = changed

    betas = set(BASE_DEFAULTS["absolute_return"]) - {"trading_alpha"}
    changed = _changed_fields(current.get("absolute_return", {}), BASE_DEFAULTS["absolute_return"], betas)
    if changed:
        updates["absolute_return"] = changed

    return updates


@router.get("/status")
async def get_defaults_status():
    """
    Whether saved (refreshed) defaults are in use, and when they were last changed.
    Public: shown on the dashboard.
    """
    updated_at = get_defaults_updated_at()
    return {"saved": updated_at is not None, "updated_at": updated_at}


@router.get("/all")
async def get_all_defaults(equity_model: str = "ra"):
    """
    Get all default input values.

    Returns the complete set of default assumptions used when no override is specified.
    Values are in percentage points (e.g., 2.29 means 2.29%).

    Query params:
        equity_model: 'ra' (default) or 'gk' (Grinold-Kroner equity defaults)
    """
    import copy
    defaults = get_current_defaults()

    if equity_model == "gk":
        # Swap equity section with the GK defaults (saved values included)
        defaults = copy.deepcopy(defaults)
        defaults["equity"] = defaults["equity_gk"]

    return defaults


@router.get("/macro/{region}")
async def get_macro_defaults(region: str):
    """
    Get macro defaults for a specific region.

    Parameters:
        region: us, eurozone, japan, em, or switzerland
    """
    defaults = get_current_defaults()
    region_lower = region.lower()
    if region_lower not in defaults["macro"]:
        return {"error": f"Unknown region: {region}. Valid: {', '.join(defaults['macro'].keys())}"}
    return defaults["macro"][region_lower]


@router.get("/bonds/{bond_type}")
async def get_bond_defaults(bond_type: str):
    """
    Get bond defaults for a specific type.

    Parameters:
        bond_type: global, hy, em, or inflation_linked
    """
    defaults = get_current_defaults()
    if bond_type not in defaults["bonds"]:
        return {"error": f"Unknown bond type: {bond_type}. Valid: global, hy, em, inflation_linked"}
    return defaults["bonds"][bond_type]


@router.get("/equity/{region}")
async def get_equity_defaults(region: str):
    """
    Get equity defaults for a specific region.

    Parameters:
        region: us, europe, japan, or em
    """
    defaults = get_current_defaults()
    if region not in defaults["equity"]:
        return {"error": f"Unknown region: {region}. Valid: us, europe, japan, em"}
    return defaults["equity"][region]
