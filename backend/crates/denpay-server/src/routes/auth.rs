use axum::{
    Json, Router,
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
use axum_extra::extract::cookie::{Cookie, CookieJar, SameSite};
use chrono::{Duration, Utc};
use rand::Rng;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use crate::error::AppError;
use crate::security::{sha256_hex, sign_telegram_link_token, verify_solana_siws};
use crate::state::AppState;

pub const SESSION_COOKIE_NAME: &str = "denpay_session";
pub const DEMO_HEADER_NAME: &str = "x-denpay-demo-id";

#[derive(Debug, Clone, Serialize)]
pub struct ResolvedUser {
    pub id: Uuid,
    pub wallet_address: Option<String>,
    pub client_ref: String,
    pub is_demo: bool,
    pub holder_tier: String,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/auth/nonce", post(create_nonce))
        .route("/api/auth/verify", post(verify_siws))
        .route("/api/auth/demo", post(init_demo_session))
        .route("/api/auth/me", get(get_me))
        .route("/api/auth/logout", post(logout))
        .route("/api/telegram/link-token", post(create_telegram_link))
        .route("/api/solana/wallet/{address}", get(get_wallet_snapshot))
}

/// Resolves either an authenticated SIWS user (from HttpOnly cookie) OR an isolated sandbox demo user.
/// Strict multi-tenant isolation: demo sessions can ONLY access their own demo user_id.
pub async fn resolve_user(
    state: &AppState,
    jar: &CookieJar,
    headers: &HeaderMap,
) -> Result<ResolvedUser, AppError> {
    // 1. Check authenticated session cookie first
    if let Some(cookie) = jar.get(SESSION_COOKIE_NAME) {
        let token_hash = sha256_hex(cookie.value());
        let row = sqlx::query(
            "SELECT u.id, u.wallet_address, u.client_ref, u.is_demo, u.holder_tier
             FROM auth_sessions s
             JOIN users u ON u.id = s.user_id
             WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > NOW()",
        )
        .bind(&token_hash)
        .fetch_optional(&state.db)
        .await?;

        if let Some(r) = row {
            return Ok(ResolvedUser {
                id: r.get("id"),
                wallet_address: r.get("wallet_address"),
                client_ref: r.get("client_ref"),
                is_demo: r.get("is_demo"),
                holder_tier: r.get("holder_tier"),
            });
        }
    }

    if state.config.is_live_mode() {
        return Err(AppError::Unauthorized("Sign in with Solana".into()));
    }
    // 2. Fallback to isolated Demo Session (only allowed if x-denpay-demo-id is provided)
    if let Some(demo_raw) = headers.get(DEMO_HEADER_NAME).and_then(|v| v.to_str().ok()) {
        let sanitized: String = demo_raw
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .take(40)
            .collect();
        if sanitized.len() >= 8 {
            let client_ref = format!("demo_{sanitized}");
            return ensure_demo_user(state, &client_ref).await;
        }
    }

    Err(AppError::Unauthorized(
        "Connect your Solana wallet or launch Judge Demo Mode to continue.".into(),
    ))
}

pub async fn ensure_demo_user(
    state: &AppState,
    client_ref: &str,
) -> Result<ResolvedUser, AppError> {
    let existing = sqlx::query(
        "SELECT id, wallet_address, client_ref, is_demo, holder_tier FROM users WHERE client_ref = $1 AND is_demo = TRUE",
    )
    .bind(client_ref)
    .fetch_optional(&state.db)
    .await?;

    if let Some(r) = existing {
        return Ok(ResolvedUser {
            id: r.get("id"),
            wallet_address: r.get("wallet_address"),
            client_ref: r.get("client_ref"),
            is_demo: true,
            holder_tier: r.get("holder_tier"),
        });
    }

    let user_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO users (id, client_ref, is_demo, holder_tier) VALUES ($1, $2, TRUE, 'holder') ON CONFLICT (client_ref) DO NOTHING",
    )
    .bind(user_id)
    .bind(client_ref)
    .execute(&state.db)
    .await?;

    let row = sqlx::query(
        "SELECT id, wallet_address, client_ref, is_demo, holder_tier FROM users WHERE client_ref = $1",
    )
    .bind(client_ref)
    .fetch_one(&state.db)
    .await?;
    let actual_id: Uuid = row.get("id");

    sqlx::query(
        "INSERT INTO vault_profiles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING",
    )
    .bind(actual_id)
    .execute(&state.db)
    .await?;

    Ok(ResolvedUser {
        id: actual_id,
        wallet_address: row.get("wallet_address"),
        client_ref: row.get("client_ref"),
        is_demo: true,
        holder_tier: row.get("holder_tier"),
    })
}

