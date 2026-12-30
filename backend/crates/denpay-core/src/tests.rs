use rust_decimal::Decimal;
use rust_decimal_macros::dec;

use crate::{
    BridgeRouteCandidate, CandleSample, DcaConfig, PrincipalShieldInput, RiskEvaluationInput,
    RiskState, compute_exact_output_target, compute_harvest_allocation,
    compute_holder_concentration_penalty, compute_principal_shield,
    compute_realized_volatility_pct, compute_spend_dca, evaluate_risk_state, score_bridge_routes,
};

#[test]
fn principal_never_liquidated_when_below_floor() {
    let res = compute_principal_shield(&PrincipalShieldInput {
        portfolio_equity_usd: dec!(950.00),
        principal_floor_usd: dec!(1000.00),
        safety_buffer_pct: dec!(0.05),
        harvest_split_to_card_pct: dec!(0.35),
        available_card_usdc: dec!(50.00),
        volatility_pct: dec!(0.20),
        holder_concentration_penalty: dec!(0.00),
        drawdown_pct: dec!(0.05),
    });
    assert_eq!(res.harvestable_alpha_usd, Decimal::ZERO);
    assert_eq!(res.recommended_card_harvest_usd, Decimal::ZERO);
    assert!(!res.principal_intact);
    assert_eq!(res.protected_threshold_usd, dec!(1050.00));
}

#[test]
fn principal_shield_extracts_only_alpha_above_buffer() {
    let res = compute_principal_shield(&PrincipalShieldInput {
        portfolio_equity_usd: dec!(1450.00),
        principal_floor_usd: dec!(1000.00),
        safety_buffer_pct: dec!(0.05),
        harvest_split_to_card_pct: dec!(0.40),
        available_card_usdc: dec!(100.00),
        volatility_pct: dec!(0.20),
        holder_concentration_penalty: dec!(0.05),
        drawdown_pct: dec!(0.00),
    });
    // threshold = 1050, alpha = 400, card harvest = 160, retained = 240
    assert_eq!(res.protected_threshold_usd, dec!(1050.00));
    assert_eq!(res.harvestable_alpha_usd, dec!(400.00));
    assert_eq!(res.recommended_card_harvest_usd, dec!(160.00));
    assert_eq!(res.retained_in_vault_usd, dec!(240.00));
    assert!(res.principal_intact);
    // haircut = 0.20*0.45 + 0.05 = 0.14 => safe_spend = 100 + 160*(1 - 0.14) = 237.60
    assert_eq!(res.volatility_haircut_pct, dec!(0.14));
    assert_eq!(res.safe_spend_ceiling_usd, dec!(237.60));
}

#[test]
fn harvest_allocation_checks_vibed_minimum_topup() {
    let small = compute_harvest_allocation(dec!(20.00), dec!(0.30), dec!(9.00));
    assert_eq!(small.allocated_to_card_usd, dec!(6.00));
    assert!(!small.meets_card_min_topup);

    let ok = compute_harvest_allocation(dec!(40.00), dec!(0.30), dec!(9.00));
    assert_eq!(ok.allocated_to_card_usd, dec!(12.00));
    assert_eq!(ok.retained_principal_usd, dec!(28.00));
    assert!(ok.meets_card_min_topup);
}

#[test]
fn circuit_breaker_triggers_auto_freeze_on_drawdown_breach() {
    let res = evaluate_risk_state(&RiskEvaluationInput {
        current_state: RiskState::Healthy,
        peak_equity_usd: dec!(2000.00),
        current_equity_usd: dec!(1600.00), // 20% drawdown
        principal_floor_usd: dec!(1000.00),
        max_drawdown_pct: dec!(0.15),
        one_hour_change_pct: dec!(-0.04),
        realized_volatility_pct: dec!(0.22),
        auto_freeze_enabled: true,
        user_confirmed_recovery: false,
    });
    assert_eq!(res.new_state, RiskState::CircuitOpen);
    assert!(res.should_freeze_cards);
    assert!(!res.should_unfreeze_cards);
    assert_eq!(res.safe_spend_multiplier, Decimal::ZERO);
    assert_eq!(res.drawdown_pct, dec!(0.20));
}

