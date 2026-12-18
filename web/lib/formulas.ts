/**
 * Formula definitions and display information for each asset class.
 *
 * Every symbol that appears in a component formula is declared as a term, so
 * the breakdown can show its value and say where it comes from:
 *   - input:      editable in the left-hand panel (clicking jumps to the field)
 *   - default:    a fixed model constant (documented in the methodology)
 *   - calculated: an intermediate the model derives from the other terms
 *
 * The formulas mirror what the calculation engine actually does
 * (ra_stress_tool/models) — keep them in step when the engine changes.
 */

import type {
  AssetClass,
  BaseCurrency,
  BondType,
  EquityRegion,
  FocusTarget,
  MacroDependency,
  MacroRegion,
} from './types';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type TermKind = 'input' | 'default' | 'calculated';
export type TermFormat = 'pct' | 'weight' | 'years' | 'multiple' | 'beta' | 'price' | 'text';
/** Tab of the methodology page's Default Assumptions section */
export type MethodologyTab = 'macro' | 'bonds' | 'equity' | 'alt' | 'constants';

export interface BreakdownContext {
  assetKey: AssetClass;
  baseCurrency: BaseCurrency;
  inputs: Record<string, { value: unknown; source: string }>;
  macroDeps: Record<string, MacroDependency>;
}

type Dynamic<T> = T | ((ctx: BreakdownContext) => T);

export interface FormulaTermDef {
  /** Must match the symbol used in the formula text */
  label: Dynamic<string>;
  kind: Dynamic<TermKind>;
  format: TermFormat;
  /** Key in the API's inputs_used that holds the value */
  from?: string;
  /** Custom value, when it is not a single inputs_used entry */
  value?: (ctx: BreakdownContext) => unknown;
  /** Left-panel field where the term is edited */
  target?: (ctx: BreakdownContext) => FocusTarget | undefined;
  /** Explanation shown for defaults and calculated values */
  note?: Dynamic<string>;
  /** Where a default is documented (kind: 'default') */
  methodology?: MethodologyTab;
  /** Macro dependency that marks the term as overridden / affected */
  macroDep?: string;
  showIf?: (ctx: BreakdownContext) => boolean;
}

export interface FormulaComponent {
  key: string;
  name: string;
  /** First line is the component formula; further lines define its terms */
  formula: Dynamic<string[]>;
  description: Dynamic<string>;
  terms: FormulaTermDef[];
  color: string; // For the waterfall chart
  subtract?: boolean; // If true, this component is subtracted in the formula
}

export interface AssetFormula {
  mainFormula: string;
  description: string;
  components: FormulaComponent[];
}

/** A term with its value and navigation resolved for one asset result */
export interface FormulaTerm {
  id: string;
  label: string;
  value: string;
  kind: TermKind;
  status: 'default' | 'override' | 'affected';
  target?: FocusTarget;
  /** e.g. "Bonds → High Yield" */
  targetLabel?: string;
  note?: string;
  methodologyHref?: string;
}

export interface ResolvedComponent {
  formula: string[];
  description: string;
  terms: FormulaTerm[];
}

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

const BASE_REGION: Record<BaseCurrency, MacroRegion> = {
  usd: 'us',
  eur: 'eurozone',
  chf: 'switzerland',
};

const MACRO_REGION_KEYS: MacroRegion[] = ['us', 'eurozone', 'japan', 'em', 'switzerland'];

const REGION_CURRENCY: Record<MacroRegion, string> = {
  us: 'USD',
  eurozone: 'EUR',
  japan: 'JPY',
  em: 'EM',
  switzerland: 'CHF',
};

const BOND_TYPE: Partial<Record<AssetClass, BondType>> = {
  bonds_global: 'global',
  bonds_hy: 'hy',
  bonds_em: 'em',
  inflation_linked: 'inflation_linked',
};

const EQUITY_REGION: Partial<Record<AssetClass, EquityRegion>> = {
  equity_us: 'us',
  equity_europe: 'europe',
  equity_japan: 'japan',
  equity_em: 'em',
};

const EQUITY_MACRO_REGION: Record<EquityRegion, MacroRegion> = {
  us: 'us',
  europe: 'eurozone',
  japan: 'japan',
  em: 'em',
};

// Macro region of the currency a foreign asset is denominated in (FX leg)
const ASSET_FX_REGION: Partial<Record<AssetClass, MacroRegion>> = {
  bonds_hy: 'us',
  bonds_em: 'us',
  equity_us: 'us',
  equity_europe: 'eurozone',
  equity_japan: 'japan',
  equity_em: 'em',
};

// Labels of the left-panel tabs (kept in step with the input panels)
const MACRO_REGION_LABELS: Record<MacroRegion, string> = {
  us: 'US',
  eurozone: 'Europe',
  japan: 'Japan',
  em: 'EM',
  switzerland: 'CH',
};

const BOND_TYPE_LABELS: Record<BondType, string> = {
  global: 'Global Gov',
  hy: 'High Yield',
  em: 'EM Hard',
  inflation_linked: 'Inflation Linked',
};

const EQUITY_REGION_LABELS: Record<EquityRegion, string> = {
  us: 'US',
  europe: 'Europe',
  japan: 'Japan',
  em: 'EM',
};

/** Fixed spread the engine adds to the US T-Bill path for EM hard-currency bonds */
const EM_SPREAD = 0.02;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const num = (ctx: BreakdownContext, key: string): number | undefined => {
  const value = ctx.inputs[key]?.value;
  return typeof value === 'number' ? value : undefined;
};

const baseRegion = (ctx: BreakdownContext): MacroRegion => BASE_REGION[ctx.baseCurrency];

/** Region a macro dependency was taken from ("us.tbill_forecast" → us) */
function depRegion(ctx: BreakdownContext, dep: string): MacroRegion {
  const region = ctx.macroDeps[dep]?.macro_input?.split('.')[0] as MacroRegion | undefined;
  return region && MACRO_REGION_KEYS.includes(region) ? region : baseRegion(ctx);
}

const equityMacroRegion = (ctx: BreakdownContext): MacroRegion =>
  EQUITY_MACRO_REGION[EQUITY_REGION[ctx.assetKey] ?? 'us'];

const fxForeignRegion = (ctx: BreakdownContext): MacroRegion =>
  ASSET_FX_REGION[ctx.assetKey] ?? 'us';

const fxHome = (ctx: BreakdownContext): string => REGION_CURRENCY[baseRegion(ctx)];
const fxForeign = (ctx: BreakdownContext): string => REGION_CURRENCY[fxForeignRegion(ctx)];

// Navigation targets ---------------------------------------------------------

const macroField =
  (region: (ctx: BreakdownContext) => MacroRegion, field: string, advanced = false) =>
  (ctx: BreakdownContext): FocusTarget => ({ tab: 'macro', region: region(ctx), field, advanced });

const bondField =
  (field: string, advanced = false) =>
  (ctx: BreakdownContext): FocusTarget | undefined => {
    const bondType = BOND_TYPE[ctx.assetKey];
    return bondType ? { tab: 'bonds', bondType, field, advanced } : undefined;
  };

const equityField =
  (field: string, advanced = false) =>
  (ctx: BreakdownContext): FocusTarget | undefined => {
    const region = EQUITY_REGION[ctx.assetKey];
    return region ? { tab: 'equity', region, field, advanced } : undefined;
  };

