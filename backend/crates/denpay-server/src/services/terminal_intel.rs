use std::time::Duration;

use denpay_core::{
    CandleSample, compute_holder_concentration_penalty, compute_realized_volatility_pct,
};
use reqwest::Client;
use rust_decimal::Decimal;
use rust_decimal::prelude::FromPrimitive;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::services::solana::SOL_WRAPPED_MINT;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TokenMarketTelemetry {
    pub mint: String,
    pub symbol: String,
    pub price_usd: Decimal,
    pub change_24h_pct: Decimal,
    pub change_1h_pct: Decimal,
    pub realized_volatility_pct: Decimal,
    pub top10_holder_pct: Decimal,
    pub holder_penalty_pct: Decimal,
    pub candle_count: usize,
}

#[derive(Clone)]
pub struct VibedTerminalServerClient {
    http: Client,
    base_url: String,
    publishable_key: String,
}

impl VibedTerminalServerClient {
    pub fn new(vibed_base_url: String, publishable_key: String) -> Self {
        let http = Client::builder()
            .timeout(Duration::from_secs(10))
            .user_agent("DenPay-TerminalIntel/2.0")
            .build()
            .expect("terminal intel client");
        Self {
            http,
            base_url: format!("{}/api/v1/terminal", vibed_base_url.trim_end_matches('/')),
            publishable_key,
        }
    }

    pub(crate) async fn get_json(&self, path: &str) -> Result<Value, String> {
        if self.publishable_key.is_empty() {
            return Err("VIBED_TERMINAL_KEY not set".into());
        }
        let resp = self
            .http
            .get(format!("{}{}", self.base_url, path))
            .header("x-vibed-key", &self.publishable_key)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("Terminal API HTTP {}", resp.status()));
        }
        resp.json::<Value>().await.map_err(|e| e.to_string())
    }

    pub async fn get_token_price(&self, mint: &str) -> Option<(String, Decimal, Decimal)> {
        let v = self.get_json(&format!("/tokens/{mint}")).await.ok()?;
        let sym = v
            .get("symbol")
            .and_then(|s| s.as_str())
            .unwrap_or("TOKEN")
            .to_string();
        let price = v
            .get("price")
            .and_then(|p| p.as_f64())
            .and_then(Decimal::from_f64)?;
        let ch24 = v
            .get("change24h")
            .and_then(|c| c.as_f64())
            .and_then(Decimal::from_f64)
            .unwrap_or(Decimal::ZERO);
        Some((sym, price, ch24))
    }

    /// Computes live realized volatility (from 1h OHLCV candles) + top-10 holder risk penalty
    /// directly from Vibed Terminal Mainnet API!
    pub async fn analyze_token_risk(&self, mint: &str) -> Result<TokenMarketTelemetry, String> {
        let target_mint = if mint.is_empty() { SOL_WRAPPED_MINT } else { mint };
        let p_tok = format!("/tokens/{target_mint}");
        let p_cdl = format!("/tokens/{target_mint}/candles?tf=1h");
        let p_hld = format!("/tokens/{target_mint}/holders");
        let (tok_res, cdl_res, hld_res) = tokio::join!(
            self.get_json(&p_tok),
            self.get_json(&p_cdl),
            self.get_json(&p_hld),
        );

        let tok = tok_res.unwrap_or_default();
        let symbol = tok
            .get("symbol")
            .and_then(|v| v.as_str())
            .unwrap_or(if target_mint == SOL_WRAPPED_MINT { "SOL" } else { "TOKEN" })
            .to_string();
        let price_usd = tok
            .get("price")
            .and_then(|v| v.as_f64())
            .and_then(Decimal::from_f64)
            .unwrap_or(Decimal::ZERO);
        let change_24h = tok
            .get("change24h")
            .and_then(|v| v.as_f64())
            .and_then(Decimal::from_f64)
            .unwrap_or(Decimal::ZERO);

        let candles: Vec<CandleSample> = cdl_res
            .ok()
            .and_then(|v| v.get("candles").and_then(|a| a.as_array()).cloned())
            .unwrap_or_default()
            .into_iter()
            .filter_map(|c| {
                Some(CandleSample {
                    t: c.get("t")?.as_i64()?,
                    o: Decimal::from_f64(c.get("o")?.as_f64()?)?,
                    h: Decimal::from_f64(c.get("h")?.as_f64()?)?,
                    l: Decimal::from_f64(c.get("l")?.as_f64()?)?,
                    c: Decimal::from_f64(c.get("c")?.as_f64()?)?,
                    v: Decimal::from_f64(c.get("v").and_then(|x| x.as_f64()).unwrap_or(0.0))?,
                })
            })
            .collect();

        let realized_vol = compute_realized_volatility_pct(&candles);
        let change_1h = if candles.len() >= 2 {
            let prev = candles[candles.len() - 2].c;
            let last = candles[candles.len() - 1].c;
            if prev > Decimal::ZERO {
                ((last - prev) / prev).round_dp(4)
            } else {
                Decimal::ZERO
            }
        } else {
            Decimal::ZERO
        };

        let top10_pct: Decimal = hld_res
            .ok()
            .and_then(|v| v.get("holders").and_then(|a| a.as_array()).cloned())
            .unwrap_or_default()
            .into_iter()
            .take(10)
            .filter_map(|h| h.get("pct").and_then(|p| p.as_f64()).and_then(Decimal::from_f64))
            .sum::<Decimal>()
            .round_dp(2);

        let holder_penalty = if target_mint == SOL_WRAPPED_MINT {
            Decimal::ZERO
        } else {
            compute_holder_concentration_penalty(top10_pct)
        };

        Ok(TokenMarketTelemetry {
            mint: target_mint.to_string(),
            symbol,
            price_usd: price_usd.round_dp(6),
            change_24h_pct: change_24h.round_dp(2),
            change_1h_pct: change_1h,
            realized_volatility_pct: realized_vol,
            top10_holder_pct: top10_pct,
            holder_penalty_pct: holder_penalty,
            candle_count: candles.len(),
        })
    }

    pub async fn get_sol_price_usd(&self) -> Decimal {
        self.get_token_price(SOL_WRAPPED_MINT)
            .await
            .map(|(_, p, _)| p)
            .filter(|p| *p > Decimal::ZERO)
            .unwrap_or(dec!(185.00))
    }
}
