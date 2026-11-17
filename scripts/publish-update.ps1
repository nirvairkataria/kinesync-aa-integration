# Publishes this checkout's JavaScript as an Expo update for KineSync Dev, from
# this PC, the way the "Expo update (development)" GitHub workflow does, without
# GitHub Actions minutes. Then KineSync Dev > Extensions lists it.
#
#   scripts\publish-update.cmd              publish (and check types first)
#   scripts\publish-update.cmd -NoPull      publish what is checked out now
#
# The update loads into a KineSync Dev APK with the same native code (runtime
# version), so build the APK with scripts\build-android-dev.cmd from this same
# checkout. Both read the Expo project from %USERPROFILE%\.kinesync\expo.env
# (see docs/local-android-build.md).

param(
  [switch]$NoPull,
  [switch]$SkipTypecheck
)

$ErrorActionPreference = 'Stop'
function Fail($text) { Write-Host ''; Write-Host "UPDATE NOT PUBLISHED: $text" -ForegroundColor Red; exit 1 }
function Run($exe, [string[]]$arguments) {
  & $exe @arguments
  if ($LASTEXITCODE -ne 0) { Fail "$exe $($arguments -join ' ') exited with code $LASTEXITCODE" }
}

$repo = Split-Path -Parent $PSScriptRoot
$app = Join-Path $repo 'ExpoLyrics'

# The Expo project (and optionally a token), as the GitHub workflow has them.
$expoEnv = Join-Path $env:USERPROFILE '.kinesync\expo.env'
if (Test-Path $expoEnv) {
  foreach ($line in Get-Content $expoEnv) {
    if ($line -match '^\s*(EXPO_PROJECT_ID|EXPO_OWNER|EXPO_SLUG|EXPO_TOKEN)\s*=\s*(.*?)\s*$' -and $Matches[2]) {
      Set-Item -Path "Env:$($Matches[1])" -Value $Matches[2]
    }
  }
}
$env:KINESYNC_DEV_BUILD = '1'
$env:KINESYNC_EAS_UPDATES = '1'

if (-not $NoPull) {
  Push-Location $repo
  & git pull --ff-only
  if ($LASTEXITCODE -ne 0) { Write-Host 'git pull failed (local changes?), publishing what is checked out.' -ForegroundColor Yellow }
  Pop-Location
}

Push-Location $app
try {
  $lockHash = (Get-FileHash 'package-lock.json').Hash
  $marker = 'node_modules\.kinesync-lock-hash'
  if (-not (Test-Path $marker) -or (Get-Content $marker -Raw).Trim() -ne $lockHash) {
    Run 'npm.cmd' @('ci')
    Set-Content -Path $marker -Value $lockHash
  }
  if (-not $SkipTypecheck) {
    Write-Host '== Checking types'
    Run 'npx.cmd' @('tsc', '--noEmit')
  }
  if (-not $env:EXPO_TOKEN) {
    # Without a token, the Expo login on this PC is used (once: npx eas-cli login).
    # Windows PowerShell stops on a native tool's error output while it is redirected, so allow it here.
    $ErrorActionPreference = 'Continue'
    & npx.cmd -y eas-cli@24.8.0 whoami *> $null
    $signedIn = $LASTEXITCODE -eq 0
    $ErrorActionPreference = 'Stop'
    if (-not $signedIn) { Fail 'Not signed in to Expo. Run this once, then publish again:  npx -y eas-cli@24.8.0 login' }
  }
  $message = ((& git log -1 --format=%s) -join '').Trim()
  if (-not $message) { $message = 'Local update' }
  if ($message.Length -gt 200) { $message = $message.Substring(0, 200) }
  Write-Host "== Publishing: $message"
  Run 'npx.cmd' @('-y', 'eas-cli@24.8.0', 'update', '--channel', 'development', '--environment', 'development',
    '--platform', 'android', '--message', $message, '--non-interactive')
  $runtime = try { ((npx.cmd expo-updates runtimeversion:resolve --platform android) -join '' | ConvertFrom-Json).runtimeVersion } catch { 'unknown' }
  Write-Host ''
  Write-Host 'Published. In KineSync Dev: Extensions, the development branch, the newest update.' -ForegroundColor Green
  Write-Host "Runtime version: $runtime (the APK must show the same at the end of its build)"
} finally {
  Pop-Location
}
