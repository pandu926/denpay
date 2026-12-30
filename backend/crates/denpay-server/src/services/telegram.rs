use std::time::Duration;

use reqwest::Client;
use serde_json::{Value, json};

use crate::config::SecretString;

#[derive(Clone)]
pub struct TelegramClient {
    http: Client,
    token: SecretString,
}

impl TelegramClient {
    pub fn new(token: SecretString) -> Self {
        let http = Client::builder()
            .timeout(Duration::from_secs(10))
            .user_agent("DenPay-TG/1.0")
            .build()
            .expect("telegram reqwest client");
        Self { http, token }
    }

    pub fn is_configured(&self) -> bool {
        !self.token.is_empty()
    }

    fn endpoint(&self, method: &str) -> String {
        format!("https://api.telegram.org/bot{}/{}", self.token.expose(), method)
    }

    pub async fn set_webhook(&self, webhook_url: &str, secret_token: &str) -> Result<Value, String> {
        if !self.is_configured() {
            return Err("Telegram bot token not configured".into());
        }
        let resp = self
            .http
            .post(self.endpoint("setWebhook"))
            .json(&json!({
                "url": webhook_url,
                "secret_token": secret_token,
                "allowed_updates": ["message", "callback_query"],
                "drop_pending_updates": false
            }))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        resp.json::<Value>().await.map_err(|e| e.to_string())
    }

    pub async fn send_message(
        &self,
        chat_id: i64,
        text: &str,
        reply_markup: Option<Value>,
    ) -> Result<Option<i64>, String> {
        if !self.is_configured() {
            return Ok(None);
        }
        let mut body = json!({
            "chat_id": chat_id,
            "text": text,
            "parse_mode": "HTML",
            "disable_web_page_preview": true
        });
        if let Some(rm) = reply_markup {
            body["reply_markup"] = rm;
        }
        let resp = self
            .http
            .post(self.endpoint("sendMessage"))
            .json(&body)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let val: Value = resp.json().await.unwrap_or_default();
        Ok(val.pointer("/result/message_id").and_then(|v| v.as_i64()))
    }

    /// Sends sensitive message (such as virtual card details) and auto-deletes it after `ttl_secs`.
    pub async fn send_ephemeral_message(&self, chat_id: i64, text: &str, ttl_secs: u64) {
        if let Ok(Some(msg_id)) = self.send_message(chat_id, text, None).await {
            let client = self.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_secs(ttl_secs)).await;
                let _ = client.delete_message(chat_id, msg_id).await;
            });
        }
    }

    pub async fn delete_message(&self, chat_id: i64, message_id: i64) -> Result<(), String> {
        if !self.is_configured() {
            return Ok(());
        }
        let _ = self
            .http
            .post(self.endpoint("deleteMessage"))
            .json(&json!({
                "chat_id": chat_id,
                "message_id": message_id
            }))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub async fn answer_callback(&self, callback_id: &str, text: &str) {
        if !self.is_configured() {
            return;
        }
        let _ = self
            .http
            .post(self.endpoint("answerCallbackQuery"))
            .json(&json!({
                "callback_query_id": callback_id,
                "text": text,
                "show_alert": false
            }))
            .send()
            .await;
    }
}
