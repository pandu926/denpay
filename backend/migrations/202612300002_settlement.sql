-- Bind each deployment to one environment. A live deployment needs a separate database.
CREATE TABLE deployment_mode (singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton), live boolean NOT NULL);
ALTER TABLE auth_nonces ADD COLUMN signing_message text;
CREATE UNIQUE INDEX one_accrual_per_purchase ON dca_queue(card_tx_id) WHERE card_tx_id IS NOT NULL;
CREATE TABLE verified_swaps (
 signature text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), mint text NOT NULL,
 slot bigint NOT NULL, token_delta numeric(38,18) NOT NULL, usdc_delta numeric(28,6) NOT NULL,
 basis numeric(28,8) NOT NULL, realized numeric(28,8) NOT NULL, eligible numeric(28,8) NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(user_id, mint, slot)
);
CREATE TABLE harvest_reservations (
 signature text PRIMARY KEY REFERENCES verified_swaps(signature),
 user_id uuid NOT NULL REFERENCES users(id), amount numeric(20,2) NOT NULL CHECK(amount>0),
 card_id text NOT NULL REFERENCES virtual_cards(vibed_card_id),
 payment_id uuid UNIQUE REFERENCES payment_orders(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX harvest_by_user ON harvest_reservations(user_id);
CREATE UNIQUE INDEX bridge_source_tx ON cross_chain_intents(source_chain_id,lower(source_tx_hash)) WHERE source_tx_hash IS NOT NULL;
