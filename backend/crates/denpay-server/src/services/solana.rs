use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use reqwest::Client;
use rust_decimal::Decimal;
use rust_decimal::prelude::FromPrimitive;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub const SOLANA_USDC_MINT: &str = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WalletSnapshot {
    pub wallet_address: String,
    pub sol_balance: Decimal,
    pub usdc_balance: Decimal,
    pub denpay_token_balance: Decimal,
    pub holder_tier: String,
    pub slot: u64,
    pub rpc_source: String,
}

#[derive(Clone)]
pub struct SolanaRpcClient {
    http: Client,
    primary_url: String,
    fallback_url: String,
    denpay_mint: String,
    cache: std::sync::Arc<Mutex<HashMap<String, (Instant, WalletSnapshot)>>>,
}

impl SolanaRpcClient {
    pub fn new(primary_url: String, fallback_url: String, denpay_mint: String) -> Self {
        let http = Client::builder()
            .timeout(Duration::from_secs(8))
            .user_agent("DenPay-SolanaRPC/1.0")
            .build()
            .expect("solana rpc client");
        Self {
            http,
            primary_url,
            fallback_url,
            denpay_mint,
            cache: std::sync::Arc::new(Mutex::new(HashMap::new())),
        }
    }

    async fn rpc_call(&self, method: &str, params: Value) -> Result<(Value, &'static str), String> {
        let payload = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": method,
            "params": params
        });

        for (url, label) in [(&self.primary_url, "alchemy_primary"), (&self.fallback_url, "public_fallback")] {
            if url.trim().is_empty() {
                continue;
            }
            if let Ok(resp) = self.http.post(url).json(&payload).send().await {
                if resp.status().is_success() {
                    if let Ok(v) = resp.json::<Value>().await {
                        if let Some(res) = v.get("result") {
                            return Ok((res.clone(), label));
                        }
                    }
                }
            }
        }
        Err("All Solana RPC endpoints failed".into())
    }

    pub async fn get_slot(&self) -> Result<(u64, &'static str), String> {
        let (v, src) = self.rpc_call("getSlot", json!([])).await?;
        Ok((v.as_u64().unwrap_or(0), src))
    }

    pub async fn get_wallet_snapshot(&self, wallet: &str) -> Result<WalletSnapshot, String> {
        {
            let guard = self.cache.lock().unwrap_or_else(|e| e.into_inner());
            if let Some((ts, snap)) = guard.get(wallet) {
                if ts.elapsed() < Duration::from_secs(20) {
                    return Ok(snap.clone());
                }
            }
        }

        let (bal_res, slot_res, usdc_res) = tokio::join!(
            self.rpc_call("getBalance", json!([wallet])),
            self.get_slot(),
            self.rpc_call(
                "getTokenAccountsByOwner",
                json!([wallet, { "mint": SOLANA_USDC_MINT }, { "encoding": "jsonParsed" }])
            ),
        );

        let (bal_val, src) = bal_res?;
        let lamports = bal_val.get("value").and_then(|v| v.as_u64()).unwrap_or(0);
        let sol_balance = (Decimal::from(lamports) / dec!(1_000_000_000)).round_dp(6);
        let slot = slot_res.map(|s| s.0).unwrap_or(0);

        let usdc_balance = usdc_res
            .ok()
            .and_then(|(v, _)| extract_spl_ui_amount(&v))
            .unwrap_or(Decimal::ZERO);

        let denpay_balance = if !self.denpay_mint.is_empty() {
            self.rpc_call(
                "getTokenAccountsByOwner",
                json!([wallet, { "mint": self.denpay_mint }, { "encoding": "jsonParsed" }]),
            )
            .await
            .ok()
            .and_then(|(v, _)| extract_spl_ui_amount(&v))
            .unwrap_or(Decimal::ZERO)
        } else {
            Decimal::ZERO
        };

        let holder_tier = if denpay_balance >= dec!(100_000) {
            "vault_pro"
        } else if denpay_balance >= dec!(1_000) {
            "holder"
        } else {
            "public"
        }
        .to_string();

        let snap = WalletSnapshot {
            wallet_address: wallet.to_string(),
            sol_balance,
            usdc_balance,
            denpay_token_balance: denpay_balance,
            holder_tier,
            slot,
            rpc_source: src.to_string(),
        };

        {
            let mut guard = self.cache.lock().unwrap_or_else(|e| e.into_inner());
            guard.insert(wallet.to_string(), (Instant::now(), snap.clone()));
        }
        Ok(snap)
    }
}

fn extract_spl_ui_amount(v: &Value) -> Option<Decimal> {
    let arr = v.get("value")?.as_array()?;
    let mut sum = Decimal::ZERO;
    for item in arr {
        if let Some(ui) = item
            .pointer("/account/data/parsed/info/tokenAmount/uiAmount")
            .and_then(|x| x.as_f64())
        {
            if let Some(d) = Decimal::from_f64(ui) {
                sum += d;
            }
        }
    }
    Some(sum.round_dp(6))
}
