"""
Bond return models for government, high yield, and emerging market bonds.

Bond Return = Yield + Roll Return + Valuation Return - Credit Losses
"""

from typing import Dict, Any, Optional
from dataclasses import dataclass
from abc import ABC, abstractmethod

from ..inputs.overrides import OverrideManager, TrackedValue, InputSource, extract_values
from ..config import AssetClass


@dataclass
class BondForecast:
    """Container for bond return forecasts."""
    expected_return_nominal: float
    expected_return_real: float

    # Component breakdown
    yield_component: float
    roll_return: float
    valuation_return: float
    credit_loss: float

    # Inflation used for real return
    inflation: float

    # Full component details
    components: Dict[str, Any]
    sources: Dict[str, str]


class BondModel(ABC):
    """
    Abstract base class for bond return models.

    All bond models follow the common framework:
    Return = Yield + Roll Return + Valuation Return - Credit Losses
    """

    def __init__(self, override_manager: OverrideManager, asset_class: AssetClass):
        """
        Initialize bond model.

        Parameters
        ----------
        override_manager : OverrideManager
            Manager for handling input overrides.
        asset_class : AssetClass
            The specific asset class for this bond model.
        """
        self.overrides = override_manager
        self.asset_class = asset_class

    def get_inputs(self) -> Dict[str, TrackedValue]:
        """Get inputs for this bond model."""
        return self.overrides.get_asset_inputs(self.asset_class)

    @abstractmethod
    def compute_credit_loss(self, inputs: Dict[str, TrackedValue]) -> Dict[str, TrackedValue]:
        """Compute expected credit losses."""
        pass

    def forecast_yield_component(
        self,
        current_yield: float,
        current_yield_source: InputSource,
        tbill_forecast: float,
        duration: float,
        forecast_horizon: int = 10
    ) -> Dict[str, TrackedValue]:
        """
        Forecast the average yield over the forecast horizon.

        The yield component accounts for:
        1. Current yield
        2. Expected path of short rates (T-Bill)
        3. Term premium mean reversion

        Parameters
        ----------
        current_yield : float
            Current yield to maturity.
        current_yield_source : InputSource
            Source of the current yield value.
        tbill_forecast : float
            Expected T-Bill rate.
        duration : float
            Modified duration.
        forecast_horizon : int
            Years for forecast.

        Returns
        -------
        dict
            Yield forecast components.
        """
        inputs = self.get_inputs()

        # The current term premium is never an input: it is whatever the
        # observed yield implies once the expected short rate (and any other
        # yield leg the model carries, e.g. the HY credit spread) is taken out.
        # A view on the short rate therefore shows up as a richer or cheaper
        # term premium, and so as a valuation effect.
        current_term_premium = TrackedValue(
            self._implied_term_premium(current_yield, tbill_forecast, inputs),
            InputSource.COMPUTED
        )

        # Fair term premium at the index's own maturity (long-term average)
        fair_term_premium = inputs.get('fair_term_premium',
                                       TrackedValue(0.015, InputSource.DEFAULT))

        # Average term premium earned over the horizon, on the same reversion
        # path that drives the valuation return
        _, avg_gap_weight = self._term_premium_path(forecast_horizon)
        avg_term_premium = fair_term_premium.value + avg_gap_weight * (
            current_term_premium.value - fair_term_premium.value
        )

        # Average yield = T-Bill + average term premium
        avg_yield = tbill_forecast + avg_term_premium

        return {
            'current_yield': TrackedValue(current_yield, current_yield_source),
            'tbill_forecast': TrackedValue(tbill_forecast, InputSource.COMPUTED),
            'current_term_premium': current_term_premium,
            'fair_term_premium': fair_term_premium,
            'avg_gap_weight': TrackedValue(avg_gap_weight, InputSource.DEFAULT),
            'avg_term_premium': TrackedValue(avg_term_premium, InputSource.COMPUTED),
            'avg_yield': TrackedValue(avg_yield, InputSource.COMPUTED),
        }

    def _term_premium_path(self, forecast_horizon: int = 10):
        """
        Mean-reversion path of the term premium, shared by carry, roll and valuation.

        The gap between the current and the fair term premium closes by a
        fixed share every month.

        Returns
        -------
        tuple
            (share of the gap closed by the end of the horizon,
             average share of the gap still open over the horizon)
        """
        monthly = self.overrides.get_mean_reversion_params().get(
            'bond_term_premium_monthly_reversion', 0.03
        )
        months = forecast_horizon * 12
        if monthly <= 0 or months <= 0:
            return 0.0, 1.0

        reversion_fraction = min(1 - (1 - monthly) ** months, 1.0)
        # Mean of (1 - monthly)^m over m = 0 .. months-1
        avg_gap_weight = reversion_fraction / (months * monthly)
        return reversion_fraction, avg_gap_weight

    def _implied_term_premium(
        self,
        current_yield: float,
        tbill_forecast: float,
        inputs: Dict[str, TrackedValue]
    ) -> float:
        """Term premium implied by the observed current yield."""
        return current_yield - tbill_forecast

    def forecast_roll_return(
        self,
        duration: float,
        term_premium: float,
        maturity_years: float = 10.0,
        duration_source: InputSource = InputSource.DEFAULT,
        maturity_source: InputSource = InputSource.DEFAULT
    ) -> Dict[str, TrackedValue]:
        """
        Forecast roll return from yield curve roll-down.

        Roll return occurs as bonds "roll down" the yield curve
        as they approach maturity.

        Parameters
        ----------
        duration : float
            Modified duration.
        term_premium : float
            Average term premium over the horizon, at the index's maturity.
        maturity_years : float
            Average maturity of the index. The term premium is assumed to
            build up in a straight line from zero to this maturity.
        duration_source : InputSource
            Source of the duration value (DEFAULT or OVERRIDE).
        maturity_source : InputSource
            Source of the maturity value (DEFAULT or OVERRIDE).

        Returns
        -------
        dict
            Roll return components.
        """
        # Straight-line term premium curve: slope = term premium / maturity
        maturity_years = max(maturity_years, 0.25)
        slope = term_premium / maturity_years
        roll_return = slope * duration

        return {
            'roll_return': TrackedValue(roll_return, InputSource.COMPUTED),
            'yield_curve_slope': TrackedValue(slope, InputSource.COMPUTED),
            'duration': TrackedValue(duration, duration_source),
            'maturity': TrackedValue(maturity_years, maturity_source),
        }

    def forecast_valuation_return(
        self,
        current_term_premium: float,
        fair_term_premium: float,
        duration: float,
        forecast_horizon: int = 10,
        duration_source: InputSource = InputSource.DEFAULT
    ) -> Dict[str, TrackedValue]:
        """
        Forecast valuation return from term premium mean reversion.

        When term premiums are below fair value, we expect yields to rise
        (prices fall, negative valuation return) and vice versa.

        Parameters
        ----------
        current_term_premium : float
            Current term premium.
        fair_term_premium : float
            Fair value term premium.
        duration : float
            Modified duration.
        forecast_horizon : int
            Years for forecast.
        duration_source : InputSource
            Source of the duration value (DEFAULT or OVERRIDE).

        Returns
        -------
        dict
            Valuation return components.
        """
        # Change in term premium over the horizon, on the same reversion path
        # that sets the average term premium earned as carry
        reversion_fraction, _ = self._term_premium_path(forecast_horizon)

        expected_tp_change = (fair_term_premium - current_term_premium) * reversion_fraction

        # Valuation return = -duration × yield change
        # If term premium rises (yields rise), prices fall
        valuation_return = -duration * expected_tp_change / forecast_horizon

        return {
            'valuation_return': TrackedValue(valuation_return, InputSource.COMPUTED),
            'expected_tp_change': TrackedValue(expected_tp_change, InputSource.COMPUTED),
            'reversion_fraction': TrackedValue(reversion_fraction, InputSource.COMPUTED),
            'duration': TrackedValue(duration, duration_source),
        }

    def compute_return(
        self,
        tbill_forecast: float,
        inflation_forecast: float,
        forecast_horizon: int = 10
    ) -> BondForecast:
        """
        Compute complete bond return forecast.

        Parameters
        ----------
        tbill_forecast : float
            Expected T-Bill rate.
        inflation_forecast : float
            Expected inflation rate.
        forecast_horizon : int
            Years for forecast.

        Returns
        -------
        BondForecast
            Complete forecast with components.
        """
        inputs = self.get_inputs()

        # Extract key inputs with source tracking
        current_yield_tv = inputs.get('current_yield', TrackedValue(0.04, InputSource.DEFAULT))
        current_yield = current_yield_tv.value
        current_yield_source = current_yield_tv.source
        duration_tv = inputs.get('duration', TrackedValue(7.0, InputSource.DEFAULT))
        duration = duration_tv.value
        duration_source = duration_tv.source

        # Yield component
        yield_result = self.forecast_yield_component(
            current_yield, current_yield_source, tbill_forecast, duration, forecast_horizon
        )
        avg_yield = yield_result['avg_yield'].value
        current_tp = yield_result['current_term_premium'].value
        fair_tp = yield_result['fair_term_premium'].value
        avg_tp = yield_result['avg_term_premium'].value

        # Roll return: slope of the term premium curve at the index's own maturity
        maturity_tv = inputs.get('maturity', TrackedValue(10.0, InputSource.DEFAULT))
        roll_result = self.forecast_roll_return(
            duration, avg_tp, maturity_tv.value,
            duration_source=duration_source, maturity_source=maturity_tv.source
        )
        roll_return = roll_result['roll_return'].value

        # Valuation return
        val_result = self.forecast_valuation_return(current_tp, fair_tp, duration, forecast_horizon, duration_source=duration_source)
        valuation_return = val_result['valuation_return'].value

        # Credit losses
        credit_result = self.compute_credit_loss(inputs)
        credit_loss = credit_result.get('credit_loss', TrackedValue(0.0, InputSource.DEFAULT)).value

        # Total return
        expected_return_nominal = avg_yield + roll_return + valuation_return - credit_loss
        expected_return_real = expected_return_nominal - inflation_forecast

        # Combine components
        components = {
            'yield': extract_values(yield_result),
            'roll': extract_values(roll_result),
            'valuation': extract_values(val_result),
            'credit': extract_values(credit_result),
        }

        # Track sources
        sources = {}
        for prefix, result in [('yield', yield_result), ('roll', roll_result),
                               ('valuation', val_result), ('credit', credit_result)]:
            for key, tv in result.items():
                sources[f"{prefix}.{key}"] = tv.source.value

        return BondForecast(
            expected_return_nominal=expected_return_nominal,
            expected_return_real=expected_return_real,
            yield_component=avg_yield,
            roll_return=roll_return,
            valuation_return=valuation_return,
            credit_loss=credit_loss,
            inflation=inflation_forecast,
            components=components,
            sources=sources,
        )


