use axum::{
    Json, Router,
    extract::State,
    http::HeaderMap,
    routing::{get, post},
};
use axum_extra::extract::cookie::CookieJar;
use denpay_core::compute_exact_output_target;
use rust_decimal::Decimal;
use rust_decimal::prelude::FromPrimitive;
use rust_decimal_macros::dec;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use crate::error::AppError;
use crate::routes::auth::resolve_user;
use crate::services::bridge::{BridgeAggregator, BridgeQuoteParams};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/bridge/chains", get(list_chains))
        .route("/api/bridge/quote", post(get_bridge_quote))
        .route("/api/bridge/card-ramp", post(create_card_ramp))
        .route("/api/bridge/intents", get(list_intents))
}

async fn list_chains() -> Json<Value> {
    Json(json!({
        "chains": BridgeAggregator::supported_chains(),
        "destination": {
            "network": "Solana",
            "token": "USDC",
            "mint": crate::services::bridge::SOLANA_USDC_MINT
        }
    }))
}

#[derive(Deserialize)]
struct QuoteReq {
    source_chain_id: u64,
    amount_usd: f64,
    source_address: Option<String>,
    destination_solana_address: Option<String>,
}

async fn get_bridge_quote(
    State(state): State<AppState>,
    Json(req): Json<QuoteReq>,
) -> Result<Json<Value>, AppError> {
    if req.amount_usd < 5.0 || req.amount_usd > 100_000.0 {
        return Err(AppError::BadRequest("amount_usd must be between $5 and $100,000".into()));
    }
    let amt = Decimal::from_f64(req.amount_usd).unwrap_or(dec!(50));
    let src_addr = req
        .source_address
        .filter(|s| s.starts_with("0x") && s.len() == 42)
        .unwrap_or_else(|| "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045".to_string());
    let dst_addr = req
        .destination_solana_address
        .filter(|s| s.len() >= 32 && s.len() <= 48)
        .unwrap_or_else(|| "So11111111111111111111111111111111111111112".to_string());

    let routes = state
        .bridge
        .get_best_routes(&BridgeQuoteParams {
            source_chain_id: req.source_chain_id,
            amount_usd: amt,
            source_address: src_addr,
            destination_solana_address: dst_addr,
        })
        .await;

    let live_count = routes.iter().filter(|r| r.scored.is_live_quote).count();
    state.emit_telemetry(
        "bridge",
        "Cross-Chain Multi-Solver Quote",
        format!(
            "Queried Relay/LI.FI/deBridge for ${} from chain {} -> Solana USDC ({live_count} live quotes)",
            amt.round_dp(2),
            req.source_chain_id
        ),
        "ok",
        routes.first().map(|r| r.latency_ms),
        Some(live_count > 0),
    );

    Ok(Json(json!({
        "routes": routes,
        "live_solver_count": live_count
    })))
}

#[derive(Deserialize)]
struct CardRampReq {
    source_chain_id: u64,
    amount_usd: f64,
    purpose: Option<String>,    // "card" or "topup"
    card_id: Option<String>,
    card_type: Option<String>,  // "online" or "standard"
    source_address: Option<String>,
}

