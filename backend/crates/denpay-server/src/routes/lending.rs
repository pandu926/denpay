// Kamino builds unsigned instructions. DenPay never receives a wallet key or signed payload.
use super::auth::resolve_user;
use crate::{
    error::AppError,
    services::solana::{SOL_WRAPPED_MINT, SOLANA_USDC_MINT},
    state::AppState,
};
use axum::{
    Json, Router,
    extract::State,
    http::HeaderMap,
    routing::{get, post},
};
use axum_extra::extract::cookie::CookieJar;
use rust_decimal::Decimal as D;
use rust_decimal_macros::dec;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use std::{sync::LazyLock, time::Duration};
use uuid::Uuid;
type Result<T> = std::result::Result<T, AppError>;
const MARKET: &str = "7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF";
const USDC: &str = "D6q6wuQSrifJKZYpR1M8R4YawnLDtDsMmWM1NbBmgJ59";
const SOL: &str = "d4A2prbA2whesmvHaL88BH6Ewn5N4bTSU2Ze8P6Bc4Q";
const LUT: &str = "FGMSBiyVE8TvZcdQnZETAAKw28tkQJ2ccZy6pyp95URb";
const CAP: D = dec!(0.30);
static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap()
});
pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/lending/market", get(market))
        .route("/api/lending/account", get(account))
        .route("/api/lending/prepare", post(prepare))
        .route("/api/lending/status", post(status))
        .route("/api/lending/watch", post(watch))
}
fn unavailable() -> AppError {
    AppError::Conflict("Kamino data unavailable or stale. Refresh before continuing.".into())
}
fn invalid() -> AppError {
    AppError::BadRequest("Check the operation, asset and amount.".into())
}
fn number(v: &Value) -> Result<D> {
    let n = crate::settlement::amount(v).map_err(|_| unavailable())?;
    if !(D::ZERO..=dec!(1000000000000000)).contains(&n) {
        return Err(unavailable());
    }
    Ok(n)
}
fn base() -> String {
    if std::env::var("APP_ENV").as_deref() == Ok("test") {
        if let Ok(url) = std::env::var("DENPAY_TEST_KAMINO") {
            if url.starts_with("http://127.0.0.1:") {
                return url;
            }
        }
    }
    "https://api.kamino.finance".into()
}
async fn fetch(path: String) -> Result<Value> {
    let resp = HTTP
        .get(format!("{}{path}", base()))
        .send()
        .await
        .map_err(|_| unavailable())?;
    if !resp.status().is_success() || resp.headers().contains_key("X-Kamino-Truncated") {
        return Err(unavailable());
    }
    resp.json().await.map_err(|_| unavailable())
}
async fn member(
    state: &AppState,
    jar: &CookieJar,
    h: &HeaderMap,
    bucket: &str,
) -> Result<(Uuid, String)> {
    let u = resolve_user(state, jar, h).await?;
    let w = u
        .wallet_address
        .filter(|_| !u.is_demo)
        .ok_or_else(|| AppError::Unauthorized("Sign in with Solana first.".into()))?;
    state
        .limiter
        .check(
            &format!("lend-{bucket}-{}", u.id),
            if bucket == "read" { 70 } else { 10 },
            Duration::from_secs(60),
        )
        .map_err(|s| AppError::RateLimited("Wait before retrying.".into(), Some(s)))?;
    Ok((u.id, w))
}
fn reserve(rows: &Value, key: &str, mint: &str) -> Result<Value> {
    let r = rows
        .as_array()
        .and_then(|a| {
            a.iter()
                .find(|r| r["reserve"] == key && r["liquidityTokenMint"] == mint)
        })
        .ok_or_else(unavailable)?;
    let amount = number(&r["totalSupply"])?;
    if amount < dec!(1) {
        return Err(unavailable());
    }
    Ok(
        json!({"supply":number(&r["supplyApy"])?,"borrow":number(&r["borrowApy"])?,"ltv":number(&r["maxLtv"])?,"price":number(&r["totalSupplyUsd"])?/amount}),
    )
}
async fn rates() -> Result<Value> {
    static CACHE: tokio::sync::Mutex<Option<(std::time::Instant, Value)>> =
        tokio::sync::Mutex::const_new(None);
    let mut cache = CACHE.lock().await;
    if let Some((ts, data)) = cache.as_ref() {
        if ts.elapsed().as_secs() < 30 {
            return Ok(data.clone());
        }
    }
    let rows = fetch(format!("/kamino-market/{MARKET}/reserves/metrics")).await?;
    let data = json!({"USDC":reserve(&rows,USDC,SOLANA_USDC_MINT)?,"SOL":reserve(&rows,SOL,SOL_WRAPPED_MINT)?,"market":MARKET,"checked":chrono::Utc::now()});
    *cache = Some((std::time::Instant::now(), data.clone()));
    Ok(data)
}
pub(crate) async fn market() -> Result<Json<Value>> {
    Ok(Json(rates().await?))
}
#[derive(Default, serde::Serialize)]
struct Position {
    id: Option<String>,
    supply: D,
    debt: D,
    ltv: D,
    max_ltv: D,
    liquidation: D,
    usdc_debt: D,
    deposits: Vec<Value>,
    supported: bool,
}
impl Position {
    fn warning(&self) -> bool {
        self.debt > D::ZERO && (self.ltv >= CAP || self.ltv >= self.liquidation * dec!(0.8))
    }
}
async fn position(wallet: &str) -> Result<Position> {
    let rows = fetch(format!(
        "/kamino-market/{MARKET}/users/{wallet}/obligations"
    ))
    .await?;
    let mut standard = rows
        .as_array()
        .ok_or_else(unavailable)?
        .iter()
        .filter(|v| v["state"]["tag"] == "0" || v["state"]["tag"] == 0);
    let Some(ob) = standard.next() else {
        if rows
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v["state"]["tag"].is_null())
        {
            return Err(unavailable());
        }
        return Ok(Position {
            supported: true,
            ..Default::default()
        });
    };
    if standard.next().is_some()
        || ob["state"]["owner"] != wallet
        || ob["state"]["lendingMarket"] != MARKET
    {
        return Err(unavailable());
    }
    let id = ob["obligationAddress"]
        .as_str()
        .filter(|s| bs58::decode(s).into_vec().is_ok_and(|v| v.len() == 32))
        .ok_or_else(unavailable)?;
    let data = fetch(format!("/klend/loans/{id}")).await?;
    parse_position(wallet, id, &data, ob)
}
fn parse_position(wallet: &str, id: &str, data: &Value, ob: &Value) -> Result<Position> {
    let timestamp = data["timestamp"].as_i64().ok_or_else(unavailable)?;
    if data["user"] != wallet
        || data["marketId"] != MARKET
        || data["loanId"] != id
        || !(-30000..=180000).contains(
            &chrono::Utc::now()
                .timestamp_millis()
                .saturating_sub(timestamp),
        )
    {
        return Err(unavailable());
    }
    let info = &data["loanInfo"];
    let mut p = Position {
        id: Some(id.to_owned()),
        ltv: number(&info["currentLtv"])?,
        max_ltv: number(&info["maxLtv"])?,
        liquidation: number(&info["liquidationLtv"])?,
        supported: data["elevationGroup"] == 0,
        ..Default::default()
    };
    for r in info["collateral"]["deposits"]
        .as_array()
        .ok_or_else(unavailable)?
    {
        p.supply += number(&r["tokenValue"])?;
        let key = &r["reserve"];
        let symbol = if key == SOL && r["tokenMint"] == SOL_WRAPPED_MINT {
            "SOL"
        } else if key == USDC && r["tokenMint"] == SOLANA_USDC_MINT {
            "USDC"
        } else {
            p.supported = false;
            continue;
        };
        if r["oracleStatus"] != "live" {
            p.supported = false
        }
        let shares = ob["state"]["deposits"]
            .as_array()
            .and_then(|a| a.iter().find(|x| x["depositReserve"] == *key))
            .and_then(|x| x["depositedAmount"].as_str())
            .unwrap_or("0");
        p.deposits.push(json!({"asset":symbol,"amount":number(&r["tokenAmount"])?,"withdrawable":number(&r["maxWithdrawableAmount"])?,"shares":shares,"price":number(&r["tokenPrice"])?}));
    }
    for r in info["debt"]["borrows"].as_array().ok_or_else(unavailable)? {
        p.debt += number(&r["tokenValue"])?;
        if r["reserve"] == USDC && r["tokenMint"] == SOLANA_USDC_MINT {
            p.usdc_debt += number(&r["tokenAmount"])?
        } else {
            p.supported = false
        }
        if r["oracleStatus"] != "live" {
            p.supported = false
        }
    }
    Ok(p)
}
async fn interest(state: &AppState, uid: Uuid, p: &Position) -> Result<D> {
    let Some(d) = p.deposits.iter().find(|r| r["asset"] == "USDC") else {
        sqlx::query("DELETE FROM lending_baseline WHERE user_id=$1")
            .bind(uid)
            .execute(&state.db)
            .await?;
        return Ok(D::ZERO);
    };
    let shares = number(&d["shares"])?;
    let n = number(&d["amount"])?;
    if shares == D::ZERO || n == D::ZERO {
        return Ok(D::ZERO);
    }
    let base:D=sqlx::query_scalar("INSERT INTO lending_baseline(user_id,obligation,shares,amount) VALUES($1,$2,$3,$4)
 ON CONFLICT(user_id) DO UPDATE SET obligation=$2,shares=$3,
 amount=CASE WHEN lending_baseline.obligation=$2 AND lending_baseline.shares=$3 THEN lending_baseline.amount ELSE $4 END,
 observed_at=CASE WHEN lending_baseline.obligation=$2 AND lending_baseline.shares=$3 THEN lending_baseline.observed_at ELSE now() END RETURNING amount")
 .bind(uid).bind(&p.id).bind(shares).bind(n).fetch_one(&state.db).await?;
    Ok((n - base)
        .max(D::ZERO)
        .min(number(&d["withdrawable"])?)
        .trunc_with_scale(2))
}

pub async fn debt_allowance(wallet: &str) -> Result<D> {
    let p = position(wallet).await?;
    if p.warning() {
        return Err(AppError::Conflict(
            "Reduce Kamino debt before using Harvest.".into(),
        ));
    }
    Ok(p.usdc_debt.max(p.debt))
}
async fn account(
    State(state): State<AppState>,
    jar: CookieJar,
    h: HeaderMap,
) -> Result<Json<Value>> {
    let (uid, w) = member(&state, &jar, &h, "read").await?;
    let p = position(&w).await?;
    let watch: Option<Value> =
        sqlx::query_scalar("SELECT to_jsonb(t)-'user_id' FROM lending_watch t WHERE user_id=$1")
            .bind(uid)
            .fetch_optional(&state.db)
            .await?;
    let linked:bool=sqlx::query_scalar("SELECT EXISTS(SELECT FROM telegram_links WHERE user_id=$1 AND notifications_enabled AND telegram_chat_id>0)").bind(uid).fetch_one(&state.db).await?;
    let earned = interest(&state, uid, &p).await?;
    let sale:Option<Value>=sqlx::query_scalar("SELECT jsonb_build_object('signature',signature,'profit',eligible::text,'repaid',EXISTS(SELECT FROM lending_activity a WHERE a.profit_signature=s.signature)) FROM verified_swaps s WHERE user_id=$1 AND eligible>0 AND NOT EXISTS(SELECT FROM harvest_reservations h WHERE h.signature=s.signature) ORDER BY slot DESC LIMIT 1").bind(uid).fetch_optional(&state.db).await?;
    Ok(Json(
        json!({"wallet":w,"interest":earned,"position":p,"warning":p.warning(),"watch":watch,"telegram":linked&&state.telegram.is_configured(),"sale":sale,"cap":CAP}),
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Intent {
    operation: String,
    asset: String,
    amount: String,
    wallet: String,
}
impl Intent {
    fn validate(&self) -> Result<(&'static str, D)> {
        let key = match (self.asset.as_str(), self.operation.as_str()) {
            ("USDC", "deposit" | "withdraw" | "borrow" | "repay") => USDC,
            ("SOL", "deposit" | "withdraw") => SOL,
            _ => return Err(invalid()),
        };
        if self.amount.len() > 22 || !self.amount.bytes().all(|c| c.is_ascii_digit() || c == b'.') {
            return Err(invalid());
        }
        let n = self.amount.parse::<D>().map_err(|_| invalid())?;
        if n <= D::ZERO || n > dec!(100000000) || n.scale() > if key == SOL { 9 } else { 6 } {
            return Err(invalid());
        }
        Ok((key, n))
    }
}
fn check(p: &Position, i: &Intent, n: D, price: D) -> Result<D> {
    if i.operation == "deposit" {
        return Ok(p.ltv);
    }
    if i.operation == "repay" {
        if n > p.usdc_debt {
            return Err(AppError::Conflict(
                "Repayment exceeds current USDC debt.".into(),
            ));
        }
        return Ok(p.ltv);
    }
    if !p.supported || price <= D::ZERO {
        return Err(AppError::Conflict(
            "Manage complex positions directly on Kamino.".into(),
        ));
    }
    let (collateral, debt) = if i.operation == "borrow" {
        if p.deposits.iter().any(|d| d["asset"] == "USDC") {
            return Err(AppError::Conflict(
                "Use SOL collateral without a USDC supply position to borrow USDC.".into(),
            ));
        }
        (p.supply, p.debt + n * price * dec!(1.01))
    } else {
        let d = p
            .deposits
            .iter()
            .find(|r| r["asset"] == i.asset)
            .ok_or_else(invalid)?;
        if n > number(&d["withdrawable"])? || n > number(&d["amount"])? {
            return Err(AppError::Conflict(
                "Amount exceeds withdrawable supply.".into(),
            ));
        }
        if p.debt == D::ZERO {
            return Ok(D::ZERO);
        }
        (p.supply - n * price.max(number(&d["price"])?), p.debt)
    };
    let bound = CAP.min(p.max_ltv).min(p.liquidation * dec!(0.8));
    if collateral <= D::ZERO || debt >= collateral * bound || p.warning() {
        return Err(AppError::Conflict(
            "Projected loan exceeds DenPay’s risk limit. Reduce debt first.".into(),
        ));
    }
    Ok(debt / collateral)
}
async fn prepare(
    State(state): State<AppState>,
    jar: CookieJar,
    h: HeaderMap,
    Json(i): Json<Intent>,
) -> Result<Json<Value>> {
    let (uid, w) = member(&state, &jar, &h, "prepare").await?;
    if w != i.wallet {
        return Err(AppError::Forbidden("Wallet changed. Sign in again.".into()));
    }
    let (key, n) = i.validate()?;
    if i.operation == "borrow" {
        let healthy: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT FROM vault_profiles WHERE user_id=$1 AND risk_state='healthy')",
        )
        .bind(uid)
        .fetch_one(&state.db)
        .await?;
        if !healthy {
            return Err(AppError::Conflict(
                "Borrowing paused by risk controls.".into(),
            ));
        }
    }
    let (p, r) = tokio::try_join!(position(&w), rates())?;
    let estimate = check(&p, &i, n, number(&r[&i.asset]["price"])?)?;
    let res = HTTP
        .post(format!("{}/ktx/klend/{}", base(), i.operation))
        .json(&json!({"wallet":w,"market":MARKET,"reserve":key,"amount":n.normalize().to_string()}))
        .send()
        .await
        .map_err(|_| unavailable())?;
    if !res.status().is_success() {
        return Err(AppError::Conflict(
            "Kamino could not build this operation. Check your balances and collateral.".into(),
        ));
    }
    let payload = res.json::<Value>().await.map_err(|_| unavailable())?;
    let tx = payload["transaction"]
        .as_str()
        .filter(|s| s.len() <= 1644)
        .ok_or_else(unavailable)?;
    let rpc = |method, params| state.solana.rpc_call(method, params);
    let (sim, table) = tokio::join!(
        rpc(
            "simulateTransaction",
            json!([tx,{"encoding":"base64","commitment":"confirmed","replaceRecentBlockhash":true,"sigVerify":false}])
        ),
        rpc(
            "getAccountInfo",
            json!([LUT,{"encoding":"base64","commitment":"confirmed"}])
        )
    );
    let sim = sim
        .map_err(|_| AppError::Conflict("Solana simulation unavailable. Try again.".into()))?
        .0;
    if sim["value"].get("err") != Some(&Value::Null) {
        return Err(AppError::Conflict(
            "Simulation failed. Check your token balance, collateral and SOL for fees.".into(),
        ));
    }
    let table = table.map_err(|_| unavailable())?.0;
    if table["value"]["owner"] != "AddressLookupTab1e1111111111111111111111111" {
        return Err(unavailable());
    }
    let block = sim["value"]["replacementBlockhash"]["blockhash"]
        .as_str()
        .ok_or_else(unavailable)?;
    Ok(Json(
        json!({"transaction":tx,"table":table["value"]["data"][0],"blockhash":block,"wallet":w,"position":p,"riskEstimate":estimate}),
    ))
}
#[derive(Deserialize)]
struct Receipt {
    signature: String,
    intent: Intent,
    profit_signature: Option<String>,
}
fn confirmed(tx: &Value, signature: &str, request: &Intent) -> Result<D> {
    let (reserve, amount) = request.validate()?;
    let msg = &tx["transaction"]["message"];
    let owner = &request.wallet;
    let meta = &tx["meta"];
    if tx["transaction"]["signatures"][0] != signature
        || msg["accountKeys"][0]["pubkey"].as_str() != Some(owner.as_str())
        || msg["accountKeys"][0]["signer"] != true
        || meta.get("err") != Some(&Value::Null)
    {
        return Err(invalid());
    }
    let (tag, index) = match request.operation.as_str() {
        "deposit" => ("d8e0bf1bcc9766af", 4),
        "borrow" => ("a1808ff5abc7c206", 4),
        "repay" => ("74aed54cb435d290", 3),
        "withdraw" => ("eb34779895c51407", 4),
        _ => return Err(invalid()),
    };
    let mut matched = false;
    for ix in msg["instructions"].as_array().ok_or_else(invalid)? {
        if ix["programId"] != "KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD" {
            continue;
        }
        let bytes = bs58::decode(ix["data"].as_str().ok_or_else(invalid)?)
            .into_vec()
            .map_err(|_| invalid())?;
        if bytes.len() != 16 || hex::encode(&bytes[..8]) != tag {
            continue;
        }
        let a = &ix["accounts"];
        if matched
            || a[0].as_str() != Some(owner.as_str())
            || a[2] != MARKET
            || a[index] != reserve
            || a[index + 1]
                != if reserve == SOL {
                    SOL_WRAPPED_MINT
                } else {
                    SOLANA_USDC_MINT
                }
        {
            return Err(invalid());
        }
        let raw = u64::from_le_bytes(bytes[8..].try_into().map_err(|_| invalid())?);
        if request.operation != "withdraw"
            && D::from_i128_with_scale(raw as i128, if reserve == SOL { 9 } else { 6 }) != amount
        {
            return Err(invalid());
        }
        matched = true;
    }
    if !matched {
        return Err(invalid());
    }
    if reserve != USDC {
        return Ok(D::ZERO);
    }
    let mut delta = D::ZERO;
    for (field, sign) in [("preTokenBalances", -D::ONE), ("postTokenBalances", D::ONE)] {
        for t in meta[field].as_array().ok_or_else(invalid)? {
            if t["owner"].as_str() == Some(owner.as_str()) && t["mint"] == SOLANA_USDC_MINT {
                let raw = t["uiTokenAmount"]["amount"]
                    .as_str()
                    .and_then(|v| v.parse::<u64>().ok())
                    .ok_or_else(invalid)?;
                delta += sign * D::from_i128_with_scale(raw as i128, 6);
            }
        }
    }
    if matches!(request.operation.as_str(), "borrow" | "withdraw") {
        if delta <= D::ZERO {
            return Err(invalid());
        }
        Ok(delta.min(amount))
    } else if delta < D::ZERO {
        Ok(D::ZERO)
    } else {
        Err(invalid())
    }
}
async fn status(
    State(state): State<AppState>,
    jar: CookieJar,
    h: HeaderMap,
    Json(r): Json<Receipt>,
) -> Result<Json<Value>> {
    let (uid, wallet) = member(&state, &jar, &h, "read").await?;
    if wallet != r.intent.wallet
        || r.signature.len() > 90
        || bs58::decode(&r.signature)
            .into_vec()
            .map_or(true, |x| x.len() != 64)
    {
        return Err(invalid());
    }
    let (tx,_)=state.solana.rpc_call("getTransaction",json!([r.signature,{"encoding":"jsonParsed","commitment":"finalized","maxSupportedTransactionVersion":0}])).await.map_err(|_|unavailable())?;
    if tx.is_null() {
        return Ok(Json(json!({"status":"pending"})));
    }
    if !tx["meta"]["err"].is_null() {
        return Ok(Json(json!({"status":"failed"})));
    }
    let Ok(delta) = confirmed(&tx, &r.signature, &r.intent) else {
        return Ok(Json(json!({"status":"unverified"})));
    };
    let sale = if r.intent.operation == "repay" {
        r.profit_signature
    } else {
        None
    };
    let written=sqlx::query("INSERT INTO lending_activity(signature,user_id,operation,asset,usdc_received,profit_signature) VALUES($1,$2,$3,$4,$5,(SELECT signature FROM verified_swaps WHERE signature=$6 AND user_id=$2 AND eligible>0)) ON CONFLICT DO NOTHING")
 .bind(&r.signature).bind(uid).bind(&r.intent.operation).bind(&r.intent.asset).bind(delta).bind(&sale).execute(&state.db).await?;
    if written.rows_affected() == 0 {
        let existing: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT FROM lending_activity WHERE signature=$1 AND user_id=$2)",
        )
        .bind(&r.signature)
        .bind(uid)
        .fetch_one(&state.db)
        .await?;
        if !existing {
            return Ok(Json(json!({"status":"unverified"})));
        }
    }
    Ok(Json(
        json!({"status":"finalized","topup":(delta/dec!(1.10)).trunc_with_scale(2)}),
    ))
}
#[derive(Deserialize)]
struct Watch {
    enabled: bool,
    freeze_cards: bool,
}
async fn watch(
    State(state): State<AppState>,
    jar: CookieJar,
    h: HeaderMap,
    Json(req): Json<Watch>,
) -> Result<Json<Value>> {
    let (uid, _) = member(&state, &jar, &h, "watch").await?;
    if req.enabled {
        sqlx::query("INSERT INTO lending_watch(user_id,freeze_cards) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET freeze_cards=$2,last_checked=NULL").bind(uid).bind(req.freeze_cards).execute(&state.db).await?;
    } else {
        sqlx::query("DELETE FROM lending_watch WHERE user_id=$1")
            .bind(uid)
            .execute(&state.db)
            .await?;
    }
    Ok(Json(json!({"enabled":req.enabled})))
}
pub async fn monitor(state: AppState) {
    loop {
        tokio::time::sleep(Duration::from_secs(15)).await;
        let Ok(rows)=sqlx::query("SELECT w.user_id,u.wallet_address FROM lending_watch w JOIN users u ON u.id=w.user_id WHERE NOT u.is_demo AND u.wallet_address IS NOT NULL AND (last_checked IS NULL OR last_checked<now()-interval '90 seconds') ORDER BY last_checked NULLS FIRST LIMIT 10").fetch_all(&state.db).await else{continue};
        for row in rows {
            let uid: Uuid = row.get("user_id");
            let wallet: String = row.get("wallet_address");
            if let Err(e) = observe(&state, uid, &wallet).await {
                tracing::warn!(error=%e,"lending_watch_failed");
            }
        }
    }
}
async fn observe(s: &AppState, uid: Uuid, w: &str) -> Result<()> {
    let pos = position(w).await;
    let row=sqlx::query("UPDATE lending_watch SET last_checked=now(),last_ltv=$2,last_error=$3 WHERE user_id=$1 RETURNING freeze_cards,(last_alert IS NULL OR last_alert<now()-interval '1 hour') AS notify").bind(uid).bind(pos.as_ref().ok().map(|p|p.ltv)).bind(pos.is_err()).fetch_optional(&s.db).await?;
    let Some(row) = row else { return Ok(()) };
    let p = pos?;
    if !p.warning() {
        return Ok(());
    }
    if row.get::<bool, _>("notify") {
        let chats=sqlx::query_scalar::<_,i64>("SELECT telegram_chat_id FROM telegram_links WHERE user_id=$1 AND notifications_enabled AND telegram_chat_id>0").bind(uid).fetch_all(&s.db).await?;
        let mut delivered = false;
        for chat in chats {
            if let Ok(Some(_))=s.telegram.send_message(chat,&format!("DenPay • Kamino LTV {}%. Review your borrowing position. Freezing a card cannot prevent liquidation.",(p.ltv*dec!(100)).round_dp(2)),None).await{delivered=true}
        }
        if delivered {
            sqlx::query("UPDATE lending_watch SET last_alert=now() WHERE user_id=$1")
                .bind(uid)
                .execute(&s.db)
                .await?;
        }
    }
    if row.get::<bool, _>("freeze_cards") {
        let cards=sqlx::query("SELECT c.id,c.vibed_card_id,c.updated_at FROM virtual_cards c JOIN lending_watch w ON w.user_id=c.user_id WHERE c.user_id=$1 AND w.freeze_cards AND NOT c.frozen AND c.status='active' AND c.livemode=$2").bind(uid).bind(s.config.is_live_mode()).fetch_all(&s.db).await?;
        for c in cards {
            let id: Uuid = c.get("id");
            let ver = c
                .get::<chrono::DateTime<chrono::Utc>, _>("updated_at")
                .timestamp_micros();
            if s.vibed
                .freeze_card(c.get("vibed_card_id"), &format!("ltv-{id}-{ver}"))
                .await
                .is_ok()
            {
                sqlx::query("UPDATE virtual_cards SET frozen=true,frozen_by_risk_engine=true,status='frozen',updated_at=now() WHERE id=$1 AND user_id=$2").bind(id).bind(uid).execute(&s.db).await?;
            } else {
                sqlx::query("UPDATE lending_watch SET last_error=true WHERE user_id=$1")
                    .bind(uid)
                    .execute(&s.db)
                    .await?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn intent(op: &str, asset: &str, n: &str) -> Intent {
        Intent {
            operation: op.into(),
            asset: asset.into(),
            amount: n.into(),
            wallet: "alice".into(),
        }
    }
    fn sol_position() -> Position {
        Position {
            supported: true,
            supply: dec!(1000),
            debt: dec!(100),
            ltv: dec!(0.1),
            max_ltv: dec!(0.74),
            liquidation: dec!(0.8),
            usdc_debt: dec!(100),
            deposits: vec![json!({"asset":"SOL","price":"100","amount":"10","withdrawable":"9"})],
            ..Default::default()
        }
    }
    #[test]
    fn amounts_and_assets_are_bounded() {
        for s in ["-3", "0", "4e5", "0.0000001", "NaN", "100000001"] {
            assert!(intent("deposit", "USDC", s).validate().is_err())
        }
        assert!(intent("deposit", "SOL", "0.000000001").validate().is_ok());
        assert!(intent("borrow", "SOL", "1").validate().is_err());
        assert!(intent("lend", "USDC", "3").validate().is_err());
    }
    #[test]
    fn cap_and_oracles() {
        let mut p = sol_position();
        let b = intent("borrow", "USDC", "100");
        assert_eq!(check(&p, &b, dec!(100), D::ONE).unwrap(), dec!(0.201));
        assert!(check(&p, &b, dec!(199), D::ONE).is_err());
        assert!(check(&p, &intent("withdraw", "SOL", "7"), dec!(7), dec!(100)).is_err());
        assert!(check(&p, &intent("withdraw", "SOL", "2"), dec!(2), dec!(100)).is_ok());
        p.max_ltv = dec!(0.18);
        assert!(check(&p, &b, dec!(100), D::ONE).is_err());
        p.supported = false;
        assert!(check(&p, &b, dec!(10), D::ONE).is_err());
        p.ltv = dec!(0.3);
        assert!(p.warning());
        assert!(check(&p, &intent("repay", "USDC", "100"), dec!(100), D::ONE).is_ok());
        assert!(check(&p, &intent("repay", "USDC", "101"), dec!(101), D::ONE).is_err());
    }
    #[test]
    fn rejects_stale_and_wrong_account() {
        let mut d = json!({"loanId":"id","user":"alice","marketId":MARKET,"timestamp":chrono::Utc::now().timestamp_millis(),"elevationGroup":0,"loanInfo":{"currentLtv":0,"maxLtv":0,"liquidationLtv":0,"collateral":{"deposits":[]},"debt":{"borrows":[]}}});
        assert!(parse_position("alice", "id", &d, &Value::Null).is_ok());
        assert!(parse_position("bob", "id", &d, &Value::Null).is_err());
        d["timestamp"] = json!(0);
        assert!(parse_position("alice", "id", &d, &Value::Null).is_err());
    }
    #[test]
    fn credits_only_owner_proceeds() {
        let mut ix = hex::decode("a1808ff5abc7c206").unwrap();
        ix.extend_from_slice(&100000000u64.to_le_bytes());
        let mut tx = json!({"transaction":{"signatures":["sig"],"message":{"accountKeys":[{"pubkey":"alice","signer":true}],"instructions":[{"programId":"KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD","accounts":["alice","ob",MARKET,"auth",USDC,SOLANA_USDC_MINT],"data":bs58::encode(ix).into_string()}]}},"meta":{"err":null,"preTokenBalances":[],"postTokenBalances":[{"owner":"alice","mint":SOLANA_USDC_MINT,"uiTokenAmount":{"amount":"99000000"}}]}});
        let i = intent("borrow", "USDC", "100");
        assert_eq!(confirmed(&tx, "sig", &i).unwrap(), dec!(99));
        assert!(confirmed(&tx, "other", &i).is_err());
        assert!(confirmed(&tx, "sig", &intent("borrow", "USDC", "101")).is_err());
        tx["meta"]["postTokenBalances"][0]["owner"] = json!("bob");
        assert!(confirmed(&tx, "sig", &i).is_err());
    }
    #[tokio::test]
    #[ignore = "reads the public Kamino API"]
    async fn public_market() {
        let r = rates().await.unwrap();
        assert!(number(&r["USDC"]["price"]).unwrap() > D::ZERO);
        // Example address published in the Kamino user obligations API documentation.
        let p = position("AcNSmd5CxwLs21TYUmhWt7CW2v159TdYRkvQxb1iBYRj")
            .await
            .unwrap();
        assert!(p.supply >= D::ZERO);
    }
}
