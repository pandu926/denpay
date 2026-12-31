-- Opt-in monitoring for the authenticated wallet's Kamino vanilla obligation.
CREATE TABLE lending_watch (
 user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 freeze_cards boolean NOT NULL DEFAULT false,
 last_checked timestamptz,
 last_alert timestamptz,
 last_ltv numeric,
 last_error boolean NOT NULL DEFAULT false
);
-- Reset the interest comparison whenever the wallet's collateral shares change.
CREATE TABLE lending_baseline (
 user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 obligation text NOT NULL,
 shares numeric(20,0) NOT NULL CHECK(shares>0),
 amount numeric(38,18) NOT NULL CHECK(amount>0),
 observed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE lending_activity(
 signature text PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 operation text NOT NULL CHECK(operation IN ('borrow','withdraw','deposit','repay')),
 asset text NOT NULL CHECK(asset IN ('SOL','USDC')),
 usdc_received numeric(28,6) NOT NULL DEFAULT 0 CHECK(usdc_received>=0),
 card_id text REFERENCES virtual_cards(vibed_card_id),
 profit_signature text UNIQUE REFERENCES verified_swaps(signature),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lending_activity_owner ON lending_activity(user_id,created_at);
