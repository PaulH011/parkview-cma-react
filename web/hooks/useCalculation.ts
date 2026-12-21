/**
 * Hook for managing CME calculations
 */

'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useInputStore } from '@/stores/inputStore';
import { calculateFull } from '@/lib/api';
import type { CalculateResponse } from '@/lib/types';

interface UseCalculationResult {
  results: CalculateResponse | null;
  baseResults: CalculateResponse | null;
  isLoading: boolean;
  error: string | null;
  calculate: () => Promise<void>;
}

export function useCalculation(): UseCalculationResult {
  const [results, setResults] = useState<CalculateResponse | null>(null);
  const [baseResults, setBaseResults] = useState<CalculateResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { getOverrides, baseCurrency, equityModelType } = useInputStore();
  // Requests can be slow while the server starts, so an older one may finish
  // after a newer one: only the latest request's results are shown
  const latestRequest = useRef(0);

  const calculate = useCallback(async () => {
    const request = ++latestRequest.current;
    setIsLoading(true);
    setError(null);

    try {
      const overrides = getOverrides();

      // Calculate current scenario and base case in parallel
      const [currentResults, defaultResults] = await Promise.all([
        calculateFull(overrides, baseCurrency, 'Current Scenario', equityModelType),
        calculateFull(undefined, baseCurrency, 'Defaults', equityModelType),
      ]);

      if (request !== latestRequest.current) return;
      setResults(currentResults);
      setBaseResults(defaultResults);
    } catch (err) {
      if (request !== latestRequest.current) return;
      setError(err instanceof Error ? err.message : 'Calculation failed');
    } finally {
      if (request === latestRequest.current) setIsLoading(false);
    }
  }, [getOverrides, baseCurrency, equityModelType]);

  // Auto-calculate on mount and when currency changes
  useEffect(() => {
    calculate();
  }, [baseCurrency]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    results,
    baseResults,
    isLoading,
    error,
    calculate,
  };
}
