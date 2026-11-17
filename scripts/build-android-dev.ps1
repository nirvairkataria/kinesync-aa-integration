# Builds the KineSync Dev APK on this Windows PC, the same way the
# "Android development build" GitHub workflow does, without using any
# GitHub Actions minutes. See docs/local-android-build.md.
#
#   scripts\build-android-dev.cmd              pull, build, sign
#   scripts\build-android-dev.cmd -Install     ...then install on the phone over USB
#   scripts\build-android-dev.cmd -NoPull      build what is checked out now
#   scripts\build-android-dev.cmd -Keystore D:\keys\test.keystore
#
# The APK is signed with the same test key as the GitHub builds, so it installs
# over them. The key stays on this PC (default %USERPROFILE%\.kinesync\test.keystore),
# never in the repository.

param(
  [switch]$Install,
  [switch]$NoPull,
  [switch]$SkipTests,
  [string]$Keystore = (Join-Path $env:USERPROFILE '.kinesync\test.keystore')
)

$ErrorActionPreference = 'Stop'
$started = Get-Date

function Step($text) { Write-Host ''; Write-Host "== $text" -ForegroundColor Cyan }
function Fail($text) { Write-Host ''; Write-Host "BUILD STOPPED: $text" -ForegroundColor Red; exit 1 }
function Run($exe, [string[]]$arguments) {
  & $exe @arguments
  if ($LASTEXITCODE -ne 0) { Fail "$exe $($arguments -join ' ') exited with code $LASTEXITCODE" }
}

$repo = Split-Path -Parent $PSScriptRoot
$app = Join-Path $repo 'ExpoLyrics'
if (-not (Test-Path (Join-Path $app 'package.json'))) { Fail "ExpoLyrics not found next to this script ($repo)." }

# React Native's native builds break on long Windows paths.
if ($repo.Length -gt 40) {
  Write-Host "Note: the repository is at a long path ($repo)." -ForegroundColor Yellow
  Write-Host 'If the build fails with "path too long" or a CMake error, move it somewhere short like C:\ks.' -ForegroundColor Yellow
}

Step 'Checking tools'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Node.js is not installed (https://nodejs.org, the LTS version), or a new terminal is needed after installing it.' }
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Fail 'Git is not installed (https://git-scm.com).' }

if (-not $env:ANDROID_HOME) {
  $defaultSdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
  if (Test-Path $defaultSdk) { $env:ANDROID_HOME = $defaultSdk }
  else { Fail 'Android SDK not found. Install Android Studio, open it once and let it download the SDK.' }
}
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME

if (-not $env:JAVA_HOME -or -not (Test-Path (Join-Path $env:JAVA_HOME 'bin\java.exe'))) {
  $studioJdk = @(
    (Join-Path $env:ProgramFiles 'Android\Android Studio\jbr'),
    (Join-Path $env:LOCALAPPDATA 'Programs\Android Studio\jbr')
  ) | Where-Object { Test-Path (Join-Path $_ 'bin\java.exe') } | Select-Object -First 1
  if ($studioJdk) { $env:JAVA_HOME = $studioJdk }
  else { Fail "Java not found. Android Studio includes it: install Android Studio, or set JAVA_HOME to a JDK 17 or newer." }
}
$env:Path = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"
Write-Host "Node $(node --version), SDK $env:ANDROID_HOME, Java $env:JAVA_HOME"

if (-not $NoPull) {
  Step 'Getting the latest code'
  Push-Location $repo
  & git pull --ff-only
  if ($LASTEXITCODE -ne 0) { Write-Host 'git pull failed (local changes?); building what is checked out.' -ForegroundColor Yellow }
  Pop-Location
}

Push-Location $app
try {
  # npm ci only when the lockfile changed since the last build: it takes minutes.
  $lockHash = (Get-FileHash 'package-lock.json').Hash
  $marker = 'node_modules\.kinesync-lock-hash'
  if (-not (Test-Path $marker) -or (Get-Content $marker -Raw).Trim() -ne $lockHash) {
    Step 'Installing JavaScript packages'
    Run 'npm.cmd' @('ci')
    Set-Content -Path $marker -Value $lockHash
  } else {
    Write-Host 'JavaScript packages up to date.'
  }

  # The same build settings as the GitHub workflow: installs as "KineSync Dev" and takes Expo updates.
  $env:KINESYNC_DEV_BUILD = '1'
  $env:KINESYNC_EAS_UPDATES = '1'

  Step 'Generating the Android project (expo prebuild)'
  Run 'npx.cmd' @('expo', 'prebuild', '--clean', '--platform', 'android')

  Step 'Building the APK (the first build takes 10 to 20 minutes)'
  $tasks = @('assembleDebug')
  if (-not $SkipTests) { $tasks = @(':kinesync-android-auto:testDebugUnitTest') + $tasks }
  Push-Location 'android'
  Run '.\gradlew.bat' (@('--stacktrace', '-PreactNativeArchitectures=arm64-v8a',
    '-Dorg.gradle.jvmargs=-Xmx4g -XX:MaxMetaspaceSize=768m') + $tasks)
  Pop-Location

  $built = Get-ChildItem 'android\app\build\outputs\apk\debug\*.apk' | Select-Object -First 1
  if (-not $built) { Fail 'Gradle finished but no APK was found.' }
  $output = Join-Path $app 'KineSync-Android-dev.apk'

  Step 'Signing'
  if (Test-Path $Keystore) {
    $buildTools = Get-ChildItem (Join-Path $env:ANDROID_HOME 'build-tools') -Directory |
      Sort-Object { [version]($_.Name -replace '[^0-9.].*$', '') } | Select-Object -Last 1
    $apksigner = Join-Path $buildTools.FullName 'apksigner.bat'
    Run $apksigner @('sign', '--ks', $Keystore, '--ks-pass', 'pass:android', '--ks-key-alias', 'kinesync-test', '--out', $output, $built.FullName)
    Run $apksigner @('verify', $output)
    Write-Host 'Signed with the test key: installs over the GitHub dev builds.'
  } else {
    Copy-Item $built.FullName $output -Force
    Write-Host "No test key at $Keystore." -ForegroundColor Yellow
    Write-Host 'This APK has a different signature, so Android will not install it over the current KineSync Dev' -ForegroundColor Yellow
    Write-Host '(uninstall that first, which signs you out). Put test.keystore there to avoid it.' -ForegroundColor Yellow
  }

  $runtime = try { ((npx.cmd expo-updates runtimeversion:resolve --platform android) -join '' | ConvertFrom-Json).runtimeVersion } catch { 'unknown' }

  if ($Install) {
    Step 'Installing on the phone'
    $devices = @(& adb devices | Select-String "`tdevice$")
    if ($devices.Count -eq 0) {
      Write-Host 'No phone found. Plug it in with USB debugging on (Developer options) and allow this PC, then run:' -ForegroundColor Yellow
      Write-Host "  adb install -r `"$output`""
    } else {
      Run 'adb' @('install', '-r', $output)
    }
  }

  $minutes = [math]::Round(((Get-Date) - $started).TotalMinutes, 1)
  Write-Host ''
  Write-Host "Done in $minutes min." -ForegroundColor Green
  Write-Host "APK: $output"
  Write-Host "Runtime version: $runtime (Expo updates for this version load into it)"
} finally {
  Pop-Location
}
