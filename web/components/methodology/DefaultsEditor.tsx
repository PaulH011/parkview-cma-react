/**
 * Admin editing of the default assumptions on the methodology page.
 *
 * The Default Assumptions tables render each default through <DefaultField>.
 * Normally it shows the formatted value; in edit mode (admin only) it shows an
 * input holding the stored value (percentage points, years or ratio). Saving
 * sends the changed values to /api/admin/edit-defaults, which records them in
 * the refresh history. Together with the quarterly refresh apply and the
 * revert, this is the only way the defaults change.
 */

'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { editDefaults } from '@/lib/api';

type Flat = Record<string, number>;

interface EditorContextValue {
  editing: boolean;
  values: Flat;
  drafts: Record<string, string>;
  setDraft: (path: string, text: string) => void;
}

const EditorContext = createContext<EditorContextValue>({
  editing: false,
  values: {},
  drafts: {},
  setDraft: () => {},
});

/** Nested defaults -> { "macro.us.current_tbill": 3.6, ... } (numbers only) */
export function flattenDefaults(obj: unknown, prefix = '', out: Flat = {}): Flat {
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const path = prefix ? `${prefix}.${k}` : k;
      if (typeof v === 'number' && Number.isFinite(v)) out[path] = v;
      else if (v && typeof v === 'object') flattenDefaults(v, path, out);
    }
  }
  return out;
}

const parse = (text: string) => (text.trim() === '' ? NaN : Number(text));

/** The values the admin changed, and the inputs that don't hold a number */
function pending(values: Flat, drafts: Record<string, string>) {
  const changes: { key: string; old: number | undefined; new_value: number }[] = [];
  const invalid: string[] = [];
  for (const [key, text] of Object.entries(drafts)) {
    const v = parse(text);
    if (!Number.isFinite(v)) invalid.push(key);
    else if (values[key] === undefined || Math.abs(v - values[key]) > 1e-9)
      changes.push({ key, old: values[key], new_value: v });
  }
  return { changes, invalid };
}

const SECTIONS: Record<string, string> = {
  macro: 'Macro',
  bonds: 'Bonds',
  equity: 'Equity (RA)',
  equity_gk: 'Equity (GK)',
  absolute_return: 'Absolute Return',
};
const PARTS: Record<string, string> = {
  us: 'US', eurozone: 'Eurozone', japan: 'Japan', em: 'EM', switzerland: 'Switzerland',
  europe: 'Europe', global: 'Global', hy: 'High Yield', inflation_linked: 'Inflation Linked',
  usd: 'USD', eur: 'EUR', chf: 'CHF',
};
const FIELDS: Record<string, string> = {
  my_ratio: 'MY Ratio', current_tbill: 'Current T-Bill', current_caey: 'Current CAEY',
  fair_caey: 'Fair CAEY', real_eps_growth: 'Country Real EPS Growth', current_pe: 'Current Forward P/E',
  target_pe: 'Target P/E', revenue_gdp_wedge: 'Revenue-GDP Wedge', coupon_rate: 'Avg Coupon', price: 'Avg Price',
};

/** "bonds.global.usd.duration" -> "Bonds Global USD Duration" */
export function fieldLabel(path: string) {
  const parts = path.split('.');
  const field = parts[parts.length - 1];
  const name = FIELDS[field] ?? field.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  return [SECTIONS[parts[0]] ?? parts[0], ...parts.slice(1, -1).map((p) => PARTS[p] ?? p), name].join(' ');
}

/** One default: its formatted value, or an input in edit mode */
export function DefaultField({
  path,
  format,
  unit = '',
}: {
  path: string;
  format: (v: unknown) => string;
  unit?: string;
}) {
  const { editing, values, drafts, setDraft } = useContext(EditorContext);
  const current = values[path];
  if (!editing) return <>{format(current)}</>;
  const text = drafts[path] ?? (current === undefined ? '' : String(current));
  const v = parse(text);
  const invalid = !Number.isFinite(v);
  const changed = !invalid && current !== undefined && Math.abs(v - current) > 1e-9;
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <input
        type="text"
        inputMode="decimal"
        value={text}
        aria-label={fieldLabel(path)}
        title={changed ? `${fieldLabel(path)}: was ${current}` : fieldLabel(path)}
        onChange={(e) => setDraft(path, e.target.value)}
        className={`w-16 rounded border px-1 py-0.5 text-right text-sm tabular-nums text-slate-900 ${
          invalid ? 'border-red-500 bg-red-50' : changed ? 'border-amber-500 bg-amber-50' : 'border-slate-300 bg-white'
        }`}
      />
      {unit && <span className="text-xs text-slate-500">{unit}</span>}
    </span>
  );
}

/**
 * Several defaults in one cell (e.g. USD / EUR / CHF): "a / b / c" normally,
 * one labelled input per line in edit mode.
 */
