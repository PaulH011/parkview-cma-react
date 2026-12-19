/**
 * The model's linked formulas, in the input panel's units (percent), so a
 * field can show how it is calculated and what moved it. They mirror the
 * engine: ra_stress_tool/models/macro.py, ra_stress_tool/utils/ewma.py
 * (sigmoid_my_ratio), ra_stress_tool/config.py (weights, floor) and
 * ra_stress_tool/models/equities.py (revenue growth).
 */
import type { MacroInputs, MacroRegion } from '@/lib/types';

export const CURRENT_WEIGHT = 0.3;
export const LONG_TERM_WEIGHT = 0.7;
export const TBILL_FLOOR = -0.75;

const DEVELOPED: MacroRegion[] = ['us', 'eurozone', 'japan', 'switzerland'];

/** Growth effect of the middle/young population ratio: 0 at 2.0, between -1% and +1% */
export function demographicEffect(myRatio: number): number {
  const sigmoid = 1 / (1 + Math.exp(-2 * (2 - myRatio)));
  return (sigmoid - 0.5) * 2;
}

/** Fixed GDP adjustment: -0.30% developed markets, -0.50% emerging */
export function gdpAdjustment(region: MacroRegion): number {
  return DEVELOPED.includes(region) ? -0.3 : -0.5;
}

/** E[Inflation] = 30% × Current Headline + 70% × Long-Term Target */
export function inflationFromBlocks(m: MacroInputs): number {
  return CURRENT_WEIGHT * m.current_headline_inflation + LONG_TERM_WEIGHT * m.long_term_inflation;
}

/** E[Real GDP] = Productivity + Demographic Effect + Adjustment + Population */
export function gdpFromBlocks(m: MacroInputs, region: MacroRegion): number {
  return m.productivity_growth + demographicEffect(m.my_ratio) + gdpAdjustment(region) + m.population_growth;
}

/** Long-Term T-Bill = max(-0.75%, Country Factor + E[Real GDP] + E[Inflation]) */
export function longTermTbill(m: MacroInputs): number {
  return Math.max(TBILL_FLOOR, m.country_factor + m.rgdp_growth + m.inflation_forecast);
}

/** E[T-Bill] = 30% × Current T-Bill + 70% × Long-Term T-Bill */
export function tbillFromInputs(m: MacroInputs): number {
  return CURRENT_WEIGHT * m.current_tbill + LONG_TERM_WEIGHT * longTermTbill(m);
}

/**
 * A region's 10-year forecasts as the model uses them: a value the user typed,
 * else the formula. isSet says which forecasts the user typed.
 */
export function regionForecasts(
  m: MacroInputs,
  region: MacroRegion,
  isSet: (key: 'inflation_forecast' | 'rgdp_growth' | 'tbill_forecast') => boolean = () => false,
): { inflation: number; rgdp: number; tbill: number } {
  const inflation = isSet('inflation_forecast') ? m.inflation_forecast : inflationFromBlocks(m);
  const rgdp = isSet('rgdp_growth') ? m.rgdp_growth : gdpFromBlocks(m, region);
  const tbillFormula = tbillFromInputs({ ...m, inflation_forecast: inflation, rgdp_growth: rgdp });
  return { inflation, rgdp, tbill: isSet('tbill_forecast') ? m.tbill_forecast : tbillFormula };
}

/**
 * The inputs the user changed behind E[Inflation] and E[Real GDP]: the forecast
 * itself if typed, else the building blocks that differ from the defaults.
 */
export function forecastCauses(
  m: MacroInputs,
  base: MacroInputs,
  isSet: (key: 'inflation_forecast' | 'rgdp_growth') => boolean = () => false,
): { inflation: string[]; rgdp: string[] } {
  const moved = (pairs: [string, number, number][]) =>
    pairs.filter(([, a, b]) => Math.abs(a - b) >= 0.0005).map(([name]) => name);
  return {
    inflation: isSet('inflation_forecast')
      ? ['E[Inflation]']
      : moved([
          ['Current Headline Inflation', m.current_headline_inflation, base.current_headline_inflation],
          ['Long-Term Inflation Target', m.long_term_inflation, base.long_term_inflation],
        ]),
    rgdp: isSet('rgdp_growth')
      ? ['E[Real GDP]']
      : moved([
          ['Productivity Growth', m.productivity_growth, base.productivity_growth],
          ['MY Ratio', m.my_ratio, base.my_ratio],
          ['Population Growth', m.population_growth, base.population_growth],
        ]),
  };
}

/** GK Revenue Growth = E[Inflation] + E[Real GDP] + Revenue-GDP Wedge */
export function revenueGrowth(inflation: number, rgdp: number, wedge: number): number {
  return inflation + rgdp + wedge;
}

/** Rounds to the 2 decimals the input boxes show */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

const pts = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(2)} pts`;

/**
 * How changes from the defaults flow into E[T-Bill], one line per path, e.g.
 * "E[Inflation] +0.67 pts → Long-Term T-Bill +0.67 pts × 70% = +0.47 pts".
 * now and base hold E[Inflation] and E[Real GDP] as the model uses them.
 */
export function explainTbill(now: MacroInputs, base: MacroInputs): string[] {
  const lines: string[] = [];
  const moved = (a: number, b: number) => Math.abs(a - b) >= 0.005;
  const dCurrent = now.current_tbill - base.current_tbill;
  if (moved(now.current_tbill, base.current_tbill)) {
    lines.push(`Current T-Bill ${pts(dCurrent)} × 30% = ${pts(CURRENT_WEIGHT * dCurrent)}`);
  }
  const parts = (
    [
      ['Country Factor', now.country_factor - base.country_factor],
      ['E[Real GDP]', now.rgdp_growth - base.rgdp_growth],
      ['E[Inflation]', now.inflation_forecast - base.inflation_forecast],
    ] as [string, number][]
  ).filter(([, d]) => Math.abs(d) >= 0.005);
  const dLong = longTermTbill(now) - longTermTbill(base);
  if (parts.length > 0) {
    const from = parts.map(([n, d]) => `${n} ${pts(d)}`).join(', ');
    const floored = longTermTbill(now) === TBILL_FLOOR || longTermTbill(base) === TBILL_FLOOR;
    lines.push(
      `${from} → Long-Term T-Bill ${pts(dLong)}${floored ? ' (floor −0.75%)' : ''} × 70% = ${pts(LONG_TERM_WEIGHT * dLong)}`,
    );
  }
  return lines;
}
