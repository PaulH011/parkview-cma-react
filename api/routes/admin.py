"""
Admin endpoints for quarterly assumption refresh.

Provides:
- POST /api/admin/research-defaults     (start AI research as background job)
- GET  /api/admin/research-status/{id}   (poll for research progress)
- POST /api/admin/apply-defaults         (apply accepted changes to Supabase)
- POST /api/admin/edit-defaults          (save values the admin typed in)
- POST /api/admin/revert-defaults        (go back to the built-in defaults)
- GET  /api/admin/refresh-history        (audit trail of past refreshes)

The saved defaults change only through these admin endpoints. Every admin
request must carry the admin's Supabase session token (Authorization: Bearer),
which is checked with Supabase; the email in it must be the super user's.
"""

import math
import os
import re
import json
import time
import uuid
import logging
import threading
from datetime import datetime, timezone
from typing import Dict, Any, List, Optional

from fastapi import APIRouter, HTTPException, Header
from pydantic import BaseModel

logger = logging.getLogger(__name__)

from api.config import SUPER_USER_EMAIL, ANTHROPIC_API_KEY

router = APIRouter()

# ---- In-memory job store ----
# Stores background research jobs keyed by job_id (UUID string).
# Each job: { status, progress, result, error, started_at }
_research_jobs: Dict[str, Dict[str, Any]] = {}

# ---- Paths ----
DATA_SOURCES_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), "data_sources.json")


# ---- Pydantic models ----

class AcceptedChange(BaseModel):
    key: str
    new_value: float


class ApplyDefaultsRequest(BaseModel):
    accepted_changes: List[AcceptedChange]
    is_test: bool = False


class ResearchRequest(BaseModel):
    is_test: bool = False


class EditedValue(BaseModel):
    key: str
    new_value: float


class EditDefaultsRequest(BaseModel):
    changes: List[EditedValue]


# ---- Helpers ----

def _load_data_sources() -> Dict[str, Any]:
    """Load the data_sources.json config."""
    with open(DATA_SOURCES_PATH, "r") as f:
        return json.load(f)


def _get_supabase_client():
    """Get a Supabase client."""
    try:
        from supabase import create_client
        url = os.getenv("SUPABASE_URL") or os.getenv("NEXT_PUBLIC_SUPABASE_URL")
        key = os.getenv("SUPABASE_SERVICE_KEY") or os.getenv("SUPABASE_KEY") or os.getenv("NEXT_PUBLIC_SUPABASE_ANON_KEY")
        if url and key:
            return create_client(url, key)
    except Exception as e:
        logger.warning("Could not create Supabase client: %s", e)
    return None


def _email_from_token(token: str) -> Optional[str]:
    """The email of the Supabase user the session token belongs to (checked by Supabase)."""
    client = _get_supabase_client()
    if not client:
        raise HTTPException(status_code=503, detail="Sign-in check unavailable: Supabase is not configured")
    try:
        response = client.auth.get_user(token)
    except Exception:
        raise HTTPException(status_code=401, detail="Your session has expired. Sign in again.")
    user = getattr(response, "user", None)
    return getattr(user, "email", None)


def _verify_super_user(authorization: Optional[str]) -> str:
    """
    Verify the request comes from the signed-in super user. Returns the email.

    The Authorization header carries the user's Supabase session token. The
    email is read from the token by Supabase, so it can't be made up.
    """
    if not SUPER_USER_EMAIL:
        raise HTTPException(status_code=503, detail="Super user not configured on server")

    token = ""
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    if not token:
        raise HTTPException(status_code=401, detail="Not signed in. Sign in again.")

    email = _email_from_token(token)
    if not email or email.lower() != SUPER_USER_EMAIL.lower():
        raise HTTPException(status_code=403, detail="Not authorized as super user")

    return email


def _get_current_defaults_flat(defaults: Dict[str, Any], prefix: str = "") -> Dict[str, float]:
    """Flatten the nested defaults dict into dot-notation keys (any depth)."""
    flat: Dict[str, float] = {}
    for key, value in defaults.items():
        path = f"{prefix}.{key}" if prefix else key
        if isinstance(value, dict):
            flat.update(_get_current_defaults_flat(value, path))
        else:
            flat[path] = value
    return flat


def _unflatten_key(key: str, value: float, target: Dict[str, Any]):
    """Set a value in a nested dict using dot-notation key."""
    parts = key.split(".")
    current = target
    for part in parts[:-1]:
        if part not in current:
            current[part] = {}
        current = current[part]
    current[parts[-1]] = value


# ---- Editable defaults ----

# Model results, not inputs: the model computes them from the other defaults
_COMPUTED_FIELDS = {"inflation_forecast", "rgdp_growth", "tbill_forecast"}

