'use client';

import { useRef } from 'react';
import { useInputStore } from '@/stores/inputStore';
import { useNavStore } from '@/stores/navStore';
import { MACRO_FIELD_NAMES } from '@/lib/constants';
import { BUILDING_BLOCK_CASCADE } from '@/lib/formulas';
import {
  demographicEffect,
  explainTbill,
  forecastCauses,
  gdpAdjustment,
  gdpFromBlocks,
  inflationFromBlocks,
  longTermTbill,
  round2,
  tbillFromInputs,
} from '@/lib/linkedFormulas';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Label } from '@/components/ui/label';
import { NumberInput } from './NumberInput';
import { Separator } from '@/components/ui/separator';
import { LinkedField } from './LinkedField';
import type { LinkedTerm } from './LinkedField';
import type { MacroRegion, MacroInputs } from '@/lib/types';

function CascadeNote({ fields, inputs, defaults }: { fields: string[]; inputs: MacroInputs; defaults: MacroInputs }) {
  const changedFields = fields.filter(f => {
    const val = inputs[f as keyof MacroInputs] as number;
    const def = defaults[f as keyof MacroInputs] as number;
    return Math.abs(val - def) > 0.001;
  });
  if (changedFields.length === 0) return null;
  const cascade = BUILDING_BLOCK_CASCADE[changedFields[0]];
  if (!cascade) return null;
  return (
    <p className="text-xs text-blue-600 mt-2">
      Cascades to: {cascade.affects.join(' \u2192 ')}
    </p>
  );
}

const REGIONS: { key: MacroRegion; label: string }[] = [
  { key: 'us', label: 'US' },
  { key: 'eurozone', label: 'Europe' },
  { key: 'japan', label: 'Japan' },
  { key: 'em', label: 'EM' },
];

// Switzerland only drives results in CHF base (liquidity, bonds global CHF
// regime, absolute return, and the CHF FX adjustment) — shown only there.
const REGIONS_CHF: { key: MacroRegion; label: string }[] = [
  ...REGIONS,
  { key: 'switzerland', label: 'CH' },
];