const altField =
  (field: string) =>
  (): FocusTarget => ({ tab: 'alt', field });

// ---------------------------------------------------------------------------
// Shared terms
// ---------------------------------------------------------------------------

const HORIZON: FormulaTermDef = {
  label: 'Horizon',
  kind: 'default',
  format: 'years',
  value: () => 10,
  note: 'The forecast horizon used throughout the model.',
  methodology: 'constants',
};

const MATURITY: FormulaTermDef = {
  label: 'Maturity',
  kind: 'input',
  format: 'years',
  from: 'roll_maturity',
  target: (ctx) => bondField('maturity')(ctx),
};

const TP_REVERSION: FormulaTermDef = {
  label: 'Reversion',
  kind: 'default',
  format: 'weight',
  from: 'valuation_reversion_fraction',
  note: 'Share of the gap to fair value that closes over the horizon (3% a month for 120 months).',
  methodology: 'constants',
};

/** Average share of the term premium gap still open: same path as TP_REVERSION */
const tpCurrentWeight = (from: string): FormulaTermDef => ({
  label: 'Current Weight',
  kind: 'default',
  format: 'weight',
  from,
  note: 'Average share of the gap between the current and the fair term premium that is still open over the horizon. It comes from the same path as the valuation: the gap closes by 3% a month.',
  methodology: 'constants',
});

// Bonds ----------------------------------------------------------------------

const bondTbillLabel = (ctx: BreakdownContext): string =>
  ctx.assetKey === 'bonds_global' ? 'E[T-Bill]' : 'E[US T-Bill]';

/** The short-rate path the term premium sits on top of */
const bondRateBase = (ctx: BreakdownContext): string =>
  ctx.assetKey === 'bonds_em' ? `${bondTbillLabel(ctx)} + EM Spread` : bondTbillLabel(ctx);

/** How the engine backs the term premium out of the Current Yield */
const impliedTPFormula = (ctx: BreakdownContext): string => {
  if (ctx.assetKey === 'bonds_em') return `Current Yield − (${bondRateBase(ctx)})`;
  if (ctx.assetKey === 'bonds_hy') return `Current Yield − ${bondRateBase(ctx)} − Credit Spread`;
  return `Current Yield − ${bondRateBase(ctx)}`;
};

const BOND_TBILL: FormulaTermDef = {
  label: bondTbillLabel,
  kind: 'input',
  format: 'pct',
  // For EM the engine reports the T-Bill path with the EM spread already added
  value: (ctx) => {
    const value = num(ctx, 'yield_tbill_forecast');
    if (value === undefined) return undefined;
    return ctx.assetKey === 'bonds_em' ? value - EM_SPREAD : value;
  },
  target: macroField((ctx) => depRegion(ctx, 'tbill'), 'tbill_forecast'),
  macroDep: 'tbill',
};

const BOND_EM_SPREAD: FormulaTermDef = {
  label: 'EM Spread',
  kind: 'default',
  format: 'pct',
  value: () => EM_SPREAD,
  note: 'Fixed spread of EM hard-currency sovereigns over the US T-Bill path.',
  methodology: 'constants',
};

const BOND_AVG_TP: FormulaTermDef = {
  label: 'Avg Term Premium',
  kind: 'calculated',
  format: 'pct',
  from: 'yield_avg_term_premium',
  note: 'Average term premium over the 10-year horizon as it moves from its current level to fair value: Fair Term Premium + Current Weight × (Current Term Premium − Fair Term Premium).',
};

const BOND_CURRENT_TP: FormulaTermDef = {
  label: 'Current Term Premium',
  kind: 'calculated',
  format: 'pct',
  from: 'yield_current_term_premium',
  note: (ctx) =>
    `What today's yield pays above the expected short rate: ${impliedTPFormula(ctx)}. It is not entered directly, so a change to the Current Yield or the T-Bill forecast moves it.`,
};

const BOND_FAIR_TP: FormulaTermDef = {
  label: 'Fair Term Premium',
  kind: 'input',
  format: 'pct',
  from: 'yield_fair_term_premium',
  target: bondField('fair_term_premium', true),
};

const BOND_TP_WEIGHT = tpCurrentWeight('yield_avg_gap_weight');

const BOND_CURRENT_YIELD: FormulaTermDef = {
  label: 'Current Yield',
  kind: 'input',
  format: 'pct',
  from: 'yield_current_yield',
  target: bondField('current_yield'),
};

const bondDuration = (from: string): FormulaTermDef => ({
  label: 'Duration',
  kind: 'input',
  format: 'years',
  from,
  target: bondField('duration'),
});

// High yield credit spread: earned as carry (Yield) and repriced (Valuation)
const HY_CREDIT_SPREAD: FormulaTermDef = {
  label: 'Credit Spread',
  kind: 'input',
  format: 'pct',
  from: 'credit_spread_current_spread',
  target: bondField('credit_spread', true),
};

const HY_FAIR_CREDIT_SPREAD: FormulaTermDef = {
  label: 'Fair Credit Spread',
  kind: 'input',
  format: 'pct',
  from: 'credit_spread_fair_spread',
  target: bondField('fair_credit_spread', true),
};

const HY_SPREAD_REVERSION: FormulaTermDef = {
  label: 'Spread Reversion',
  kind: 'default',
  format: 'weight',
  value: () => 0.5,
  note: 'Half of the gap between the current and the fair credit spread is assumed to close over the horizon.',
  methodology: 'constants',
};

const HY_AVG_CREDIT_SPREAD: FormulaTermDef = {
  label: 'Avg Credit Spread',
  kind: 'calculated',
  format: 'pct',
  from: 'yield_avg_credit_spread',
  note: 'Average credit spread earned over the 10-year horizon. The spread moves in a straight line from its current level half of the way to fair value, so the average is Credit Spread + ½ × Spread Reversion × (Fair Credit Spread − Credit Spread).',
};

const bondYieldFormula = (ctx: BreakdownContext): string[] => {
  const hy = ctx.assetKey === 'bonds_hy';
  return [
    `Avg Yield = ${bondRateBase(ctx)} + Avg Term Premium${hy ? ' + Avg Credit Spread' : ''}`,
    'Avg Term Premium = Fair Term Premium + Current Weight × (Current Term Premium − Fair Term Premium)',
    `Current Term Premium = ${impliedTPFormula(ctx)}`,
    ...(hy
      ? [
          'Avg Credit Spread = Credit Spread + ½ × Spread Reversion × (Fair Credit Spread − Credit Spread)',
        ]
      : []),
  ];
};

const BOND_ROLL: FormulaComponent = {
  key: 'roll_return',
  name: 'Roll Return',
  formula: ['Roll = (Avg Term Premium ÷ Maturity) × Duration'],
  description:
    'Roll-down of the yield curve as bonds approach maturity. The term premium is assumed to build up in a straight line out to the index maturity.',
  terms: [BOND_AVG_TP, MATURITY, bondDuration('roll_duration')],
  color: '#3b82f6',
};

const BOND_TP_VALUATION_TERMS: FormulaTermDef[] = [
  bondDuration('valuation_duration'),
  BOND_FAIR_TP,
  BOND_CURRENT_TP,
  TP_REVERSION,
];

