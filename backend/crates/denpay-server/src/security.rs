use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

type HmacSha256 = Hmac<Sha256>;

/// Constant-time verification of Vibed X-Vibed-Signature (hex HMAC-SHA256 over raw body).
pub fn verify_vibed_hmac(secret: &str, raw_body: &[u8], signature_hex: &str) -> bool {
    if secret.is_empty() || signature_hex.is_empty() {
        return false;
    }
    let cleaned = signature_hex
        .trim()
        .strip_prefix("sha256=")
        .unwrap_or(signature_hex.trim());
    let Ok(provided) = hex::decode(cleaned) else {
        return false;
    };
    let Ok(mut mac) = HmacSha256::new_from_slice(secret.as_bytes()) else {
        return false;
    };
    mac.update(raw_body);
    let expected = mac.finalize().into_bytes();
    expected.as_slice().ct_eq(provided.as_slice()).into()
}

/// Constant-time verification of Telegram X-Telegram-Bot-Api-Secret-Token header.
pub fn verify_secret_header(expected: &str, provided: &str) -> bool {
    if expected.is_empty() || provided.is_empty() {
        return false;
    }
    expected.as_bytes().ct_eq(provided.as_bytes()).into()
}

/// Computes SHA-256 hex digest of a session token before persisting in PostgreSQL.
pub fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

/// Generates a signed 10-minute Telegram binding token: `<user_id>.<exp_unix>.<hmac_hex>`.
pub fn sign_telegram_link_token(secret: &str, user_id: &str, exp_unix: i64) -> String {
    let payload = format!("{user_id}.{exp_unix}");
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).expect("hmac key");
    mac.update(payload.as_bytes());
    let sig = hex::encode(mac.finalize().into_bytes());
    format!("{payload}.{sig}")
}

/// Verifies a signed Telegram binding token and returns user_id if valid & unexpired.
#[allow(dead_code)]
pub fn verify_telegram_link_token(secret: &str, token: &str, now_unix: i64) -> Option<String> {
    let parts: Vec<&str> = token.split('.').collect();
    if parts.len() != 3 {
        return None;
    }
    let user_id = parts[0];
    let exp_unix: i64 = parts[1].parse().ok()?;
    if exp_unix < now_unix {
        return None;
    }
    let payload = format!("{user_id}.{exp_unix}");
    if !verify_vibed_hmac(secret, payload.as_bytes(), parts[2]) {
        return None;
    }
    Some(user_id.to_string())
}

/// Verifies a Solana Ed25519 signature (base58 public key + base58 signature over UTF-8 message).
pub fn verify_solana_siws(wallet_b58: &str, message: &str, signature_b58: &str) -> bool {
    let Ok(pub_bytes) = bs58::decode(wallet_b58).into_vec() else {
        return false;
    };
    let Ok(sig_bytes) = bs58::decode(signature_b58).into_vec() else {
        return false;
    };
    if pub_bytes.len() != 32 || sig_bytes.len() != 64 {
        return false;
    }
    let Ok(pub_arr): Result<[u8; 32], _> = pub_bytes.try_into() else {
        return false;
    };
    let Ok(sig_arr): Result<[u8; 64], _> = sig_bytes.try_into() else {
        return false;
    };
    let Ok(vk) = VerifyingKey::from_bytes(&pub_arr) else {
        return false;
    };
    let sig = Signature::from_bytes(&sig_arr);
    vk.verify(message.as_bytes(), &sig).is_ok()
}

/// Strict E.164 international phone validator BEFORE hitting Vibed Cards API.
/// Prevents invalid numbers from triggering Vibed's 3-refusal 10-minute global card-type pause.
pub fn validate_e164_phone(raw: &str) -> Result<String, String> {
    let cleaned: String = raw
        .chars()
        .filter(|c| *c == '+' || c.is_ascii_digit())
        .collect();
    if !cleaned.starts_with('+') {
        return Err("Phone number must be in international E.164 format (e.g. +14155550123)".into());
    }
    let digits = &cleaned[1..];
    if digits.len() < 8 || digits.len() > 15 {
        return Err("Phone number must contain 8 to 15 digits after '+'".into());
    }
    if digits.starts_with('0') {
        return Err("Country calling code cannot start with 0".into());
    }
    if digits.chars().all(|d| d == digits.chars().next().unwrap_or('0')) {
        return Err("Phone number appears invalid (repeated digits)".into());
    }
    Ok(cleaned)
}

/// Sliding-window in-memory rate limiter for per-user, reveal, and global card issuance protection.
pub struct SlidingWindowLimiter {
    buckets: Mutex<HashMap<String, VecDeque<Instant>>>,
}

impl Default for SlidingWindowLimiter {
    fn default() -> Self {
        Self::new()
    }
}

impl SlidingWindowLimiter {
    pub fn new() -> Self {
        Self {
            buckets: Mutex::new(HashMap::new()),
        }
    }

    /// Returns Ok(()) if allowed, or Err(retry_after_secs) if limit exceeded.
    pub fn check(&self, key: &str, max_requests: u32, window: Duration) -> Result<(), u64> {
        let now = Instant::now();
        let mut guard = self.buckets.lock().unwrap_or_else(|e| e.into_inner());
        let q = guard.entry(key.to_string()).or_default();
        while let Some(&front) = q.front() {
            if now.duration_since(front) >= window {
                q.pop_front();
            } else {
                break;
            }
        }
        if q.len() as u32 >= max_requests {
            let wait = q
                .front()
                .map(|f| window.saturating_sub(now.duration_since(*f)).as_secs().max(1))
                .unwrap_or(10);
            return Err(wait);
        }
        q.push_back(now);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hmac_verification_works() {
        let secret = "whsec_test_123";
        let body = br#"{"id":"evt_1","type":"test.ping"}"#;
        let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).unwrap();
        mac.update(body);
        let sig = hex::encode(mac.finalize().into_bytes());

        assert!(verify_vibed_hmac(secret, body, &sig));
        assert!(verify_vibed_hmac(secret, body, &format!("sha256={sig}")));
        assert!(!verify_vibed_hmac(secret, body, "deadbeef"));
        assert!(!verify_vibed_hmac("wrong", body, &sig));
    }

    #[test]
    fn phone_e164_prevalidator_blocks_garbage() {
        assert_eq!(validate_e164_phone("+1 (415) 555-0123").unwrap(), "+14155550123");
        assert_eq!(validate_e164_phone("+6281234567890").unwrap(), "+6281234567890");
        assert!(validate_e164_phone("08123456789").is_err());
        assert!(validate_e164_phone("+11111111111").is_err());
        assert!(validate_e164_phone("+12345").is_err());
    }

    #[test]
    fn telegram_link_token_roundtrip() {
        let tok = sign_telegram_link_token("sec", "usr-42", 2000);
        assert_eq!(verify_telegram_link_token("sec", &tok, 1500), Some("usr-42".into()));
        assert_eq!(verify_telegram_link_token("sec", &tok, 2500), None);
        assert_eq!(verify_telegram_link_token("bad", &tok, 1500), None);
    }
}
