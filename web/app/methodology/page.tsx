'use client';

import { useState, useSyncExternalStore, type ReactNode } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, BookOpen, Calculator, TrendingUp, Building2, BarChart3, Target, Table, Coins } from 'lucide-react';
import {
  useMethodologyData,
  pct,
  dec,
  signedDec,
  num,
  fixed,
  times,
  sumLine,
  engineValue,
  engineReturn,
} from '@/hooks/useMethodologyData';
import type { MacroRegion, MacroInputs, EquityRegion } from '@/lib/types';
import { DefaultField, DefaultFieldGroup, DefaultsEditor } from '@/components/methodology/DefaultsEditor';
import { useAuthStore } from '@/stores/authStore';

// Tabs of the Default Assumptions section, addressable as ?defaults=<key>
// (the dashboard's breakdown links here, e.g. ?defaults=constants#default-assumptions)
const DEFAULTS_TABS: Record<string, string> = {
  macro: 'macro-defaults',
  bonds: 'bonds-defaults',
  equity: 'equity-defaults',
  alt: 'alt-defaults',
  constants: 'constants-defaults',
  vol: 'vol-defaults',
};

// Regions and regimes in the order the tables show them
const MACRO_REGIONS: [MacroRegion, string][] = [
  ['us', 'US'],
  ['eurozone', 'EZ'],
  ['japan', 'JP'],
  ['em', 'EM'],
  ['switzerland', 'CH'],
];
const EQUITY_REGIONS: EquityRegion[] = ['us', 'europe', 'japan', 'em'];
const EQUITY_NAMES: Record<EquityRegion, string> = { us: 'US', europe: 'Europe', japan: 'Japan', em: 'EM' };
const GLOBAL_REGIMES = ['usd', 'eur', 'chf'] as const;

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const neg = (v: number | undefined) => (v === undefined ? undefined : -v);
const addAll = (vs: (number | undefined)[]) =>
  vs.every((v) => v !== undefined) ? (vs as number[]).reduce((a, b) => a + b, 0) : undefined;

/** Table rows of live values: a label and one cell per column */
function ValueRows({ rows, stripe = 'bg-slate-50' }: { rows: [ReactNode, ReactNode[]][]; stripe?: string }) {
  return (
    <>
      {rows.map(([label, cells], i) => (
        <tr key={i} className={i % 2 ? `border-b ${stripe}` : 'border-b'}>
          <td className="p-2 font-medium">{label}</td>
          {cells.map((cell, j) => (
            <td key={j} className="p-2 text-right">{cell}</td>
          ))}
        </tr>
      ))}
    </>
  );
}

// The query string does not change while the page is open
const subscribeToNothing = () => () => {};
const getSearch = () => window.location.search;
const getServerSearch = () => '';

