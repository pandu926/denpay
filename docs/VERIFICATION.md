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

The demo test rejects unexpected write requests. It never needs a private key. The preview and benchmark scripts use temporary databases. The benchmark replaces [the results file](../frontend/public/benchmark-results.json) after a successful run. Restart the preview to see the new numbers.

## Read the evidence

- [Scenario generator](../backend/crates/denpay-core/examples/scenarios.rs) checks the reserve calculation over 10,000 deterministic inputs. The risk grid combines 40 drawdowns with 25 hourly moves. A freeze decision is expected at a 12% hourly drop or 15% drawdown.
- [Settlement test](../scripts/settlement_test.py) signs a test purchase, forces a failed database write and checks rollback. After a successful retry, 12 workers send 1,000 duplicate deliveries. The test also resends the same purchase under a different event ID and checks the resulting balance and queue.
- [Lending fixtures](../scripts/lending_fixture.py) exercise the four lending operations, interest tracking, monitoring preferences and card payment limits. Payment, Solana RPC and lending responses in this harness come from a local server.
- [Bridge sampling](../backend/crates/denpay-server/src/services/bridge.rs) requests one 50 USDC quote per provider from Base to Solana. Latency is a single observation. No cross-chain transfer is submitted.

These checks do not measure user adoption, live card acceptance, Telegram delivery or production liquidation outcomes.

## Public release

- `/readyz` reports `network=devnet`, `vibed_mode=sandbox` and `mainnet_transactions=false`. This checks the server and database. It does not verify external provider availability.
- `/demo` is browser-only until a visitor chooses to send feedback. `/demo?step=transfer` loads reference quotes and a simulated portfolio. `/app` and `/smart-account` open the Devnet pilot.
- The release build exposes only read-only market data, reference quotes and rates, demo calculations, health endpoints, static files and the pilot proxy. The legacy fixture routes require a debug build, a loopback test server and mock provider, and an explicit fixture flag.
- Verify with `DEMO_BASE=https://denpay.rbexp.com python3 scripts/landing_browser_test.py` and the corresponding demo and account tests. The account test exercises paper orders, lending and strategy controls at desktop and mobile widths. No wallet or survey submission is needed.

## Operator setup

The [systemd unit](../frontend/scripts/denpay-devnet.service) expects Node 26, the frontend scripts, package dependencies and shared TypeScript library files under `/opt/denpay-devnet`. Configure only `VIBED_MODE=sandbox` and a test key in `/etc/denpay-devnet.env`. Keep the Devnet delegate outside the repository. The systemd credential must match the public operator in `frontend/src/lib/earn.ts`. For a fork, change the public key and login domain in both the client and worker. Never install a user's wallet on the service.

Back up the restricted state directory under `/var/lib/denpay-devnet`. It contains wallet-to-card references and refill journals. If a refill remains pending, check the Devnet reserve signature and Vibed records before taking any action. Avoid replaying an uncertain charge under a new idempotency key. A revoked or expired grant can interrupt confirmation. Owners can still withdraw their test tokens.

The recorded test can be checked with `cd frontend && node scripts/verify-earn.mjs` using the original sandbox project credentials. A subsequent pilot test also verified [refill](https://explorer.solana.com/tx/4VZ5mvgkkM1jaJrcDjVR28XU4t4gGHaz4v3JYmTLVJjb3Tpe61EyTK1vmv4NADwSzJWALv6nNMSziQxHfdSEM6yT?cluster=devnet), [confirmation](https://explorer.solana.com/tx/nHR1JE7E1HtxcWAtZjw9aqnoMdUAEnw3wWFPd2JAg2YZrNnvChD4E53jL8Gx3Nv4ULNKXTH5Esk5ocTTr7AfVW2?cluster=devnet) and [revocation](https://explorer.solana.com/tx/2iKvK2gnkJqE3Kcc3BqG3y7jejdHaxQ3NNwzbd8zouMsaX9v8UFkAp6moz4tsLRoo72RKvGoyjuerpUxMMadQPVb?cluster=devnet) with the project wallet.