export function DefaultFieldGroup({
  items,
  format,
  unit = '',
}: {
  items: { label: string; path: string }[];
  format: (v: unknown) => string;
  unit?: string;
}) {
  const { editing, values } = useContext(EditorContext);
  if (!editing) return <>{items.map((it) => format(values[it.path])).join(' / ')}</>;
  return (
    <span className="inline-flex flex-col items-end gap-1">
      {items.map((it) => (
        <span key={it.path} className="inline-flex items-center gap-1">
          <span className="text-xs text-slate-500">{it.label}</span>
          <DefaultField path={it.path} format={format} unit={unit} />
        </span>
      ))}
    </span>
  );
}

/**
 * Wraps the Default Assumptions section: provides the values to the fields and
 * shows the edit controls to the admin.
 */
export function DefaultsEditor({
  defaults,
  isAdmin,
  onSaved,
  children,
}: {
  /** The defaults in use (the /api/defaults/all shape, with equity_gk) */
  defaults: unknown;
  isAdmin: boolean;
  /** Called after a save, to reload the page's figures */
  onSaved: () => void;
  children: ReactNode;
}) {
  const values = useMemo(() => flattenDefaults(defaults), [defaults]);
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const { changes, invalid } = pending(values, drafts);
  const ready = Object.keys(values).length > 0;

  const context = useMemo<EditorContextValue>(
    () => ({
      editing,
      values,
      drafts,
      setDraft: (path, text) => setDrafts((prev) => ({ ...prev, [path]: text })),
    }),
    [editing, values, drafts]
  );

  const stop = () => {
    setEditing(false);
    setDrafts({});
    setReviewing(false);
    setError(null);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const result = await editDefaults(changes.map(({ key, new_value }) => ({ key, new_value })));
      stop();
      setMessage(
        `Saved ${result.changes_applied} change${result.changes_applied === 1 ? '' : 's'}. The calculator and this page now use the new defaults, and the change is in the refresh history.`
      );
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the defaults');
    } finally {
      setSaving(false);
    }
  };

  return (
    <EditorContext.Provider value={context}>
      {isAdmin && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          {!editing ? (
            <Button
              variant="outline"
              size="sm"
              disabled={!ready}
              onClick={() => {
                setMessage(null);
                setEditing(true);
              }}
            >
              <Pencil className="h-4 w-4 mr-1" />
              Edit defaults
            </Button>
          ) : (
            <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">
              Editing the defaults (admin). Type a value in the units shown; changed values turn amber. Figures
              the model computes (forecasts, current term premium, credit loss, CAPE) update after you save.
              Model constants and volatilities are fixed in the code.
            </p>
          )}
          {message && <p className="text-sm text-green-700">{message}</p>}
        </div>
      )}

      {children}

      {editing && (
        <div className="sticky bottom-0 z-20 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-t-lg border border-slate-300 bg-white px-4 py-3 shadow-lg">
          <span className="text-sm text-slate-700">
            {changes.length === 0 ? 'No changes yet' : `${changes.length} change${changes.length === 1 ? '' : 's'}`}
            {invalid.length > 0 && (
              <span className="text-red-600">
                {' '}
                · {invalid.length} input{invalid.length === 1 ? ' is' : 's are'} not a number
              </span>
            )}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={stop}>
              <X className="h-4 w-4 mr-1" />
              Cancel
            </Button>
            <Button size="sm" disabled={changes.length === 0 || invalid.length > 0} onClick={() => setReviewing(true)}>
              <Check className="h-4 w-4 mr-1" />
              Review and save
            </Button>
          </div>
        </div>
      )}

      <Dialog open={reviewing} onOpenChange={(open) => !saving && setReviewing(open)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Save {changes.length} default{changes.length === 1 ? '' : 's'}?</DialogTitle>
            <DialogDescription>
              The calculator uses the new values for everyone straight away. The change is recorded in the refresh
              history on the admin page.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-72 overflow-y-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-slate-500">
                  <th className="py-1 pr-2 font-medium">Assumption</th>
                  <th className="py-1 pr-2 text-right font-medium">Before</th>
                  <th className="py-1 text-right font-medium">After</th>
                </tr>
              </thead>
              <tbody>
                {changes.map((c) => (
                  <tr key={c.key} className="border-t border-slate-200">
                    <td className="py-1 pr-2">{fieldLabel(c.key)}</td>
                    <td className="py-1 pr-2 text-right tabular-nums text-slate-500">{c.old ?? '—'}</td>
                    <td className="py-1 text-right tabular-nums font-medium">{c.new_value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setReviewing(false)} disabled={saving}>
              Back
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? 'Saving…' : 'Save defaults'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </EditorContext.Provider>
  );
}