class GovernmentBondModel(BondModel):
    """
    Government bond model (Bonds Global - Developed Government).

    Regime-based: uses USD-centric (US Treasury / Global Agg) assumptions when
    base currency is USD, EUR sovereign (Bund / EUR Agg) assumptions when EUR.
    Assumes zero credit losses for sovereign developed market bonds.
    """

    def __init__(self, override_manager: OverrideManager, base_currency: str = 'usd'):
        super().__init__(override_manager, AssetClass.BONDS_GLOBAL)
        self.base_currency = str(base_currency).lower()

    def _active_regime(self) -> str:
        return self.base_currency if self.base_currency in ('eur', 'chf') else 'usd'

    def get_inputs(self) -> Dict[str, TrackedValue]:
        """Return regime-specific inputs (USD or EUR) as TrackedValues."""
        # pylint: disable=protected-access
        regime = self._active_regime()
        all_defaults = self.overrides._defaults.get_asset_inputs(self.asset_class)
        regime_defaults = all_defaults.get(regime, {})

        result: Dict[str, TrackedValue] = {}
        for key, default_value in regime_defaults.items():
            override_value, found = self.overrides._get_override_value(
                'bonds_global', regime, key
            )
            if found:
                result[key] = TrackedValue(override_value, InputSource.OVERRIDE)
            else:
                result[key] = TrackedValue(default_value, InputSource.DEFAULT)
        return result

    def compute_credit_loss(self, inputs: Dict[str, TrackedValue]) -> Dict[str, TrackedValue]:
        """Government bonds have zero credit losses."""
        return {
            'credit_loss': TrackedValue(0.0, InputSource.DEFAULT),
            'default_rate': TrackedValue(0.0, InputSource.DEFAULT),
            'recovery_rate': TrackedValue(1.0, InputSource.DEFAULT),
        }


