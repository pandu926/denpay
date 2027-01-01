#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
cargo build-sbf --tools-version v1.57
runner=()
if [[ "$OSTYPE" == linux* && "$EUID" == 0 ]]; then
  runner=(systemd-run --collect --wait --pipe --same-dir -p IPAddressDeny=any -p IPAddressAllow=localhost)
else
  echo "Use a firewalled development machine. Agave can expose RPC and faucet ports on all interfaces." >&2
fi
exec "${runner[@]}" "$(command -v solana-test-validator)" --bind-address 127.0.0.1 --rpc-port 18899 \
  --faucet-port 18901 --dynamic-port-range 19000-19100 \
  --ledger "$(mktemp -d)" --bpf-program D7gxu94eHAudjuMRMW1c2oTRRmK39AknJXJvjgS7ifwK target/deploy/denpay_sandbox.so