#[test]
fn circuit_breaker_triggers_on_flash_crash_even_with_low_drawdown() {
    let res = evaluate_risk_state(&RiskEvaluationInput {
        current_state: RiskState::Healthy,
        peak_equity_usd: dec!(1500.00),
        current_equity_usd: dec!(1400.00),
        principal_floor_usd: dec!(1000.00),
        max_drawdown_pct: dec!(0.25),
        one_hour_change_pct: dec!(-0.14), // -14% flash crash
        realized_volatility_pct: dec!(0.40),
        auto_freeze_enabled: true,
        user_confirmed_recovery: false,
    });
    assert_eq!(res.new_state, RiskState::CircuitOpen);
    assert!(res.should_freeze_cards);
}

#[test]
fn circuit_breaker_requires_explicit_recovery_before_unfreeze() {
    let cooldown = evaluate_risk_state(&RiskEvaluationInput {
        current_state: RiskState::CircuitOpen,
        peak_equity_usd: dec!(2000.00),
        current_equity_usd: dec!(1950.00), // recovered to 2.5% dd
        principal_floor_usd: dec!(1000.00),
        max_drawdown_pct: dec!(0.15),
        one_hour_change_pct: dec!(0.02),
        realized_volatility_pct: dec!(0.10),
        auto_freeze_enabled: true,
        user_confirmed_recovery: false,
    });
    assert_eq!(cooldown.new_state, RiskState::RecoveryCooldown);
    assert!(!cooldown.should_unfreeze_cards);

    let recovered = evaluate_risk_state(&RiskEvaluationInput {
        current_state: RiskState::RecoveryCooldown,
        peak_equity_usd: dec!(2000.00),
        current_equity_usd: dec!(1950.00),
        principal_floor_usd: dec!(1000.00),
        max_drawdown_pct: dec!(0.15),
        one_hour_change_pct: dec!(0.02),
        realized_volatility_pct: dec!(0.10),
        auto_freeze_enabled: true,
        user_confirmed_recovery: true,
    });
    assert_eq!(recovered.new_state, RiskState::Healthy);
    assert!(recovered.should_unfreeze_cards);
    assert_eq!(recovered.safe_spend_multiplier, Decimal::ONE);
}

#[test]
fn caution_state_halves_safe_spend_without_freezing() {
    let res = evaluate_risk_state(&RiskEvaluationInput {
        current_state: RiskState::Healthy,
        peak_equity_usd: dec!(1000.00),
        current_equity_usd: dec!(900.00), // 10% drawdown (caution >= 8.25%, < 15%)
        principal_floor_usd: dec!(800.00),
        max_drawdown_pct: dec!(0.15),
        one_hour_change_pct: dec!(-0.02),
        realized_volatility_pct: dec!(0.15),
        auto_freeze_enabled: true,
        user_confirmed_recovery: false,
    });
    assert_eq!(res.new_state, RiskState::Caution);
    assert!(!res.should_freeze_cards);
    assert_eq!(res.safe_spend_multiplier, dec!(0.50));
}