function bondComponents(type: 'global' | 'hy' | 'em'): FormulaComponent[] {
  const yieldComponent: FormulaComponent = {
    key: 'yield',
    name: 'Yield',
    formula: bondYieldFormula,
    description:
      type === 'hy'
        ? 'Carry over the horizon: the US T-Bill path, the term premium moving to fair value, and the credit spread earned while it moves part of the way to its fair level. The current term premium is what is left of today\'s yield after the T-Bill and the credit spread. Expected defaults are deducted separately under Credit Loss.'
        : type === 'em'
          ? 'USD-denominated, so carry is built on the US T-Bill path plus a fixed EM spread, with the term premium moving to fair value. The current term premium is what today\'s yield pays above that base rate.'
          : 'Carry over the horizon as the term premium moves from its current level to fair value. The current term premium is what today\'s yield pays above the expected T-Bill rate.',
    terms: [
      BOND_TBILL,
      ...(type === 'em' ? [BOND_EM_SPREAD] : []),
      BOND_AVG_TP,
      ...(type === 'hy' ? [HY_AVG_CREDIT_SPREAD] : []),
      BOND_FAIR_TP,
      BOND_TP_WEIGHT,
      BOND_CURRENT_TP,
      BOND_CURRENT_YIELD,
      ...(type === 'hy' ? [HY_CREDIT_SPREAD, HY_FAIR_CREDIT_SPREAD, HY_SPREAD_REVERSION] : []),
    ],
    color: '#22c55e',
  };

  const valuation: FormulaComponent =
    type === 'hy'
      ? {
          key: 'valuation',
          name: 'Valuation',
          formula: [
            'Valuation = Term Premium Valuation + Spread Valuation',
            'Term Premium Valuation = −Duration × (Fair Term Premium − Current Term Premium) × Reversion ÷ Horizon',
            'Spread Valuation = −Duration × (Fair Credit Spread − Credit Spread) × Spread Reversion ÷ Horizon',
          ],
          description:
            'Price impact of the term premium and the credit spread moving towards fair value. A fair spread above the current spread means spreads widen and prices fall.',
          terms: [
            {
              label: 'Term Premium Valuation',
              kind: 'calculated',
              format: 'pct',
              from: 'valuation_valuation_return',
              note: '−Duration × (Fair Term Premium − Current Term Premium) × Reversion ÷ Horizon.',
            },
            {
              label: 'Spread Valuation',
              kind: 'calculated',
              format: 'pct',
              from: 'credit_spread_spread_valuation',
              note: '−Duration × (Fair Credit Spread − Credit Spread) × Spread Reversion ÷ Horizon.',
            },
            ...BOND_TP_VALUATION_TERMS,
            HY_FAIR_CREDIT_SPREAD,
            HY_CREDIT_SPREAD,
            HY_SPREAD_REVERSION,
            HORIZON,
          ],
          color: '#f59e0b',
        }
      : {
          key: 'valuation',
          name: 'Valuation',
          formula: [
            'Valuation = −Duration × (Fair Term Premium − Current Term Premium) × Reversion ÷ Horizon',
          ],
          description:
            'Price impact of the term premium moving towards fair value. A fair premium above the current one means yields rise and prices fall.',
          terms: [...BOND_TP_VALUATION_TERMS, HORIZON],
          color: '#f59e0b',
        };

  const creditLoss: FormulaComponent = {
    key: 'credit_loss',
    name: 'Credit Loss',
    formula: ['Credit Loss = Default Rate × (1 − Recovery Rate)'],
    description:
      type === 'global'
        ? 'Developed-market government bonds are treated as default-free.'
        : 'Annual expected loss from defaults.',
    terms:
      type === 'global'
        ? [
            {
              label: 'Default Rate',
              kind: 'default',
              format: 'pct',
              from: 'credit_default_rate',
              note: 'Developed-market government bonds are treated as default-free.',
              methodology: 'constants',
            },
            {
              label: 'Recovery Rate',
              kind: 'default',
              format: 'weight',
              from: 'credit_recovery_rate',
              note: 'Developed-market government bonds are treated as default-free.',
              methodology: 'constants',
            },
          ]
        : [
            {
              label: 'Default Rate',
              kind: 'input',
              format: 'pct',
              from: 'credit_default_rate',
              target: bondField('default_rate'),
            },
            {
              label: 'Recovery Rate',
              kind: 'input',
              format: 'weight',
              from: 'credit_recovery_rate',
              target: bondField('recovery_rate'),
            },
          ],
    color: '#ef4444',
    subtract: true,
  };

  return [yieldComponent, BOND_ROLL, valuation, creditLoss];
}

// Inflation-linked bonds -----------------------------------------------------

const ILB_REAL_TBILL: FormulaTermDef = {
  label: 'E[Real T-Bill]',
  kind: 'calculated',
  format: 'pct',
  from: 'real_real_tbill_forecast',
  note: 'Expected real short rate: E[T-Bill] − E[Inflation].',
};

const ILB_CURRENT_RTP: FormulaTermDef = {
  label: 'Current Real Term Premium',
  kind: 'calculated',
  format: 'pct',
  from: 'real_current_real_term_premium',
  note: 'What today\'s real yield pays above the expected real short rate: Current Real Yield − E[Real T-Bill]. It is not entered directly, so a change to the real yield, the T-Bill forecast or the inflation forecast moves it.',
};

const ILB_FAIR_RTP: FormulaTermDef = {
  label: 'Fair Real Term Premium',
  kind: 'input',
  format: 'pct',
  from: 'real_fair_real_term_premium',
  target: bondField('fair_real_term_premium', true),
};

const ILB_AVG_RTP: FormulaTermDef = {
  label: 'Avg Real Term Premium',
  kind: 'calculated',
  format: 'pct',
  from: 'real_avg_real_term_premium',
  note: 'Average real term premium over the 10-year horizon as it moves from its current level to fair value: Fair Real Term Premium + Current Weight × (Current Real Term Premium − Fair Real Term Premium).',
};

// Equities -------------------------------------------------------------------

const DIVIDEND_YIELD: FormulaComponent = {
  key: 'dividend_yield',
  name: 'Dividend Yield',
  formula: ['DY = Dividend Yield'],
  description: 'Current trailing 12-month dividend yield, held constant (no mean reversion).',
  terms: [
    {
      label: 'Dividend Yield',
      kind: 'input',
      format: 'pct',
      from: 'dividend_dividend_yield',
      target: equityField('dividend_yield'),
    },
  ],
  color: '#22c55e',
};

