use axum::{
    Json, Router,
    body::Bytes,
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::post,
};
use denpay_core::{DcaConfig, RiskEvaluationInput, RiskState, compute_spend_dca, evaluate_risk_state};
use rust_decimal::Decimal;
use rust_decimal::prelude::FromPrimitive;
use rust_decimal_macros::dec;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use crate::error::AppError;
use crate::security::{verify_secret_header, verify_vibed_hmac};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/webhooks/vibed", post(handle_vibed_webhook))
        .route("/webhooks/telegram", post(handle_telegram_webhook))
}

/// Verified Vibed Cards API Webhook Handler (HMAC-SHA256 over raw body + ACID deduplication).
async fn handle_vibed_webhook(
    State(state): State<AppState>,
    headers: HeaderMap,
    raw_body: Bytes,
) -> Result<(StatusCode, Json<Value>), AppError> {
    let sig = headers
        .get("X-Vibed-Signature")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let event_hdr = headers
        .get("X-Vibed-Event")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");

    let secret = state.config.vibed_webhook_secret.expose();
    if !secret.is_empty() && !verify_vibed_hmac(secret, &raw_body, sig) {
        state.emit_telemetry(
            "webhook",
            "Rejected Invalid Vibed Webhook Signature",
            format!("Invalid X-Vibed-Signature for event header '{event_hdr}'"),
            "alert",
            None,
            Some(false),
        );
        return Err(AppError::Unauthorized("Invalid X-Vibed-Signature".into()));
    }

    let payload: Value = serde_json::from_slice(&raw_body)
        .map_err(|_| AppError::BadRequest("Invalid webhook JSON".into()))?;
    let event_id = payload
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown")
        .to_string();
    let event_type = payload
        .get("type")
        .and_then(|v| v.as_str())
        .unwrap_or(event_hdr)
        .to_string();
    let data = payload.get("data").cloned().unwrap_or_else(|| json!({}));

    let sig_verified = !secret.is_empty();

    // ACID idempotency check
    let inserted = sqlx::query(
        "INSERT INTO webhook_events (event_id, source, event_type, signature_valid, process_status, summary)
         VALUES ($1, 'vibed', $2, $3, 'processed', $4)
         ON CONFLICT (event_id) DO NOTHING
         RETURNING event_id",
    )
    .bind(&event_id)
    .bind(&event_type)
    .bind(sig_verified)
    .bind(json!({ "type": &event_type }))
    .fetch_optional(&state.db)
    .await?;

    if inserted.is_none() {
        return Ok((StatusCode::OK, Json(json!({ "received": true, "duplicate": true }))));
    }

    // Process event types
    match event_type.as_str() {
        "test.ping" => {
            state.emit_telemetry(
                "webhook",
                "Vibed test.ping Verified",
                format!("Event {event_id} received & HMAC-SHA256 verified={sig_verified}"),
                "ok",
                None,
                Some(sig_verified),
            );
        }
        "balance.low" => {
            state.emit_telemetry(
                "webhook",
                "Vibed API Balance Low (< $25)",
                "Received balance.low webhook — consider replenishing API USDC balance",
                "warn",
                None,
                Some(sig_verified),
            );
            if let Some(admin) = state.config.telegram_admin_chat_id {
                let _ = state
                    .telegram
                    .send_message(
                        admin,
                        "⚠️ <b>Vibed Webhook: balance.low</b>\nYour DenPay Vibed API balance dropped below $25.",
                        None,
                    )
                    .await;
            }
        }
        "card.otp" => {
            let card_id = data.get("card_id").and_then(|v| v.as_str()).unwrap_or("");
            let code = data.get("code").and_then(|v| v.as_str()).unwrap_or("");
            let kind = data.get("kind").and_then(|v| v.as_str()).unwrap_or("payment_3ds");

            if let Ok(Some(chat_id)) = find_chat_by_vibed_card(&state, card_id).await {
                let _ = state
                    .telegram
                    .send_message(
                        chat_id,
                        &format!(
                            "🔐 <b>DenPay 3-D Secure Verification Code</b>\nCode: <code>{code}</code>\nType: {kind}\nVirtual Card: <code>{card_id}</code>"
                        ),
                        None,
                    )
                    .await;
            }
            state.emit_telemetry(
                "webhook",
                "3-D Secure OTP Dispatched",
                format!("card.otp ({kind}) forwarded to cardholder for {card_id}"),
                "ok",
                None,
                Some(sig_verified),
            );
        }
        "card.transaction" => {
            let card_id = data.get("card_id").and_then(|v| v.as_str()).unwrap_or("");
            let merchant = data
                .get("merchant")
                .or_else(|| data.get("description"))
                .and_then(|v| v.as_str())
                .unwrap_or("Merchant");
            let amount = data
                .get("amount_usd")
                .and_then(|v| v.as_f64())
                .and_then(Decimal::from_f64)
                .unwrap_or(Decimal::ZERO)
                .abs();
            let status = data.get("status").and_then(|v| v.as_str()).unwrap_or("success");

            if let Ok(Some((db_card_id, user_id))) = find_card_owner(&state, card_id).await {
                let tx_row_id = Uuid::new_v4();
                let _ = sqlx::query(
                    "INSERT INTO card_transactions (id, user_id, virtual_card_id, vibed_tx_id, merchant, amount_usd, status)
                     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (vibed_tx_id) DO NOTHING",
                )
                .bind(tx_row_id)
                .bind(user_id)
                .bind(db_card_id)
                .bind(&event_id)
                .bind(merchant)
                .bind(-amount)
                .bind(status)
                .execute(&state.db)
                .await;

                if status == "success" || status == "approved" {
                    let _ = sqlx::query(
                        "UPDATE virtual_cards SET balance_usd = GREATEST(0, balance_usd - $1), updated_at = NOW() WHERE id = $2",
                    )
                    .bind(amount)
                    .bind(db_card_id)
                    .execute(&state.db)
                    .await;

                    // Trigger Spend-to-DCA Flywheel
                    if let Ok(Some(vp)) = sqlx::query(
                        "SELECT spend_dca_roundup_enabled, spend_dca_cashback_pct, dca_target_mint, dca_target_symbol FROM vault_profiles WHERE user_id = $1",
                    )
                    .bind(user_id)
                    .fetch_optional(&state.db)
                    .await
                    {
                        let existing: Decimal = sqlx::query_scalar(
                            "SELECT COALESCE(SUM(accrued_usd), 0) FROM dca_queue WHERE user_id = $1 AND status IN ('accumulating', 'ready')",
                        )
                        .bind(user_id)
                        .fetch_one(&state.db)
                        .await
                        .unwrap_or(Decimal::ZERO);

                        let dca = compute_spend_dca(
                            amount,
                            existing,
                            &DcaConfig {
                                roundup_enabled: vp.get("spend_dca_roundup_enabled"),
                                cashback_pct: vp.get("spend_dca_cashback_pct"),
                                min_execution_usd: dec!(1.00),
                            },
                        );
                        if dca.total_added_usd > Decimal::ZERO {
                            let sym: String = vp.get("dca_target_symbol");
                            let mint: String = vp.get("dca_target_mint");
                            let _ = sqlx::query(
                                "INSERT INTO dca_queue (user_id, card_tx_id, target_mint, target_symbol, accrued_usd, source_type, status)
                                 VALUES ($1, $2, $3, $4, $5, $6, $7)",
                            )
                            .bind(user_id)
                            .bind(tx_row_id)
                            .bind(&mint)
                            .bind(&sym)
                            .bind(dca.total_added_usd)
                            .bind(dca.source_type)
                            .bind(if dca.ready_to_execute { "ready" } else { "accumulating" })
                            .execute(&state.db)
                            .await;
                        }
                    }
                }

                if let Ok(Some(chat_id)) = find_chat_by_user(&state, user_id).await {
                    let _ = state
                        .telegram
                        .send_message(
                            chat_id,
                            &format!(
                                "💳 <b>DenPay Virtual Card Activity</b>\nMerchant: <b>{merchant}</b>\nAmount: <b>${amount}</b>\nStatus: <b>{status}</b>"
                            ),
                            None,
                        )
                        .await;
                }
            }

            state.emit_telemetry(
                "webhook",
                "Virtual Card Transaction Webhook",
                format!("${amount} at {merchant} ({status}) on {card_id}"),
                if status == "declined" { "warn" } else { "ok" },
                None,
                Some(sig_verified),
            );
        }
        "payment.completed" | "payment.underpaid" | "payment.failed" | "payment.expired" => {
            let pay = data.get("payment").unwrap_or(&data);
            let pay_id = pay.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let card_id = pay.get("card_id").and_then(|v| v.as_str());
            let new_st = event_type.strip_prefix("payment.").unwrap_or("updated");
            let recv = pay
                .get("received_usdc")
                .and_then(|v| v.as_f64())
                .and_then(Decimal::from_f64)
                .unwrap_or(Decimal::ZERO);

            if let Ok(Some(row)) = sqlx::query(
                "UPDATE payment_orders SET status = $1, vibed_card_id = COALESCE($2, vibed_card_id), received_usdc = GREATEST(received_usdc, $3), updated_at = NOW()
                 WHERE vibed_payment_id = $4 RETURNING user_id, amount_usd",
            )
            .bind(new_st)
            .bind(card_id)
            .bind(recv)
            .bind(pay_id)
            .fetch_optional(&state.db)
            .await
            {
                let user_id: Uuid = row.get("user_id");
                // Underpaid / Failed recovery credit protection
                if (event_type == "payment.underpaid" || event_type == "payment.failed") && recv > Decimal::ZERO {
                    let _ = sqlx::query(
                        "INSERT INTO user_credit_ledger (user_id, amount_usd, reason, ref_vibed_id) VALUES ($1, $2, $3, $4) ON CONFLICT (ref_vibed_id) DO NOTHING",
                    )
                    .bind(user_id)
                    .bind(recv)
                    .bind(&event_type)
                    .bind(pay_id)
                    .execute(&state.db)
                    .await;
                }
                if let Ok(Some(chat_id)) = find_chat_by_user(&state, user_id).await {
                    let _ = state
                        .telegram
                        .send_message(
                            chat_id,
                            &format!(
                                "⚡ <b>DenPay Payment Update</b>\nOrder: <code>{pay_id}</code>\nStatus: <b>{event_type}</b>"
                            ),
                            None,
                        )
                        .await;
                }
            }

            state.emit_telemetry(
                "webhook",
                "Vibed Payment Webhook",
                format!("{event_type} for payment {pay_id}"),
                if event_type == "payment.completed" { "ok" } else { "warn" },
                None,
                Some(sig_verified),
            );
        }
        _ => {
            state.emit_telemetry(
                "webhook",
                "Vibed Webhook Event",
                format!("Processed {event_type} ({event_id})"),
                "ok",
                None,
                Some(sig_verified),
            );
        }
    }

    Ok((StatusCode::OK, Json(json!({ "received": true }))))
}

