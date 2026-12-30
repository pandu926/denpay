pub mod bridge_math;
pub mod dca;
pub mod principal;
pub mod risk;

#[cfg(test)]
mod tests;

pub use bridge_math::{
    BridgeRouteCandidate, ScoredBridgeRoute, compute_exact_output_target, score_bridge_routes,
};
pub use dca::{DcaAccumulationResult, DcaConfig, compute_spend_dca};
pub use principal::{
    HarvestAllocation, PrincipalShieldInput, PrincipalShieldResult, compute_harvest_allocation,
    compute_principal_shield,
};
pub use risk::{
    CandleSample, RiskEvaluationInput, RiskEvaluationResult, RiskState,
    compute_holder_concentration_penalty, compute_realized_volatility_pct, evaluate_risk_state,
};
