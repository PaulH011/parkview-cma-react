/**
 * The figures the methodology page quotes, read live from the API so the page
 * always shows the defaults in use (built in, or saved by the quarterly refresh)
 * and worked examples computed by the same engine as the dashboard.
 */

'use client';

import { useCallback, useEffect, useState } from 'react';
import { calculateFull, getDefaults, getDefaultsStatus } from '@/lib/api';
import type { AllInputs, CalculateResponse, EquityInputsGK, EquityRegion } from '@/lib/types';

export interface MethodologyData {
  /** The defaults (the tables) */
  state: 'loading' | 'ready' | 'error';
  /** The engine runs behind the worked examples, which load separately */
  examples: 'loading' | 'ready' | 'error';
  /** When the saved defaults last changed; null when the built-in defaults are in use */
  updatedAt: string | null;
  /** Defaults in use (percentage points, as in the input panel) */
  d: AllInputs | null;
  gk: Record<EquityRegion, EquityInputsGK> | null;
  /** Engine results with no user edits: USD base (RA and GK equity), EUR base, CHF base */
  usd: CalculateResponse | null;
  usdGK: CalculateResponse | null;
  eur: CalculateResponse | null;
  chf: CalculateResponse | null;
}

const EMPTY: MethodologyData = {
  state: 'loading',
  examples: 'loading',
  updatedAt: null,
  d: null,
  gk: null,
  usd: null,
  usdGK: null,
  eur: null,
  chf: null,
};

export function useMethodologyData(): MethodologyData & { reload: () => void } {
  const [data, setData] = useState<MethodologyData>(EMPTY);
  // Bumped to load again (after the admin saves new defaults)
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const run = (ccy: 'usd' | 'eur' | 'chf', model: 'ra' | 'gk') =>
      calculateFull({}, ccy, 'Methodology defaults', model);

    // The defaults show as soon as they arrive; the worked examples follow.
    // A reload keeps the figures on screen until the new ones arrive.
    Promise.all([getDefaults(), getDefaultsStatus().catch(() => ({ saved: false, updated_at: null }))])
      .then(([defaults, status]) => {
        if (cancelled) return;
        const { equity_gk: gk, ...d } = defaults;
        setData((prev) => ({ ...prev, state: 'ready', updatedAt: status.updated_at, d, gk: gk ?? null }));
      })
      .catch(() => {
        if (!cancelled) setData((prev) => ({ ...prev, state: 'error' }));
      });

    Promise.all([run('usd', 'ra'), run('usd', 'gk'), run('eur', 'ra'), run('chf', 'ra')])
      .then(([usd, usdGK, eur, chf]) => {
        if (!cancelled) setData((prev) => ({ ...prev, examples: 'ready', usd, usdGK, eur, chf }));
      })
      .catch(() => {
        if (!cancelled) setData((prev) => ({ ...prev, examples: 'error' }));
      });

    return () => {
      cancelled = true;
    };
  }, [version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { ...data, reload };
}

// ---------------------------------------------------------------- formatting

const MISSING = '…';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const minus = (s: string) => s.replace('-', '−');

/** A value in percentage points: 3.7 -> "3.70%" */
export const pct = (v: unknown, dp = 2) => (isNum(v) ? minus(`${v.toFixed(dp)}%`) : MISSING);

/** A decimal from the engine: 0.037 -> "3.70%" */
export const dec = (v: unknown, dp = 2) => (isNum(v) ? minus(`${(v * 100).toFixed(dp)}%`) : MISSING);

/** A signed decimal: 0.001 -> "+0.10%", -0.0006 -> "−0.06%" */
export const signedDec = (v: unknown, dp = 2) =>
  isNum(v) ? `${v < 0 ? '−' : '+'}${Math.abs(v * 100).toFixed(dp)}%` : MISSING;

/** A plain number, up to dp decimals without trailing zeros: 5.50 -> "5.5", 5.49 -> "5.49" */
export const num = (v: unknown, dp = 2) => (isNum(v) ? minus(String(parseFloat(v.toFixed(dp)))) : MISSING);

/** A number with fixed decimals: 0.3 -> "0.30" */
export const fixed = (v: unknown, dp = 2) => (isNum(v) ? minus(v.toFixed(dp)) : MISSING);

/** A ratio with fixed decimals: 21.3 -> "21.3x" */
export const times = (v: unknown, dp = 1) => (isNum(v) ? `${v.toFixed(dp)}x` : MISSING);

/** A sum of decimals written out: [0.08, 0.004, -0.02] -> "8.00% + 0.40% − 2.00%" */
export const sumLine = (values: unknown[]) =>
  values
    .map((v, i) => {
      if (!isNum(v)) return i === 0 ? MISSING : `+ ${MISSING}`;
      const abs = `${Math.abs(v * 100).toFixed(2)}%`;
      if (i === 0) return v < 0 ? `−${abs}` : abs;
      return `${v < 0 ? '−' : '+'} ${abs}`;
    })
    .join(' ');

/** One input the engine reports for an asset, e.g. engineValue(usd, 'bonds_hy', 'yield_avg_credit_spread') */
export function engineValue(run: CalculateResponse | null, asset: string, key: string): number | undefined {
  const res = run?.results?.[asset as keyof CalculateResponse['results']];
  const raw = res?.inputs_used?.[key];
  const value = raw && typeof raw === 'object' && 'value' in raw ? raw.value : raw;
  return isNum(value) ? value : undefined;
}

/** One return component of an asset */
export function engineComponent(run: CalculateResponse | null, asset: string, key: string): number | undefined {
  const v = run?.results?.[asset as keyof CalculateResponse['results']]?.components?.[key];
  return isNum(v) ? v : undefined;
}

/** The nominal or income return of an asset */
export function engineReturn(
  run: CalculateResponse | null,
  asset: string,
  field: 'expected_return_nominal' | 'income_return'
): number | undefined {
  const v = run?.results?.[asset as keyof CalculateResponse['results']]?.[field];
  return isNum(v) ? v : undefined;
}
