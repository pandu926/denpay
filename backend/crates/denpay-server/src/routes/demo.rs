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
    #[serde(default)]
    loan: u16,
    #[serde(default)]
    use_credit: bool,
    purchase_cents: Option<u16>,
    allocation: Option<u8>,
    roundup: Option<bool>,
}
pub async fn preview(Query(s): Query<Scenario>) -> Result<Json<Value>, AppError> {
    let purchase_cents = s.purchase_cents.unwrap_or(1840);
    let allocation_pct = s.allocation.unwrap_or(2);
    if !(1..=10000).contains(&purchase_cents)
        || allocation_pct > 10
        || !(500..=2000).contains(&s.floor)
        || s.buffer > 50
        || s.split > 50
        || s.shock > 80
        || s.loan > 300
    {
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
    // The opening equity already includes the sale. Supplying SOL and drawing USDC
    // change the asset mix, not net equity. Loan proceeds never increase eligible profit.
    let collateral = dec!(900);
    let request = Decimal::from(s.loan);
    let blocked = request * dec!(1.01) >= collateral * dec!(0.30);
    let borrowed = if blocked { Decimal::ZERO } else { request };
    let eligible = profit.min(shield.harvestable_alpha_usd);
    let allocation = compute_harvest_allocation(eligible, pct(s.split), dec!(9));
    let profit_card = if allocation.meets_card_min_topup {
        allocation.allocated_to_card_usd
    } else {
        Decimal::ZERO
    };
    let credit_card = if s.use_credit
        && borrowed >= dec!(20)
        && shield.harvestable_alpha_usd >= profit_card + dec!(20)
    {
        dec!(20)
    } else {
        Decimal::ZERO
    };
    let card = profit_card + credit_card;
    let repaid = borrowed.min(profit * dec!(0.60)).min(profit - profit_card);
    let outstanding = borrowed - repaid;
    let retained = profit - repaid - profit_card;
    let stressed = collateral * (Decimal::ONE - pct(s.shock));
    let ltv = |debt: Decimal, assets: Decimal| (debt / assets).round_dp(6);
    let debt = json!({
       "collateral":collateral,"borrowed":borrowed,"blocked":blocked,
       "initial_ltv":ltv(borrowed,collateral),"repaid":repaid,"outstanding":outstanding,
       "retained":retained,"profit_card":profit_card,"credit_card":credit_card,
       "stressed_collateral":stressed,"ltv":ltv(outstanding,collateral),
       "stressed_ltv":ltv(outstanding,stressed),"warning":outstanding>=stressed*dec!(0.30),
       "eligible":eligible
    });
    let purchase = Decimal::new(i64::from(purchase_cents), 2);
    let charged = if card >= purchase {
        purchase
    } else {
        Decimal::ZERO
    };
    let dca = compute_spend_dca(
        charged,
        Decimal::ZERO,
        &DcaConfig {
            roundup_enabled: s.roundup.unwrap_or(true),
            cashback_pct: pct(allocation_pct),
            min_execution_usd: Decimal::ONE,
        },
    );
    let peak = equity - card;
    let risk = evaluate_risk_state(&RiskEvaluationInput {
        current_state: RiskState::Healthy,
        peak_equity_usd: peak,
        current_equity_usd: peak - (collateral - stressed),
        principal_floor_usd: floor,
        max_drawdown_pct: dec!(0.15),
        one_hour_change_pct: -pct(s.shock),
        realized_volatility_pct: dec!(0.1),
        auto_freeze_enabled: true,
        user_confirmed_recovery: false,
    });
    let remaining = card - charged;
    Ok(Json(
        json!({"debt":debt,"shield":shield,"profit":profit,"loaded":card,"charged":charged,"remaining":remaining,"dca":dca,"risk":risk,"decision":if risk.should_freeze_cards{"Declined · card frozen"}else if remaining<dec!(5){"Declined · insufficient funds"}else{"Approved"}}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    async fn run(loan: u16, split: u8, use_credit: bool, shock: u8, floor: u32) -> Value {
        preview(Query(Scenario {
            floor,
            buffer: 5,
            split,
            loan,
            use_credit,
            shock,
            purchase_cents: None,
            allocation: None,
            roundup: None,
        }))
        .await
        .unwrap()
        .0
    }
    #[tokio::test]
    async fn custom_purchase_and_saving() {
        let scenario = |purchase_cents| {
            Query(Scenario {
                floor: 1000,
                buffer: 5,
                split: 35,
                loan: 100,
                use_credit: false,
                shock: 0,
                purchase_cents: Some(purchase_cents),
                allocation: Some(5),
                roundup: Some(false),
            })
        };
        let result = preview(scenario(910)).await.unwrap().0;
        assert_eq!(result["charged"], "9.10");
        assert_eq!(result["dca"]["total_added_usd"], "0.46");
        assert!(preview(scenario(0)).await.is_err());
        assert!(preview(scenario(10001)).await.is_err());
    }
    #[tokio::test]
    async fn separate_credit_and_profit() {
        let v = run(100, 35, false, 25, 1000).await;
        assert_eq!(v["debt"]["outstanding"], "40.00");
        assert_eq!(v["debt"]["retained"], "5.00");
        assert_eq!(v["loaded"], "35.00");
        assert_eq!(v["dca"]["total_added_usd"], "0.97");
        assert_eq!(v["risk"]["should_freeze_cards"], true);
        let v = run(100, 15, true, 0, 1000).await;
        assert_eq!(v["debt"]["profit_card"], "15.00");
        assert_eq!(v["debt"]["credit_card"], "20");
        assert_eq!(v["debt"]["retained"], "25.00");
        assert_eq!(v["decision"], "Approved");
    }
    #[tokio::test]
    async fn reserve_and_debt_bounds() {
        for (loan, blocked) in [(0, false), (250, false), (275, true), (300, true)] {
            let v = run(loan, 35, true, 80, 1500).await;
            assert_eq!(v["debt"]["blocked"], blocked);
            assert_eq!(v["debt"]["warning"], loan == 250);
            assert_eq!(v["loaded"], "0");
            assert_eq!(v["charged"], "0");
        }
    }
}