class HighYieldBondModel(BondModel):
    """
    High Yield bond model.

    Incorporates credit spread and expected default losses.

    Yield       = T-Bill + average term premium + average credit spread
    Valuation   = term premium reversion + credit spread reversion
    Credit Loss = Default Rate × (1 - Recovery Rate)

    The credit spread is assumed to close SPREAD_REVERSION_FRACTION of the gap
    to its fair value over the horizon. The same path drives both the spread
    earned as carry (its average level) and the spread valuation (its change).
    The term premium is what is left of the observed yield after the T-Bill
    and the credit spread.
    """

    # Share of the gap between current and fair credit spread closed over the horizon
    SPREAD_REVERSION_FRACTION = 0.5

    def __init__(self, override_manager: OverrideManager):
        super().__init__(override_manager, AssetClass.BONDS_HY)

    @staticmethod
    def _credit_spread_inputs(inputs: Dict[str, TrackedValue]):
        """Current and fair credit spread with source tracking."""
        credit_spread = inputs.get('credit_spread', TrackedValue(0.026, InputSource.DEFAULT))
        fair_credit_spread = inputs.get('fair_credit_spread', TrackedValue(0.04, InputSource.DEFAULT))
        return credit_spread, fair_credit_spread

    def _implied_term_premium(
        self,
        current_yield: float,
        tbill_forecast: float,
        inputs: Dict[str, TrackedValue]
    ) -> float:
        """
        A high yield bond's yield is T-Bill + term premium + credit spread, so
        the term premium implied by an overridden yield excludes the spread.
        """
        credit_spread, _ = self._credit_spread_inputs(inputs)
        return current_yield - tbill_forecast - credit_spread.value

    def forecast_yield_component(
        self,
        current_yield: float,
        current_yield_source: InputSource,
        tbill_forecast: float,
        duration: float,
        forecast_horizon: int = 10
    ) -> Dict[str, TrackedValue]:
        """
        Standard bond yield plus the credit spread earned over the horizon.

        The spread moves in a straight line from its current level to
        current + SPREAD_REVERSION_FRACTION × (fair − current), so the average
        spread earned is the midpoint of that path.
        """
        result = super().forecast_yield_component(
            current_yield, current_yield_source, tbill_forecast, duration, forecast_horizon
        )

        credit_spread, fair_credit_spread = self._credit_spread_inputs(self.get_inputs())
        avg_credit_spread = credit_spread.value + 0.5 * self.SPREAD_REVERSION_FRACTION * (
            fair_credit_spread.value - credit_spread.value
        )

        result['avg_credit_spread'] = TrackedValue(avg_credit_spread, InputSource.COMPUTED)
        result['avg_yield'] = TrackedValue(
            result['avg_yield'].value + avg_credit_spread, InputSource.COMPUTED
        )
        return result

    def compute_credit_loss(self, inputs: Dict[str, TrackedValue]) -> Dict[str, TrackedValue]:
        """
        Compute expected credit losses for high yield bonds.

        Returns
        -------
        dict
            Credit loss components.
        """
        # Get credit parameters
        default_rate = inputs.get('default_rate', TrackedValue(0.055, InputSource.DEFAULT))
        recovery_rate = inputs.get('recovery_rate', TrackedValue(0.40, InputSource.DEFAULT))

        # Annual credit loss
        credit_loss = default_rate.value * (1 - recovery_rate.value)

        return {
            'credit_loss': TrackedValue(credit_loss, InputSource.COMPUTED),
            'default_rate': default_rate,
            'recovery_rate': recovery_rate,
        }

    def compute_return(
        self,
        tbill_forecast: float,
        inflation_forecast: float,
        forecast_horizon: int = 10
    ) -> BondForecast:
        """
        Compute high yield return with credit spread dynamics.

        High yield bonds also have credit spread mean reversion.
        """
        inputs = self.get_inputs()

        # Get credit spread inputs with source tracking
        credit_spread_tv, fair_credit_spread_tv = self._credit_spread_inputs(inputs)
        credit_spread = credit_spread_tv.value
        fair_credit_spread = fair_credit_spread_tv.value

        # Base calculation (the yield already includes the average credit spread)
        forecast = super().compute_return(tbill_forecast, inflation_forecast, forecast_horizon)

        # Add credit spread valuation effect
        duration = inputs.get('duration', TrackedValue(4.0, InputSource.DEFAULT)).value

        # Credit spread mean reversion
        reversion_fraction = self.SPREAD_REVERSION_FRACTION
        spread_change = (fair_credit_spread - credit_spread) * reversion_fraction

        # Spread widening = price decline (negative valuation)
        spread_valuation = -duration * spread_change / forecast_horizon

        # Adjust return
        adjusted_return = forecast.expected_return_nominal + spread_valuation
        adjusted_real = adjusted_return - inflation_forecast

        # Update components
        forecast.components['credit_spread'] = {
            'current_spread': credit_spread,
            'fair_spread': fair_credit_spread,
            'spread_valuation': spread_valuation,
        }

        # Track credit spread sources
        forecast.sources['credit_spread.current_spread'] = credit_spread_tv.source.value
        forecast.sources['credit_spread.fair_spread'] = fair_credit_spread_tv.source.value
        forecast.sources['credit_spread.spread_valuation'] = 'computed'

        return BondForecast(
            expected_return_nominal=adjusted_return,
            expected_return_real=adjusted_real,
            yield_component=forecast.yield_component,
            roll_return=forecast.roll_return,
            valuation_return=forecast.valuation_return + spread_valuation,
            credit_loss=forecast.credit_loss,
            inflation=inflation_forecast,
            components=forecast.components,
            sources=forecast.sources,
        )