_SECTION_NAMES = {
    "macro": "Macro", "bonds": "Bonds", "equity": "Equity (RA)",
    "equity_gk": "Equity (GK)", "absolute_return": "Absolute Return",
}
_PART_NAMES = {
    "us": "US", "eurozone": "Eurozone", "japan": "Japan", "em": "EM",
    "switzerland": "Switzerland", "europe": "Europe", "global": "Global",
    "hy": "High Yield", "inflation_linked": "Inflation Linked",
    "usd": "USD", "eur": "EUR", "chf": "CHF",
}
_FIELD_NAMES = {
    "my_ratio": "MY Ratio", "current_tbill": "Current T-Bill", "current_caey": "Current CAEY",
    "fair_caey": "Fair CAEY", "real_eps_growth": "Country Real EPS Growth",
    "current_pe": "Current Forward P/E", "target_pe": "Target P/E",
    "revenue_gdp_wedge": "Revenue-GDP Wedge", "coupon_rate": "Avg Coupon", "price": "Avg Price",
}


def _editable_keys() -> set:
    """Every default the admin can set: the numeric inputs, not the computed results."""
    from api.routes.defaults import BASE_DEFAULTS
    keys = set()
    for key, value in _get_current_defaults_flat(BASE_DEFAULTS).items():
        parts = key.split(".")
        if not isinstance(value, (int, float)) or parts[-1] in _COMPUTED_FIELDS:
            continue
        if parts[0] == "equity_gk" and parts[-1] == "revenue_growth":
            continue  # computed from inflation + real GDP + wedge
        keys.add(key)
    return keys


def _field_unit(key: str) -> str:
    field = key.rsplit(".", 1)[-1]
    if field in ("duration", "maturity"):
        return "years"
    if field == "price":
        return "% of par"
    if field in ("current_pe", "target_pe", "my_ratio", "inflation_beta") or field.startswith("beta_"):
        return "x"
    return "%"


def _field_label(key: str, data_sources: Dict[str, Any]) -> str:
    if key in data_sources:
        return data_sources[key].get("display_name", key)
    parts = key.split(".")
    field = parts[-1]
    name = _FIELD_NAMES.get(field) or field.replace("_", " ").title()
    where = " ".join(_PART_NAMES.get(p, p) for p in parts[1:-1])
    return " ".join(x for x in (_SECTION_NAMES.get(parts[0], parts[0]), where, name) if x)


def _check_value(key: str, value: float) -> Optional[str]:
    """Why a value can't be saved for this field, or None if it can."""
    if not math.isfinite(value):
        return f"{key}: not a number"
    field = key.rsplit(".", 1)[-1]
    bounds = {
        "duration": (0.1, 50), "maturity": (0.1, 50), "price": (1, 300),
        "recovery_rate": (0, 100), "current_pe": (1, 200), "target_pe": (1, 200),
        "my_ratio": (0.1, 10), "inflation_beta": (0, 2), "reversion_speed": (0, 100),
        "current_caey": (0.1, 50), "fair_caey": (0.1, 50),
    }
    low, high = bounds.get(field, (-5, 5) if field.startswith("beta_") else (-50, 100))
    if not low <= value <= high:
        return f"{key}: {value} is outside {low} to {high}"
    return None


def _read_saved(supabase) -> Dict[str, Any]:
    """The saved defaults row (only what the admin has set), or {}."""
    try:
        existing = supabase.table("default_assumptions").select("defaults_json").eq("id", 1).execute()
        saved = existing.data[0]["defaults_json"] if existing.data else {}
        if isinstance(saved, str):
            saved = json.loads(saved)
        return saved or {}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Could not read the saved defaults: {str(e)}")


def _pinned(saved: Dict[str, Any]) -> Dict[str, Any]:
    """
    Every editable default: the saved value, else the current code value.

    Saving all of them pins the defaults: after the first save, a later code
    change to a built-in value no longer moves a default. Only the admin
    (an edit, a refresh apply or a revert) changes them.
    """
    from api.routes.defaults import BASE_DEFAULTS, _deep_merge
    editable = _editable_keys()
    pinned: Dict[str, Any] = {}
    for key, value in _get_current_defaults_flat(_deep_merge(BASE_DEFAULTS, saved or {})).items():
        if key in editable and isinstance(value, (int, float)):
            _unflatten_key(key, value, pinned)
    return pinned


def _save_defaults(supabase, new_saved: Dict[str, Any], email: str, applied: List[Dict[str, Any]], status: str) -> str:
    """Write the saved defaults, record the change in the log, and drop the cache."""
    from api.routes.defaults import invalidate_defaults_cache
    now = datetime.now(timezone.utc).isoformat()
    try:
        supabase.table("default_assumptions").upsert({
            "id": 1,
            "defaults_json": new_saved,
            "updated_at": now,
            "updated_by": email,
        }).execute()
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to save defaults to Supabase: {str(e)}")

    try:
        supabase.table("assumption_refresh_log").insert({
            "id": str(uuid.uuid4()),
            "initiated_at": now,
            "initiated_by": email,
            "suggestions_json": None,
            "applied_changes_json": applied,
            "status": status,
        }).execute()
    except Exception as e:
        logger.warning("Could not log the change to Supabase: %s", e)

    # Next request picks up the new defaults
    invalidate_defaults_cache()
    return now


