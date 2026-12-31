use std::time::Duration;

use crate::settlement;
use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, HeaderValue},
    response::IntoResponse,
    routing::{get, post},
};
use axum_extra::extract::cookie::CookieJar;
use rust_decimal::Decimal;
use rust_decimal::prelude::FromPrimitive;
use rust_decimal_macros::dec;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use crate::error::AppError;
use crate::routes::auth::resolve_user;
use crate::security::validate_e164_phone;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/cards/pricing", get(get_pricing))
        .route("/api/cards", get(list_cards))
        .route("/api/cards/issue", post(issue_card))
        .route("/api/cards/payment", post(create_payment))
        .route("/api/cards/payments", get(list_payments))
        .route("/api/cards/payments/{payment_id}", get(get_payment_status))
        .route("/api/cards/credits", get(get_recovery_credits))
        .route("/api/cards/{card_id}", get(get_card_details))
        .route("/api/cards/{card_id}/reveal", get(reveal_card_sensitive))
        .route("/api/cards/{card_id}/topup", post(topup_card))
        .route("/api/cards/{card_id}/wallet-code", post(get_wallet_code))
        .route("/api/cards/{card_id}/freeze", post(freeze_card))
        .route("/api/cards/{card_id}/unfreeze", post(unfreeze_card))
        .route(
            "/api/cards/{card_id}/transactions",
            get(get_card_transactions),
        )
        .route("/api/cards/{card_id}/codes", get(get_card_codes))
        // Sandbox simulation controls (strictly disabled in livemode)
        .route("/api/sandbox/payments/{payment_id}/pay", post(sandbox_pay))
        .route(
            "/api/sandbox/cards/{card_id}/activate",
            post(sandbox_activate),
        )
        .route("/api/sandbox/cards/{card_id}/spend", post(sandbox_spend))
}

async fn get_pricing(State(state): State<AppState>) -> Result<Json<Value>, AppError> {
    let (data, meta) = state.vibed.get_pricing().await?;
    Ok(Json(json!({ "pricing": data, "meta": meta })))
}

async fn list_cards(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    let rows = sqlx::query(
        "SELECT id, vibed_card_id, livemode, card_type, label, status, last4, wallet_method,
                activation_pending, balance_usd, frozen, frozen_by_risk_engine, created_at
         FROM virtual_cards WHERE user_id = $1 ORDER BY created_at DESC",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;

    let cards: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.get::<Uuid, _>("id"),
                "vibed_card_id": r.get::<String, _>("vibed_card_id"),
                "livemode": r.get::<bool, _>("livemode"),
                "card_type": r.get::<String, _>("card_type"),
                "label": r.get::<String, _>("label"),
                "status": r.get::<String, _>("status"),
                "last4": r.get::<Option<String>, _>("last4"),
                "wallet_method": r.get::<String, _>("wallet_method"),
                "activation_pending": r.get::<bool, _>("activation_pending"),
                "balance_usd": r.get::<Decimal, _>("balance_usd"),
                "frozen": r.get::<bool, _>("frozen"),
                "frozen_by_risk_engine": r.get::<bool, _>("frozen_by_risk_engine"),
                "created_at": r.get::<chrono::DateTime<chrono::Utc>, _>("created_at")
            })
        })
        .collect();

    Ok(Json(json!({ "cards": cards })))
}

#[derive(Deserialize)]
struct IssueCardReq {
    card_type: Option<String>, // "standard" or "online"
    label: Option<String>,
    email: Option<String>,
    phone: Option<String>,
    first_topup_usd: Option<f64>,
}

