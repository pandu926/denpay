#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
(
  cd backend
  cargo build --quiet --bin denpay-server
  cargo run --quiet -p denpay-core --example scenarios > "$work/scenarios"
  cargo test -q -p denpay-server provider_sample -- --ignored --nocapture | sed -n 's/^PROVIDERS=//p' > "$work/providers"
)
pg_virtualenv -t python3 scripts/settlement_test.py "$work"
cp "$work/report" frontend/public/benchmark-results.json
cat "$work/report"
