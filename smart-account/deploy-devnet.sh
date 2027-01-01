#!/usr/bin/env bash
# First deployment only. Never use a production wallet.
set -euo pipefail
cd "$(dirname "$0")"
rpc=https://api.devnet.solana.com
payer="$HOME/.config/denpay-dev/payer.json"
program="$HOME/.config/denpay-dev/program.json"
id=D7gxu94eHAudjuMRMW1c2oTRRmK39AknJXJvjgS7ifwK
[[ "$(solana -u "$rpc" genesis-hash)" == EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG ]] || exit 1
[[ "$(solana-keygen pubkey "$program")" == "$id" ]] || exit 1
[[ "$(solana-keygen pubkey "$payer")" == TsyNmavpebtfgsZUMY6bNQbTvDLKT5jTAiNxgPpuuEq ]] || exit 1
if solana -u "$rpc" account "$id" >/dev/null 2>&1; then
  echo "Program address in use. Skipping deployment." >&2
  exit 1
fi
cargo build-sbf --tools-version v1.57 --arch v3
file=target/deploy/denpay_sandbox.so
solana -u "$rpc" -k "$payer" program deploy --program-id "$program" --max-len "$(wc -c < "$file")" "$file"
solana -u "$rpc" -k "$payer" program show "$id"