# ---- Research fields the model doesn't store as researched ----
#
# Some fields are researched as a published figure and converted to the
# model's input ("derive" in data_sources.json):
#   productivity_from_rgdp: consensus long-run real GDP growth. Productivity is
#     set so the model's real GDP forecast equals it: real GDP = productivity +
#     demographic effect (MY ratio) + adjustment + population growth.
#   fair_tp_from_10y: the 10-year fair term premium, scaled to the index
#     maturity (x maturity / 10).

_DM_REGIONS = {"us", "eurozone", "japan", "switzerland"}


def _rgdp_adjustment(region: str) -> float:
    """The model's real GDP adjustment in percentage points (see models/macro.py)."""
    return -0.3 if region in _DM_REGIONS else -0.5


def _research_current(key: str, info: Dict[str, Any], current_flat: Dict[str, float]):
    """Current value of what is researched for this key (the model field, or the figure it comes from)."""
    derive = info.get("derive")
    parts = key.split(".")
    if derive == "productivity_from_rgdp":
        return current_flat.get(f"macro.{parts[1]}.rgdp_growth")
    if derive == "fair_tp_from_10y":
        fair = current_flat.get(key)
        maturity = current_flat.get(f"bonds.global.{parts[2]}.maturity")
        if isinstance(fair, (int, float)) and maturity:
            return round(fair * 10 / maturity, 2)
        return None
    return current_flat.get(key)


def _derive_value(key: str, info: Dict[str, Any], researched: float, current_flat: Dict[str, float],
                  suggestions: Dict[str, Any]):
    """
    The model value for a researched figure, and a note on how it was set.
    Returns (value, note).
    """
    derive = info.get("derive")
    parts = key.split(".")
    if derive == "productivity_from_rgdp":
        from ra_stress_tool.utils.ewma import sigmoid_my_ratio
        region = parts[1]
        # The population growth researched in the same run, if there is one
        pop_suggestion = suggestions.get(f"macro.{region}.population_growth", {})
        population = pop_suggestion.get("suggested_value") if isinstance(pop_suggestion, dict) else None
        if not isinstance(population, (int, float)):
            population = current_flat.get(f"macro.{region}.population_growth", 0.0)
        demographic = sigmoid_my_ratio(current_flat.get(f"macro.{region}.my_ratio", 2.0)) * 100
        adjustment = _rgdp_adjustment(region)
        value = round(researched - population - demographic - adjustment, 2)
        note = (
            f"Researched long-run real GDP growth {researched:.2f}%. Productivity is set to {value:.2f}% so "
            f"the model's real GDP forecast equals it: {researched:.2f}% − population {population:.2f}% "
            f"− demographic effect {demographic:+.2f}% − adjustment {adjustment:+.2f}%."
        )
        return value, note
    if derive == "fair_tp_from_10y":
        maturity = current_flat.get(f"bonds.global.{parts[2]}.maturity") or 10.0
        value = round(researched * maturity / 10, 2)
        note = (
            f"Researched 10-year fair term premium {researched:.2f}%, scaled to the index maturity: "
            f"{researched:.2f}% × {maturity:g} ÷ 10 = {value:.2f}%."
        )
        return value, note
    return researched, ""


def _pe_basis_warnings(comparisons: List[Dict[str, Any]]) -> None:
    """
    Flag a large implied P/E change: the current and target P/E are then
    probably different measures (e.g. a forward P/E against a trailing average).
    """
    by_key = {c["key"]: c for c in comparisons}
    for region in ("us", "europe", "japan", "em"):
        cur = by_key.get(f"equity_gk.{region}.current_pe")
        tgt = by_key.get(f"equity_gk.{region}.target_pe")
        if not cur or not tgt:
            continue
        c, t = cur.get("suggested_value"), tgt.get("suggested_value")
        if not isinstance(c, (int, float)) or not isinstance(t, (int, float)) or c <= 0 or t <= 0:
            continue
        yearly = (t / c) ** 0.1 - 1
        if abs(yearly) > 0.03:
            warning = (
                f"Check: with a current P/E of {c:g}x and a target of {t:g}x the P/E changes "
                f"{yearly * 100:+.1f}% a year. Make sure both are the same measure (12-month forward P/E of "
                f"the same index) before applying."
            )
            for comp in (cur, tgt):
                comp["notes"] = f"{warning} {comp.get('notes') or ''}".strip()


