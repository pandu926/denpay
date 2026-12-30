# DenPay — 60-Second Judge Walkthrough & Hackathon Submission Guide

## Live Links
- **Live Product:** https://denpay.rbexp.com
- **Hosted Vibed Trading Terminal:** https://vibed.cards/t/denpay
- **Telegram Command Center Bot:** https://t.me/Nyawitskw_bot

## 60-Second Zero-Login Judge Script
Open **https://denpay.rbexp.com** (no login, no wallet, and no real funds required):
1. **Step 1 — Live Cross-Chain Quote (Base → Solana):** Queries **Relay, LI.FI, and deBridge DLN** in parallel, applies a +0.35% anti-underpaid buffer, and ranks routes for moving EVM USDC onto Solana and into a Vibed virtual card.
2. **Step 2 — Live Mainnet Solana Trading Terminal:** Powered by all 10 **Vibed Terminal API** endpoints (`Trending / New / Stocks`, search, `1m–1D` OHLCV candlestick chart, Top Holders Concentration Forensics, latest on-chain trades, `$10/$100/$1K` liquidity depth probe, non-custodial Phantom/Solflare/Backpack swap, plus 1-click **Harvest Profit → Virtual Card**).
3. **Step 3 — Issue & Fund Vibed Virtual Card ($50):** Calls the live **Vibed Cards API (Sandbox)** with server-side `Idempotency-Key` protection, persists ACID state in PostgreSQL 17, and streams live latency telemetry via SSE.
4. **Step 4 — Simulate Real Purchase + Spend-to-DCA:** Simulates an `$18.40` purchase at `CLOUDFLARE PRO` via Vibed Sandbox → automatically accrues round-up + 2% cashback into the **Spend-to-DCA Reverse Flywheel** targeting SOL.
5. **Step 5 — Trigger -25% Flash Crash → Autonomous Circuit Breaker:** Runs the Rust `rust_decimal` Risk FSM → detects drawdown breach → automatically calls Vibed `POST /api/v1/cards/{id}/freeze` → follow-up `$25` charge is automatically **DECLINED** → confirm recovery in Vault or Telegram to unfreeze!

## Production Architecture
- **Backend:** Rust (`rustc 1.97`) + Axum 0.8 + Tokio + SQLx (`rust_decimal` exact financial math, zero floating-point drift)
- **Database:** PostgreSQL 17 ACID (16 normalized tables, idempotent webhooks, durable background workers, recovery credit ledger for `payment.underpaid`)
- **Frontend:** React 19 + TypeScript + Tailwind CSS v4 + Lightweight Charts + Solana & EVM Wallet integration
- **Security:** Sign-In With Solana (SIWS Ed25519), HttpOnly Secure cookies, strict card ownership checks, E.164 pre-validation, sliding-window rate limits, HMAC-SHA256 raw-body webhook verification, zero PAN/CVV storage or logging.
