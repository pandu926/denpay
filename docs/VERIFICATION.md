# Verifying DenPay

[Return to the README](../README.md) · [Interactive demo](https://denpay.rbexp.com/demo) · [Recorded results](../frontend/public/benchmark-results.json)

## Reproduce the checks

Install the [preview dependencies](../README.md#run-locally). Run commands from the repository root. The benchmark script also needs Python 3 with `requests`. The browser test needs Python Playwright with Chrome or Chromium.

| Command | Coverage |
| --- | --- |
| `(cd backend && cargo test --locked --workspace)` | Rust calculations, wallet checks, lending limits and settlement rules |
| `node --test frontend/tests/lending.mjs` | Unsigned Kamino deposit fixtures, amount and instruction validation, and cent rounding |
| `(cd backend && cargo test -p denpay-server public_market -- --ignored)` | Public Kamino data using an example wallet from the API documentation |
| `./scripts/benchmarks.sh` | Deterministic scenarios, quote sampling and a temporary PostgreSQL integration test |
| `python3 scripts/demo_browser_test.py` | All nine steps at desktop and mobile widths, including loan rejection, optional credit, reserve limits and reset. Run the preview first. This check needs network access to Kamino. |
| `python3 scripts/lending_browser_test.py` | Wallet review, cancellation, amount mismatch, simulated finality and mobile layout. Start `./scripts/preview.sh` in another terminal first. |

The browser test intercepts authentication, wallet and transaction calls. It never needs a private key. The preview and benchmark scripts use temporary databases. The benchmark replaces [the results file](../frontend/public/benchmark-results.json) after a successful run. Restart the preview to see the new numbers.

## Read the evidence

- [Scenario generator](../backend/crates/denpay-core/examples/scenarios.rs) checks the reserve calculation over 10,000 deterministic inputs. The risk grid combines 40 drawdowns with 25 hourly moves. A freeze decision is expected at a 12% hourly drop or 15% drawdown.
- [Settlement test](../scripts/settlement_test.py) signs a test purchase, forces a failed database write and checks rollback. After a successful retry, 12 workers send 1,000 duplicate deliveries. The test also resends the same purchase under a different event ID and checks the resulting balance and queue.
- [Lending fixtures](../scripts/lending_fixture.py) exercise the four lending operations, interest tracking, monitoring preferences and card payment limits. Payment, Solana RPC and lending responses in this harness come from a local server.
- [Bridge sampling](../backend/crates/denpay-server/src/services/bridge.rs) requests one 50 USDC quote per provider from Base to Solana. Latency is a single observation. No cross-chain transfer is submitted.

These checks do not measure user adoption, live card acceptance, Telegram delivery or production liquidation outcomes.

## Integration boundaries

### Trading and cards

Set `DENPAY_SWAP_PROGRAMS` to a comma-separated list of Solana program IDs verified for the deployed trading routes. Empty disables new trade credits. Never copy the test router into a deployment.

A credited swap needs a finalized transaction, the wallet as fee payer and signer, an approved top-level router instruction referencing that wallet, and opposite asset and USDC balance changes. The ledger calculates weighted average cost from recorded acquisitions. It cannot reconstruct missing trade history or price all network fees and rent in USD.

Harvest checks available USDC, recorded gains, pending requests and the protected target. In live card mode it also accounts for the supported Kamino position. The payment request still needs funding. A signed webhook or provider reconciliation reports settlement. An EVM hash alone does not establish completion. An underpayment credit records a claim in the ledger. It does not establish that a refund arrived.

A queued buy is an allocation. Live execution requires separate wallet funds and a finalized transaction matching the selected batch. Sandbox execution records a simulation.

### Kamino

DenPay reads the standard **Vanilla** position in Kamino's main market. It sends the public wallet address to Kamino for position lookup and unsigned transaction preparation. Other markets and leveraged products are outside this calculation.

- **Review** — The server simulates the unsigned transaction. The browser checks the wallet, program, asset, reserve, instructions and amount before wallet approval. Withdrawals use collateral shares. A changed exchange rate may require a new simulation.
- **Borrowing** — Risk-increasing requests must stay below the lowest of 30% LTV, Kamino's maximum LTV and 80% of the liquidation threshold. The estimate adds 1% to the new debt for risk calculations. Market moves and interest can change the result after review.
- **Monitoring** — Opted-in positions are queued for checks roughly every 90 seconds. Alerts start at 30% LTV or 80% of the liquidation threshold, whichever is lower. The notification cooldown is one hour. Card freezing is opt-in. Disabling monitoring does not unfreeze cards.
- **Interest** — The estimate compares observed USDC supply while collateral shares stay constant. A share change resets the baseline. Activity between observations may be missed. A withdrawal can include principal.
- **Allocation** — The suggested split uses up to 60% of the selected profit for USDC debt and 15% for the card. The rest stays in the wallet. Repayment and card funding require separate approval.
- **Card funding** — For a finalized USDC withdrawal or loan, the linked top-up is capped at net receipts divided by 1.10, rounded down to cents, with a $9 minimum. Only one linked payment request is permitted per signature. The provider sets the actual fee.

See Kamino's [transaction guide](https://docs.kamino.com/build/developers/api-vs-sdk), [loan data](https://docs.kamino.com/build/api-reference/borrow/user-and-loans-data/loan-detail) and [liquidation rules](https://docs.kamino.com/products/borrow/liquidations).

## Deployment checklist

1. Review [.env.example](../.env.example). Replace placeholders, set local paths and keep secrets outside Git. Only Vibed's [publishable Terminal key](https://vibed.cards/llms.txt) belongs in the browser.
2. Use separate databases for sandbox and live cards. Back up PostgreSQL before starting the server. SQLx applies [migrations](../backend/migrations) at startup. Check for duplicate non-null purchase IDs in `dca_queue.card_tx_id` and duplicate source hashes per chain in `cross_chain_intents` before applying the unique indexes.
3. Deploy matching backend and frontend versions. Check `/healthz`, `/readyz`, the card environment and the signed-in flow. Card sandbox mode does not turn wallet operations into testnet transactions.