def _split_into_batches(data_sources: Dict[str, Any]) -> List[Dict[str, Any]]:
    """
    Split data sources into small batches (~10 each) by subcategory.

    Web search results count as input tokens, so batches must be small
    enough that prompt + search results stay under the 30K token/min limit.

    Produces 8 batches:
      1. Macro US                          (5)
      2. Macro Eurozone                    (5)
      3. Macro Japan                       (5)
      4. Macro EM                          (5)
      5. Bonds Global (USD/EUR/CHF) + HY   (18)
      6. Bonds EM                          (8)
      7. Equity US + Europe, RA and GK     (20)
      8. Equity Japan + EM + Alternatives  (27)
    """
    groups: Dict[str, Dict[str, Any]] = {}
    for key, info in data_sources.items():
        parts = key.split(".")
        if parts[0] == "macro":
            batch_key = f"macro_{parts[1]}"  # macro_us, macro_eurozone, etc.
        elif parts[0] == "bonds":
            if parts[1] in ("global", "hy"):
                batch_key = "bonds_dm"
            else:
                batch_key = "bonds_em"
        elif parts[0] in ("equity", "equity_gk"):
            if parts[1] in ("us", "europe"):
                batch_key = "equity_dm"
            else:
                batch_key = "equity_em_alts"
        else:
            # absolute_return.*
            batch_key = "equity_em_alts"

        if batch_key not in groups:
            groups[batch_key] = {}
        groups[batch_key][key] = info

    # Return in a stable order
    order = [
        "macro_us", "macro_eurozone", "macro_japan", "macro_em",
        "bonds_dm", "bonds_em",
        "equity_dm", "equity_em_alts",
    ]
    return [groups[k] for k in order if k in groups]


def _parse_batch_json(text_parts: List[str], expected_keys) -> Dict[str, Any]:
    """
    Parse the JSON object in Claude's answer.

    With web search on, the answer arrives as several text blocks: the API
    splits the text wherever a citation starts or ends, which can be inside a
    JSON string. The blocks are one continuous text, so they are joined with
    no separator (a newline inside a JSON string makes it invalid). Any text
    before or after the object, or a code fence around it, is skipped.
    """
    joined = "".join(text_parts)
    candidates = []
    fence = re.search(r"```(?:json)?\s*\n?(.*?)```", joined, re.DOTALL)
    if fence:
        candidates.append(fence.group(1))
    candidates.append(joined)

    expected = set(expected_keys)
    decoder = json.JSONDecoder(strict=False)  # tolerate raw control characters in strings
    last_error: Optional[Exception] = None
    for text in candidates:
        start = text.find("{")
        while start != -1:
            try:
                obj, _ = decoder.raw_decode(text, start)
            except json.JSONDecodeError as e:
                last_error = e
            else:
                # The outer object is keyed by assumption keys; skip inner objects
                if isinstance(obj, dict) and (not expected or expected & set(obj)):
                    return obj
            start = text.find("{", start + 1)
    raise ValueError(f"Could not read JSON in Claude's answer ({last_error or 'no JSON object found'})")