const RA_EQUITY_COMPONENTS: FormulaComponent[] = [
  DIVIDEND_YIELD,
  {
    key: 'real_eps_growth',
    name: 'Real EPS Growth',
    formula: [
      'Real EPS Growth = min(Blended EPS Growth, Global GDP Growth)',
      'Blended EPS Growth = 50% × Country EPS Growth + 50% × Regional EPS Growth',
    ],
    description: (ctx) =>
      `Country trend growth blended with the ${
        ctx.assetKey === 'equity_em' ? 'emerging' : 'developed'
      }-market regional average, capped at Global GDP growth. ${
        ctx.inputs.eps_was_capped?.value === true
          ? 'The cap is binding here, so Global GDP Growth is used.'
          : 'The cap is not binding here.'
      }`,
    terms: [
      {
        label: 'Blended EPS Growth',
        kind: 'calculated',
        format: 'pct',
        from: 'eps_blended_eps_growth',
        note: '50% × Country EPS Growth + 50% × Regional EPS Growth.',
      },
      {
        label: 'Global GDP Growth',
        kind: 'calculated',
        format: 'pct',
        value: (ctx) => ctx.macroDeps.global_gdp_cap?.value_used,
        note: 'GDP-weighted average of the E[Real GDP Growth] forecasts for the US, Eurozone, Japan and EM (Macro tab). It caps earnings growth: profits cannot outgrow the economy indefinitely.',
        macroDep: 'global_gdp_cap',
      },
      {
        label: 'Country EPS Growth',
        kind: 'input',
        format: 'pct',
        from: 'eps_country_eps_growth',
        target: equityField('real_eps_growth', true),
      },
      {
        label: 'Regional EPS Growth',
        kind: 'input',
        format: 'pct',
        from: 'eps_regional_eps_growth',
        target: equityField('regional_eps_growth', true),
      },
      {
        label: 'Country / Regional Weights',
        kind: 'default',
        format: 'text',
        value: (ctx) => {
          const country = num(ctx, 'eps_country_weight') ?? 0.5;
          const regional = num(ctx, 'eps_regional_weight') ?? 0.5;
          return `${formatTermValue(country, 'weight')} / ${formatTermValue(regional, 'weight')}`;
        },
        note: 'Country-specific and regional trend earnings growth are given equal weight.',
        methodology: 'constants',
      },
    ],
    color: '#3b82f6',
  },
  {
    key: 'valuation_change',
    name: 'Valuation Change',
    formula: ['Valuation = (Current CAEY ÷ Fair CAEY)^(Reversion Speed ÷ Reversion Period) − 1'],
    description:
      'Annual price change as the cyclically-adjusted earnings yield (1/CAPE) moves towards fair value. A current CAEY below fair means the market is expensive and valuation is a drag.',
    terms: [
      {
        label: 'Current CAEY',
        kind: 'input',
        format: 'pct',
        from: 'valuation_current_caey',
        target: equityField('current_caey'),
      },
      {
        label: 'Fair CAEY',
        kind: 'input',
        format: 'pct',
        from: 'valuation_fair_caey',
        target: equityField('fair_caey'),
      },
      {
        label: 'Reversion Speed',
        kind: 'input',
        format: 'weight',
        from: 'valuation_reversion_speed',
        target: equityField('reversion_speed', true),
      },
      {
        label: 'Reversion Period',
        kind: 'default',
        format: 'years',
        from: 'valuation_full_reversion_years',
        note: 'CAEY is assumed to revert fully to fair value over 20 years; the first 10 fall inside the forecast horizon.',
        methodology: 'constants',
      },
    ],
    color: '#f59e0b',
  },
];

/** Revenue growth was set directly instead of being built from macro */
const revenueOverridden = (ctx: BreakdownContext): boolean =>
  ctx.inputs.revenue_is_computed?.value === false;

// Grinold-Kroner equity formula components (shared across all 4 regions)
const GK_EQUITY_COMPONENTS: FormulaComponent[] = [
  DIVIDEND_YIELD,
  {
    key: 'net_buyback_yield',
    name: 'Net Buyback Yield',
    formula: ['Buyback = Net Buyback Yield'],
    description: 'Gross buybacks minus new share issuance.',
    terms: [
      {
        label: 'Net Buyback Yield',
        kind: 'input',
        format: 'pct',
        from: 'buyback_net_buyback_yield',
        target: equityField('net_buyback_yield'),
      },
    ],
    color: '#10b981',
  },
  {
    key: 'revenue_growth',
    name: 'Revenue Growth',
    formula: (ctx) =>
      revenueOverridden(ctx)
        ? [
            'Revenue Growth = Revenue Growth Override',
            'Macro-Implied Revenue Growth = E[Inflation] + E[Real GDP] + Revenue-GDP Wedge',
          ]
        : ['Revenue Growth = E[Inflation] + E[Real GDP] + Revenue-GDP Wedge'],
    description: (ctx) =>
      revenueOverridden(ctx)
        ? 'Revenue Growth has been set directly, which replaces the macro build-up shown for reference.'
        : "Nominal revenue growth built from the region's macro forecasts. Setting Revenue Growth directly in the Equity panel replaces this build-up.",
    terms: [
      {
        label: 'Revenue Growth Override',
        kind: 'input',
        format: 'pct',
        from: 'revenue_revenue_growth',
        target: equityField('revenue_growth'),
        showIf: revenueOverridden,
      },
      {
        label: 'Macro-Implied Revenue Growth',
        kind: 'calculated',
        format: 'pct',
        from: 'revenue_revenue_growth_computed',
        note: 'E[Inflation] + E[Real GDP] + Revenue-GDP Wedge. Not used while Revenue Growth is set directly.',
        showIf: revenueOverridden,
      },
      {
        label: 'E[Inflation]',
        kind: 'input',
        format: 'pct',
        from: 'revenue_macro_inflation',
        target: macroField(equityMacroRegion, 'inflation_forecast'),
        macroDep: 'inflation',
      },
      {
        label: 'E[Real GDP]',
        kind: 'input',
        format: 'pct',
        from: 'revenue_macro_rgdp',
        target: macroField(equityMacroRegion, 'rgdp_growth'),
        macroDep: 'rgdp',
      },
      {
        label: 'Revenue-GDP Wedge',
        kind: 'input',
        format: 'pct',
        from: 'revenue_revenue_gdp_wedge',
        target: equityField('revenue_gdp_wedge', true),
      },
    ],
    color: '#3b82f6',
  },
  {
    key: 'margin_change',
    name: 'Margin Change',
    formula: ['Margin = Margin Change'],
    description: 'Annual change in profit margins. Positive = expansion, negative = compression from peak.',
    terms: [
      {
        label: 'Margin Change',
        kind: 'input',
        format: 'pct',
        from: 'margin_margin_change',
        target: equityField('margin_change'),
      },
    ],
    color: '#6366f1',
  },
  {
    key: 'valuation_change',
    name: 'Valuation Change',
    formula: ['Valuation = (Target P/E ÷ Current P/E)^(1 ÷ Horizon) − 1'],
    description: 'Annual repricing as the forward P/E converges to its target over the horizon.',
    terms: [
      {
        label: 'Target P/E',
        kind: 'input',
        format: 'multiple',
        from: 'valuation_target_pe',
        target: equityField('target_pe'),
      },
      {
        label: 'Current P/E',
        kind: 'input',
        format: 'multiple',
        from: 'valuation_current_pe',
        target: equityField('current_pe'),
      },
      { ...HORIZON, from: 'valuation_forecast_horizon', value: undefined },
    ],
    color: '#f59e0b',
  },
];

// Absolute return ------------------------------------------------------------

const FACTORS: { key: string; name: string }[] = [
  { key: 'market', name: 'Market' },
  { key: 'size', name: 'Size' },
  { key: 'value', name: 'Value' },
  { key: 'profitability', name: 'Profitability' },
  { key: 'investment', name: 'Investment' },
  { key: 'momentum', name: 'Momentum' },
];

