use axum::{
    Json, Router,
    extract::State,
    http::HeaderMap,
    routing::{get, post, put},
};
use axum_extra::extract::cookie::CookieJar;
use denpay_core::{
    PrincipalShieldInput, RiskEvaluationInput, RiskState, compute_harvest_allocation,
    compute_principal_shield, evaluate_risk_state,
};
use rust_decimal::Decimal;
use rust_decimal::prelude::FromPrimitive;
use rust_decimal_macros::dec;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use crate::error::AppError;
use crate::routes::auth::resolve_user;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/vault", get(get_vault))
        .route("/api/vault/config", put(update_vault_config))
        .route("/api/vault/simulate-crash", post(simulate_market_shock))
        .route("/api/vault/recover", post(confirm_recovery))
        .route("/api/vault/harvest", post(harvest_alpha_to_card))
        .route("/api/vault/dca", get(get_dca_queue))
        .route("/api/vault/dca/execute", post(mark_dca_executed))
}

async fn get_vault(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;

    sqlx::query("INSERT INTO vault_profiles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING")
        .bind(user.id)
        .execute(&state.db)
        .await?;

    let row = sqlx::query(
        "SELECT principal_floor_usd, safety_buffer_pct, max_drawdown_pct, harvest_split_to_card_pct,
                spend_dca_roundup_enabled, spend_dca_cashback_pct, dca_target_mint, dca_target_symbol,
                auto_freeze_enabled, risk_state, last_equity_usd, peak_equity_usd, last_safe_spend_usd, last_health_score
         FROM vault_profiles WHERE user_id = $1",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await?;

    let principal_floor: Decimal = row.get("principal_floor_usd");
    let safety_buffer: Decimal = row.get("safety_buffer_pct");
    let max_dd: Decimal = row.get("max_drawdown_pct");
    let harvest_split: Decimal = row.get("harvest_split_to_card_pct");
    let equity: Decimal = row.get("last_equity_usd");
    let peak: Decimal = row.get("peak_equity_usd");
    let risk_state_str: String = row.get("risk_state");

    let card_bal: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(balance_usd), 0) FROM virtual_cards WHERE user_id = $1 AND status = 'active'",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await
    .unwrap_or(Decimal::ZERO);

    let drawdown = if peak > Decimal::ZERO {
        ((peak - equity) / peak).max(Decimal::ZERO).round_dp(4)
    } else {
        Decimal::ZERO
    };

    let shield = compute_principal_shield(&PrincipalShieldInput {
        portfolio_equity_usd: equity,
        principal_floor_usd: principal_floor,
        safety_buffer_pct: safety_buffer,
        harvest_split_to_card_pct: harvest_split,
        available_card_usdc: card_bal,
        volatility_pct: dec!(0.18),
        holder_concentration_penalty: dec!(0.02),
        drawdown_pct: drawdown,
    });

    let dca_accrued: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(accrued_usd), 0) FROM dca_queue WHERE user_id = $1 AND status IN ('accumulating', 'ready')",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await
    .unwrap_or(Decimal::ZERO);

    let recovery_credit: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(amount_usd), 0) FROM user_credit_ledger WHERE user_id = $1",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await
    .unwrap_or(Decimal::ZERO);

    let risk_logs = sqlx::query(
        "SELECT id, action_type, previous_state, new_state, drawdown_pct, reason, vibed_api_called, created_at
         FROM risk_actions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 12",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;

    let logs_json: Vec<Value> = risk_logs
        .into_iter()
        .map(|r| {
            json!({
                "id": r.get::<Uuid, _>("id"),
                "action_type": r.get::<String, _>("action_type"),
                "previous_state": r.get::<String, _>("previous_state"),
                "new_state": r.get::<String, _>("new_state"),
                "drawdown_pct": r.get::<Decimal, _>("drawdown_pct"),
                "reason": r.get::<String, _>("reason"),
                "vibed_api_called": r.get::<bool, _>("vibed_api_called"),
                "created_at": r.get::<chrono::DateTime<chrono::Utc>, _>("created_at")
            })
        })
        .collect();

    Ok(Json(json!({
        "profile": {
            "principal_floor_usd": principal_floor,
            "safety_buffer_pct": safety_buffer,
            "max_drawdown_pct": max_dd,
            "harvest_split_to_card_pct": harvest_split,
            "spend_dca_roundup_enabled": row.get::<bool, _>("spend_dca_roundup_enabled"),
            "spend_dca_cashback_pct": row.get::<Decimal, _>("spend_dca_cashback_pct"),
            "dca_target_mint": row.get::<String, _>("dca_target_mint"),
            "dca_target_symbol": row.get::<String, _>("dca_target_symbol"),
            "auto_freeze_enabled": row.get::<bool, _>("auto_freeze_enabled"),
            "risk_state": risk_state_str,
            "portfolio_equity_usd": equity,
            "peak_equity_usd": peak,
            "health_score": row.get::<i32, _>("last_health_score"),
            "available_card_usdc": card_bal,
            "drawdown_pct": drawdown
        },
        "shield": shield,
        "dca_accumulated_usd": dca_accrued,
        "dca_ready_to_execute": dca_accrued >= dec!(1.00),
        "recovery_credit_usd": recovery_credit,
        "risk_actions": logs_json
    })))
}

