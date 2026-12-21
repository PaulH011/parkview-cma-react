/**
 * API client for the Parkview CMA backend
 */

import type {
  CalculateResponse,
  MacroPreviewResponse,
  Overrides,
  BaseCurrency,
  AllInputs,
  EquityRegion,
  EquityInputsGK,
} from './types';
import { getSupabaseClient } from './supabase';
import { useServerStatus } from '@/stores/serverStatusStore';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

/**
 * The server sleeps after a quiet spell and takes up to a minute or two to
 * wake. While it starts, requests hang, fail to connect, or get a 502/503/504
 * from the host. Safe requests (reads and calculations) are retried through
 * that; a request still waiting after a few seconds shows ServerWakeNotice.
 */
const RETRY_FOR_MS = 150_000;
const ATTEMPT_TIMEOUT_MS = 75_000;
const SLOW_AFTER_MS = 4_000;
const RETRY_DELAYS_MS = [2_000, 3_000, 5_000];

/** An API error. startingUp: the server didn't answer, so it may be waking up */
export class APIError extends Error {
  constructor(message: string, readonly status?: number, readonly startingUp = false) {
    super(message);
    this.name = 'APIError';
  }
}

const NOT_ANSWERING = "The server didn't answer. It may still be starting up: try again in a minute.";

async function fetchOnce<T>(url: string, options: RequestInit | undefined, timeoutMs?: number): Promise<T> {
  const controller = timeoutMs ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      ...(controller ? { signal: controller.signal } : {}),
      headers: {
        'Content-Type': 'application/json',
        ...options?.headers,
      },
    });
  } catch {
    // No answer: the connection failed or timed out
    throw new APIError(NOT_ANSWERING, undefined, true);
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const detail = body && typeof body.detail === 'string' ? body.detail : null;
    // The host's own errors while the server starts carry no API detail
    const startingUp = [502, 503, 504].includes(response.status) && !detail;
    throw new APIError(
      startingUp ? NOT_ANSWERING : detail || `API error: ${response.status}`,
      response.status,
      startingUp,
    );
  }

  return response.json();
}

/** Marks the server as slow to answer after SLOW_AFTER_MS, or at once with now() */
function slowRequestTracker() {
  let marked = false;
  const now = () => {
    if (!marked) {
      marked = true;
      useServerStatus.getState().beginSlow();
    }
  };
  const timer = setTimeout(now, SLOW_AFTER_MS);
  const done = () => {
    clearTimeout(timer);
    if (marked) useServerStatus.getState().endSlow();
  };
  return { now, done };
}

/**
 * Fetch from the API. retry (default: GET requests only) retries while the
 * server starts up; use it only for requests that are safe to send twice.
 */
async function fetchAPI<T>(
  endpoint: string,
  options?: RequestInit,
  { retry }: { retry?: boolean } = {},
): Promise<T> {
  const url = `${API_BASE}${endpoint}`;
  const method = (options?.method ?? 'GET').toUpperCase();
  if (!(retry ?? method === 'GET')) return fetchOnce<T>(url, options);

  const started = Date.now();
  const slow = slowRequestTracker();
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fetchOnce<T>(url, options, ATTEMPT_TIMEOUT_MS);
      } catch (err) {
        const startingUp = err instanceof APIError && err.startingUp;
        if (!startingUp || Date.now() - started >= RETRY_FOR_MS) throw err;
        slow.now();
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)]));
      }
    }
  } finally {
    slow.done();
  }
}

/**
 * Get all default values
 */
export async function getDefaults(): Promise<
  AllInputs & { equity_gk?: Record<EquityRegion, EquityInputsGK> }
> {
  return fetchAPI('/api/defaults/all');
}

/**
 * Whether refreshed (saved) defaults are in use, and when they last changed.
 */
export async function getDefaultsStatus(): Promise<{ saved: boolean; updated_at: string | null }> {
  return fetchAPI('/api/defaults/status');
}

/**
 * Run full CME calculation
 */
export async function calculateFull(
  overrides?: Overrides,
  baseCurrency: BaseCurrency = 'usd',
  scenarioName: string = 'Current Scenario',
  equityModel: string = 'ra'
): Promise<CalculateResponse> {
  // A calculation changes nothing, so it is safe to retry
  return fetchAPI(
    '/api/calculate/full',
    {
      method: 'POST',
      body: JSON.stringify({
        overrides,
        base_currency: baseCurrency,
        scenario_name: scenarioName,
        equity_model: equityModel,
      }),
    },
    { retry: true },
  );
}

/**
 * Calculate macro preview from building blocks
 */
export async function calculateMacroPreview(
  region: string,
  buildingBlocks: Record<string, number>
): Promise<MacroPreviewResponse> {
  return fetchAPI('/api/calculate/macro-preview', {
    method: 'POST',
    body: JSON.stringify({
      region,
      building_blocks: buildingBlocks,
    }),
  });
}

