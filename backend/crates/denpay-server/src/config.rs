use std::fmt;

/// Wrapper that prevents accidental logging or Debug printing of sensitive credentials.
#[derive(Clone)]
pub struct SecretString(String);

impl SecretString {
    pub fn new(v: impl Into<String>) -> Self {
        Self(v.into())
    }
    pub fn expose(&self) -> &str {
        &self.0
    }
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl fmt::Debug for SecretString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[REDACTED]")
    }
}

impl fmt::Display for SecretString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[REDACTED]")
    }
}

#[derive(Debug, Clone)]
pub struct AppConfig {
    pub app_env: String,
    pub app_url: String,
    pub bind_addr: String,
    pub frontend_dist_dir: String,
    pub database_url: SecretString,
    pub session_secret: SecretString,
    pub admin_api_secret: SecretString,

    pub vibed_mode: String,
    pub vibed_base_url: String,
    pub vibed_test_api_key: SecretString,
    pub vibed_live_api_key: SecretString,
    pub vibed_webhook_secret: SecretString,
    pub vibed_terminal_key: String,
    pub vibed_hosted_terminal_url: String,

    pub solana_rpc_primary: String,
    pub solana_rpc_fallback: String,
    pub denpay_token_mint: String,

    pub telegram_bot_token: SecretString,
    pub telegram_bot_username: String,
    pub telegram_webhook_secret: SecretString,
    pub telegram_admin_chat_id: Option<i64>,

    pub card_issuance_paused: bool,
    pub max_card_orders_per_10m: u32,
}

impl AppConfig {
    pub fn from_env() -> Result<Self, String> {
        if std::env::var("APP_ENV").as_deref() != Ok("test") {
            let _ = dotenvy::from_path("/root/vibed/.env");
            let _ = dotenvy::dotenv();
        }

        let env_or = |k: &str, def: &str| std::env::var(k).unwrap_or_else(|_| def.to_string());
        let env_req = |k: &str| {
            std::env::var(k)
                .ok()
                .filter(|v| !v.trim().is_empty())
                .ok_or_else(|| format!("Missing required environment variable: {k}"))
        };

        let admin_chat = std::env::var("TELEGRAM_ADMIN_CHAT_ID")
            .ok()
            .and_then(|s| s.trim().parse::<i64>().ok());

        Ok(Self {
            app_env: env_or("APP_ENV", "production"),
            app_url: env_or("APP_URL", "https://denpay.rbexp.com"),
            bind_addr: env_or("BIND_ADDR", "127.0.0.1:8095"),
            frontend_dist_dir: env_or("FRONTEND_DIST_DIR", "/root/vibed/frontend/dist"),
            database_url: SecretString::new(env_req("DATABASE_URL")?),
            session_secret: SecretString::new(env_req("SESSION_SECRET")?),
            admin_api_secret: SecretString::new(env_or("ADMIN_API_SECRET", "change-me")),

            vibed_mode: env_or("VIBED_MODE", "sandbox"),
            vibed_base_url: env_or("VIBED_BASE_URL", "https://vibed.cards"),
            vibed_test_api_key: SecretString::new(env_or("VIBED_TEST_API_KEY", "")),
            vibed_live_api_key: SecretString::new(env_or("VIBED_LIVE_API_KEY", "")),
            vibed_webhook_secret: SecretString::new(env_or("VIBED_WEBHOOK_SECRET", "")),
            vibed_terminal_key: env_or("VIBED_TERMINAL_KEY", ""),
            vibed_hosted_terminal_url: env_or(
                "VIBED_HOSTED_TERMINAL_URL",
                "https://vibed.cards/t/denpay",
            ),

            solana_rpc_primary: env_or("SOLANA_RPC_PRIMARY", "https://api.mainnet-beta.solana.com"),
            solana_rpc_fallback: env_or("SOLANA_RPC_FALLBACK", "https://solana-rpc.publicnode.com"),
            denpay_token_mint: env_or("DENPAY_TOKEN_MINT", ""),

            telegram_bot_token: SecretString::new(env_or("TELEGRAM_BOT_TOKEN", "")),
            telegram_bot_username: env_or("TELEGRAM_BOT_USERNAME", "Nyawitskw_bot"),
            telegram_webhook_secret: SecretString::new(env_or("TELEGRAM_WEBHOOK_SECRET", "")),
            telegram_admin_chat_id: admin_chat,

            card_issuance_paused: env_or("CARD_ISSUANCE_PAUSED", "false") == "true",
            max_card_orders_per_10m: env_or("MAX_CARD_ORDERS_PER_10M", "45")
                .parse()
                .unwrap_or(45),
        })
    }

    pub fn is_live_mode(&self) -> bool {
        self.vibed_mode.eq_ignore_ascii_case("live")
    }

    pub fn active_vibed_key(&self) -> &SecretString {
        if self.is_live_mode() {
            &self.vibed_live_api_key
        } else {
            &self.vibed_test_api_key
        }
    }
}
