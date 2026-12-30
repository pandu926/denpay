use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DcaConfig {
    pub roundup_enabled: bool,
    pub cashback_pct: Decimal,
    pub min_execution_usd: Decimal,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DcaAccumulationResult {
    pub purchase_usd: Decimal,
    pub roundup_usd: Decimal,
    pub cashback_usd: Decimal,
    pub total_added_usd: Decimal,
    pub new_accumulated_usd: Decimal,
    pub ready_to_execute: bool,
    pub source_type: &'static str,
}

/// Computes Spend-to-DCA reverse flywheel accrual from an approved virtual card purchase.
/// Vibed Terminal /quote requires minimum $1.00 USDC buy, so min_execution_usd defaults to $1.00.
pub fn compute_spend_dca(
    purchase_amount_usd: Decimal,
    existing_accumulated_usd: Decimal,
    cfg: &DcaConfig,
) -> DcaAccumulationResult {
    let zero = Decimal::ZERO;
    let purchase = purchase_amount_usd.abs().round_dp(2);
    let existing = existing_accumulated_usd.max(zero).round_dp(2);

    let roundup = if cfg.roundup_enabled && purchase > zero {
        let ceil_val = purchase.ceil();
        let diff = (ceil_val - purchase).round_dp(2);
        if diff == zero { dec!(1.00) } else { diff }
    } else {
        zero
    };

    let cashback_rate = cfg.cashback_pct.clamp(zero, dec!(0.25));
    let cashback = (purchase * cashback_rate).round_dp(2);
    let total_added = (roundup + cashback).round_dp(2);
    let new_total = (existing + total_added).round_dp(2);
    let min_exec = cfg.min_execution_usd.max(dec!(1.00));

    let source_type = match (roundup > zero, cashback > zero) {
        (true, true) => "hybrid",
        (true, false) => "roundup",
        _ => "cashback",
    };

    DcaAccumulationResult {
        purchase_usd: purchase,
        roundup_usd: roundup,
        cashback_usd: cashback,
        total_added_usd: total_added,
        new_accumulated_usd: new_total,
        ready_to_execute: new_total >= min_exec,
        source_type,
    }
}
