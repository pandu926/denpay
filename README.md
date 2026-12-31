# DenPay

**How much of a winning trade can you spend while keeping your reserve intact?**

DenPay connects a Solana trading terminal, Kamino lending and a Vibed virtual card. Set a principal target, add a buffer, then compare your estimated spending limit with the profit you actually realized.

[**Try the 60-second demo**](https://denpay.rbexp.com/demo) · [Open DenPay](https://denpay.rbexp.com/) · [Explore lending](https://denpay.rbexp.com/lending) · [View benchmarks](https://denpay.rbexp.com/benchmarks)

> The demo needs no wallet and moves no funds. The public app uses **sandbox cards**. Trading, wallet transfers and Kamino operations can request **real mainnet transactions**.

[![DenPay reserve settings and calculation for a $1,220 example portfolio](docs/reserve.png)](https://denpay.rbexp.com/demo)

## Follow the money in nine steps

In the [demo](https://denpay.rbexp.com/demo), compare routes from Base to Solana, then step through a separate example portfolio.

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

## What runs today

| Feature | Behavior |
| --- | --- |
| [Transfer](https://denpay.rbexp.com/#bridge) | Compare quotes from Relay, LI.FI and deBridge for USDC on Solana. Card funding tracks the provider’s payment status. |
| [Trade](https://denpay.rbexp.com/#terminal) | Explore Vibed market data and review swaps in your wallet. The server can calculate weighted average cost from verified acquisitions. Swap credit and profit-based top-ups are disabled on the public deployment until trusted router IDs are configured. |
| [Lend](https://denpay.rbexp.com/lending) | View Kamino rates, supply or withdraw SOL and USDC, borrow USDC against SOL, and repay debt. Each mainnet action requires wallet approval. |
| [Cards](https://denpay.rbexp.com/#vault) | Test card payments, spending rules and purchase round-ups. Signed webhook processing records the debit and buy allocation together. |
| Risk monitoring | Opt in to loan-to-value alerts and optional card freezes. Link Telegram under Cards for notifications. Freezing a card cannot prevent collateral liquidation. |

The reserve limits **Harvest payment requests**. It does not lock wallet assets on-chain. Manual transfers remain under the user's control. Borrowed funds remain debt.

## Run locally

Use a Linux environment with Rust supporting edition 2024, Node.js 22.18+ and pnpm 9, PostgreSQL 17 and `pg_virtualenv` from `postgresql-common`.

```sh
git clone https://github.com/pandu926/denpay.git
cd denpay
(cd frontend && pnpm install --frozen-lockfile)
./scripts/preview.sh
```

Open [localhost:8137/demo](http://127.0.0.1:8137/demo). The preview uses a temporary database and needs no API keys or `.env` file. Stop it with Ctrl+C. Live quotes and rates need internet access.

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
