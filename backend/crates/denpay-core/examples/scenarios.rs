use denpay_core::*;
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
fn main() {
    let n = Decimal::from;
    let mut blocked = 0;
    for i in 0..10000i32 {
        let equity = n((i * 7919) % 200000) / dec!(100);
        let floor = n(500 + i % 1000);
        let buffer = n(i % 51) / dec!(100);
        let split = n(i % 101) / dec!(100);
        let shield = compute_principal_shield(&PrincipalShieldInput {
            portfolio_equity_usd: equity,
            principal_floor_usd: floor,
            safety_buffer_pct: buffer,
            harvest_split_to_card_pct: split,
            available_card_usdc: Decimal::ZERO,
            volatility_pct: n(i % 100) / dec!(100),
            holder_concentration_penalty: Decimal::ZERO,
            drawdown_pct: Decimal::ZERO,
        });
        let target = floor * (Decimal::ONE + buffer);
        assert_eq!(
            shield.harvestable_alpha_usd,
            (equity - target).max(Decimal::ZERO).round_dp(2)
        );
        assert!(
            shield.safe_spend_ceiling_usd <= shield.recommended_card_harvest_usd
                && shield.recommended_card_harvest_usd <= shield.harvestable_alpha_usd
        );
        if equity <= target {
            assert_eq!(shield.safe_spend_ceiling_usd, Decimal::ZERO);
            blocked += 1;
        }
    }
    let mut frozen = 0;
    for i in 0..1000i32 {
        let dd = n(i % 40) / dec!(100);
        let shock = n(i / 40) / dec!(100);
        let r = evaluate_risk_state(&RiskEvaluationInput {
            current_state: RiskState::Healthy,
            peak_equity_usd: dec!(1000),
            current_equity_usd: dec!(1000) * (Decimal::ONE - dd),
            principal_floor_usd: dec!(500),
            max_drawdown_pct: dec!(0.15),
            one_hour_change_pct: -shock,
            realized_volatility_pct: dec!(0.10),
            auto_freeze_enabled: true,
            user_confirmed_recovery: false,
        });
        assert_eq!(
            r.should_freeze_cards,
            shock >= dec!(0.12) || dd >= dec!(0.15)
        );
        if r.should_freeze_cards {
            assert!(r.safe_spend_multiplier.is_zero());
            frozen += 1;
        }
    }
    println!("{{\"principal\":10000,\"blocked\":{blocked},\"risk\":1000,\"frozen\":{frozen}}}");
}
