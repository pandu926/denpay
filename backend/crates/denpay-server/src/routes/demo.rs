use crate::error::AppError;
use axum::{Json, extract::Query};
use denpay_core::*;
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
pub struct Scenario {
    floor: u32,
    buffer: u8,
    split: u8,
    shock: u8,
}
pub async fn preview(Query(s): Query<Scenario>) -> Result<Json<Value>, AppError> {
    if !(500..=2000).contains(&s.floor) || s.buffer > 50 || s.split > 50 || s.shock > 80 {
        return Err(AppError::BadRequest("Invalid scenario".into()));
    }
    let pct = |n: u8| Decimal::from(n) / dec!(100);
    let floor = Decimal::from(s.floor);
    let equity = dec!(1220);
    let shield = compute_principal_shield(&PrincipalShieldInput {
        portfolio_equity_usd: equity,
        principal_floor_usd: floor,
        safety_buffer_pct: pct(s.buffer),
        harvest_split_to_card_pct: pct(s.split),
        available_card_usdc: Decimal::ZERO,
        volatility_pct: dec!(0.1),
        holder_concentration_penalty: Decimal::ZERO,
        drawdown_pct: Decimal::ZERO,
    });
    let profit = dec!(300) - dec!(200);
    let allocation = compute_harvest_allocation(
        profit.min(shield.harvestable_alpha_usd),
        pct(s.split),
        dec!(9),
    );
    let card = if allocation.meets_card_min_topup {
        allocation.allocated_to_card_usd
    } else {
        Decimal::ZERO
    };
    let purchase = dec!(18.40);
    let charged = if card >= purchase {
        purchase
    } else {
        Decimal::ZERO
    };
    let dca = compute_spend_dca(
        charged,
        Decimal::ZERO,
        &DcaConfig {
            roundup_enabled: true,
            cashback_pct: dec!(0.02),
            min_execution_usd: Decimal::ONE,
        },
    );
    let peak = equity - card;
    let risk = evaluate_risk_state(&RiskEvaluationInput {
        current_state: RiskState::Healthy,
        peak_equity_usd: peak,
        current_equity_usd: peak * (Decimal::ONE - pct(s.shock)),
        principal_floor_usd: floor,
        max_drawdown_pct: dec!(0.15),
        one_hour_change_pct: -pct(s.shock),
        realized_volatility_pct: dec!(0.1),
        auto_freeze_enabled: true,
        user_confirmed_recovery: false,
    });
    let remaining = card - charged;
    Ok(Json(
        json!({"shield":shield,"profit":profit,"loaded":card,"charged":charged,"remaining":remaining,"dca":dca,"risk":risk,"decision":if risk.should_freeze_cards{"Declined · card frozen"}else if remaining<dec!(5){"Declined · insufficient funds"}else{"Approved"}}),
    ))
}
