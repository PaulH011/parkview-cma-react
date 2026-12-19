'use client';

import type { ReactNode } from 'react';
import { Calculator } from 'lucide-react';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';

/** One term of a linked field's formula, in percent */
export interface LinkedTerm {
  label: string;
  value: number;
  defaultValue: number;
  /** An input the user enters (blue when changed), not a value the model calculates (amber) */
  isInput?: boolean;
  /** A calculated value the user typed over (blue when changed) */
  setByUser?: boolean;
  /** The inputs the user changed that moved this term (defaults to label) */
  cause?: string | string[];
  /** How to show it (default: percent) */
  format?: 'pct' | 'number';
}

const EPS = 0.005;

const moved = (a: number, b: number) => Math.abs(a - b) >= EPS;

function show(value: number, format: LinkedTerm['format'] = 'pct'): string {
  return format === 'number' ? value.toFixed(2) : `${value.toFixed(2)}%`;
}

const signed = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(2)}`;

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function termTone(t: LinkedTerm): string {
  if (!moved(t.value, t.defaultValue)) return 'text-slate-700';
  return t.isInput || t.setByUser ? 'text-blue-700 font-semibold' : 'text-amber-700 font-semibold';
}

/**
 * A field whose value the model calculates from other inputs (e.g. E[T-Bill]
 * from E[Inflation]). Hovering shows the formula with each input now and by
 * default; a line under the box says when another change moved it.
 */
export function LinkedField({
  label,
  name,
  formula,
  terms,
  steps = [],
  formulaValue,
  defaultValue,
  setByUser,
  userValue,
  onUseFormula,
  explain = [],
  children,
}: {
  label: string;
  /** Short name, e.g. "E[T-Bill Rate]" */
  name: string;
  formula: string[];
  terms: LinkedTerm[];
  /** Intermediate results, e.g. Long-Term T-Bill */
  steps?: LinkedTerm[];
  formulaValue: number;
  defaultValue: number;
  /** The user typed a value, so the model uses it instead of the formula */
  setByUser: boolean;
  userValue: number;
  /** Go back to the formula value */
  onUseFormula?: () => void;
  /** How the changes flowed through the formula, one line each */
  explain?: string[];
  children: ReactNode;
}) {
  const delta = formulaValue - defaultValue;
  const knockOn = !setByUser && moved(formulaValue, defaultValue);
  const differsFromFormula = setByUser && moved(userValue, formulaValue);
  const causes = [
    ...new Set(
      [...terms, ...steps.filter((s) => s.isInput)]
        .filter((t) => moved(t.value, t.defaultValue))
        .flatMap((t) => {
          const c = typeof t.cause === 'string' ? [t.cause] : (t.cause ?? []);
          return c.length > 0 ? c : [t.label];
        }),
    ),
  ];
  const causeText = causes.length > 0 ? `your change to ${joinList(causes)}` : 'your changes';
  const resultTone = setByUser ? 'text-slate-400 line-through' : knockOn ? 'text-amber-700' : 'text-slate-800';

  return (
    <HoverCard openDelay={250} closeDelay={150}>
      <HoverCardTrigger asChild>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label className="text-xs">{label}</Label>
            <Calculator className="h-3.5 w-3.5 text-slate-400" aria-hidden />
          </div>
          {children}
          {knockOn && (
            <p className="text-xs text-amber-700">
              {delta > 0 ? '↑' : '↓'} {signed(delta)} pts from {causeText}
            </p>
          )}
          {differsFromFormula && (
            <p className="text-xs text-blue-600">Set by you · the formula gives {show(formulaValue)}</p>
          )}
        </div>
      </HoverCardTrigger>
      <HoverCardContent side="right" align="start" className="w-80">
        <p className="text-sm font-semibold text-slate-800">How {name} is calculated</p>
        <div className="mt-1.5 space-y-0.5 rounded bg-slate-50 px-2 py-1.5 font-mono text-[11px] text-slate-600">
          {formula.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>

        <table className="mt-2 w-full text-xs tabular-nums">
          <thead>
            <tr className="text-slate-400">
              <th className="py-1 text-left font-normal" />
              <th className="py-1 text-right font-normal">Now</th>
              <th className="py-1 text-right font-normal">Default</th>
            </tr>
          </thead>
          <tbody>
            {terms.map((t) => (
              <tr key={t.label}>
                <td className="py-0.5 text-slate-600">{t.label}</td>
                <td className={`py-0.5 text-right ${termTone(t)}`}>{show(t.value, t.format)}</td>
                <td className="py-0.5 text-right text-slate-400">
                  {moved(t.value, t.defaultValue) ? show(t.defaultValue, t.format) : ''}
                </td>
              </tr>
            ))}
            {steps.map((t, i) => (
              <tr key={t.label} className={i === 0 ? 'border-t border-slate-100' : ''}>
                <td className="py-0.5 text-slate-600">{t.label}</td>
                <td className={`py-0.5 text-right ${termTone(t)}`}>{show(t.value, t.format)}</td>
                <td className="py-0.5 text-right text-slate-400">
                  {moved(t.value, t.defaultValue) ? show(t.defaultValue, t.format) : ''}
                </td>
              </tr>
            ))}
            <tr className="border-t border-slate-200 font-medium">
              <td className="py-1 text-slate-800">= {name}</td>
              <td className={`py-1 text-right ${resultTone}`}>{show(formulaValue)}</td>
              <td className="py-1 text-right text-slate-400">{moved(formulaValue, defaultValue) ? show(defaultValue) : ''}</td>
            </tr>
          </tbody>
        </table>

        {knockOn && (
          <p className="mt-2 text-xs text-amber-700">
            You didn&apos;t change {name} itself: {causeText} moved it by {signed(delta)} pts.
          </p>
        )}
        {moved(formulaValue, defaultValue) && explain.length > 0 && (
          <div className="mt-1 space-y-0.5 text-[11px] text-slate-500">
            {explain.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        )}
        {setByUser && (
          <div className="mt-2 border-t border-slate-100 pt-2">
            <p className="text-xs text-blue-700">
              You set {name} to {show(userValue)}, so the model uses that instead of the formula.
            </p>
            {onUseFormula && differsFromFormula && (
              <Button size="sm" variant="outline" className="mt-2 h-7 text-xs" onClick={onUseFormula}>
                Use the formula ({show(formulaValue)})
              </Button>
            )}
          </div>
        )}
        {(causes.length > 0 || setByUser) && (
          <p className="mt-2 text-[11px] text-slate-400">
            <span className="text-blue-600">Blue</span>: changed by you ·{' '}
            <span className="text-amber-600">amber</span>: knock-on
          </p>
        )}
      </HoverCardContent>
    </HoverCard>
  );
}
