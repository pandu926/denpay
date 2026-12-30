#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="/var/backups/denpay"
mkdir -p "${BACKUP_DIR}"
TS="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="${BACKUP_DIR}/denpay_${TS}.sql.gz"

runuser -u postgres -- pg_dump --format=plain --no-owner denpay | gzip -9 > "${OUT}"
chmod 600 "${OUT}"

# Retain last 14 days
find "${BACKUP_DIR}" -type f -name "denpay_*.sql.gz" -mtime +14 -delete
echo "Backup created: ${OUT} ($(du -h "${OUT}" | cut -f1))"
