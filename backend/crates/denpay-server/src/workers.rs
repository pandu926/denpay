use std::time::Duration;

use denpay_core::{RiskEvaluationInput, RiskState, evaluate_risk_state};
use rust_decimal::Decimal;
use rust_decimal::prelude::FromPrimitive;
use rust_decimal_macros::dec;
use serde_json::json;
use sqlx::Row;
use uuid::Uuid;

use crate::services::solana::SOL_WRAPPED_MINT;
use crate::state::AppState;

/// Launches durable background workers backed by PostgreSQL state so they survive restarts.
pub fn spawn_background_workers(state: AppState) {
    let s1 = state.clone();
    tokio::spawn(async move {
        activation_and_payment_poller(s1).await;
    });

    let s2 = state.clone();
    tokio::spawn(async move {
        reconciliation_worker(s2).await;
    });

    let s3 = state.clone();
    tokio::spawn(async move {
        autonomous_risk_monitor(s3).await;
    });
}

async fn activation_and_payment_poller(state: AppState) {
    let mut interval = tokio::time::interval(Duration::from_secs(30));
    loop {
        interval.tick().await;

        let pending_cards = sqlx::query(
            "SELECT id, vibed_card_id FROM virtual_cards WHERE activation_pending = TRUE AND status = 'active' LIMIT 20",
        )
        .fetch_all(&state.db)
        .await;

        if let Ok(rows) = pending_cards {
            for row in rows {
                let id: Uuid = row.get("id");
                let vibed_card_id: String = row.get("vibed_card_id");
                if let Ok((card_json, meta)) = state.vibed.get_card(&vibed_card_id, false).await {
                    let still_pending = card_json
                        .get("activation_pending")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false);
                    let status = card_json
                        .get("status")
                        .and_then(|v| v.as_str())
                        .unwrap_or("active");
                    let last4 = card_json.get("last4").and_then(|v| v.as_str());
                    let bal = card_json
                        .get("balance_usd")
                        .and_then(|v| v.as_f64())
                        .and_then(Decimal::from_f64)
                        .unwrap_or(Decimal::ZERO);

                    let _ = sqlx::query(
                        "UPDATE virtual_cards SET activation_pending = $1, status = $2, last4 = COALESCE($3, last4), balance_usd = $4, updated_at = NOW() WHERE id = $5",
                    )
                    .bind(still_pending)
                    .bind(status)
                    .bind(last4)
                    .bind(bal)
                    .bind(id)
                    .execute(&state.db)
                    .await;

                    if !still_pending {
                        state.emit_telemetry(
                            "worker",
                            "Virtual Card Activated",
                            format!("Card {vibed_card_id} switched on (last4: {})", last4.unwrap_or("****")),
                            "ok",
                            Some(meta.latency_ms),
                            Some(true),
                        );
                    }
                }
            }
        }

        let pending_payments = sqlx::query(
            "SELECT id, user_id, vibed_payment_id, status FROM payment_orders WHERE status IN ('waiting', 'paid', 'processing') AND created_at > NOW() - INTERVAL '25 hours' LIMIT 20",
        )
        .fetch_all(&state.db)
        .await;

        if let Ok(rows) = pending_payments {
            for row in rows {
                let id: Uuid = row.get("id");
                let user_id: Uuid = row.get("user_id");
                let pay_id: String = row.get("vibed_payment_id");
                let old_status: String = row.get("status");

                if let Ok((pay_json, _meta)) = state.vibed.get_payment(&pay_id).await {
                    let new_status = pay_json
                        .get("status")
                        .and_then(|v| v.as_str())
                        .unwrap_or(&old_status);
                    let card_id = pay_json.get("card_id").and_then(|v| v.as_str());
                    let recv = pay_json
                        .get("received_usdc")
                        .and_then(|v| v.as_f64())
                        .and_then(Decimal::from_f64)
                        .unwrap_or(Decimal::ZERO);

                    if new_status != old_status {
                        let _ = sqlx::query(
                            "UPDATE payment_orders SET status = $1, vibed_card_id = COALESCE($2, vibed_card_id), received_usdc = $3, updated_at = NOW() WHERE id = $4",
                        )
                        .bind(new_status)
                        .bind(card_id)
                        .bind(recv)
                        .bind(id)
                        .execute(&state.db)
                        .await;

                        if new_status == "underpaid" && recv > Decimal::ZERO {
                            let _ = sqlx::query(
                                "INSERT INTO user_credit_ledger (user_id, amount_usd, reason, ref_vibed_id) VALUES ($1, $2, 'payment.underpaid_auto_credit', $3) ON CONFLICT (ref_vibed_id) DO NOTHING",
                            )
                            .bind(user_id)
                            .bind(recv)
                            .bind(&pay_id)
                            .execute(&state.db)
                            .await;
                        }
                    }
                }
            }
        }
    }
}

