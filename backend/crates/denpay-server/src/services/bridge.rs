use std::time::{Duration, Instant};

use denpay_core::{BridgeRouteCandidate, ScoredBridgeRoute, score_bridge_routes};
use reqwest::Client;
use rust_decimal::Decimal;
use rust_decimal::prelude::FromPrimitive;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub const SOLANA_USDC_MINT: &str = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
pub const RELAY_SOLANA_CHAIN_ID: u64 = 792703809;
pub const LIFI_SOLANA_CHAIN_ID: u64 = 1151111081099710;
pub const DEBRIDGE_SOLANA_CHAIN_ID: u64 = 7565164;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SupportedChain {
    pub chain_id: u64,
    pub name: String,
    pub short_name: String,
    pub native_symbol: String,
    pub usdc_address: String,
    pub usdc_decimals: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BridgeQuoteParams {
    pub source_chain_id: u64,
    pub amount_usd: Decimal,
    pub source_address: String,
    pub destination_solana_address: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnrichedBridgeRoute {
    #[serde(flatten)]
    pub scored: ScoredBridgeRoute,
    pub latency_ms: u64,
    pub tx_request: Option<Value>,
}

#[derive(Clone)]
pub struct BridgeAggregator {
    http: Client,
}

impl BridgeAggregator {
    pub fn new() -> Self {
        let http = Client::builder()
            .timeout(Duration::from_millis(3500))
            .user_agent("DenPay-Bridge/1.0")
            .build()
            .expect("bridge reqwest client");
        Self { http }
    }

    pub fn supported_chains() -> Vec<SupportedChain> {
        vec![
            SupportedChain {
                chain_id: 8453,
                name: "Base".into(),
                short_name: "BASE".into(),
                native_symbol: "ETH".into(),
                usdc_address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913".into(),
                usdc_decimals: 6,
            },
            SupportedChain {
                chain_id: 42161,
                name: "Arbitrum One".into(),
                short_name: "ARB".into(),
                native_symbol: "ETH".into(),
                usdc_address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831".into(),
                usdc_decimals: 6,
            },
            SupportedChain {
                chain_id: 1,
                name: "Ethereum".into(),
                short_name: "ETH".into(),
                native_symbol: "ETH".into(),
                usdc_address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48".into(),
                usdc_decimals: 6,
            },
            SupportedChain {
                chain_id: 10,
                name: "Optimism".into(),
                short_name: "OP".into(),
                native_symbol: "ETH".into(),
                usdc_address: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85".into(),
                usdc_decimals: 6,
            },
            SupportedChain {
                chain_id: 137,
                name: "Polygon".into(),
                short_name: "POL".into(),
                native_symbol: "POL".into(),
                usdc_address: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359".into(),
                usdc_decimals: 6,
            },
            SupportedChain {
                chain_id: 56,
                name: "BNB Chain".into(),
                short_name: "BSC".into(),
                native_symbol: "BNB".into(),
                usdc_address: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d".into(),
                usdc_decimals: 18,
            },
        ]
    }

    pub fn find_chain(chain_id: u64) -> Option<SupportedChain> {
        Self::supported_chains()
            .into_iter()
            .find(|c| c.chain_id == chain_id)
    }

    /// Queries Relay, LI.FI, and deBridge in parallel with strict per-solver timeouts.
    pub async fn get_best_routes(&self, params: &BridgeQuoteParams) -> Vec<EnrichedBridgeRoute> {
        let Some(chain) = Self::find_chain(params.source_chain_id) else {
            return Vec::new();
        };

        let amount_base_units = {
            let scale = 10_u128.pow(chain.usdc_decimals as u32);
            let amt_f = params
                .amount_usd
                .to_string()
                .parse::<f64>()
                .unwrap_or(50.0)
                .max(1.0);
            ((amt_f * (scale as f64)).round() as u128).to_string()
        };

        let (r1, r2, r3) = tokio::join!(
            self.quote_relay(&chain, params, &amount_base_units),
            self.quote_lifi(&chain, params, &amount_base_units),
            self.quote_debridge(&chain, params, &amount_base_units),
        );

        let mut raw: Vec<(BridgeRouteCandidate, u64, Option<Value>)> = Vec::new();
        for item in [r1, r2, r3].into_iter().flatten() {
            raw.push(item);
        }

        // If all 3 live external quote solvers failed (e.g. temporary upstream outage),
        // return an explicitly labeled indicative fallback (is_live_quote: false) so UI stays transparent.
        if raw.is_empty() {
            let est_fee = (params.amount_usd * dec!(0.004) + dec!(0.35)).round_dp(2);
            let est_out = (params.amount_usd - est_fee).max(Decimal::ZERO).round_dp(2);
            raw.push((
                BridgeRouteCandidate {
                    provider: "Relay (Indicative Fallback)".into(),
                    source_chain_id: chain.chain_id,
                    source_chain_name: chain.name.clone(),
                    source_token_symbol: "USDC".into(),
                    amount_in_human: params.amount_usd.round_dp(2),
                    amount_in_usd: params.amount_usd.round_dp(2),
                    expected_usdc_out: est_out,
                    total_fee_usd: est_fee,
                    eta_seconds: 15,
                    is_live_quote: false,
                },
                0,
                None,
            ));
        }

        let candidates: Vec<BridgeRouteCandidate> = raw.iter().map(|(c, _, _)| c.clone()).collect();
        let scored = score_bridge_routes(&candidates);

        scored
            .into_iter()
            .map(|s| {
                let meta = raw.iter().find(|(c, _, _)| c.provider == s.provider);
                EnrichedBridgeRoute {
                    latency_ms: meta.map(|m| m.1).unwrap_or(0),
                    tx_request: meta.and_then(|m| m.2.clone()),
                    scored: s,
                }
            })
            .collect()
    }

    async fn quote_relay(
        &self,
        chain: &SupportedChain,
        params: &BridgeQuoteParams,
        amount_base: &str,
    ) -> Option<(BridgeRouteCandidate, u64, Option<Value>)> {
        let started = Instant::now();
        let body = json!({
            "user": params.source_address,
            "originChainId": chain.chain_id,
            "destinationChainId": RELAY_SOLANA_CHAIN_ID,
            "originCurrency": chain.usdc_address,
            "destinationCurrency": SOLANA_USDC_MINT,
            "recipient": params.destination_solana_address,
            "amount": amount_base,
            "tradeType": "EXACT_INPUT"
        });

        let resp = self
            .http
            .post("https://api.relay.link/quote")
            .json(&body)
            .send()
            .await
            .ok()?;
        let latency_ms = started.elapsed().as_millis() as u64;
        if !resp.status().is_success() {
            return None;
        }
        let v: Value = resp.json().await.ok()?;

        let out_usd = v
            .pointer("/details/currencyOut/amountUsd")
            .and_then(|x| x.as_str())
            .and_then(|s| s.parse::<f64>().ok())
            .or_else(|| {
                v.pointer("/details/currencyOut/amountFormatted")
                    .and_then(|x| x.as_str())
                    .and_then(|s| s.parse::<f64>().ok())
            })?;

        let eta = v
            .pointer("/details/timeEstimate")
            .and_then(|x| x.as_u64())
            .unwrap_or(15) as u32;

        let out_dec = Decimal::from_f64(out_usd)?.round_dp(2);
        let fee_dec = (params.amount_usd - out_dec).max(Decimal::ZERO).round_dp(2);
        let tx_req = if v["steps"].as_array().is_some_and(|s| s.len() == 1)
            && v["steps"][0]["id"] != "approve"
        {
            v.pointer("/steps/0/items/0/data").cloned()
        } else {
            None
        };

        Some((
            BridgeRouteCandidate {
                provider: "Relay".into(),
                source_chain_id: chain.chain_id,
                source_chain_name: chain.name.clone(),
                source_token_symbol: "USDC".into(),
                amount_in_human: params.amount_usd.round_dp(2),
                amount_in_usd: params.amount_usd.round_dp(2),
                expected_usdc_out: out_dec,
                total_fee_usd: fee_dec,
                eta_seconds: eta.max(5),
                is_live_quote: true,
            },
            latency_ms,
            tx_req,
        ))
    }

    async fn quote_lifi(
        &self,
        chain: &SupportedChain,
        params: &BridgeQuoteParams,
        amount_base: &str,
    ) -> Option<(BridgeRouteCandidate, u64, Option<Value>)> {
        let started = Instant::now();
        let url = format!(
            "https://li.quest/v1/quote?fromChain={}&toChain={}&fromToken={}&toToken={}&fromAmount={}&fromAddress={}&toAddress={}",
            chain.chain_id,
            LIFI_SOLANA_CHAIN_ID,
            chain.usdc_address,
            SOLANA_USDC_MINT,
            amount_base,
            urlencoding::encode(&params.source_address),
            urlencoding::encode(&params.destination_solana_address),
        );

        let resp = self.http.get(&url).send().await.ok()?;
        let latency_ms = started.elapsed().as_millis() as u64;
        if !resp.status().is_success() {
            return None;
        }
        let v: Value = resp.json().await.ok()?;

        let out_raw = v
            .pointer("/estimate/toAmount")
            .and_then(|x| x.as_str())
            .and_then(|s| s.parse::<f64>().ok())?;
        let out_usd = out_raw / 1_000_000.0;
        let eta = v
            .pointer("/estimate/executionDuration")
            .and_then(|x| x.as_u64())
            .unwrap_or(45) as u32;
        let tool = v
            .pointer("/toolDetails/name")
            .and_then(|x| x.as_str())
            .unwrap_or("LI.FI");

        let out_dec = Decimal::from_f64(out_usd)?.round_dp(2);
        let fee_dec = (params.amount_usd - out_dec).max(Decimal::ZERO).round_dp(2);
        let tx_req = v.get("transactionRequest").cloned();

        Some((
            BridgeRouteCandidate {
                provider: format!("LI.FI ({tool})"),
                source_chain_id: chain.chain_id,
                source_chain_name: chain.name.clone(),
                source_token_symbol: "USDC".into(),
                amount_in_human: params.amount_usd.round_dp(2),
                amount_in_usd: params.amount_usd.round_dp(2),
                expected_usdc_out: out_dec,
                total_fee_usd: fee_dec,
                eta_seconds: eta.max(10),
                is_live_quote: true,
            },
            latency_ms,
            tx_req,
        ))
    }

    async fn quote_debridge(
        &self,
        chain: &SupportedChain,
        params: &BridgeQuoteParams,
        amount_base: &str,
    ) -> Option<(BridgeRouteCandidate, u64, Option<Value>)> {
        let started = Instant::now();
        let url = format!(
            "https://dln.debridge.finance/v1.0/dln/order/quote?srcChainId={}&srcChainTokenIn={}&srcChainTokenInAmount={}&dstChainId={}&dstChainTokenOut={}&prependOperatingExpenses=true",
            chain.chain_id,
            chain.usdc_address,
            amount_base,
            DEBRIDGE_SOLANA_CHAIN_ID,
            SOLANA_USDC_MINT,
        );

        let resp = self.http.get(&url).send().await.ok()?;
        let latency_ms = started.elapsed().as_millis() as u64;
        if !resp.status().is_success() {
            return None;
        }
        let v: Value = resp.json().await.ok()?;

        let out_raw = v
            .pointer("/estimation/dstChainTokenOut/amount")
            .and_then(|x| x.as_str())
            .and_then(|s| s.parse::<f64>().ok())?;
        let out_usd = out_raw / 1_000_000.0;
        let eta = v
            .pointer("/order/approximateFulfillmentDelay")
            .and_then(|x| x.as_u64())
            .unwrap_or(20) as u32;

        let out_dec = Decimal::from_f64(out_usd)?.round_dp(2);
        let fee_dec = (params.amount_usd - out_dec).max(Decimal::ZERO).round_dp(2);

        Some((
            BridgeRouteCandidate {
                provider: "deBridge DLN".into(),
                source_chain_id: chain.chain_id,
                source_chain_name: chain.name.clone(),
                source_token_symbol: "USDC".into(),
                amount_in_human: params.amount_usd.round_dp(2),
                amount_in_usd: params.amount_usd.round_dp(2),
                expected_usdc_out: out_dec,
                total_fee_usd: fee_dec,
                eta_seconds: eta.max(8),
                is_live_quote: true,
            },
            latency_ms,
            None,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    #[ignore = "explicit read-only quote sampling"]
    async fn provider_sample() {
        let agg = BridgeAggregator::new();
        let chain = BridgeAggregator::find_chain(8453).unwrap();
        let p = BridgeQuoteParams {
            source_chain_id: 8453,
            amount_usd: dec!(50),
            source_address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045".into(),
            destination_solana_address: super::super::solana::SOL_WRAPPED_MINT.into(),
        };
        async fn timed<
            F: std::future::Future<Output = Option<(BridgeRouteCandidate, u64, Option<Value>)>>,
        >(
            name: &str,
            f: F,
        ) -> Value {
            let t = Instant::now();
            let quote = f.await;
            json!({"provider":name,"ms":t.elapsed().as_millis(),"output":quote.map(|q|q.0.expected_usdc_out)})
        }
        let (a, b, c) = tokio::join!(
            timed("Relay", agg.quote_relay(&chain, &p, "50000000")),
            timed("LI.FI", agg.quote_lifi(&chain, &p, "50000000")),
            timed("deBridge", agg.quote_debridge(&chain, &p, "50000000"))
        );
        println!("PROVIDERS={}", json!([a, b, c]));
    }
}