// ---- Admin Endpoints ----

/**
 * Headers for an admin request: the signed-in user's Supabase session token.
 * The backend checks the token with Supabase and reads the email from it.
 */
async function adminHeaders(): Promise<Record<string, string>> {
  const supabase = getSupabaseClient();
  const { data } = supabase ? await supabase.auth.getSession() : { data: { session: null } };
  const token = data.session?.access_token;
  if (!token) throw new Error('Not signed in. Sign in again.');
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
}

export interface ResearchComparison {
  key: string;
  display_name: string;
  category: string;
  subcategory: string;
  unit: string;
  current_value: number | null;
  suggested_value: number | null;
  abs_diff: number;
  rel_diff: number;
  source: string;
  source_url: string | null;
  confidence: 'high' | 'medium' | 'low';
  notes: string;
}

export interface ResearchResult {
  log_id: string;
  researched_at: string;
  comparisons: ResearchComparison[];
  total_assumptions: number;
  is_test: boolean;
  /** Batches that failed; their assumptions keep the current value */
  failed_batches?: string[];
  /** Reason each failed batch failed, keyed by batch label */
  batch_errors?: Record<string, string>;
}

export interface ResearchProgress {
  current_batch: number;
  total_batches: number;
  current_label: string;
  completed_batches: string[];
  failed_batches: string[];
  /** Reason each failed batch failed, keyed by batch label */
  batch_errors?: Record<string, string>;
  phase: 'starting' | 'researching' | 'waiting';
}

export interface ResearchJobStatus {
  status: 'running' | 'completed' | 'failed';
  progress: ResearchProgress;
  started_at: string;
  result?: ResearchResult;
  error?: string;
}

/** One applied change. Entries from before Dec 2026 have only key and new_value. */
export interface AppliedChange {
  key: string;
  new_value: number;
  old_value?: number | null;
  display_name?: string;
  unit?: string | null;
  also_applied_to?: string[];
  /** 'manual' when the admin typed the value in (methodology page) */
  source?: 'manual';
}

export interface RefreshHistoryEntry {
  id: string;
  initiated_at: string;
  initiated_by: string;
  suggestions_json: Record<string, any> | null;
  // A list of changes for an apply; { action } for a revert; null for a research run
  applied_changes_json: AppliedChange[] | Record<string, any> | null;
  status: string;
}

/**
 * Start AI research as a background job (super user only).
 * Returns a job_id — poll with getResearchStatus() for progress.
 */
export async function startResearch(isTest: boolean = false): Promise<{ job_id: string }> {
  return fetchAPI('/api/admin/research-defaults', {
    method: 'POST',
    headers: await adminHeaders(),
    body: JSON.stringify({ is_test: isTest }),
  });
}

/**
 * Poll research job status.
 */
export async function getResearchStatus(jobId: string): Promise<ResearchJobStatus> {
  return fetchAPI(`/api/admin/research-status/${jobId}`);
}

/**
 * Apply accepted changes to defaults (super user only)
 */
export async function applyDefaults(
  acceptedChanges: Array<{ key: string; new_value: number }>,
  isTest: boolean = false
): Promise<{
  success: boolean;
  changes_applied: number;
  skipped?: string[];
  updated_at: string;
  is_test: boolean;
}> {
  return fetchAPI('/api/admin/apply-defaults', {
    method: 'POST',
    headers: await adminHeaders(),
    body: JSON.stringify({
      accepted_changes: acceptedChanges,
      is_test: isTest,
    }),
  });
}

/**
 * Save default values the admin typed in (super user only).
 * Keys are dot paths into the defaults, e.g. "macro.eurozone.current_headline_inflation";
 * values are in the units of /api/defaults/all (percentage points, years, ratios).
 */
export async function editDefaults(
  changes: Array<{ key: string; new_value: number }>
): Promise<{ success: boolean; changes_applied: number; updated_at: string }> {
  return fetchAPI('/api/admin/edit-defaults', {
    method: 'POST',
    headers: await adminHeaders(),
    body: JSON.stringify({ changes }),
  });
}

/**
 * Revert to original hardcoded defaults (super user only)
 */
export async function revertDefaults(): Promise<{ success: boolean; message: string }> {
  return fetchAPI('/api/admin/revert-defaults', {
    method: 'POST',
    headers: await adminHeaders(),
  });
}

/**
 * Get refresh history (super user only)
 */
export async function getRefreshHistory(): Promise<{ history: RefreshHistoryEntry[] }> {
  return fetchAPI('/api/admin/refresh-history', {
    headers: await adminHeaders(),
  });
}

/**
 * Get the date of the last successful refresh (public)
 */
export async function getLastRefresh(): Promise<{ last_refresh: string | null }> {
  return fetchAPI('/api/admin/last-refresh');
}
