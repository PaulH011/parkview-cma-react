'use client';

import { useInputStore } from '@/stores/inputStore';
import { useNavStore } from '@/stores/navStore';
import { DEFAULT_INPUTS } from '@/lib/constants';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Label } from '@/components/ui/label';
import { NumberInput } from './NumberInput';
import { Separator } from '@/components/ui/separator';
import { Info } from 'lucide-react';
import { HoverCard, HoverCardTrigger, HoverCardContent } from '@/components/ui/hover-card';
import type { BondType, BondInputs, BondGlobalRegimeInputs } from '@/lib/types';

const BOND_TYPES: { key: BondType; label: string; description: string }[] = [
  { key: 'global', label: 'Global Gov', description: 'USD = US Treasury / Global Agg, EUR = Bund / EUR sovereign agg (by base currency)' },
  { key: 'hy', label: 'High Yield', description: 'US high yield corporate bonds' },
  { key: 'em', label: 'EM Hard', description: 'EM USD-denominated sovereign bonds' },
  { key: 'inflation_linked', label: 'Bonds Inflation Linked', description: 'USD TIPS or EUR inflation-linked sovereigns (by base currency)' },
];

/** Index average coupon: feeds the Income Return column, not the expected return */
function CouponField({
  value,
  defaultValue,
  dataField,
  onChange,
}: {
  value: number | undefined;
  defaultValue: number | undefined;
  dataField: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs flex items-center gap-1">
        Avg Coupon (%)
        <HoverCard openDelay={200}>
          <HoverCardTrigger asChild>
            <Info className="h-3 w-3 text-slate-400 cursor-help" />
          </HoverCardTrigger>
          <HoverCardContent className="text-xs w-64">
            <p>Weighted average coupon of the index. <strong>Income Return = Avg Coupon ÷ Avg Price</strong>.</p>
            <p className="mt-1 text-slate-500">It does not change the expected return.</p>
          </HoverCardContent>
        </HoverCard>
      </Label>
      <NumberInput
        type="number"
        step="0.1"
        value={value ?? defaultValue ?? ''}
        data-field={dataField}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 text-sm"
      />
      <p className="text-xs text-slate-400">Default: {defaultValue}%</p>
    </div>
  );
}

/** Index average price: turns the coupon into income per unit invested */
function PriceField({
  value,
  defaultValue,
  dataField,
  onChange,
}: {
  value: number | undefined;
  defaultValue: number | undefined;
  dataField: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs flex items-center gap-1">
        Avg Price (% of par)
        <HoverCard openDelay={200}>
          <HoverCardTrigger asChild>
            <Info className="h-3 w-3 text-slate-400 cursor-help" />
          </HoverCardTrigger>
          <HoverCardContent className="text-xs w-64">
            <p>Weighted average price of the index. <strong>Income Return = Avg Coupon ÷ Avg Price</strong>.</p>
            <p className="mt-1 text-slate-500">It does not change the expected return.</p>
          </HoverCardContent>
        </HoverCard>
      </Label>
      <NumberInput
        type="number"
        step="0.1"
        value={value ?? defaultValue ?? ''}
        data-field={dataField}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 text-sm"
      />
      <p className="text-xs text-slate-400">Default: {defaultValue}</p>
    </div>
  );
}

/** Average index maturity: sets the slope of the roll-down */
function MaturityField({
  value,
  defaultValue,
  dataField,
  onChange,
}: {
  value: number | undefined;
  defaultValue: number | undefined;
  dataField: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs flex items-center gap-1">
        Maturity (years)
        <HoverCard openDelay={200}>
          <HoverCardTrigger asChild>
            <Info className="h-3 w-3 text-slate-400 cursor-help" />
          </HoverCardTrigger>
          <HoverCardContent className="text-xs w-64">
            <p>Average maturity of the index. The roll return uses the slope <strong>Term Premium ÷ Maturity</strong>.</p>
            <p className="mt-1 text-slate-500">A shorter maturity means a steeper curve and more roll-down for the same term premium.</p>
          </HoverCardContent>
        </HoverCard>
      </Label>
      <NumberInput
        type="number"
        step="0.1"
        value={value ?? defaultValue ?? ''}
        data-field={dataField}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 text-sm"
      />
      <p className="text-xs text-slate-400">Default: {defaultValue} yrs</p>
    </div>
  );
}

