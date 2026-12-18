'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Cell,
  ResponsiveContainer,
  LabelList,
  ReferenceLine,
} from 'recharts';
import { ArrowUpRight, Calculator, ExternalLink, Lock, Pencil } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { FX_COMPONENT, getAssetFormulas, getIncomeComponent, resolveComponent } from '@/lib/formulas';
import type { BreakdownContext, FormulaTerm } from '@/lib/formulas';
import { cn } from '@/lib/utils';
import { useInputStore } from '@/stores/inputStore';
import { useNavStore } from '@/stores/navStore';
import type { AssetClass, AssetResult, MacroDependency } from '@/lib/types';

interface AssetBreakdownProps {
  assetKey: AssetClass;
  result: AssetResult;
  isOpen: boolean;
}

// Waterfall chart component for visualizing return attribution
function WaterfallChart({ components }: { components: { name: string; value: number; color: string }[] }) {
  // Calculate cumulative values for waterfall effect
  let cumulative = 0;
  const data = components.map((comp, index) => {
    const start = cumulative;
    cumulative += comp.value;
    return {
      name: comp.name,
      value: comp.value,
      start,
      end: cumulative,
      color: comp.color,
      // For the bar chart, we need the actual bar height
      barValue: Math.abs(comp.value),
      isNegative: comp.value < 0,
    };
  });

  // Add total bar
  const total = cumulative;
  data.push({
    name: 'Total',
    value: total,
    start: 0,
    end: total,
    color: total >= 0 ? '#22c55e' : '#ef4444',
    barValue: Math.abs(total),
    isNegative: total < 0,
  });

  return (
    <div className="h-48 w-full mt-4">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          layout="vertical"
          margin={{ top: 5, right: 50, left: 80, bottom: 5 }}
        >
          <XAxis
            type="number"
            domain={['auto', 'auto']}
            tickFormatter={(value) => `${(value * 100).toFixed(1)}%`}
            fontSize={11}
          />
          <YAxis
            type="category"
            dataKey="name"
            fontSize={11}
            width={70}
          />
          <ReferenceLine x={0} stroke="#64748b" strokeDasharray="3 3" />
          <Bar dataKey="value" radius={[0, 4, 4, 0]}>
            {data.map((entry, index) => (
              <Cell key={`cell-${index}`} fill={entry.color} />
            ))}
            <LabelList
              dataKey="value"
              position="right"
              formatter={(value) => typeof value === 'number' ? `${(value * 100).toFixed(2)}%` : ''}
              fontSize={10}
              fill="#374151"
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

const CHIP_BASE =
  'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-colors';
const CHIP_INTERACTIVE =
  'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400';

function chipTone(term: FormulaTerm): string {
  if (term.status === 'override') {
    return 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100';
  }
  if (term.status === 'affected') {
    return 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100';
  }
  if (term.kind === 'input') {
    return 'bg-white text-slate-700 border-slate-300 hover:border-blue-400 hover:bg-blue-50 hover:text-blue-700';
  }
  if (term.kind === 'default') {
    return 'bg-slate-100 text-slate-600 border-dashed border-slate-300 hover:bg-slate-200';
  }
  return 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200';
}

// Opens the left-panel tab holding a term's input and focuses the field
function useGoToField() {
  const focusField = useNavStore((state) => state.focusField);

  return (term: FormulaTerm) => {
    if (!term.target) return;
    const enabledAdvanced = focusField(term.target);
    if (enabledAdvanced) {
      toast.info(`Advanced Mode switched on to show ${term.label}`);
    }
  };
}

/**
 * One formula term with its value.
 *  - input:      click jumps to the field in the left-hand panel
 *  - default:    click explains it is a fixed model default, with a link to the methodology
 *  - calculated: click explains how the model derives it
 */
function TermChip({ term }: { term: FormulaTerm }) {
  const goToField = useGoToField();
  const [open, setOpen] = useState(false);
  // Set while jumping to a field, so the closing popover does not pull focus back
  const navigating = useRef(false);

  const body = (
    <>
      <span>{term.label}:</span>
      <span className="font-semibold tabular-nums">{term.value}</span>
      {term.status === 'override' && <span className="text-blue-500">*</span>}
    </>
  );

  if (term.kind === 'input') {
    if (!term.target) {
      return <span className={cn(CHIP_BASE, chipTone(term))}>{body}</span>;
    }
    return (
      <button
        type="button"
        onClick={() => goToField(term)}
        title={`Edit in ${term.targetLabel}`}
        aria-label={`${term.label}: ${term.value}. Edit in ${term.targetLabel}`}
        className={cn(CHIP_BASE, CHIP_INTERACTIVE, chipTone(term))}
      >
        {body}
        <Pencil className="h-3 w-3 opacity-60" aria-hidden />
      </button>
    );
  }

  const isDefault = term.kind === 'default';
  const Icon = isDefault ? Lock : Calculator;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title={isDefault ? 'Model default: click for details' : 'Calculated value: click for details'}
          className={cn(CHIP_BASE, CHIP_INTERACTIVE, chipTone(term))}
        >
          {body}
          <Icon className="h-3 w-3 opacity-60" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="w-72 space-y-2 p-3 text-xs"
        onCloseAutoFocus={(event) => {
          if (navigating.current) {
            event.preventDefault();
            navigating.current = false;
          }
        }}
      >
        <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
          <Icon className="h-3.5 w-3.5" aria-hidden />
          {isDefault ? 'Model default' : 'Calculated value'}
        </p>
        <p className="text-slate-600">
          <span className="font-medium text-slate-800">
            {term.label} ({term.value})
          </span>{' '}
          {isDefault
            ? 'is a fixed model default. It cannot be changed from the input panel.'
            : 'is calculated by the model from the other terms rather than entered directly.'}
        </p>
        {term.note && <p className="text-slate-500">{term.note}</p>}
        {isDefault && term.methodologyHref && (
          <Button asChild size="sm" variant="outline" className="w-full">
            <Link href={term.methodologyHref} target="_blank" rel="noopener noreferrer">
              View defaults in methodology
              <ExternalLink aria-hidden />
            </Link>
          </Button>
        )}
        {!isDefault && term.target && (
          <Button
            size="sm"
            variant="outline"
            className="w-full"
            onClick={() => {
              navigating.current = true;
              setOpen(false);
              goToField(term);
            }}
          >
            Go to {term.targetLabel}
            <ArrowUpRight aria-hidden />
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

// Component detail card: value, formula, and every formula term with its value
function ComponentDetail({
  name,
  formula,
  description,
  value,
  terms,
  signed = true,
}: {
  name: string;
  formula: string[];
  description: string;
  value: number;
  terms: FormulaTerm[];
  /** Show a leading + on positive values (a contribution to the total) */
  signed?: boolean;
}) {
  return (
    <div className="bg-slate-50 rounded-lg p-3 space-y-2">
      <div className="flex items-center justify-between">
        <h5 className="font-medium text-slate-800">{name}</h5>
        <span className="font-semibold text-lg">
          {signed && value >= 0 ? '+' : ''}{(value * 100).toFixed(2)}%
        </span>
      </div>

      <div className="font-mono bg-white px-2 py-1.5 rounded border space-y-1">
        {formula.map((line, index) => (
          <p
            key={line}
            className={index === 0 ? 'text-sm text-slate-700' : 'text-xs text-slate-500'}
          >
            {line}
          </p>
        ))}
      </div>

      <p className="text-xs text-slate-500">{description}</p>

      {terms.length > 0 && (
        <div className="flex flex-wrap gap-2 mt-2">
          {terms.map((term) => (
            <TermChip key={term.id} term={term} />
          ))}
        </div>
      )}
    </div>
  );
}

// Format input values nicely
function formatInputValue(value: any): string {
  if (value === undefined || value === null) return '—';
  if (typeof value === 'number') {
    // Detect if it's a percentage (small decimal) or a ratio
    if (Math.abs(value) < 1) {
      return `${(value * 100).toFixed(2)}%`;
    }
    return value.toFixed(2);
  }
  return String(value);
}

// Format macro input key for display
function formatMacroInputKey(key: string): string {
  const parts = key.split('.');
  if (parts.length === 2) {
    const region = parts[0].toUpperCase();
    const field = parts[1]
      .replace(/_/g, ' ')
      .replace(/\b\w/g, c => c.toUpperCase())
      .replace('Rgdp', 'GDP')
      .replace('Tbill', 'T-Bill');
    return `${region} ${field}`;
  }
  return key;
}

// Macro Dependencies display component
function MacroDependencies({ 
  dependencies 
}: { 
  dependencies: Record<string, MacroDependency> 
}) {
  if (!dependencies || Object.keys(dependencies).length === 0) return null;
  
  const hasOverrides = Object.values(dependencies).some(
    d => d.source === 'override' || d.source === 'affected_by_override'
  );
  
  return (
    <div className="mt-4 pt-4 border-t border-slate-200">
      <h4 className="text-sm font-semibold text-slate-700 mb-3 flex items-center gap-2">
        <span>Macro Dependencies</span>
        {hasOverrides && (
          <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200 text-xs">
            Affected by Override
          </Badge>
        )}
      </h4>
      
      <div className="space-y-2">
        {Object.entries(dependencies).map(([key, dep]) => {
          const isOverride = dep.source === 'override';
          const isAffected = dep.source === 'affected_by_override';
          const hasChange = isOverride || isAffected;
          
          return (
            <div 
              key={key}
              className={`flex items-start justify-between p-3 rounded-lg ${
                isOverride 
                  ? 'bg-blue-50 border border-blue-200' 
                  : isAffected
                  ? 'bg-amber-50 border border-amber-200'
                  : 'bg-slate-50'
              }`}
            >
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-slate-800">
                    {formatMacroInputKey(dep.macro_input)}
                  </span>
                  {isOverride && (
                    <Badge className="bg-blue-100 text-blue-700 border-blue-300 text-xs">
                      Override
                    </Badge>
                  )}
                  {isAffected && (
                    <Badge className="bg-amber-100 text-amber-700 border-amber-300 text-xs">
                      Affected
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-1">{dep.impact_description}</p>
              </div>
              <div className="text-right ml-4">
                <span className={`text-sm font-mono ${hasChange ? 'font-semibold' : ''}`}>
                  {formatInputValue(dep.value_used)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function AssetBreakdown({ assetKey, result, isOpen }: AssetBreakdownProps) {
  const equityModelType = useInputStore((state) => state.equityModelType);
  const baseCurrency = useInputStore((state) => state.baseCurrency);
  const formulas = getAssetFormulas(equityModelType);
  const formula = formulas[assetKey];

  // Currency adjustment for assets not denominated in the base currency
  const fxReturn = result.components?.['fx_return'];
  const hasFx = fxReturn !== undefined && Math.abs(fxReturn) > 0.0001;

  // Build component data with actual values from result
  const componentData = useMemo(() => {
    if (!formula || !result.components) return [];

    const context: BreakdownContext = {
      assetKey,
      baseCurrency,
      inputs: result.inputs_used || {},
      macroDeps: result.macro_dependencies || {},
    };

    const components = hasFx ? [...formula.components, FX_COMPONENT] : formula.components;

    return components.map((comp) => {
      const rawValue = result.components[comp.key] || 0;
      // Negate subtracted components (e.g., credit_loss is returned as positive but subtracted in the formula)
      const value = comp.subtract ? -Math.abs(rawValue) : rawValue;
      return {
        key: comp.key,
        name: comp.name,
        value,
        color: comp.color,
        ...resolveComponent(comp, context),
      };
    });
  }, [assetKey, baseCurrency, formula, hasFx, result]);

  // Income return: absent when the API predates the field
  const income = useMemo(() => {
    if (result.income_return === undefined) return null;
    const context: BreakdownContext = {
      assetKey,
      baseCurrency,
      inputs: result.inputs_used || {},
      macroDeps: result.macro_dependencies || {},
    };
    return {
      value: result.income_return,
      ...resolveComponent(getIncomeComponent(assetKey), context),
    };
  }, [assetKey, baseCurrency, result]);

  if (!isOpen || !formula) return null;

  return (
    <div className="bg-gradient-to-r from-slate-50 to-slate-100 border-t border-slate-200 px-6 py-5 animate-in slide-in-from-top-2 duration-200">
      {/* Main Formula */}
      <div className="mb-4">
        <h4 className="text-sm font-semibold text-slate-700 mb-1">Return Formula</h4>
        <p className="text-base font-mono text-slate-800 bg-white px-3 py-2 rounded-lg border border-slate-200 inline-block">
          {formula.mainFormula}
          {hasFx && ' + FX Return'}
        </p>
        <p className="text-xs text-slate-500 mt-1">{formula.description}</p>
      </div>

      {/* Waterfall Chart */}
      <div className="mb-4">
        <h4 className="text-sm font-semibold text-slate-700 mb-1">Return Attribution</h4>
        <WaterfallChart components={componentData} />
      </div>

      {/* Component Details */}
      <div className="space-y-3">
        <div>
          <h4 className="text-sm font-semibold text-slate-700">Component Breakdown</h4>
          <p className="text-xs text-slate-500 mt-0.5">
            Every term in a formula is listed with its value. Click one to see where it comes from.
          </p>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {componentData.map((comp) => (
            <ComponentDetail
              key={comp.key}
              name={comp.name}
              formula={comp.formula}
              description={comp.description}
              value={comp.value}
              terms={comp.terms}
            />
          ))}
        </div>
      </div>

      {/* Income Return */}
      {income && (
        <div className="mt-4 pt-4 border-t border-slate-200 space-y-3">
          <div>
            <h4 className="text-sm font-semibold text-slate-700">Income Return</h4>
            <p className="text-xs text-slate-500 mt-0.5">
              The part of the nominal return expected to be paid out as cash. It is already included in the total above, not added to it.
            </p>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <ComponentDetail
              name="Income Return"
              formula={income.formula}
              description={income.description}
              value={income.value}
              terms={income.terms}
              signed={false}
            />
          </div>
        </div>
      )}

      {/* Macro Dependencies */}
      <MacroDependencies dependencies={result.macro_dependencies || {}} />

      {/* Legend */}
      <div className="mt-4 pt-3 border-t border-slate-200 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500">
        <span className="flex items-center gap-1">
          <Pencil className="h-3 w-3" aria-hidden />
          Input: click to edit it in the left panel
        </span>
        <span className="flex items-center gap-1">
          <Lock className="h-3 w-3" aria-hidden />
          Model default: click for details
        </span>
        <span className="flex items-center gap-1">
          <Calculator className="h-3 w-3" aria-hidden />
          Calculated: click to see how
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-blue-500" />
          <span className="text-blue-600">*</span> = User override
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-amber-500" />
          Affected by macro override
        </span>
      </div>
    </div>
  );
}
