use std::time::{Duration, Instant};

use axum::http::StatusCode;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::config::SecretString;
use crate::error::AppError;

#[derive(Clone)]
pub struct VibedClient {
    http: Client,
    base_url: String,
    api_key: SecretString,
    livemode: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VibedCallMeta {
    pub latency_ms: u64,
    pub status: u16,
    pub idempotency_key: Option<String>,
}

impl VibedClient {
    pub fn new(base_url: String, api_key: SecretString, livemode: bool) -> Self {
        let http = Client::builder()
            .timeout(Duration::from_secs(20))
            .user_agent("DenPay-Server/1.0")
            .build()
            .expect("reqwest client");
        Self {
            http,
            base_url: base_url.trim_end_matches('/').to_string(),
            api_key,
            livemode,
        }
    }

    pub fn is_livemode(&self) -> bool {
        self.livemode
    }

    async fn send_json(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<Value>,
        idempotency_key: Option<&str>,
        require_auth: bool,
    ) -> Result<(Value, VibedCallMeta), AppError> {
        let url = format!("{}{}", self.base_url, path);
        let started = Instant::now();

        let mut req = self.http.request(method, &url);
        if require_auth {
            if self.api_key.is_empty() {
                return Err(AppError::Internal("Vibed API key not configured".into()));
            }
            req = req.header("Authorization", format!("Bearer {}", self.api_key.expose()));
        }
        if let Some(idem) = idempotency_key {
            req = req.header("Idempotency-Key", idem);
        }
        if let Some(b) = body {
            req = req.json(&b);
        }

        let resp = req
            .send()
            .await
            .map_err(|e| AppError::upstream(StatusCode::BAD_GATEWAY, "UPSTREAM_UNREACHABLE", e.to_string(), Some(3)))?;

        let latency_ms = started.elapsed().as_millis() as u64;
        let status = resp.status();
        let retry_after = resp
            .headers()
            .get("Retry-After")
            .and_then(|h| h.to_str().ok())
            .and_then(|s| s.parse::<u64>().ok());

        let text = resp.text().await.unwrap_or_default();
        let parsed: Value = serde_json::from_str(&text).unwrap_or_else(|_| json!({ "raw": text }));

        if !status.is_success() {
            let code = parsed
                .pointer("/error/code")
                .and_then(|v| v.as_str())
                .unwrap_or("VIBED_ERROR")
                .to_string();
            let message = parsed
                .pointer("/error/message")
                .and_then(|v| v.as_str())
                .unwrap_or("Vibed API returned an error")
                .to_string();

            let mapped_status = StatusCode::from_u16(status.as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
            return Err(AppError::upstream(mapped_status, code, message, retry_after));
        }

        Ok((
            parsed,
            VibedCallMeta {
                latency_ms,
                status: status.as_u16(),
                idempotency_key: idempotency_key.map(|s| s.to_string()),
            },
        ))
    }

    pub async fn get_pricing(&self) -> Result<(Value, VibedCallMeta), AppError> {
        self.send_json(reqwest::Method::GET, "/api/v1/pricing", None, None, false)
            .await
    }

    pub async fn get_balance(&self) -> Result<(Value, VibedCallMeta), AppError> {
        self.send_json(reqwest::Method::GET, "/api/v1/balance", None, None, true)
            .await
    }

    pub async fn get_ledger(&self, limit: u32) -> Result<(Value, VibedCallMeta), AppError> {
        let p = format!("/api/v1/ledger?limit={}", limit.clamp(1, 500));
        self.send_json(reqwest::Method::GET, &p, None, None, true).await
    }

    pub async fn issue_card(
        &self,
        body: Value,
        idempotency_key: &str,
    ) -> Result<(Value, VibedCallMeta), AppError> {
        self.send_json(
            reqwest::Method::POST,
            "/api/v1/cards",
            Some(body),
            Some(idempotency_key),
            true,
        )
        .await
    }

    pub async fn list_cards(&self, client_ref: Option<&str>) -> Result<(Value, VibedCallMeta), AppError> {
        let p = match client_ref {
            Some(r) => format!("/api/v1/cards?client_ref={}", urlencoding::encode(r)),
            None => "/api/v1/cards".to_string(),
        };
        self.send_json(reqwest::Method::GET, &p, None, None, true).await
    }

    pub async fn get_card(&self, card_id: &str, reveal: bool) -> Result<(Value, VibedCallMeta), AppError> {
        let p = if reveal {
            format!("/api/v1/cards/{card_id}?reveal=true")
        } else {
            format!("/api/v1/cards/{card_id}")
        };
        self.send_json(reqwest::Method::GET, &p, None, None, true).await
    }

    pub async fn topup_card(
        &self,
        card_id: &str,
        amount_usd: f64,
        idempotency_key: &str,
    ) -> Result<(Value, VibedCallMeta), AppError> {
        let p = format!("/api/v1/cards/{card_id}/topup");
        self.send_json(
            reqwest::Method::POST,
            &p,
            Some(json!({ "amount": amount_usd })),
            Some(idempotency_key),
            true,
        )
        .await
    }

    pub async fn freeze_card(
        &self,
        card_id: &str,
        idempotency_key: &str,
    ) -> Result<(Value, VibedCallMeta), AppError> {
        let p = format!("/api/v1/cards/{card_id}/freeze");
        self.send_json(reqwest::Method::POST, &p, Some(json!({})), Some(idempotency_key), true)
            .await
    }

    pub async fn unfreeze_card(
        &self,
        card_id: &str,
        idempotency_key: &str,
    ) -> Result<(Value, VibedCallMeta), AppError> {
        let p = format!("/api/v1/cards/{card_id}/unfreeze");
        self.send_json(reqwest::Method::POST, &p, Some(json!({})), Some(idempotency_key), true)
            .await
    }

    pub async fn wallet_code(
        &self,
        card_id: &str,
        idempotency_key: &str,
    ) -> Result<(Value, VibedCallMeta), AppError> {
        let p = format!("/api/v1/cards/{card_id}/wallet-code");
        self.send_json(reqwest::Method::POST, &p, Some(json!({})), Some(idempotency_key), true)
            .await
    }

    pub async fn card_transactions(&self, card_id: &str) -> Result<(Value, VibedCallMeta), AppError> {
        let p = format!("/api/v1/cards/{card_id}/transactions");
        self.send_json(reqwest::Method::GET, &p, None, None, true).await
    }

    pub async fn card_codes(&self, card_id: &str) -> Result<(Value, VibedCallMeta), AppError> {
        let p = format!("/api/v1/cards/{card_id}/codes");
        self.send_json(reqwest::Method::GET, &p, None, None, true).await
    }

    pub async fn create_payment(
        &self,
        body: Value,
        idempotency_key: &str,
    ) -> Result<(Value, VibedCallMeta), AppError> {
        self.send_json(
            reqwest::Method::POST,
            "/api/v1/payments",
            Some(body),
            Some(idempotency_key),
            true,
        )
        .await
    }

    pub async fn get_payment(&self, payment_id: &str) -> Result<(Value, VibedCallMeta), AppError> {
        let p = format!("/api/v1/payments/{payment_id}");
        self.send_json(reqwest::Method::GET, &p, None, None, true).await
    }

    // --- Sandbox Simulation Endpoints (only valid with vbd_test_ key) ---

    pub async fn sandbox_pay_payment(
        &self,
        payment_id: &str,
        idempotency_key: &str,
    ) -> Result<(Value, VibedCallMeta), AppError> {
        if self.livemode {
            return Err(AppError::Forbidden("Sandbox endpoints disabled in live mode".into()));
        }
        let p = format!("/api/v1/sandbox/payments/{payment_id}/pay");
        self.send_json(reqwest::Method::POST, &p, Some(json!({})), Some(idempotency_key), true)
            .await
    }

    pub async fn sandbox_activate_card(
        &self,
        card_id: &str,
        idempotency_key: &str,
    ) -> Result<(Value, VibedCallMeta), AppError> {
        if self.livemode {
            return Err(AppError::Forbidden("Sandbox endpoints disabled in live mode".into()));
        }
        let p = format!("/api/v1/sandbox/cards/{card_id}/activate");
        self.send_json(reqwest::Method::POST, &p, Some(json!({})), Some(idempotency_key), true)
            .await
    }

    pub async fn sandbox_card_transaction(
        &self,
        card_id: &str,
        amount_usd: f64,
        merchant: &str,
        outcome: &str,
        idempotency_key: &str,
    ) -> Result<(Value, VibedCallMeta), AppError> {
        if self.livemode {
            return Err(AppError::Forbidden("Sandbox endpoints disabled in live mode".into()));
        }
        let p = format!("/api/v1/sandbox/cards/{card_id}/transactions");
        self.send_json(
            reqwest::Method::POST,
            &p,
            Some(json!({
                "amount_usd": amount_usd,
                "merchant": merchant,
                "outcome": outcome
            })),
            Some(idempotency_key),
            true,
        )
        .await
    }
}