function MacroRegionInputs({ region }: { region: MacroRegion }) {
  const { macro, setMacroValue, isMacroDirty, clearMacroOverride, advancedMode, getActiveDefaults } =
    useInputStore();

  const inputs = macro[region];
  const defaults = getActiveDefaults().macro[region];

  const handleChange = (key: keyof MacroInputs, value: string) => {
    const numValue = parseFloat(value);
    if (!isNaN(numValue)) {
      setMacroValue(region, key, numValue);
    }
  };

  // The forecast boxes the user hasn't typed in show the model's own forecasts:
  // the dashboard copies them from each calculation (see app/page.tsx).
  // The hovers recompute them here from the inputs, so they update at once.
  const inflSet = isMacroDirty(region, 'inflation_forecast');
  const gdpSet = isMacroDirty(region, 'rgdp_growth');
  const tbillSet = isMacroDirty(region, 'tbill_forecast');

  const inflFormula = inflationFromBlocks(inputs);
  const gdpFormula = gdpFromBlocks(inputs, region);
  // The T-Bill uses E[Inflation] and E[Real GDP] as the model does: typed or calculated
  const tbillInputs = {
    ...inputs,
    inflation_forecast: inflSet ? inputs.inflation_forecast : inflFormula,
    rgdp_growth: gdpSet ? inputs.rgdp_growth : gdpFormula,
  };
  const tbillFormula = tbillFromInputs(tbillInputs);

  const defaultInfl = inflationFromBlocks(defaults);
  const defaultGdp = gdpFromBlocks(defaults, region);
  const defaultTbillInputs = { ...defaults, inflation_forecast: defaultInfl, rgdp_growth: defaultGdp };
  const defaultTbill = tbillFromInputs(defaultTbillInputs);

  const causes = forecastCauses(inputs, defaults, (k) => isMacroDirty(region, k));

  const input = (label: string, key: keyof MacroInputs, cause?: string): LinkedTerm => ({
    label,
    value: inputs[key] as number,
    defaultValue: defaults[key] as number,
    isInput: true,
    cause,
  });

  return (
    <div className="space-y-4">
      {/* Direct Forecast Overrides */}
      <div className="space-y-3">
        <h4 className="text-sm font-medium text-slate-700">10-Year Forecasts</h4>
        <p className="text-xs text-slate-500">
          Calculated by the model. Type a value to override it; hover to see the formula.
        </p>

        <div className="space-y-3">
          <LinkedField
            label="E[Inflation] — 10yr Avg (%)"
            name="E[Inflation]"
            formula={['E[Inflation] = 30% × Current Headline', '  + 70% × Long-Term Target']}
            terms={[
              input('Current Headline', 'current_headline_inflation', 'Current Headline Inflation'),
              input('Long-Term Target', 'long_term_inflation', 'Long-Term Inflation Target'),
            ]}
            formulaValue={inflFormula}
            defaultValue={defaultInfl}
            setByUser={inflSet}
            userValue={inputs.inflation_forecast}
            onUseFormula={() => clearMacroOverride(region, 'inflation_forecast', round2(inflFormula))}
          >
            <NumberInput
              type="number"
              step="0.1"
              value={inputs.inflation_forecast}
              data-field={`macro.${region}.inflation_forecast`}
              onChange={(e) => handleChange('inflation_forecast', e.target.value)}
              className="h-8 text-sm"
            />
          </LinkedField>

          <LinkedField
            label="E[Real GDP Growth] — 10yr Avg (%)"
            name="E[Real GDP]"
            formula={[
              'E[Real GDP] = Productivity',
              '  + Demographic Effect + Adjustment',
              '  + Population',
              'Demographic Effect: from the MY ratio,',
              '  0 at 2.0, lower when older',
            ]}
            terms={[
              input('Productivity Growth', 'productivity_growth'),
              {
                label: 'Demographic Effect',
                value: demographicEffect(inputs.my_ratio),
                defaultValue: demographicEffect(defaults.my_ratio),
                isInput: true,
                cause: 'MY Ratio',
              },
              { label: 'Adjustment', value: gdpAdjustment(region), defaultValue: gdpAdjustment(region) },
              input('Population Growth', 'population_growth'),
            ]}
            formulaValue={gdpFormula}
            defaultValue={defaultGdp}
            setByUser={gdpSet}
            userValue={inputs.rgdp_growth}
            onUseFormula={() => clearMacroOverride(region, 'rgdp_growth', round2(gdpFormula))}
          >
            <NumberInput
              type="number"
              step="0.1"
              value={inputs.rgdp_growth}
              data-field={`macro.${region}.rgdp_growth`}
              onChange={(e) => handleChange('rgdp_growth', e.target.value)}
              className="h-8 text-sm"
            />
          </LinkedField>

          <LinkedField
            label="E[T-Bill Rate] — 10yr Avg (%)"
            name="E[T-Bill Rate]"
            formula={[
              'E[T-Bill] = 30% × Current T-Bill',
              '  + 70% × Long-Term T-Bill',
              'Long-Term T-Bill = Country Factor',
              '  + E[Real GDP] + E[Inflation]',
              '  (never below −0.75%)',
            ]}
            terms={[
              input('Current T-Bill', 'current_tbill', 'Current T-Bill'),
              input('Country Factor', 'country_factor'),
              {
                label: 'E[Real GDP]',
                value: tbillInputs.rgdp_growth,
                defaultValue: defaultGdp,
                setByUser: gdpSet,
                cause: causes.rgdp,
              },
              {
                label: 'E[Inflation]',
                value: tbillInputs.inflation_forecast,
                defaultValue: defaultInfl,
                setByUser: inflSet,
                cause: causes.inflation,
              },
            ]}
            steps={[
              {
                label: 'Long-Term T-Bill',
                value: longTermTbill(tbillInputs),
                defaultValue: longTermTbill(defaultTbillInputs),
              },
            ]}
            formulaValue={tbillFormula}
            defaultValue={defaultTbill}
            setByUser={tbillSet}
            userValue={inputs.tbill_forecast}
            onUseFormula={() => clearMacroOverride(region, 'tbill_forecast', round2(tbillFormula))}
            explain={explainTbill(tbillInputs, defaultTbillInputs)}
          >
            <NumberInput
              type="number"
              step="0.1"
              value={inputs.tbill_forecast}
              data-field={`macro.${region}.tbill_forecast`}
              onChange={(e) => handleChange('tbill_forecast', e.target.value)}
              className="h-8 text-sm"
            />
          </LinkedField>
        </div>
      </div>

      {/* Building Blocks (Advanced Mode) */}
      {advancedMode && (
        <>
          <Separator />

          {/* GDP Building Blocks */}
          <div className="space-y-3">
            <h4 className="text-sm font-medium text-slate-700">
              Building Blocks (GDP)
            </h4>
            <p className="text-xs text-slate-500">
              GDP = Output-per-Capita + Population Growth
            </p>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Population Growth (%)</Label>
                <NumberInput
                  type="number"
                  step="0.1"
                  value={inputs.population_growth}
                  data-field={`macro.${region}.population_growth`}
                  onChange={(e) => handleChange('population_growth', e.target.value)}
                  className="h-8 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Productivity Growth (%)</Label>
                <NumberInput
                  type="number"
                  step="0.1"
                  value={inputs.productivity_growth}
                  data-field={`macro.${region}.productivity_growth`}
                  onChange={(e) => handleChange('productivity_growth', e.target.value)}
                  className="h-8 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">MY Ratio</Label>
                <NumberInput
                  type="number"
                  step="0.1"
                  value={inputs.my_ratio}
                  data-field={`macro.${region}.my_ratio`}
                  onChange={(e) => handleChange('my_ratio', e.target.value)}
                  className="h-8 text-sm"
                />
              </div>
            </div>
            <CascadeNote
              fields={['population_growth', 'productivity_growth', 'my_ratio']}
              inputs={inputs}
              defaults={defaults}
            />
          </div>

          <Separator />

          {/* Inflation Building Blocks */}
          <div className="space-y-3">
            <h4 className="text-sm font-medium text-slate-700">
              Building Blocks (Inflation)
            </h4>
            <p className="text-xs text-slate-500">
              30% × Current + 70% × Long-Term
            </p>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Current Headline (%)</Label>
                <NumberInput
                  type="number"
                  step="0.1"
                  value={inputs.current_headline_inflation}
                  data-field={`macro.${region}.current_headline_inflation`}
                  onChange={(e) => handleChange('current_headline_inflation', e.target.value)}
                  className="h-8 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Long-Term Target (%)</Label>
                <NumberInput
                  type="number"
                  step="0.1"
                  value={inputs.long_term_inflation}
                  data-field={`macro.${region}.long_term_inflation`}
                  onChange={(e) => handleChange('long_term_inflation', e.target.value)}
                  className="h-8 text-sm"
                />
              </div>
            </div>
            <CascadeNote
              fields={['current_headline_inflation', 'long_term_inflation']}
              inputs={inputs}
              defaults={defaults}
            />
          </div>

          <Separator />

          {/* T-Bill Building Blocks */}
          <div className="space-y-3">
            <h4 className="text-sm font-medium text-slate-700">
              Building Blocks (T-Bill)
            </h4>
            <p className="text-xs text-slate-500">
              30% × Current + 70% × Long-Term
            </p>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Current T-Bill (%)</Label>
                <NumberInput
                  type="number"
                  step="0.1"
                  value={inputs.current_tbill}
                  data-field={`macro.${region}.current_tbill`}
                  onChange={(e) => handleChange('current_tbill', e.target.value)}
                  className="h-8 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Country Factor (%)</Label>
                <NumberInput
                  type="number"
                  step="0.1"
                  value={inputs.country_factor}
                  data-field={`macro.${region}.country_factor`}
                  onChange={(e) => handleChange('country_factor', e.target.value)}
                  className="h-8 text-sm"
                />
              </div>
            </div>
            <CascadeNote
              fields={['current_tbill', 'country_factor']}
              inputs={inputs}
              defaults={defaults}
            />
          </div>
        </>
      )}
    </div>
  );
}

export function MacroInputPanel() {
  const baseCurrency = useInputStore((state) => state.baseCurrency);
  const macroRegion = useNavStore((state) => state.macroRegion);
  const setMacroRegion = useNavStore((state) => state.setMacroRegion);
  const regions = baseCurrency === 'chf' ? REGIONS_CHF : REGIONS;
  // The CH tab only exists in CHF base — fall back if it was left selected
  const activeRegion = regions.some(({ key }) => key === macroRegion) ? macroRegion : 'us';

  return (
    <div className="space-y-4">
      {/* Region Tabs (controlled so breakdown chips can open a region) */}
      <Tabs
        value={activeRegion}
        onValueChange={(value) => setMacroRegion(value as MacroRegion)}
        className="w-full"
      >
        <TabsList className={`grid w-full ${regions.length === 5 ? 'grid-cols-5' : 'grid-cols-4'}`}>
          {regions.map(({ key, label }) => (
            <TabsTrigger key={key} value={key} className="text-xs">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>

        {regions.map(({ key }) => (
          <TabsContent key={key} value={key} className="mt-4">
            <MacroRegionInputs region={key} />
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
