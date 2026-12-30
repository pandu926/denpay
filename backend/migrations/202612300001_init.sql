-- DenPay PostgreSQL 17 Production ACID Schema
-- All monetary quantities use NUMERIC(20, 8) for exact decimal arithmetic.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Users (Solana wallet-first or isolated sandbox demo identities)
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    wallet_address TEXT UNIQUE,
    client_ref TEXT UNIQUE NOT NULL,
    is_demo BOOLEAN NOT NULL DEFAULT FALSE,
    holder_tier TEXT NOT NULL DEFAULT 'public' CHECK (holder_tier IN ('public', 'holder', 'vault_pro')),
    denpay_token_balance NUMERIC(20, 8) NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. SIWS Single-use Nonces
CREATE TABLE IF NOT EXISTS auth_nonces (
    nonce TEXT PRIMARY KEY,
    wallet_address TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_auth_nonces_expires ON auth_nonces (expires_at);

-- 3. Authenticated Sessions (backed by HttpOnly Secure cookies)
CREATE TABLE IF NOT EXISTS auth_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT UNIQUE NOT NULL,
    user_agent TEXT,
    ip_addr TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id);

-- 4. Signed Telegram Account Binding
CREATE TABLE IF NOT EXISTS telegram_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    telegram_chat_id BIGINT UNIQUE NOT NULL,
    telegram_username TEXT,
    notifications_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_telegram_links_user ON telegram_links (user_id);

-- 5. Never-Sell Vault Profile (Principal Shield & Risk Parameters)
CREATE TABLE IF NOT EXISTS vault_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    principal_floor_usd NUMERIC(20, 8) NOT NULL DEFAULT 1000.00 CHECK (principal_floor_usd >= 0),
    safety_buffer_pct NUMERIC(10, 6) NOT NULL DEFAULT 0.05 CHECK (safety_buffer_pct >= 0 AND safety_buffer_pct <= 0.50),
    max_drawdown_pct NUMERIC(10, 6) NOT NULL DEFAULT 0.15 CHECK (max_drawdown_pct >= 0.02 AND max_drawdown_pct <= 0.80),
    harvest_split_to_card_pct NUMERIC(10, 6) NOT NULL DEFAULT 0.35 CHECK (harvest_split_to_card_pct >= 0 AND harvest_split_to_card_pct <= 1.00),
    spend_dca_roundup_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    spend_dca_cashback_pct NUMERIC(10, 6) NOT NULL DEFAULT 0.02 CHECK (spend_dca_cashback_pct >= 0 AND spend_dca_cashback_pct <= 0.25),
    dca_target_mint TEXT NOT NULL DEFAULT 'So11111111111111111111111111111111111111112',
    dca_target_symbol TEXT NOT NULL DEFAULT 'SOL',
    auto_freeze_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    risk_state TEXT NOT NULL DEFAULT 'healthy' CHECK (risk_state IN ('healthy', 'caution', 'circuit_open', 'recovery_cooldown')),
    last_equity_usd NUMERIC(20, 8) NOT NULL DEFAULT 1220.00,
    peak_equity_usd NUMERIC(20, 8) NOT NULL DEFAULT 1220.00,
    last_safe_spend_usd NUMERIC(20, 8) NOT NULL DEFAULT 0,
    last_health_score INT NOT NULL DEFAULT 92,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Virtual Cards (NEVER stores PAN, CVV, expiry, details_url, or wallet_link)