#[derive(Deserialize)]
struct NonceRequest {
    wallet_address: String,
}

async fn create_nonce(
    State(state): State<AppState>,
    Json(req): Json<NonceRequest>,
) -> Result<Json<Value>, AppError> {
    let wallet = req.wallet_address.trim();
    if wallet.len() < 32 || wallet.len() > 48 {
        return Err(AppError::BadRequest("Invalid Solana wallet address".into()));
    }

    let nonce: String = {
        let mut rng = rand::thread_rng();
        let bytes: [u8; 16] = rng.r#gen();
        hex::encode(bytes)
    };
    let expires_at = Utc::now() + Duration::minutes(5);

    sqlx::query("INSERT INTO auth_nonces (nonce, wallet_address, expires_at) VALUES ($1, $2, $3)")
        .bind(&nonce)
        .bind(wallet)
        .bind(expires_at)
        .execute(&state.db)
        .await?;

    let message = format!(
        "Sign in to DenPay ({})\nWallet: {}\nNonce: {}\nIssued At: {}",
        state.config.app_url,
        wallet,
        nonce,
        Utc::now().to_rfc3339()
    );

    sqlx::query("UPDATE auth_nonces SET signing_message=$1 WHERE nonce=$2")
        .bind(&message)
        .bind(&nonce)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({
        "nonce": nonce,
        "message": message,
        "expires_at": expires_at
    })))
}

#[derive(Deserialize)]
struct VerifyRequest {
    wallet_address: String,
    nonce: String,
    message: String,
    signature: String,
}

async fn verify_siws(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Json(req): Json<VerifyRequest>,
) -> Result<(CookieJar, Json<Value>), AppError> {
    let wallet = req.wallet_address.trim();
    if !req.message.contains(&req.nonce) || !req.message.contains(wallet) {
        return Err(AppError::Unauthorized("SIWS message mismatch".into()));
    }

    // Consume nonce atomically (single-use)
    let consumed = sqlx::query(
        "UPDATE auth_nonces SET used_at = NOW() WHERE nonce = $1 AND wallet_address = $2 AND signing_message=$3 AND used_at IS NULL AND expires_at > NOW() RETURNING nonce",
    )
    .bind(&req.nonce)
    .bind(wallet).bind(&req.message)
    .fetch_optional(&state.db)
    .await?;

    if consumed.is_none() {
        return Err(AppError::Unauthorized(
            "Nonce invalid, expired, or already used".into(),
        ));
    }

    if !verify_solana_siws(wallet, &req.message, &req.signature) {
        return Err(AppError::Unauthorized(
            "Invalid Solana Ed25519 signature".into(),
        ));
    }

    // Upsert user + read holder tier from Solana RPC
    let client_ref = format!("sol_{}", &wallet[..wallet.len().min(16)]);
    let snap = state.solana.get_wallet_snapshot(wallet).await.ok();
    let tier = snap
        .as_ref()
        .map(|s| s.holder_tier.as_str())
        .unwrap_or("public");
    let token_bal = snap
        .as_ref()
        .map(|s| s.denpay_token_balance)
        .unwrap_or_default();

    let user_row = sqlx::query(
        "INSERT INTO users (wallet_address, client_ref, is_demo, holder_tier, denpay_token_balance)
         VALUES ($1, $2, FALSE, $3, $4)
         ON CONFLICT (wallet_address) DO UPDATE
         SET holder_tier = EXCLUDED.holder_tier, denpay_token_balance = EXCLUDED.denpay_token_balance, updated_at = NOW()
         RETURNING id, wallet_address, client_ref, is_demo, holder_tier",
    )
    .bind(wallet)
    .bind(&client_ref)
    .bind(tier)
    .bind(token_bal)
    .fetch_one(&state.db)
    .await?;

    let user_id: Uuid = user_row.get("id");
    sqlx::query(
        "INSERT INTO vault_profiles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING",
    )
    .bind(user_id)
    .execute(&state.db)
    .await?;

    let raw_token: String = {
        let mut rng = rand::thread_rng();
        let bytes: [u8; 32] = rng.r#gen();
        hex::encode(bytes)
    };
    let token_hash = sha256_hex(&raw_token);
    let expires_at = Utc::now() + Duration::days(7);
    let ua = headers
        .get("user-agent")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");

    sqlx::query(
        "INSERT INTO auth_sessions (user_id, token_hash, user_agent, expires_at) VALUES ($1, $2, $3, $4)",
    )
    .bind(user_id)
    .bind(&token_hash)
    .bind(ua)
    .bind(expires_at)
    .execute(&state.db)
    .await?;

    let cookie = Cookie::build((SESSION_COOKIE_NAME, raw_token))
        .path("/")
        .http_only(true)
        .secure(state.config.app_url.starts_with("https://"))
        .same_site(SameSite::Lax)
        .max_age(time::Duration::days(7))
        .build();

    state.emit_telemetry(
        "auth",
        "SIWS Wallet Authenticated",
        format!("Verified Ed25519 signature for {}", &wallet[..8]),
        "ok",
        None,
        Some(true),
    );

    Ok((
        jar.add(cookie),
        Json(json!({
            "user": {
                "id": user_id,
                "wallet_address": wallet,
                "client_ref": client_ref,
                "is_demo": false,
                "holder_tier": tier
            }
        })),
    ))
}