def _research_single_batch(
    client,
    batch_sources: Dict[str, Any],
    current_flat: Dict[str, float],
    today: str,
    system_prompt: str,
    max_retries: int = 2,
) -> Dict[str, Any]:
    """
    Research a single batch of assumptions using Claude with web search.
    Returns the parsed JSON dict of suggestions.
    Retries on rate-limit (429) errors with a 60-second wait.
    """
    # Build the prompt for this batch
    assumptions_text = ""
    for key, source_info in batch_sources.items():
        # For a derived field, the figure that is researched (see _derive_value)
        current_val = _research_current(key, source_info, current_flat)
        if current_val is None:
            current_val = "N/A"
        assumptions_text += (
            f"\n- Key: \"{key}\"\n"
            f"  Display name: {source_info.get('research_display_name', source_info['display_name'])}\n"
            f"  Unit: {source_info['unit']}\n"
            f"  Current model value: {current_val}\n"
            f"  Lookup hint: {source_info['lookup_hint']}\n"
            f"  Source: {source_info['source_description']}\n"
        )

    batch_count = len(batch_sources)
    prompt = f"""You are a market data research assistant for a capital market expectations (CME) model.
Today's date is {today}.

IMPORTANT: You have access to web search. Use it to look up the CURRENT values for these market assumptions.
Search financial data sources like FRED, BLS.gov, ECB, BOJ, IMF, multpl.com, Trading Economics, etc.
Do NOT rely solely on your training data — actually search for the latest numbers.

For each of the following {batch_count} market assumptions, provide the most current value based on your web research.
Return your response as a valid JSON object with the exact keys provided.

For each assumption key, return an object with:
- "suggested_value": the current value as a number (in the same unit as specified - percentage points for %, ratio for x, years for years)
- "source": where you found this data (specific publication, index, date of data)
- "source_url": a direct URL to the public data source where this value can be verified (e.g., FRED series page, official statistics page, index provider page). Use well-known stable URLs. If no reliable URL exists, return null.
- "confidence": "high" | "medium" | "low"
- "notes": brief explanation of any significant change from the current model value

IMPORTANT:
- For percentage values, return in percentage points (e.g., 2.5 means 2.5%, not 0.025)
- For ratio values (unit: x), return the ratio directly (e.g., 2.1)
- For year values, return in years (e.g., 7.0)
- Use the most recent available data
- If you cannot find a reliable current value, use the current model value and set confidence to "low"

Here are the assumptions to research:
{assumptions_text}

Return ONLY valid JSON (no markdown, no code fences, no explanation) with the structure:
{{
  "<key>": {{
    "suggested_value": <number>,
    "source": "<string>",
    "source_url": "<string or null>",
    "confidence": "<high|medium|low>",
    "notes": "<string>"
  }},
  ...
}}"""

    tool_def = {
        "type": "web_search_20250305",
        "name": "web_search",
        "max_uses": 3,
    }

    last_error = None
    for attempt in range(max_retries + 1):
        try:
            messages = [{"role": "user", "content": prompt}]
            all_text_parts: List[str] = []

            # Loop to handle pause_turn
            response = None
            for _cont in range(3):
                # No temperature: SDK 2.x (API version 2026-10-21) rejects
                # sampling parameters, so the model samples with its defaults.
                response = client.messages.create(
                    model="claude-haiku-4-5-20251001",
                    max_tokens=8000,
                    system=system_prompt,
                    messages=messages,
                    tools=[tool_def],
                )

                # Log response structure for debugging
                block_types = [getattr(b, "type", "unknown") for b in response.content]
                logger.info("Response blocks: %s, stop_reason=%s", block_types, response.stop_reason)

                # Collect text from this response
                for block in response.content:
                    if hasattr(block, "type") and block.type == "text" and hasattr(block, "text"):
                        all_text_parts.append(block.text)

                if response.stop_reason != "pause_turn":
                    break

                # Clean orphaned server_tool_use blocks for continuation
                tool_use_ids = set()
                result_ids = set()
                for block in response.content:
                    btype = getattr(block, "type", None)
                    if btype == "server_tool_use":
                        tool_use_ids.add(getattr(block, "id", None))
                    elif btype == "web_search_tool_result":
                        result_ids.add(getattr(block, "tool_use_id", None))

                unmatched_ids = tool_use_ids - result_ids
                if unmatched_ids:
                    cleaned_content = [
                        block for block in response.content
                        if not (
                            getattr(block, "type", None) == "server_tool_use"
                            and getattr(block, "id", None) in unmatched_ids
                        )
                    ]
                else:
                    cleaned_content = list(response.content)

                if not cleaned_content:
                    break

                messages.append({"role": "assistant", "content": cleaned_content})
                messages.append({
                    "role": "user",
                    "content": "Please continue where you left off and return the complete JSON.",
                })

            # Extract JSON from collected text
            collected = "".join(all_text_parts)
            logger.info("Collected text length: %d chars in %d blocks", len(collected), len(all_text_parts))

            if not collected.strip():
                raise ValueError("No text content returned from Claude — response may have been empty or all search blocks")

            result = _parse_batch_json(all_text_parts, batch_sources.keys())
            logger.info("Parsed %d keys from response", len(result))
            return result

        except Exception as e:
            last_error = e
            error_str = str(e)
            logger.warning("Batch attempt %d failed: %s", attempt + 1, error_str[:200])
            # Retry on rate limits, and on empty or unreadable answers (the
            # next answer may be fine). ValueError includes JSON errors.
            is_rate_limit = type(e).__name__ == "RateLimitError" or "rate_limit" in error_str or "429" in error_str
            is_retryable = is_rate_limit or isinstance(e, ValueError)
            if is_retryable and attempt < max_retries:
                wait = 70 if is_rate_limit else 30
                logger.info("Waiting %ds before retry...", wait)
                time.sleep(wait)
                continue
            # Non-retryable error or retries exhausted — raise
            raise

    # All retries exhausted
    raise last_error  # type: ignore[misc]


# ---- Background research worker ----

def _cleanup_old_jobs():
    """Remove jobs older than 1 hour to prevent memory leaks."""
    now = datetime.now(timezone.utc)
    expired = []
    for jid, job in _research_jobs.items():
        started = datetime.fromisoformat(job["started_at"])
        if (now - started).total_seconds() > 3600:
            expired.append(jid)
    for jid in expired:
        del _research_jobs[jid]