async fn issue_card(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Json(req): Json<IssueCardReq>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;

    if state.is_card_issuance_paused() {
        return Err(AppError::Conflict(
            "Virtual card issuance is temporarily paused for safety maintenance.".into(),
        ));
    }

    // Sliding-window abuse guard (protects Vibed's global 429 limit)
    state
        .limiter
        .check(
            &format!("issue_user:{}", user.id),
            2,
            Duration::from_secs(60),
        )
        .map_err(|ra| {
            AppError::RateLimited("Too many card requests. Wait a moment.".into(), Some(ra))
        })?;
    state
        .limiter
        .check(
            "issue_global_10m",
            state.config.max_card_orders_per_10m,
            Duration::from_secs(600),
        )
        .map_err(|ra| {
            AppError::RateLimited("Global issuing queue busy. Retry shortly.".into(), Some(ra))
        })?;

    let card_type = req.card_type.as_deref().unwrap_or("online");
    if card_type != "standard" && card_type != "online" {
        return Err(AppError::BadRequest(
            "card_type must be 'standard' or 'online'".into(),
        ));
    }

    let label = req
        .label
        .unwrap_or_else(|| "DenPay Virtual Card".to_string())
        .chars()
        .take(50)
        .collect::<String>();

    let mut body = json!({
        "type": card_type,
        "name": label,
        "client_ref": user.client_ref
    });
    if let Some(email) = &req.email {
        if !email.trim().is_empty() {
            body["email"] = json!(email.trim());
        }
    }
    if card_type == "standard" {
        let raw_phone = req.phone.as_deref().unwrap_or("");
        let clean_phone = validate_e164_phone(raw_phone).map_err(AppError::BadRequest)?;
        body["phone"] = json!(clean_phone);
    }

    let idem = format!("issue-{}-{}", user.id, Uuid::new_v4());
    let (resp, meta) = state.vibed.issue_card(body, &idem).await?;
    let card = resp.get("card").unwrap_or(&resp);
    let vibed_card_id = card
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| AppError::Internal("Missing card.id from Vibed".into()))?
        .to_string();
    let status = card
        .get("status")
        .and_then(|v| v.as_str())
        .unwrap_or("active");
    let wallet_method = card
        .get("wallet_method")
        .and_then(|v| v.as_str())
        .unwrap_or(if card_type == "online" {
            "none"
        } else {
            "link"
        });
    let activation_pending = card_type == "standard";

    let db_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO virtual_cards (id, user_id, vibed_card_id, livemode, card_type, label, status, wallet_method, activation_pending)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
    )
    .bind(db_id)
    .bind(user.id)
    .bind(&vibed_card_id)
    .bind(state.vibed.is_livemode())
    .bind(card_type)
    .bind(&label)
    .bind(status)
    .bind(wallet_method)
    .bind(activation_pending)
    .execute(&state.db)
    .await?;

    // Optional immediate first top-up (sandbox/prepaid API balance)
    let mut topup_resp = None;
    if let Some(amt) = req.first_topup_usd {
        let min_amt = if card_type == "online" { 5.0 } else { 10.0 };
        if amt >= min_amt {
            let t_idem = format!("first-topup-{vibed_card_id}");
            if let Ok((tr, _)) = state.vibed.topup_card(&vibed_card_id, amt, &t_idem).await {
                let bal = Decimal::from_f64(amt).unwrap_or(Decimal::ZERO);
                let _ = sqlx::query(
                    "UPDATE virtual_cards SET balance_usd = $1, first_topup_at = NOW(), updated_at = NOW() WHERE id = $2",
                )
                .bind(bal)
                .bind(db_id)
                .execute(&state.db)
                .await;
                topup_resp = Some(tr);
            }
        }
    }

    state.emit_telemetry(
        "cards_api",
        "Virtual Card Issued",
        format!(
            "Issued {} virtual card {} (livemode: {}, {}ms)",
            card_type,
            vibed_card_id,
            state.vibed.is_livemode(),
            meta.latency_ms
        ),
        "ok",
        Some(meta.latency_ms),
        Some(true),
    );

    Ok(Json(json!({
        "id": db_id,
        "vibed_card_id": vibed_card_id,
        "card": card,
        "topup": topup_resp,
        "meta": meta
    })))
}

#[derive(Deserialize)]
struct CreatePaymentReq {
    lending_signature: Option<String>,
    purpose: String, // "card" or "topup"
    card_id: Option<String>,
    card_type: Option<String>,
    amount_usd: f64,
    label: Option<String>,
    email: Option<String>,
    phone: Option<String>,
}

