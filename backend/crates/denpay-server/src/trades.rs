// Finalized, wallet-scoped USDC swaps. No user-supplied USD values enter the ledger.
use crate::{
    error::AppError,
    services::solana::{SOL_WRAPPED_MINT, SOLANA_USDC_MINT, SolanaRpcClient},
};
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde_json::{Value, json};
use sqlx::{PgConnection, Row};
use std::collections::BTreeMap;
use uuid::Uuid;

fn invalid() -> AppError {
    AppError::BadRequest("Expected a finalized two-asset swap signed by this wallet".into())
}
#[derive(Debug)]
pub struct Fill {
    pub slot: i64,
    pub qty: Decimal,
    pub usd: Decimal,
    pub before: Decimal,
    pub timestamp: i64,
}
fn token(row: &Value) -> Result<Decimal, AppError> {
    let ui = &row["uiTokenAmount"];
    let raw = ui["amount"]
        .as_str()
        .and_then(|v| v.parse::<u64>().ok())
        .ok_or_else(invalid)?;
    let scale = ui["decimals"]
        .as_u64()
        .filter(|n| *n <= 18)
        .ok_or_else(invalid)?;
    Ok(Decimal::from_i128_with_scale(raw as i128, scale as u32))
}
fn parse(v: &Value, wallet: &str, mint: &str, sig: &str) -> Result<Fill, AppError> {
    let m = &v["meta"];
    let tx = &v["transaction"];
    let payer = &tx["message"]["accountKeys"][0];
    if m.get("err") != Some(&Value::Null)
        || payer["pubkey"] != wallet
        || payer["signer"] != true
        || tx["signatures"][0] != sig
        || mint == SOLANA_USDC_MINT
    {
        return Err(invalid());
    }
    let mut delta: BTreeMap<String, Decimal> = BTreeMap::new();
    let mut before = Decimal::ZERO;
    for (field, sign) in [
        ("preTokenBalances", -Decimal::ONE),
        ("postTokenBalances", Decimal::ONE),
    ] {
        for entry in m[field].as_array().ok_or_else(invalid)? {
            if entry["owner"] != wallet {
                continue;
            }
            let key = entry["mint"].as_str().ok_or_else(invalid)?;
            let n = token(entry)?;
            if key == mint && sign < Decimal::ZERO {
                before += n
            }
            *delta.entry(key.into()).or_default() += sign * n;
        }
    }
    if mint == SOL_WRAPPED_MINT {
        let lamports = |key: &str| m[key][0].as_u64().map(Decimal::from).ok_or_else(invalid);
        let pre = lamports("preBalances")?;
        let post = lamports("postBalances")?;
        let fee = Decimal::from(m["fee"].as_u64().ok_or_else(invalid)?);
        before += pre / dec!(1000000000);
        *delta.entry(mint.into()).or_default() += (post - pre + fee) / dec!(1000000000);
    }
    let usd = delta.remove(SOLANA_USDC_MINT).ok_or_else(invalid)?;
    let qty = delta.remove(mint).ok_or_else(invalid)?;
    if delta.values().any(|d| !d.is_zero())
        || qty.is_zero()
        || usd.is_zero()
        || qty.is_sign_negative() == usd.is_sign_negative()
    {
        return Err(invalid());
    }
    Ok(Fill {
        slot: v["slot"].as_i64().ok_or_else(invalid)?,
        qty,
        usd,
        before,
        timestamp: v["blockTime"].as_i64().ok_or_else(invalid)?,
    })
}
impl SolanaRpcClient {
    pub async fn finalized_fill(
        &self,
        wallet: &str,
        mint: &str,
        sig: &str,
    ) -> Result<Fill, AppError> {
        if sig.len() > 90 || bs58::decode(sig).into_vec().map_or(true, |v| v.len() != 64) {
            return Err(invalid());
        }
        let (tx,_)=self.rpc_call("getTransaction",json!([sig,{"encoding":"jsonParsed","commitment":"finalized","maxSupportedTransactionVersion":0}])).await.map_err(|_|AppError::Conflict("Solana verification unavailable. Retry verification.".into()))?;
        if tx.is_null() {
            return Err(AppError::Conflict(
                "Waiting for Solana finality. Retry verification.".into(),
            ));
        }
        // Only accept a direct invocation of a configured router with the signer as an account.
        let routers = std::env::var("DENPAY_SWAP_PROGRAMS").unwrap_or_default();
        if !tx["transaction"]["message"]["instructions"]
            .as_array()
            .is_some_and(|ixs| {
                ixs.iter().any(|ix| {
                    ix["programId"].as_str().is_some_and(|id| {
                        !id.is_empty() && routers.split(',').any(|r| r.trim() == id)
                    }) && ix["accounts"]
                        .as_array()
                        .is_some_and(|keys| keys.iter().any(|k| k == wallet))
                })
            })
        {
            return Err(AppError::Conflict(
                "Unsupported swap program. No trade credit recorded.".into(),
            ));
        }
        parse(&tx, wallet, mint, sig)
    }
    pub async fn finalized_usdc(&self, wallet: &str, slot: i64) -> Result<Decimal, AppError> {
        let (v,_)=self.rpc_call("getTokenAccountsByOwner",json!([wallet,{"mint":SOLANA_USDC_MINT},{"encoding":"jsonParsed","commitment":"finalized","minContextSlot":slot}])).await.map_err(|_|invalid())?;
        let mut total = Decimal::ZERO;
        for account in v["value"].as_array().ok_or_else(invalid)? {
            let info = &account["account"]["data"]["parsed"]["info"];
            if info["owner"] != wallet
                || info["mint"] != SOLANA_USDC_MINT
                || info["state"] != "initialized"
            {
                continue;
            }
            let raw = info["tokenAmount"]["amount"]
                .as_str()
                .and_then(|s| s.parse::<u64>().ok())
                .ok_or_else(invalid)?;
            total += Decimal::from(raw) / dec!(1000000);
        }
        Ok(total)
    }
}

