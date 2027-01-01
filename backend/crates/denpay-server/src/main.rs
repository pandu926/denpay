mod config;
mod error;
mod routes;
mod security;
mod services;
mod settlement;
mod state;
mod trades;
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

    let live = cfg.is_live_mode();
    if cfg.vibed_mode != "sandbox"
        || live
        || cfg.active_vibed_key().expose().starts_with("vbd_live_")
    {
        return Err("This build requires Vibed Sandbox".into());
    }
    let db = PgPoolOptions::new()
        .max_connections(20)
        .connect(cfg.database_url.expose())
        .await?;

    sqlx::migrate!("../../migrations").run(&db).await?;
    let incompatible:bool=sqlx::query_scalar("SELECT EXISTS(SELECT FROM virtual_cards WHERE livemode!=$1 UNION ALL SELECT FROM payment_orders WHERE livemode!=$1 UNION ALL SELECT FROM users WHERE is_demo AND $1)").bind(live).fetch_one(&db).await?;
    if incompatible {
        return Err("Use separate databases for live and sandbox".into());
    }
    sqlx::query("INSERT INTO deployment_mode(live) VALUES($1) ON CONFLICT DO NOTHING")
        .bind(live)
        .execute(&db)
        .await?;
    if sqlx::query_scalar::<_, bool>("SELECT live FROM deployment_mode")
        .fetch_one(&db)
        .await?
        != live
    {
        return Err("Database mode mismatch".into());
    }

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

    let dist_dir = PathBuf::from(&cfg.frontend_dist_dir);
    let index_file = dist_dir.join("index.html");
    let spa_service = ServeDir::new(&dist_dir).not_found_service(ServeFile::new(&index_file));

    let app = Router::new()
        .route(
            "/lending",
            axum::routing::get(|| async { axum::response::Redirect::temporary("/app#lending") }),
        )
        .route(
            "/lending/",
            axum::routing::get(|| async { axum::response::Redirect::temporary("/app#lending") }),
        )
        .route_service("/app", ServeFile::new(&index_file))
        .route_service("/app/", ServeFile::new(&index_file))
        .route_service("/smart-account", ServeFile::new(&index_file))
        .route_service("/smart-account/", ServeFile::new(&index_file))
        .route_service("/demo", ServeFile::new(&index_file))
        .route_service("/demo/", ServeFile::new(&index_file))
        .route_service("/benchmarks", ServeFile::new(&index_file))
        .route_service("/benchmarks/", ServeFile::new(&index_file))
        .route("/api/demo", axum::routing::get(routes::demo::preview))
        .route("/healthz", axum::routing::get(routes::telemetry::healthz))
        .route("/readyz", axum::routing::get(routes::telemetry::readyz));
    // The local settlement harness has mock providers and a disposable database.
    // These routes are compiled out of release builds.
    #[cfg(debug_assertions)]
    let fixtures = cfg.app_env == "test"
        && cfg.bind_addr.starts_with("127.0.0.1:")
        && cfg.vibed_base_url.starts_with("http://127.0.0.1:")
        && std::env::var("DENPAY_LOCAL_FIXTURES").as_deref() == Ok("1");
    let public = || {
        Router::new()
            .route("/api/market/{*resource}", axum::routing::get(market_data))
            .route(
                "/api/lending/market",
                axum::routing::get(routes::lending::market),
            )
            .route(
                "/api/bridge/quote",
                axum::routing::post(routes::bridge::get_bridge_quote),
            )
            .route(
                "/api/devnet",
                axum::routing::post(devnet).layer(axum::extract::DefaultBodyLimit::max(2048)),
            )
            .route(
                "/api/{*disabled}",
                axum::routing::any(|| async { axum::http::StatusCode::NOT_FOUND }),
            )
    };
    #[cfg(debug_assertions)]
    let app = if fixtures {
        app.merge(routes::vault::router())
            .merge(routes::lending::router())
            .merge(routes::cards::router())
            .merge(routes::webhooks::router())
    } else {
        app.merge(public())
    };
    #[cfg(not(debug_assertions))]
    let app = app.merge(public());
    let app = app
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

