use std::time::Duration;

use rust_decimal::Decimal;
use rust_decimal::prelude::FromPrimitive;
use rust_decimal_macros::dec;
use serde_json::json;
use sqlx::Row;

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
}

async fn activation_and_payment_poller(state: AppState) {
    let mut interval = tokio::time::interval(Duration::from_secs(30));
    loop {
        interval.tick().await;

        // 1. Poll cards with activation_pending = true
        let pending_cards = sqlx::query(
            "SELECT id, user_id, vibed_card_id FROM virtual_cards WHERE activation_pending = TRUE AND status = 'active' LIMIT 20",
        )
        .fetch_all(&state.db)
        .await;

        if let Ok(rows) = pending_cards {
            for row in rows {
                let id: uuid::Uuid = row.get("id");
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

        // 2. Poll active payment_orders (waiting / paid / processing)
        let pending_payments = sqlx::query(
            "SELECT id, user_id, vibed_payment_id, status FROM payment_orders WHERE status IN ('waiting', 'paid', 'processing') AND created_at > NOW() - INTERVAL '25 hours' LIMIT 20",
        )
        .fetch_all(&state.db)
        .await;

        if let Ok(rows) = pending_payments {
            for row in rows {
                let id: uuid::Uuid = row.get("id");
                let user_id: uuid::Uuid = row.get("user_id");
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

                        // Protect user funds if payment.underpaid arrived via poller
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

async fn reconciliation_worker(state: AppState) {
    let mut interval = tokio::time::interval(Duration::from_secs(900)); // every 15 min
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
                                "⚠️ <b>DenPay Low API Balance Alert</b>\nLive Vibed API balance is <b>${vibed_bal}</b> (&lt; $25). Please add USDC funds at vibed.cards/developers."
                            ),
                            None,
                        )
                        .await;
                }
            }
        }
    }
}
