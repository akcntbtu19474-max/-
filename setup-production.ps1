<#
.SYNOPSIS
  Safe, idempotent Production `.env` setup script for No Limits Fitness Club WhatsApp Bot on Windows.

.DESCRIPTION
  Run from `C:\nolimits-bot\app`:
    powershell -NoProfile -ExecutionPolicy Bypass -File .\setup-production.ps1

  - Creates `C:\nolimits-bot\data`, `C:\nolimits-bot\data\backups`, and `.\logs` if missing (never deletes existing data).
  - Never overwrites an existing `.env` file.
  - Generates cryptographically strong random secrets for `SESSION_SECRET` and `WA_CREDENTIALS_KEY`.
  - Prompts securely (hidden input) for `GEMINI_API_KEY` without echoing, logging, or saving it anywhere else.
  - Leaves `APP_URL`, `ADMIN_PASSCODE`, Arbox, and webhook fields empty instead of inventing values.
  - Validates the generated/existing `.env` without printing any secret values.
  - Compatible with both Windows PowerShell 5.1 and PowerShell 7+.
#>

[CmdletBinding()]
param(
  [string]$DataDir = 'C:/nolimits-bot/data',
  [int]$Port = 3000,
  [switch]$SkipGeminiPrompt,
  [switch]$CheckOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
$AppDir = (Resolve-Path -LiteralPath $ScriptDir).Path
$EnvPath = Join-Path $AppDir '.env'
$GitIgnorePath = Join-Path $AppDir '.gitignore'
$LogsDir = Join-Path $AppDir 'logs'

# Normalize DATA_DIR to forward slashes for clean cross-platform .env parsing
$NormalizedDataDir = ($DataDir.Trim() -replace '\\', '/').TrimEnd('/')
if (-not $NormalizedDataDir) {
  throw 'DATA_DIR cannot be empty.'
}
$DataDirFsPath = $NormalizedDataDir -replace '/', '\'
$BackupsDirFsPath = Join-Path $DataDirFsPath 'backups'

if ($Port -lt 1 -or $Port -gt 65535) {
  throw "PORT must be between 1 and 65535 (got: $Port)."
}

function New-CryptoHexSecret {
  param([int]$ByteLength = 32)
  $bytes = New-Object byte[] $ByteLength
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $rng.GetBytes($bytes)
  } finally {
    $rng.Dispose()
  }
  return ([System.BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
}

function Read-DotEnvMap {
  param([Parameter(Mandatory = $true)][string]$Path)
  $map = @{}
  if (-not (Test-Path -LiteralPath $Path)) { return $map }
  $rawLines = [System.IO.File]::ReadAllLines($Path, [System.Text.Encoding]::UTF8)
  foreach ($rawLine in $rawLines) {
    $line = $rawLine.TrimStart([char]0xFEFF).Trim()
    if (-not $line -or $line.StartsWith('#')) { continue }
    $idx = $line.IndexOf('=')
    if ($idx -lt 1) { continue }
    $key = $line.Substring(0, $idx).Trim()
    $val = $line.Substring($idx + 1).Trim()
    if ($val.Length -ge 2) {
      if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
        $val = $val.Substring(1, $val.Length - 2)
      }
    }
    $map[$key] = $val
  }
  return $map
}

function Escape-DotEnvValue {
  param([string]$Value)
  if ($null -eq $Value) { return '' }
  $clean = $Value -replace "[`r`n]", ''
  $clean = $clean -replace '\\', '\\'
  $clean = $clean -replace '"', '\"'
  return $clean
}

function Test-SecretPlaceholder {
  param([string]$Value)
  if ([string]::IsNullOrWhiteSpace($Value)) { return $true }
  $v = $Value.Trim()
  return ($v -eq 'MY_GEMINI_API_KEY' -or $v -eq 'MY_APP_URL' -or $v -match '^(REPLACE|CHANGE_ME|TODO|YOUR_)')
}

function Set-RestrictedFileAcl {
  param([Parameter(Mandatory = $true)][string]$Path)
  try {
    $currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    if ([string]::IsNullOrWhiteSpace($currentUser)) { return $false }
    $null = & icacls $Path /inheritance:r /grant:r "${currentUser}:(R,W)" '*S-1-5-18:(F)' '*S-1-5-32-544:(F)' 2>$null
    return ($LASTEXITCODE -eq 0)
  } catch {
    return $false
  }
}

Write-Host ''
Write-Host '=== No Limits Fitness Club — Production Setup (Windows) ===' -ForegroundColor Cyan
Write-Host "App directory : $AppDir"
Write-Host "Data directory: $NormalizedDataDir"
Write-Host "Env file      : $EnvPath"
Write-Host ''

# 1) Verify .gitignore excludes .env before creating secrets
$gitIgnoreOk = $false
if (Test-Path -LiteralPath $GitIgnorePath) {
  $giLines = [System.IO.File]::ReadAllLines($GitIgnorePath)
  foreach ($l in $giLines) {
    $t = $l.Trim()
    if ($t -eq '.env' -or $t -eq '.env*') {
      $gitIgnoreOk = $true
      break
    }
  }
}
if (-not $gitIgnoreOk) {
  Write-Warning '.gitignore does not explicitly exclude .env / .env* — stop and verify before committing!'
} else {
  Write-Host '[OK] .gitignore excludes .env files.' -ForegroundColor Green
  if (Get-Command git -ErrorAction SilentlyContinue) {
    try {
      Push-Location -LiteralPath $AppDir
      $null = & git rev-parse --is-inside-work-tree 2>$null
      if ($LASTEXITCODE -eq 0) {
        $null = & git check-ignore -q '.env' 2>$null
        if ($LASTEXITCODE -ne 0) {
          Write-Warning 'git check-ignore did not match .env — check git rules!'
        }
      }
    } catch {
      # Non-fatal outside a git repo
    } finally {
      Pop-Location
    }
  }
}

# 2) Ensure persistent directories exist (never modifies or deletes existing files)
if (-not $CheckOnly) {
  foreach ($dir in @($DataDirFsPath, $BackupsDirFsPath, $LogsDir)) {
    if (-not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
      Write-Host "[CREATED] Directory: $dir" -ForegroundColor Green
    } else {
      Write-Host "[OK] Directory exists: $dir"
    }
  }
}

# 3) Create .env ONLY if it does NOT already exist
$existingAuthDb = Join-Path $DataDirFsPath 'wa_auth.db'
if (Test-Path -LiteralPath $EnvPath) {
  Write-Host ''
  Write-Host '[SKIP] Existing .env file detected — it was NOT overwritten.' -ForegroundColor Yellow
  Write-Host '       Running read-only validation without displaying any secret values...' -ForegroundColor Yellow
} elseif ($CheckOnly) {
  Write-Host ''
  Write-Host '[MISSING] .env file does not exist yet (CheckOnly mode — nothing created).' -ForegroundColor Yellow
  exit 1
} else {
  Write-Host ''
  if (Test-Path -LiteralPath $existingAuthDb) {
    Write-Warning "Existing wa_auth.db found at $existingAuthDb."
    Write-Warning 'If it was previously encrypted with a WA_CREDENTIALS_KEY, restore that original key into .env instead of keeping a newly generated key.'
  }

  $sessionSecret = New-CryptoHexSecret -ByteLength 32
  $waCredentialsKey = New-CryptoHexSecret -ByteLength 32

  $geminiKey = ''
  if (-not $SkipGeminiPrompt) {
    Write-Host 'Enter GEMINI_API_KEY (input is hidden, press Enter to leave empty and add later):' -ForegroundColor Cyan
    $secureInput = Read-Host -Prompt 'GEMINI_API_KEY' -AsSecureString
    if ($null -ne $secureInput -and $secureInput.Length -gt 0) {
      $bstr = [System.IntPtr]::Zero
      try {
        $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureInput)
        $geminiKey = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
        if ($null -ne $geminiKey) { $geminiKey = $geminiKey.Trim() }
      } finally {
        if ($bstr -ne [System.IntPtr]::Zero) {
          [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
        }
        $secureInput.Dispose()
      }
    }
  }

  $escapedGemini = Escape-DotEnvValue -Value $geminiKey
  # Clear local reference promptly
  $geminiKey = ''

  $lines = @(
    '# Generated by setup-production.ps1 — NEVER commit this file to GitHub.'
    '# Keep existing SESSION_SECRET and WA_CREDENTIALS_KEY unchanged across updates.'
    ''
    '# --- Server Runtime ---'
    'NODE_ENV=production'
    "PORT=$Port"
    ''
    '# --- Persistent Storage (outside the git repository) ---'
    "DATA_DIR=$NormalizedDataDir"
    ''
    '# --- WhatsApp Single-Instance Safety Guards ---'
    'WHATSAPP_AUTO_START=true'
    'WHATSAPP_ALLOW_MANUAL_CONNECT=false'
    ''
    '# --- Security & Admin Authentication ---'
    '# Leave ADMIN_PASSCODE empty to set it securely via the dashboard on first launch.'
    'ADMIN_PASSCODE=""'
    "SESSION_SECRET=$sessionSecret"
    "WA_CREDENTIALS_KEY=$waCredentialsKey"
    ''
    '# --- Gemini AI API ---'
    "GEMINI_API_KEY=`"$escapedGemini`""
    ''
    '# --- Public URL (leave empty until you have a real HTTPS domain) ---'
    'APP_URL=""'
    ''
    '# --- Out-of-Band External Alerts (optional) ---'
    'ALERT_WEBHOOK_ENABLED=false'
    'ALERT_WEBHOOK_URL=""'
    'ALERT_WEBHOOK_SECRET=""'
    ''
    '# --- Optional: Arbox Public API v3 Integration ---'
    'ARBOX_API_KEY=""'
    'ARBOX_BASE_URL="https://arboxserver.arboxapp.com/api/public/v3"'
    'ARBOX_LOCATION_ID=""'
    'ARBOX_SYNC_INTERVAL_MINUTES="5"'
  )

  # Write UTF-8 without BOM + CRLF line endings for Windows compatibility
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  $content = ($lines -join "`r`n") + "`r`n"
  [System.IO.File]::WriteAllText($EnvPath, $content, $utf8NoBom)

  # Clear local secret variables promptly
  $sessionSecret = ''
  $waCredentialsKey = ''
  $escapedGemini = ''
  $content = ''

  $aclRestricted = Set-RestrictedFileAcl -Path $EnvPath
  if ($aclRestricted) {
    Write-Host '[CREATED] .env written (UTF-8 without BOM) with restricted Windows ACL permissions.' -ForegroundColor Green
  } else {
    Write-Host '[CREATED] .env written (UTF-8 without BOM). Note: verify NTFS permissions manually if shared PC.' -ForegroundColor Yellow
  }
}

# 4) Validate essential variables WITHOUT printing secret values
Write-Host ''
Write-Host '=== Validation Summary (secret values are hidden) ===' -ForegroundColor Cyan

$envMap = Read-DotEnvMap -Path $EnvPath
$hasErrors = $false

function Check-ExactOrReport {
  param([string]$Name, [string]$Expected, [bool]$Required = $true)
  if (-not $envMap.ContainsKey($Name) -or [string]::IsNullOrWhiteSpace($envMap[$Name])) {
    if ($Required) {
      Write-Host "[FAIL] $Name is missing or empty." -ForegroundColor Red
      $script:hasErrors = $true
    } else {
      Write-Host "[INFO] $Name is empty." -ForegroundColor Gray
    }
    return
  }
  $val = $envMap[$Name]
  if ($val -eq $Expected) {
    Write-Host "[OK]   $Name=$val" -ForegroundColor Green
  } else {
    Write-Host "[WARN] $Name=$val (expected: $Expected)" -ForegroundColor Yellow
  }
}

Check-ExactOrReport -Name 'NODE_ENV' -Expected 'production' -Required $true

if ($envMap.ContainsKey('PORT')) {
  $parsedPort = 0
  if ([int]::TryParse($envMap['PORT'], [ref]$parsedPort) -and $parsedPort -ge 1 -and $parsedPort -le 65535) {
    Write-Host "[OK]   PORT=$parsedPort" -ForegroundColor Green
  } else {
    Write-Host "[FAIL] PORT is invalid (must be 1..65535)." -ForegroundColor Red
    $hasErrors = $true
  }
} else {
  Write-Host '[FAIL] PORT is missing.' -ForegroundColor Red
  $hasErrors = $true
}

if ($envMap.ContainsKey('DATA_DIR') -and -not [string]::IsNullOrWhiteSpace($envMap['DATA_DIR'])) {
  $cfgData = $envMap['DATA_DIR']
  $cfgDataFs = $cfgData -replace '/', '\'
  if (Test-Path -LiteralPath $cfgDataFs) {
    Write-Host "[OK]   DATA_DIR=$cfgData (directory exists)" -ForegroundColor Green
  } else {
    Write-Host "[FAIL] DATA_DIR=$cfgData (directory does not exist!)" -ForegroundColor Red
    $hasErrors = $true
  }
} else {
  Write-Host '[FAIL] DATA_DIR is missing or empty.' -ForegroundColor Red
  $hasErrors = $true
}

Check-ExactOrReport -Name 'WHATSAPP_AUTO_START' -Expected 'true' -Required $true
Check-ExactOrReport -Name 'WHATSAPP_ALLOW_MANUAL_CONNECT' -Expected 'false' -Required $true

foreach ($secretKey in @('SESSION_SECRET', 'WA_CREDENTIALS_KEY')) {
  $sVal = if ($envMap.ContainsKey($secretKey)) { $envMap[$secretKey] } else { '' }
  if ([string]::IsNullOrWhiteSpace($sVal) -or (Test-SecretPlaceholder -Value $sVal)) {
    Write-Host "[FAIL] $secretKey is missing or placeholder." -ForegroundColor Red
    $hasErrors = $true
  } elseif ($sVal.Length -lt 32) {
    Write-Host "[FAIL] $secretKey is too short (length=$($sVal.Length), need >= 32)." -ForegroundColor Red
    $hasErrors = $true
  } else {
    Write-Host "[OK]   $secretKey is set (hidden, length=$($sVal.Length))." -ForegroundColor Green
  }
}

$gVal = if ($envMap.ContainsKey('GEMINI_API_KEY')) { $envMap['GEMINI_API_KEY'] } else { '' }
if (Test-SecretPlaceholder -Value $gVal) {
  Write-Host '[WARN] GEMINI_API_KEY is empty — AI replies will stay unavailable until you set it locally in .env.' -ForegroundColor Yellow
} else {
  Write-Host "[OK]   GEMINI_API_KEY is set (hidden, length=$($gVal.Length))." -ForegroundColor Green
}

$appUrl = if ($envMap.ContainsKey('APP_URL')) { $envMap['APP_URL'] } else { '' }
if ([string]::IsNullOrWhiteSpace($appUrl) -or (Test-SecretPlaceholder -Value $appUrl)) {
  Write-Host '[INFO] APP_URL is empty (safe default; set only if you configure a real HTTPS domain).' -ForegroundColor Gray
} else {
  Write-Host "[OK]   APP_URL is configured." -ForegroundColor Green
}

$adminPass = if ($envMap.ContainsKey('ADMIN_PASSCODE')) { $envMap['ADMIN_PASSCODE'] } else { '' }
if ([string]::IsNullOrWhiteSpace($adminPass)) {
  Write-Host '[INFO] ADMIN_PASSCODE is empty — first visit to http://localhost:3000 lets you set it in the UI.' -ForegroundColor Gray
} else {
  Write-Host '[OK]   ADMIN_PASSCODE is set (hidden).' -ForegroundColor Green
}

# Check build artifacts readiness (informational)
Write-Host ''
if ((Test-Path -LiteralPath (Join-Path $AppDir 'dist\index.html')) -and (Test-Path -LiteralPath (Join-Path $AppDir 'dist-server\server.mjs'))) {
  Write-Host '[OK]   Build outputs found (dist\index.html, dist-server\server.mjs).' -ForegroundColor Green
} else {
  Write-Host '[INFO] Next step: run `npm ci` (if not yet installed) and `npm run build` before starting PM2.' -ForegroundColor Gray
}

if ($hasErrors) {
  Write-Host ''
  Write-Host 'Setup validation completed with ERRORS. Fix the [FAIL] items above before starting the bot.' -ForegroundColor Red
  exit 1
}

Write-Host ''
Write-Host '=== Setup Complete & Validated ===' -ForegroundColor Green
Write-Host 'Remember: NEVER commit .env or share its contents.' -ForegroundColor Gray
Write-Host 'Next steps (run in PowerShell inside C:\nolimits-bot\app):' -ForegroundColor Cyan
Write-Host '  npm ci' -ForegroundColor Cyan
Write-Host '  npm run build' -ForegroundColor Cyan
Write-Host '  pm2 start ecosystem.config.cjs --env production' -ForegroundColor Cyan
Write-Host '  pm2 save' -ForegroundColor Cyan
Write-Host ''
