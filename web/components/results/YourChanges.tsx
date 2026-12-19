'use client';

import { useMemo, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronUp, ListChecks } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useInputStore } from '@/stores/inputStore';
import { INPUT_DISPLAY_NAMES } from '@/lib/formulas';
import { MACRO_FIELD_NAMES } from '@/lib/constants';
import type { CalculateResponse, MacroRegion } from '@/lib/types';

/** Inputs shown as plain numbers (years, ratios, betas, price); every other input is a percentage */
const PLAIN_KEYS = new Set([
  'duration',
  'maturity',
  'price',
  'my_ratio',
  'current_pe',
  'target_pe',
  'inflation_beta',
  'beta_market',
  'beta_size',
  'beta_value',
  'beta_profitability',
  'beta_investment',
  'beta_momentum',
]);

const MACRO_REGIONS: { key: MacroRegion; label: string }[] = [
  { key: 'us', label: 'US' },
  { key: 'eurozone', label: 'Eurozone' },
  { key: 'japan', label: 'Japan' },
  { key: 'em', label: 'EM' },
  { key: 'switzerland', label: 'Switzerland' },
];

/** The 10-year forecasts the engine reports, keyed by their Macro tab field */
const FORECASTS = [
  { field: 'inflation_forecast', result: 'inflation' },
  { field: 'rgdp_growth', result: 'rgdp_growth' },
  { field: 'tbill_forecast', result: 'tbill_rate' },
] as const;

const EQUITY_LABELS = { us: 'US', europe: 'Europe', japan: 'Japan', em: 'EM' } as const;

interface Change {
  key: string;
  label: string;
  from?: string;
  to: string;
}

interface Group {
  id: string;
  label: string;
  changes: Change[];
}

type Values = object | undefined;

