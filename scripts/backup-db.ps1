# WAL-safe backup script for No Limits Fitness Club SQLite databases (Windows PowerShell).
# Reads DATA_DIR from `.env` or environment (defaults to `.\data`).
# Never modifies or deletes the live databases (`trainer_bot.db`, `wa_auth.db`).

$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppDir = Resolve-Path (Join-Path $ScriptDir '..')
$EnvFile = Join-Path $AppDir '.env'

# Load simple KEY=VALUE lines from .env without overriding already-set env vars
if (Test-Path $EnvFile) {
  Get-Content $EnvFile | ForEach-Object {
    $line = $_.Trim()
    if (-not $line -or $line.StartsWith('#')) { return }
    $idx = $line.IndexOf('=')
    if ($idx -lt 1) { return }
    $key = $line.Substring(0, $idx).Trim()
    $val = $line.Substring($idx + 1).Trim()
    if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
      $val = $val.Substring(1, $val.Length - 2)
    }
    if (-not [Environment]::GetEnvironmentVariable($key, 'Process')) {
      [Environment]::SetEnvironmentVariable($key, $val, 'Process')
    }
  }
}

$DataDir = if ($env:DATA_DIR -and $env:DATA_DIR.Trim()) { $env:DATA_DIR.Trim() } else { Join-Path $AppDir 'data' }
$BackupDir = if ($env:BACKUP_DIR -and $env:BACKUP_DIR.Trim()) { $env:BACKUP_DIR.Trim() } else { Join-Path $DataDir 'backups' }
$RetentionDays = if ($env:RETENTION_DAYS -and $env:RETENTION_DAYS.Trim()) { [int]$env:RETENTION_DAYS } else { 14 }
$Timestamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')

if (-not (Test-Path $BackupDir)) {
  New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null
}

function Invoke-SqliteBackup {
  param(
    [Parameter(Mandatory = $true)][string]$Src,
    [Parameter(Mandatory = $true)][string]$Prefix
  )

  if (-not (Test-Path $Src)) {
    Write-Host "[BACKUP] Skipped $Prefix (not found: $Src)"
    return
  }

  $Dst = Join-Path $BackupDir "${Prefix}_${Timestamp}.db"
  $NodeCode = @'
import Database from 'better-sqlite3';
import fs from 'node:fs';
const src = process.argv[1];
const dst = process.argv[2];
const escaped = dst.replace(/'/g, "''");
const db = new Database(src, { readonly: true, fileMustExist: true });
try {
  db.exec("VACUUM INTO '" + escaped + "'");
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
'@

  Push-Location $AppDir
  try {
    & node --input-type=module -e $NodeCode $Src $Dst
    if ($LASTEXITCODE -ne 0) {
      throw "Backup failed for $Prefix (exit code $LASTEXITCODE)"
    }
  } finally {
    Pop-Location
  }

  Write-Host "[BACKUP] OK: $Dst"
}

Invoke-SqliteBackup -Src (Join-Path $DataDir 'trainer_bot.db') -Prefix 'nolimits_auto'
Invoke-SqliteBackup -Src (Join-Path $DataDir 'wa_auth.db') -Prefix 'wa_auth_auto'

# Retention cleanup (only removes automated backup files older than RetentionDays)
$Cutoff = (Get-Date).AddDays(-$RetentionDays)
Get-ChildItem -Path $BackupDir -File | Where-Object {
  ($_.Name -like 'nolimits_auto_*.db' -or $_.Name -like 'wa_auth_auto_*.db') -and $_.LastWriteTime -lt $Cutoff
} | Remove-Item -Force

Write-Host "[BACKUP] Completed at $((Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')) (retention=${RetentionDays}d)"