/** Explains that the current term premium is derived, not entered */
function DerivedTermPremiumNote({ formula }: { formula: string }) {
  return (
    <p className="text-xs text-slate-500">
      The current term premium is not entered. The model derives it from the yield above:{' '}
      <span className="font-mono">{formula}</span>. Its value is shown in the component breakdown of the results.
    </p>
  );
}

function BondTypeInputs({ bondType }: { bondType: Exclude<BondType, 'global' | 'inflation_linked'> }) {
  const { bonds, setBondValue, advancedMode, getActiveDefaults } = useInputStore();
  const inputs = bonds[bondType];
  const defaults = getActiveDefaults().bonds[bondType];

  const handleChange = (key: keyof BondInputs, value: string) => {
    const numValue = parseFloat(value);
    if (!isNaN(numValue)) {
      setBondValue(bondType, key, numValue);
    }
  };

  return (
    <div className="space-y-4">
      {/* Primary Inputs */}
      <div className="space-y-3">
        <h4 className="text-sm font-medium text-slate-700">Primary Inputs</h4>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label className="text-xs flex items-center gap-1">
              Current Yield (%)
              {bondType === 'hy' && (
                <HoverCard openDelay={200}>
                  <HoverCardTrigger asChild>
                    <Info className="h-3 w-3 text-slate-400 cursor-help" />
                  </HoverCardTrigger>
                  <HoverCardContent className="text-xs w-64">
                    <p>
                      Enter the yield on the same basis as the credit spread:{' '}
                      <strong>Treasury yield at the index maturity + option-adjusted spread</strong>.
                    </p>
                    <p className="mt-1 text-slate-500">
                      Yield to worst is higher by the cost of the bonds&apos; call options. The model would count
                      that cost as term premium.
                    </p>
                  </HoverCardContent>
                </HoverCard>
              )}
            </Label>
            <NumberInput
              type="number"
              step="0.1"
              value={inputs.current_yield}
              data-field={`bonds.${bondType}.current_yield`}
              onChange={(e) => handleChange('current_yield', e.target.value)}
              className="h-8 text-sm"
            />
            <p className="text-xs text-slate-400">Default: {defaults.current_yield}%</p>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Duration (years)</Label>
            <NumberInput
              type="number"
              step="0.5"
              value={inputs.duration}
              data-field={`bonds.${bondType}.duration`}
              onChange={(e) => handleChange('duration', e.target.value)}
              className="h-8 text-sm"
            />
            <p className="text-xs text-slate-400">Default: {defaults.duration} yrs</p>
          </div>

          <MaturityField
            value={inputs.maturity}
            defaultValue={defaults.maturity}
            dataField={`bonds.${bondType}.maturity`}
            onChange={(value) => handleChange('maturity', value)}
          />
          <CouponField
            value={inputs.coupon_rate}
            defaultValue={defaults.coupon_rate}
            dataField={`bonds.${bondType}.coupon_rate`}
            onChange={(value) => handleChange('coupon_rate', value)}
          />
          <PriceField
            value={inputs.price}
            defaultValue={defaults.price}
            dataField={`bonds.${bondType}.price`}
            onChange={(value) => handleChange('price', value)}
          />
        </div>

        {/* Credit-specific inputs for HY and EM */}
        {(bondType === 'hy' || bondType === 'em') && (
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Default Rate (%)</Label>
              <NumberInput
                type="number"
                step="0.1"
                value={inputs.default_rate ?? defaults.default_rate}
                data-field={`bonds.${bondType}.default_rate`}
                onChange={(e) => handleChange('default_rate', e.target.value)}
                className="h-8 text-sm"
              />
              <p className="text-xs text-slate-400">Default: {defaults.default_rate}%</p>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Recovery Rate (%)</Label>
              <NumberInput
                type="number"
                step="1"
                value={inputs.recovery_rate ?? defaults.recovery_rate}
                data-field={`bonds.${bondType}.recovery_rate`}
                onChange={(e) => handleChange('recovery_rate', e.target.value)}
                className="h-8 text-sm"
              />
              <p className="text-xs text-slate-400">Default: {defaults.recovery_rate}%</p>
            </div>
          </div>
        )}
      </div>

      {/* Advanced Building Blocks */}
      {advancedMode && (
        <>
          <Separator />

          <div className="space-y-3">
            <h4 className="text-sm font-medium text-slate-700">Building Blocks</h4>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Fair Term Premium (%)</Label>
                <NumberInput
                  type="number"
                  step="0.05"
                  value={inputs.fair_term_premium ?? defaults.fair_term_premium}
                  data-field={`bonds.${bondType}.fair_term_premium`}
                  onChange={(e) => handleChange('fair_term_premium', e.target.value)}
                  className="h-8 text-sm"
                />
                <p className="text-xs text-slate-400">Default: {defaults.fair_term_premium}% (at index maturity)</p>
              </div>
            </div>
            <DerivedTermPremiumNote
              formula={
                bondType === 'hy'
                  ? 'Current Yield − E[US T-Bill] − Credit Spread'
                  : 'Current Yield − (E[US T-Bill] + EM Spread)'
              }
            />

            {/* Credit spread inputs for HY */}
            {bondType === 'hy' && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Credit Spread (%)</Label>
                  <NumberInput
                    type="number"
                    step="0.1"
                    value={inputs.credit_spread ?? defaults.credit_spread}
                    data-field={`bonds.${bondType}.credit_spread`}
                    onChange={(e) => handleChange('credit_spread', e.target.value)}
                    className="h-8 text-sm"
                  />
                  <p className="text-xs text-slate-400">Default: {defaults.credit_spread}%</p>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs flex items-center gap-1">
                    Fair Credit Spread (%)
                    <HoverCard openDelay={200}>
                      <HoverCardTrigger asChild>
                        <Info className="h-3 w-3 text-slate-400 cursor-help" />
                      </HoverCardTrigger>
                      <HoverCardContent className="text-xs w-64">
                        <p>If fair spread &gt; current spread, spreads are expected to <strong>widen</strong>, reducing bond prices.</p>
                        <p className="mt-1 text-slate-500">Higher fair spread = more negative valuation return.</p>
                      </HoverCardContent>
                    </HoverCard>
                  </Label>
                  <NumberInput
                    type="number"
                    step="0.1"
                    value={inputs.fair_credit_spread ?? defaults.fair_credit_spread}
                    data-field={`bonds.${bondType}.fair_credit_spread`}
                    onChange={(e) => handleChange('fair_credit_spread', e.target.value)}
                    className="h-8 text-sm"
                  />
                  <p className="text-xs text-slate-400">Default: {defaults.fair_credit_spread}%</p>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function BondGlobalInputs() {
  const { bonds, setBondGlobalValue, advancedMode, baseCurrency, getActiveDefaults } = useInputStore();
  const activeRegime = baseCurrency === 'usd' ? 'usd' : baseCurrency;
  // Fetched defaults may predate the CHF regime — fall back to hardcoded
  const inputs = bonds.global[activeRegime] ?? DEFAULT_INPUTS.bonds.global[activeRegime];
  const defaults =
    getActiveDefaults().bonds.global[activeRegime] ?? DEFAULT_INPUTS.bonds.global[activeRegime];

  const handleChange = (key: keyof BondGlobalRegimeInputs, value: string) => {
    const numValue = parseFloat(value);
    if (!isNaN(numValue)) {
      setBondGlobalValue(activeRegime, key, numValue);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-md border bg-blue-50 border-blue-200 px-3 py-2 text-xs text-blue-800">
        {activeRegime === 'usd'
          ? 'USD mode: using US Treasury index assumptions'
          : activeRegime === 'eur'
            ? 'EUR mode: using euro government bond index assumptions'
            : 'CHF mode: using Swiss Confederation (Eidgenossen) assumptions'}
      </div>

      <div className="space-y-3">
        <h4 className="text-sm font-medium text-slate-700">Primary Inputs</h4>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Current Yield (%)</Label>
            <NumberInput
              type="number"
              step="0.1"
              value={inputs.current_yield}
              data-field="bonds.global.current_yield"
              onChange={(e) => handleChange('current_yield', e.target.value)}
              className="h-8 text-sm"
            />
            <p className="text-xs text-slate-400">Default: {defaults.current_yield}%</p>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Duration (years)</Label>
            <NumberInput
              type="number"
              step="0.5"
              value={inputs.duration}
              data-field="bonds.global.duration"
              onChange={(e) => handleChange('duration', e.target.value)}
              className="h-8 text-sm"
            />
            <p className="text-xs text-slate-400">Default: {defaults.duration} yrs</p>
          </div>
          <MaturityField
            value={inputs.maturity}
            defaultValue={defaults.maturity}
            dataField="bonds.global.maturity"
            onChange={(value) => handleChange('maturity', value)}
          />
          <CouponField
            value={inputs.coupon_rate}
            defaultValue={defaults.coupon_rate}
            dataField="bonds.global.coupon_rate"
            onChange={(value) => handleChange('coupon_rate', value)}
          />
          <PriceField
            value={inputs.price}
            defaultValue={defaults.price}
            dataField="bonds.global.price"
            onChange={(value) => handleChange('price', value)}
          />
        </div>
      </div>

      {advancedMode && (
        <>
          <Separator />
          <div className="space-y-3">
            <h4 className="text-sm font-medium text-slate-700">Building Blocks</h4>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Fair Term Premium (%)</Label>
                <NumberInput
                  type="number"
                  step="0.05"
                  value={inputs.fair_term_premium}
                  data-field="bonds.global.fair_term_premium"
                  onChange={(e) => handleChange('fair_term_premium', e.target.value)}
                  className="h-8 text-sm"
                />
                <p className="text-xs text-slate-400">Default: {defaults.fair_term_premium}% (at index maturity)</p>
              </div>
            </div>
            <DerivedTermPremiumNote formula="Current Yield − E[T-Bill]" />
          </div>
        </>
      )}
    </div>
  );
}

function InflationLinkedInputs() {
  const { bonds, setInflationLinkedValue, advancedMode, baseCurrency, getActiveDefaults } = useInputStore();
  const activeRegime = baseCurrency === 'eur' ? 'eur' : 'usd';
  const inputs = bonds.inflation_linked[activeRegime];
  const defaults = getActiveDefaults().bonds.inflation_linked[activeRegime];

  const handleChange = (key: keyof typeof inputs, value: string) => {
    const numValue = parseFloat(value);
    if (!isNaN(numValue)) {
      setInflationLinkedValue(activeRegime, key, numValue);
    }
  };

  // Switzerland has no domestic inflation-linked bond market — the asset
  // class is not offered in CHF base, so there are no inputs to edit.
  if (baseCurrency === 'chf') {
    return (
      <div className="rounded-md border bg-amber-50 border-amber-200 px-3 py-2 text-xs text-amber-800">
        Not available in CHF base: Switzerland has no domestic inflation-linked
        government bond market, so this asset class is excluded from CHF results.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-md border bg-blue-50 border-blue-200 px-3 py-2 text-xs text-blue-800">
        {activeRegime === 'usd' ? 'USD mode: using 1-10 year TIPS index assumptions' : 'EUR mode: using euro inflation-linked index assumptions'}
      </div>

      <div className="space-y-3">
        <h4 className="text-sm font-medium text-slate-700">Primary Inputs</h4>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Current Real Yield (%)</Label>
            <NumberInput
              type="number"
              step="0.1"
              value={inputs.current_real_yield}
              data-field="bonds.inflation_linked.current_real_yield"
              onChange={(e) => handleChange('current_real_yield', e.target.value)}
              className="h-8 text-sm"
            />
            <p className="text-xs text-slate-400">Default: {defaults.current_real_yield}%</p>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Duration (years)</Label>
            <NumberInput
              type="number"
              step="0.1"
              value={inputs.duration}
              data-field="bonds.inflation_linked.duration"
              onChange={(e) => handleChange('duration', e.target.value)}
              className="h-8 text-sm"
            />
            <p className="text-xs text-slate-400">Default: {defaults.duration} yrs</p>
          </div>
          <MaturityField
            value={inputs.maturity}
            defaultValue={defaults.maturity}
            dataField="bonds.inflation_linked.maturity"
            onChange={(value) => handleChange('maturity', value)}
          />
          <CouponField
            value={inputs.coupon_rate}
            defaultValue={defaults.coupon_rate}
            dataField="bonds.inflation_linked.coupon_rate"
            onChange={(value) => handleChange('coupon_rate', value)}
          />
          <PriceField
            value={inputs.price}
            defaultValue={defaults.price}
            dataField="bonds.inflation_linked.price"
            onChange={(value) => handleChange('price', value)}
          />
        </div>
      </div>

      {advancedMode && (
        <>
          <Separator />
          <div className="space-y-3">
            <h4 className="text-sm font-medium text-slate-700">Building Blocks</h4>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Fair Real Term Premium (%)</Label>
                <NumberInput
                  type="number"
                  step="0.05"
                  value={inputs.fair_real_term_premium}
                  data-field="bonds.inflation_linked.fair_real_term_premium"
                  onChange={(e) => handleChange('fair_real_term_premium', e.target.value)}
                  className="h-8 text-sm"
                />
                <p className="text-xs text-slate-400">Default: {defaults.fair_real_term_premium}% (at index maturity)</p>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Inflation Beta (x)</Label>
                <NumberInput
                  type="number"
                  step="0.01"
                  value={inputs.inflation_beta}
                  data-field="bonds.inflation_linked.inflation_beta"
                  onChange={(e) => handleChange('inflation_beta', e.target.value)}
                  className="h-8 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Index Lag Drag (%)</Label>
                <NumberInput
                  type="number"
                  step="0.01"
                  value={inputs.index_lag_drag}
                  data-field="bonds.inflation_linked.index_lag_drag"
                  onChange={(e) => handleChange('index_lag_drag', e.target.value)}
                  className="h-8 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Liquidity/Technical (%)</Label>
                <NumberInput
                  type="number"
                  step="0.01"
                  value={inputs.liquidity_technical}
                  data-field="bonds.inflation_linked.liquidity_technical"
                  onChange={(e) => handleChange('liquidity_technical', e.target.value)}
                  className="h-8 text-sm"
                />
              </div>
            </div>
            <DerivedTermPremiumNote formula="Current Real Yield − (E[T-Bill] − E[Inflation])" />
          </div>
        </>
      )}
    </div>
  );
}

export function BondInputPanel() {
  const bondType = useNavStore((state) => state.bondType);
  const setBondType = useNavStore((state) => state.setBondType);

  return (
    <div className="space-y-4">
      {/* Controlled so breakdown chips can open a bond type */}
      <Tabs
        value={bondType}
        onValueChange={(value) => setBondType(value as BondType)}
        className="w-full"
      >
        <TabsList className="grid w-full grid-cols-4">
          {BOND_TYPES.map(({ key, label }) => (
            <TabsTrigger key={key} value={key} className="text-xs">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>

        {BOND_TYPES.map(({ key, description }) => (
          <TabsContent key={key} value={key} className="mt-4">
            <p className="text-xs text-slate-500 mb-3">{description}</p>
            {key === 'inflation_linked' ? (
              <InflationLinkedInputs />
            ) : key === 'global' ? (
              <BondGlobalInputs />
            ) : (
              <BondTypeInputs bondType={key} />
            )}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
