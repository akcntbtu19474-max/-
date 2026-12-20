#!/usr/bin/env bash
# Safe, repeatable update & deploy script for the Ubuntu VPS Always-On runtime.
# Preserves DATA_DIR, SQLite databases, wa_auth.db, and .env completely.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

if [[ ! -f ".env" ]]; then
  echo "[DEPLOY] ERROR: Missing .env file in $APP_DIR. Copy .env.example to .env first."
  exit 1
fi

echo "[DEPLOY] 1/5 Taking pre-deploy WAL-safe backup..."
bash ./scripts/backup-db.sh

echo "[DEPLOY] 2/5 Pulling latest verified code (fast-forward only)..."
git pull --ff-only

echo "[DEPLOY] 3/5 Installing exact dependencies (npm ci)..."
npm ci

echo "[DEPLOY] 4/5 Building frontend + production server bundle..."
npm run build

echo "[DEPLOY] 5/5 Reloading PM2 single-instance runtime..."
mkdir -p logs
pm2 startOrReload ecosystem.config.cjs --env production --update-env
pm2 save

echo "[DEPLOY] Done! Verifying /api/health/live..."
sleep 3
curl -fsS http://127.0.0.1:${PORT:-3000}/api/health/live || echo "[DEPLOY] WARNING: Health check failed — check 'pm2 logs nolimits-whatsapp-bot'"
echo ""
