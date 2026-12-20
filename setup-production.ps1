<#
.SYNOPSIS
  Safe, idempotent Production `.env` setup & repair script for No Limits Fitness Club WhatsApp Bot on Windows.

.DESCRIPTION
  Run from `C:\nolimits-bot\app`:
    powershell -NoProfile -ExecutionPolicy Bypass -File .\setup-production.ps1

  - Creates a new `.env` if missing, OR safely repairs an existing `.env` in place.
  - NEVER overwrites existing valid secrets, API keys, comments, or custom variables.
  - Repairs missing/empty production values:
      NODE_ENV=production
      PORT=3000
      DATA_DIR=C:/nolimits-bot/data
      WHATSAPP_AUTO_START=true (updates false -> true)
      WHATSAPP_ALLOW_MANUAL_CONNECT=false
      SESSION_SECRET=<32-byte crypto hex> (only if missing/empty/placeholder)
      WA_CREDENTIALS_KEY=<32-byte crypto hex> (only if missing/empty/placeholder AND no encrypted enc:v1: data exists)
  - Prompts securely (hidden input) for GEMINI_API_KEY ONLY if missing/empty/placeholder (Enter skips).
  - Writes UTF-8 without BOM + CRLF atomically and restricts Windows NTFS ACL permissions.
  - Validates the final `.env` without printing any secret values.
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

$NormalizedDefaultDataDir = ($DataDir.Trim() -replace '\\', '/').TrimEnd('/')
if (-not $NormalizedDefaultDataDir) {
  throw 'DATA_DIR cannot be empty.'
}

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

