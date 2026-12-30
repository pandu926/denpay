use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PrincipalShieldInput {
    pub portfolio_equity_usd: Decimal,
    pub principal_floor_usd: Decimal,
    pub safety_buffer_pct: Decimal,
    pub harvest_split_to_card_pct: Decimal,
    pub available_card_usdc: Decimal,
    pub volatility_pct: Decimal,
    pub holder_concentration_penalty: Decimal,
    pub drawdown_pct: Decimal,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PrincipalShieldResult {
    pub protected_threshold_usd: Decimal,
    pub harvestable_alpha_usd: Decimal,
    pub recommended_card_harvest_usd: Decimal,
    pub retained_in_vault_usd: Decimal,
    pub volatility_haircut_pct: Decimal,
    pub safe_spend_ceiling_usd: Decimal,
    pub principal_intact: bool,
    pub principal_surplus_pct: Decimal,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct HarvestAllocation {
    pub gross_profit_usd: Decimal,
    pub allocated_to_card_usd: Decimal,
    pub retained_principal_usd: Decimal,
    pub meets_card_min_topup: bool,
}

/// Core Never-Sell Principal Shield formula.
/// Invariant: If portfolio_equity_usd <= protected_threshold_usd,
/// harvestable_alpha_usd is strictly 0.00 — principal is NEVER liquidated.
pub fn compute_principal_shield(input: &PrincipalShieldInput) -> PrincipalShieldResult {
    let zero = Decimal::ZERO;
    let one = Decimal::ONE;

    let equity = input.portfolio_equity_usd.max(zero);
    let floor = input.principal_floor_usd.max(zero);
    let buffer = input.safety_buffer_pct.clamp(zero, dec!(0.50));
    let split = input.harvest_split_to_card_pct.clamp(zero, one);
    let card_bal = input.available_card_usdc.max(zero);

    let protected_threshold = (floor * (one + buffer)).round_dp(2);
    let harvestable_alpha = (equity - protected_threshold).max(zero).round_dp(2);
    let recommended_card_harvest = (harvestable_alpha * split).round_dp(2);
    let retained_in_vault = (harvestable_alpha - recommended_card_harvest)
        .max(zero)
        .round_dp(2);

    // Volatility haircut: base 45% of annualized/scaled volatility + holder penalty, clamped [5%, 60%]
    let raw_haircut = (input.volatility_pct.max(zero) * dec!(0.45))
        + input.holder_concentration_penalty.clamp(zero, dec!(0.20));
    let vol_haircut = raw_haircut.clamp(dec!(0.05), dec!(0.60)).round_dp(4);

    // Drawdown penalty scales linearly from 0% to 100% as drawdown reaches 20%
    let drawdown = input.drawdown_pct.max(zero);
    let drawdown_penalty = (drawdown / dec!(0.20)).clamp(zero, one);

    let spendable_from_card = card_bal * (one - (drawdown_penalty * dec!(0.50)));
    let spendable_from_alpha = recommended_card_harvest * (one - vol_haircut);
    let safe_spend_ceiling = (spendable_from_card + spendable_from_alpha)
        .max(zero)
        .round_dp(2);

    let principal_intact = equity >= floor;
    let principal_surplus_pct = if floor > zero {
        ((equity - floor) / floor).round_dp(4)
    } else {
        zero
    };

    PrincipalShieldResult {
        protected_threshold_usd: protected_threshold,
        harvestable_alpha_usd: harvestable_alpha,
        recommended_card_harvest_usd: recommended_card_harvest,
        retained_in_vault_usd: retained_in_vault,
        volatility_haircut_pct: vol_haircut,
        safe_spend_ceiling_usd: safe_spend_ceiling,
        principal_intact,
        principal_surplus_pct,
    }
}

/// Splits a realized trading profit between the Never-Sell vault and the Vibed virtual card.
/// Vibed standard card top-up minimum is $9.00 (first top-up $10.00; online card $5.00).
pub fn compute_harvest_allocation(
    gross_profit_usd: Decimal,
    split_to_card_pct: Decimal,
    min_topup_usd: Decimal,
) -> HarvestAllocation {
    let zero = Decimal::ZERO;
    let gross = gross_profit_usd.max(zero).round_dp(2);
    let split = split_to_card_pct.clamp(zero, Decimal::ONE);
    let to_card = (gross * split).round_dp(2);
    let retained = (gross - to_card).max(zero).round_dp(2);

    HarvestAllocation {
        gross_profit_usd: gross,
        allocated_to_card_usd: to_card,
        retained_principal_usd: retained,
        meets_card_min_topup: to_card >= min_topup_usd.max(zero),
    }
}
