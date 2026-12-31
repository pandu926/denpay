use axum::{
    Json, Router,
    extract::State,
    http::HeaderMap,
    routing::{get, post, put},
};
use axum_extra::extract::cookie::CookieJar;
use denpay_core::{
    PrincipalShieldInput, RiskEvaluationInput, RiskState, compute_principal_shield,
    evaluate_risk_state,
};
use rust_decimal::Decimal;
use rust_decimal::prelude::FromPrimitive;
use rust_decimal_macros::dec;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use std::str::FromStr;
use uuid::Uuid;

use crate::error::AppError;
use crate::routes::auth::resolve_user;
use crate::services::solana::{SOL_WRAPPED_MINT, SOLANA_USDC_MINT};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/vault", get(get_vault))
        .route("/api/vault/config", put(update_vault_config))
        .route("/api/vault/sync-wallet", post(sync_wallet_portfolio))
        .route("/api/vault/simulate-crash", post(simulate_market_shock))
        .route("/api/vault/recover", post(confirm_recovery))
        .route("/api/vault/swaps", post(record_swap))
        .route("/api/vault/harvest", post(harvest_alpha_to_card))
        .route("/api/vault/dca", get(get_dca_queue))
        .route("/api/vault/dca/execute", post(mark_dca_executed))
}

fn build_yield_projections(principal_usd: Decimal) -> Value {
    let monthly = |apy: Decimal| -> Decimal { (principal_usd * apy / dec!(12)).round_dp(2) };
    let daily = |apy: Decimal| -> Decimal { (principal_usd * apy / dec!(365)).round_dp(2) };
    json!([
        {
            "strategy": "JitoSOL Liquid Staking",
            "apy_pct": 7.5,
            "monthly_card_spend_usd": monthly(dec!(0.075)),
            "daily_card_spend_usd": daily(dec!(0.075)),
            "risk_tier": "Conservative"
        },
        {
            "strategy": "Kamino USDC Multiply",
            "apy_pct": 10.5,
            "monthly_card_spend_usd": monthly(dec!(0.105)),
            "daily_card_spend_usd": daily(dec!(0.105)),
            "risk_tier": "Balanced"
        },
        {
            "strategy": "Drift Delta-Neutral Perp Vault",
            "apy_pct": 14.0,
            "monthly_card_spend_usd": monthly(dec!(0.14)),
            "daily_card_spend_usd": daily(dec!(0.14)),
            "risk_tier": "Active Alpha"
        }
    ])
}

async fn get_vault(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;

    sqlx::query(
        "INSERT INTO vault_profiles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING",
    )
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
    let equity: Decimal = if state.config.is_live_mode() {
        let wallet = user
            .wallet_address
            .as_deref()
            .ok_or_else(|| AppError::Unauthorized("Sign in to load balances".into()))?;
        state.solana.finalized_usdc(wallet, 0).await?
    } else {
        row.get("last_equity_usd")
    };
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

    // Fetch live SOL OHLCV realized volatility from Vibed Terminal API!
    let live_market = state
        .terminal_intel
        .analyze_token_risk(SOL_WRAPPED_MINT)
        .await
        .ok();
    let live_vol = live_market
        .as_ref()
        .map(|m| m.realized_volatility_pct)
        .unwrap_or(dec!(0.15));
    let holder_pen = live_market
        .as_ref()
        .map(|m| m.holder_penalty_pct)
        .unwrap_or(Decimal::ZERO);

    let shield = compute_principal_shield(&PrincipalShieldInput {
        portfolio_equity_usd: equity,
        principal_floor_usd: principal_floor,
        safety_buffer_pct: safety_buffer,
        harvest_split_to_card_pct: harvest_split,
        available_card_usdc: card_bal,
        volatility_pct: live_vol,
        holder_concentration_penalty: holder_pen,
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
         FROM risk_actions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 15",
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
        "live_market_telemetry": live_market,
        "yield_projections": build_yield_projections(principal_floor.max(equity)),
        "dca_accumulated_usd": dca_accrued,
        "dca_ready_to_execute": dca_accrued >= dec!(1.00),
        "recovery_credit_usd": recovery_credit,
        "risk_actions": logs_json
    })))
}