// Caller holds the user's vault row lock. Only registered acquisitions have a basis.
pub async fn book(
    db: &mut PgConnection,
    uid: Uuid,
    mint: &str,
    sig: &str,
    fill: &Fill,
) -> Result<Value, AppError> {
    let position=sqlx::query("SELECT COALESCE(sum(token_delta),0) qty,COALESCE(sum(basis),0) cost,COALESCE(max(slot),0) last_slot FROM verified_swaps WHERE user_id=$1 AND mint=$2").bind(uid).bind(mint).fetch_one(&mut *db).await?;
    let units: Decimal = position.get("qty");
    let cost: Decimal = position.get("cost");
    if fill.slot <= position.get::<i64, _>("last_slot") {
        return Err(AppError::Conflict(
            "Swap already recorded or out of order".into(),
        ));
    }
    let (basis, profit) = if fill.qty > Decimal::ZERO {
        (-fill.usd, Decimal::ZERO)
    } else {
        if units < -fill.qty
            || fill.before < units
            || (mint != SOL_WRAPPED_MINT && fill.before != units)
        {
            return Err(AppError::Conflict(
                "Incomplete acquisition history. No card payment created.".into(),
            ));
        }
        let used = if -fill.qty == units {
            cost
        } else {
            ((-fill.qty / units) * cost).round_dp(8)
        };
        (-used, fill.usd - used)
    };
    let net: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(sum(realized-eligible),0) FROM verified_swaps WHERE user_id=$1",
    )
    .bind(uid)
    .fetch_one(&mut *db)
    .await?;
    let eligible = (profit + net)
        .max(Decimal::ZERO)
        .min(profit.max(Decimal::ZERO));
    let written=sqlx::query("INSERT INTO verified_swaps(signature,user_id,mint,slot,token_delta,usdc_delta,basis,realized,eligible) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING").bind(sig).bind(uid).bind(mint).bind(fill.slot).bind(fill.qty).bind(fill.usd).bind(basis).bind(profit).bind(eligible).execute(db).await?;
    if written.rows_affected() != 1 {
        return Err(AppError::Conflict(
            "Signature or slot already recorded".into(),
        ));
    }
    Ok(
        json!({"basis":basis.abs(),"realized":profit,"eligible":eligible,"slot":fill.slot,"usdc":fill.usd}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn check_wallet_and_finality_fields() {
        let row = |mint: &str, raw: &str| json!({"owner":"w","mint":mint,"uiTokenAmount":{"amount":raw,"decimals":6}});
        let mut v = json!({"slot":9,"blockTime":1,"transaction":{"signatures":["s"],"message":{"accountKeys":[{"pubkey":"w","signer":true}]}},"meta":{"err":null,"preTokenBalances":[row("m","2000000")],"postTokenBalances":[row(SOLANA_USDC_MINT,"12000000")]}});
        let f = parse(&v, "w", "m", "s").unwrap();
        assert_eq!((f.qty, f.usd), (dec!(-2), dec!(12)));
        assert!(parse(&v, "other", "m", "s").is_err());
        assert!(parse(&v, "w", "m", "another").is_err());
        v["meta"]["err"] = json!("failed");
        assert!(parse(&v, "w", "m", "s").is_err());
    }
}
