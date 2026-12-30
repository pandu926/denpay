use std::convert::Infallible;
use std::time::Duration;

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    response::sse::{Event, KeepAlive, Sse},
    routing::get,
};
use futures_util::stream::Stream;
use rust_decimal::Decimal;
use serde_json::{Value, json};
use sqlx::Row;
use tokio_stream::{StreamExt, wrappers::BroadcastStream};

use crate::error::AppError;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/healthz", get(healthz))
        .route("/readyz", get(readyz))
        .route("/api/config/public", get(public_config))
        .route("/api/telemetry/summary", get(telemetry_summary))
        .route("/api/telemetry/stream", get(telemetry_sse))
}

async fn healthz() -> (StatusCode, Json<Value>) {
    (
        StatusCode::OK,
        Json(json!({ "status": "ok", "service": "denpay-server" })),
    )
}

async fn readyz(State(state): State<AppState>) -> Result<Json<Value>, AppError> {
    let db_ok = sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(&state.db)
        .await
        .is_ok();
    let sol_slot = state.solana.get_slot().await.ok();

    if !db_ok {
        return Err(AppError::Internal("Database unavailable".into()));
    }

    Ok(Json(json!({
        "status": "ready",
        "database": "connected",
        "vibed_mode": state.config.vibed_mode,
        "solana_mainnet_slot": sol_slot.map(|s| s.0),
        "solana_rpc_source": sol_slot.map(|s| s.1),
        "card_issuance_paused": state.is_card_issuance_paused()
    })))
}

/// Public frontend bootstrap configuration — NEVER includes any secret key!
async fn public_config(State(state): State<AppState>) -> Json<Value> {
    Json(json!({
        "brand": "DenPay",
        "tagline": "Never-Sell Cross-Chain Wealth & Virtual Card OS",
        "app_url": state.config.app_url,
        "vibed_mode": state.config.vibed_mode,
        "vibed_livemode": state.vibed.is_livemode(),
        "vibed_terminal_base_url": format!("{}/api/v1/terminal", state.config.vibed_base_url),
        "vibed_terminal_key": state.config.vibed_terminal_key,
        "vibed_hosted_terminal_url": state.config.vibed_hosted_terminal_url,
        "telegram_bot_username": state.config.telegram_bot_username,
        "denpay_token_mint": state.config.denpay_token_mint,
        "webhook_secret_configured": !state.config.vibed_webhook_secret.is_empty(),
        "card_issuance_paused": state.is_card_issuance_paused()
    }))
}

async fn telemetry_summary(State(state): State<AppState>) -> Result<Json<Value>, AppError> {
    let webhooks = sqlx::query(
        "SELECT event_id, source, event_type, signature_valid, process_status, received_at
         FROM webhook_events ORDER BY received_at DESC LIMIT 25",
    )
    .fetch_all(&state.db)
    .await?;

    let webhook_list: Vec<Value> = webhooks
        .into_iter()
        .map(|r| {
            json!({
                "event_id": r.get::<String, _>("event_id"),
                "source": r.get::<String, _>("source"),
                "event_type": r.get::<String, _>("event_type"),
                "signature_valid": r.get::<bool, _>("signature_valid"),
                "process_status": r.get::<String, _>("process_status"),
                "received_at": r.get::<chrono::DateTime<chrono::Utc>, _>("received_at")
            })
        })
        .collect();

    let recon = sqlx::query(
        "SELECT vibed_balance_usd, internal_credit_liability_usd, discrepancy_usd, livemode, low_balance_alert, checked_at
         FROM reconciliation_snapshots ORDER BY checked_at DESC LIMIT 10",
    )
    .fetch_all(&state.db)
    .await?;

    let recon_list: Vec<Value> = recon
        .into_iter()
        .map(|r| {
            json!({
                "vibed_balance_usd": r.get::<Decimal, _>("vibed_balance_usd"),
                "internal_credit_liability_usd": r.get::<Decimal, _>("internal_credit_liability_usd"),
                "discrepancy_usd": r.get::<Decimal, _>("discrepancy_usd"),
                "livemode": r.get::<bool, _>("livemode"),
                "low_balance_alert": r.get::<bool, _>("low_balance_alert"),
                "checked_at": r.get::<chrono::DateTime<chrono::Utc>, _>("checked_at")
            })
        })
        .collect();

    let (vibed_bal, slot_res) = tokio::join!(state.vibed.get_balance(), state.solana.get_slot());
    let total_cards: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM virtual_cards")
        .fetch_one(&state.db)
        .await
        .unwrap_or(0);
    let total_intents: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM cross_chain_intents")
        .fetch_one(&state.db)
        .await
        .unwrap_or(0);
    let total_risk_actions: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM risk_actions")
        .fetch_one(&state.db)
        .await
        .unwrap_or(0);

    Ok(Json(json!({
        "vibed_mode": state.config.vibed_mode,
        "vibed_api_balance": vibed_bal.ok().map(|(v, _)| v),
        "solana_mainnet": slot_res.ok().map(|(slot, src)| json!({ "slot": slot, "rpc": src })),
        "counts": {
            "virtual_cards": total_cards,
            "cross_chain_intents": total_intents,
            "risk_actions": total_risk_actions
        },
        "recent_webhooks": webhook_list,
        "reconciliation_snapshots": recon_list
    })))
}

async fn telemetry_sse(
    State(state): State<AppState>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let rx = state.telemetry_tx.subscribe();
    let stream = BroadcastStream::new(rx).filter_map(|res| match res {
        Ok(evt) => {
            let data = serde_json::to_string(&evt).unwrap_or_else(|_| "{}".to_string());
            Some(Ok(Event::default().event("telemetry").data(data)))
        }
        Err(_) => None,
    });

    Sse::new(stream).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(15))
            .text("keep-alive"),
    )
}