// Only this fixed loopback service has access to the scoped Devnet operator.
async fn devnet(
    axum::extract::State(state): axum::extract::State<AppState>,
    headers: axum::http::HeaderMap,
    axum::Json(body): axum::Json<serde_json::Value>,
) -> Result<axum::Json<serde_json::Value>, axum::http::StatusCode> {
    use axum::http::StatusCode;
    if headers.get("origin").and_then(|v| v.to_str().ok())
        != Some(state.config.app_url.trim_end_matches('/'))
    {
        return Err(StatusCode::FORBIDDEN);
    }
    let response = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
        .post("http://127.0.0.1:18096/")
        .json(&body)
        .send()
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    if !response.status().is_success() {
        return Err(response.status());
    }
    Ok(axum::Json(
        response.json().await.map_err(|_| StatusCode::BAD_GATEWAY)?,
    ))
}

// Market data only. No signing, wallet, quote building or order submission.
async fn market_data(
    axum::extract::State(state): axum::extract::State<AppState>,
    axum::extract::Path(resource): axum::extract::Path<String>,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> Result<axum::Json<serde_json::Value>, axum::http::StatusCode> {
    use axum::http::StatusCode;
    let parts: Vec<_> = resource.split('/').collect();
    let tf = params.get("tf").map(String::as_str).unwrap_or("1h");
    if !matches!(tf, "1m" | "5m" | "15m" | "1h" | "4h" | "1D") {
        return Err(StatusCode::BAD_REQUEST);
    }
    let valid = |id: &str| {
        id.len() <= 44
            && bs58::decode(id)
                .into_vec()
                .is_ok_and(|bytes| bytes.len() == 32)
    };
    let path = match parts.as_slice() {
        ["tokens"] => "/tokens".to_owned(),
        ["search"] => {
            let q = params
                .get("q")
                .filter(|q| (2..=64).contains(&q.len()))
                .ok_or(StatusCode::BAD_REQUEST)?;
            format!("/search?q={}", urlencoding::encode(q))
        }
        ["tokens", mint] if valid(mint) => format!("/tokens/{mint}"),
        ["tokens", mint, sub] if valid(mint) && matches!(*sub, "trades" | "holders") => {
            format!("/tokens/{mint}/{sub}")
        }
        ["tokens", mint, "candles"] if valid(mint) => format!("/tokens/{mint}/candles?tf={tf}"),
        _ => return Err(StatusCode::NOT_FOUND),
    };
    let result = state.terminal_intel.get_json(&path).await;
    if matches!(parts.as_slice(),["tokens",mint,"candles"] if *mint==crate::services::solana::SOL_WRAPPED_MINT)
        && !result
            .as_ref()
            .is_ok_and(|r| r["candles"].as_array().is_some_and(|c| !c.is_empty()))
    {
        let url = format!(
            "https://api.binance.com/api/v3/klines?symbol=SOLUSDC&interval={}&limit=120",
            tf.to_ascii_lowercase()
        );
        let rows = reqwest::Client::new()
            .get(url)
            .timeout(std::time::Duration::from_secs(5))
            .send()
            .await
            .map_err(|_| StatusCode::BAD_GATEWAY)?
            .json::<Vec<serde_json::Value>>()
            .await
            .map_err(|_| StatusCode::BAD_GATEWAY)?;
        let candles=rows.iter().filter_map(|row|{
    let number=|i:usize|row[i].as_str()?.parse::<f64>().ok();
    Some(serde_json::json!({"t":row[0].as_u64()?/1000,"o":number(1)?,"h":number(2)?,"l":number(3)?,"c":number(4)?,"v":number(5)?}))
   }).collect::<Vec<_>>();
        return Ok(axum::Json(
            serde_json::json!({"source":"Binance SOL/USDC","candles":candles}),
        ));
    }
    result.map(axum::Json).map_err(|_| StatusCode::BAD_GATEWAY)
}
