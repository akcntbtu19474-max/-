# Safe, repeatable update & deploy script for a Windows 24/7 Always-On studio PC.
# Preserves DATA_DIR, SQLite databases, wa_auth.db, and .env completely.

$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppDir = Resolve-Path (Join-Path $ScriptDir '..')
Set-Location $AppDir

if (-not (Test-Path '.env')) {
  Write-Error "Missing .env file in $AppDir. Copy .env.example to .env and fill in values first."
  exit 1
}

Write-Host '[DEPLOY] 1/5 Taking pre-deploy WAL-safe backup...'
& powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\backup-db.ps1
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host '[DEPLOY] 2/5 Pulling latest verified code (fast-forward only)...'
& git pull --ff-only
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if (Test-Path 'package-lock.json') {
  Write-Host '[DEPLOY] 3/5 Installing exact dependencies (npm ci)...'
  & npm ci
} else {
  Write-Host '[DEPLOY] 3/5 Installing dependencies (npm install — no package-lock.json found)...'
  & npm install
}
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host '[DEPLOY] 4/5 Building frontend + production server bundle...'
& npm run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host '[DEPLOY] 5/5 Reloading PM2 single-instance runtime...'
if (-not (Test-Path 'logs')) {
  New-Item -ItemType Directory -Path 'logs' -Force | Out-Null
}
& pm2 startOrReload ecosystem.config.cjs --env production --update-env
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& pm2 save

$Port = if ($env:PORT -and $env:PORT.Trim()) { $env:PORT.Trim() } else { '3000' }
Write-Host "[DEPLOY] Done! Verifying http://127.0.0.1:$Port/api/health/live..."
Start-Sleep -Seconds 3
try {
  $resp = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health/live" -TimeoutSec 10
  Write-Host ($resp | ConvertTo-Json -Compress)
} catch {
  Write-Warning "Health check failed — run 'pm2 logs nolimits-whatsapp-bot' to inspect."
}
