#!/usr/bin/env bash
# WAL-safe backup script for No Limits Fitness Club SQLite databases.
# Reads DATA_DIR from `.env` or environment (defaults to `./data`).
# Never modifies or deletes the live databases (`trainer_bot.db`, `wa_auth.db`).
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$APP_DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$APP_DIR/.env"
  set +a
fi

DATA_DIR="${DATA_DIR:-$APP_DIR/data}"
BACKUP_DIR="${BACKUP_DIR:-$DATA_DIR/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

backup_sqlite() {
  local src="$1"
  local prefix="$2"
  local dst="$BACKUP_DIR/${prefix}_${TIMESTAMP}.db"

  if [[ ! -f "$src" ]]; then
    echo "[BACKUP] Skipped $prefix (not found: $src)"
    return 0
  fi

  node --input-type=module -e "
    import Database from 'better-sqlite3';
    import fs from 'node:fs';
    const src = process.argv[1];
    const dst = process.argv[2];
    const escaped = dst.replace(/'/g, \"''\");
    const db = new Database(src, { readonly: true, fileMustExist: true });
    try {
      db.exec(\"VACUUM INTO '\" + escaped + \"'\");
    } finally {
      db.close();
    }
    const verify = new Database(dst, { readonly: true, fileMustExist: true });
    try {
      const res = verify.prepare('PRAGMA integrity_check').get();
      if (res?.integrity_check !== 'ok') {
        fs.unlinkSync(dst);
        throw new Error('integrity_check failed for ' + dst);
      }
    } finally {
      verify.close();
    }
    fs.chmodSync(dst, 0o600);
  " "$src" "$dst"

  echo "[BACKUP] OK: $dst"
}

cd "$APP_DIR"
backup_sqlite "$DATA_DIR/trainer_bot.db" "nolimits_auto"
backup_sqlite "$DATA_DIR/wa_auth.db" "wa_auth_auto"

# Retention cleanup (only removes automated backup files older than RETENTION_DAYS)
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'nolimits_auto_*.db' -o -name 'wa_auth_auto_*.db' \) -mtime +"$RETENTION_DAYS" -delete
echo "[BACKUP] Completed at $(date -u +%Y-%m-%dT%H:%M:%SZ) (retention=${RETENTION_DAYS}d)"