class EMBondModel(BondModel):
    """
    Emerging Market Local Currency Bond model.

    Uses EM-specific default rates and T-Bill forecasts.
    """

    def __init__(self, override_manager: OverrideManager):
        super().__init__(override_manager, AssetClass.BONDS_EM)

    def compute_credit_loss(self, inputs: Dict[str, TrackedValue]) -> Dict[str, TrackedValue]:
        """
        Compute expected credit losses for EM local currency bonds.

        EM local currency has relatively low default rates (sovereign in own currency).
        """
        default_rate = inputs.get('default_rate', TrackedValue(0.0018, InputSource.DEFAULT))
        recovery_rate = inputs.get('recovery_rate', TrackedValue(0.40, InputSource.DEFAULT))

        credit_loss = default_rate.value * (1 - recovery_rate.value)

        return {
            'credit_loss': TrackedValue(credit_loss, InputSource.COMPUTED),
            'default_rate': default_rate,
            'recovery_rate': recovery_rate,
        }

    def compute_return(
        self,
        tbill_forecast: float,
        inflation_forecast: float,
        forecast_horizon: int = 10,
        em_tbill_forecast: Optional[float] = None,
        hard_currency: bool = False
    ) -> BondForecast:
        """
        Compute EM bond return.

        Parameters
        ----------
        tbill_forecast : float
            US T-Bill forecast (for reference).
        inflation_forecast : float
            Inflation forecast for real return calculation.
            For hard currency bonds, this should be US/DM inflation.
            For local currency bonds, this is the base before EM premium.
        forecast_horizon : int
            Years for forecast.
        em_tbill_forecast : float, optional
            EM-specific T-Bill forecast. If None, uses US + spread.
        hard_currency : bool, optional
            If True, treats as USD-denominated hard currency bonds.
            Uses passed inflation directly without EM premium adjustment.

        Returns
        -------
        BondForecast
            EM bond forecast.
        """
        inputs = self.get_inputs()

        # Use EM T-Bill if provided, otherwise estimate from US + spread
        if em_tbill_forecast is None:
            em_spread = 0.02  # Default 2% spread over US
            em_tbill_forecast = tbill_forecast + em_spread

        # For hard currency bonds (USD-denominated), use the passed inflation directly
        # (should be US inflation for proper real return calculation)
        # For local currency bonds, add EM inflation premium
        if hard_currency:
            effective_inflation = inflation_forecast
        else:
            em_inflation_premium = inputs.get('em_inflation_premium',
                                              TrackedValue(0.015, InputSource.DEFAULT)).value
            effective_inflation = inflation_forecast + em_inflation_premium

        # Compute base forecast using EM T-Bill
        return super().compute_return(em_tbill_forecast, effective_inflation, forecast_horizon)