/// Combines Vibed POST /api/v1/payments (exact one-time Solana USDC address) +
/// Anti-Underpaid Buffer + Parallel Cross-Chain Quotes (Relay, LI.FI, deBridge).
async fn create_card_ramp(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Json(req): Json<CardRampReq>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    if req.amount_usd < 5.0 {
        return Err(AppError::BadRequest("Minimum card load is $5 (online) or $10 (standard)".into()));
    }

    let purpose = req.purpose.as_deref().unwrap_or(if req.card_id.is_some() { "topup" } else { "card" });
    let mut pay_body = json!({
        "type": purpose,
        "amount_usd": req.amount_usd,
        "client_ref": user.client_ref
    });
    if purpose == "topup" {
        if let Some(cid) = &req.card_id {
            pay_body["card_id"] = json!(cid);
        }
    } else {
        pay_body["card_type"] = json!(req.card_type.as_deref().unwrap_or("online"));
        pay_body["name"] = json!("DenPay Cross-Chain Virtual Card");
    }

    let idem = format!("ramp-{}-{}", user.id, Uuid::new_v4());
    let (pay_json, pay_meta) = state.vibed.create_payment(pay_body, &idem).await?;

    let vibed_pay_id = pay_json
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_string();
    let pay_amount = pay_json
        .get("pay_amount")
        .and_then(|v| v.as_f64())
        .and_then(Decimal::from_f64)
        .unwrap_or_else(|| Decimal::from_f64(req.amount_usd).unwrap_or(dec!(20)));
    let pay_address = pay_json
        .get("pay_address")
        .and_then(|v| v.as_str())
        .unwrap_or("So11111111111111111111111111111111111111112")
        .to_string();

    // Anti-underpaid exact output target (+0.35% safety buffer)
    let bridge_target = compute_exact_output_target(pay_amount, dec!(0.0035));

    let src_addr = req
        .source_address
        .filter(|s| s.starts_with("0x") && s.len() == 42)
        .unwrap_or_else(|| "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045".to_string());

    let routes = state
        .bridge
        .get_best_routes(&BridgeQuoteParams {
            source_chain_id: req.source_chain_id,
            amount_usd: bridge_target,
            source_address: src_addr,
            destination_solana_address: pay_address.clone(),
        })
        .await;

    // Persist payment order + intent
    let po_id = Uuid::new_v4();
    let amount_dec = Decimal::from_f64(req.amount_usd).unwrap_or(dec!(20));
    let price_usd = pay_json
        .get("price_usd")
        .and_then(|v| v.as_f64())
        .and_then(Decimal::from_f64)
        .unwrap_or(pay_amount);
    let fee_usd = pay_json
        .get("fee_usd")
        .and_then(|v| v.as_f64())
        .and_then(Decimal::from_f64)
        .unwrap_or(Decimal::ZERO);

    let _ = sqlx::query(
        "INSERT INTO payment_orders (id, user_id, vibed_payment_id, idempotency_key, livemode, purpose, vibed_card_id, amount_usd, price_usd, fee_usd, pay_amount_usdc, pay_address, checkout_url, solana_pay_url, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'waiting')",
    )
    .bind(po_id)
    .bind(user.id)
    .bind(&vibed_pay_id)
    .bind(&idem)
    .bind(state.vibed.is_livemode())
    .bind(purpose)
    .bind(&req.card_id)
    .bind(amount_dec)
    .bind(price_usd)
    .bind(fee_usd)
    .bind(pay_amount)
    .bind(&pay_address)
    .bind(pay_json.get("checkout_url").and_then(|v| v.as_str()))
    .bind(pay_json.get("solana_pay_url").and_then(|v| v.as_str()))
    .execute(&state.db)
    .await;

    if let Some(best) = routes.first() {
        let _ = sqlx::query(
            "INSERT INTO cross_chain_intents (user_id, provider, source_chain_id, source_chain_name, source_token, amount_in, expected_usdc_out, destination_address, payment_order_id, status, eta_seconds, total_fee_usd)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'quoted', $10, $11)",
        )
        .bind(user.id)
        .bind(&best.scored.provider)
        .bind(best.scored.source_chain_id as i64)
        .bind(&best.scored.source_chain_name)
        .bind(&best.scored.source_token_symbol)
        .bind(best.scored.amount_in_human.to_string())
        .bind(best.scored.expected_usdc_out)
        .bind(&pay_address)
        .bind(po_id)
        .bind(best.scored.eta_seconds as i32)
        .bind(best.scored.total_fee_usd)
        .execute(&state.db)
        .await;
    }

    state.emit_telemetry(
        "bridge",
        "Direct-to-Virtual-Card Cross-Chain Ramp Built",
        format!(
            "Target ${} USDC (+buffer -> ${}) into Vibed pay_address {} via {} routes",
            pay_amount,
            bridge_target,
            &pay_address[..pay_address.len().min(10)],
            routes.len()
        ),
        "ok",
        Some(pay_meta.latency_ms),
        Some(true),
    );

    Ok(Json(json!({
        "payment": pay_json,
        "exact_output_target_usdc": bridge_target,
        "anti_underpaid_buffer_pct": "0.35%",
        "routes": routes,
        "meta": pay_meta
    })))
}

async fn list_intents(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    let rows = sqlx::query(
        "SELECT id, provider, source_chain_id, source_chain_name, source_token, amount_in, expected_usdc_out, destination_address, status, eta_seconds, total_fee_usd, created_at
         FROM cross_chain_intents WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;

    let intents: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.get::<Uuid, _>("id"),
                "provider": r.get::<String, _>("provider"),
                "source_chain_id": r.get::<i64, _>("source_chain_id"),
                "source_chain_name": r.get::<String, _>("source_chain_name"),
                "source_token": r.get::<String, _>("source_token"),
                "amount_in": r.get::<String, _>("amount_in"),
                "expected_usdc_out": r.get::<Decimal, _>("expected_usdc_out"),
                "destination_address": r.get::<String, _>("destination_address"),
                "status": r.get::<String, _>("status"),
                "eta_seconds": r.get::<i32, _>("eta_seconds"),
                "total_fee_usd": r.get::<Decimal, _>("total_fee_usd"),
                "created_at": r.get::<chrono::DateTime<chrono::Utc>, _>("created_at")
            })
        })
        .collect();

    Ok(Json(json!({ "intents": intents })))
}