#[test]
fn volatility_and_holder_concentration_math() {
    let flat_candles = vec![
        CandleSample { t: 1, o: dec!(100), h: dec!(101), l: dec!(99), c: dec!(100), v: dec!(10) },
        CandleSample { t: 2, o: dec!(100), h: dec!(101), l: dec!(99), c: dec!(100.5), v: dec!(10) },
        CandleSample { t: 3, o: dec!(100.5), h: dec!(101), l: dec!(99), c: dec!(100.2), v: dec!(10) },
        CandleSample { t: 4, o: dec!(100.2), h: dec!(101), l: dec!(99), c: dec!(100.8), v: dec!(10) },
    ];
    let vol_low = compute_realized_volatility_pct(&flat_candles);
    assert!(vol_low > Decimal::ZERO && vol_low < dec!(0.10));

    let wild_candles = vec![
        CandleSample { t: 1, o: dec!(100), h: dec!(120), l: dec!(80), c: dec!(100), v: dec!(10) },
        CandleSample { t: 2, o: dec!(100), h: dec!(120), l: dec!(80), c: dec!(118), v: dec!(10) },
        CandleSample { t: 3, o: dec!(118), h: dec!(120), l: dec!(80), c: dec!(92), v: dec!(10) },
        CandleSample { t: 4, o: dec!(92), h: dec!(120), l: dec!(80), c: dec!(115), v: dec!(10) },
    ];
    let vol_high = compute_realized_volatility_pct(&wild_candles);
    assert!(vol_high > dec!(0.50));

    assert_eq!(compute_holder_concentration_penalty(dec!(20)), Decimal::ZERO);
    assert_eq!(compute_holder_concentration_penalty(dec!(45)), dec!(0.05));
    assert_eq!(compute_holder_concentration_penalty(dec!(65)), dec!(0.12));
    assert_eq!(compute_holder_concentration_penalty(dec!(85)), dec!(0.20));
}

#[test]
fn spend_to_dca_hybrid_roundup_and_cashback() {
    let cfg = DcaConfig {
        roundup_enabled: true,
        cashback_pct: dec!(0.02),
        min_execution_usd: dec!(1.00),
    };
    // Purchase $18.40 -> roundup = $0.60, cashback 2% = $0.37 => added $0.97
    let r1 = compute_spend_dca(dec!(18.40), Decimal::ZERO, &cfg);
    assert_eq!(r1.roundup_usd, dec!(0.60));
    assert_eq!(r1.cashback_usd, dec!(0.37));
    assert_eq!(r1.total_added_usd, dec!(0.97));
    assert!(!r1.ready_to_execute);
    assert_eq!(r1.source_type, "hybrid");

    // Second purchase $5.00 -> exact dollar rounds up $1.00 + cashback $0.10 => total $2.07 READY!
    let r2 = compute_spend_dca(dec!(5.00), r1.new_accumulated_usd, &cfg);
    assert_eq!(r2.roundup_usd, dec!(1.00));
    assert_eq!(r2.cashback_usd, dec!(0.10));
    assert_eq!(r2.new_accumulated_usd, dec!(2.07));
    assert!(r2.ready_to_execute);
}

#[test]
fn bridge_exact_output_buffer_and_route_ranking() {
    let target = compute_exact_output_target(dec!(105.72), dec!(0.0035));
    assert_eq!(target, dec!(106.09));

    let small_target = compute_exact_output_target(dec!(10.00), dec!(0.0035));
    assert_eq!(small_target, dec!(10.05)); // min $0.05 buffer

    let routes = score_bridge_routes(&[
        BridgeRouteCandidate {
            provider: "Relay".into(),
            source_chain_id: 8453,
            source_chain_name: "Base".into(),
            source_token_symbol: "USDC".into(),
            amount_in_human: dec!(106.50),
            amount_in_usd: dec!(106.50),
            expected_usdc_out: dec!(106.10),
            total_fee_usd: dec!(0.40),
            eta_seconds: 12,
            is_live_quote: true,
        },
        BridgeRouteCandidate {
            provider: "LI.FI".into(),
            source_chain_id: 8453,
            source_chain_name: "Base".into(),
            source_token_symbol: "USDC".into(),
            amount_in_human: dec!(106.50),
            amount_in_usd: dec!(106.50),
            expected_usdc_out: dec!(105.80),
            total_fee_usd: dec!(0.70),
            eta_seconds: 45,
            is_live_quote: true,
        },
    ]);
    assert_eq!(routes.len(), 2);
    assert_eq!(routes[0].provider, "Relay");
    assert!(routes[0].badges.contains(&"fastest".to_string()));
    assert!(routes[0].badges.contains(&"best_value".to_string()));
}