/// Verified Telegram Command Center Webhook Handler.
async fn handle_telegram_webhook(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(update): Json<Value>,
) -> Result<StatusCode, AppError> {
    let expected = state.config.telegram_webhook_secret.expose();
    let provided = headers
        .get("X-Telegram-Bot-Api-Secret-Token")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");

    if !expected.is_empty() && !verify_secret_header(expected, provided) {
        return Err(AppError::Unauthorized("Invalid Telegram webhook secret".into()));
    }

    // Handle inline button callback queries
    if let Some(cb) = update.get("callback_query") {
        let cb_id = cb.get("id").and_then(|v| v.as_str()).unwrap_or("");
        let data = cb.get("data").and_then(|v| v.as_str()).unwrap_or("");
        let chat_id = cb
            .pointer("/message/chat/id")
            .and_then(|v| v.as_i64())
            .unwrap_or(0);
        if chat_id != 0 {
            handle_tg_callback(&state, chat_id, cb_id, data).await;
        }
        return Ok(StatusCode::OK);
    }

    // Handle text messages & slash commands
    if let Some(msg) = update.get("message") {
        let chat_id = msg.pointer("/chat/id").and_then(|v| v.as_i64()).unwrap_or(0);
        let username = msg.pointer("/from/username").and_then(|v| v.as_str());
        let text = msg.get("text").and_then(|v| v.as_str()).unwrap_or("").trim();
        if chat_id != 0 && !text.is_empty() {
            handle_tg_command(&state, chat_id, username, text).await;
        }
    }

    Ok(StatusCode::OK)
}