CREATE TABLE IF NOT EXISTS virtual_cards (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    vibed_card_id TEXT UNIQUE NOT NULL,
    livemode BOOLEAN NOT NULL DEFAULT FALSE,
    card_type TEXT NOT NULL DEFAULT 'standard' CHECK (card_type IN ('standard', 'online')),
    label TEXT NOT NULL DEFAULT 'DenPay Virtual Card',
    status TEXT NOT NULL DEFAULT 'active',
    last4 TEXT,
    wallet_method TEXT NOT NULL DEFAULT 'link',
    activation_pending BOOLEAN NOT NULL DEFAULT TRUE,
    balance_usd NUMERIC(20, 8) NOT NULL DEFAULT 0,
    frozen BOOLEAN NOT NULL DEFAULT FALSE,
    frozen_by_risk_engine BOOLEAN NOT NULL DEFAULT FALSE,
    first_topup_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_virtual_cards_user ON virtual_cards (user_id);

-- 7. Vibed Payment Orders (POST /api/v1/payments)
CREATE TABLE IF NOT EXISTS payment_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    vibed_payment_id TEXT UNIQUE NOT NULL,
    idempotency_key TEXT UNIQUE NOT NULL,
    livemode BOOLEAN NOT NULL DEFAULT FALSE,
    purpose TEXT NOT NULL CHECK (purpose IN ('card', 'topup')),
    card_type TEXT,
    vibed_card_id TEXT,
    amount_usd NUMERIC(20, 8) NOT NULL CHECK (amount_usd > 0),
    price_usd NUMERIC(20, 8) NOT NULL,
    fee_usd NUMERIC(20, 8) NOT NULL DEFAULT 0,
    pay_amount_usdc NUMERIC(20, 8) NOT NULL,
    pay_address TEXT NOT NULL,
    checkout_url TEXT,
    solana_pay_url TEXT,
    status TEXT NOT NULL DEFAULT 'waiting',
    received_usdc NUMERIC(20, 8) NOT NULL DEFAULT 0,
    error_message TEXT,
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payment_orders_user ON payment_orders (user_id);
CREATE INDEX IF NOT EXISTS idx_payment_orders_active ON payment_orders (status) WHERE status IN ('waiting', 'paid', 'processing');

-- 8. Cross-Chain Bridge Intents (EVM -> Solana USDC / Direct-to-Card)
CREATE TABLE IF NOT EXISTS cross_chain_intents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    source_chain_id BIGINT NOT NULL,
    source_chain_name TEXT NOT NULL,
    source_token TEXT NOT NULL,
    amount_in TEXT NOT NULL,
    expected_usdc_out NUMERIC(20, 8) NOT NULL,
    destination_address TEXT NOT NULL,
    payment_order_id UUID REFERENCES payment_orders(id) ON DELETE SET NULL,
    source_tx_hash TEXT,
    solana_tx_hash TEXT,
    status TEXT NOT NULL DEFAULT 'quoted' CHECK (status IN ('quoted', 'submitted', 'bridging', 'completed', 'failed', 'underpaid')),
    eta_seconds INT NOT NULL DEFAULT 45,
    total_fee_usd NUMERIC(20, 8) NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_bridge_intents_user ON cross_chain_intents (user_id);

-- 9. Alpha Harvest Events (Terminal Sell / Yield -> Principal vs Card Split)
CREATE TABLE IF NOT EXISTS harvest_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_mint TEXT NOT NULL,
    source_symbol TEXT NOT NULL,
    gross_profit_usd NUMERIC(20, 8) NOT NULL,
    retained_principal_usd NUMERIC(20, 8) NOT NULL,
    allocated_to_card_usd NUMERIC(20, 8) NOT NULL,
    solana_swap_signature TEXT,
    payment_order_id UUID REFERENCES payment_orders(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'created',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Card Transactions (synced from webhooks & API)
CREATE TABLE IF NOT EXISTS card_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    virtual_card_id UUID NOT NULL REFERENCES virtual_cards(id) ON DELETE CASCADE,
    vibed_tx_id TEXT UNIQUE NOT NULL,
    merchant TEXT NOT NULL,
    amount_usd NUMERIC(20, 8) NOT NULL,
    status TEXT NOT NULL,
    decline_reason TEXT,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_card_tx_card ON card_transactions (virtual_card_id, occurred_at DESC);

-- 11. Spend-to-DCA Reverse Flywheel Accumulator
CREATE TABLE IF NOT EXISTS dca_queue (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    card_tx_id UUID REFERENCES card_transactions(id) ON DELETE SET NULL,
    target_mint TEXT NOT NULL,
    target_symbol TEXT NOT NULL,
    accrued_usd NUMERIC(20, 8) NOT NULL CHECK (accrued_usd >= 0),
    source_type TEXT NOT NULL CHECK (source_type IN ('roundup', 'cashback', 'hybrid')),
    status TEXT NOT NULL DEFAULT 'accumulating' CHECK (status IN ('accumulating', 'ready', 'executed')),
    execution_signature TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    executed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_dca_queue_user_status ON dca_queue (user_id, status);

-- 12. Autonomous Risk & Circuit Breaker Audit Log
CREATE TABLE IF NOT EXISTS risk_actions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    virtual_card_id UUID REFERENCES virtual_cards(id) ON DELETE SET NULL,
    action_type TEXT NOT NULL,
    previous_state TEXT NOT NULL,
    new_state TEXT NOT NULL,
    drawdown_pct NUMERIC(10, 6) NOT NULL,
    volatility_pct NUMERIC(10, 6) NOT NULL DEFAULT 0,
    reason TEXT NOT NULL,
    vibed_api_called BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_risk_actions_user ON risk_actions (user_id, created_at DESC);

-- 13. User Recovery Credit Ledger (for payment.underpaid / card.failed protection)
CREATE TABLE IF NOT EXISTS user_credit_ledger (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount_usd NUMERIC(20, 8) NOT NULL,
    reason TEXT NOT NULL,
    ref_vibed_id TEXT UNIQUE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_user_credit_user ON user_credit_ledger (user_id);

-- 14. Signed Webhook Audit & Idempotency Table
CREATE TABLE IF NOT EXISTS webhook_events (
    event_id TEXT PRIMARY KEY,
    source TEXT NOT NULL CHECK (source IN ('vibed', 'telegram')),
    event_type TEXT NOT NULL,
    signature_valid BOOLEAN NOT NULL,
    process_status TEXT NOT NULL DEFAULT 'processed',
    summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_webhook_events_recent ON webhook_events (received_at DESC);

-- 15. Durable Background Job Queue (survives restarts via FOR UPDATE SKIP LOCKED)
CREATE TABLE IF NOT EXISTS background_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_type TEXT NOT NULL,
    dedupe_key TEXT UNIQUE,
    payload JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed')),
    attempts INT NOT NULL DEFAULT 0,
    max_attempts INT NOT NULL DEFAULT 40,
    next_run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    locked_until TIMESTAMPTZ,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_bg_jobs_runnable ON background_jobs (next_run_at) WHERE status = 'pending';

-- 16. Balance Reconciliation Snapshots
CREATE TABLE IF NOT EXISTS reconciliation_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    vibed_balance_usd NUMERIC(20, 8) NOT NULL,
    internal_credit_liability_usd NUMERIC(20, 8) NOT NULL,
    discrepancy_usd NUMERIC(20, 8) NOT NULL,
    livemode BOOLEAN NOT NULL DEFAULT FALSE,
    low_balance_alert BOOLEAN NOT NULL DEFAULT FALSE,
    checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