def _run_research_job(job_id: str, email: str, is_test: bool):
    """
    Background worker that runs batched AI research.
    Updates _research_jobs[job_id] in-place so the status endpoint can report progress.
    """
    job = _research_jobs[job_id]

    try:
        import anthropic
        client = anthropic.Anthropic(api_key=ANTHROPIC_API_KEY)

        data_sources = _load_data_sources()

        from api.routes.defaults import get_current_defaults
        current_defaults = get_current_defaults()
        current_flat = _get_current_defaults_flat(current_defaults)

        today = datetime.now(timezone.utc).strftime("%B %d, %Y")

        system_prompt = (
            "You are a financial data research assistant. "
            "Use the web search tool to look up CURRENT market data from authoritative sources "
            "(FRED, BLS, ECB, BOJ, IMF, Bloomberg, MSCI, etc.) before compiling your response. "
            "Search for the most recent values — do NOT rely on your training data alone. "
            "After researching, return ONLY valid JSON and nothing else — no markdown fences, no explanation, just the JSON object."
        )

        batches = _split_into_batches(data_sources)
        batch_labels = [
            "Macro US", "Macro Eurozone", "Macro Japan", "Macro EM",
            "Bonds DM", "Bonds EM", "Equity DM", "Equity EM+Alts",
        ]

        BATCH_DELAY = 75

        ai_suggestions: Dict[str, Any] = {}
        failed_batches: List[str] = []
        batch_errors: Dict[str, str] = {}
        job["progress"].setdefault("batch_errors", {})

        job["progress"]["total_batches"] = len(batches)

        for i, batch in enumerate(batches):
            label = batch_labels[i] if i < len(batch_labels) else f"Batch {i + 1}"
            job["progress"]["current_batch"] = i + 1
            job["progress"]["current_label"] = label
            job["progress"]["phase"] = "researching"
            logger.info("Job %s: Batch %d/%d: %s (%d assumptions)...", job_id[:8], i + 1, len(batches), label, len(batch))

            try:
                batch_result = _research_single_batch(
                    client=client,
                    batch_sources=batch,
                    current_flat=current_flat,
                    today=today,
                    system_prompt=system_prompt,
                )
                ai_suggestions.update(batch_result)
                job["progress"]["completed_batches"].append(label)
                logger.info("Job %s: Batch %d (%s) succeeded: %d keys", job_id[:8], i + 1, label, len(batch_result))
            except Exception as batch_err:
                reason = f"{type(batch_err).__name__}: {str(batch_err)[:200]}"
                logger.error("Job %s: Batch %d (%s) FAILED: %s", job_id[:8], i + 1, label, reason)
                failed_batches.append(label)
                batch_errors[label] = reason
                job["progress"]["failed_batches"].append(label)
                job["progress"]["batch_errors"][label] = reason

            # Wait between batches (skip after last)
            if i < len(batches) - 1:
                job["progress"]["phase"] = "waiting"
                logger.info("Job %s: Waiting %ds before next batch...", job_id[:8], BATCH_DELAY)
                time.sleep(BATCH_DELAY)

        logger.info("Job %s: All batches done. Suggestions: %d, Failed: %d", job_id[:8], len(ai_suggestions), len(failed_batches))

        if not ai_suggestions:
            job["status"] = "failed"
            # Show the underlying reason, not just the batch names
            reasons = list(dict.fromkeys(batch_errors.values()))
            if len(reasons) == 1:
                detail = f" Error: {reasons[0]}"
            else:
                detail = " Errors: " + "; ".join(f"{label}: {msg}" for label, msg in list(batch_errors.items())[:3])
            job["error"] = f"All research batches failed: {', '.join(failed_batches)}.{detail}"
            return

        # Build comparison payload
        comparisons = []
        for key, source_info in data_sources.items():
            current_val = current_flat.get(key)
            suggestion = ai_suggestions.get(key, {})
            if not isinstance(suggestion, dict):
                suggestion = {}
            suggested_val = suggestion.get("suggested_value", current_val)
            derive_note = ""
            if source_info.get("derive"):
                researched = suggestion.get("suggested_value")
                if isinstance(researched, (int, float)):
                    suggested_val, derive_note = _derive_value(
                        key, source_info, researched, current_flat, ai_suggestions
                    )
                else:
                    suggested_val = current_val

            if current_val is not None and suggested_val is not None:
                abs_diff = round(suggested_val - current_val, 4)
                rel_diff = round(abs_diff / current_val * 100, 2) if current_val != 0 else 0
            else:
                abs_diff = 0
                rel_diff = 0

            comparisons.append({
                "key": key,
                "display_name": source_info["display_name"],
                "category": source_info["category"],
                "subcategory": source_info["subcategory"],
                "unit": source_info["unit"],
                "current_value": current_val,
                "suggested_value": suggested_val,
                "abs_diff": abs_diff,
                "rel_diff": rel_diff,
                "source": suggestion.get("source", source_info["source_description"]),
                "source_url": suggestion.get("source_url") or source_info.get("source_url"),
                "confidence": suggestion.get("confidence", "low"),
                "notes": " ".join(x for x in (derive_note, suggestion.get("notes") or "") if x),
            })

        _pe_basis_warnings(comparisons)
        comparisons.sort(key=lambda x: abs(x["abs_diff"]), reverse=True)

        # Log to Supabase
        supabase = _get_supabase_client()
        log_id = str(uuid.uuid4())
        if supabase:
            try:
                supabase.table("assumption_refresh_log").insert({
                    "id": log_id,
                    "initiated_at": datetime.now(timezone.utc).isoformat(),
                    "initiated_by": email,
                    "suggestions_json": ai_suggestions,
                    "applied_changes_json": None,
                    "status": "pending" if not is_test else "test",
                }).execute()
            except Exception as e:
                logger.warning("Could not log research to Supabase: %s", e)

        # Store final result
        job["status"] = "completed"
        job["result"] = {
            "log_id": log_id,
            "researched_at": datetime.now(timezone.utc).isoformat(),
            "comparisons": comparisons,
            "total_assumptions": len(comparisons),
            "is_test": is_test,
            "failed_batches": failed_batches,
            "batch_errors": batch_errors,
        }
        logger.info("Job %s: COMPLETED with %d comparisons", job_id[:8], len(comparisons))

    except Exception as e:
        job["status"] = "failed"
        job["error"] = str(e)
        logger.error("Job %s: FAILED with error: %s", job_id[:8], str(e)[:300])