// Expected premia of the non-market factors: 50% of the historical premium.
// Only used when a beta is zero and the premium cannot be read off the result.
const FACTOR_PREMIUM_FALLBACK: Record<string, number> = {
  size: 0.01,
  value: 0.015,
  profitability: 0.0125,
  investment: 0.0125,
  momentum: 0.03,
};

const usEquityReturn = (ctx: BreakdownContext): number | undefined =>
  ctx.macroDeps.us_equity_return?.value_used;

function factorPremium(ctx: BreakdownContext, factor: string): number | undefined {
  if (factor === 'market') {
    const equity = usEquityReturn(ctx);
    const tbill = num(ctx, 'tbill_forecast');
    if (equity !== undefined && tbill !== undefined) return equity - tbill;
  }
  // The engine reports β and the contribution β × premium
  const beta = num(ctx, `beta_${factor}`);
  const contribution = num(ctx, `factor_${factor}`);
  if (beta !== undefined && contribution !== undefined && Math.abs(beta) > 1e-9) {
    return contribution / beta;
  }
  return FACTOR_PREMIUM_FALLBACK[factor];
}

const ABS_TBILL: FormulaTermDef = {
  label: 'E[T-Bill]',
  kind: 'input',
  format: 'pct',
  from: 'tbill_forecast',
  target: macroField(baseRegion, 'tbill_forecast'),
  macroDep: 'tbill',
};

const FACTOR_TERMS: FormulaTermDef[] = FACTORS.flatMap(({ key, name }): FormulaTermDef[] => [
  {
    label: `${name} β`,
    kind: 'input',
    format: 'beta',
    from: `beta_${key}`,
    target: altField(`beta_${key}`),
  },
  key === 'market'
    ? {
        label: 'Market Premium',
        kind: 'calculated',
        format: 'pct',
        value: (ctx) => factorPremium(ctx, key),
        note: 'E[US Equity Return] − E[T-Bill]: the equity risk premium implied by the model itself.',
        macroDep: 'us_equity_return',
      }
    : {
        label: `${name} Premium`,
        kind: 'default',
        format: 'pct',
        value: (ctx) => factorPremium(ctx, key),
        note: 'Expected factor premium: 50% of the long-run historical premium.',
        methodology: 'alt',
      },
]);

// ---------------------------------------------------------------------------
// Asset formulas
// ---------------------------------------------------------------------------

/** E[T-Bill] was set directly, so the building-block formula is bypassed */
const tbillDirect = (ctx: BreakdownContext): boolean => !('long_term_tbill' in ctx.inputs);
const tbillFromBlocks = (ctx: BreakdownContext): boolean => !tbillDirect(ctx);

const RA_EQUITY_MAIN = 'E[Real Return] = Dividend Yield + Real EPS Growth + Valuation';