async fn create_payment(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Json(req): Json<CreatePaymentReq>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;

    let mut body = json!({
        "type": req.purpose,
        "amount_usd": req.amount_usd,
        "client_ref": user.client_ref
    });

    if req.purpose == "topup" {
        let cid = req
            .card_id
            .as_deref()
            .ok_or_else(|| AppError::BadRequest("card_id is required for topup payment".into()))?;
        verify_card_ownership(&state, user.id, cid).await?;
        body["card_id"] = json!(cid);
    } else if req.purpose == "card" {
        let ct = req.card_type.as_deref().unwrap_or("online");
        body["card_type"] = json!(ct);
        body["name"] = json!(req.label.as_deref().unwrap_or("DenPay Virtual Card"));
        if let Some(em) = &req.email {
            if !em.trim().is_empty() {
                body["email"] = json!(em.trim());
            }
        }
        if ct == "standard" {
            let clean_phone = validate_e164_phone(req.phone.as_deref().unwrap_or(""))
                .map_err(AppError::BadRequest)?;
            body["phone"] = json!(clean_phone);
        }
    } else {
        return Err(AppError::BadRequest(
            "purpose must be 'card' or 'topup'".into(),
        ));
    }

    let amount_dec = Decimal::from_f64(req.amount_usd)
        .filter(|n| n.is_sign_positive() && !n.is_zero() && n.round_dp(2) == *n)
        .ok_or_else(|| AppError::BadRequest("Invalid payment amount".into()))?;
    let mut ceiling = None;
    let idem = if let Some(sig) = &req.lending_signature {
        if req.purpose != "topup" || amount_dec < dec!(9) {
            return Err(AppError::BadRequest("Invalid lending top-up".into()));
        }
        let key = format!("lend-{}", crate::security::sha256_hex(sig));
        let received=sqlx::query_scalar::<_,Decimal>("UPDATE lending_activity a SET card_id=$1 FROM virtual_cards c WHERE a.user_id=$2 AND a.signature=$3 AND a.operation IN ('borrow','withdraw') AND a.usdc_received>0 AND c.vibed_card_id=$1 AND c.user_id=a.user_id AND NOT c.frozen AND NOT c.activation_pending AND c.status='active' AND (a.card_id IS NULL OR a.card_id=$1) AND trunc(a.usdc_received/1.10,2)=$4 AND NOT EXISTS(SELECT FROM payment_orders WHERE idempotency_key=$5) RETURNING a.usdc_received")
      .bind(&req.card_id).bind(user.id).bind(sig).bind(amount_dec).bind(&key).fetch_optional(&state.db).await?.ok_or_else(||AppError::Conflict("Proceeds unavailable or already reserved. Check Payments.".into()))?;
        ceiling = Some(received);
        key
    } else {
        format!("pay-{}-{}", user.id, Uuid::new_v4())
    };
    let (resp, meta) = state.vibed.create_payment(body, &idem).await?;
    let vibed_pay_id = resp["id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::Conflict("Missing payment ID".into()))?;
    let pay_amount = crate::settlement::amount(&resp["pay_amount"])?;
    if pay_amount <= Decimal::ZERO
        || ceiling.is_some_and(|n| pay_amount > n || pay_amount < amount_dec)
    {
        return Err(AppError::Conflict(
            "Payment amount outside available funds".into(),
        ));
    }
    let price_usd = resp
        .get("price_usd")
        .filter(|v| !v.is_null())
        .map(crate::settlement::amount)
        .transpose()?
        .unwrap_or(pay_amount);
    let fee_usd = resp
        .get("fee_usd")
        .filter(|v| !v.is_null())
        .map(crate::settlement::amount)
        .transpose()?
        .unwrap_or_default();

    sqlx::query(
        "INSERT INTO payment_orders (user_id, vibed_payment_id, idempotency_key, livemode, purpose, card_type, vibed_card_id, amount_usd, price_usd, fee_usd, pay_amount_usdc, pay_address, checkout_url, solana_pay_url, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'waiting')",
    )
    .bind(user.id)
    .bind(&vibed_pay_id)
    .bind(&idem)
    .bind(state.vibed.is_livemode())
    .bind(&req.purpose)
    .bind(&req.card_type)
    .bind(&req.card_id)
    .bind(amount_dec)
    .bind(price_usd)
    .bind(fee_usd)
    .bind(pay_amount)
    .bind(resp.get("pay_address").and_then(|v| v.as_str()).unwrap_or_default())
    .bind(resp.get("checkout_url").and_then(|v| v.as_str()))
    .bind(resp.get("solana_pay_url").and_then(|v| v.as_str()))
    .execute(&state.db)
    .await?;

    state.emit_telemetry(
        "payments",
        "Solana USDC Checkout Created",
        format!(
            "Payment {vibed_pay_id}: pay ${pay_amount} USDC to load ${amount_dec} onto virtual card"
        ),
        "ok",
        Some(meta.latency_ms),
        Some(true),
    );

    Ok(Json(json!({ "payment": resp, "meta": meta })))
}

async fn list_payments(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    let rows = sqlx::query(
        "SELECT vibed_payment_id, purpose, vibed_card_id, amount_usd, pay_amount_usdc, pay_address, checkout_url, solana_pay_url, status, created_at
         FROM payment_orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;

    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.get::<String, _>("vibed_payment_id"),
                "purpose": r.get::<String, _>("purpose"),
                "card_id": r.get::<Option<String>, _>("vibed_card_id"),
                "amount_usd": r.get::<Decimal, _>("amount_usd"),
                "pay_amount": r.get::<Decimal, _>("pay_amount_usdc"),
                "pay_address": r.get::<String, _>("pay_address"),
                "checkout_url": r.get::<Option<String>, _>("checkout_url"),
                "solana_pay_url": r.get::<Option<String>, _>("solana_pay_url"),
                "status": r.get::<String, _>("status"),
                "created_at": r.get::<chrono::DateTime<chrono::Utc>, _>("created_at")
            })
        })
        .collect();

    Ok(Json(json!({ "payments": list })))
}