async fn handle_tg_command(state: &AppState, chat_id: i64, username: Option<&str>, text: &str) {
    let mut parts = text.split_whitespace();
    let cmd = parts.next().unwrap_or("");
    let arg = parts.next();

    if cmd.starts_with("/start") {
        if let Some(a) = arg {
            if let Some(code) = a.strip_prefix("link_") {
                let nonce_key = format!("tglink_{code}");
                if let Ok(Some(row)) = sqlx::query(
                    "UPDATE auth_nonces SET used_at = NOW() WHERE nonce = $1 AND used_at IS NULL AND expires_at > NOW() RETURNING wallet_address",
                )
                .bind(&nonce_key)
                .fetch_optional(&state.db)
                .await
                {
                    let uid_str: String = row.get("wallet_address");
                    if let Ok(uid) = Uuid::parse_str(&uid_str) {
                        let _ = sqlx::query(
                            "INSERT INTO telegram_links (user_id, telegram_chat_id, telegram_username)
                             VALUES ($1, $2, $3)
                             ON CONFLICT (telegram_chat_id) DO UPDATE SET user_id = EXCLUDED.user_id, telegram_username = EXCLUDED.telegram_username",
                        )
                        .bind(uid)
                        .bind(chat_id)
                        .bind(username)
                        .execute(&state.db)
                        .await;

                        let _ = state
                            .telegram
                            .send_message(
                                chat_id,
                                "✅ <b>DenPay Account Linked!</b>\nYou will now receive instant virtual card receipts, 3DS OTP codes, and Autonomous Circuit Breaker alerts here.\n\nCommands: /vault · /card · /codes · /crash",
                                None,
                            )
                            .await;
                        return;
                    }
                }
            }
        }

        // Auto-provision sandbox demo user for immediate Telegram testing
        let _ = ensure_tg_user(state, chat_id, username).await;
        let _ = state
            .telegram
            .send_message(
                chat_id,
                &format!(
                    "🟢 <b>Welcome to DenPay Command Center</b>\n<i>Never-Sell Cross-Chain Wealth & Virtual Card OS on Solana</i>\n\n• <b>/vault</b> — Principal Shield, Safe-Spend Ceiling & Health Score\n• <b>/card</b> — Virtual card balance, Freeze/Unfreeze & Ephemeral Reveal\n• <b>/codes</b> — Latest 3-D Secure OTP codes\n• <b>/crash</b> — Test -25% Flash Crash Auto-Freeze Circuit Breaker\n\nWeb App: <a href=\"{}\">denpay.rbexp.com</a>\nTrading Terminal: <a href=\"{}\">vibed.cards/t/denpay</a>",
                    state.config.app_url, state.config.vibed_hosted_terminal_url
                ),
                Some(json!({
                    "inline_keyboard": [
                        [
                            { "text": "🛡 Check Vault", "callback_data": "cmd_vault" },
                            { "text": "💳 My Virtual Card", "callback_data": "cmd_card" }
                        ],
                        [
                            { "text": "⚡ Simulate -25% Crash", "callback_data": "cmd_crash" }
                        ]
                    ]
                })),
            )
            .await;
        return;
    }

    let Ok(user_id) = ensure_tg_user(state, chat_id, username).await else {
        return;
    };

    match cmd {
        "/vault" => send_vault_summary(state, chat_id, user_id).await,
        "/card" => send_card_summary(state, chat_id, user_id).await,
        "/codes" => {
            if let Ok(Some(vcid)) = sqlx::query_scalar::<_, String>(
                "SELECT vibed_card_id FROM virtual_cards WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1",
            )
            .bind(user_id)
            .fetch_optional(&state.db)
            .await
            {
                match state.vibed.card_codes(&vcid).await {
                    Ok((v, _)) => {
                        let codes = v.get("codes").and_then(|c| c.as_array()).cloned().unwrap_or_default();
                        let text = if codes.is_empty() {
                            format!("🔐 No recent 3DS verification codes in the last 30 minutes for virtual card <code>{vcid}</code>.")
                        } else {
                            let lines: Vec<String> = codes
                                .iter()
                                .map(|c| {
                                    format!(
                                        "• <code>{}</code> ({})",
                                        c.get("code").and_then(|x| x.as_str()).unwrap_or("-"),
                                        c.get("kind").and_then(|x| x.as_str()).unwrap_or("otp")
                                    )
                                })
                                .collect();
                            format!("🔐 <b>Verification Codes</b>\n{}", lines.join("\n"))
                        };
                        let _ = state.telegram.send_message(chat_id, &text, None).await;
                    }
                    Err(e) => {
                        let _ = state.telegram.send_message(chat_id, &format!("⚠️ {e}"), None).await;
                    }
                }
            } else {
                let _ = state
                    .telegram
                    .send_message(chat_id, "No virtual card found yet. Open denpay.rbexp.com to issue one!", None)
                    .await;
            }
        }
        "/harvest" => {
            let client_ref = format!("tg_{chat_id}");
            let idem = format!("tg-harvest-{chat_id}-{}", chrono::Utc::now().timestamp());
            let body = json!({
                "type": "card",
                "card_type": "online",
                "amount_usd": 25.0,
                "name": "DenPay Telegram Harvest Card",
                "client_ref": client_ref
            });
            match state.vibed.create_payment(body, &idem).await {
                Ok((pay, _)) => {
                    let url = pay.get("checkout_url").and_then(|v| v.as_str()).unwrap_or("https://denpay.rbexp.com");
                    let amt = pay.get("pay_amount").and_then(|v| v.as_f64()).unwrap_or(25.0);
                    let addr = pay.get("pay_address").and_then(|v| v.as_str()).unwrap_or("-");
                    let _ = state
                        .telegram
                        .send_message(
                            chat_id,
                            &format!(
                                "⚡ <b>DenPay Alpha Harvest Checkout Ready</b>\nLoad: <b>$25.00 Virtual Card</b>\nSend exact: <b>{amt} USDC (Solana)</b>\nAddress: <code>{addr}</code>"
                            ),
                            Some(json!({
                                "inline_keyboard": [[
                                    { "text": "💳 Open Solana Pay Checkout", "url": url }
                                ]]
                            })),
                        )
                        .await;
                }
                Err(e) => {
                    let _ = state.telegram.send_message(chat_id, &format!("⚠️ Harvest failed: {e}"), None).await;
                }
            }
        }
        "/crash" => trigger_tg_crash_sim(state, chat_id, user_id).await,
        _ => {
            let _ = state
                .telegram
                .send_message(
                    chat_id,
                    "Commands: /vault · /card · /harvest · /codes · /crash · /start",
                    None,
                )
                .await;
        }
    }
}

