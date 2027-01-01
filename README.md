# DenPay

**Deposit USDC. Spend by card. Let DenPay handle the refill.**

[Try a $9.10 coffee](https://denpay.rbexp.com/demo) · [Open the Devnet pilot](https://denpay.rbexp.com/app) · [See the recorded test](https://denpay.rbexp.com/#proof) · [Benchmarks](https://denpay.rbexp.com/benchmarks)

The public build runs on **Solana Devnet and Vibed Sandbox**. The one-click demo simulates a purchase without a wallet. The connected pilot uses test USDC, a Kamino reserve on Devnet and a test card per wallet. **No mainnet transactions or real purchases.**

![Wallet-free DenPay demo](docs/coffee.png)

## Try the pilot

1. Connect a Devnet wallet with test SOL for fees and rent and 20 [Circle test USDC](https://faucet.circle.com/).
2. Choose **Deposit**. Optional automatic refills can use principal. Review the wallet login message and approve the Devnet transaction. The first card load redeems 10.30 receipts.
3. Choose **Spend** and try the $9.10 café purchase. At $0.90 the card is below the $1 threshold. The operator redeems another 9.38 receipts and checks that Vibed has restored the card to $10.
4. Choose **Withdraw** to revoke the grant and return the vault balance and remaining receipts' proceeds to your wallet. Disconnecting leaves the grant in effect until expiry.

The pilot supports ten external wallets and one café purchase per wallet. The operator has a one-hour grant and a 20 USDC daily cap including fees, resetting at midnight UTC. The grant can be revoked under Spend. The program is experimental and unaudited.

## Follow the money in nine steps

In the [extended simulation](https://denpay.rbexp.com/demo?step=transfer), compare routes from Base to Solana, then step through a separate example portfolio.

| Step | What happens |
| --- | --- |
| Reserve | A $1,000 target plus a 5% buffer protects $1,050 in the calculation. The $1,220 portfolio has $170 above that target. |
| Estimate | A 35% allocation gives $59.50. The market adjustment lowers the spending estimate to **$56.52**. |
| Kamino supply | Supply $900 of SOL and leave $320 in USDC. Change the projection period to compare supply interest and borrowing costs at current rates. |
| Borrow | Draw 100 USDC against the SOL for an initial 11.11% loan-to-value ratio (LTV). The optional $20 card transfer uses borrowed funds and leaves the debt unchanged. |
| Profit | The portfolio includes a $300 sale with a $200 cost. By default, $60 of the $100 profit repays debt, **$35** goes to the card and $5 stays in the wallet. |
| Purchase | An $18.40 charge leaves $16.60 on the card. The $0.60 round-up and $0.37 allocation queue **$0.97** toward a separately funded buy. |
| Market drop | A 25% SOL drop leaves $675 in collateral against $40 of debt, raising LTV to 5.93%. The price drop triggers the freeze rule. The next $5 charge is declined in the simulation. |

The projection assumes constant prices and rates. The repayment example excludes interest and fees. Try raising the principal target to $1,500. The estimated limit and simulated top-up both fall to zero.

## Smart account on Solana Devnet

Open [the proof section](https://denpay.rbexp.com/#proof) to inspect the recorded run without a wallet. With a Devnet wallet you can create an Earn vault, deposit [Circle test USDC](https://faucet.circle.com/) into one [KLend reserve](https://explorer.solana.com/address/HRwMj8uuoGVWCanKzKvpTWN5ZvXjtjKGxcFbn2qTPKMW?cluster=devnet) and redeem the receipt tokens. Use Devnet SOL for rent and fees. The [Anchor program](smart-account/src/earn.rs) restricts the mint, reserve, market and withdrawal destination. This test assumes at least one receipt per deposited USDC and one USDC per redeemed receipt. A change in the exchange rate can block the operation.

| Recorded test | Result |
| --- | --- |
| [Deposit](https://explorer.solana.com/tx/7KrkvYqUP4Y9BTCDEm3KrNrFLkPB4V9ddPprEfgvGJN1JMvDf2VWjtLkBujvdRbT1d9pqLJ1Rwqq2gguHPgCb73?cluster=devnet) | 20 Circle Devnet USDC supplied to KLend |
| [Initial withdrawal](https://explorer.solana.com/tx/4Tf9URz8wabAmEk3Nemxz9HXVRZ2CHECieMLuJsaHp1DPAXK5qiJpXDc6xomDqQNshbx8HsrjuvTWcho6WH5Rkrc?cluster=devnet) | 10.30 USDC returned to the vault, $10 credited on Vibed Sandbox |
| Sandbox purchase | $9.10 spent, leaving $0.90 below the $1 threshold |
| [Second withdrawal](https://explorer.solana.com/tx/4auNz9wFBpTpmaGQgc97bNZaVdqZN2jRRUzEHUPzgUGnU91wC3iHN78KFUYpWSSR6gGcR4cRbNx3Pu98ijTgcc5A?cluster=devnet) | 9.38 USDC returned to the vault, including the equivalent of $0.28 in fees |
| [Operator confirmation](https://explorer.solana.com/tx/59GYKuCDJ35ZjRHiJfkNewn6vfQsMQfpJicMVZXeWHegRh8yp7RuVFkoi1ZbFKbGzFHm6yCWtLimnegFfgmbt4QH?cluster=devnet) | Card balance restored to $10, 0.32 receipt tokens remaining |

**Two independent ledgers.** Redemptions use principal and remain in the owner's vault. The card receives test credits from Vibed’s sandbox balance. The operator reads the sandbox balance off-chain and reports it to the program. No Devnet tokens go to Vibed. The example demonstrates redemption and reconciliation. It makes no claim of realized yield.

### Per-wallet pilot

[Axum](backend/crates/denpay-server/src/main.rs) forwards same-origin pilot requests to a [loopback service](frontend/scripts/devnet-service.mjs). The service verifies a single-use wallet challenge and binds the card to the owner’s Earn account. The dedicated operator can reserve and confirm refills. Only the owner can release vault funds. A [reconciliation journal](frontend/scripts/card-cycle.mjs) records the sequence and transaction signature before requesting a sandbox top-up. A failed or ambiguous request may require manual reconciliation.

The CLI report `node frontend/scripts/pilot-report.mjs` reads local pilot state on the host. It excludes the project test wallet and reports opt-in survey totals separately. Responses are anonymous and may repeat.

### Original recorded test

The worker is limited to the project test wallet and one sandbox card. Connecting another wallet does not grant access to this card. The owner signs an hour-long authorization with a 20 USDC daily cap, including fees. A separate operator can redeem to the vault and acknowledge a refill. Only the owner can release vault tokens to an owner-controlled wallet. The authorization expires automatically and is independently revocable. The simulator pause button only controls the simulator.

The maintainer runs these scripts from `frontend/` with Node 26. They require the repository's private sandbox configuration and dedicated Devnet keypairs outside the repository. No API key is bundled into the web app.

- `node scripts/verify-earn.mjs` checks finalized Solana transactions and the matching three Vibed records without sending transactions.
- `node scripts/refill.mjs inspect` reads the test card. The initial setup uses `issue` once and `enable` for the owner grant.
- `node scripts/refill.mjs sync` reconciles once. The optional `watch` action polls every 15 seconds for up to one hour. The `purchase` action requests a $9.10 sandbox purchase and runs reconciliation. Use `revoke` to stop further operator withdrawals.
- `node scripts/check-earn-guards.mjs` runs RPC simulations against the post-test position while the grant is active.

The worker waits for finality before requesting a top-up. Each redemption has a sequence number and a unique Vibed idempotency key. A pending redemption blocks another one. Keep the private reconciliation journal under `~/.config/denpay-dev/`. A missing journal, an ambiguous payment or a stale request requires manual comparison with the provider ledger. This experimental program is unaudited.

### Local simulator

Run `./smart-account/local.sh` on a firewalled development machine with Agave 4.0, Cargo and SBF tools v1.57. Agave may expose RPC and faucet ports on all interfaces. On Linux as root the script uses systemd to limit traffic to localhost. Run `cd frontend && pnpm install --frozen-lockfile && node --test tests/*.mjs && pnpm dev` in a second terminal. Open [the local simulator](http://127.0.0.1:5173/smart-account?local). Its per-owner SPL mint, 5% simple APR and internal card ledger are synthetic. Reloading ends the temporary wallet session.

## Dashboard

| Tab | What you can do |
| --- | --- |
| [Overview](https://denpay.rbexp.com/app) | Deposit Devnet USDC, authorize refills, make the test purchase and withdraw. |
| [Transfer](https://denpay.rbexp.com/app#bridge) | Compare read-only quotes from six source networks to Solana. |
| [Trade](https://denpay.rbexp.com/app#terminal) | Search Vibed markets and inspect charts. Practice buys and sells with a separate $1,000 paper balance. The simulation applies a 0.7% fee, uses the displayed price and excludes slippage. Paper gains can be routed to a paper card. |
| [Lend](https://denpay.rbexp.com/app#lending) | View Kamino reference rates and simulate SOL supply, withdrawal, borrowing and repayment. Use the Devnet deposit link for test USDC. |
| [Cards](https://denpay.rbexp.com/app#vault) | Sign in with the owner wallet to inspect Vibed Sandbox activity and freeze or unfreeze a test card. |
| [System](https://denpay.rbexp.com/app#telemetry) | Inspect server readiness and the recorded Devnet run. |
| [Advanced](https://denpay.rbexp.com/app#advanced) | Model principal protection, allocation of profit, round-ups, extra savings and crash protection on a shared example portfolio. |

Paper trading uses browser session storage. The lending calculator and strategy simulator have separate example balances. Market history comes from Vibed with Binance SOL/USDC candles as a fallback for SOL. Mainnet orders, cross-chain execution and Telegram automation remain disabled. The settlement benchmark uses isolated mock providers.

## Run locally

Use a Linux environment with Rust supporting edition 2024, Node.js 22.18+ and pnpm 9, PostgreSQL 17 and `pg_virtualenv` from `postgresql-common`.

```sh
git clone https://github.com/pandu926/denpay.git
cd denpay
(cd frontend && pnpm install --frozen-lockfile)
./scripts/preview.sh
```

Open [localhost:8137/demo](http://127.0.0.1:8137/demo). The wallet-free preview uses a temporary database and needs no API keys or `.env` file. Stop it with Ctrl+C. Live quotes and rates need internet access. Automatic refills and feedback require the separately configured pilot service.

## Verify the results

The [recorded run](frontend/public/benchmark-results.json) covers **10,000 reserve calculations**, **1,000 market scenarios** and **1,000 duplicate webhook deliveries**. The replay test checks that a single purchase causes one debit and one buy allocation.

```sh
(cd backend && cargo test --locked --workspace)
node --test frontend/tests/lending.mjs
# Requires Python 3 with requests, PostgreSQL and network access
./scripts/benchmarks.sh
```

See the [verification guide](docs/VERIFICATION.md) for the test method, wallet checks, deployment settings and limitations.

## Code map

- [Financial calculations](backend/crates/denpay-core/src) — reserve, risk, profit allocation, round-ups and quote ranking in Rust.
- [API and workers](backend/crates/denpay-server/src) — Axum routes, wallet authentication, transaction verification and provider reconciliation.
- [Database migrations](backend/migrations) — PostgreSQL tables and constraints for settlement, trade records and lending.
- [Web app](frontend/src) — React and TypeScript views, wallet adapters and Kamino instruction checks.