#[derive(Deserialize)]
struct UpdateVaultConfigReq {
    principal_floor_usd: Option<f64>,
    safety_buffer_pct: Option<f64>,
    max_drawdown_pct: Option<f64>,
    harvest_split_to_card_pct: Option<f64>,
    spend_dca_roundup_enabled: Option<bool>,
    spend_dca_cashback_pct: Option<f64>,
    dca_target_mint: Option<String>,
    dca_target_symbol: Option<String>,
    auto_freeze_enabled: Option<bool>,
    portfolio_equity_usd: Option<f64>,
}

async fn update_vault_config(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Json(req): Json<UpdateVaultConfigReq>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;

    let to_dec = |v: Option<f64>| v.and_then(Decimal::from_f64);
    sqlx::query(
        "UPDATE vault_profiles SET
            principal_floor_usd = COALESCE($1, principal_floor_usd),
            safety_buffer_pct = COALESCE($2, safety_buffer_pct),
            max_drawdown_pct = COALESCE($3, max_drawdown_pct),
            harvest_split_to_card_pct = COALESCE($4, harvest_split_to_card_pct),
            spend_dca_roundup_enabled = COALESCE($5, spend_dca_roundup_enabled),
            spend_dca_cashback_pct = COALESCE($6, spend_dca_cashback_pct),
            dca_target_mint = COALESCE($7, dca_target_mint),
            dca_target_symbol = COALESCE($8, dca_target_symbol),
            auto_freeze_enabled = COALESCE($9, auto_freeze_enabled),
            last_equity_usd = COALESCE($10, last_equity_usd),
            peak_equity_usd = GREATEST(peak_equity_usd, COALESCE($10, last_equity_usd)),
            updated_at = NOW()
         WHERE user_id = $11",
    )
    .bind(to_dec(req.principal_floor_usd))
    .bind(to_dec(req.safety_buffer_pct))
    .bind(to_dec(req.max_drawdown_pct))
    .bind(to_dec(req.harvest_split_to_card_pct))
    .bind(req.spend_dca_roundup_enabled)
    .bind(to_dec(req.spend_dca_cashback_pct))
    .bind(req.dca_target_mint)
    .bind(req.dca_target_symbol)
    .bind(req.auto_freeze_enabled)
    .bind(to_dec(req.portfolio_equity_usd))
    .bind(user.id)
    .execute(&state.db)
    .await?;

    get_vault(State(state), jar, headers).await
}