async fn handle_tg_callback(state: &AppState, chat_id: i64, cb_id: &str, data: &str) {
    let Ok(user_id) = ensure_tg_user(state, chat_id, None).await else {
        state.telegram.answer_callback(cb_id, "Account not found").await;
        return;
    };

    match data {
        "cmd_vault" => {
            state.telegram.answer_callback(cb_id, "Loading Vault...").await;
            send_vault_summary(state, chat_id, user_id).await;
        }
        "cmd_card" => {
            state.telegram.answer_callback(cb_id, "Loading Virtual Card...").await;
            send_card_summary(state, chat_id, user_id).await;
        }
        "cmd_crash" => {
            state.telegram.answer_callback(cb_id, "Simulating -25% shock...").await;
            trigger_tg_crash_sim(state, chat_id, user_id).await;
        }
        "cmd_reveal" => {
            state.telegram.answer_callback(cb_id, "Sending ephemeral details (auto-deletes 60s)...").await;
            if let Ok(Some(vcid)) = sqlx::query_scalar::<_, String>(
                "SELECT vibed_card_id FROM virtual_cards WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1",
            )
            .bind(user_id)
            .fetch_optional(&state.db)
            .await
            {
                if let Ok((card, _)) = state.vibed.get_card(&vcid, true).await {
                    let num = card.get("number").and_then(|v| v.as_str()).unwrap_or("See details_url");
                    let exp = card.get("expiry").and_then(|v| v.as_str()).unwrap_or("--/--");
                    let cvv = card.get("cvv").and_then(|v| v.as_str()).unwrap_or("***");
                    state
                        .telegram
                        .send_ephemeral_message(
                            chat_id,
                            &format!(
                                "🔒 <b>Ephemeral Virtual Card Details</b> (auto-deletes in 60s)\nNumber: <code>{num}</code>\nExpiry: <code>{exp}</code> · CVV: <code>{cvv}</code>"
                            ),
                            60,
                        )
                        .await;
                }
            }
        }
        "risk_recover" => {
            state.telegram.answer_callback(cb_id, "Restoring & Unfreezing...").await;
            let _ = sqlx::query(
                "UPDATE vault_profiles SET risk_state = 'healthy', last_equity_usd = GREATEST(peak_equity_usd, 1220), last_health_score = 94, updated_at = NOW() WHERE user_id = $1",
            )
            .bind(user_id)
            .execute(&state.db)
            .await;

            if let Ok(cards) = sqlx::query("SELECT id, vibed_card_id FROM virtual_cards WHERE user_id = $1 AND frozen = TRUE")
                .bind(user_id)
                .fetch_all(&state.db)
                .await
            {
                for c in cards {
                    let cid: Uuid = c.get("id");
                    let vcid: String = c.get("vibed_card_id");
                    let _ = state.vibed.unfreeze_card(&vcid, &format!("tg-unfreeze-{cid}")).await;
                    let _ = sqlx::query("UPDATE virtual_cards SET frozen = FALSE, frozen_by_risk_engine = FALSE, status = 'active' WHERE id = $1")
                        .bind(cid)
                        .execute(&state.db)
                        .await;
                }
            }
            let _ = state
                .telegram
                .send_message(chat_id, "✅ <b>Circuit Closed!</b> Virtual cards unfrozen and Principal Shield restored to Healthy.", None)
                .await;
        }
        _ => {
            state.telegram.answer_callback(cb_id, "Done").await;
        }
    }
}

