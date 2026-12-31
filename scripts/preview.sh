#!/usr/bin/env bash
# Serve the demo with a throwaway cluster and no application secrets.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ! -f frontend/public/benchmark-results.json ]]; then
  echo 'Run ./scripts/benchmarks.sh first.' >&2
  exit 1
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
(cd backend && cargo build --locked --bin denpay-server)
export FRONTEND_DIST_DIR="$work/site"
(cd frontend && node node_modules/typescript/bin/tsc --noEmit && node --input-type=module -e '
  import {build} from "vite";
  await build({build:{outDir:process.env.FRONTEND_DIST_DIR}});
  process.exit(0);
')
export APP_ENV=test APP_URL=http://127.0.0.1:8137 BIND_ADDR=127.0.0.1:8137 VIBED_MODE=sandbox
export SESSION_SECRET="$(python3 -c 'import secrets; print(secrets.token_hex(32))')"
export VIBED_TEST_API_KEY='' VIBED_LIVE_API_KEY='' VIBED_WEBHOOK_SECRET='' VIBED_TERMINAL_KEY=''
export TELEGRAM_BOT_TOKEN='' TELEGRAM_WEBHOOK_SECRET='' TELEGRAM_ADMIN_CHAT_ID='' DENPAY_SWAP_PROGRAMS=''
echo "Open $APP_URL/demo or $APP_URL/benchmarks"
pg_virtualenv -t bash -c '
  export DATABASE_URL="postgres://postgres:$PGPASSWORD@localhost:$PGPORT/postgres"
  exec backend/target/debug/denpay-server
'