export const ASSET_FORMULAS: Record<AssetClass, AssetFormula> = {
  liquidity: {
    mainFormula: 'E[Return] = E[T-Bill]',
    description: 'Cash return equals the expected T-Bill rate of the base currency over the forecast horizon.',
    components: [
      {
        key: 'tbill_rate',
        name: 'T-Bill Rate',
        formula: (ctx) =>
          tbillDirect(ctx)
            ? ['E[T-Bill] = E[T-Bill] Override']
            : [
                'E[T-Bill] = 30% × Current T-Bill + 70% × Long-Term T-Bill',
                'Long-Term T-Bill = max(Rate Floor, Country Factor + E[Real GDP] + E[Inflation])',
              ],
        description: (ctx) =>
          tbillDirect(ctx)
            ? 'The 10-year T-Bill forecast has been set directly in the Macro panel, which replaces the building-block calculation.'
            : 'The short rate moves from its current level towards a long-term equilibrium of growth plus inflation.',
        terms: [
          {
            label: 'E[T-Bill] Override',
            kind: 'input',
            format: 'pct',
            from: 'tbill_forecast',
            target: macroField(baseRegion, 'tbill_forecast'),
            macroDep: 'tbill',
            showIf: tbillDirect,
          },
          {
            label: 'Current T-Bill',
            kind: 'input',
            format: 'pct',
            from: 'current_tbill',
            target: macroField(baseRegion, 'current_tbill', true),
            showIf: tbillFromBlocks,
          },
          {
            label: 'Long-Term T-Bill',
            kind: 'calculated',
            format: 'pct',
            from: 'long_term_tbill',
            note: 'max(Rate Floor, Country Factor + E[Real GDP] + E[Inflation]).',
            showIf: tbillFromBlocks,
          },
          {
            label: 'Rate Floor',
            kind: 'default',
            format: 'pct',
            from: 'rate_floor',
            note: 'Lower bound on the long-term T-Bill rate.',
            methodology: 'constants',
            showIf: tbillFromBlocks,
          },
          {
            label: 'Country Factor',
            kind: 'input',
            format: 'pct',
            from: 'country_factor',
            target: macroField(baseRegion, 'country_factor', true),
            showIf: tbillFromBlocks,
          },
          {
            label: 'E[Real GDP]',
            kind: 'input',
            format: 'pct',
            from: 'rgdp_forecast',
            target: macroField(baseRegion, 'rgdp_growth'),
            showIf: tbillFromBlocks,
          },
          {
            label: 'E[Inflation]',
            kind: 'input',
            format: 'pct',
            from: 'inflation_forecast',
            target: macroField(baseRegion, 'inflation_forecast'),
            macroDep: 'inflation',
            showIf: tbillFromBlocks,
          },
          {
            label: 'Current / Long-Term Weights',
            kind: 'default',
            format: 'text',
            value: () => '30% / 70%',
            note: 'The forecast puts 30% on the current rate and 70% on the long-term equilibrium rate.',
            methodology: 'constants',
            showIf: tbillFromBlocks,
          },
        ],
        color: '#3b82f6',
      },
    ],
  },

  bonds_global: {
    mainFormula: 'E[Return] = Yield + Roll Return + Valuation − Credit Loss',
    description:
      'Government bond returns from carry, roll-down and term premium mean reversion. Uses the base-currency market (US Treasuries, euro government bonds or Swiss Confederation bonds).',
    components: bondComponents('global'),
  },

  bonds_hy: {
    mainFormula: 'E[Return] = Yield + Roll Return + Valuation − Credit Loss',
    description:
      'US high yield: carry from the US T-Bill path, the term premium and the credit spread, plus roll-down and valuation changes, less expected default losses.',
    components: bondComponents('hy'),
  },

  bonds_em: {
    mainFormula: 'E[Return] = Yield + Roll Return + Valuation − Credit Loss',
    description:
      'EM USD-denominated sovereign bonds. Uses the US T-Bill (not EM), since the bonds are priced off the US Treasury curve.',
    components: bondComponents('em'),
  },

  inflation_linked: {
    mainFormula:
      'E[Nominal Return] = Real Carry + Real Roll + Real Valuation + Inflation Indexation − Lag Drag + Liquidity/Technical',
    description:
      'Inflation-linked sovereign bond returns. Uses 1-10 year US TIPS assumptions in USD mode and euro inflation-linked assumptions in EUR mode.',
    components: [
      {
        key: 'real_yield_carry',
        name: 'Real Yield Carry',
        formula: [
          'Real Carry = E[Real T-Bill] + Avg Real Term Premium',
          'E[Real T-Bill] = E[T-Bill] − E[Inflation]',
          'Avg Real Term Premium = Fair Real Term Premium + Current Weight × (Current Real Term Premium − Fair Real Term Premium)',
          'Current Real Term Premium = Current Real Yield − E[Real T-Bill]',
        ],
        description:
          'Real income over the horizon: the expected real short rate plus the real term premium as it moves to fair value. The current real term premium is what today\'s real yield pays above the expected real short rate.',
        terms: [
          ILB_REAL_TBILL,
          {
            label: 'E[T-Bill]',
            kind: 'input',
            format: 'pct',
            value: (ctx) => {
              const realTbill = num(ctx, 'real_real_tbill_forecast');
              const inflation = num(ctx, 'inflation_inflation_forecast');
              return realTbill === undefined || inflation === undefined ? undefined : realTbill + inflation;
            },
            target: macroField((ctx) => depRegion(ctx, 'tbill'), 'tbill_forecast'),
            macroDep: 'tbill',
          },
          {
            label: 'E[Inflation]',
            kind: 'input',
            format: 'pct',
            from: 'inflation_inflation_forecast',
            target: macroField((ctx) => depRegion(ctx, 'inflation'), 'inflation_forecast'),
            macroDep: 'inflation',
          },
          ILB_AVG_RTP,
          ILB_FAIR_RTP,
          tpCurrentWeight('real_avg_gap_weight'),
          ILB_CURRENT_RTP,
          {
            label: 'Current Real Yield',
            kind: 'input',
            format: 'pct',
            from: 'real_current_real_yield',
            target: bondField('current_real_yield'),
          },
        ],
        color: '#22c55e',
      },
      {
        key: 'real_roll_return',
        name: 'Real Roll',
        formula: ['Real Roll = (Avg Real Term Premium ÷ Maturity) × Duration'],
        description:
          'Roll-down on the real yield curve. The real term premium is assumed to build up in a straight line out to the index maturity.',
        terms: [ILB_AVG_RTP, MATURITY, bondDuration('real_duration')],
        color: '#3b82f6',
      },
      {
        key: 'real_valuation_return',
        name: 'Real Valuation',
        formula: [
          'Real Valuation = −Duration × (Fair Real Term Premium − Current Real Term Premium) × Reversion ÷ Horizon',
        ],
        description:
          'Price impact of the real term premium moving towards fair value. A fair premium below the current one means real yields fall and prices rise.',
        terms: [bondDuration('real_duration'), ILB_FAIR_RTP, ILB_CURRENT_RTP, TP_REVERSION, HORIZON],
        color: '#f59e0b',
      },
      {
        key: 'inflation_indexation',
        name: 'Inflation Indexation',
        formula: ['Indexation = E[Inflation] × Inflation Beta'],
        description: 'CPI/HICP pass-through into linker principal and coupons.',
        terms: [
          {
            label: 'E[Inflation]',
            kind: 'input',
            format: 'pct',
            from: 'inflation_inflation_forecast',
            target: macroField((ctx) => depRegion(ctx, 'inflation'), 'inflation_forecast'),
            macroDep: 'inflation',
          },
          {
            label: 'Inflation Beta',
            kind: 'input',
            format: 'beta',
            from: 'inflation_inflation_beta',
            target: bondField('inflation_beta', true),
          },
        ],
        color: '#14b8a6',
      },
      {
        key: 'index_lag_drag',
        name: 'Index Lag Drag',
        formula: ['Lag Drag = Index Lag Drag'],
        description: 'Approximate cost of the indexation lag and seasonality.',
        terms: [
          {
            label: 'Index Lag Drag',
            kind: 'input',
            format: 'pct',
            from: 'inflation_index_lag_drag',
            target: bondField('index_lag_drag', true),
          },
        ],
        color: '#ef4444',
        subtract: true,
      },
      {
        key: 'liquidity_technical',
        name: 'Liquidity/Technical',
        formula: ['Technical = Liquidity/Technical'],
        description: 'Optional rich/cheap adjustment for linker market technicals.',
        terms: [
          {
            label: 'Liquidity/Technical',
            kind: 'input',
            format: 'pct',
            from: 'real_liquidity_technical',
            target: bondField('liquidity_technical', true),
          },
        ],
        color: '#8b5cf6',
      },
    ],
  },

  equity_us: {
    mainFormula: RA_EQUITY_MAIN,
    description: 'US equity returns based on dividends, earnings growth, and CAEY mean reversion.',
    components: RA_EQUITY_COMPONENTS,
  },

  equity_europe: {
    mainFormula: RA_EQUITY_MAIN,
    description: 'European equity returns. Higher dividend yields than US, often closer to fair value.',
    components: RA_EQUITY_COMPONENTS,
  },

  equity_japan: {
    mainFormula: RA_EQUITY_MAIN,
    description: 'Japanese equity returns with Japan-specific growth assumptions.',
    components: RA_EQUITY_COMPONENTS,
  },

  equity_em: {
    mainFormula: RA_EQUITY_MAIN,
    description: 'Emerging market equity returns with EM-specific assumptions.',
    components: RA_EQUITY_COMPONENTS,
  },

  absolute_return: {
    mainFormula: 'E[Return] = T-Bill + Σ(β × Factor Premium) + Alpha',
    description: 'Factor-based model using Fama-French factors plus manager alpha.',
    components: [
      {
        key: 'tbill',
        name: 'T-Bill (Risk-Free)',
        formula: ['T-Bill = E[T-Bill]'],
        description: 'Risk-free rate of the base currency.',
        terms: [ABS_TBILL],
        color: '#94a3b8',
      },
      {
        key: 'factor_return',
        name: 'Factor Returns',
        formula: [
          'Factor Return = Σ (Factor β × Factor Premium)',
          'Market Premium = E[US Equity Return] − E[T-Bill]',
        ],
        description:
          'Exposure to the Market, Size, Value, Profitability, Investment and Momentum factors. The market premium comes from the model; the other premia are fixed defaults.',
        terms: [
          ...FACTOR_TERMS,
          {
            label: 'E[US Equity Return]',
            kind: 'calculated',
            format: 'pct',
            value: usEquityReturn,
            note: 'Nominal expected return of US equities from the active equity model. It moves with the Equity → US inputs.',
            target: () => ({ tab: 'equity', region: 'us', field: 'dividend_yield' }),
            macroDep: 'us_equity_return',
          },
          ABS_TBILL,
        ],
        color: '#3b82f6',
      },
      {
        key: 'trading_alpha',
        name: 'Trading Alpha',
        formula: ['Alpha = Trading Alpha'],
        description:
          'Manager skill beyond factor exposures. The 1.00% default is 50% of the ~2% historical alpha, to allow for alpha decay.',
        terms: [
          {
            label: 'Trading Alpha',
            kind: 'input',
            format: 'pct',
            from: 'trading_alpha',
            target: altField('trading_alpha'),
          },
        ],
        color: '#22c55e',
      },
    ],
  },
};

const GK_EQUITY_MAIN = 'E[Nominal Return] = DY + Buyback + Revenue Growth + Margin + Valuation';