# ---- Endpoints ----

@router.post("/research-defaults")
async def research_defaults(
    request: ResearchRequest = ResearchRequest(),
    authorization: Optional[str] = Header(None),
):
    """
    Start AI market-data research as a background job.
    Returns a job_id immediately — poll /research-status/{job_id} for progress.
    """
    email = _verify_super_user(authorization)

    if not ANTHROPIC_API_KEY:
        raise HTTPException(status_code=503, detail="Anthropic API key not configured")

    # Cleanup old jobs
    _cleanup_old_jobs()

    # Create job entry
    job_id = str(uuid.uuid4())
    _research_jobs[job_id] = {
        "status": "running",
        "progress": {
            "current_batch": 0,
            "total_batches": 8,
            "current_label": "Starting...",
            "completed_batches": [],
            "failed_batches": [],
            "batch_errors": {},
            "phase": "starting",
        },
        "result": None,
        "error": None,
        "started_at": datetime.now(timezone.utc).isoformat(),
    }

    # Launch background thread
    thread = threading.Thread(
        target=_run_research_job,
        args=(job_id, email, request.is_test),
        daemon=True,
    )
    thread.start()

    logger.info("Started research job %s for %s (test=%s)", job_id[:8], email, request.is_test)

    return {"job_id": job_id}


@router.get("/research-status/{job_id}")
async def research_status(job_id: str):
    """
    Poll this endpoint to check research progress.
    Returns status, progress, and (when complete) the full result.
    """
    job = _research_jobs.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Research job not found")

    response: Dict[str, Any] = {
        "status": job["status"],
        "progress": job["progress"],
        "started_at": job["started_at"],
    }

    if job["status"] == "completed":
        response["result"] = job["result"]
    elif job["status"] == "failed":
        response["error"] = job["error"]

    return response


@router.post("/apply-defaults")
async def apply_defaults(
    request: ApplyDefaultsRequest,
    authorization: Optional[str] = Header(None),
):
    """
    Apply accepted changes to the default_assumptions table in Supabase.
    """
    email = _verify_super_user(authorization)

    supabase = _get_supabase_client()
    if not supabase:
        raise HTTPException(status_code=503, detail="Supabase not available")

    # Current values, for the record of what changed
    from api.routes.defaults import get_current_defaults
    current_flat = _get_current_defaults_flat(get_current_defaults())
    data_sources = _load_data_sources()

    # Every default is stored (pinned), so only the admin changes them
    new_saved = _pinned(_read_saved(supabase))

    applied = []
    skipped = []
    for change in request.accepted_changes:
        source_info = data_sources.get(change.key)
        if source_info is None:
            # Not a researched field (e.g. a research run from before the field list changed)
            skipped.append(change.key)
            continue
        problem = _check_value(change.key, change.new_value)
        if problem:
            raise HTTPException(status_code=400, detail=problem)
        also = list(source_info.get("also_applies_to", []))
        for target in [change.key, *also]:
            _unflatten_key(target, change.new_value, new_saved)
        record = {
            "key": change.key,
            "display_name": source_info.get("display_name", change.key),
            "unit": source_info.get("unit"),
            "old_value": current_flat.get(change.key),
            "new_value": change.new_value,
        }
        if also:
            record["also_applied_to"] = also
        applied.append(record)

    if not applied:
        raise HTTPException(status_code=400, detail="None of the accepted changes is a researched field")

    updated_at = _save_defaults(supabase, new_saved, email, applied, "test" if request.is_test else "applied")

    return {
        "success": True,
        "changes_applied": len(applied),
        "skipped": skipped,
        "updated_at": updated_at,
        "is_test": request.is_test,
    }


