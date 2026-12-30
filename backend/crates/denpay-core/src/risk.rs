use rust_decimal::prelude::ToPrimitive;
use rust_decimal::{Decimal, MathematicalOps};
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RiskState {
    Healthy,
    Caution,
    CircuitOpen,
    RecoveryCooldown,
}

impl RiskState {
    pub fn as_str(&self) -> &'static str {
        match self {
            RiskState::Healthy => "healthy",
            RiskState::Caution => "caution",
            RiskState::CircuitOpen => "circuit_open",
            RiskState::RecoveryCooldown => "recovery_cooldown",
        }
    }

    pub fn parse(s: &str) -> Self {
        match s {
            "caution" => RiskState::Caution,
            "circuit_open" => RiskState::CircuitOpen,
            "recovery_cooldown" => RiskState::RecoveryCooldown,
            _ => RiskState::Healthy,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CandleSample {
    pub t: i64,
    pub o: Decimal,
    pub h: Decimal,
    pub l: Decimal,
    pub c: Decimal,
    pub v: Decimal,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RiskEvaluationInput {
    pub current_state: RiskState,
    pub peak_equity_usd: Decimal,
    pub current_equity_usd: Decimal,
    pub principal_floor_usd: Decimal,
    pub max_drawdown_pct: Decimal,
    pub one_hour_change_pct: Decimal,
    pub realized_volatility_pct: Decimal,
    pub auto_freeze_enabled: bool,
    pub user_confirmed_recovery: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RiskEvaluationResult {
    pub previous_state: RiskState,
    pub new_state: RiskState,
    pub drawdown_pct: Decimal,
    pub health_score: i32,
    pub should_freeze_cards: bool,
    pub should_unfreeze_cards: bool,
    pub safe_spend_multiplier: Decimal,
    pub reason: String,
}

/// Computes realized volatility from OHLCV close candles (scaled to 24h equivalent percentage).
pub fn compute_realized_volatility_pct(candles: &[CandleSample]) -> Decimal {
    if candles.len() < 3 {
        return dec!(0.12); // conservative default 12%
    }

    let mut returns: Vec<f64> = Vec::with_capacity(candles.len() - 1);
    for pair in candles.windows(2) {
        let prev = pair[0].c.to_f64().unwrap_or(0.0);
        let curr = pair[1].c.to_f64().unwrap_or(0.0);
        if prev > 0.0 && curr > 0.0 {
            returns.push((curr / prev).ln());
        }
    }

    if returns.len() < 2 {
        return dec!(0.12);
    }

    let n = returns.len() as f64;
    let mean = returns.iter().sum::<f64>() / n;
    let variance = returns
        .iter()
        .map(|r| {
            let d = r - mean;
            d * d
        })
        .sum::<f64>()
        / (n - 1.0);
    let std_dev = variance.sqrt();
    // Scale hourly std-dev to 24h volatility
    let daily_vol = (std_dev * 24.0_f64.sqrt()).clamp(0.01, 1.50);

    Decimal::from_f64_retain(daily_vol)
        .unwrap_or(dec!(0.12))
        .round_dp(4)
}

/// Computes a risk haircut penalty based on top-10 holder concentration percentage (0..100).
pub fn compute_holder_concentration_penalty(top10_pct: Decimal) -> Decimal {
    if top10_pct <= dec!(30) {
        Decimal::ZERO
    } else if top10_pct <= dec!(50) {
        dec!(0.05)
    } else if top10_pct <= dec!(70) {
        dec!(0.12)
    } else {
        dec!(0.20)
    }
}

/// Deterministic Risk Circuit Breaker Finite State Machine.
pub fn evaluate_risk_state(input: &RiskEvaluationInput) -> RiskEvaluationResult {
    let zero = Decimal::ZERO;
    let one = Decimal::ONE;

    let peak = input.peak_equity_usd.max(input.current_equity_usd).max(zero);
    let current = input.current_equity_usd.max(zero);
    let drawdown = if peak > zero {
        ((peak - current) / peak).max(zero).round_dp(4)
    } else {
        zero
    };

    let max_dd = input.max_drawdown_pct.clamp(dec!(0.02), dec!(0.80));
    let caution_dd = (max_dd * dec!(0.55)).round_dp(4);
    let flash_crash = input.one_hour_change_pct <= dec!(-0.12);
    let breached_floor = current < input.principal_floor_usd && input.principal_floor_usd > zero;

    // Health score 0..100
    let dd_score_loss = (drawdown * dec!(260)).min(dec!(65));
    let vol_score_loss = (input.realized_volatility_pct.max(zero) * dec!(60)).min(dec!(25));
    let floor_loss = if breached_floor { dec!(15) } else { zero };
    let raw_score = (dec!(100) - dd_score_loss - vol_score_loss - floor_loss).clamp(zero, dec!(100));
    let health_score = raw_score.round_dp(0).to_i32().unwrap_or(50);

    let (new_state, should_freeze, should_unfreeze, multiplier, reason) = if drawdown >= max_dd
        || flash_crash
    {
        let trigger = if flash_crash && drawdown >= max_dd {
            format!(
                "Flash crash ({:.1}% / 1h) & drawdown ({:.1}%) exceeded limit ({:.1}%)",
                input.one_hour_change_pct * dec!(100),
                drawdown * dec!(100),
                max_dd * dec!(100)
            )
        } else if flash_crash {
            format!(
                "Flash crash detected ({:.1}% in 1h <= -12.0% threshold)",
                input.one_hour_change_pct * dec!(100)
            )
        } else {
            format!(
                "Portfolio drawdown ({:.1}%) breached max drawdown guardrail ({:.1}%)",
                drawdown * dec!(100),
                max_dd * dec!(100)
            )
        };

        let freeze = input.auto_freeze_enabled && input.current_state != RiskState::CircuitOpen;
        (RiskState::CircuitOpen, freeze, false, zero, trigger)
    } else if input.current_state == RiskState::CircuitOpen {
        if input.user_confirmed_recovery && drawdown < caution_dd {
            (
                RiskState::Healthy,
                false,
                true,
                one,
                "Market stabilized & operator confirmed recovery — virtual card unfrozen"
                    .to_string(),
            )
        } else if drawdown < caution_dd {
            (
                RiskState::RecoveryCooldown,
                false,
                false,
                dec!(0.25),
                "Drawdown recovered below caution level; awaiting explicit recovery confirmation"
                    .to_string(),
            )
        } else {
            (
                RiskState::CircuitOpen,
                false,
                false,
                zero,
                "Circuit remains open while drawdown stays elevated".to_string(),
            )
        }
    } else if input.current_state == RiskState::RecoveryCooldown {
        if input.user_confirmed_recovery {
            (
                RiskState::Healthy,
                false,
                true,
                one,
                "Recovery cooldown cleared — full safe-spend capacity restored".to_string(),
            )
        } else {
            (
                RiskState::RecoveryCooldown,
                false,
                false,
                dec!(0.25),
                "In recovery cooldown; confirm unfreeze via Web or Telegram".to_string(),
            )
        }
    } else if drawdown >= caution_dd || breached_floor {
        let msg = if breached_floor {
            "Portfolio dipped below Principal Floor — alpha harvesting paused, spend reduced 50%"
                .to_string()
        } else {
            format!(
                "Drawdown ({:.1}%) entered caution band (>= {:.1}%) — safe-spend reduced 50%",
                drawdown * dec!(100),
                caution_dd * dec!(100)
            )
        };
        (RiskState::Caution, false, false, dec!(0.50), msg)
    } else {
        let _ = Decimal::ONE.sqrt(); // ensure maths feature linked cleanly
        (
            RiskState::Healthy,
            false,
            false,
            one,
            "All Principal Shield & volatility metrics within healthy operating envelope"
                .to_string(),
        )
    };

    RiskEvaluationResult {
        previous_state: input.current_state,
        new_state,
        drawdown_pct: drawdown,
        health_score,
        should_freeze_cards: should_freeze,
        should_unfreeze_cards: should_unfreeze,
        safe_spend_multiplier: multiplier,
        reason,
    }
}
