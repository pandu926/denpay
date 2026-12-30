mod config;
mod error;
mod routes;
mod security;
mod services;
mod state;
mod workers;

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, atomic::AtomicBool};

use axum::{Router, http::HeaderValue};
use sqlx::postgres::PgPoolOptions;
use tokio::sync::broadcast;
use tower_http::{
    compression::CompressionLayer,
    services::{ServeDir, ServeFile},
    set_header::SetResponseHeaderLayer,
    trace::TraceLayer,
};
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

use crate::config::AppConfig;
use crate::security::SlidingWindowLimiter;
use crate::services::{
    bridge::BridgeAggregator, solana::SolanaRpcClient, telegram::TelegramClient,
    terminal_intel::VibedTerminalServerClient, vibed::VibedClient,
};
use crate::state::AppState;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::registry()
        .with(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "denpay_server=info,tower_http=info".into()),
        )
        .with(tracing_subscriber::fmt::layer().json())
        .init();

    let cfg = Arc::new(AppConfig::from_env()?);
    tracing::info!(
        app_url = %cfg.app_url,
        bind_addr = %cfg.bind_addr,
        vibed_mode = %cfg.vibed_mode,
        "starting_denpay_server"
    );

    let db = PgPoolOptions::new()
        .max_connections(20)
        .connect(cfg.database_url.expose())
        .await?;

    sqlx::migrate!("../../migrations").run(&db).await?;
    tracing::info!("postgres_migrations_applied");

    let vibed = Arc::new(VibedClient::new(
        cfg.vibed_base_url.clone(),
        cfg.active_vibed_key().clone(),
        cfg.is_live_mode(),
    ));
    let terminal_intel = Arc::new(VibedTerminalServerClient::new(
        cfg.vibed_base_url.clone(),
        cfg.vibed_terminal_key.clone(),
    ));
    let bridge = Arc::new(BridgeAggregator::new());
    let solana = Arc::new(SolanaRpcClient::new(
        cfg.solana_rpc_primary.clone(),
        cfg.solana_rpc_fallback.clone(),
        cfg.denpay_token_mint.clone(),
    ));
    let telegram = Arc::new(TelegramClient::new(cfg.telegram_bot_token.clone()));
    let limiter = Arc::new(SlidingWindowLimiter::new());
    let (telemetry_tx, _) = broadcast::channel(256);

    // Ensure Telegram webhook is registered when running in production with public HTTPS URL
    if cfg.app_url.starts_with("https://") && telegram.is_configured() {
        let tg = telegram.clone();
        let url = format!("{}/webhooks/telegram", cfg.app_url.trim_end_matches('/'));
        let sec = cfg.telegram_webhook_secret.expose().to_string();
        tokio::spawn(async move {
            if let Err(e) = tg.set_webhook(&url, &sec).await {
                tracing::warn!(error = %e, "telegram_set_webhook_failed");
            }
        });
    }

    let state = AppState {
        config: cfg.clone(),
        db,
        vibed,
        terminal_intel,
        bridge,
        solana,
        telegram,
        limiter,
        telemetry_tx,
        card_issuance_paused: Arc::new(AtomicBool::new(cfg.card_issuance_paused)),
    };

    workers::spawn_background_workers(state.clone());

    let dist_dir = PathBuf::from(&cfg.frontend_dist_dir);
    let index_file = dist_dir.join("index.html");
    let spa_service = ServeDir::new(&dist_dir).not_found_service(ServeFile::new(index_file));

    let app = Router::new()
        .merge(routes::telemetry::router())
        .merge(routes::auth::router())
        .merge(routes::vault::router())
        .merge(routes::cards::router())
        .merge(routes::bridge::router())
        .merge(routes::webhooks::router())
        .fallback_service(spa_service)
        .with_state(state)
        .layer(CompressionLayer::new())
        .layer(TraceLayer::new_for_http())
        .layer(SetResponseHeaderLayer::if_not_present(
            axum::http::header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            axum::http::header::X_FRAME_OPTIONS,
            HeaderValue::from_static("SAMEORIGIN"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            axum::http::header::REFERRER_POLICY,
            HeaderValue::from_static("strict-origin-when-cross-origin"),
        ));

    let addr: SocketAddr = cfg.bind_addr.parse()?;
    let listener = tokio::net::TcpListener::bind(addr).await?;
    tracing::info!(%addr, "denpay_server_listening");

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;

    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        let mut sig = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("SIGTERM handler");
        sig.recv().await;
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    tracing::info!("graceful_shutdown_triggered");
}