async fn send_vault_summary(state: &AppState, chat_id: i64, user_id: Uuid) {
    if let Ok(row) = sqlx::query(
        "SELECT principal_floor_usd, last_equity_usd, risk_state, last_health_score, dca_target_symbol FROM vault_profiles WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_one(&state.db)
    .await
    {
        let floor: Decimal = row.get("principal_floor_usd");
        let eq: Decimal = row.get("last_equity_usd");
        let rs: String = row.get("risk_state");
        let hs: i32 = row.get("last_health_score");
        let sym: String = row.get("dca_target_symbol");
        let _ = state
            .telegram
            .send_message(
                chat_id,
                &format!(
                    "🛡 <b>DenPay Never-Sell Vault</b>\nEquity: <b>${eq}</b>\nLocked Principal Floor: <b>${floor}</b>\nRisk State: <b>{rs}</b>\nHealth Score: <b>{hs}/100</b>\nSpend-to-DCA Target: <b>{sym}</b>"
                ),
                None,
            )
            .await;
    }
}

async fn send_card_summary(state: &AppState, chat_id: i64, user_id: Uuid) {
    let cards = sqlx::query(
        "SELECT vibed_card_id, label, card_type, status, last4, balance_usd, frozen FROM virtual_cards WHERE user_id = $1 ORDER BY created_at DESC LIMIT 3",
    )
    .bind(user_id)
    .fetch_all(&state.db)
    .await
    .unwrap_or_default();

    if cards.is_empty() {
        let _ = state
            .telegram
            .send_message(
                chat_id,
                &format!("💳 You don't have a virtual card yet. Issue one in 1 click at <a href=\"{}/vault\">denpay.rbexp.com/vault</a>.", state.config.app_url),
                None,
            )
            .await;
        return;
    }

    let lines: Vec<String> = cards
        .iter()
        .map(|c| {
            format!(
                "• <b>{}</b> ({}) · ****{} · <b>${}</b> · {}",
                c.get::<String, _>("label"),
                c.get::<String, _>("card_type"),
                c.get::<Option<String>, _>("last4").unwrap_or_else(|| "----".into()),
                c.get::<Decimal, _>("balance_usd").round_dp(2),
                if c.get::<bool, _>("frozen") { "❄️ FROZEN" } else { "🟢 ACTIVE" }
            )
        })
        .collect();

    let _ = state
        .telegram
        .send_message(
            chat_id,
            &format!("💳 <b>Your DenPay Virtual Cards</b>\n{}", lines.join("\n")),
            Some(json!({
                "inline_keyboard": [
                    [
                        { "text": "👁 Reveal Details (60s)", "callback_data": "cmd_reveal" },
                        { "text": "🔓 Resume / Unfreeze", "callback_data": "risk_recover" }
                    ]
                ]
            })),
        )
        .await;
}

async fn trigger_tg_crash_sim(state: &AppState, chat_id: i64, user_id: Uuid) {
    let eval = evaluate_risk_state(&RiskEvaluationInput {
        current_state: RiskState::Healthy,
        peak_equity_usd: dec!(1220.00),
        current_equity_usd: dec!(915.00),
        principal_floor_usd: dec!(1000.00),
        max_drawdown_pct: dec!(0.15),
        one_hour_change_pct: dec!(-0.25),
        realized_volatility_pct: dec!(0.35),
        auto_freeze_enabled: true,
        user_confirmed_recovery: false,
    });
    let _ = sqlx::query(
        "UPDATE vault_profiles SET risk_state = 'circuit_open', last_equity_usd = 915.00, last_health_score = $1, updated_at = NOW() WHERE user_id = $2",
    )
    .bind(eval.health_score)
    .bind(user_id)
    .execute(&state.db)
    .await;

    let mut count = 0;
    if let Ok(cards) = sqlx::query("SELECT id, vibed_card_id FROM virtual_cards WHERE user_id = $1 AND frozen = FALSE")
        .bind(user_id)
        .fetch_all(&state.db)
        .await
    {
        for c in cards {
            let cid: Uuid = c.get("id");
            let vcid: String = c.get("vibed_card_id");
            if state.vibed.freeze_card(&vcid, &format!("tg-crash-{cid}-{}", chrono::Utc::now().timestamp())).await.is_ok() {
                count += 1;
                let _ = sqlx::query("UPDATE virtual_cards SET frozen = TRUE, frozen_by_risk_engine = TRUE, status = 'frozen' WHERE id = $1")
                    .bind(cid)
                    .execute(&state.db)
                    .await;
            }
        }
    }

    let _ = state
        .telegram
        .send_message(
            chat_id,
            &format!(
                "🛑 <b>Simulated -25% Flash Crash!</b>\n{}\nHealth Score: <b>{}/100</b>\nAuto-frozen virtual cards: <b>{count}</b>",
                eval.reason, eval.health_score
            ),
            Some(json!({
                "inline_keyboard": [[
                    { "text": "🔓 Confirm Recovery & Unfreeze", "callback_data": "risk_recover" }
                ]]
            })),
        )
        .await;
}

async fn ensure_tg_user(state: &AppState, chat_id: i64, username: Option<&str>) -> Result<Uuid, AppError> {
    if let Some(uid) = sqlx::query_scalar::<_, Uuid>(
        "SELECT user_id FROM telegram_links WHERE telegram_chat_id = $1",
    )
    .bind(chat_id)
    .fetch_optional(&state.db)
    .await?
    {
        return Ok(uid);
    }

    let client_ref = format!("tg_{chat_id}");
    let uid = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO users (id, client_ref, is_demo, holder_tier) VALUES ($1, $2, TRUE, 'holder') ON CONFLICT (client_ref) DO NOTHING",
    )
    .bind(uid)
    .bind(&client_ref)
    .execute(&state.db)
    .await?;

    let actual_uid: Uuid = sqlx::query_scalar("SELECT id FROM users WHERE client_ref = $1")
        .bind(&client_ref)
        .fetch_one(&state.db)
        .await?;

    sqlx::query("INSERT INTO vault_profiles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING")
        .bind(actual_uid)
        .execute(&state.db)
        .await?;

    sqlx::query(
        "INSERT INTO telegram_links (user_id, telegram_chat_id, telegram_username) VALUES ($1, $2, $3) ON CONFLICT (telegram_chat_id) DO NOTHING",
    )
    .bind(actual_uid)
    .bind(chat_id)
    .bind(username)
    .execute(&state.db)
    .await?;

    Ok(actual_uid)
}

async fn find_card_owner(state: &AppState, vibed_card_id: &str) -> Result<Option<(Uuid, Uuid)>, sqlx::Error> {
    let row = sqlx::query("SELECT id, user_id FROM virtual_cards WHERE vibed_card_id = $1")
        .bind(vibed_card_id)
        .fetch_optional(&state.db)
        .await?;
    Ok(row.map(|r| (r.get("id"), r.get("user_id"))))
}

async fn find_chat_by_user(state: &AppState, user_id: Uuid) -> Result<Option<i64>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT telegram_chat_id FROM telegram_links WHERE user_id = $1 AND notifications_enabled = TRUE LIMIT 1",
    )
    .bind(user_id)
    .fetch_optional(&state.db)
    .await
}

async fn find_chat_by_vibed_card(state: &AppState, vibed_card_id: &str) -> Result<Option<i64>, sqlx::Error> {
    let Some((_, uid)) = find_card_owner(state, vibed_card_id).await? else {
        return Ok(None);
    };
    find_chat_by_user(state, uid).await
}