// GK formula definitions for each equity region
export const ASSET_FORMULAS_GK_EQUITY: Record<string, AssetFormula> = {
  equity_us: {
    mainFormula: GK_EQUITY_MAIN,
    description: 'Grinold-Kroner decomposition: income, growth, and repricing.',
    components: GK_EQUITY_COMPONENTS,
  },
  equity_europe: {
    mainFormula: GK_EQUITY_MAIN,
    description: 'Grinold-Kroner model for European equities.',
    components: GK_EQUITY_COMPONENTS,
  },
  equity_japan: {
    mainFormula: GK_EQUITY_MAIN,
    description: 'Grinold-Kroner model for Japanese equities.',
    components: GK_EQUITY_COMPONENTS,
  },
  equity_em: {
    mainFormula: GK_EQUITY_MAIN,
    description: 'Grinold-Kroner model for Emerging Market equities.',
    components: GK_EQUITY_COMPONENTS,
  },
};

/**
 * Currency adjustment added to assets that are not denominated in the base
 * currency. Appended to the asset's components when the API returns fx_return.
 */
export const FX_COMPONENT: FormulaComponent = {
  key: 'fx_return',
  name: 'FX Return',
  formula: (ctx) => [
    'FX Return = 30% × Rate Differential + 70% × Inflation Differential',
    `Rate Differential = E[${fxHome(ctx)} T-Bill] − E[${fxForeign(ctx)} T-Bill]`,
    `Inflation Differential = E[${fxHome(ctx)} Inflation] − E[${fxForeign(ctx)} Inflation]`,
  ],
  description: (ctx) =>
    `Expected move of ${fxForeign(ctx)} against ${fxHome(ctx)}, from interest-rate carry and purchasing power parity. Positive when ${fxHome(ctx)} is expected to weaken.`,
  terms: [
    {
      label: 'Rate Differential',
      kind: 'calculated',
      format: 'pct',
      from: 'fx_carry_component',
      note: 'Base-currency T-Bill forecast minus the T-Bill forecast of the asset’s currency.',
    },
    {
      label: 'Inflation Differential',
      kind: 'calculated',
      format: 'pct',
      from: 'fx_ppp_component',
      note: 'Base-currency inflation forecast minus the inflation forecast of the asset’s currency.',
    },
    {
      label: (ctx) => `E[${fxHome(ctx)} T-Bill]`,
      kind: 'input',
      format: 'pct',
      from: 'fx_home_tbill',
      target: macroField(baseRegion, 'tbill_forecast'),
    },
    {
      label: (ctx) => `E[${fxForeign(ctx)} T-Bill]`,
      kind: 'input',
      format: 'pct',
      from: 'fx_foreign_tbill',
      target: macroField(fxForeignRegion, 'tbill_forecast'),
    },
    {
      label: (ctx) => `E[${fxHome(ctx)} Inflation]`,
      kind: 'input',
      format: 'pct',
      from: 'fx_home_inflation',
      target: macroField(baseRegion, 'inflation_forecast'),
    },
    {
      label: (ctx) => `E[${fxForeign(ctx)} Inflation]`,
      kind: 'input',
      format: 'pct',
      from: 'fx_foreign_inflation',
      target: macroField(fxForeignRegion, 'inflation_forecast'),
    },
    {
      label: 'Carry / PPP Weights',
      kind: 'default',
      format: 'text',
      value: () => '30% / 70%',
      note: 'The currency forecast puts 30% on the interest-rate differential and 70% on the inflation differential.',
      methodology: 'constants',
    },
  ],
  color: '#8b5cf6',
};

// ---------------------------------------------------------------------------
// Income return
// ---------------------------------------------------------------------------
// The part of the nominal return expected to be paid out as cash. It is a
// view of the return (income vs capital), not an extra building block.

const INCOME_COLOR = '#0ea5e9';

const BOND_INCOME: FormulaComponent = {
  key: 'income_return',
  name: 'Income Return',
  formula: ['Income Return = Avg Coupon ÷ Avg Price'],
  description: (ctx) =>
    ctx.assetKey === 'inflation_linked'
      ? 'Cash coupons as a share of the money invested: the weighted average (real) coupon of the index divided by its average price. The inflation uplift accrues to principal and is not counted as income.'
      : 'Cash coupons as a share of the money invested: the weighted average coupon of the index divided by its average price. An index trading below par pays more income per unit invested than its coupon rate.',
  terms: [
    {
      label: 'Avg Coupon',
      kind: 'input',
      format: 'pct',
      from: 'income_coupon_rate',
      target: bondField('coupon_rate'),
    },
    {
      label: 'Avg Price',
      kind: 'input',
      format: 'price',
      from: 'income_price',
      target: bondField('price'),
    },
  ],
  color: INCOME_COLOR,
};

const EQUITY_INCOME: FormulaComponent = {
  key: 'income_return',
  name: 'Income Return',
  formula: ['Income Return = Dividend Yield'],
  description: 'Cash dividends. Buybacks, growth and valuation changes are capital return, not income.',
  terms: [
    {
      label: 'Dividend Yield',
      kind: 'input',
      format: 'pct',
      from: 'dividend_dividend_yield',
      target: equityField('dividend_yield'),
    },
  ],
  color: INCOME_COLOR,
};

const LIQUIDITY_INCOME: FormulaComponent = {
  key: 'income_return',
  name: 'Income Return',
  formula: ['Income Return = E[T-Bill]'],
  description: 'Cash earns its whole return as interest.',
  terms: [
    {
      label: 'E[T-Bill]',
      kind: 'input',
      format: 'pct',
      from: 'tbill_forecast',
      target: macroField(baseRegion, 'tbill_forecast'),
      macroDep: 'tbill',
    },
  ],
  color: INCOME_COLOR,
};

const ABSOLUTE_RETURN_INCOME: FormulaComponent = {
  key: 'income_return',
  name: 'Income Return',
  formula: ['Income Return = Distribution Yield'],
  description: 'Absolute return funds usually accumulate rather than distribute, so no income is assumed.',
  terms: [
    {
      label: 'Distribution Yield',
      kind: 'default',
      format: 'pct',
      value: () => 0,
      note: 'Absolute return strategies are assumed to reinvest their returns rather than pay them out.',
      methodology: 'constants',
    },
  ],
  color: INCOME_COLOR,
};

/** How the Income Return of an asset class is derived */
export function getIncomeComponent(assetKey: AssetClass): FormulaComponent {
  if (assetKey === 'liquidity') return LIQUIDITY_INCOME;
  if (assetKey === 'absolute_return') return ABSOLUTE_RETURN_INCOME;
  if (assetKey.startsWith('equity_')) return EQUITY_INCOME;
  return BOND_INCOME;
}

/**
 * Get the correct formula definitions based on equity model type.
 * Non-equity formulas are always from the RA set.
 */
export function getAssetFormulas(equityModelType: 'ra' | 'gk' = 'ra'): Record<AssetClass, AssetFormula> {
  if (equityModelType === 'gk') {
    return {
      ...ASSET_FORMULAS,
      equity_us: ASSET_FORMULAS_GK_EQUITY.equity_us,
      equity_europe: ASSET_FORMULAS_GK_EQUITY.equity_europe,
      equity_japan: ASSET_FORMULAS_GK_EQUITY.equity_japan,
      equity_em: ASSET_FORMULAS_GK_EQUITY.equity_em,
    };
  }
  return ASSET_FORMULAS;
}

// ---------------------------------------------------------------------------
// Resolving terms against a result
// ---------------------------------------------------------------------------