export default function MethodologyPage() {
  // Read on the client only, so the server-rendered markup still hydrates cleanly
  const search = useSyncExternalStore(subscribeToNothing, getSearch, getServerSearch);
  const requestedTab = DEFAULTS_TABS[new URLSearchParams(search).get('defaults') ?? ''];
  const [selectedTab, setSelectedTab] = useState<string | null>(null);
  const defaultsTab = selectedTab ?? requestedTab ?? 'macro-defaults';

  // Every default and worked example on this page is read from the API, so the page
  // shows the values the calculator uses (built in, or saved by the quarterly refresh)
  type GlobalField = 'current_yield' | 'duration' | 'maturity' | 'fair_term_premium' | 'coupon_rate' | 'price';
  const live = useMethodologyData();
  const { d, gk, usd, usdGK, eur, chf } = live;
  const isSuperUser = useAuthStore((state) => state.isSuperUser);
  const tryAgain = (
    <button type="button" onClick={live.reload} className="text-blue-600 underline hover:text-blue-800">
      Try again
    </button>
  );
  const defaultsStatus =
    live.state === 'loading' ? (
      'Loading the defaults in use…'
    ) : live.state === 'error' ? (
      <>The server didn&apos;t answer, so figures show … for now. {tryAgain}</>
    ) : (
      <>
        {live.updatedAt
          ? `Defaults last updated ${fmtDate(live.updatedAt)} by the admin.`
          : 'These are the built-in defaults: the admin has not changed any.'}
        {live.examples === 'error' && <> The worked examples couldn&apos;t be calculated, so they show …. {tryAgain}</>}
      </>
    );

  // A default in the Default Assumptions tables: its value, or an input for the admin
  const F = (path: string, f: (v: unknown) => string, unit = '') => (
    <DefaultField path={path} format={f} unit={unit} />
  );
  const pctF = (v: unknown) => pct(v);
  const macroFields = (field: keyof MacroInputs, f: (v: unknown) => string = pctF, unit = '%') =>
    MACRO_REGIONS.map(([r]) => F(`macro.${r}.${field}`, f, unit));
  const globalFields = (field: GlobalField, f: (v: unknown) => string, unit: string) => (
    <DefaultFieldGroup
      items={GLOBAL_REGIMES.map((g) => ({ label: g.toUpperCase(), path: `bonds.global.${g}.${field}` }))}
      format={f}
      unit={unit}
    />
  );
  const macroList = (field: keyof MacroInputs) =>
    MACRO_REGIONS.map(([r, label]) => `${label}: ${pct(d?.macro[r]?.[field])}`).join(', ');
  const macroCells = (field: keyof MacroInputs, f: (v: unknown) => string = (v) => pct(v)) =>
    MACRO_REGIONS.map(([r]) => f(d?.macro[r]?.[field]));
  const globalTriple = (field: GlobalField, f: (v: unknown) => string) =>
    GLOBAL_REGIMES.map((g) => f(d?.bonds.global[g]?.[field])).join(' / ');
  const equityCells = (f: (r: EquityRegion) => string) => EQUITY_REGIONS.map(f);
  const runFor = { usd, eur, chf };

  // Engine values for the worked examples (USD base, no user edits)
  const gUsd = (k: string) => engineValue(usd, 'bonds_global', k);
  const hy = (k: string) => engineValue(usd, 'bonds_hy', k);
  const em = (k: string) => engineValue(usd, 'bonds_em', k);
  const il = (k: string) => engineValue(usd, 'inflation_linked', k);
  const ilReal = addAll([
    il('real_real_yield_carry'),
    il('real_real_roll_return'),
    il('real_real_valuation_return'),
    il('real_liquidity_technical'),
  ]);
  const ilVal = il('real_real_valuation_return');
  const ilValuationText =
    ilVal === undefined
      ? ''
      : ilVal >= 0
      ? `The valuation term is a gain because today's real yield (${dec(il('real_current_real_yield'))}) sits above the expected real short rate (${dec(il('real_real_tbill_forecast'))}) plus the fair premium (${dec(il('real_fair_real_term_premium'))}). It shrinks if the T-Bill forecast is raised, the inflation forecast is lowered, or the fair real term premium is raised.`
      : `The valuation term is a loss because today's real yield (${dec(il('real_current_real_yield'))}) sits below the expected real short rate (${dec(il('real_real_tbill_forecast'))}) plus the fair premium (${dec(il('real_fair_real_term_premium'))}). It shrinks if the T-Bill forecast is lowered, the inflation forecast is raised, or the fair real term premium is lowered.`;
  const ilUsd = d?.bonds.inflation_linked.usd;
  const ilEur = d?.bonds.inflation_linked.eur;
  const caeyLine = (r: EquityRegion) => {
    const e = d?.equity[r];
    if (!e) return '…';
    const gap = e.current_caey - e.fair_caey;
    const verdict =
      Math.abs(gap) < 0.05
        ? 'at fair value (no headwind or tailwind)'
        : Math.abs(gap) < 0.25
        ? `close to fair value (a small ${gap < 0 ? 'headwind' : 'tailwind'})`
        : gap < 0
        ? 'a valuation headwind'
        : 'a valuation tailwind';
    return `${EQUITY_NAMES[r]}: current CAEY ${pct(e.current_caey)} vs fair ${pct(e.fair_caey)} (CAPE ~${(100 / e.current_caey).toFixed(0)}x moving toward ~${(100 / e.fair_caey).toFixed(0)}x): ${verdict}`;
  };
  const income = (run: typeof usd, asset: string) =>
    `${dec(engineValue(run, asset, 'income_coupon_rate'))} ÷ ${num(
      (engineValue(run, asset, 'income_price') ?? NaN) * 100
    )} = ${dec(engineReturn(run, asset, 'income_return'))}`;
  const tenYearFair = (g: (typeof GLOBAL_REGIMES)[number]) => {
    const b = d?.bonds.global[g];
    return b?.maturity ? pct((b.fair_term_premium * 10) / b.maturity) : '…';
  };

  return (
    <div className="container mx-auto px-4 py-8 max-w-5xl">
      {/* Header */}
      <div className="mb-8">
        <Link
          href="/"
          className="inline-flex items-center text-sm text-slate-500 hover:text-slate-700 mb-4"
        >
          <ArrowLeft className="h-4 w-4 mr-1" />
          Back to Dashboard
        </Link>
        <h1 className="text-3xl font-bold text-slate-800 flex items-center gap-3">
          <BookOpen className="h-8 w-8" />
          Methodology Reference Guide
        </h1>
        <p className="text-slate-600 mt-2">
          Complete documentation of the Parkview CMA calculation methodology. Understand how
          expected returns are calculated and what each input assumption means.
        </p>
        <p className="text-sm text-slate-500 mt-2">
          Every default and worked example on this page shows the values the calculator uses now. {defaultsStatus}
        </p>
      </div>

      {/* Quick Navigation */}
      <Card className="mb-8">
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">Quick Navigation</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-3 md:grid-cols-5 gap-2 text-sm">
            <a href="#overview" className="text-blue-600 hover:underline">Overview</a>
            <a href="#base-currency" className="text-blue-600 hover:underline">Base Currency & FX</a>
            <a href="#macro-models" className="text-blue-600 hover:underline">Macro Models</a>
            <a href="#liquidity" className="text-blue-600 hover:underline">Liquidity</a>
            <a href="#bonds" className="text-blue-600 hover:underline">Bonds</a>
            <a href="#equity" className="text-blue-600 hover:underline">Equity</a>
            <a href="#absolute-return" className="text-blue-600 hover:underline">Absolute Return</a>
            <a href="#income-return" className="text-blue-600 hover:underline">Income Return</a>
            <a href="#default-assumptions" className="text-blue-600 hover:underline">Default Assumptions</a>
            <a href="#faq" className="text-blue-600 hover:underline">FAQ</a>
          </div>
        </CardContent>
      </Card>

      {/* Overview */}
      <section id="overview" className="mb-12">
        <h2 className="text-2xl font-bold text-slate-800 border-b-2 border-slate-800 pb-2 mb-4">
          Overview
        </h2>
        <div className="prose prose-slate max-w-none">
          <p>
            The Parkview CMA methodology produces <strong>10-year expected returns</strong> for major asset classes.
            The methodology is built on several key principles:
          </p>
          <ol className="list-decimal list-inside space-y-2 my-4">
            <li><strong>Building Block Approach</strong>: Returns are decomposed into fundamental components (yield, growth, valuation changes, etc.)</li>
            <li><strong>Mean Reversion</strong>: Valuations and spreads are assumed to revert to fair value over time</li>
            <li><strong>Forward-Looking Macro</strong>: Economic forecasts drive rate expectations</li>
            <li><strong>Consistency</strong>: All asset classes use the same underlying macro assumptions</li>
          </ol>
        </div>

        <Card className="bg-blue-50 border-blue-200 mt-4">
          <CardContent className="pt-4">
            <h4 className="font-semibold text-blue-800 mb-2">Key Concept: Real vs. Nominal Returns</h4>
            <ul className="text-sm text-blue-700 space-y-1">
              <li><strong>Nominal Return</strong> = What you actually receive (includes inflation)</li>
              <li><strong>Real Return</strong> = Purchasing power gain (excludes inflation)</li>
              <li>Nominal Return = Real Return + Expected Inflation</li>
            </ul>
          </CardContent>
        </Card>

        <Card className="bg-green-50 border-green-200 mt-4">
          <CardContent className="pt-4">
            <h4 className="font-semibold text-green-800 mb-2">Feature: Asset Breakdown</h4>
            <p className="text-sm text-green-700">
              Click on any asset class row in the results table to see a detailed breakdown of the return calculation,
              including the formula, component attribution chart, and input values. Blue badges indicate user overrides.
            </p>
          </CardContent>
        </Card>

        <Card className="bg-purple-50 border-purple-200 mt-4">
          <CardContent className="pt-4">
            <h4 className="font-semibold text-purple-800 mb-2">Feature: Dual Equity Models</h4>
            <p className="text-sm text-purple-700">
              The tool supports two equity models that can be toggled in the Equity input tab:
              the <strong>RA Model</strong> (CAEY-based, produces real returns) and the <strong>Grinold-Kroner Model</strong> (P/E-based,
              produces nominal returns with revenue growth linked to macro). See the <a href="#equity" className="underline">Equity Models</a> section for details.
            </p>
          </CardContent>
        </Card>

        <Card className="bg-blue-50 border-blue-200 mt-4">
          <CardContent className="pt-4">
            <h4 className="font-semibold text-blue-800 mb-2">Feature: EUR FX Explanation</h4>
            <p className="text-sm text-blue-700">
              When EUR is selected as base currency, a dedicated <strong>Currency Adjustment</strong> card appears showing
              the FX methodology, carry/PPP breakdown per currency pair, and the FX impact on each affected asset class.
            </p>
          </CardContent>
        </Card>
      </section>

      {/* Base Currency & FX */}
      <section id="base-currency" className="mb-12">
        <h2 className="text-2xl font-bold text-slate-800 border-b-2 border-slate-800 pb-2 mb-4">
          Base Currency & FX Adjustments
        </h2>
        <p className="mb-4">
          The tool supports three base currencies: <strong>USD</strong>, <strong>EUR</strong> and <strong>CHF</strong>. When you select a base currency,
          all returns are expressed from that currency's perspective, with appropriate FX adjustments applied to foreign assets.
        </p>

        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 font-mono text-sm mb-4">
          <strong>E[FX Return] = 30% × (Home T-Bill - Foreign T-Bill) + 70% × (Home Inflation - Foreign Inflation)</strong>
        </div>

        <p className="mb-4">
          This formula is based on <strong>Purchasing Power Parity (PPP)</strong> theory with two components:
        </p>

        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse mb-4">
            <thead>
              <tr className="bg-slate-800 text-white">
                <th className="p-2 text-left">Component</th>
                <th className="p-2 text-left">Weight</th>
                <th className="p-2 text-left">Formula</th>
                <th className="p-2 text-left">Interpretation</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b">
                <td className="p-2 font-medium">Carry</td>
                <td className="p-2">30%</td>
                <td className="p-2">Home T-Bill - Foreign T-Bill</td>
                <td className="p-2">Short-term interest rate differential</td>
              </tr>
              <tr className="border-b">
                <td className="p-2 font-medium">PPP</td>
                <td className="p-2">70%</td>
                <td className="p-2">Home Inflation - Foreign Inflation</td>
                <td className="p-2">Long-term inflation differential</td>
              </tr>
            </tbody>
          </table>
        </div>

        <Card className="bg-blue-50 border-blue-200 mt-4 mb-6">
          <CardContent className="pt-4">
            <h4 className="font-semibold text-blue-800 mb-2">Visual FX Breakdown (EUR / CHF Mode)</h4>
            <p className="text-sm text-blue-700">
              When you toggle to <strong>EUR</strong> or <strong>CHF</strong> as the base currency, a{' '}
              <strong>Currency Adjustment</strong> card appears on the dashboard showing the carry and PPP
              components for each currency pair (e.g. EUR/USD, EUR/JPY, EUR/EM — or in CHF mode all four:
              CHF/USD, CHF/EUR, CHF/JPY, CHF/EM), which asset classes each pair affects, and the per-asset
              FX impact. Additionally, the asset breakdown waterfall charts include an <strong>FX Return</strong> bar
              showing the currency adjustment contribution for each foreign-currency asset.
            </p>
          </CardContent>
        </Card>

        <h3 className="text-lg font-semibold mt-6 mb-3">Asset Currency Mapping</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-slate-800 text-white">
                <th className="p-2 text-left">Asset Class</th>
                <th className="p-2 text-left">Local Currency</th>
                <th className="p-2 text-left">USD Base</th>
                <th className="p-2 text-left">EUR Base</th>
                <th className="p-2 text-left">CHF Base</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b"><td className="p-2">Liquidity</td><td className="p-2">Base currency</td><td className="p-2">No FX adjustment</td><td className="p-2">No FX adjustment</td><td className="p-2">No FX adjustment</td></tr>
              <tr className="border-b"><td className="p-2">Bonds Global</td><td className="p-2">Base currency regime</td><td className="p-2">No FX (UST regime)</td><td className="p-2">No FX (euro government regime)</td><td className="p-2">No FX (Eidgenossen regime)</td></tr>
              <tr className="border-b"><td className="p-2">Bonds HY</td><td className="p-2">USD</td><td className="p-2">No FX adjustment</td><td className="p-2">FX adjustment applied</td><td className="p-2">FX adjustment applied</td></tr>
              <tr className="border-b"><td className="p-2">Bonds EM</td><td className="p-2">USD</td><td className="p-2">No FX adjustment</td><td className="p-2">FX adjustment applied</td><td className="p-2">FX adjustment applied</td></tr>
              <tr className="border-b"><td className="p-2">Bonds Inflation Linked</td><td className="p-2">Base currency regime</td><td className="p-2">Uses USD TIPS regime</td><td className="p-2">Uses EUR ILB regime</td><td className="p-2">Not offered (no Swiss linker market)</td></tr>
              <tr className="border-b"><td className="p-2">Equity US</td><td className="p-2">USD</td><td className="p-2">No FX adjustment</td><td className="p-2">FX adjustment applied</td><td className="p-2">FX adjustment applied</td></tr>
              <tr className="border-b"><td className="p-2">Equity Europe</td><td className="p-2">EUR</td><td className="p-2">FX adjustment applied</td><td className="p-2">No FX adjustment</td><td className="p-2">FX adjustment applied</td></tr>
              <tr className="border-b"><td className="p-2">Equity Japan</td><td className="p-2">JPY</td><td className="p-2">FX adjustment applied</td><td className="p-2">FX adjustment applied</td><td className="p-2">FX adjustment applied</td></tr>
              <tr className="border-b"><td className="p-2">Equity EM</td><td className="p-2">EM currencies</td><td className="p-2">FX adjustment applied</td><td className="p-2">FX adjustment applied</td><td className="p-2">FX adjustment applied</td></tr>
              <tr className="border-b"><td className="p-2">Absolute Return</td><td className="p-2">Base currency</td><td className="p-2">No FX adjustment</td><td className="p-2">No FX adjustment</td><td className="p-2">No FX adjustment</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Macro Models */}
      <section id="macro-models" className="mb-12">
        <h2 className="text-2xl font-bold text-slate-800 border-b-2 border-slate-800 pb-2 mb-4 flex items-center gap-2">
          <Calculator className="h-6 w-6" />
          Macro Economic Models
        </h2>
        <p className="mb-4">
          Macro forecasts are the foundation for all asset class returns. The tool computes forecasts
          for five regions: <strong>US</strong>, <strong>Eurozone</strong>, <strong>Japan</strong>,{' '}
          <strong>Emerging Markets (EM)</strong>, and <strong>Switzerland</strong>. The Switzerland region
          exists solely to serve the CHF base currency (cash, the Swiss bond regime, and the CHF FX
          adjustment) — it is not part of the Global GDP weighting and has no effect on USD or EUR results.
        </p>

        <Tabs defaultValue="gdp" className="w-full">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="gdp">GDP Growth</TabsTrigger>
            <TabsTrigger value="inflation">Inflation</TabsTrigger>
            <TabsTrigger value="tbill">T-Bill Rate</TabsTrigger>
          </TabsList>

          <TabsContent value="gdp" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">GDP Growth Model</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 font-mono text-sm mb-4">
                  <strong>E[Real GDP Growth] = E[Output-per-Capita Growth] + E[Population Growth]</strong>
                </div>
                <p className="mb-2">Where Output-per-Capita Growth is computed as:</p>
                <div className="bg-slate-100 border rounded-lg p-4 font-mono text-sm mb-4">
                  E[Output-per-Capita] = Productivity Growth + Demographic Effect + Adjustment
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-100">
                        <th className="p-2 text-left">Component</th>
                        <th className="p-2 text-left">Description</th>
                        <th className="p-2 text-left">How It's Determined</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b"><td className="p-2 font-medium">Population Growth</td><td className="p-2">Expected population growth rate</td><td className="p-2">UN Population Database forecasts</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Productivity Growth</td><td className="p-2">Output per worker growth</td><td className="p-2">EWMA of historical data (5-year half-life)</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Demographic Effect</td><td className="p-2">Impact of aging population</td><td className="p-2">Sigmoid function of MY (Middle/Young) ratio</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Adjustment</td><td className="p-2">Skewness correction</td><td className="p-2">-0.3% (DM) or -0.5% (EM)</td></tr>
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="inflation" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Inflation Model</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 font-mono text-sm mb-4">
                  <strong>E[Inflation] = 30% × Current Headline Inflation + 70% × Long-Term Inflation</strong>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-100">
                        <th className="p-2 text-left">Component</th>
                        <th className="p-2 text-left">Description</th>
                        <th className="p-2 text-left">Default Values</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b"><td className="p-2 font-medium">Current Headline</td><td className="p-2">Latest YoY CPI reading</td><td className="p-2">{macroList('current_headline_inflation')}</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Long-Term Inflation</td><td className="p-2">Central bank target or EWMA of core</td><td className="p-2">{macroList('long_term_inflation')}</td></tr>
                    </tbody>
                  </table>
                </div>
                <p className="text-sm text-slate-600 mt-4">
                  <strong>Why 30/70 Weighting?</strong> Current inflation captures near-term momentum while
                  the long-term anchor represents central bank credibility.
                </p>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="tbill" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">T-Bill Rate Model</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 font-mono text-sm mb-4">
                  <strong>E[T-Bill] = 30% × Current T-Bill + 70% × Long-Term T-Bill</strong>
                </div>
                <p className="mb-2">Where the Long-Term T-Bill rate is:</p>
                <div className="bg-slate-100 border rounded-lg p-4 font-mono text-sm mb-4">
                  Long-Term T-Bill = max(-0.75%, Country Factor + E[Real GDP] + E[Inflation])
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-100">
                        <th className="p-2 text-left">Component</th>
                        <th className="p-2 text-left">Description</th>
                        <th className="p-2 text-left">Default Values</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b"><td className="p-2 font-medium">Current T-Bill</td><td className="p-2">Today's 3-month T-Bill rate</td><td className="p-2">{macroList('current_tbill')}</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Country Factor</td><td className="p-2">Liquidity/risk premium</td><td className="p-2">{macroList('country_factor')} (CH: safe-haven franc)</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Rate Floor</td><td className="p-2">Minimum possible rate</td><td className="p-2">-0.75%</td></tr>
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </section>

      {/* Liquidity */}
      <section id="liquidity" className="mb-12">
        <h2 className="text-2xl font-bold text-slate-800 border-b-2 border-slate-800 pb-2 mb-4">
          Liquidity (Cash/T-Bills)
        </h2>
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 font-mono text-sm mb-4">
          <strong>E[Liquidity Return] = E[T-Bill Rate]</strong>
        </div>
        <p>
          The simplest asset class - cash returns equal the expected average T-Bill rate over the forecast horizon.
          No credit risk, no duration risk. Real return = Nominal return - Inflation.
        </p>
      </section>

      {/* Bonds */}
      <section id="bonds" className="mb-12">
        <h2 className="text-2xl font-bold text-slate-800 border-b-2 border-slate-800 pb-2 mb-4 flex items-center gap-2">
          <Building2 className="h-6 w-6" />
          Bond Models
        </h2>

        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 font-mono text-sm mb-6">
          <strong>E[Bond Return] = Yield Component + Roll Return + Valuation Return - Credit Losses</strong>
        </div>

        <Card className="bg-slate-50 mb-6">
          <CardContent className="pt-4">
            <h4 className="font-semibold mb-2">Three rules shared by every bond bucket</h4>
            <ul className="text-sm text-slate-600 list-disc pl-5 space-y-1">
              <li>
                <strong>The current term premium is derived, not entered.</strong> It is what today&apos;s index yield
                pays above the expected short rate: Current Yield − E[T-Bill] (less the credit spread for high yield).
                Changing the yield or the T-Bill forecast therefore moves the term premium, and with it the carry,
                the roll and the valuation.
              </li>
              <li>
                <strong>One path to fair value.</strong> The gap between the current and the fair term premium closes
                by 3% a month. After 10 years 97.4% of it has closed (this sets the valuation), and on average 27.1%
                of it was still open (this sets the yield earned and the roll).
              </li>
              <li>
                <strong>The roll uses the index&apos;s own maturity.</strong> The term premium is assumed to build up in
                a straight line out to the average maturity of the index, so yield, duration, maturity and coupon
                all describe the same index. The fair term premium is the fair premium at that maturity.
              </li>
            </ul>
          </CardContent>
        </Card>

        <Tabs defaultValue="global" className="w-full">
          <TabsList className="grid w-full grid-cols-4">
            <TabsTrigger value="global">Bonds Global</TabsTrigger>
            <TabsTrigger value="hy">Bonds High Yield</TabsTrigger>
            <TabsTrigger value="em">Bonds EM</TabsTrigger>
            <TabsTrigger value="inflation-linked">Bonds Inflation Linked</TabsTrigger>
          </TabsList>

          <TabsContent value="global" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Government Bonds (Bonds Global)</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="mb-4">
                  For developed market government bonds, Credit Losses = 0 (assumed default-free). The bucket follows the
                  government bond index of the base currency: US Treasuries (USD), euro area government bonds (EUR) or
                  Swiss Confederation bonds (CHF).
                </p>
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2">Yield Component</h4>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Avg Yield = E[T-Bill] + Avg Term Premium</p>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Avg Term Premium = Fair + 27.1% × (Current − Fair)</p>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Current Term Premium = Current Yield − E[T-Bill]</p>
                    <p className="text-sm text-slate-600">The yield earned over the horizon. The term premium starts at the level implied by today&apos;s yield and moves to its fair value; the yield earned is the average along that path.</p>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2">Roll Return</h4>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Roll = (Avg Term Premium ÷ Maturity) × Duration</p>
                    <p className="text-sm text-slate-600">Captures the roll-down as bonds approach maturity. Term Premium ÷ Maturity is the slope of the yield curve, so a shorter index has a steeper curve for the same premium.</p>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2">Valuation Return</h4>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Val = −Duration × (Fair − Current Term Premium) × 97.4% ÷ 10</p>
                    <p className="text-sm text-slate-600">Capital gain or loss as the term premium moves to fair value. A premium above its fair level is expected to fall: yields fall and prices rise.</p>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2">Default Inputs (USD / EUR / CHF)</h4>
                    <ul className="text-sm space-y-1">
                      <li>Current Yield: {globalTriple('current_yield', pct)}</li>
                      <li>Duration: {globalTriple('duration', num)} years</li>
                      <li>Maturity: {globalTriple('maturity', num)} years</li>
                      <li>Fair Term Premium: {globalTriple('fair_term_premium', pct)}</li>
                    </ul>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg col-span-2">
                    <h4 className="font-semibold mb-2">Worked Example (defaults, USD)</h4>
                    <div className="font-mono text-sm space-y-1">
                      <div>Current Term Premium = {dec(gUsd('yield_current_yield'))} − {dec(gUsd('yield_tbill_forecast'))} = {dec(gUsd('yield_current_term_premium'))}</div>
                      <div>Avg Term Premium = {dec(gUsd('yield_fair_term_premium'))} + {dec(gUsd('yield_avg_gap_weight'), 1)} × ({dec(gUsd('yield_current_term_premium'))} − {dec(gUsd('yield_fair_term_premium'))}) = {dec(gUsd('yield_avg_term_premium'))}</div>
                      <div>Yield = {dec(gUsd('yield_tbill_forecast'))} + {dec(gUsd('yield_avg_term_premium'))} = {dec(gUsd('yield_avg_yield'))}</div>
                      <div>Roll Return = ({dec(gUsd('yield_avg_term_premium'))} ÷ {num(gUsd('roll_maturity'))}) × {num(gUsd('roll_duration'))} = {dec(gUsd('roll_roll_return'))}</div>
                      <div>Valuation = −{num(gUsd('valuation_duration'))} × ({dec(gUsd('yield_fair_term_premium'))} − {dec(gUsd('yield_current_term_premium'))}) × {dec(gUsd('valuation_reversion_fraction'), 1)} ÷ 10 = {signedDec(gUsd('valuation_valuation_return'))}</div>
                      <div className="font-semibold">E[Return] = {sumLine([gUsd('yield_avg_yield'), gUsd('roll_roll_return'), gUsd('valuation_valuation_return')])} = {dec(engineReturn(usd, 'bonds_global', 'expected_return_nominal'))}</div>
                      <div className="font-sans text-xs text-slate-500">Each line is rounded to two decimals. The model carries full precision, so a sum can differ by 0.01%.</div>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="hy" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">High Yield Bonds</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="mb-4">High yield bonds follow the same framework but add a <strong>credit spread</strong>, which is earned as carry and repriced as it moves towards fair value, and <strong>credit losses</strong> from defaults. They always use the US T-Bill path. The credit spread has its own path (half of the gap closes, in a straight line) because spreads cycle around their average instead of settling at it.</p>
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2">Credit Spread Carry</h4>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Avg Yield = E[US T-Bill] + Avg Term Premium + Avg Credit Spread</p>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Avg Credit Spread = Credit Spread + ½ × 50% × (Fair Credit Spread − Credit Spread)</p>
                    <p className="text-sm text-slate-600">The credit spread is assumed to close half of the gap to its fair value over the 10 years, in a straight line. The spread earned as carry is the average along that path.</p>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2">Credit Spread Valuation</h4>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Spread Valuation = −Duration × (Fair Credit Spread − Credit Spread) × 50% ÷ 10</p>
                    <p className="text-sm text-slate-600">The same path reprices the bonds: a spread that widens towards fair value lowers prices, and is added to the term premium valuation. With a short duration the extra carry outweighs the price loss over the horizon.</p>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2">Credit Loss Component</h4>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Credit Loss = Default Rate × (1 - Recovery Rate)</p>
                    <p className="text-sm text-slate-600">Annual expected loss from defaults.</p>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2">Term Premium</h4>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Current Term Premium = Current Yield − E[US T-Bill] − Credit Spread</p>
                    <p className="text-sm text-slate-600">What is left of today&apos;s yield after the T-Bill path and the credit spread. It is the reward for interest-rate risk at the index&apos;s short maturity, and drives the roll and the term premium valuation.</p>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg col-span-2">
                    <h4 className="font-semibold mb-2">Default Inputs</h4>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-sm">
                      <div>Current Yield: {pct(d?.bonds.hy.current_yield)}</div>
                      <div>Duration: {num(d?.bonds.hy.duration)} years</div>
                      <div>Maturity: {num(d?.bonds.hy.maturity)} years</div>
                      <div>Fair Term Premium: {pct(d?.bonds.hy.fair_term_premium)}</div>
                      <div>Credit Spread: {pct(d?.bonds.hy.credit_spread)}</div>
                      <div>Fair Credit Spread: {pct(d?.bonds.hy.fair_credit_spread)}</div>
                      <div>Default Rate: {pct(d?.bonds.hy.default_rate)}</div>
                      <div>Recovery Rate: {pct(d?.bonds.hy.recovery_rate, 0)}</div>
                      <div className="font-semibold">Current Term Premium: {dec(hy('yield_current_term_premium'))}</div>
                      <div className="font-semibold">Avg Credit Spread: {dec(hy('yield_avg_credit_spread'))}</div>
                      <div className="font-semibold">Annual Credit Loss: {dec(hy('credit_credit_loss'))}</div>
                    </div>
                    <p className="text-sm text-slate-600 mt-2">
                      Current Yield and Credit Spread are on the same basis, because the term premium is what is
                      left of the yield after both the T-Bill path and the spread are taken out. The yield is the US
                      Treasury yield at the index maturity plus the option-adjusted spread of the ICE BofA US High
                      Yield Index. The index yield to worst is a little higher. The difference is the cost of the call
                      options in the bonds: it is not expected to be earned, and left in the yield it would be counted
                      as term premium. Fair Term Premium is defined the same way: the
                      long-run Treasury yield at the index maturity minus the long-run T-Bill rate.
                    </p>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg col-span-2">
                    <h4 className="font-semibold mb-2">Worked Example (defaults, USD)</h4>
                    <div className="font-mono text-sm space-y-1">
                      <div>Current Term Premium = {dec(hy('yield_current_yield'))} − {dec(hy('yield_tbill_forecast'))} − {dec(hy('credit_spread_current_spread'))} = {dec(hy('yield_current_term_premium'))}</div>
                      <div>Avg Term Premium = {dec(hy('yield_fair_term_premium'))} + {dec(hy('yield_avg_gap_weight'), 1)} × ({dec(hy('yield_current_term_premium'))} − {dec(hy('yield_fair_term_premium'))}) = {dec(hy('yield_avg_term_premium'))}</div>
                      <div>Avg Credit Spread = {dec(hy('credit_spread_current_spread'))} + ½ × 50% × ({dec(hy('credit_spread_fair_spread'))} − {dec(hy('credit_spread_current_spread'))}) = {dec(hy('yield_avg_credit_spread'))}</div>
                      <div>Yield = {dec(hy('yield_tbill_forecast'))} + {dec(hy('yield_avg_term_premium'))} + {dec(hy('yield_avg_credit_spread'))} = {dec(hy('yield_avg_yield'))}</div>
                      <div>Roll Return = ({dec(hy('yield_avg_term_premium'))} ÷ {num(hy('roll_maturity'))}) × {num(hy('roll_duration'))} = {dec(hy('roll_roll_return'))}</div>
                      <div>Term Premium Valuation = −{num(hy('valuation_duration'))} × ({dec(hy('yield_fair_term_premium'))} − {dec(hy('yield_current_term_premium'))}) × {dec(hy('valuation_reversion_fraction'), 1)} ÷ 10 = {signedDec(hy('valuation_valuation_return'))}</div>
                      <div>Spread Valuation = −{num(hy('valuation_duration'))} × ({dec(hy('credit_spread_fair_spread'))} − {dec(hy('credit_spread_current_spread'))}) × 50% ÷ 10 = {signedDec(hy('credit_spread_spread_valuation'))}</div>
                      <div>Credit Loss = {dec(hy('credit_default_rate'))} × (1 − {dec(hy('credit_recovery_rate'), 0)}) = {dec(hy('credit_credit_loss'))}</div>
                      <div className="font-semibold">E[Return] = {sumLine([hy('yield_avg_yield'), hy('roll_roll_return'), hy('valuation_valuation_return'), hy('credit_spread_spread_valuation'), neg(hy('credit_credit_loss'))])} = {dec(engineReturn(usd, 'bonds_hy', 'expected_return_nominal'))}</div>
                      <div className="font-sans text-xs text-slate-500">Each line is rounded to two decimals. The model carries full precision, so a sum can differ by 0.01%.</div>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="em" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">EM Hard Currency Bonds</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="mb-4">
                  EM hard currency bonds are USD-denominated sovereign bonds. Since they are priced off the US Treasury curve,
                  they use <strong>US macro assumptions</strong> (not EM macro).
                </p>
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4">
                  <p className="font-mono text-sm mb-2"><strong>Yield = E[US T-Bill] + EM Spread (2%) + Avg Term Premium</strong></p>
                  <p className="font-mono text-sm mb-2"><strong>Current Term Premium = Current Yield − (E[US T-Bill] + EM Spread)</strong></p>
                  <p className="font-mono text-sm"><strong>Real Return = Nominal Return - US Inflation</strong></p>
                </div>
                <p className="text-sm text-slate-600 mb-4">
                  Roll, valuation and credit loss follow the common rules above. The EM spread is a fixed 2% base; whatever
                  today&apos;s index yield pays above that base rate is treated as the term premium and moves to its fair value.
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-100">
                        <th className="p-2 text-left">Input</th>
                        <th className="p-2 text-left">Default</th>
                        <th className="p-2 text-left">Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b"><td className="p-2">Current Yield</td><td className="p-2">{pct(d?.bonds.em.current_yield)}</td><td className="p-2">J.P. Morgan EMBI Global Diversified Core Index, yield to maturity</td></tr>
                      <tr className="border-b"><td className="p-2">Duration</td><td className="p-2">{num(d?.bonds.em.duration)} years</td><td className="p-2">Effective duration of the index</td></tr>
                      <tr className="border-b"><td className="p-2">Maturity</td><td className="p-2">{num(d?.bonds.em.maturity)} years</td><td className="p-2">Weighted average maturity of the index</td></tr>
                      <tr className="border-b"><td className="p-2">Fair Term Premium</td><td className="p-2">{pct(d?.bonds.em.fair_term_premium)}</td><td className="p-2">Fair premium over the {dec(em('yield_tbill_forecast'))} base rate (E[US T-Bill] + 2%) at the index maturity</td></tr>
                      <tr className="border-b"><td className="p-2">Default Rate</td><td className="p-2">{pct(d?.bonds.em.default_rate, 1)}</td><td className="p-2">EM hard currency sovereign default rate</td></tr>
                      <tr className="border-b"><td className="p-2">Recovery Rate</td><td className="p-2">{pct(d?.bonds.em.recovery_rate, 0)}</td><td className="p-2">Typical EM sovereign recovery</td></tr>
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="inflation-linked" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Bonds Inflation Linked (Regime-Based)</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="mb-4">
                  Inflation-linked bonds switch regime based on base currency:
                  <strong> USD base uses US TIPS (1-10 year index)</strong>, and <strong>EUR base uses euro area inflation-linked sovereigns</strong>.
                  The three common rules are applied to real yields.
                </p>
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4">
                  <p className="font-mono text-sm mb-2"><strong>E[Real Return] = Real Carry + Real Roll + Real Valuation + Liquidity/Technical</strong></p>
                  <p className="font-mono text-sm"><strong>E[Nominal Return] = E[Real Return] + Inflation Indexation - Index Lag Drag</strong></p>
                </div>
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2">Real Carry</h4>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Real Carry = E[Real T-Bill] + Avg Real Term Premium</p>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">E[Real T-Bill] = E[T-Bill] − E[Inflation]</p>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Current Real Term Premium = Current Real Yield − E[Real T-Bill]</p>
                    <p className="text-sm text-slate-600">The real term premium moves to its fair value on the same path as nominal bonds: Avg = Fair + 27.1% × (Current − Fair).</p>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2">Real Roll and Real Valuation</h4>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Real Roll = (Avg Real Term Premium ÷ Maturity) × Duration</p>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Real Val = −Duration × (Fair − Current Real Term Premium) × 97.4% ÷ 10</p>
                    <p className="text-sm text-slate-600">A real yield above the model&apos;s expected real short rate plus the fair premium is expected to fall, which lifts prices.</p>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2">USD (TIPS) Defaults</h4>
                    <ul className="text-sm space-y-1">
                      <li>Current Real Yield: {pct(ilUsd?.current_real_yield)}</li>
                      <li>Duration: {num(ilUsd?.duration)} years</li>
                      <li>Maturity: {num(ilUsd?.maturity)} years</li>
                      <li>Fair Real Term Premium: {pct(ilUsd?.fair_real_term_premium)}</li>
                      <li>Index Lag Drag: {pct(ilUsd?.index_lag_drag)}</li>
                    </ul>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2">EUR (ILBs) Defaults</h4>
                    <ul className="text-sm space-y-1">
                      <li>Current Real Yield: {pct(ilEur?.current_real_yield)}</li>
                      <li>Duration: {num(ilEur?.duration)} years</li>
                      <li>Maturity: {num(ilEur?.maturity)} years</li>
                      <li>Fair Real Term Premium: {pct(ilEur?.fair_real_term_premium)}</li>
                      <li>Index Lag Drag: {pct(ilEur?.index_lag_drag)}</li>
                    </ul>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg col-span-2">
                    <h4 className="font-semibold mb-2">Worked Example (defaults, USD)</h4>
                    <div className="font-mono text-sm space-y-1">
                      <div>E[Real T-Bill] = {dec(usd?.macro_forecasts?.us?.tbill_rate)} − {dec(il('inflation_inflation_forecast'))} = {dec(il('real_real_tbill_forecast'))}</div>
                      <div>Current Real Term Premium = {dec(il('real_current_real_yield'))} − {dec(il('real_real_tbill_forecast'))} = {dec(il('real_current_real_term_premium'))}</div>
                      <div>Avg Real Term Premium = {dec(il('real_fair_real_term_premium'))} + {dec(il('real_avg_gap_weight'), 1)} × ({dec(il('real_current_real_term_premium'))} − {dec(il('real_fair_real_term_premium'))}) = {dec(il('real_avg_real_term_premium'))}</div>
                      <div>Real Carry = {dec(il('real_real_tbill_forecast'))} + {dec(il('real_avg_real_term_premium'))} = {dec(il('real_real_yield_carry'))}</div>
                      <div>Real Roll = ({dec(il('real_avg_real_term_premium'))} ÷ {num(il('roll_maturity'))}) × {num(il('roll_duration'))} = {dec(il('real_real_roll_return'))}</div>
                      <div>Real Valuation = −{num(il('valuation_duration'))} × ({dec(il('real_fair_real_term_premium'))} − {dec(il('real_current_real_term_premium'))}) × {dec(il('valuation_reversion_fraction'), 1)} ÷ 10 = {signedDec(il('real_real_valuation_return'))}</div>
                      <div>E[Real Return] = {sumLine([il('real_real_yield_carry'), il('real_real_roll_return'), il('real_real_valuation_return'), il('real_liquidity_technical')])} = {dec(ilReal)}</div>
                      <div className="font-semibold">E[Nominal Return] = {dec(ilReal)} + {dec(il('inflation_inflation_indexation'))} − {dec(il('inflation_index_lag_drag'))} = {dec(engineReturn(usd, 'inflation_linked', 'expected_return_nominal'))}</div>
                      <div className="font-sans text-xs text-slate-500">Each line is rounded to two decimals. The model carries full precision, so a sum can differ by 0.01%.</div>
                    </div>
                    <p className="text-sm text-slate-600 mt-2">{ilValuationText}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </section>

      {/* Equity */}
      <section id="equity" className="mb-12">
        <h2 className="text-2xl font-bold text-slate-800 border-b-2 border-slate-800 pb-2 mb-4 flex items-center gap-2">
          <TrendingUp className="h-6 w-6" />
          Equity Models
        </h2>

        <p className="mb-4 text-slate-600">
          The tool supports <strong>two equity models</strong> that can be toggled in the Equity input panel.
          All four equity regions (US, Europe, Japan, EM) use the same model at any given time.
        </p>

        <Tabs defaultValue="ra-model" className="w-full">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="ra-model">RA Model (CAEY-Based)</TabsTrigger>
            <TabsTrigger value="gk-model">Grinold-Kroner Model (P/E-Based)</TabsTrigger>
          </TabsList>

          {/* RA Model */}
          <TabsContent value="ra-model" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  RA Model
                  <Badge variant="outline" className="bg-slate-100">Default</Badge>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 font-mono text-sm mb-4">
                  <strong>E[Real Equity Return] = Dividend Yield + Real EPS Growth + Valuation Change (CAEY)</strong>
                </div>
                <p className="mb-4 text-slate-600">
                  This produces a <strong>real</strong> return. Add regional inflation to get the nominal return.
                </p>

                <div className="grid md:grid-cols-3 gap-4 mb-6">
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2">Dividend Yield</h4>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">DY = Current Trailing 12-Month Yield</p>
                    <p className="text-sm text-slate-600">Taken as current value with no mean reversion assumed.</p>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2">Real EPS Growth</h4>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">EPS = 50% × Country + 50% × Regional</p>
                    <p className="text-sm text-slate-600">Blended growth capped at Global GDP; 50-year log-linear trend.</p>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2">Valuation Change</h4>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Val = (Fair CAEY / Current CAEY)^(1/20) - 1</p>
                    <p className="text-sm text-slate-600">CAEY (1/CAPE) reverts to fair value over 20 years.</p>
                  </div>
                </div>

                <h4 className="font-semibold mb-3">RA Model Default Inputs</h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-800 text-white">
                        <th className="p-2 text-left">Input</th>
                        <th className="p-2 text-right">US</th>
                        <th className="p-2 text-right">Europe</th>
                        <th className="p-2 text-right">Japan</th>
                        <th className="p-2 text-right">EM</th>
                      </tr>
                    </thead>
                    <tbody>
                      <ValueRows
                        rows={[
                          ['Dividend Yield', equityCells((r) => pct(d?.equity[r]?.dividend_yield))],
                          ['Current CAEY', equityCells((r) => pct(d?.equity[r]?.current_caey))],
                          ['Fair CAEY', equityCells((r) => pct(d?.equity[r]?.fair_caey))],
                          ['Country EPS Growth', equityCells((r) => pct(d?.equity[r]?.real_eps_growth))],
                          ['Regional EPS Growth', equityCells((r) => pct(d?.equity[r]?.regional_eps_growth))],
                          ['Reversion Speed', equityCells((r) => pct(d?.equity[r]?.reversion_speed, 0))],
                        ]}
                      />
                    </tbody>
                  </table>
                </div>

                <Card className="bg-green-50 border-green-200 mt-4">
                  <CardContent className="pt-4">
                    <p className="text-sm text-green-700">
                      <strong>Valuation Impact</strong> (CAEY = 1/CAPE, moving to fair value over 20 years):
                    </p>
                    <ul className="text-sm text-green-700 list-disc pl-5 mt-1 space-y-0.5">
                      {EQUITY_REGIONS.map((r) => (
                        <li key={r}>{caeyLine(r)}</li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Grinold-Kroner Model */}
          <TabsContent value="gk-model" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  Grinold-Kroner Model
                  <Badge variant="outline" className="bg-purple-100 text-purple-700 border-purple-200">Alternative</Badge>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="bg-purple-50 border border-purple-200 rounded-lg p-4 font-mono text-sm mb-4">
                  <strong>E[Nominal Return] = Dividend Yield + Net Buyback Yield + Revenue Growth + Margin Change + Valuation Change (P/E)</strong>
                </div>
                <p className="mb-4 text-slate-600">
                  The GK model produces a <strong>nominal</strong> return directly (no need to add inflation).
                  It decomposes equity returns into five components covering income, growth, and repricing.
                </p>

                <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2 text-green-700">Dividend Yield</h4>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">DY = Current Trailing 12-Month Yield</p>
                    <p className="text-sm text-slate-600">Income from dividends, taken at current market value.</p>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2 text-emerald-700">Net Buyback Yield</h4>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Buyback = Gross Buybacks - New Issuance</p>
                    <p className="text-sm text-slate-600">Net shareholder yield from buybacks minus dilution from new issuance.</p>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2 text-blue-700">Revenue Growth</h4>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">RevGrowth = Inflation + Real GDP + Wedge</p>
                    <p className="text-sm text-slate-600">Auto-computed from regional macro, or directly overridden. See below for details.</p>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2 text-indigo-700">Margin Change</h4>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Margin = Annual profit margin change</p>
                    <p className="text-sm text-slate-600">Positive = expansion (e.g., reform). Negative = compression from peak margins.</p>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-lg">
                    <h4 className="font-semibold mb-2 text-amber-700">Valuation Change</h4>
                    <p className="font-mono text-sm bg-white p-2 rounded mb-2">Val = (Target P/E / Current P/E)^(1/10) - 1</p>
                    <p className="text-sm text-slate-600">P/E convergence to equilibrium over the 10-year forecast horizon.</p>
                  </div>
                </div>

                {/* Macro-Linked Revenue Growth */}
                <Card className="bg-blue-50 border-blue-200 mb-6">
                  <CardContent className="pt-4">
                    <h4 className="font-semibold text-blue-800 mb-2">Macro-Linked Revenue Growth</h4>
                    <p className="text-sm text-blue-700 mb-3">
                      Revenue Growth is the key link between the macro models and the GK equity model.
                      Unless directly overridden by the user, it is <strong>auto-computed</strong> from regional macro forecasts:
                    </p>
                    <div className="bg-white border border-blue-200 rounded-lg p-3 font-mono text-sm mb-3">
                      Revenue Growth = Regional Inflation + Regional Real GDP Growth + Revenue-GDP Wedge
                    </div>
                    <ul className="text-sm text-blue-700 space-y-1">
                      <li><strong>Regional Inflation</strong>: From the macro inflation model (30% current + 70% long-term)</li>
                      <li><strong>Regional Real GDP</strong>: From the macro GDP model (productivity + population + demographics)</li>
                      <li><strong>Revenue-GDP Wedge</strong>: Premium/discount of corporate revenue growth over nominal GDP (e.g., {pct(gk?.us?.revenue_gdp_wedge)} for US due to global revenue exposure)</li>
                    </ul>
                    <p className="text-sm text-blue-700 mt-3">
                      <strong>Override behavior:</strong> If you manually set Revenue Growth in the equity inputs, the macro link is broken
                      and your value is used directly. The computed value is still shown for reference.
                    </p>
                  </CardContent>
                </Card>

                <h4 className="font-semibold mb-3">GK Model Default Inputs</h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-800 text-white">
                        <th className="p-2 text-left">Input</th>
                        <th className="p-2 text-right">US</th>
                        <th className="p-2 text-right">Europe</th>
                        <th className="p-2 text-right">Japan</th>
                        <th className="p-2 text-right">EM</th>
                      </tr>
                    </thead>
                    <tbody>
                      <ValueRows
                        rows={[
                          ['Dividend Yield', equityCells((r) => pct(gk?.[r]?.dividend_yield))],
                          ['Net Buyback Yield', equityCells((r) => pct(gk?.[r]?.net_buyback_yield))],
                          ['Revenue-GDP Wedge', equityCells((r) => pct(gk?.[r]?.revenue_gdp_wedge))],
                          ['Margin Change', equityCells((r) => pct(gk?.[r]?.margin_change))],
                          ['Current Forward P/E', equityCells((r) => times(gk?.[r]?.current_pe))],
                          ['Target P/E', equityCells((r) => times(gk?.[r]?.target_pe))],
                        ]}
                      />
                    </tbody>
                  </table>
                </div>

                <Card className="bg-amber-50 border-amber-200 mt-4">
                  <CardContent className="pt-4">
                    <p className="text-sm text-amber-700">
                      <strong>Key Differences vs RA Model:</strong> The GK model uses P/E ratios (not CAEY/CAPE) for valuation,
                      separates revenue growth from margin change (vs a single EPS growth component),
                      and explicitly includes net buyback yield. It also produces nominal returns directly,
                      making it easier to compare with observable market yields.
                    </p>
                  </CardContent>
                </Card>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {/* Model Comparison */}
        <Card className="mt-6">
          <CardHeader>
            <CardTitle className="text-lg">Model Comparison: RA vs Grinold-Kroner</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-800 text-white">
                    <th className="p-2 text-left">Feature</th>
                    <th className="p-2 text-left">RA Model</th>
                    <th className="p-2 text-left">Grinold-Kroner Model</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b"><td className="p-2 font-medium">Output</td><td className="p-2">Real return (add inflation for nominal)</td><td className="p-2">Nominal return directly</td></tr>
                  <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Valuation Metric</td><td className="p-2">CAEY (1/CAPE) — 20-year reversion</td><td className="p-2">Forward P/E — 10-year reversion</td></tr>
                  <tr className="border-b"><td className="p-2 font-medium">Growth Component</td><td className="p-2">Real EPS Growth (blended, GDP-capped)</td><td className="p-2">Revenue Growth + Margin Change (macro-linked)</td></tr>
                  <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Buyback Component</td><td className="p-2">Not explicit (in EPS growth)</td><td className="p-2">Explicit Net Buyback Yield</td></tr>
                  <tr className="border-b"><td className="p-2 font-medium">Macro Linkage</td><td className="p-2">Inflation (for nominal), GDP cap on EPS</td><td className="p-2">Inflation + GDP flow through Revenue Growth</td></tr>
                  <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Best For</td><td className="p-2">Long-term strategic allocation</td><td className="p-2">Understanding growth/margin/repricing drivers</td></tr>
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </section>

      {/* Absolute Return */}
      <section id="absolute-return" className="mb-12">
        <h2 className="text-2xl font-bold text-slate-800 border-b-2 border-slate-800 pb-2 mb-4 flex items-center gap-2">
          <Target className="h-6 w-6" />
          Absolute Return (Hedge Funds)
        </h2>

        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 font-mono text-sm mb-6">
          <strong>E[HF Return] = E[T-Bill] + Σ(βᵢ × Factor Premiumᵢ) + Trading Alpha</strong>
        </div>

        <p className="mb-4">The hedge fund model uses the <strong>Fama-French factor framework</strong> to decompose returns.</p>

        <div className="overflow-x-auto mb-6">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-slate-800 text-white">
                <th className="p-2 text-left">Factor</th>
                <th className="p-2 text-left">Symbol</th>
                <th className="p-2 text-left">Default β</th>
                <th className="p-2 text-left">Historical Premium</th>
                <th className="p-2 text-left">Description</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b"><td className="p-2 font-medium">Market</td><td className="p-2">MKT-RF</td><td className="p-2">{fixed(d?.absolute_return.beta_market)}</td><td className="p-2">Equity Return - T-Bill</td><td className="p-2">Equity market exposure</td></tr>
              <tr className="border-b"><td className="p-2 font-medium">Size</td><td className="p-2">SMB</td><td className="p-2">{fixed(d?.absolute_return.beta_size)}</td><td className="p-2">2.0%</td><td className="p-2">Small minus Big</td></tr>
              <tr className="border-b"><td className="p-2 font-medium">Value</td><td className="p-2">HML</td><td className="p-2">{fixed(d?.absolute_return.beta_value)}</td><td className="p-2">3.0%</td><td className="p-2">High minus Low B/M</td></tr>
              <tr className="border-b"><td className="p-2 font-medium">Profitability</td><td className="p-2">RMW</td><td className="p-2">{fixed(d?.absolute_return.beta_profitability)}</td><td className="p-2">2.5%</td><td className="p-2">Robust minus Weak</td></tr>
              <tr className="border-b"><td className="p-2 font-medium">Investment</td><td className="p-2">CMA</td><td className="p-2">{fixed(d?.absolute_return.beta_investment)}</td><td className="p-2">2.5%</td><td className="p-2">Conservative minus Aggressive</td></tr>
              <tr className="border-b"><td className="p-2 font-medium">Momentum</td><td className="p-2">UMD</td><td className="p-2">{fixed(d?.absolute_return.beta_momentum)}</td><td className="p-2">6.0%</td><td className="p-2">Up minus Down</td></tr>
            </tbody>
          </table>
        </div>

        <Card className="bg-slate-50">
          <CardContent className="pt-4">
            <h4 className="font-semibold mb-2">Trading Alpha</h4>
            <p className="font-mono text-sm bg-white p-2 rounded mb-2">Expected Trading Alpha = {pct(d?.absolute_return.trading_alpha)}</p>
            <p className="text-sm text-slate-600">
              Alpha represents manager skill beyond systematic factor exposures. The built-in value takes 50% of the
              historical alpha (~2%), to account for alpha decay, survivor bias, and capacity constraints.
            </p>
          </CardContent>
        </Card>
      </section>

      {/* Income Return */}
      <section id="income-return" className="mb-12 scroll-mt-24">
        <h2 className="text-2xl font-bold text-slate-800 border-b-2 border-slate-800 pb-2 mb-4 flex items-center gap-2">
          <Coins className="h-6 w-6" />
          Income Return
        </h2>

        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 font-mono text-sm mb-6">
          <strong>Nominal Return = Income Return + Capital Return</strong>
        </div>

        <p className="mb-4">
          The <strong>Income Return</strong> column shows the part of each nominal return that is expected to be paid
          out as cash: coupons, dividends or interest. It is a split of the nominal return, <strong>not an extra
          building block</strong>. Changing an income input such as a bond&apos;s average coupon or price changes the split
          between income and capital, not the expected return.
        </p>

        <div className="overflow-x-auto mb-6">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-slate-800 text-white">
                <th className="p-2 text-left">Asset class</th>
                <th className="p-2 text-left">Income measure</th>
                <th className="p-2 text-right">Default</th>
                <th className="p-2 text-left">Reference index and source</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b"><td className="p-2 font-medium">Liquidity</td><td className="p-2">E[T-Bill] of the base currency</td><td className="p-2 text-right">= nominal return</td><td className="p-2 text-slate-600">Computed by the macro model. Cash earns its whole return as interest.</td></tr>
              <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Bonds Global (USD)</td><td className="p-2">Index average coupon ÷ average price</td><td className="p-2 text-right">{income(usd, 'bonds_global')}</td><td className="p-2 text-slate-600">ICE US Treasury Core Bond Index (iShares U.S. Treasury Bond ETF)</td></tr>
              <tr className="border-b"><td className="p-2 font-medium">Bonds Global (EUR)</td><td className="p-2">Index average coupon ÷ average price</td><td className="p-2 text-right">{income(eur, 'bonds_global')}</td><td className="p-2 text-slate-600">Bloomberg Euro Treasury Bond Index (iShares Core € Govt Bond UCITS ETF)</td></tr>
              <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Bonds Global (CHF)</td><td className="p-2">Index average coupon ÷ average price</td><td className="p-2 text-right">{income(chf, 'bonds_global')}</td><td className="p-2 text-slate-600">SBI Domestic Government 7-15 (iShares Swiss Domestic Government Bond 7-15 ETF). No fund page for the all-maturity Swiss government index was found, so the 7-15 year index is used for every Swiss figure.</td></tr>
              <tr className="border-b"><td className="p-2 font-medium">Bonds HY</td><td className="p-2">Index average coupon ÷ average price</td><td className="p-2 text-right">{income(usd, 'bonds_hy')}</td><td className="p-2 text-slate-600">ICE BofA US High Yield Index (index characteristics on the SPDR Portfolio High Yield Bond ETF page)</td></tr>
              <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Bonds EM</td><td className="p-2">Index average coupon ÷ average price</td><td className="p-2 text-right">{income(usd, 'bonds_em')}</td><td className="p-2 text-slate-600">J.P. Morgan EMBI Global Diversified Core Index (iShares J.P. Morgan USD Emerging Markets Bond ETF)</td></tr>
              <tr className="border-b"><td className="p-2 font-medium">Bonds Inflation Linked (USD)</td><td className="p-2">Index average real coupon ÷ average price</td><td className="p-2 text-right">{income(usd, 'inflation_linked')}</td><td className="p-2 text-slate-600">Bloomberg 1-10 Year U.S. Government Inflation-Linked Bond Index (index characteristics on the SPDR Bloomberg 1-10 Year TIPS ETF page)</td></tr>
              <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Bonds Inflation Linked (EUR)</td><td className="p-2">Index average real coupon ÷ average price</td><td className="p-2 text-right">{income(eur, 'inflation_linked')}</td><td className="p-2 text-slate-600">Bloomberg Euro Government Inflation-Linked Bond Index (iShares € Inflation Linked Govt Bond UCITS ETF)</td></tr>
              <tr className="border-b"><td className="p-2 font-medium">Equity US / Europe / Japan / EM</td><td className="p-2">Dividend yield</td><td className="p-2 text-right">{EQUITY_REGIONS.map((r) => pct(d?.equity[r]?.dividend_yield)).join(' / ')}</td><td className="p-2 text-slate-600">The Dividend Yield input of the equity model (the same value is used by both equity models)</td></tr>
              <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Absolute Return</td><td className="p-2">None</td><td className="p-2 text-right">0.00%</td><td className="p-2 text-slate-600">Hedge funds are assumed to reinvest their returns rather than distribute them</td></tr>
            </tbody>
          </table>
        </div>

        <Card className="bg-slate-50">
          <CardContent className="pt-4">
            <h4 className="font-semibold mb-2">How to read it</h4>
            <ul className="text-sm text-slate-600 list-disc pl-5 space-y-1">
              <li>
                <strong>Income can be higher than the nominal return.</strong> The capital return is then negative.
                High yield pays {dec(engineReturn(usd, 'bonds_hy', 'income_return'))} of its price in coupons but is
                expected to lose {dec(hy('credit_credit_loss'))} a year to defaults, and bonds priced above par (Swiss
                government bonds: {pct(d?.bonds.global.chf.coupon_rate)} coupon against a{' '}
                {pct(d?.bonds.global.chf.current_yield)} yield) give the difference back as they pull to par.
              </li>
              <li>
                <strong>Income is not converted into the base currency.</strong> The FX adjustment on foreign assets
                is treated as capital return, so the income of an asset is the same in every base currency.
              </li>
              <li>
                <strong>Inflation-linked bonds</strong> count only the real coupon. The inflation uplift accrues to
                principal and is part of the capital return.
              </li>
              <li>
                <strong>Equities</strong> count cash dividends only. Buybacks (Grinold-Kroner model), growth and
                valuation changes are capital return.
              </li>
              <li>
                <strong>Bond income is the coupon divided by the price</strong>, not the coupon rate. A bond bought
                below par pays more cash per unit invested than its coupon rate: high yield has a{' '}
                {pct(d?.bonds.hy.coupon_rate)} coupon at an average price of {num(d?.bonds.hy.price)}, so it pays{' '}
                {dec(engineReturn(usd, 'bonds_hy', 'income_return'))} of the money invested. The index average price is published
                for high yield and US TIPS. For the other indices it is estimated as the price of one bond with the
                coupon, yield and maturity of the index. On the two indices with a published price the estimate is
                within one point, which is less than 0.1% of income.
              </li>
              <li>
                The bond coupons and prices are editable under Bonds in the input panel (<em>Avg Coupon</em>,{' '}
                <em>Avg Price</em>). The built-in defaults were read from the pages of index-tracking funds on
                17 December 2026, together with the yield, duration and maturity of the same index. The quarterly
                assumption refresh can replace them; the figures on this page are always the ones in use.
              </li>
            </ul>
          </CardContent>
        </Card>
      </section>

      {/* Default Assumptions */}
      <section id="default-assumptions" className="mb-12 scroll-mt-24">
        <h2 className="text-2xl font-bold text-slate-800 border-b-2 border-slate-800 pb-2 mb-4 flex items-center gap-2">
          <Table className="h-6 w-6" />
          Default Assumptions
        </h2>
        <p className="mb-4 text-slate-600">
          Complete list of the default input assumptions the calculator uses now. {defaultsStatus} Only the admin
          changes the defaults: by applying the quarterly assumption refresh or by editing them here. Users can
          override any input in the dashboard for their own scenarios, which leaves the defaults unchanged.
        </p>

        <DefaultsEditor defaults={d ? { ...d, equity_gk: gk } : null} isAdmin={isSuperUser} onSaved={live.reload}>
        <Tabs value={defaultsTab} onValueChange={setSelectedTab} className="w-full">
          <TabsList className="grid w-full grid-cols-3 md:grid-cols-6 h-auto">
            <TabsTrigger value="macro-defaults">Macro</TabsTrigger>
            <TabsTrigger value="bonds-defaults">Bonds</TabsTrigger>
            <TabsTrigger value="equity-defaults">Equity</TabsTrigger>
            <TabsTrigger value="alt-defaults">Absolute Return</TabsTrigger>
            <TabsTrigger value="constants-defaults">Model Constants</TabsTrigger>
            <TabsTrigger value="vol-defaults">Volatility</TabsTrigger>
          </TabsList>

          {/* Macro Defaults */}
          <TabsContent value="macro-defaults" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Macro Economic Assumptions</CardTitle>
              </CardHeader>
              <CardContent>
                <h4 className="font-semibold mb-3">Building Block Inputs</h4>
                <div className="overflow-x-auto mb-6">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-800 text-white">
                        <th className="p-2 text-left">Input</th>
                        <th className="p-2 text-right">US</th>
                        <th className="p-2 text-right">Eurozone</th>
                        <th className="p-2 text-right">Japan</th>
                        <th className="p-2 text-right">EM</th>
                        <th className="p-2 text-right">Switzerland*</th>
                      </tr>
                    </thead>
                    <tbody>
                      <ValueRows
                        rows={[
                          ['Current Headline Inflation', macroFields('current_headline_inflation')],
                          ['Long-Term Inflation Target', macroFields('long_term_inflation')],
                          ['Current T-Bill Rate', macroFields('current_tbill')],
                          ['Country Factor', macroFields('country_factor')],
                          ['Population Growth', macroFields('population_growth')],
                          ['Productivity Growth', macroFields('productivity_growth')],
                          ['MY Ratio (Middle/Young)', macroFields('my_ratio', (v) => fixed(v), '')],
                        ]}
                      />
                    </tbody>
                  </table>
                </div>

                <h4 className="font-semibold mb-3">Computed 10-Year Forecasts (from building blocks)</h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-blue-800 text-white">
                        <th className="p-2 text-left">Forecast</th>
                        <th className="p-2 text-right">US</th>
                        <th className="p-2 text-right">Eurozone</th>
                        <th className="p-2 text-right">Japan</th>
                        <th className="p-2 text-right">EM</th>
                        <th className="p-2 text-right">Switzerland*</th>
                      </tr>
                    </thead>
                    <tbody>
                      <ValueRows
                        stripe="bg-blue-50"
                        rows={[
                          ['E[Inflation] (10yr avg)', macroCells('inflation_forecast')],
                          ['E[Real GDP Growth] (10yr avg)', macroCells('rgdp_growth')],
                          ['E[T-Bill Rate] (10yr avg)', macroCells('tbill_forecast')],
                        ]}
                      />
                    </tbody>
                  </table>
                </div>

                <Card className="bg-blue-50 border-blue-200 mt-4">
                  <CardContent className="pt-4">
                    <p className="text-sm text-blue-700">
                      <strong>Note:</strong> The computed forecasts are derived from the building block inputs using the macro models
                      (30/70 weighting for inflation and T-Bill, GDP from population + productivity + demographics).
                      Users can override these forecasts directly, which takes priority over the building block computation.
                    </p>
                    <p className="text-sm text-blue-700 mt-2">
                      <strong>* Switzerland (CHF base only):</strong> the built-in values were calibrated mid-2026
                      from FSO CPI (0.5% YoY), SNB policy rate (0%, SARON ≈ −0.04%), FSO population growth (0.7%) and
                      productivity (~1.0%), with a 1.0% long-term inflation anchor (SNB price-stability range 0–2%). The
                      strongly negative country factor reflects the safe-haven franc: Swiss short rates sit structurally below
                      the GDP + inflation equilibrium. Switzerland is excluded from the Global GDP weights and only
                      affects results in CHF base.
                    </p>
                  </CardContent>
                </Card>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Bond Defaults */}
          <TabsContent value="bonds-defaults" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Bond Default Assumptions</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-800 text-white">
                        <th className="p-2 text-left">Input</th>
                        <th className="p-2 text-right">Bonds Global</th>
                        <th className="p-2 text-right">Bonds HY</th>
                        <th className="p-2 text-right">Bonds EM</th>
                      </tr>
                    </thead>
                    <tbody>
                      <ValueRows
                        rows={[
                          ['Current Yield', [globalFields('current_yield', pctF, '%'), F('bonds.hy.current_yield', pctF, '%'), F('bonds.em.current_yield', pctF, '%')]],
                          ['Duration (years)', [globalFields('duration', num, 'y'), F('bonds.hy.duration', num, 'y'), F('bonds.em.duration', num, 'y')]],
                          ['Maturity (years)', [globalFields('maturity', num, 'y'), F('bonds.hy.maturity', num, 'y'), F('bonds.em.maturity', num, 'y')]],
                          [
                            <>Fair Term Premium <span className="font-normal text-slate-500">(at index maturity)</span></>,
                            [globalFields('fair_term_premium', pctF, '%'), F('bonds.hy.fair_term_premium', pctF, '%'), F('bonds.em.fair_term_premium', pctF, '%')],
                          ],
                          [
                            <>Current Term Premium <span className="font-normal text-slate-500">(derived, not an input)</span></>,
                            [
                              GLOBAL_REGIMES.map((g) => dec(engineValue(runFor[g], 'bonds_global', 'yield_current_term_premium'))).join(' / '),
                              dec(hy('yield_current_term_premium')),
                              dec(em('yield_current_term_premium')),
                            ],
                          ],
                          ['Credit Spread', ['--', F('bonds.hy.credit_spread', pctF, '%'), '--']],
                          ['Fair Credit Spread', ['--', F('bonds.hy.fair_credit_spread', pctF, '%'), '--']],
                          ['Default Rate', ['--', F('bonds.hy.default_rate', pctF, '%'), F('bonds.em.default_rate', pctF, '%')]],
                          ['Recovery Rate', ['--', F('bonds.hy.recovery_rate', (v) => pct(v, 1), '%'), F('bonds.em.recovery_rate', (v) => pct(v, 1), '%')]],
                          ['Annual Credit Loss', ['0.00%', dec(hy('credit_credit_loss')), dec(em('credit_credit_loss'))]],
                          [
                            <>Avg Coupon <span className="font-normal text-slate-500">(Income Return only)</span></>,
                            [globalFields('coupon_rate', pctF, '%'), F('bonds.hy.coupon_rate', pctF, '%'), F('bonds.em.coupon_rate', pctF, '%')],
                          ],
                          [
                            <>Avg Price <span className="font-normal text-slate-500">(% of par, Income Return only)</span></>,
                            [globalFields('price', num, ''), F('bonds.hy.price', num), F('bonds.em.price', num)],
                          ],
                        ]}
                      />
                    </tbody>
                  </table>
                </div>

                <Card className="bg-amber-50 border-amber-200 mt-4">
                  <CardContent className="pt-4">
                    <p className="text-sm text-amber-700">
                      <strong>Credit Loss Formula:</strong> Annual Credit Loss = Default Rate x (1 - Recovery Rate).
                      Bonds Global (government bonds) are assumed default-free.
                      Bonds EM uses US macro assumptions since they are USD-denominated hard currency bonds.
                    </p>
                    <p className="text-sm text-amber-700 mt-2">
                      <strong>Bonds Global is regime-based:</strong> values shown as USD / EUR / CHF.
                      In USD mode the engine uses the US Treasury index and US macro; in EUR mode the euro area
                      government bond index and Eurozone macro; in CHF mode Swiss Confederation (Eidgenossen) bonds
                      and Swiss macro. The Swiss curve is flat: in CHF mode the current term premium is{' '}
                      {dec(engineValue(chf, 'bonds_global', 'yield_current_term_premium'))} (yield{' '}
                      {pct(d?.bonds.global.chf.current_yield)} vs E[T-Bill] {pct(d?.macro.switzerland.tbill_forecast)}).
                      No FX adjustment is applied in any mode: Bonds Global is treated as a native-currency asset.
                    </p>
                    <p className="text-sm text-amber-700 mt-2">
                      <strong>Current Term Premium</strong> is shown for reference. It is derived from the Current Yield
                      and the T-Bill forecast and cannot be entered. <strong>Fair Term Premium</strong> is the fair
                      premium at the index maturity: a 10-year fair premium scaled by Maturity ÷ 10. The values in use
                      correspond to 10-year fair premiums of {tenYearFair('usd')} (USD), {tenYearFair('eur')} (EUR) and{' '}
                      {tenYearFair('chf')} (CHF).
                    </p>
                  </CardContent>
                </Card>

                <h4 className="font-semibold mt-6 mb-2">Bonds Inflation Linked</h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-800 text-white">
                        <th className="p-2 text-left">Input</th>
                        <th className="p-2 text-right">USD (US TIPS)</th>
                        <th className="p-2 text-right">EUR</th>
                      </tr>
                    </thead>
                    <tbody>
                      <ValueRows
                        rows={[
                          ['Current Real Yield', (['usd', 'eur'] as const).map((g) => F(`bonds.inflation_linked.${g}.current_real_yield`, pctF, '%'))],
                          ['Duration (years)', (['usd', 'eur'] as const).map((g) => F(`bonds.inflation_linked.${g}.duration`, num, 'y'))],
                          ['Maturity (years)', (['usd', 'eur'] as const).map((g) => F(`bonds.inflation_linked.${g}.maturity`, num, 'y'))],
                          ['Fair Real Term Premium', (['usd', 'eur'] as const).map((g) => F(`bonds.inflation_linked.${g}.fair_real_term_premium`, pctF, '%'))],
                          [
                            <>Current Real Term Premium <span className="font-normal text-slate-500">(derived, not an input)</span></>,
                            [dec(il('real_current_real_term_premium')), dec(engineValue(eur, 'inflation_linked', 'real_current_real_term_premium'))],
                          ],
                          ['Inflation Beta', (['usd', 'eur'] as const).map((g) => F(`bonds.inflation_linked.${g}.inflation_beta`, (v) => fixed(v)))],
                          ['Index Lag Drag', (['usd', 'eur'] as const).map((g) => F(`bonds.inflation_linked.${g}.index_lag_drag`, pctF, '%'))],
                          ['Liquidity/Technical', (['usd', 'eur'] as const).map((g) => F(`bonds.inflation_linked.${g}.liquidity_technical`, pctF, '%'))],
                          [
                            <>Avg Real Coupon <span className="font-normal text-slate-500">(Income Return only)</span></>,
                            (['usd', 'eur'] as const).map((g) => F(`bonds.inflation_linked.${g}.coupon_rate`, pctF, '%')),
                          ],
                          [
                            <>Avg Price <span className="font-normal text-slate-500">(% of par, Income Return only)</span></>,
                            (['usd', 'eur'] as const).map((g) => F(`bonds.inflation_linked.${g}.price`, num)),
                          ],
                        ]}
                      />
                    </tbody>
                  </table>
                </div>

                <h4 className="font-semibold mt-6 mb-2">Where the bond defaults come from</h4>
                <p className="text-sm text-slate-600 mb-2">
                  Yield, duration, maturity and coupon of each bucket describe one reference index. The built-in values
                  were read from the pages of funds that track the index, all as of 17 December 2026; the quarterly
                  assumption refresh can replace them, and the tables above always show the values in use. Two yields are built to
                  match the model instead of being read off a fund page: the yield of the high yield bucket and the US TIPS real
                  yield (see the table). Average prices are published for high yield and US TIPS and estimated for
                  the other indices.
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-800 text-white">
                        <th className="p-2 text-left">Bucket</th>
                        <th className="p-2 text-left">Reference index</th>
                        <th className="p-2 text-left">Read from</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b"><td className="p-2 font-medium">Bonds Global (USD)</td><td className="p-2">ICE US Treasury Core Bond Index</td><td className="p-2 text-slate-600">iShares U.S. Treasury Bond ETF</td></tr>
                      <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Bonds Global (EUR)</td><td className="p-2">Bloomberg Euro Treasury Bond Index</td><td className="p-2 text-slate-600">iShares Core € Govt Bond UCITS ETF. The index holds all euro area governments, so its yield includes the spread of France, Italy and Spain over Germany.</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Bonds Global (CHF)</td><td className="p-2">SBI Domestic Government 7-15</td><td className="p-2 text-slate-600">iShares Swiss Domestic Government Bond 7-15 ETF</td></tr>
                      <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Bonds HY</td><td className="p-2">ICE BofA US High Yield Index</td><td className="p-2 text-slate-600">Index characteristics on the SPDR Portfolio High Yield Bond ETF page: option-adjusted spread and duration, average maturity, coupon and price. The yield is the US Treasury par yield at the index maturity (US Treasury yield curve) plus the option-adjusted spread, rather than the yield to worst on the page.</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Bonds EM</td><td className="p-2">J.P. Morgan EMBI Global Diversified Core Index</td><td className="p-2 text-slate-600">iShares J.P. Morgan USD Emerging Markets Bond ETF</td></tr>
                      <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Bonds Inflation Linked (USD)</td><td className="p-2">Bloomberg 1-10 Year U.S. Government Inflation-Linked Bond Index</td><td className="p-2 text-slate-600">Index characteristics on the SPDR Bloomberg 1-10 Year TIPS ETF page. That page gives no real yield, so the real yield is the US Treasury 5-year par real yield, which matches the 4.6-year maturity of the index. A bond with the coupon and maturity of the index priced at that yield is worth 94.4, against a published index price of 94.41.</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Bonds Inflation Linked (EUR)</td><td className="p-2">Bloomberg Euro Government Inflation-Linked Bond Index</td><td className="p-2 text-slate-600">iShares € Inflation Linked Govt Bond UCITS ETF</td></tr>
                    </tbody>
                  </table>
                </div>

                <Card className="bg-blue-50 border-blue-200 mt-4">
                  <CardContent className="pt-4">
                    <p className="text-sm text-blue-700">
                      <strong>Bonds Inflation Linked:</strong> Defaults are regime-specific (table above). In USD base mode,
                      the model uses US TIPS assumptions; in EUR base mode, it uses EUR inflation-linked sovereign assumptions.
                      The average real coupon and average price set the Income Return. The current real term premium is derived:
                      Current Real Yield − (E[T-Bill] − E[Inflation]). <strong>Not offered in CHF base:</strong> Switzerland has no
                      domestic inflation-linked government bond market, so CHF results contain 9 asset classes.
                    </p>
                  </CardContent>
                </Card>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Equity Defaults */}
          <TabsContent value="equity-defaults" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Equity Default Assumptions</CardTitle>
              </CardHeader>
              <CardContent>
                <h4 className="font-semibold mb-3">RA Model (CAEY-Based)</h4>
                <div className="overflow-x-auto mb-6">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-800 text-white">
                        <th className="p-2 text-left">Input</th>
                        <th className="p-2 text-right">US</th>
                        <th className="p-2 text-right">Europe</th>
                        <th className="p-2 text-right">Japan</th>
                        <th className="p-2 text-right">EM</th>
                      </tr>
                    </thead>
                    <tbody>
                      <ValueRows
                        rows={[
                          ['Dividend Yield', EQUITY_REGIONS.map((r) => F(`equity.${r}.dividend_yield`, pctF, '%'))],
                          ['Current CAEY (1/CAPE)', EQUITY_REGIONS.map((r) => F(`equity.${r}.current_caey`, pctF, '%'))],
                          ['Fair CAEY', EQUITY_REGIONS.map((r) => F(`equity.${r}.fair_caey`, pctF, '%'))],
                          ['Implied CAPE (Current)', equityCells((r) => (d ? times(100 / d.equity[r].current_caey) : '…'))],
                          ['Implied CAPE (Fair)', equityCells((r) => (d ? times(100 / d.equity[r].fair_caey) : '…'))],
                          ['Country Real EPS Growth', EQUITY_REGIONS.map((r) => F(`equity.${r}.real_eps_growth`, pctF, '%'))],
                          ['Regional EPS Growth', EQUITY_REGIONS.map((r) => F(`equity.${r}.regional_eps_growth`, pctF, '%'))],
                          ['Blended EPS Growth', equityCells((r) => dec(engineValue(usd, `equity_${r}`, 'eps_blended_eps_growth')))],
                          ['Reversion Speed', EQUITY_REGIONS.map((r) => F(`equity.${r}.reversion_speed`, (v) => pct(v, 0), '%'))],
                        ]}
                      />
                    </tbody>
                  </table>
                </div>

                <h4 className="font-semibold mb-3">Grinold-Kroner Model (P/E-Based)</h4>
                <div className="overflow-x-auto mb-4">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-purple-800 text-white">
                        <th className="p-2 text-left">Input</th>
                        <th className="p-2 text-right">US</th>
                        <th className="p-2 text-right">Europe</th>
                        <th className="p-2 text-right">Japan</th>
                        <th className="p-2 text-right">EM</th>
                      </tr>
                    </thead>
                    <tbody>
                      <ValueRows
                        stripe="bg-purple-50"
                        rows={[
                          ['Dividend Yield', EQUITY_REGIONS.map((r) => F(`equity_gk.${r}.dividend_yield`, pctF, '%'))],
                          ['Net Buyback Yield', EQUITY_REGIONS.map((r) => F(`equity_gk.${r}.net_buyback_yield`, pctF, '%'))],
                          ['Revenue-GDP Wedge', EQUITY_REGIONS.map((r) => F(`equity_gk.${r}.revenue_gdp_wedge`, pctF, '%'))],
                          ['Margin Change', EQUITY_REGIONS.map((r) => F(`equity_gk.${r}.margin_change`, pctF, '%'))],
                          ['Current Forward P/E', EQUITY_REGIONS.map((r) => F(`equity_gk.${r}.current_pe`, (v) => times(v), 'x'))],
                          ['Target P/E', EQUITY_REGIONS.map((r) => F(`equity_gk.${r}.target_pe`, (v) => times(v), 'x'))],
                        ]}
                      />
                    </tbody>
                  </table>
                </div>

                <Card className="bg-purple-50 border-purple-200 mt-4">
                  <CardContent className="pt-4">
                    <p className="text-sm text-purple-700">
                      <strong>Revenue Growth</strong> is not listed above because it is auto-computed from macro:
                      Revenue Growth = Regional Inflation + Regional GDP + Wedge. For example, US:{' '}
                      {dec(engineValue(usdGK, 'equity_us', 'revenue_macro_inflation'))} +{' '}
                      {dec(engineValue(usdGK, 'equity_us', 'revenue_macro_rgdp'))} +{' '}
                      {dec(engineValue(usdGK, 'equity_us', 'revenue_revenue_gdp_wedge'))} ={' '}
                      {dec(engineValue(usdGK, 'equity_us', 'revenue_revenue_growth_computed'))}.
                      The Revenue-GDP Wedge captures how corporate revenue growth differs from nominal GDP (e.g., US companies have global revenue exposure).
                    </p>
                  </CardContent>
                </Card>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Absolute Return Defaults */}
          <TabsContent value="alt-defaults" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Absolute Return (Hedge Fund) Default Assumptions</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-800 text-white">
                        <th className="p-2 text-left">Factor</th>
                        <th className="p-2 text-right">Beta Exposure</th>
                        <th className="p-2 text-right">Historical Premium</th>
                        <th className="p-2 text-right">Expected Premium (50%)</th>
                        <th className="p-2 text-right">Contribution</th>
                      </tr>
                    </thead>
                    <tbody>
                      <ValueRows
                        rows={[
                          ['Market (MKT-RF)', [F('absolute_return.beta_market', (v) => fixed(v)), '--', 'E[US Equity] - E[T-Bill]', 'Dynamic']],
                          ['Size (SMB)', [F('absolute_return.beta_size', (v) => fixed(v)), '2.00%', '1.00%', dec(engineValue(usd, 'absolute_return', 'factor_size'))]],
                          ['Value (HML)', [F('absolute_return.beta_value', (v) => fixed(v)), '3.00%', '1.50%', dec(engineValue(usd, 'absolute_return', 'factor_value'))]],
                          ['Profitability (RMW)', [F('absolute_return.beta_profitability', (v) => fixed(v)), '2.50%', '1.25%', dec(engineValue(usd, 'absolute_return', 'factor_profitability'))]],
                          ['Investment (CMA)', [F('absolute_return.beta_investment', (v) => fixed(v)), '2.50%', '1.25%', dec(engineValue(usd, 'absolute_return', 'factor_investment'))]],
                          ['Momentum (UMD)', [F('absolute_return.beta_momentum', (v) => fixed(v)), '6.00%', '3.00%', dec(engineValue(usd, 'absolute_return', 'factor_momentum'))]],
                        ]}
                      />
                      <tr className="border-b font-semibold"><td className="p-2">Trading Alpha</td><td className="p-2 text-right">--</td><td className="p-2 text-right">~2.00%</td><td className="p-2 text-right">{F('absolute_return.trading_alpha', pctF, '%')}</td><td className="p-2 text-right">{pct(d?.absolute_return.trading_alpha)}</td></tr>
                    </tbody>
                  </table>
                </div>

                <Card className="bg-slate-50 border-slate-200 mt-4">
                  <CardContent className="pt-4">
                    <p className="text-sm text-slate-700">
                      <strong>Total Return Formula:</strong> E[HF Return] = E[T-Bill] + Market Beta Contribution + Factor Premia + Trading Alpha.
                      Factor premia use 50% of historical estimates. The built-in trading alpha is a 50% haircut on ~2%
                      historical alpha, to account for alpha decay, survivorship bias, and capacity constraints.
                    </p>
                  </CardContent>
                </Card>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Model Constants (fixed, not user-adjustable) */}
          <TabsContent value="constants-defaults" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Model Constants (Fixed Defaults)</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-slate-600 mb-4">
                  These values are built into the calculation and cannot be changed from the input panel.
                  In the dashboard&apos;s component breakdowns they are the terms marked with a lock.
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-800 text-white">
                        <th className="p-2 text-left">Constant</th>
                        <th className="p-2 text-right">Value</th>
                        <th className="p-2 text-left">Where it is used</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b"><td className="p-2 font-medium">Forecast horizon</td><td className="p-2 text-right">10 years</td><td className="p-2 text-slate-600">All asset classes; bond and Grinold-Kroner valuation are spread over it</td></tr>
                      <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Current / long-term weights</td><td className="p-2 text-right">30% / 70%</td><td className="p-2 text-slate-600">Macro: E[Inflation] and E[T-Bill] = 30% × current + 70% × long-term</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">T-Bill rate floor</td><td className="p-2 text-right">-0.75%</td><td className="p-2 text-slate-600">Macro: lower bound on the long-term T-Bill rate</td></tr>
                      <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Global GDP weights</td><td className="p-2 text-right">US 26 / Eurozone 15 / Japan 5 / EM 40</td><td className="p-2 text-slate-600">Global GDP growth (rescaled to 100%), which caps RA equity earnings growth</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Term premium gap closed each month</td><td className="p-2 text-right">3%</td><td className="p-2 text-slate-600">Bonds: the one path the term premium follows from its current level to fair value. The two rows below follow from it</td></tr>
                      <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Term premium current weight</td><td className="p-2 text-right">27.1%</td><td className="p-2 text-slate-600">Bond yield and roll: average share of the gap still open over the horizon. Avg Term Premium = Fair + 27.1% × (Current − Fair)</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Term premium reversion</td><td className="p-2 text-right">97.4%</td><td className="p-2 text-slate-600">Bond valuation: share of the gap to fair value closed over the horizon (3% a month for 120 months)</td></tr>
                      <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Credit spread reversion</td><td className="p-2 text-right">50%</td><td className="p-2 text-slate-600">Bonds HY: share of the gap to the fair credit spread closed over the horizon. Sets both the average spread earned as carry and the spread valuation</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">EM spread over US T-Bill</td><td className="p-2 text-right">2.00%</td><td className="p-2 text-slate-600">Bonds EM yield: added to the US T-Bill path</td></tr>
                      <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Sovereign default / recovery rate</td><td className="p-2 text-right">0% / 100%</td><td className="p-2 text-slate-600">Bonds Global and Bonds Inflation Linked are treated as default-free</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Country / regional EPS weights</td><td className="p-2 text-right">50% / 50%</td><td className="p-2 text-slate-600">Equity (RA): blended real EPS growth</td></tr>
                      <tr className="border-b bg-slate-50"><td className="p-2 font-medium">CAEY reversion period</td><td className="p-2 text-right">20 years</td><td className="p-2 text-slate-600">Equity (RA) valuation: time for CAEY to revert fully to fair value</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Factor premium haircut</td><td className="p-2 text-right">50%</td><td className="p-2 text-slate-600">Absolute Return: expected Size, Value, Profitability, Investment and Momentum premia are half their historical level (see the Absolute Return tab)</td></tr>
                      <tr className="border-b bg-slate-50"><td className="p-2 font-medium">FX carry / PPP weights</td><td className="p-2 text-right">30% / 70%</td><td className="p-2 text-slate-600">FX adjustment: 30% × T-Bill differential + 70% × inflation differential</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Absolute Return distribution yield</td><td className="p-2 text-right">0%</td><td className="p-2 text-slate-600">Income Return: hedge funds are assumed to reinvest their returns rather than distribute them</td></tr>
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Volatility Defaults */}
          <TabsContent value="vol-defaults" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Expected Volatility (Long-Term Historical Estimates)</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-800 text-white">
                        <th className="p-2 text-left">Asset Class</th>
                        <th className="p-2 text-right">Expected Volatility</th>
                        <th className="p-2 text-left">Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b"><td className="p-2 font-medium">Liquidity</td><td className="p-2 text-right">1.0%</td><td className="p-2 text-slate-600">Cash / T-Bills, minimal volatility</td></tr>
                      <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Bonds Global</td><td className="p-2 text-right">6.0%</td><td className="p-2 text-slate-600">DM government bonds, duration-driven</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Bonds HY</td><td className="p-2 text-right">10.0%</td><td className="p-2 text-slate-600">Credit spread volatility adds to rate vol</td></tr>
                      <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Bonds EM</td><td className="p-2 text-right">12.0%</td><td className="p-2 text-slate-600">EM sovereign credit + rate volatility</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Equity US</td><td className="p-2 text-right">16.0%</td><td className="p-2 text-slate-600">S&P 500 long-term historical</td></tr>
                      <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Equity Europe</td><td className="p-2 text-right">18.0%</td><td className="p-2 text-slate-600">MSCI Europe, slightly higher than US</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Equity Japan</td><td className="p-2 text-right">18.0%</td><td className="p-2 text-slate-600">MSCI Japan, currency adds vol for foreign investors</td></tr>
                      <tr className="border-b bg-slate-50"><td className="p-2 font-medium">Equity EM</td><td className="p-2 text-right">24.0%</td><td className="p-2 text-slate-600">MSCI EM, includes FX and political risk</td></tr>
                      <tr className="border-b"><td className="p-2 font-medium">Absolute Return</td><td className="p-2 text-right">8.0%</td><td className="p-2 text-slate-600">Diversified hedge fund composite</td></tr>
                    </tbody>
                  </table>
                </div>

                <Card className="bg-blue-50 border-blue-200 mt-4">
                  <CardContent className="pt-4">
                    <p className="text-sm text-blue-700">
                      <strong>Note:</strong> These volatility estimates are used for the Risk-Return Profile chart.
                      They represent long-term annualised standard deviations and are not currently user-adjustable.
                      Volatility figures are based on historical data and may not reflect future conditions.
                    </p>
                  </CardContent>
                </Card>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
        </DefaultsEditor>
      </section>

      {/* FAQ */}
      <section id="faq" className="mb-12">
        <h2 className="text-2xl font-bold text-slate-800 border-b-2 border-slate-800 pb-2 mb-4">
          Frequently Asked Questions
        </h2>

        <Accordion type="single" collapsible className="w-full">
          <AccordionItem value="item-1">
            <AccordionTrigger>Why are US equity returns lower than historical averages?</AccordionTrigger>
            <AccordionContent>
              <p className="mb-2">US equity returns in the model may be lower than historical averages (10%+) for several reasons:</p>
              <ol className="list-decimal list-inside space-y-2">
                <li><strong>High Valuations</strong>: Current CAEY of 2.48% (CAPE ~40) is below fair value of 5.0% (CAPE ~20). This creates a valuation headwind.</li>
                <li><strong>Lower Dividend Yields</strong>: Current yields (~1.13%) are near all-time lows vs historical averages (~4%).</li>
                <li><strong>Building Block Approach</strong>: The model builds returns from fundamentals rather than extrapolating historical returns.</li>
              </ol>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="item-2">
            <AccordionTrigger>Why is there a GDP cap on EPS growth?</AccordionTrigger>
            <AccordionContent>
              <p>Corporate earnings cannot grow faster than the economy indefinitely because profits are a share of GDP. If profits grew faster than GDP, they would eventually exceed 100% of GDP (impossible). The cap prevents overly optimistic assumptions in high-growth regions.</p>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="item-3">
            <AccordionTrigger>What's the difference between Basic and Advanced mode?</AccordionTrigger>
            <AccordionContent>
              <p className="mb-2"><strong>Basic Mode</strong> provides direct forecast overrides (E[Inflation], E[GDP], E[T-Bill]) and primary asset inputs.</p>
              <p><strong>Advanced Mode</strong> adds building block inputs (population growth, productivity, MY ratio) and full control over how forecasts are computed.</p>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="item-4">
            <AccordionTrigger>How should I interpret negative valuation returns?</AccordionTrigger>
            <AccordionContent>
              <p className="mb-2">Negative valuation returns indicate that current valuations are <strong>expensive</strong> relative to fair value:</p>
              <ul className="list-disc list-inside space-y-1">
                <li><strong>Bonds</strong>: Negative valuation = term premiums expected to rise → yields rise → prices fall</li>
                <li><strong>Equities</strong>: Negative valuation = CAEY expected to rise → CAPE expected to fall → P/E compression</li>
              </ul>
              <p className="mt-2">Total return can still be positive if yield and growth components are large enough.</p>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="item-5">
            <AccordionTrigger>How do I use the asset breakdown feature?</AccordionTrigger>
            <AccordionContent>
              <p className="mb-2">Click on any asset class row in the results table to expand a detailed breakdown showing:</p>
              <ul className="list-disc list-inside space-y-1">
                <li>The main return formula for that asset class</li>
                <li>A waterfall chart showing return attribution by component</li>
                <li>Component details with formulas and current input values</li>
                <li>Blue badges with * indicate values you've overridden from defaults</li>
              </ul>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="item-6">
            <AccordionTrigger>What is the difference between the RA and Grinold-Kroner equity models?</AccordionTrigger>
            <AccordionContent>
              <p className="mb-2">The <strong>RA Model</strong> uses CAEY (cyclically adjusted earnings yield) for valuation and produces a <strong>real</strong> return (DY + EPS Growth + Valuation). You add inflation to get nominal.</p>
              <p className="mb-2">The <strong>Grinold-Kroner Model</strong> uses forward P/E for valuation and produces a <strong>nominal</strong> return directly (DY + Buyback + Revenue Growth + Margin Change + Valuation). Revenue growth is auto-computed from macro unless overridden.</p>
              <p>Use the toggle in the <strong>Equity</strong> input tab to switch between them. All four equity regions switch together.</p>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="item-7">
            <AccordionTrigger>Why does Revenue Growth differ from what I entered?</AccordionTrigger>
            <AccordionContent>
              <p className="mb-2">In the GK model, Revenue Growth is <strong>auto-computed</strong> from macro forecasts:</p>
              <p className="font-mono text-sm bg-slate-100 p-2 rounded mb-2">Revenue Growth = Regional Inflation + Regional Real GDP + Revenue-GDP Wedge</p>
              <p className="mb-2">The input field shows a static default (e.g., 2.5% for Japan) but the actual calculation uses the live macro-derived value. If you want to use a specific value, type it directly into the field — this marks it as a user override and breaks the macro link.</p>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="item-8">
            <AccordionTrigger>What happens when I switch to EUR base currency?</AccordionTrigger>
            <AccordionContent>
              <p className="mb-2">Three things change:</p>
              <ol className="list-decimal list-inside space-y-2">
                <li><strong>Liquidity & Absolute Return</strong> switch to the Eurozone T-Bill rate (instead of US T-Bill).</li>
                <li><strong>Non-EUR assets</strong> (US bonds, US/Japan/EM equities) get an FX adjustment added, based on carry (T-Bill differential) and PPP (inflation differential).</li>
                <li>A <strong>Currency Adjustment card</strong> appears on the dashboard showing the FX methodology, per-pair breakdown, and per-asset impact.</li>
              </ol>
              <p className="mt-2">EUR-denominated assets (Equity Europe) are unaffected. All bond classes remain priced off US rates since they are USD-denominated instruments.</p>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="item-9">
            <AccordionTrigger>How often should default values be updated?</AccordionTrigger>
            <AccordionContent>
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-100">
                      <th className="p-2 text-left">Input Type</th>
                      <th className="p-2 text-left">Update Frequency</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b"><td className="p-2">Current yields, T-Bills</td><td className="p-2">Monthly or more</td></tr>
                    <tr className="border-b"><td className="p-2">Dividend yields, CAEY</td><td className="p-2">Quarterly</td></tr>
                    <tr className="border-b"><td className="p-2">Macro forecasts (GDP, inflation)</td><td className="p-2">Quarterly</td></tr>
                    <tr className="border-b"><td className="p-2">Fair values (EWMA-based)</td><td className="p-2">Annually</td></tr>
                  </tbody>
                </table>
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </section>

      {/* Footer */}
      <div className="border-t pt-6 text-center text-sm text-slate-500">
        <p><strong>Parkview CMA Methodology Reference</strong></p>
        <p className="mt-1">
          <Link href="/" className="text-blue-600 hover:underline">Return to Dashboard</Link> to run stress tests.
        </p>
      </div>
    </div>
  );
}
