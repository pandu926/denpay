use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use tokio::sync::broadcast;

use crate::config::AppConfig;
use crate::security::SlidingWindowLimiter;
use crate::services::{
    bridge::BridgeAggregator, solana::SolanaRpcClient, telegram::TelegramClient,
    terminal_intel::VibedTerminalServerClient, vibed::VibedClient,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TelemetryEvent {
    pub id: String,
    pub category: String,
    pub title: String,
    pub detail: String,
    pub status: String,
    pub latency_ms: Option<u64>,
    pub verified: Option<bool>,
    pub timestamp: DateTime<Utc>,
}

#[derive(Clone)]
pub struct AppState {
    pub config: Arc<AppConfig>,
    pub db: PgPool,
    pub vibed: Arc<VibedClient>,
    pub terminal_intel: Arc<VibedTerminalServerClient>,
    pub bridge: Arc<BridgeAggregator>,
    pub solana: Arc<SolanaRpcClient>,
    pub telegram: Arc<TelegramClient>,
    pub limiter: Arc<SlidingWindowLimiter>,
    pub telemetry_tx: broadcast::Sender<TelemetryEvent>,
    pub card_issuance_paused: Arc<AtomicBool>,
}

impl AppState {
    pub fn emit_telemetry(
        &self,
        category: &str,
        title: &str,
        detail: impl Into<String>,
        status: &str,
        latency_ms: Option<u64>,
        verified: Option<bool>,
    ) {
        let evt = TelemetryEvent {
            id: uuid::Uuid::new_v4().to_string(),
            category: category.to_string(),
            title: title.to_string(),
            detail: detail.into(),
            status: status.to_string(),
            latency_ms,
            verified,
            timestamp: Utc::now(),
        };
        let _ = self.telemetry_tx.send(evt);
    }

    pub fn is_card_issuance_paused(&self) -> bool {
        self.card_issuance_paused.load(Ordering::Relaxed)
    }

    pub fn set_card_issuance_paused(&self, paused: bool) {
        self.card_issuance_paused.store(paused, Ordering::Relaxed);
    }
}