/** Format a raw engine value (rates are decimals: 0.071 = 7.10%) */
export function formatTermValue(value: unknown, format: TermFormat): string {
  if (value === undefined || value === null) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);

  switch (format) {
    case 'pct': {
      const pct = value * 100;
      // Avoid "-0.00%"
      return `${(Math.abs(pct) < 0.005 ? 0 : pct).toFixed(2)}%`;
    }
    case 'weight':
      return `${Number((value * 100).toFixed(1))}%`;
    case 'years':
      return `${Number(value.toFixed(2))} yrs`;
    case 'multiple':
      return `${value.toFixed(1)}x`;
    case 'beta':
      return value.toFixed(2);
    case 'price':
      // Bond price as a fraction of par: 0.9474 = 94.74
      return (value * 100).toFixed(2);
    default:
      return String(value);
  }
}

/** Where in the left-hand panel a target lives, e.g. "Bonds → High Yield" */
export function describeTarget(target: FocusTarget): string {
  switch (target.tab) {
    case 'macro':
      return `Macro → ${MACRO_REGION_LABELS[target.region]}`;
    case 'bonds':
      return `Bonds → ${BOND_TYPE_LABELS[target.bondType]}`;
    case 'equity':
      return `Equity → ${EQUITY_REGION_LABELS[target.region]}`;
    case 'alt':
      return 'Alt';
  }
}

/** Link to the methodology page's Default Assumptions section, on a given tab */
export function methodologyDefaultsHref(tab: MethodologyTab): string {
  return `/methodology?defaults=${tab}#default-assumptions`;
}

function resolve<T>(value: Dynamic<T>, ctx: BreakdownContext): T {
  return typeof value === 'function' ? (value as (ctx: BreakdownContext) => T)(ctx) : value;
}

function termStatus(def: FormulaTermDef, ctx: BreakdownContext): FormulaTerm['status'] {
  if (def.from && ctx.inputs[def.from]?.source === 'override') return 'override';
  if (def.macroDep) {
    const source = ctx.macroDeps[def.macroDep]?.source;
    if (source === 'override') return 'override';
    if (source === 'affected_by_override') return 'affected';
  }
  return 'default';
}

/** Resolve a component's formula text and terms for one asset result */
export function resolveComponent(
  component: FormulaComponent,
  ctx: BreakdownContext
): ResolvedComponent {
  const terms = component.terms
    .filter((def) => !def.showIf || def.showIf(ctx))
    .map((def, index): FormulaTerm => {
      const label = resolve(def.label, ctx);
      const kind = resolve(def.kind, ctx);
      const raw = def.value ? def.value(ctx) : def.from ? ctx.inputs[def.from]?.value : undefined;
      const target = def.target?.(ctx);

      return {
        id: `${index}-${label}`,
        label,
        value: formatTermValue(raw, def.format),
        kind,
        status: termStatus(def, ctx),
        target,
        targetLabel: target ? describeTarget(target) : undefined,
        note: def.note !== undefined ? resolve(def.note, ctx) : undefined,
        methodologyHref:
          kind === 'default' ? methodologyDefaultsHref(def.methodology ?? 'constants') : undefined,
      };
    });

  return {
    formula: resolve(component.formula, ctx),
    description: resolve(component.description, ctx),
    terms,
  };
}

// Human-readable input names
export const INPUT_DISPLAY_NAMES: Record<string, string> = {
  current_yield: 'Current Yield',
  duration: 'Duration',
  maturity: 'Maturity',
  coupon_rate: 'Avg Coupon',
  price: 'Avg Price',
  current_term_premium: 'Current Term Premium',
  fair_term_premium: 'Fair Term Premium',
  current_real_yield: 'Current Real Yield',
  current_real_term_premium: 'Current Real Term Premium',
  fair_real_term_premium: 'Fair Real Term Premium',
  inflation_beta: 'Inflation Beta',
  index_lag_drag: 'Index Lag Drag',
  liquidity_technical: 'Liquidity/Technical',
  credit_spread: 'Credit Spread',
  fair_credit_spread: 'Fair Credit Spread',
  default_rate: 'Default Rate',
  recovery_rate: 'Recovery Rate',
  tbill_forecast: 'E[T-Bill]',
  us_tbill_forecast: 'E[US T-Bill]',
  current_tbill: 'Current T-Bill',
  country_factor: 'Country Factor',
  rgdp_forecast: 'E[GDP Growth]',
  inflation_forecast: 'E[Inflation]',
  dividend_yield: 'Dividend Yield',
  current_caey: 'Current CAEY',
  fair_caey: 'Fair CAEY',
  country_eps_growth: 'Country EPS Growth',
  regional_eps_growth: 'Regional EPS Growth',
  beta_market: 'Market β',
  beta_size: 'Size β',
  beta_value: 'Value β',
  beta_profitability: 'Profitability β',
  beta_investment: 'Investment β',
  beta_momentum: 'Momentum β',
  trading_alpha: 'Trading Alpha',
  // RA equity-specific input names
  real_eps_growth: 'Real EPS Growth',
  reversion_speed: 'Reversion Speed',
  // Macro building-block input names
  population_growth: 'Population Growth',
  productivity_growth: 'Productivity Growth',
  my_ratio: 'MY Ratio',
  current_headline_inflation: 'Current Headline Inflation',
  long_term_inflation: 'Long-Term Inflation Target',
  rgdp_growth: 'E[Real GDP Growth]',
  // GK-specific input names
  net_buyback_yield: 'Net Buyback Yield',
  revenue_growth: 'Revenue Growth',
  revenue_gdp_wedge: 'Revenue-GDP Wedge',
  margin_change: 'Margin Change',
  current_pe: 'Current P/E',
  target_pe: 'Target P/E',
  // FX-related input names
  fx_carry_component: 'FX Carry',
  fx_ppp_component: 'FX PPP',
  fx_return: 'FX Return',
  fx_home_tbill: 'Home T-Bill',
  fx_foreign_tbill: 'Foreign T-Bill',
  fx_home_inflation: 'Home Inflation',
  fx_foreign_inflation: 'Foreign Inflation',
};

/**
 * Maps building block fields to the downstream calculations they cascade into.
 * Shown as info text when a building block value differs from its default.
 */
export const BUILDING_BLOCK_CASCADE: Record<string, { affects: string[] }> = {
  population_growth: {
    affects: ['E[RGDP]', 'E[T-Bill]', 'Liquidity', 'Bonds', 'Abs. Return'],
  },
  productivity_growth: {
    affects: ['E[RGDP]', 'E[T-Bill]', 'Liquidity', 'Bonds', 'Abs. Return'],
  },
  my_ratio: {
    affects: ['E[RGDP]', 'E[T-Bill]', 'Liquidity', 'Bonds', 'Abs. Return'],
  },
  current_headline_inflation: {
    affects: ['E[Inflation]', 'E[T-Bill]', 'Liquidity', 'Bonds', 'Equity (FX)', 'Abs. Return'],
  },
  long_term_inflation: {
    affects: ['E[Inflation]', 'E[T-Bill]', 'Liquidity', 'Bonds', 'Equity (FX)', 'Abs. Return'],
  },
  current_tbill: {
    affects: ['E[T-Bill]', 'Liquidity', 'Bonds', 'Abs. Return'],
  },
  country_factor: {
    affects: ['E[T-Bill]', 'Liquidity', 'Bonds', 'Abs. Return'],
  },
};
