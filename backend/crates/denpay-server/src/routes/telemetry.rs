use std::convert::Infallible;
use std::time::Duration;

use axum::{
    Json, Router,
    extract::State,
    http::{HeaderMap, StatusCode},
    response::sse::{Event, KeepAlive, Sse},
    routing::{get, post},
};
use futures_util::stream::Stream;
use rust_decimal::Decimal;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use tokio_stream::{StreamExt, wrappers::BroadcastStream};

use crate::error::AppError;
use crate::security::verify_secret_header;
use crate::services::solana::SOL_WRAPPED_MINT;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/healthz", get(healthz))
        .route("/readyz", get(readyz))
        .route("/api/config/public", get(public_config))
        .route("/api/telemetry/summary", get(telemetry_summary))
        .route("/api/telemetry/ledger", get(telemetry_ledger))
        .route("/api/telemetry/stream", get(telemetry_sse))
        .route("/api/token/utility", get(token_utility))
        .route("/api/admin/card-issuance", post(admin_toggle_card_issuance))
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
        "env": state.config.app_env,
        "database": "connected",
        "vibed_mode": state.config.vibed_mode,
        "solana_mainnet_slot": sol_slot.map(|s| s.0),
        "solana_rpc_source": sol_slot.map(|s| s.1),
        "card_issuance_paused": state.is_card_issuance_paused()
    })))
}

async fn public_config(State(state): State<AppState>) -> Json<Value> {
    Json(json!({
        "brand": "DenPay",
        "tagline": "Spend your profits. Keep your principal.",
        "swap_verification": std::env::var("DENPAY_SWAP_PROGRAMS").is_ok_and(|s|s.split(',').any(|v|!v.trim().is_empty())),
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

    let (vibed_bal, slot_res, sol_intel) = tokio::join!(
        state.vibed.get_balance(),
        state.solana.get_slot(),
        state.terminal_intel.analyze_token_risk(SOL_WRAPPED_MINT)
    );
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
        "sol_market_risk": sol_intel.ok(),
        "counts": {
            "virtual_cards": total_cards,
            "cross_chain_intents": total_intents,
            "risk_actions": total_risk_actions
        },
        "recent_webhooks": webhook_list,
        "reconciliation_snapshots": recon_list
    })))
}

async fn telemetry_ledger(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, AppError> {
    let secret = state.config.admin_api_secret.expose();
    if matches!(secret, "" | "change-me")
        || !verify_secret_header(
            secret,
            headers
                .get("X-Admin-Secret")
                .and_then(|v| v.to_str().ok())
                .unwrap_or(""),
        )
    {
        return Err(AppError::Forbidden("Admin only".into()));
    }
    let (ledger, meta) = state.vibed.get_ledger(50).await?;
    let (cards_raw, _) = state
        .vibed
        .list_cards(None)
        .await
        .unwrap_or((json!({"data":[]}), meta.clone()));
    Ok(Json(json!({
        "ledger": ledger,
        "vibed_cards_count": cards_raw.get("data").and_then(|d| d.as_array()).map(|a| a.len()).unwrap_or(0),
        "meta": meta
    })))
}

async fn token_utility(State(state): State<AppState>) -> Json<Value> {
    let mint = if state.config.denpay_token_mint.is_empty() {
        "3maK8amcCxaCg21BBdMyJeBjcUcWcLDzMNmAG8nupump".to_string()
    } else {
        state.config.denpay_token_mint.clone()
    };
    let live_token = state.terminal_intel.get_token_price(&mint).await;

    Json(json!({
        "token_mint": mint,
        "is_custom_denpay_mint": !state.config.denpay_token_mint.is_empty(),
        "live_market": live_token.map(|(sym, price, ch)| json!({
            "symbol": sym,
            "price_usd": price,
            "change_24h_pct": ch
        })),
        "protocol_economics": {
            "terminal_partner_fee_pct": 0.5,
            "terminal_total_fee_pct": 0.7,
            "card_topup_partner_fee_range_pct": "0% – 3%",
            "revenue_model": "Dual sustainable fee stream: every Solana swap on DenPay Terminal + every virtual card top-up accrues partner revenue directly on-chain."
        },
        "tiers": [
            {
                "id": "public",
                "name": "Public Tier",
                "min_tokens": 0,
                "perks": ["1 Virtual Card Vault", "Live DenPay Trading Terminal", "Multi-Solver Cross-Chain Quotes (Relay, LI.FI, deBridge)", "Autonomous Crash Shield (-15% default)"]
            },
            {
                "id": "holder",
                "name": "Holder Tier",
                "min_tokens": 1000,
                "perks": ["Custom Spend-to-DCA target token", "Custom Drawdown & Buffer rules", "Priority Cross-Chain route optimization", "Telegram Instant Command Center"]
            },
            {
                "id": "vault_pro",
                "name": "Vault Pro Tier",
                "min_tokens": 100000,
                "perks": ["Multi-Card Vault Segregation (Daily / SaaS / Travel)", "Zero-delay Alpha Harvest routing", "Partner fee rebate tier", "Early access to Phase 2 Anchor DeFi Self-Repaying Vaults"]
            }
        ]
    }))
}

#[derive(Deserialize)]
struct AdminKillSwitchReq {
    paused: bool,
}

async fn admin_toggle_card_issuance(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<AdminKillSwitchReq>,
) -> Result<Json<Value>, AppError> {
    let provided = headers
        .get("X-Admin-Secret")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if matches!(state.config.admin_api_secret.expose(), "" | "change-me")
        || !verify_secret_header(state.config.admin_api_secret.expose(), provided)
    {
        return Err(AppError::Unauthorized("Invalid X-Admin-Secret".into()));
    }
    state.set_card_issuance_paused(req.paused);
    state.emit_telemetry(
        "admin",
        "Emergency Card Issuance Kill-Switch Updated",
        format!("card_issuance_paused set to {}", req.paused),
        if req.paused { "alert" } else { "ok" },
        None,
        Some(true),
    );
    Ok(Json(json!({ "card_issuance_paused": req.paused })))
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
