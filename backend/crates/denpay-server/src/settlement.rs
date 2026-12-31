use crate::error::AppError;
use denpay_core::{DcaAccumulationResult, DcaConfig, compute_spend_dca};
use rust_decimal::Decimal;
use serde_json::Value;
use sqlx::{PgConnection, Row};
use uuid::Uuid;

pub fn amount(v: &Value) -> Result<Decimal, AppError> {
    v.as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| v.to_string())
        .parse()
        .map_err(|_| AppError::BadRequest("Invalid monetary amount".into()))
}

pub struct Purchase<'a> {
    pub card: &'a str,
    pub id: &'a str,
    pub merchant: &'a str,
    pub usd: Decimal,
    pub status: &'a str,
}
pub async fn purchase(
    db: &mut PgConnection,
    p: Purchase<'_>,
) -> Result<(Uuid, bool, Option<DcaAccumulationResult>), AppError> {
    if p.id.is_empty() || p.usd <= Decimal::ZERO || p.usd.round_dp(2) != p.usd {
        return Err(AppError::BadRequest(
            "Missing transaction ID or invalid amount".into(),
        ));
    }
    let row = sqlx::query("SELECT id,user_id FROM virtual_cards WHERE vibed_card_id=$1 FOR UPDATE")
        .bind(p.card)
        .fetch_one(&mut *db)
        .await?;
    let uid: Uuid = row.get("user_id");
    let cid: Uuid = row.get("id");
    let approved = matches!(p.status, "approved" | "success" | "completed");
    let tx:Option<Uuid>=sqlx::query_scalar("INSERT INTO card_transactions(user_id,virtual_card_id,vibed_tx_id,merchant,amount_usd,status) VALUES($1,$2,$3,$4,$5,$6)
 ON CONFLICT(vibed_tx_id) DO UPDATE SET status=EXCLUDED.status WHERE card_transactions.status='pending' AND card_transactions.virtual_card_id=EXCLUDED.virtual_card_id AND card_transactions.amount_usd=EXCLUDED.amount_usd AND EXCLUDED.status!='pending' RETURNING id")
 .bind(uid).bind(cid).bind(p.id).bind(p.merchant).bind(-p.usd).bind(p.status).fetch_optional(&mut *db).await?;
    let Some(tx) = tx else {
        return Ok((uid, false, None));
    };
    if !approved {
        return Ok((uid, true, None));
    }
    sqlx::query("UPDATE virtual_cards SET balance_usd=balance_usd-$1,updated_at=now() WHERE id=$2")
        .bind(p.usd)
        .bind(cid)
        .execute(&mut *db)
        .await?;
    let v = sqlx::query("SELECT * FROM vault_profiles WHERE user_id=$1 FOR UPDATE")
        .bind(uid)
        .fetch_one(&mut *db)
        .await?;
    let mint: String = v.get("dca_target_mint");
    let pending=sqlx::query_scalar("SELECT COALESCE(sum(accrued_usd),0) FROM dca_queue WHERE user_id=$1 AND target_mint=$2 AND status!='executed'").bind(uid).bind(&mint).fetch_one(&mut *db).await?;
    let dca = compute_spend_dca(
        p.usd,
        pending,
        &DcaConfig {
            roundup_enabled: v.get("spend_dca_roundup_enabled"),
            cashback_pct: v.get("spend_dca_cashback_pct"),
            min_execution_usd: Decimal::ONE,
        },
    );
    if dca.total_added_usd > Decimal::ZERO {
        sqlx::query("INSERT INTO dca_queue(user_id,card_tx_id,target_mint,target_symbol,accrued_usd,source_type) VALUES($1,$2,$3,$4,$5,$6)").bind(uid).bind(tx).bind(&mint).bind(v.get::<String,_>("dca_target_symbol")).bind(dca.total_added_usd).bind(dca.source_type).execute(&mut *db).await?;
        if dca.ready_to_execute {
            sqlx::query("UPDATE dca_queue SET status='ready' WHERE user_id=$1 AND target_mint=$2 AND status='accumulating'").bind(uid).bind(mint).execute(&mut *db).await?;
        }
    }
    Ok((uid, true, Some(dca)))
}

// All three delivery channels (polling, sandbox response, webhook) lock the same order.
pub async fn payment(
    db: &mut PgConnection,
    id: &str,
    status: &str,
    pay: &Value,
) -> Result<Uuid, AppError> {
    let row = sqlx::query("SELECT * FROM payment_orders WHERE vibed_payment_id=$1 FOR UPDATE")
        .bind(id)
        .fetch_one(&mut *db)
        .await?;
    let uid: Uuid = row.get("user_id");
    let oid: Uuid = row.get("id");
    let old: String = row.get("status");
    let rank = |s: &str| match s {
        "waiting" => 0,
        "paid" => 1,
        "processing" => 2,
        "completed" | "failed" | "expired" | "underpaid" => 3,
        _ => -1,
    };
    if rank(status) < 0 {
        return Err(AppError::BadRequest("Unknown payment status".into()));
    }
    if rank(status) < rank(&old) || (rank(&old) == 3 && old != status) {
        return Ok(uid);
    }
    let recv = pay
        .get("received_usdc")
        .filter(|v| !v.is_null())
        .map(amount)
        .transpose()?
        .unwrap_or_default()
        .max(row.get("received_usdc"));
    let prev: Option<String> = row.get("vibed_card_id");
    let cid = pay["card_id"].as_str().or(prev.as_deref());
    if prev.is_some() && prev.as_deref() != cid {
        return Err(AppError::Conflict("Payment card mismatch".into()));
    }
    sqlx::query("UPDATE payment_orders SET status=$2,received_usdc=$3,vibed_card_id=$4,updated_at=now() WHERE id=$1").bind(oid).bind(status).bind(recv).bind(cid).execute(&mut *db).await?;
    if status == "completed" && old != status {
        let card = cid.ok_or_else(|| AppError::Conflict("Waiting for issued card ID".into()))?;
        let inserted=sqlx::query("INSERT INTO virtual_cards(user_id,vibed_card_id,livemode,card_type,label,status,activation_pending,balance_usd) VALUES($1,$2,$3,$4,'DenPay Virtual Card','active',true,$5)
 ON CONFLICT(vibed_card_id) DO UPDATE SET balance_usd=virtual_cards.balance_usd+EXCLUDED.balance_usd,updated_at=now() WHERE virtual_cards.user_id=EXCLUDED.user_id AND virtual_cards.livemode=EXCLUDED.livemode")
 .bind(uid).bind(card).bind(row.get::<bool,_>("livemode")).bind(row.get::<Option<String>,_>("card_type").unwrap_or("online".into())).bind(row.get::<Decimal,_>("amount_usd")).execute(&mut *db).await?;
        if inserted.rows_affected() != 1 {
            return Err(AppError::Conflict("Card ownership mismatch".into()));
        }
    }
    if matches!(status, "underpaid" | "failed" | "expired") && recv > Decimal::ZERO {
        sqlx::query("INSERT INTO user_credit_ledger(user_id,amount_usd,reason,ref_vibed_id) VALUES($1,$2,$3,$4) ON CONFLICT(ref_vibed_id) DO UPDATE SET amount_usd=GREATEST(user_credit_ledger.amount_usd,EXCLUDED.amount_usd)").bind(uid).bind(recv).bind(format!("payment.{status}")).bind(id).execute(&mut *db).await?;
    }
    let bridge = match status {
        "paid" | "processing" => "bridging",
        "expired" => "failed",
        "waiting" => return Ok(uid),
        s => s,
    };
    sqlx::query(
        "UPDATE cross_chain_intents SET status=$2,updated_at=now() WHERE payment_order_id=$1",
    )
    .bind(oid)
    .bind(bridge)
    .execute(&mut *db)
    .await?;
    sqlx::query("UPDATE harvest_events SET status=$2 WHERE payment_order_id=$1")
        .bind(oid)
        .bind(status)
        .execute(db)
        .await?;
    Ok(uid)
}
pub async fn sync(pool: &sqlx::PgPool, id: &str, pay: &Value) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;
    payment(
        &mut tx,
        id,
        pay["status"].as_str().unwrap_or("waiting"),
        pay,
    )
    .await?;
    tx.commit().await?;
    Ok(())
}