async fn get_payment_status(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Path(payment_id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    let exists: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM payment_orders WHERE vibed_payment_id = $1 AND user_id = $2",
    )
    .bind(&payment_id)
    .bind(user.id)
    .fetch_optional(&state.db)
    .await?;
    if exists.is_none() {
        return Err(AppError::NotFound("Payment order not found".into()));
    }

    let (resp, meta) = state.vibed.get_payment(&payment_id).await?;
    settlement::sync(&state.db, &payment_id, &resp).await?;
    Ok(Json(json!({ "payment": resp, "meta": meta })))
}

async fn get_recovery_credits(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    let rows = sqlx::query(
        "SELECT id, amount_usd, reason, ref_vibed_id, created_at FROM user_credit_ledger WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;

    let mut total = Decimal::ZERO;
    let entries: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let amt: Decimal = r.get("amount_usd");
            total += amt;
            json!({
                "id": r.get::<Uuid, _>("id"),
                "amount_usd": amt,
                "reason": r.get::<String, _>("reason"),
                "ref_vibed_id": r.get::<String, _>("ref_vibed_id"),
                "created_at": r.get::<chrono::DateTime<chrono::Utc>, _>("created_at")
            })
        })
        .collect();

    Ok(Json(json!({
        "total_credit_usd": total.round_dp(2),
        "entries": entries
    })))
}

async fn get_card_details(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Path(card_id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    verify_card_ownership(&state, user.id, &card_id).await?;
    let (resp, meta) = state.vibed.get_card(&card_id, false).await?;

    let pending = resp
        .get("activation_pending")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let last4 = resp.get("last4").and_then(|v| v.as_str());
    let bal = resp
        .get("balance_usd")
        .and_then(|v| v.as_f64())
        .and_then(Decimal::from_f64);
    let frozen = resp
        .get("frozen")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    let _ = sqlx::query(
        "UPDATE virtual_cards SET activation_pending = $1, last4 = COALESCE($2, last4), balance_usd = COALESCE($3, balance_usd), frozen = $4, updated_at = NOW()
         WHERE vibed_card_id = $5 AND user_id = $6",
    )
    .bind(pending)
    .bind(last4)
    .bind(bal)
    .bind(frozen)
    .bind(&card_id)
    .bind(user.id)
    .execute(&state.db)
    .await;

    Ok(Json(json!({ "card": resp, "meta": meta })))
}

/// Ephemeral sensitive reveal — strict ownership, strict rate limit, Cache-Control: no-store, NEVER logged or stored.
async fn reveal_card_sensitive(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Path(card_id): Path<String>,
) -> Result<impl IntoResponse, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    verify_card_ownership(&state, user.id, &card_id).await?;

    state
        .limiter
        .check(&format!("reveal:{}", user.id), 6, Duration::from_secs(60))
        .map_err(|ra| AppError::RateLimited("Reveal rate limit exceeded.".into(), Some(ra)))?;

    let (resp, meta) = state.vibed.get_card(&card_id, true).await?;

    let mut resp_headers = HeaderMap::new();
    resp_headers.insert(
        "Cache-Control",
        HeaderValue::from_static("no-store, no-cache, must-revalidate, max-age=0"),
    );
    resp_headers.insert("Pragma", HeaderValue::from_static("no-cache"));

    Ok((resp_headers, Json(json!({ "card": resp, "meta": meta }))))
}