function label(key: string): string {
  return (
    MACRO_FIELD_NAMES[key] ||
    INPUT_DISPLAY_NAMES[key] ||
    key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

/** Formats a value in the units the input panel uses */
function format(key: string, value: unknown): string | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  if (PLAIN_KEYS.has(key)) return Number.isInteger(value) ? String(value) : value.toFixed(2);
  return `${value.toFixed(2)}%`;
}

function group(id: string, groupLabel: string, keys: string[], current: Values, defaults: Values): Group | null {
  const now = current as Record<string, unknown> | undefined;
  const before = defaults as Record<string, unknown> | undefined;
  const changes = keys
    .map((key) => ({
      key,
      label: label(key),
      from: format(key, before?.[key]),
      to: format(key, now?.[key]) ?? '',
    }))
    .filter((c) => c.to);
  return changes.length > 0 ? { id, label: groupLabel, changes } : null;
}

/**
 * One card for the scenario: the inputs the user changed (default → their value)
 * and the forecasts the model recalculated as a result. The effect on each
 * return is in the table's "vs Default" column.
 */
export function YourChanges({
  results,
  baseResults,
}: {
  results: CalculateResponse | null;
  baseResults: CalculateResponse | null;
}) {
  const [expanded, setExpanded] = useState(true);

  const macro = useInputStore((s) => s.macro);
  const bonds = useInputStore((s) => s.bonds);
  const equity = useInputStore((s) => s.equity);
  const equityGK = useInputStore((s) => s.equityGK);
  const equityModelType = useInputStore((s) => s.equityModelType);
  const absoluteReturn = useInputStore((s) => s.absoluteReturn);
  const getOverrides = useInputStore((s) => s.getOverrides);
  const getActiveDefaults = useInputStore((s) => s.getActiveDefaults);
  const getActiveGKDefaults = useInputStore((s) => s.getActiveGKDefaults);

  const { mine, knockOn } = useMemo(() => {
    const overrides = getOverrides();
    const defaults = getActiveDefaults();
    const gkDefaults = getActiveGKDefaults();
    const mine: Group[] = [];
    const add = (g: Group | null) => g && mine.push(g);
    const baseForecasts = baseResults?.macro_forecasts;

    for (const { key: region, label: regionLabel } of MACRO_REGIONS) {
      const changed = overrides.macro?.[region];
      if (!changed) continue;
      // A 10-year forecast's default is what the model computes from the default inputs
      const regionDefaults: Record<string, unknown> = { ...defaults.macro[region] };
      for (const f of FORECASTS) {
        const base = baseForecasts?.[region]?.[f.result];
        regionDefaults[f.field] = typeof base === 'number' ? base * 100 : undefined;
      }
      add(group(`macro.${region}`, `Macro · ${regionLabel}`, Object.keys(changed), macro[region], regionDefaults));
    }

    for (const regime of ['usd', 'eur', 'chf'] as const) {
      const changed = overrides.bonds_global?.[regime];
      if (changed) {
        add(group(`bonds_global.${regime}`, `Bonds · Global (${regime.toUpperCase()})`, Object.keys(changed),
          bonds.global[regime], defaults.bonds.global[regime]));
      }
    }
    if (overrides.bonds_hy) {
      add(group('bonds_hy', 'Bonds · High Yield', Object.keys(overrides.bonds_hy), bonds.hy, defaults.bonds.hy));
    }
    if (overrides.bonds_em) {
      add(group('bonds_em', 'Bonds · EM', Object.keys(overrides.bonds_em), bonds.em, defaults.bonds.em));
    }
    for (const regime of ['usd', 'eur'] as const) {
      const changed = overrides.inflation_linked?.[regime];
      if (changed) {
        add(group(`inflation_linked.${regime}`, `Bonds · Inflation-Linked (${regime.toUpperCase()})`, Object.keys(changed),
          bonds.inflation_linked[regime], defaults.bonds.inflation_linked[regime]));
      }
    }
    for (const region of ['us', 'europe', 'japan', 'em'] as const) {
      const changed = overrides[`equity_${region}`];
      if (!changed) continue;
      const gk = equityModelType === 'gk';
      add(group(`equity_${region}`, `Equity · ${EQUITY_LABELS[region]}`, Object.keys(changed),
        (gk ? equityGK[region] : equity[region]),
        (gk ? gkDefaults[region] : defaults.equity[region])));
    }
    if (overrides.absolute_return) {
      add(group('absolute_return', 'Absolute Return', Object.keys(overrides.absolute_return),
        absoluteReturn, defaults.absolute_return));
    }

    // Forecasts the model recalculated: any 10-year forecast that moved and wasn't set directly
    const knockOn: Group[] = [];
    for (const { key: region, label: regionLabel } of MACRO_REGIONS) {
      const now = results?.macro_forecasts?.[region];
      const base = baseForecasts?.[region];
      if (!now || !base) continue;
      const changes: Change[] = [];
      for (const f of FORECASTS) {
        const setDirectly = (overrides.macro?.[region] as Record<string, unknown> | undefined)?.[f.field];
        if (setDirectly !== undefined) continue;
        const from = format(f.field, base[f.result] * 100);
        const to = format(f.field, now[f.result] * 100);
        if (from && to && from !== to) changes.push({ key: f.field, label: label(f.field), from, to });
      }
      if (changes.length > 0) knockOn.push({ id: `knock.${region}`, label: `Macro · ${regionLabel}`, changes });
    }

    return { mine, knockOn };
    // The store values are listed so the card updates as inputs change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [macro, bonds, equity, equityGK, equityModelType, absoluteReturn, results, baseResults, getOverrides]);

  const count = mine.reduce((sum, g) => sum + g.changes.length, 0);
  if (count === 0) return null;

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2 text-slate-800">
            <ListChecks className="h-5 w-5 text-slate-500" />
            Your changes
            <Badge variant="secondary" className="ml-1 text-xs">
              {count}
            </Badge>
          </CardTitle>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setExpanded((prev) => !prev)}
            className="h-8 w-8 p-0"
            aria-label={expanded ? 'Collapse your changes' : 'Expand your changes'}
          >
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
        </div>
      </CardHeader>
      {expanded && (
        <CardContent className="pt-0 space-y-4">
          <ChangeList title="Changed by you" tone="blue" groups={mine} />
          {knockOn.length > 0 && (
            <ChangeList title="Knock-on effects" hint="recalculated by the model" tone="amber" groups={knockOn} />
          )}
          <p className="text-xs text-slate-500">The vs Default column above shows the effect on each return.</p>
        </CardContent>
      )}
    </Card>
  );
}

function ChangeList({
  title,
  hint,
  tone,
  groups,
}: {
  title: string;
  hint?: string;
  tone: 'blue' | 'amber';
  groups: Group[];
}) {
  const dot = tone === 'blue' ? 'bg-blue-500' : 'bg-amber-500';
  const value = tone === 'blue' ? 'text-blue-700' : 'text-amber-700';
  return (
    <section>
      <h3 className="flex items-center gap-2 text-xs font-semibold text-slate-600 mb-2">
        <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden />
        {title}
        {hint && <span className="font-normal text-slate-400">· {hint}</span>}
      </h3>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3">
        {groups.map((g) => (
          <div key={g.id}>
            <p className="text-xs text-slate-500 mb-1">{g.label}</p>
            <ul className="rounded-md border border-slate-100 bg-slate-50 divide-y divide-slate-100">
              {g.changes.map((c) => (
                <li key={c.key} className="flex items-center justify-between gap-3 px-3 py-1.5">
                  <span className="text-sm text-slate-700 truncate">{c.label}</span>
                  <span className="text-sm tabular-nums whitespace-nowrap">
                    {c.from && (
                      <>
                        <span className="text-slate-400">{c.from}</span>
                        <ArrowRight className="inline h-3 w-3 mx-1 text-slate-400" aria-label="to" />
                      </>
                    )}
                    <span className={`font-semibold ${value}`}>{c.to}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