async fn init_demo_session(State(state): State<AppState>) -> Result<Json<Value>, AppError> {
    if state.config.is_live_mode() {
        return Err(AppError::Forbidden("Demo unavailable in live mode".into()));
    }
    let demo_id: String = {
        let mut rng = rand::thread_rng();
        let bytes: [u8; 8] = rng.r#gen();
        hex::encode(bytes)
    };
    let client_ref = format!("demo_{demo_id}");
    let user = ensure_demo_user(&state, &client_ref).await?;
    Ok(Json(json!({
        "demo_id": demo_id,
        "user": user
    })))
}

async fn get_me(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    let tg_linked: Option<String> = sqlx::query_scalar(
        "SELECT telegram_username FROM telegram_links WHERE user_id = $1 LIMIT 1",
    )
    .bind(user.id)
    .fetch_optional(&state.db)
    .await?
    .flatten();

    Ok(Json(json!({
        "user": user,
        "telegram_linked": tg_linked.is_some(),
        "telegram_username": tg_linked
    })))
}

async fn logout(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<(CookieJar, StatusCode), AppError> {
    if let Some(c) = jar.get(SESSION_COOKIE_NAME) {
        let h = sha256_hex(c.value());
        let _ = sqlx::query("UPDATE auth_sessions SET revoked_at = NOW() WHERE token_hash = $1")
            .bind(&h)
            .execute(&state.db)
            .await;
    }
    Ok((
        jar.remove(Cookie::from(SESSION_COOKIE_NAME)),
        StatusCode::NO_CONTENT,
    ))
}

async fn create_telegram_link(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
) -> Result<Json<Value>, AppError> {
    let user = resolve_user(&state, &jar, &headers).await?;
    let exp = (Utc::now() + Duration::minutes(10)).timestamp();
    let tok = sign_telegram_link_token(
        state.config.session_secret.expose(),
        &user.id.to_string(),
        exp,
    );
    // Telegram deep-link start parameter accepts A-Z a-z 0-9 _ - (up to 64 chars) -> use short DB/base64 or hex!
    // Store short 24-char nonce mapping for clean Telegram /start payload
    let short_code: String = {
        let mut rng = rand::thread_rng();
        let bytes: [u8; 12] = rng.r#gen();
        hex::encode(bytes)
    };
    sqlx::query("INSERT INTO auth_nonces (nonce, wallet_address, expires_at) VALUES ($1, $2, $3)")
        .bind(format!("tglink_{short_code}"))
        .bind(user.id.to_string())
        .bind(Utc::now() + Duration::minutes(10))
        .execute(&state.db)
        .await?;

    let deep_link = format!(
        "https://t.me/{}?start=link_{}",
        state.config.telegram_bot_username, short_code
    );
    Ok(Json(json!({
        "deep_link": deep_link,
        "bot_username": state.config.telegram_bot_username,
        "signed_proof_preview": &tok[..24],
        "expires_in_seconds": 600
    })))
}

async fn get_wallet_snapshot(
    State(state): State<AppState>,
    axum::extract::Path(address): axum::extract::Path<String>,
) -> Result<Json<Value>, AppError> {
    if address.len() < 32 || address.len() > 48 {
        return Err(AppError::BadRequest("Invalid Solana address".into()));
    }
    let snap = state
        .solana
        .get_wallet_snapshot(&address)
        .await
        .map_err(AppError::Internal)?;
    Ok(Json(json!(snap)))
}