#[derive(Deserialize)]
struct TopupReq {
    amount_usd: f64,
}

async fn topup_card(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Path(card_id): Path<String>,
    Json(req): Json<TopupReq>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    verify_card_ownership(&state, user.id, &card_id).await?;

    let idem = format!("topup-{card_id}-{}", Uuid::new_v4());
    let (resp, meta) = state
        .vibed
        .topup_card(&card_id, req.amount_usd, &idem)
        .await?;

    let add = Decimal::from_f64(req.amount_usd).unwrap_or(Decimal::ZERO);
    let _ = sqlx::query(
        "UPDATE virtual_cards SET balance_usd = balance_usd + $1, first_topup_at = COALESCE(first_topup_at, NOW()), updated_at = NOW()
         WHERE vibed_card_id = $2 AND user_id = $3",
    )
    .bind(add)
    .bind(&card_id)
    .bind(user.id)
    .execute(&state.db)
    .await;

    state.emit_telemetry(
        "cards_api",
        "Virtual Card Top-Up Submitted",
        format!(
            "Topped up ${} on virtual card {card_id} ({}ms)",
            req.amount_usd, meta.latency_ms
        ),
        "ok",
        Some(meta.latency_ms),
        Some(true),
    );

    Ok(Json(json!({ "topup": resp, "meta": meta })))
}

async fn get_wallet_code(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Path(card_id): Path<String>,
) -> Result<impl IntoResponse, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    verify_card_ownership(&state, user.id, &card_id).await?;
    let idem = format!("wallet-link-{card_id}-{}", Uuid::new_v4());
    let (resp, meta) = state.vibed.wallet_code(&card_id, &idem).await?;

    let mut resp_headers = HeaderMap::new();
    resp_headers.insert(
        "Cache-Control",
        HeaderValue::from_static("no-store, max-age=0"),
    );
    Ok((resp_headers, Json(json!({ "wallet": resp, "meta": meta }))))
}