/// Autonomous Market Risk Monitor: every 90s fetches real SOL 1h OHLCV candles from
/// Vibed Terminal API, calculates live realized volatility & 1h change, and automatically
/// trips the Crash Shield circuit breaker if a real -12% flash crash hits Solana mainnet.
async fn autonomous_risk_monitor(state: AppState) {
    let mut interval = tokio::time::interval(Duration::from_secs(90));
    loop {
        interval.tick().await;
        if let Ok(tel) = state.terminal_intel.analyze_token_risk(SOL_WRAPPED_MINT).await {
            let flash_crash = tel.change_1h_pct <= dec!(-0.12);
            state.emit_telemetry(
                "risk_monitor",
                "Autonomous Solana Market Pulse",
                format!(
                    "SOL ${} · 1h: {:.2}% · Realized 24h Vol: {:.1}% ({} candles)",
                    tel.price_usd.round_dp(2),
                    tel.change_1h_pct * dec!(100),
                    tel.realized_volatility_pct * dec!(100),
                    tel.candle_count
                ),
                if flash_crash { "alert" } else { "ok" },
                None,
                Some(true),
            );

            if flash_crash {
                let vaults = sqlx::query(
                    "SELECT user_id, principal_floor_usd, max_drawdown_pct, risk_state, last_equity_usd, peak_equity_usd
                     FROM vault_profiles WHERE auto_freeze_enabled = TRUE AND risk_state != 'circuit_open' LIMIT 50",
                )
                .fetch_all(&state.db)
                .await
                .unwrap_or_default();

                for v in vaults {
                    let uid: Uuid = v.get("user_id");
                    let eval = evaluate_risk_state(&RiskEvaluationInput {
                        current_state: RiskState::parse(&v.get::<String, _>("risk_state")),
                        peak_equity_usd: v.get("peak_equity_usd"),
                        current_equity_usd: v.get("last_equity_usd"),
                        principal_floor_usd: v.get("principal_floor_usd"),
                        max_drawdown_pct: v.get("max_drawdown_pct"),
                        one_hour_change_pct: tel.change_1h_pct,
                        realized_volatility_pct: tel.realized_volatility_pct,
                        auto_freeze_enabled: true,
                        user_confirmed_recovery: false,
                    });

                    if eval.should_freeze_cards {
                        let _ = sqlx::query(
                            "UPDATE vault_profiles SET risk_state = 'circuit_open', last_health_score = $1, updated_at = NOW() WHERE user_id = $2",
                        )
                        .bind(eval.health_score)
                        .bind(uid)
                        .execute(&state.db)
                        .await;

                        if let Ok(cards) = sqlx::query(
                            "SELECT id, vibed_card_id FROM virtual_cards WHERE user_id = $1 AND status = 'active' AND frozen = FALSE",
                        )
                        .bind(uid)
                        .fetch_all(&state.db)
                        .await
                        {
                            for c in cards {
                                let cid: Uuid = c.get("id");
                                let vcid: String = c.get("vibed_card_id");
                                let idem = format!("auto-flash-freeze-{cid}-{}", chrono::Utc::now().timestamp());
                                if state.vibed.freeze_card(&vcid, &idem).await.is_ok() {
                                    let _ = sqlx::query(
                                        "UPDATE virtual_cards SET frozen = TRUE, frozen_by_risk_engine = TRUE, status = 'frozen', updated_at = NOW() WHERE id = $1",
                                    )
                                    .bind(cid)
                                    .execute(&state.db)
                                    .await;
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

async fn reconciliation_worker(state: AppState) {
    let mut interval = tokio::time::interval(Duration::from_secs(900));
    loop {
        interval.tick().await;
        if let Ok((bal_json, meta)) = state.vibed.get_balance().await {
            let vibed_bal = bal_json
                .get("balance_usd")
                .and_then(|v| v.as_f64())
                .and_then(Decimal::from_f64)
                .unwrap_or(Decimal::ZERO);
            let livemode = bal_json
                .get("livemode")
                .and_then(|v| v.as_bool())
                .unwrap_or(state.vibed.is_livemode());

            let liability: Decimal = sqlx::query_scalar(
                "SELECT COALESCE(SUM(amount_usd), 0) FROM user_credit_ledger",
            )
            .fetch_one(&state.db)
            .await
            .unwrap_or(Decimal::ZERO);

            let discrepancy = (vibed_bal - liability).round_dp(2);
            let low_alert = vibed_bal < dec!(25.00) && livemode;

            let _ = sqlx::query(
                "INSERT INTO reconciliation_snapshots (vibed_balance_usd, internal_credit_liability_usd, discrepancy_usd, livemode, low_balance_alert) VALUES ($1, $2, $3, $4, $5)",
            )
            .bind(vibed_bal)
            .bind(liability)
            .bind(discrepancy)
            .bind(livemode)
            .bind(low_alert)
            .execute(&state.db)
            .await;

            state.emit_telemetry(
                "reconciliation",
                "Vibed API Balance Reconciled",
                json!({
                    "vibed_balance_usd": vibed_bal,
                    "credit_liability_usd": liability,
                    "livemode": livemode
                })
                .to_string(),
                if low_alert { "warn" } else { "ok" },
                Some(meta.latency_ms),
                Some(true),
            );

            if low_alert {
                if let Some(admin_chat) = state.config.telegram_admin_chat_id {
                    let _ = state
                        .telegram
                        .send_message(
                            admin_chat,
                            &format!(
                                "⚠️ <b>DenPay Low API Balance Alert</b>\nLive Vibed API balance is <b>${vibed_bal}</b> (&lt; $25)."
                            ),
                            None,
                        )
                        .await;
                }
            }
        }
    }
}
