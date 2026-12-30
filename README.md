# DenPay — Never-Sell Cross-Chain Wealth, Trading Terminal & Virtual Card OS

> **Spend your alpha, never your principal.**  
> Built on **Solana** + **all 3 Vibed White-Labels** (Cards API, Trading Terminal API, Telegram Bot) with **Rust + Axum + PostgreSQL 17** and **React + Tailwind CSS**.

## Live Production
- **Web App:** https://denpay.rbexp.com
- **Hosted Trading Terminal:** https://vibed.cards/t/denpay
- **Telegram Command Center:** [@Nyawitskw_bot](https://t.me/Nyawitskw_bot)

## Architecture
- `backend/crates/denpay-core`: Pure `rust_decimal` financial & risk math (Principal Shield, Volatility Haircut, Dynamic Safe-Spend Ceiling, Autonomous Circuit Breaker FSM, Spend-to-DCA Reverse Flywheel, Exact-Output Bridge Buffer).
- `backend/crates/denpay-server`: Unified Axum 0.8 + Tokio + SQLx PostgreSQL 17 server with SIWS Ed25519 authentication, HttpOnly cookies, anti-IDOR ownership enforcement, E.164 phone pre-validation, sliding-window rate limits, Relay + LI.FI + deBridge parallel cross-chain aggregator, Vibed Cards API v2.1 proxy, HMAC-SHA256 webhook verifier, durable background workers, SSE live telemetry, and Telegram webhook bot.
- `frontend/`: React 19 + TypeScript + Tailwind CSS v4 + Lightweight Charts + Solana (Phantom, Solflare, Backpack) & EVM wallet integration + 60-Second Zero-Login Judge Playground.
- `deploy/`: Hardened `systemd` service (`denpay.service`) and daily PostgreSQL backup script (`backup-pg.sh`).

## Quick Start
```bash
cp .env.example .env
# Fill in DATABASE_URL, SESSION_SECRET, VIBED_* keys, SOLANA_RPC_PRIMARY, TELEGRAM_BOT_TOKEN

# Run Rust tests
make test-backend

# Build frontend & release backend
make build

# Run local dev
make dev-backend
make dev-frontend
```

## Security & Disclaimers
- DenPay is a **non-custodial interface** and never stores user private keys.
- Virtual cards are issued via Vibed infrastructure (not a bank).
- Sensitive cardholder data (`number`, `cvv`, `details_url`, `wallet_link`) is strictly ephemeral (`Cache-Control: no-store`) and never persisted or logged.
