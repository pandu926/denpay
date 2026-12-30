use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BridgeRouteCandidate {
    pub provider: String,
    pub source_chain_id: u64,
    pub source_chain_name: String,
    pub source_token_symbol: String,
    pub amount_in_human: Decimal,
    pub amount_in_usd: Decimal,
    pub expected_usdc_out: Decimal,
    pub total_fee_usd: Decimal,
    pub eta_seconds: u32,
    pub is_live_quote: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ScoredBridgeRoute {
    pub provider: String,
    pub source_chain_id: u64,
    pub source_chain_name: String,
    pub source_token_symbol: String,
    pub amount_in_human: Decimal,
    pub amount_in_usd: Decimal,
    pub expected_usdc_out: Decimal,
    pub total_fee_usd: Decimal,
    pub eta_seconds: u32,
    pub is_live_quote: bool,
    pub efficiency_score: Decimal,
    pub badges: Vec<String>,
}

/// Calculates target USDC amount to request from a cross-chain bridge so the destination
/// Vibed payment address NEVER suffers from `payment.underpaid` due to minor routing slippage.
/// Default anti-underpaid safety buffer: 0.35% (min $0.05).
pub fn compute_exact_output_target(vibed_pay_amount_usdc: Decimal, buffer_pct: Decimal) -> Decimal {
    let base = vibed_pay_amount_usdc.max(Decimal::ZERO);
    let pct = buffer_pct.clamp(Decimal::ZERO, dec!(0.05));
    let buffer = (base * pct).max(dec!(0.05));
    (base + buffer).round_dp(2)
}

/// Scores and ranks cross-chain routes balancing net USDC received (75%) and speed ETA (25%).
pub fn score_bridge_routes(candidates: &[BridgeRouteCandidate]) -> Vec<ScoredBridgeRoute> {
    if candidates.is_empty() {
        return Vec::new();
    }

    let max_out = candidates
        .iter()
        .map(|c| c.expected_usdc_out)
        .max()
        .unwrap_or(Decimal::ONE)
        .max(dec!(0.0001));
    let min_eta = candidates
        .iter()
        .map(|c| c.eta_seconds)
        .min()
        .unwrap_or(1)
        .max(1);

    let mut scored: Vec<ScoredBridgeRoute> = candidates
        .iter()
        .map(|c| {
            let out_ratio = (c.expected_usdc_out / max_out).clamp(Decimal::ZERO, Decimal::ONE);
            let eta_ratio = (Decimal::from(min_eta) / Decimal::from(c.eta_seconds.max(1)))
                .clamp(Decimal::ZERO, Decimal::ONE);
            let score = ((out_ratio * dec!(75)) + (eta_ratio * dec!(25))).round_dp(2);

            let mut badges = Vec::new();
            if c.expected_usdc_out == max_out {
                badges.push("best_value".to_string());
            }
            if c.eta_seconds == min_eta {
                badges.push("fastest".to_string());
            }
            if c.is_live_quote {
                badges.push("live_quote".to_string());
            }

            ScoredBridgeRoute {
                provider: c.provider.clone(),
                source_chain_id: c.source_chain_id,
                source_chain_name: c.source_chain_name.clone(),
                source_token_symbol: c.source_token_symbol.clone(),
                amount_in_human: c.amount_in_human,
                amount_in_usd: c.amount_in_usd,
                expected_usdc_out: c.expected_usdc_out,
                total_fee_usd: c.total_fee_usd,
                eta_seconds: c.eta_seconds,
                is_live_quote: c.is_live_quote,
                efficiency_score: score,
                badges,
            }
        })
        .collect();

    scored.sort_by(|a, b| b.efficiency_score.cmp(&a.efficiency_score));
    scored
}