async fn freeze_card(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Path(card_id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    verify_card_ownership(&state, user.id, &card_id).await?;
    let idem = format!("freeze-{card_id}-{}", Uuid::new_v4());
    let (resp, meta) = state.vibed.freeze_card(&card_id, &idem).await?;

    sqlx::query(
        "UPDATE virtual_cards SET frozen = TRUE, status = 'frozen', updated_at = NOW() WHERE vibed_card_id = $1 AND user_id = $2",
    )
    .bind(&card_id)
    .bind(user.id)
    .execute(&state.db)
    .await?;

    state.emit_telemetry(
        "cards_api",
        "Virtual Card Frozen",
        format!("Manual freeze on {card_id} ({}ms)", meta.latency_ms),
        "warn",
        Some(meta.latency_ms),
        Some(true),
    );
    Ok(Json(json!({ "card": resp, "meta": meta })))
}

async fn unfreeze_card(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Path(card_id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    verify_card_ownership(&state, user.id, &card_id).await?;
    let idem = format!("unfreeze-{card_id}-{}", Uuid::new_v4());
    let (resp, meta) = state.vibed.unfreeze_card(&card_id, &idem).await?;

    sqlx::query(
        "UPDATE virtual_cards SET frozen = FALSE, frozen_by_risk_engine = FALSE, status = 'active', updated_at = NOW() WHERE vibed_card_id = $1 AND user_id = $2",
    )
    .bind(&card_id)
    .bind(user.id)
    .execute(&state.db)
    .await?;

    state.emit_telemetry(
        "cards_api",
        "Virtual Card Unfrozen",
        format!("Card {card_id} re-enabled ({}ms)", meta.latency_ms),
        "ok",
        Some(meta.latency_ms),
        Some(true),
    );
    Ok(Json(json!({ "card": resp, "meta": meta })))
}

async fn get_card_transactions(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Path(card_id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    verify_card_ownership(&state, user.id, &card_id).await?;
    let (resp, meta) = state.vibed.card_transactions(&card_id).await?;
    Ok(Json(json!({ "transactions": resp, "meta": meta })))
}

async fn get_card_codes(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Path(card_id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    verify_card_ownership(&state, user.id, &card_id).await?;
    let (resp, meta) = state.vibed.card_codes(&card_id).await?;
    Ok(Json(json!({ "codes": resp, "meta": meta })))
}

// --- Sandbox Simulation Controls ---

async fn sandbox_pay(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Path(payment_id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    let own:bool=sqlx::query_scalar("SELECT EXISTS(SELECT FROM payment_orders WHERE vibed_payment_id=$1 AND user_id=$2 AND NOT livemode)").bind(&payment_id).bind(user.id).fetch_one(&state.db).await?;
    if !own {
        return Err(AppError::NotFound("Payment order not found".into()));
    }
    let (resp, meta) = state
        .vibed
        .sandbox_pay_payment(&payment_id, &format!("sb-pay-{payment_id}"))
        .await?;
    let (p_status, _) = state.vibed.get_payment(&payment_id).await?;
    settlement::sync(&state.db, &payment_id, &p_status).await?;
    Ok(Json(
        json!({ "result": resp, "payment": p_status, "meta": meta }),
    ))
}

async fn sandbox_activate(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Path(card_id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    verify_card_ownership(&state, user.id, &card_id).await?;
    let idem = format!("sb-act-{card_id}-{}", Uuid::new_v4());
    let (resp, meta) = state.vibed.sandbox_activate_card(&card_id, &idem).await?;

    let _ = sqlx::query(
        "UPDATE virtual_cards SET activation_pending = FALSE, status = 'active', updated_at = NOW() WHERE vibed_card_id = $1 AND user_id = $2",
    )
    .bind(&card_id)
    .bind(user.id)
    .execute(&state.db)
    .await;

    state.emit_telemetry(
        "sandbox",
        "Sandbox Virtual Card Activated",
        format!("Card {card_id} activated instantly ({}ms)", meta.latency_ms),
        "ok",
        Some(meta.latency_ms),
        Some(true),
    );

    Ok(Json(json!({ "result": resp, "meta": meta })))
}

#[derive(Deserialize)]
struct SandboxSpendReq {
    amount_usd: f64,
    merchant: String,
    outcome: Option<String>,
}

async fn sandbox_spend(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Path(card_id): Path<String>,
    Json(req): Json<SandboxSpendReq>,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    let (_db_card_id, is_frozen): (Uuid, bool) = {
        let row = sqlx::query(
            "SELECT id, frozen FROM virtual_cards WHERE vibed_card_id = $1 AND user_id = $2",
        )
        .bind(&card_id)
        .bind(user.id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Virtual card not found".into()))?;
        (row.get("id"), row.get("frozen"))
    };

    // If card is frozen by circuit breaker or user, outcome is forced declined!
    let outcome = if is_frozen {
        "declined"
    } else {
        req.outcome.as_deref().unwrap_or("approved")
    };

    if req.amount_usd <= 0.0 {
        return Err(AppError::BadRequest("Positive amount required".into()));
    }
    let idem = format!("sb-spend-{card_id}-{}", Uuid::new_v4());
    let (resp, meta) = state
        .vibed
        .sandbox_card_transaction(&card_id, req.amount_usd, &req.merchant, outcome, &idem)
        .await?;

    let item = resp.get("transaction").unwrap_or(&resp);
    let id = item["id"]
        .as_str()
        .ok_or_else(|| AppError::Conflict("Purchase awaiting webhook".into()))?;
    let outcome = item["status"].as_str().unwrap_or(outcome);
    let mut tx = state.db.begin().await?;
    let (_, _, dca_result) = settlement::purchase(
        &mut tx,
        settlement::Purchase {
            card: &card_id,
            id,
            merchant: &req.merchant,
            usd: settlement::amount(&json!(req.amount_usd))?,
            status: outcome,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({
        "transaction": resp,
        "effective_outcome": outcome,
        "blocked_by_circuit_breaker": is_frozen,
        "dca_accrual": dca_result,
        "meta": meta
    })))
}

async fn verify_card_ownership(
    state: &AppState,
    user_id: Uuid,
    vibed_card_id: &str,
) -> Result<Uuid, AppError> {
    let row: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM virtual_cards WHERE vibed_card_id = $1 AND user_id = $2",
    )
    .bind(vibed_card_id)
    .bind(user_id)
    .fetch_optional(&state.db)
    .await?;

    row.ok_or_else(|| AppError::NotFound("Virtual card not found".into()))
}