@router.post("/edit-defaults")
async def edit_defaults(
    request: EditDefaultsRequest,
    authorization: Optional[str] = Header(None),
):
    """
    Save default values the admin typed in (methodology page, Default Assumptions).

    Recorded in the history as an "applied" entry whose changes carry
    "source": "manual" (the log's status column allows only pending, applied,
    dismissed and test). A manual edit doesn't count as a quarterly refresh.
    """
    email = _verify_super_user(authorization)

    supabase = _get_supabase_client()
    if not supabase:
        raise HTTPException(status_code=503, detail="Supabase not available")

    from api.routes.defaults import get_current_defaults
    current_flat = _get_current_defaults_flat(get_current_defaults())
    data_sources = _load_data_sources()
    editable = _editable_keys()

    # The last value given for a key counts
    wanted = {change.key: change.new_value for change in request.changes}
    problems = []
    for key, value in wanted.items():
        if key not in editable:
            problems.append(f"{key}: not a default that can be edited")
        else:
            problem = _check_value(key, value)
            if problem:
                problems.append(problem)
    if problems:
        raise HTTPException(status_code=400, detail="; ".join(problems))

    new_saved = _pinned(_read_saved(supabase))
    applied = []
    for key, value in wanted.items():
        value = round(value, 6)
        old = current_flat.get(key)
        if isinstance(old, (int, float)) and abs(old - value) < 1e-9:
            continue
        _unflatten_key(key, value, new_saved)
        applied.append({
            "key": key,
            "display_name": _field_label(key, data_sources),
            "unit": _field_unit(key),
            "old_value": old,
            "new_value": value,
            "source": "manual",
        })

    if not applied:
        raise HTTPException(status_code=400, detail="Nothing changed: every value equals the current default")

    updated_at = _save_defaults(supabase, new_saved, email, applied, "applied")

    return {"success": True, "changes_applied": len(applied), "updated_at": updated_at}


@router.post("/revert-defaults")
async def revert_defaults(
    authorization: Optional[str] = Header(None),
):
    """
    Revert to the original hardcoded defaults.
    Deletes the Supabase default_assumptions row.
    """
    email = _verify_super_user(authorization)

    supabase = _get_supabase_client()
    if not supabase:
        raise HTTPException(status_code=503, detail="Supabase not available")

    try:
        supabase.table("default_assumptions").delete().eq("id", 1).execute()
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to revert defaults: {str(e)}"
        )

    # Invalidate cache
    from api.routes.defaults import invalidate_defaults_cache
    invalidate_defaults_cache()

    # Log the revert
    try:
        supabase.table("assumption_refresh_log").insert({
            "id": str(uuid.uuid4()),
            "initiated_at": datetime.now(timezone.utc).isoformat(),
            "initiated_by": email,
            "suggestions_json": None,
            "applied_changes_json": {"action": "reverted_to_hardcoded"},
            "status": "applied",
        }).execute()
    except Exception as e:
        logger.warning("Could not log revert to Supabase: %s", e)

    return {
        "success": True,
        "message": "Reverted to original hardcoded defaults",
    }


@router.get("/refresh-history")
async def refresh_history(
    authorization: Optional[str] = Header(None),
    limit: int = 20,
):
    """
    Get recent entries from the assumption_refresh_log.
    """
    _verify_super_user(authorization)

    supabase = _get_supabase_client()
    if not supabase:
        return {"history": []}

    try:
        result = (
            supabase.table("assumption_refresh_log")
            .select("*")
            .order("initiated_at", desc=True)
            .limit(limit)
            .execute()
        )
        return {"history": result.data or []}
    except Exception as e:
        # Report it: an empty list would read as "no history"
        logger.warning("Could not fetch refresh history: %s", e)
        raise HTTPException(status_code=503, detail="The database didn't respond. Try again.")


@router.get("/last-refresh")
async def last_refresh():
    """
    Get the date researched changes were last applied (from a normal or a
    test run; a revert doesn't count).
    Public endpoint (no auth required) - used by the quarterly banner.
    """
    supabase = _get_supabase_client()
    if not supabase:
        return {"last_refresh": None}

    try:
        result = (
            supabase.table("assumption_refresh_log")
            .select("initiated_at, applied_changes_json")
            .in_("status", ["applied", "test"])
            .order("initiated_at", desc=True)
            .limit(50)
            .execute()
        )
        for row in result.data or []:
            # An apply stores a list of changes; research runs store none, a revert a dict.
            # Manual edits (every change marked "manual") aren't a refresh.
            changes = row.get("applied_changes_json")
            if isinstance(changes, list) and not all(
                isinstance(c, dict) and c.get("source") == "manual" for c in changes
            ):
                return {"last_refresh": row["initiated_at"]}
        return {"last_refresh": None}
    except Exception as e:
        logger.warning("Could not fetch last refresh: %s", e)
        return {"last_refresh": None}