#[derive(Deserialize)]
struct SyncWalletReq {
    wallet_address: String,
    apply_to_vault: Option<bool>,
}

/// Real On-Chain Portfolio Sync: reads SOL + ALL SPL tokens from Alchemy Solana Mainnet RPC,
/// prices them live via Vibed Terminal API, calculates REAL 1h OHLCV realized volatility &
/// top-10 holder concentration risk via denpay-core, and returns Never-Sell Safe-Spend metrics!
async fn sync_wallet_portfolio(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Json(req): Json<SyncWalletReq>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    let wallet = req.wallet_address.trim();
    if wallet.len() < 32 || wallet.len() > 48 {
        return Err(AppError::BadRequest("Invalid Solana wallet address".into()));
    }

    let snap = state
        .solana
        .get_wallet_snapshot(wallet)
        .await
        .map_err(AppError::Internal)?;

    let sol_price = state.terminal_intel.get_sol_price_usd().await;
    let sol_usd = (snap.sol_balance * sol_price).round_dp(2);

    let mut priced_assets = vec![json!({
        "symbol": "SOL",
        "mint": SOL_WRAPPED_MINT,
        "balance": snap.sol_balance,
        "price_usd": sol_price,
        "value_usd": sol_usd
    })];

    let mut total_usd = sol_usd;
    let mut top_volatile_mint = SOL_WRAPPED_MINT.to_string();
    let mut top_volatile_val = sol_usd;

    // Price up to top 8 SPL holdings live from Vibed Terminal API
    for h in snap.spl_holdings.iter().take(8) {
        if h.mint == SOLANA_USDC_MINT {
            let val = h.ui_amount.round_dp(2);
            total_usd += val;
            priced_assets.push(json!({
                "symbol": "USDC",
                "mint": h.mint,
                "balance": h.ui_amount,
                "price_usd": dec!(1.00),
                "value_usd": val
            }));
            continue;
        }
        if let Some((sym, price, _)) = state.terminal_intel.get_token_price(&h.mint).await {
            let val = (h.ui_amount * price).round_dp(2);
            if val >= dec!(0.10) {
                total_usd += val;
                if val > top_volatile_val {
                    top_volatile_val = val;
                    top_volatile_mint = h.mint.clone();
                }
                priced_assets.push(json!({
                    "symbol": sym,
                    "mint": h.mint,
                    "balance": h.ui_amount,
                    "price_usd": price,
                    "value_usd": val
                }));
            }
        }
    }

    let risk_intel = state
        .terminal_intel
        .analyze_token_risk(&top_volatile_mint)
        .await
        .ok();

    let live_vol = risk_intel
        .as_ref()
        .map(|r| r.realized_volatility_pct)
        .unwrap_or(dec!(0.18));
    let holder_pen = risk_intel
        .as_ref()
        .map(|r| r.holder_penalty_pct)
        .unwrap_or(Decimal::ZERO);

    // Suggested Principal Floor = 80% of live on-chain equity (locks 80% as never-sell principal)
    let suggested_floor = (total_usd * dec!(0.80)).round_dp(2);
    let shield = compute_principal_shield(&PrincipalShieldInput {
        portfolio_equity_usd: total_usd,
        principal_floor_usd: suggested_floor,
        safety_buffer_pct: dec!(0.05),
        harvest_split_to_card_pct: dec!(0.35),
        available_card_usdc: Decimal::ZERO,
        volatility_pct: live_vol,
        holder_concentration_penalty: holder_pen,
        drawdown_pct: Decimal::ZERO,
    });

    if !state.config.is_live_mode()
        && req.apply_to_vault.unwrap_or(false)
        && total_usd > Decimal::ZERO
    {
        let _ = sqlx::query(
            "UPDATE vault_profiles SET principal_floor_usd = $1, last_equity_usd = $2, peak_equity_usd = $2, updated_at = NOW() WHERE user_id = $3",
        )
        .bind(suggested_floor)
        .bind(total_usd)
        .bind(user.id)
        .execute(&state.db)
        .await;
    }

    state.emit_telemetry(
        "solana_rpc",
        "On-Chain Wallet Principal Shield Synced",
        format!(
            "Wallet {}…{}: ${total_usd} across {} assets · Realized Vol {:.1}% (from {} OHLCV candles)",
            &wallet[..4],
            &wallet[wallet.len() - 4..],
            priced_assets.len(),
            live_vol * dec!(100),
            risk_intel.as_ref().map(|r| r.candle_count).unwrap_or(0)
        ),
        "ok",
        None,
        Some(true),
    );

    Ok(Json(json!({
        "wallet_address": wallet,
        "solana_slot": snap.slot,
        "rpc_source": snap.rpc_source,
        "holder_tier": snap.holder_tier,
        "total_equity_usd": total_usd.round_dp(2),
        "suggested_principal_floor_usd": suggested_floor,
        "assets": priced_assets,
        "risk_telemetry": risk_intel,
        "shield": shield,
        "yield_projections": build_yield_projections(total_usd.max(dec!(1000)))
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

    if (state.config.is_live_mode() && req.portfolio_equity_usd.is_some())
        || req
            .principal_floor_usd
            .is_some_and(|x| !(0.0..=1e12).contains(&x))
        || req
            .safety_buffer_pct
            .is_some_and(|x| !(0.0..=1.0).contains(&x))
        || req
            .harvest_split_to_card_pct
            .is_some_and(|x| !(0.0..=0.5).contains(&x))
        || req
            .max_drawdown_pct
            .is_some_and(|x| !(0.0..=1.0).contains(&x))
        || req
            .spend_dca_cashback_pct
            .is_some_and(|x| !(0.0..=1.0).contains(&x))
    {
        return Err(AppError::BadRequest(
            "Invalid reserve or allocation settings".into(),
        ));
    }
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

    state.emit_telemetry(
        "vault",
        "Principal Shield Rules Updated",
        "Saved custom Principal Floor, Drawdown Guard, Harvest Split & Spend-to-DCA policy",
        "ok",
        None,
        Some(true),
    );

    get_vault(State(state), jar, headers).await
}

#[derive(Deserialize)]
struct MarketShockReq {
    shock_pct: f64,
    scenario_name: Option<String>,
}

async fn simulate_market_shock(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Json(req): Json<MarketShockReq>,
) -> Result<Json<Value>, AppError> {
    if state.config.is_live_mode() {
        return Err(AppError::Forbidden("Simulation disabled".into()));
    }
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

    let new_equity = (base_eq * (Decimal::ONE + shock))
        .max(dec!(50.00))
        .round_dp(2);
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
                    format!(
                        "Vibed POST /cards/{vcid}/freeze ({}ms) — {}",
                        meta.latency_ms, eval.reason
                    ),
                    "alert",
                    Some(meta.latency_ms),
                    Some(true),
                );
            }
        }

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
                        "🛑 <b>DenPay Crash Shield Triggered</b>\n{}\nNew Equity: <b>${new_equity}</b> · Health Score: <b>{}/100</b>\nAuto-paused virtual cards: <b>{}</b>",
                        eval.reason,
                        eval.health_score,
                        frozen_cards.len()
                    ),
                    Some(json!({
                        "inline_keyboard": [[
                            { "text": "🔓 Confirm Market Stabilized & Resume", "callback_data": "risk_recover" }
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
    if state.config.is_live_mode() {
        return Err(AppError::Forbidden("Simulation disabled".into()));
    }
    let user = resolve_user(&state, &jar, &headers).await?;

    let row = sqlx::query(
        "SELECT principal_floor_usd, max_drawdown_pct, peak_equity_usd FROM vault_profiles WHERE user_id = $1",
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
                "Virtual Card Resumed After Recovery",
                format!("Vibed POST /cards/{vcid}/unfreeze ({}ms)", meta.latency_ms),
                "ok",
                Some(meta.latency_ms),
                Some(true),
            );
        }
    }

    sqlx::query(
        "INSERT INTO risk_actions (user_id, action_type, previous_state, new_state, drawdown_pct, reason, vibed_api_called)
         VALUES ($1, 'recovery_unfreeze', 'circuit_open', 'healthy', 0, 'Operator confirmed recovery — crash shield closed & virtual cards resumed', $2)",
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
struct RecordReq {
    mint: String,
    signature: String,
}
async fn record_swap(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Json(req): Json<RecordReq>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    let wallet = user
        .wallet_address
        .as_deref()
        .ok_or_else(|| AppError::Unauthorized("Sign in to record trades".into()))?;
    let fill = state
        .solana
        .finalized_fill(wallet, &req.mint, &req.signature)
        .await?;
    let mut db = state.db.begin().await?;
    sqlx::query("SELECT id FROM vault_profiles WHERE user_id=$1 FOR UPDATE")
        .bind(user.id)
        .fetch_one(&mut *db)
        .await?;
    if let Some(row)=sqlx::query("SELECT basis,realized,eligible,slot,usdc_delta FROM verified_swaps WHERE signature=$1 AND user_id=$2 AND mint=$3").bind(&req.signature).bind(user.id).bind(&req.mint).fetch_optional(&mut *db).await?{
 return Ok(Json(json!({"basis":row.get::<Decimal,_>("basis").abs(),"realized":row.get::<Decimal,_>("realized"),"eligible":row.get::<Decimal,_>("eligible"),"slot":row.get::<i64,_>("slot"),"usdc":row.get::<Decimal,_>("usdc_delta")})))
 }
    let result = crate::trades::book(&mut db, user.id, &req.mint, &req.signature, &fill).await?;
    db.commit().await?;
    Ok(Json(result))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct HarvestReq {
    signature: String,
    split_to_card_pct: Decimal,
}
async fn harvest_alpha_to_card(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Json(req): Json<HarvestReq>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    let wallet = user
        .wallet_address
        .as_deref()
        .ok_or_else(|| AppError::Unauthorized("Sign in to use verified profit".into()))?;
    let sig = &req.signature;
    let swap=sqlx::query("SELECT slot,mint,eligible FROM verified_swaps WHERE signature=$1 AND user_id=$2 AND usdc_delta>0").bind(sig).bind(user.id).fetch_optional(&state.db).await?.ok_or_else(||AppError::NotFound("Verified sale required".into()))?;
    let gross: Decimal = swap.get("eligible");
    let debt = if state.config.is_live_mode() {
        super::lending::debt_allowance(wallet).await?
    } else {
        Decimal::ZERO
    };
    let cash = state
        .solana
        .finalized_usdc(wallet, swap.get("slot"))
        .await?;
    let mut tx = state.db.begin().await?;
    let v = sqlx::query("SELECT * FROM vault_profiles WHERE user_id=$1 FOR UPDATE")
        .bind(user.id)
        .fetch_one(&mut *tx)
        .await?;
    if v.get::<String, _>("risk_state") != "healthy"
        || req.split_to_card_pct <= Decimal::ZERO
        || req.split_to_card_pct > dec!(0.5).min(v.get("harvest_split_to_card_pct"))
    {
        return Err(AppError::Conflict(
            "Check the risk state and card allocation rule".into(),
        ));
    }
    let pending:Decimal=sqlx::query_scalar("SELECT COALESCE(sum(coalesce(p.pay_amount_usdc,h.amount*1.10)),0) FROM harvest_reservations h LEFT JOIN payment_orders p ON p.id=h.payment_id WHERE h.user_id=$1 AND h.signature!=$2 AND (p.status IS NULL OR p.status IN ('waiting','paid','processing'))").bind(user.id).bind(sig).fetch_one(&mut *tx).await?;
    let floor: Decimal = v.get("principal_floor_usd");
    let buffer: Decimal = v.get("safety_buffer_pct");
    let excess = (cash - debt - floor * (Decimal::ONE + buffer) - pending).max(Decimal::ZERO);
    let net: Decimal =
        sqlx::query_scalar("SELECT COALESCE(sum(realized),0) FROM verified_swaps WHERE user_id=$1")
            .bind(user.id)
            .fetch_one(&mut *tx)
            .await?;
    let spent:Decimal=sqlx::query_scalar("SELECT COALESCE(sum(p.pay_amount_usdc),0) FROM harvest_reservations h JOIN payment_orders p ON p.id=h.payment_id WHERE h.user_id=$1 AND p.status='completed'").bind(user.id).fetch_one(&mut *tx).await?;
    let limit = gross
        .min(excess)
        .min((net - spent - pending).max(Decimal::ZERO));
    let amount = (limit * req.split_to_card_pct).trunc_with_scale(2);
    if amount < dec!(9) {
        return Err(AppError::Conflict(
            "Verified profit or USDC above your protected target is too low for a $9 top-up".into(),
        ));
    }
    let card:String=sqlx::query_scalar("SELECT vibed_card_id FROM virtual_cards WHERE user_id=$1 AND status='active' AND NOT frozen AND NOT activation_pending ORDER BY created_at DESC LIMIT 1").bind(user.id).fetch_optional(&mut *tx).await?.ok_or_else(||AppError::Conflict("An active virtual card is required".into()))?;
    let reservation=sqlx::query("INSERT INTO harvest_reservations(signature,user_id,amount,card_id) VALUES($1,$2,$3,$4) ON CONFLICT(signature) DO UPDATE SET signature=EXCLUDED.signature RETURNING amount,card_id,payment_id").bind(sig).bind(user.id).bind(amount).bind(&card).fetch_one(&mut *tx).await?;
    if reservation.get::<Option<Uuid>, _>("payment_id").is_some()
        || reservation.get::<Decimal, _>("amount") != amount
        || reservation.get::<String, _>("card_id") != card
    {
        return Err(AppError::Conflict(
            "This sale is already reserved. Check Payments.".into(),
        ));
    }
    tx.commit().await?;
    let idem = format!("harvest-{}", crate::security::sha256_hex(sig));
    let (pay,meta)=state.vibed.create_payment(json!({"type":"topup","card_id":card,"client_ref":user.client_ref,"amount_usd":serde_json::Number::from_str(&amount.to_string()).map_err(|_|AppError::BadRequest("Invalid amount".into()))?}),&idem).await?;
    let due = crate::settlement::amount(&pay["pay_amount"])?;
    if due < amount || due > limit || due > amount * dec!(1.10) {
        return Err(AppError::Conflict(
            "Checkout exceeds permitted amount including fees".into(),
        ));
    }
    let mut tx = state.db.begin().await?;
    let recorded: Option<Uuid> = sqlx::query_scalar(
        "SELECT payment_id FROM harvest_reservations WHERE signature=$1 FOR UPDATE",
    )
    .bind(sig)
    .fetch_one(&mut *tx)
    .await?;
    if recorded.is_some() {
        return Err(AppError::Conflict(
            "Payment already created. Check Payments.".into(),
        ));
    }
    let id:Uuid=sqlx::query_scalar("INSERT INTO payment_orders(user_id,vibed_payment_id,idempotency_key,livemode,purpose,vibed_card_id,amount_usd,price_usd,fee_usd,pay_amount_usdc,pay_address,checkout_url,solana_pay_url) VALUES($1,$2,$3,$4,'topup',$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id")
 .bind(user.id).bind(pay["id"].as_str()).bind(idem).bind(state.config.is_live_mode()).bind(&card).bind(amount).bind(crate::settlement::amount(&pay["price_usd"])?).bind(due-amount).bind(due).bind(pay["pay_address"].as_str()).bind(pay["checkout_url"].as_str()).bind(pay["solana_pay_url"].as_str()).fetch_one(&mut *tx).await?;
    sqlx::query("UPDATE harvest_reservations SET payment_id=$1 WHERE signature=$2")
        .bind(id)
        .bind(sig)
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO harvest_events(user_id,source_mint,source_symbol,gross_profit_usd,retained_principal_usd,allocated_to_card_usd,solana_swap_signature,payment_order_id,status) VALUES($1,$2,'SPL',$3,$4,$5,$6,$7,'payment_created')").bind(user.id).bind(swap.get::<String,_>("mint")).bind(gross).bind(gross-due).bind(amount).bind(sig).bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(json!({"payment":pay,"meta":meta,"allocated":amount})))
}

async fn get_dca_queue(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    let rows = sqlx::query(
        "SELECT id, target_mint, target_symbol, accrued_usd, source_type, status, execution_signature, created_at
         FROM dca_queue WHERE user_id = $1 ORDER BY (status='executed'),created_at DESC LIMIT 100",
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
    ids: Vec<Uuid>,
    mint: String,
    on_chain: bool,
}
async fn mark_dca_executed(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Json(req): Json<ExecuteDcaReq>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    if req.ids.is_empty() || req.ids.len() > 100 {
        return Err(AppError::BadRequest("Choose a pending batch".into()));
    }
    let fill = if req.on_chain {
        let wallet = user
            .wallet_address
            .as_deref()
            .ok_or_else(|| AppError::Unauthorized("Sign in before buying".into()))?;
        Some(
            state
                .solana
                .finalized_fill(
                    wallet,
                    &req.mint,
                    req.signature.as_deref().unwrap_or_default(),
                )
                .await?,
        )
    } else {
        if state.config.is_live_mode() || req.signature.is_some() {
            return Err(AppError::Forbidden("Simulation disabled".into()));
        }
        None
    };
    let sig = req
        .signature
        .unwrap_or_else(|| format!("simulation-{}", Uuid::new_v4()));
    let mut tx = state.db.begin().await?;
    sqlx::query("SELECT id FROM vault_profiles WHERE user_id=$1 FOR UPDATE")
        .bind(user.id)
        .fetch_one(&mut *tx)
        .await?;
    if req.on_chain {
        let executed=sqlx::query_scalar::<_,Uuid>("SELECT id FROM dca_queue WHERE user_id=$1 AND target_mint=$2 AND execution_signature=$3 AND status='executed'")
            .bind(user.id).bind(&req.mint).bind(&sig).fetch_all(&mut *tx).await?;
        if !executed.is_empty()
            && executed.len() == req.ids.len()
            && executed.iter().all(|id| req.ids.contains(id))
        {
            return Ok(Json(
                json!({"executed_rows":executed.len(),"signature":sig,"on_chain":true,"duplicate":true}),
            ));
        }
    }
    let rows=sqlx::query("SELECT accrued_usd,created_at FROM dca_queue WHERE id=ANY($1) AND user_id=$2 AND target_mint=$3 AND status!='executed' FOR UPDATE").bind(&req.ids).bind(user.id).bind(&req.mint).fetch_all(&mut *tx).await?;
    let total: Decimal = rows
        .iter()
        .map(|r| r.get::<Decimal, _>("accrued_usd"))
        .sum();
    if rows.len() != req.ids.len() || total < Decimal::ONE {
        return Err(AppError::Conflict(
            "Pending batch changed or below $1".into(),
        ));
    }
    if let Some(f) = fill {
        if f.qty <= Decimal::ZERO
            || -f.usd != total
            || rows.iter().any(|r| {
                r.get::<chrono::DateTime<chrono::Utc>, _>("created_at")
                    .timestamp()
                    > f.timestamp
            })
        {
            return Err(AppError::Conflict(
                "Purchase does not match the selected batch".into(),
            ));
        }
        crate::trades::book(&mut tx, user.id, &req.mint, &sig, &f).await?;
    }
    let result=sqlx::query("UPDATE dca_queue SET status='executed',execution_signature=$1,executed_at=now() WHERE id=ANY($2) AND user_id=$3").bind(&sig).bind(&req.ids).bind(user.id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(
        json!({"executed_rows":result.rows_affected(),"signature":sig,"on_chain":req.on_chain}),
    ))
}