#[derive(Deserialize)]
struct MarketShockReq {
    /// Negative percentage for crash (e.g. -0.25 for -25%), positive for rally (e.g. 0.30 for +30%)
    shock_pct: f64,
    scenario_name: Option<String>,
}

async fn simulate_market_shock(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Json(req): Json<MarketShockReq>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    let shock = Decimal::from_f64(req.shock_pct.clamp(-0.75, 1.50)).unwrap_or(dec!(-0.25));

    let row = sqlx::query(
        "SELECT principal_floor_usd, max_drawdown_pct, auto_freeze_enabled, risk_state, last_equity_usd, peak_equity_usd
         FROM vault_profiles WHERE user_id = $1",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await?;

    let floor: Decimal = row.get("principal_floor_usd");
    let max_dd: Decimal = row.get("max_drawdown_pct");
    let auto_freeze: bool = row.get("auto_freeze_enabled");
    let curr_state = RiskState::parse(&row.get::<String, _>("risk_state"));
    let peak: Decimal = row.get("peak_equity_usd");
    let base_eq = peak.max(dec!(1220.00));

    let new_equity = (base_eq * (Decimal::ONE + shock)).max(dec!(50.00)).round_dp(2);
    let new_peak = peak.max(new_equity);

    let eval = evaluate_risk_state(&RiskEvaluationInput {
        current_state: curr_state,
        peak_equity_usd: new_peak,
        current_equity_usd: new_equity,
        principal_floor_usd: floor,
        max_drawdown_pct: max_dd,
        one_hour_change_pct: shock,
        realized_volatility_pct: shock.abs().max(dec!(0.15)),
        auto_freeze_enabled: auto_freeze,
        user_confirmed_recovery: false,
    });

    sqlx::query(
        "UPDATE vault_profiles SET risk_state = $1, last_equity_usd = $2, peak_equity_usd = $3, last_health_score = $4, updated_at = NOW() WHERE user_id = $5",
    )
    .bind(eval.new_state.as_str())
    .bind(new_equity)
    .bind(new_peak)
    .bind(eval.health_score)
    .bind(user.id)
    .execute(&state.db)
    .await?;

    // If circuit breaker triggered, freeze ALL active virtual cards via real Vibed API!
    let mut frozen_cards = Vec::new();
    let mut vibed_called = false;
    if eval.should_freeze_cards {
        let cards = sqlx::query(
            "SELECT id, vibed_card_id FROM virtual_cards WHERE user_id = $1 AND status = 'active' AND frozen = FALSE",
        )
        .bind(user.id)
        .fetch_all(&state.db)
        .await?;

        for c in cards {
            let cid: Uuid = c.get("id");
            let vcid: String = c.get("vibed_card_id");
            let idem = format!("risk-freeze-{cid}-{}", chrono::Utc::now().timestamp());
            if let Ok((_, meta)) = state.vibed.freeze_card(&vcid, &idem).await {
                vibed_called = true;
                let _ = sqlx::query(
                    "UPDATE virtual_cards SET frozen = TRUE, frozen_by_risk_engine = TRUE, status = 'frozen', updated_at = NOW() WHERE id = $1",
                )
                .bind(cid)
                .execute(&state.db)
                .await;
                frozen_cards.push(vcid.clone());

                state.emit_telemetry(
                    "risk_engine",
                    "Circuit Breaker Auto-Freeze Executed",
                    format!("Vibed POST /cards/{vcid}/freeze ({}ms) — {}", meta.latency_ms, eval.reason),
                    "alert",
                    Some(meta.latency_ms),
                    Some(true),
                );
            }
        }

        // Notify user via Telegram if linked
        if let Ok(Some(chat_id)) = sqlx::query_scalar::<_, i64>(
            "SELECT telegram_chat_id FROM telegram_links WHERE user_id = $1 AND notifications_enabled = TRUE LIMIT 1",
        )
        .bind(user.id)
        .fetch_optional(&state.db)
        .await
        {
            let _ = state
                .telegram
                .send_message(
                    chat_id,
                    &format!(
                        "🛑 <b>DenPay Circuit Breaker Triggered</b>\n{}\nNew Equity: <b>${new_equity}</b> · Health Score: <b>{}/100</b>\nAuto-frozen virtual cards: <b>{}</b>",
                        eval.reason,
                        eval.health_score,
                        frozen_cards.len()
                    ),
                    Some(json!({
                        "inline_keyboard": [[
                            { "text": "🔓 Confirm Recovery & Unfreeze", "callback_data": "risk_recover" }
                        ]]
                    })),
                )
                .await;
        }
    }

    let scenario = req
        .scenario_name
        .unwrap_or_else(|| format!("Market shock ({:.1}%)", shock * dec!(100)));

    sqlx::query(
        "INSERT INTO risk_actions (user_id, action_type, previous_state, new_state, drawdown_pct, volatility_pct, reason, vibed_api_called)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
    )
    .bind(user.id)
    .bind(if eval.should_freeze_cards { "auto_freeze" } else { "shock_evaluation" })
    .bind(eval.previous_state.as_str())
    .bind(eval.new_state.as_str())
    .bind(eval.drawdown_pct)
    .bind(shock.abs())
    .bind(format!("{scenario}: {}", eval.reason))
    .bind(vibed_called)
    .execute(&state.db)
    .await?;

    Ok(Json(json!({
        "evaluation": eval,
        "new_equity_usd": new_equity,
        "frozen_vibed_cards": frozen_cards,
        "vibed_api_called": vibed_called
    })))
}

async fn confirm_recovery(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;

    let row = sqlx::query(
        "SELECT principal_floor_usd, max_drawdown_pct, risk_state, peak_equity_usd FROM vault_profiles WHERE user_id = $1",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await?;

    let peak: Decimal = row.get("peak_equity_usd");
    let floor: Decimal = row.get("principal_floor_usd");
    let max_dd: Decimal = row.get("max_drawdown_pct");
    let restored_eq = peak.max(floor * dec!(1.18)).round_dp(2);

    let eval = evaluate_risk_state(&RiskEvaluationInput {
        current_state: RiskState::RecoveryCooldown,
        peak_equity_usd: restored_eq,
        current_equity_usd: restored_eq,
        principal_floor_usd: floor,
        max_drawdown_pct: max_dd,
        one_hour_change_pct: dec!(0.02),
        realized_volatility_pct: dec!(0.12),
        auto_freeze_enabled: true,
        user_confirmed_recovery: true,
    });

    sqlx::query(
        "UPDATE vault_profiles SET risk_state = 'healthy', last_equity_usd = $1, last_health_score = $2, updated_at = NOW() WHERE user_id = $3",
    )
    .bind(restored_eq)
    .bind(eval.health_score)
    .bind(user.id)
    .execute(&state.db)
    .await?;

    let frozen_cards = sqlx::query(
        "SELECT id, vibed_card_id FROM virtual_cards WHERE user_id = $1 AND frozen = TRUE",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;

    let mut unfrozen = Vec::new();
    for c in frozen_cards {
        let cid: Uuid = c.get("id");
        let vcid: String = c.get("vibed_card_id");
        let idem = format!("risk-unfreeze-{cid}-{}", chrono::Utc::now().timestamp());
        if let Ok((_, meta)) = state.vibed.unfreeze_card(&vcid, &idem).await {
            let _ = sqlx::query(
                "UPDATE virtual_cards SET frozen = FALSE, frozen_by_risk_engine = FALSE, status = 'active', updated_at = NOW() WHERE id = $1",
            )
            .bind(cid)
            .execute(&state.db)
            .await;
            unfrozen.push(vcid.clone());

            state.emit_telemetry(
                "risk_engine",
                "Virtual Card Unfrozen After Recovery",
                format!("Vibed POST /cards/{vcid}/unfreeze ({}ms)", meta.latency_ms),
                "ok",
                Some(meta.latency_ms),
                Some(true),
            );
        }
    }

    sqlx::query(
        "INSERT INTO risk_actions (user_id, action_type, previous_state, new_state, drawdown_pct, reason, vibed_api_called)
         VALUES ($1, 'recovery_unfreeze', 'circuit_open', 'healthy', 0, 'Operator confirmed recovery — circuit closed & cards unfrozen', $2)",
    )
    .bind(user.id)
    .bind(!unfrozen.is_empty())
    .execute(&state.db)
    .await?;

    Ok(Json(json!({
        "evaluation": eval,
        "restored_equity_usd": restored_eq,
        "unfrozen_vibed_cards": unfrozen
    })))
}

#[derive(Deserialize)]
struct HarvestReq {
    source_mint: String,
    source_symbol: String,
    gross_profit_usd: f64,
    split_to_card_pct: Option<f64>,
    vibed_card_id: Option<String>,
    solana_swap_signature: Option<String>,
}

async fn harvest_alpha_to_card(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Json(req): Json<HarvestReq>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    let gross = Decimal::from_f64(req.gross_profit_usd)
        .ok_or_else(|| AppError::BadRequest("Invalid gross_profit_usd".into()))?;
    let split = Decimal::from_f64(req.split_to_card_pct.unwrap_or(0.35)).unwrap_or(dec!(0.35));

    let alloc = compute_harvest_allocation(gross, split, dec!(9.00));
    if !alloc.meets_card_min_topup {
        return Err(AppError::BadRequest(format!(
            "Card harvest share (${}) is below Vibed's $9.00 top-up minimum. Increase profit or split percentage.",
            alloc.allocated_to_card_usd
        )));
    }

    // If user owns a virtual card, create a Vibed payment order for topup; else create a new online card payment!
    let target_card_id = if let Some(cid) = req.vibed_card_id {
        let owns: Option<String> = sqlx::query_scalar(
            "SELECT vibed_card_id FROM virtual_cards WHERE user_id = $1 AND vibed_card_id = $2",
        )
        .bind(user.id)
        .bind(&cid)
        .fetch_optional(&state.db)
        .await?;
        owns
    } else {
        sqlx::query_scalar(
            "SELECT vibed_card_id FROM virtual_cards WHERE user_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1",
        )
        .bind(user.id)
        .fetch_optional(&state.db)
        .await?
    };

    let amount_f = alloc
        .allocated_to_card_usd
        .to_string()
        .parse::<f64>()
        .unwrap_or(10.0);
    let idem = format!("harvest-{}-{}", user.id, Uuid::new_v4());

    let (pay_body, purpose) = if let Some(vcid) = &target_card_id {
        (
            json!({
                "type": "topup",
                "card_id": vcid,
                "amount_usd": amount_f,
                "client_ref": user.client_ref
            }),
            "topup",
        )
    } else {
        (
            json!({
                "type": "card",
                "card_type": "online",
                "amount_usd": amount_f.max(10.0),
                "name": "DenPay Alpha Virtual Card",
                "client_ref": user.client_ref
            }),
            "card",
        )
    };

    let (pay_json, meta) = state.vibed.create_payment(pay_body, &idem).await?;
    let vibed_pay_id = pay_json
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_string();
    let pay_amount = pay_json
        .get("pay_amount")
        .and_then(|v| v.as_f64())
        .and_then(Decimal::from_f64)
        .unwrap_or(alloc.allocated_to_card_usd);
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
    let pay_addr = pay_json
        .get("pay_address")
        .and_then(|v| v.as_str())
        .unwrap_or_default();
    let checkout_url = pay_json.get("checkout_url").and_then(|v| v.as_str());
    let solana_pay_url = pay_json.get("solana_pay_url").and_then(|v| v.as_str());

    let po_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO payment_orders (id, user_id, vibed_payment_id, idempotency_key, livemode, purpose, vibed_card_id, amount_usd, price_usd, fee_usd, pay_amount_usdc, pay_address, checkout_url, solana_pay_url, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'waiting')",
    )
    .bind(po_id)
    .bind(user.id)
    .bind(&vibed_pay_id)
    .bind(&idem)
    .bind(state.vibed.is_livemode())
    .bind(purpose)
    .bind(&target_card_id)
    .bind(alloc.allocated_to_card_usd)
    .bind(price_usd)
    .bind(fee_usd)
    .bind(pay_amount)
    .bind(pay_addr)
    .bind(checkout_url)
    .bind(solana_pay_url)
    .execute(&state.db)
    .await?;

    sqlx::query(
        "INSERT INTO harvest_events (user_id, source_mint, source_symbol, gross_profit_usd, retained_principal_usd, allocated_to_card_usd, solana_swap_signature, payment_order_id, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'payment_created')",
    )
    .bind(user.id)
    .bind(&req.source_mint)
    .bind(&req.source_symbol)
    .bind(alloc.gross_profit_usd)
    .bind(alloc.retained_principal_usd)
    .bind(alloc.allocated_to_card_usd)
    .bind(&req.solana_swap_signature)
    .bind(po_id)
    .execute(&state.db)
    .await?;

    state.emit_telemetry(
        "harvester",
        "Alpha Harvested → Vibed Virtual Card Checkout",
        format!(
            "${} profit from {} split: ${} retained in Principal Vault, ${} routed to Vibed payment {}",
            alloc.gross_profit_usd, req.source_symbol, alloc.retained_principal_usd, alloc.allocated_to_card_usd, vibed_pay_id
        ),
        "ok",
        Some(meta.latency_ms),
        Some(true),
    );

    Ok(Json(json!({
        "allocation": alloc,
        "payment": pay_json,
        "meta": meta
    })))
}

async fn get_dca_queue(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    let rows = sqlx::query(
        "SELECT id, target_mint, target_symbol, accrued_usd, source_type, status, execution_signature, created_at
         FROM dca_queue WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;

    let mut pending_total = Decimal::ZERO;
    let items: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let st: String = r.get("status");
            let amt: Decimal = r.get("accrued_usd");
            if st != "executed" {
                pending_total += amt;
            }
            json!({
                "id": r.get::<Uuid, _>("id"),
                "target_mint": r.get::<String, _>("target_mint"),
                "target_symbol": r.get::<String, _>("target_symbol"),
                "accrued_usd": amt,
                "source_type": r.get::<String, _>("source_type"),
                "status": st,
                "execution_signature": r.get::<Option<String>, _>("execution_signature"),
                "created_at": r.get::<chrono::DateTime<chrono::Utc>, _>("created_at")
            })
        })
        .collect();

    Ok(Json(json!({
        "pending_total_usd": pending_total.round_dp(2),
        "ready_to_execute": pending_total >= dec!(1.00),
        "items": items
    })))
}

#[derive(Deserialize)]
struct ExecuteDcaReq {
    signature: Option<String>,
}

async fn mark_dca_executed(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Json(req): Json<ExecuteDcaReq>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    let sig = req
        .signature
        .unwrap_or_else(|| format!("sim_dca_{}", &Uuid::new_v4().to_string()[..12]));

    let updated = sqlx::query(
        "UPDATE dca_queue SET status = 'executed', execution_signature = $1, executed_at = NOW()
         WHERE user_id = $2 AND status IN ('accumulating', 'ready')",
    )
    .bind(&sig)
    .bind(user.id)
    .execute(&state.db)
    .await?;

    state.emit_telemetry(
        "dca_flywheel",
        "Spend-to-DCA Batch Executed",
        format!("Settled {} accrued round-up entries (tx: {sig})", updated.rows_affected()),
        "ok",
        None,
        Some(true),
    );

    Ok(Json(json!({
        "executed_rows": updated.rows_affected(),
        "signature": sig
    })))
}