function Read-DotEnvLines {
  param([Parameter(Mandatory = $true)][string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return @() }
  [string[]]$lines = @([System.IO.File]::ReadAllLines($Path, [System.Text.Encoding]::UTF8))
  if ($lines.Count -gt 0 -and $null -ne $lines[0]) {
    $lines[0] = $lines[0].TrimStart([char]0xFEFF)
  }
  return @($lines)
}

function Parse-DotEnvMapFromLines {
  param(
    [AllowNull()]
    [AllowEmptyCollection()]
    [AllowEmptyString()]
    [string[]]$Lines = @()
  )
  $map = @{}
  if ($null -eq $Lines) { return $map }
  foreach ($rawLine in $Lines) {
    if ($null -eq $rawLine) { continue }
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

function Set-DotEnvKeyInLines {
  param(
    [Parameter(Mandatory = $true)]
    [AllowEmptyCollection()]
    [AllowEmptyString()]
    [System.Collections.Generic.List[string]]$Lines,
    [Parameter(Mandatory = $true)][string]$Key,
    [Parameter(Mandatory = $true)][string]$FormattedLine
  )
  $pattern = "^\s*(?:export\s+)?$([regex]::Escape($Key))\s*="
  $updated = $false
  for ($i = 0; $i -lt $Lines.Count; $i++) {
    if ($null -eq $Lines[$i]) { continue }
    if ($Lines[$i] -match $pattern) {
      if (-not $updated) {
        $Lines[$i] = $FormattedLine
        $updated = $true
      }
    }
  }
  if (-not $updated) {
    $Lines.Add($FormattedLine)
  }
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

function Read-HiddenSecret {
  param([Parameter(Mandatory = $true)][string]$PromptText)
  $secureInput = Read-Host -Prompt $PromptText -AsSecureString
  if ($null -eq $secureInput -or $secureInput.Length -eq 0) {
    if ($null -ne $secureInput) { $secureInput.Dispose() }
    return ''
  }
  $bstr = [System.IntPtr]::Zero
  try {
    $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureInput)
    $plain = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    if ($null -eq $plain) { return '' }
    return $plain.Trim()
  } finally {
    if ($bstr -ne [System.IntPtr]::Zero) {
      [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
    $secureInput.Dispose()
  }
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

function Write-EnvFileAtomically {
  param(
    [Parameter(Mandatory = $true)][string]$TargetPath,
    [Parameter(Mandatory = $true)]
    [AllowEmptyCollection()]
    [AllowEmptyString()]
    [string[]]$Lines
  )
  if ($null -eq $Lines) { $Lines = @() }
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  $content = ($Lines -join "`r`n") + "`r`n"
  $tmpPath = "$TargetPath.tmp.$([System.Diagnostics.Process]::GetCurrentProcess().Id)"
  try {
    [System.IO.File]::WriteAllText($tmpPath, $content, $utf8NoBom)
    Move-Item -LiteralPath $tmpPath -Destination $TargetPath -Force
  } finally {
    $content = ''
    if (Test-Path -LiteralPath $tmpPath) {
      Remove-Item -LiteralPath $tmpPath -Force -ErrorAction SilentlyContinue
    }
  }
}

<#
  Read-only check for encrypted (`enc:v1:`) payloads inside existing SQLite databases.
  Returns one of: 'NO_DB', 'NO_ENCRYPTED', 'ENCRYPTED_FOUND', 'UNKNOWN_DB_EXISTS'.
#>
function Test-EncryptedDataStatus {
  param([Parameter(Mandatory = $true)][string]$DataDirFs)
  [string[]]$dbFiles = @(
    @(
      (Join-Path $DataDirFs 'trainer_bot.db'),
      (Join-Path $DataDirFs 'wa_auth.db')
    ) | Where-Object { Test-Path -LiteralPath $_ }
  )

  if ($dbFiles.Count -eq 0) {
    return 'NO_DB'
  }

  $hasNode = $null -ne (Get-Command node -ErrorAction SilentlyContinue)
  $hasBetterSqlite = Test-Path -LiteralPath (Join-Path $AppDir 'node_modules\better-sqlite3\package.json')
  if (-not $hasNode -or -not $hasBetterSqlite) {
    return 'UNKNOWN_DB_EXISTS'
  }

  $probeScript = @'
import Database from 'better-sqlite3';
const files = process.argv.slice(1).filter((a) => a && a !== '-');
let found = false;
for (const file of files) {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
    for (const t of tables) {
      const safeTable = '"' + String(t.name).replace(/"/g, '""') + '"';
      const cols = db.prepare('PRAGMA table_info(' + safeTable + ')').all();
      for (const c of cols) {
        const safeCol = '"' + String(c.name).replace(/"/g, '""') + '"';
        const hit = db.prepare('SELECT 1 AS hit FROM ' + safeTable + ' WHERE typeof(' + safeCol + ") = 'text' AND " + safeCol + " LIKE 'enc:v1:%' LIMIT 1").get();
        if (hit) {
          found = true;
          break;
        }
      }
      if (found) break;
    }
  } finally {
    db.close();
  }
  if (found) break;
}
console.log(found ? 'ENCRYPTED_FOUND' : 'NO_ENCRYPTED');
'@

  Push-Location -LiteralPath $AppDir
  try {
    $argsList = @('--input-type=module', '-') + $dbFiles
    [string[]]$probeOut = @($probeScript | & node @argsList 2>$null)
    if ($LASTEXITCODE -ne 0 -or $probeOut.Count -eq 0) {
      return 'UNKNOWN_DB_EXISTS'
    }
    $lastLine = $probeOut[$probeOut.Count - 1]
    if ($null -eq $lastLine) {
      return 'UNKNOWN_DB_EXISTS'
    }
    $result = ([string]$lastLine).Trim()
    if ($result -eq 'ENCRYPTED_FOUND' -or $result -eq 'NO_ENCRYPTED') {
      return $result
    }
    return 'UNKNOWN_DB_EXISTS'
  } catch {
    return 'UNKNOWN_DB_EXISTS'
  } finally {
    Pop-Location
  }
}

Write-Host ''
Write-Host '=== No Limits Fitness Club — Production Setup & Safe Repair (Windows) ===' -ForegroundColor Cyan
Write-Host "App directory : $AppDir"
Write-Host "Default data  : $NormalizedDefaultDataDir"
Write-Host "Env file      : $EnvPath"
Write-Host ''

# 1) Verify .gitignore excludes .env before creating/editing secrets
$gitIgnoreOk = $false
if (Test-Path -LiteralPath $GitIgnorePath) {
  [string[]]$giLines = @([System.IO.File]::ReadAllLines($GitIgnorePath))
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

# 2) Create new .env OR safely repair existing .env in place
$envExists = Test-Path -LiteralPath $EnvPath
$blockedEncryptedKey = $false

if ($CheckOnly) {
  if (-not $envExists) {
    Write-Host ''
    Write-Host '[MISSING] .env file does not exist yet (CheckOnly mode — nothing created).' -ForegroundColor Yellow
    exit 1
  }
  Write-Host ''
  Write-Host '[INFO] CheckOnly mode — running read-only validation without modifying .env.' -ForegroundColor Cyan
} elseif (-not $envExists) {
  # Ensure default directories exist first
  $defaultDataFs = $NormalizedDefaultDataDir -replace '/', '\'
  $defaultBackupsFs = Join-Path $defaultDataFs 'backups'
  foreach ($dir in @($defaultDataFs, $defaultBackupsFs, $LogsDir)) {
    if (-not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
      Write-Host "[CREATED] Directory: $dir" -ForegroundColor Green
    } else {
      Write-Host "[OK] Directory exists: $dir"
    }
  }

  Write-Host ''
  $encStatus = Test-EncryptedDataStatus -DataDirFs $defaultDataFs
  $waCredentialsKey = ''
  if ($encStatus -eq 'ENCRYPTED_FOUND') {
    $blockedEncryptedKey = $true
    Write-Warning 'Encrypted (enc:v1:) data was found in the existing database directory!'
    Write-Warning 'WA_CREDENTIALS_KEY was left EMPTY to avoid preventing decryption of existing data.'
    Write-Warning 'Restore your original WA_CREDENTIALS_KEY into .env manually.'
  } elseif ($encStatus -eq 'UNKNOWN_DB_EXISTS') {
    $blockedEncryptedKey = $true
    Write-Warning "Existing SQLite database(s) detected in $defaultDataFs, but could not inspect them read-only yet."
    Write-Warning 'WA_CREDENTIALS_KEY was left EMPTY for safety. Run `npm ci` first, then re-run setup-production.ps1.'
  } else {
    $waCredentialsKey = New-CryptoHexSecret -ByteLength 32
  }

  $sessionSecret = New-CryptoHexSecret -ByteLength 32

  $geminiKey = ''
  if (-not $SkipGeminiPrompt) {
    Write-Host 'Enter GEMINI_API_KEY (input is hidden, press Enter to skip and add later):' -ForegroundColor Cyan
    $geminiKey = Read-HiddenSecret -PromptText 'GEMINI_API_KEY'
  }
  $escapedGemini = Escape-DotEnvValue -Value $geminiKey
  $geminiKey = ''

  $newLines = @(
    '# Generated by setup-production.ps1 — NEVER commit this file to GitHub.'
    '# Keep existing SESSION_SECRET and WA_CREDENTIALS_KEY unchanged across updates.'
    ''
    '# --- Server Runtime ---'
    'NODE_ENV=production'
    "PORT=$Port"
    ''
    '# --- Persistent Storage (outside the git repository) ---'
    "DATA_DIR=$NormalizedDefaultDataDir"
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

  Write-EnvFileAtomically -TargetPath $EnvPath -Lines $newLines
  $sessionSecret = ''
  $waCredentialsKey = ''
  $escapedGemini = ''

  $aclRestricted = Set-RestrictedFileAcl -Path $EnvPath
  if ($aclRestricted) {
    Write-Host '[CREATED] .env written (UTF-8 without BOM) with restricted Windows ACL permissions.' -ForegroundColor Green
  } else {
    Write-Host '[CREATED] .env written (UTF-8 without BOM). Note: verify NTFS permissions manually if shared PC.' -ForegroundColor Yellow
  }
} else {
  # Safe in-place repair of existing .env (NEVER overwrites valid existing secrets or API keys)
  Write-Host ''
  Write-Host '[REPAIR] Existing .env detected — checking for missing/unsafe production settings without overwriting valid secrets...' -ForegroundColor Cyan

  $lineList = New-Object 'System.Collections.Generic.List[string]'
  [string[]]$existingLines = @(Read-DotEnvLines -Path $EnvPath)
  foreach ($l in $existingLines) {
    if ($null -ne $l) {
      $lineList.Add([string]$l)
    }
  }
  $currentMap = Parse-DotEnvMapFromLines -Lines ([string[]]$lineList.ToArray())
  $changes = New-Object 'System.Collections.Generic.List[string]'

  # Determine effective DATA_DIR first so DB encryption check targets the right directory
  $existingDataDir = if ($currentMap.ContainsKey('DATA_DIR')) { $currentMap['DATA_DIR'].Trim() } else { '' }
  $effectiveDataDir = if (-not [string]::IsNullOrWhiteSpace($existingDataDir)) {
    ($existingDataDir -replace '\\', '/').TrimEnd('/')
  } else {
    $NormalizedDefaultDataDir
  }
  $effectiveDataFs = $effectiveDataDir -replace '/', '\'
  $effectiveBackupsFs = Join-Path $effectiveDataFs 'backups'

  foreach ($dir in @($effectiveDataFs, $effectiveBackupsFs, $LogsDir)) {
    if (-not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
      Write-Host "[CREATED] Directory: $dir" -ForegroundColor Green
    } else {
      Write-Host "[OK] Directory exists: $dir"
    }
  }

  # NODE_ENV: ensure production when missing/empty
  $curNodeEnv = if ($currentMap.ContainsKey('NODE_ENV')) { $currentMap['NODE_ENV'].Trim() } else { '' }
  if ([string]::IsNullOrWhiteSpace($curNodeEnv)) {
    Set-DotEnvKeyInLines -Lines $lineList -Key 'NODE_ENV' -FormattedLine 'NODE_ENV=production'
    $changes.Add('NODE_ENV=production (was missing/empty)')
  }

  # PORT: set default when missing/empty
  $curPort = if ($currentMap.ContainsKey('PORT')) { $currentMap['PORT'].Trim() } else { '' }
  if ([string]::IsNullOrWhiteSpace($curPort)) {
    Set-DotEnvKeyInLines -Lines $lineList -Key 'PORT' -FormattedLine "PORT=$Port"
    $changes.Add("PORT=$Port (was missing/empty)")
  }

  # DATA_DIR: set C:/nolimits-bot/data if missing or empty
  if ([string]::IsNullOrWhiteSpace($existingDataDir)) {
    Set-DotEnvKeyInLines -Lines $lineList -Key 'DATA_DIR' -FormattedLine "DATA_DIR=$NormalizedDefaultDataDir"
    $changes.Add("DATA_DIR=$NormalizedDefaultDataDir (was missing/empty)")
  }

  # WHATSAPP_AUTO_START: set true if missing/empty/false
  $curAutoStart = if ($currentMap.ContainsKey('WHATSAPP_AUTO_START')) { $currentMap['WHATSAPP_AUTO_START'].Trim().ToLowerInvariant() } else { '' }
  if ([string]::IsNullOrWhiteSpace($curAutoStart) -or $curAutoStart -eq 'false' -or $curAutoStart -eq '0' -or $curAutoStart -eq 'no') {
    Set-DotEnvKeyInLines -Lines $lineList -Key 'WHATSAPP_AUTO_START' -FormattedLine 'WHATSAPP_AUTO_START=true'
    $changes.Add("WHATSAPP_AUTO_START=true (was '$(if ($curAutoStart) { $curAutoStart } else { 'missing' })')")
  }

  # WHATSAPP_ALLOW_MANUAL_CONNECT: keep false in production
  $curManual = if ($currentMap.ContainsKey('WHATSAPP_ALLOW_MANUAL_CONNECT')) { $currentMap['WHATSAPP_ALLOW_MANUAL_CONNECT'].Trim().ToLowerInvariant() } else { '' }
  if ([string]::IsNullOrWhiteSpace($curManual) -or $curManual -ne 'false') {
    Set-DotEnvKeyInLines -Lines $lineList -Key 'WHATSAPP_ALLOW_MANUAL_CONNECT' -FormattedLine 'WHATSAPP_ALLOW_MANUAL_CONNECT=false'
    $changes.Add("WHATSAPP_ALLOW_MANUAL_CONNECT=false (was '$(if ($curManual) { $curManual } else { 'missing' })')")
  }

  # SESSION_SECRET: generate ONLY if missing, empty, or placeholder
  $curSession = if ($currentMap.ContainsKey('SESSION_SECRET')) { $currentMap['SESSION_SECRET'] } else { '' }
  if (Test-SecretPlaceholder -Value $curSession) {
    $newSession = New-CryptoHexSecret -ByteLength 32
    Set-DotEnvKeyInLines -Lines $lineList -Key 'SESSION_SECRET' -FormattedLine "SESSION_SECRET=$newSession"
    $newSession = ''
    $changes.Add('SESSION_SECRET=<generated 64-char random hex> (was missing/empty)')
  }

  # WA_CREDENTIALS_KEY: NEVER generate over encrypted data or uninspected existing DBs
  $curWaKey = if ($currentMap.ContainsKey('WA_CREDENTIALS_KEY')) { $currentMap['WA_CREDENTIALS_KEY'] } else { '' }
  if (Test-SecretPlaceholder -Value $curWaKey) {
    $encStatus = Test-EncryptedDataStatus -DataDirFs $effectiveDataFs
    if ($encStatus -eq 'ENCRYPTED_FOUND') {
      $blockedEncryptedKey = $true
      Write-Warning 'Encrypted (enc:v1:) data was detected in existing SQLite database(s)!'
      Write-Warning 'REFUSED to generate a new WA_CREDENTIALS_KEY so existing encrypted data stays recoverable.'
      Write-Warning 'Restore your original WA_CREDENTIALS_KEY into .env manually.'
    } elseif ($encStatus -eq 'UNKNOWN_DB_EXISTS') {
      $blockedEncryptedKey = $true
      Write-Warning "Existing SQLite database(s) found in $effectiveDataFs, but could not inspect them read-only yet."
      Write-Warning 'REFUSED to generate a new WA_CREDENTIALS_KEY until databases can be verified (run `npm ci`, then re-run setup-production.ps1).'
    } else {
      $newWaKey = New-CryptoHexSecret -ByteLength 32
      Set-DotEnvKeyInLines -Lines $lineList -Key 'WA_CREDENTIALS_KEY' -FormattedLine "WA_CREDENTIALS_KEY=$newWaKey"
      $newWaKey = ''
      $changes.Add("WA_CREDENTIALS_KEY=<generated 64-char random hex> (dbCheck=$encStatus)")
    }
  }

  # GEMINI_API_KEY: prompt securely ONLY if missing, empty, or placeholder
  $curGemini = if ($currentMap.ContainsKey('GEMINI_API_KEY')) { $currentMap['GEMINI_API_KEY'] } else { '' }
  if ((Test-SecretPlaceholder -Value $curGemini) -and (-not $SkipGeminiPrompt)) {
    Write-Host ''
    Write-Host 'GEMINI_API_KEY is missing or empty. Enter it now (input hidden, press Enter to skip):' -ForegroundColor Cyan
    $enteredGemini = Read-HiddenSecret -PromptText 'GEMINI_API_KEY'
    if (-not [string]::IsNullOrWhiteSpace($enteredGemini)) {
      $escG = Escape-DotEnvValue -Value $enteredGemini
      $enteredGemini = ''
      Set-DotEnvKeyInLines -Lines $lineList -Key 'GEMINI_API_KEY' -FormattedLine "GEMINI_API_KEY=`"$escG`""
      $escG = ''
      $changes.Add('GEMINI_API_KEY=<set securely, hidden> (was missing/empty)')
    } else {
      Write-Host '[SKIP] GEMINI_API_KEY skipped — you can re-run setup-production.ps1 later to add it securely.' -ForegroundColor Yellow
    }
  }

  if ($changes.Count -gt 0) {
    Write-EnvFileAtomically -TargetPath $EnvPath -Lines ([string[]]$lineList.ToArray())
    $aclRestricted = Set-RestrictedFileAcl -Path $EnvPath
    Write-Host ''
    Write-Host '[UPDATED] Safely repaired .env (UTF-8 without BOM) with the following changes:' -ForegroundColor Green
    foreach ($c in $changes) {
      Write-Host "  - $c" -ForegroundColor Green
    }
    if ($aclRestricted) {
      Write-Host '[OK] Restricted Windows NTFS ACL permissions applied to .env.' -ForegroundColor Green
    } else {
      Write-Host '[WARN] Could not restrict NTFS ACL automatically — verify permissions manually if shared PC.' -ForegroundColor Yellow
    }
  } else {
    $null = Set-RestrictedFileAcl -Path $EnvPath
    Write-Host ''
    Write-Host '[OK] Existing .env already has all safe production settings — no changes written.' -ForegroundColor Green
  }
}

# 3) Validate final .env WITHOUT printing any secret values
Write-Host ''
Write-Host '=== Validation Summary (secret values are hidden) ===' -ForegroundColor Cyan

[string[]]$envLinesFinal = @(Read-DotEnvLines -Path $EnvPath)
$envMap = Parse-DotEnvMapFromLines -Lines $envLinesFinal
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
    Write-Host '[FAIL] PORT is invalid (must be 1..65535).' -ForegroundColor Red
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

$sVal = if ($envMap.ContainsKey('SESSION_SECRET')) { $envMap['SESSION_SECRET'] } else { '' }
if ([string]::IsNullOrWhiteSpace($sVal) -or (Test-SecretPlaceholder -Value $sVal)) {
  Write-Host '[FAIL] SESSION_SECRET is missing or placeholder.' -ForegroundColor Red
  $hasErrors = $true
} elseif ($sVal.Length -lt 32) {
  Write-Host "[FAIL] SESSION_SECRET is too short (length=$($sVal.Length), need >= 32)." -ForegroundColor Red
  $hasErrors = $true
} else {
  Write-Host "[OK]   SESSION_SECRET is set (hidden, length=$($sVal.Length))." -ForegroundColor Green
}

$wVal = if ($envMap.ContainsKey('WA_CREDENTIALS_KEY')) { $envMap['WA_CREDENTIALS_KEY'] } else { '' }
if ([string]::IsNullOrWhiteSpace($wVal) -or (Test-SecretPlaceholder -Value $wVal)) {
  if ($blockedEncryptedKey) {
    Write-Host '[WARN] WA_CREDENTIALS_KEY left empty on purpose to protect existing database data (see warning above).' -ForegroundColor Yellow
  } else {
    Write-Host '[FAIL] WA_CREDENTIALS_KEY is missing or placeholder.' -ForegroundColor Red
    $hasErrors = $true
  }
} elseif ($wVal.Length -lt 32) {
  Write-Host "[FAIL] WA_CREDENTIALS_KEY is too short (length=$($wVal.Length), need >= 32)." -ForegroundColor Red
  $hasErrors = $true
} else {
  Write-Host "[OK]   WA_CREDENTIALS_KEY is set (hidden, length=$($wVal.Length))." -ForegroundColor Green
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
  Write-Host '[OK]   APP_URL is configured.' -ForegroundColor Green
}

$adminPass = if ($envMap.ContainsKey('ADMIN_PASSCODE')) { $envMap['ADMIN_PASSCODE'] } else { '' }
if ([string]::IsNullOrWhiteSpace($adminPass)) {
  Write-Host '[INFO] ADMIN_PASSCODE is empty — first visit to http://localhost:3000 lets you set it in the UI.' -ForegroundColor Gray
} else {
  Write-Host '[OK]   ADMIN_PASSCODE is set (hidden).' -ForegroundColor Green
}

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
Write-Host '=== Setup & Safe Repair Complete ===' -ForegroundColor Green
Write-Host 'Remember: NEVER commit .env or share its contents.' -ForegroundColor Gray
Write-Host 'Next steps (run in PowerShell inside C:\nolimits-bot\app):' -ForegroundColor Cyan
Write-Host '  npm ci' -ForegroundColor Cyan
Write-Host '  npm run build' -ForegroundColor Cyan
Write-Host '  pm2 start ecosystem.config.cjs --env production' -ForegroundColor Cyan
Write-Host '  pm2 save' -ForegroundColor Cyan
Write-Host ''