class InflationLinkedBondModel(BondModel):
    """
    Inflation-linked sovereign bond model (USD TIPS / EUR inflation-linked).

    Decomposition:
    Real Return = Real Yield Carry + Real Roll + Real Valuation + Liquidity/Technical
    Real Yield Carry = E[Real T-Bill] + average real term premium, where the
    current real term premium is implied by the observed real yield.
    Nominal Return = Real Return + (Inflation * Inflation Beta) - Index Lag Drag
    """

    def __init__(self, override_manager: OverrideManager):
        super().__init__(override_manager, AssetClass.INFLATION_LINKED)

    def compute_credit_loss(self, inputs: Dict[str, TrackedValue]) -> Dict[str, TrackedValue]:
        """DM sovereign inflation-linked bonds are treated as default-free."""
        return {
            'credit_loss': TrackedValue(0.0, InputSource.DEFAULT),
            'default_rate': TrackedValue(0.0, InputSource.DEFAULT),
            'recovery_rate': TrackedValue(1.0, InputSource.DEFAULT),
        }

    def compute_return(
        self,
        inflation_forecast: float,
        regime_inputs: Dict[str, TrackedValue],
        forecast_horizon: int = 10,
        tbill_forecast: float = 0.0
    ) -> BondForecast:
        """
        Compute inflation-linked bond returns for selected currency regime.

        Parameters
        ----------
        inflation_forecast : float
            Expected inflation for the selected macro region.
        regime_inputs : dict
            Selected regime inputs (USD or EUR), each as TrackedValue.
        forecast_horizon : int
            Forecast horizon in years.
        tbill_forecast : float
            Expected T-Bill rate for the selected macro region. Less expected
            inflation it gives the expected real short rate.
        """
        current_real_yield_tv = regime_inputs.get('current_real_yield', TrackedValue(0.01, InputSource.DEFAULT))
        duration_tv = regime_inputs.get('duration', TrackedValue(7.0, InputSource.DEFAULT))
        maturity_tv = regime_inputs.get('maturity', TrackedValue(10.0, InputSource.DEFAULT))
        fair_rtp_tv = regime_inputs.get('fair_real_term_premium', TrackedValue(0.002, InputSource.DEFAULT))
        inflation_beta_tv = regime_inputs.get('inflation_beta', TrackedValue(1.0, InputSource.DEFAULT))
        index_lag_drag_tv = regime_inputs.get('index_lag_drag', TrackedValue(0.001, InputSource.DEFAULT))
        liquidity_technical_tv = regime_inputs.get('liquidity_technical', TrackedValue(0.0, InputSource.DEFAULT))

        duration = duration_tv.value
        fair_rtp = fair_rtp_tv.value

        # Expected real short rate, and the real term premium the observed
        # real yield implies on top of it
        real_tbill = tbill_forecast - inflation_forecast
        current_rtp = current_real_yield_tv.value - real_tbill

        # Average real term premium over the horizon (same path as the valuation)
        _, avg_gap_weight = self._term_premium_path(forecast_horizon)
        avg_rtp = fair_rtp + avg_gap_weight * (current_rtp - fair_rtp)

        # Real yield carry
        real_carry = real_tbill + avg_rtp

        # Real roll and valuation effects on the real yield curve
        roll_result = self.forecast_roll_return(
            duration=duration,
            term_premium=avg_rtp,
            maturity_years=maturity_tv.value,
            duration_source=duration_tv.source,
            maturity_source=maturity_tv.source
        )
        real_roll_return = roll_result['roll_return'].value

        valuation_result = self.forecast_valuation_return(
            current_term_premium=current_rtp,
            fair_term_premium=fair_rtp,
            duration=duration,
            forecast_horizon=forecast_horizon,
            duration_source=duration_tv.source
        )
        real_valuation_return = valuation_result['valuation_return'].value

        # Inflation indexation mechanics
        inflation_indexation = inflation_forecast * inflation_beta_tv.value

        expected_return_real = real_carry + real_roll_return + real_valuation_return + liquidity_technical_tv.value
        expected_return_nominal = expected_return_real + inflation_indexation - index_lag_drag_tv.value

        components = {
            'real': {
                'current_real_yield': current_real_yield_tv.value,
                'real_yield_carry': real_carry,
                'real_roll_return': real_roll_return,
                'real_valuation_return': real_valuation_return,
                'liquidity_technical': liquidity_technical_tv.value,
                'duration': duration,
                'real_tbill_forecast': real_tbill,
                'current_real_term_premium': current_rtp,
                'fair_real_term_premium': fair_rtp,
                'avg_gap_weight': avg_gap_weight,
                'avg_real_term_premium': avg_rtp,
            },
            'inflation': {
                'inflation_forecast': inflation_forecast,
                'inflation_beta': inflation_beta_tv.value,
                'inflation_indexation': inflation_indexation,
                'index_lag_drag': index_lag_drag_tv.value,
            },
            'roll': extract_values(roll_result),
            'valuation': extract_values(valuation_result),
            'credit': {'credit_loss': 0.0},
        }

        sources = {
            'real.current_real_yield': current_real_yield_tv.source.value,
            'real.real_yield_carry': 'computed',
            'real.real_roll_return': 'computed',
            'real.real_valuation_return': 'computed',
            'real.liquidity_technical': liquidity_technical_tv.source.value,
            'real.duration': duration_tv.source.value,
            'real.real_tbill_forecast': 'computed',
            'real.current_real_term_premium': 'computed',
            'real.fair_real_term_premium': fair_rtp_tv.source.value,
            'real.avg_gap_weight': 'default',
            'real.avg_real_term_premium': 'computed',
            'inflation.inflation_forecast': 'computed',
            'inflation.inflation_beta': inflation_beta_tv.source.value,
            'inflation.inflation_indexation': 'computed',
            'inflation.index_lag_drag': index_lag_drag_tv.source.value,
            'credit.credit_loss': 'default',
        }

        for key, tv in roll_result.items():
            sources[f"roll.{key}"] = tv.source.value
        for key, tv in valuation_result.items():
            sources[f"valuation.{key}"] = tv.source.value

        return BondForecast(
            expected_return_nominal=expected_return_nominal,
            expected_return_real=expected_return_real,
            yield_component=real_carry,
            roll_return=real_roll_return,
            valuation_return=real_valuation_return,
            credit_loss=0.0,
            inflation=inflation_forecast,
            components=components,
            sources=sources,
        )
