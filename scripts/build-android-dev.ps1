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

$repo = Split-Path -Parent $PSScriptRoot
$app = Join-Path $repo 'ExpoLyrics'

# Everything shown is also written here, so a failed build can be read (or sent) after the window closes.
$logPath = Join-Path $repo 'android-build.log'
$script:log = New-Object System.IO.StreamWriter($logPath, $false)
$script:log.AutoFlush = $true

function Say($text, $color) {
  if ($color) { Write-Host $text -ForegroundColor $color } else { Write-Host $text }
  $script:log.WriteLine($text)
}
function Step($text) { Say ''; Say "== $text" Cyan }
function Fail($text) {
  Say ''
  Say "BUILD STOPPED: $text" Red
  Say "The full log is saved at $logPath" Yellow
  $script:log.Close()
  exit 1
}
function Run($exe, [string[]]$arguments) {
  $script:log.WriteLine("> $exe $($arguments -join ' ')")
  # Native tools write progress to stderr: show it as plain text, and judge by the exit code.
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  & $exe @arguments 2>&1 | ForEach-Object {
    $line = if ($_ -is [System.Management.Automation.ErrorRecord]) { $_.Exception.Message } else { "$_" }
    Write-Host $line
    $script:log.WriteLine($line)
  }
  $code = $LASTEXITCODE
  $ErrorActionPreference = $previous
  if ($code -ne 0) { Fail "$exe $($arguments -join ' ') exited with code $code" }
}

if (-not (Test-Path (Join-Path $app 'package.json'))) { Fail "ExpoLyrics not found next to this script ($repo)." }

# React Native's native builds make very long file paths. Windows needs long paths turned on for them.
$longPaths = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem' -Name LongPathsEnabled -ErrorAction SilentlyContinue).LongPathsEnabled
if ($longPaths -ne 1) {
  Say 'Note: Windows long paths are off. If the build fails with a path or CMake error, turn them on once' Yellow
  Say '(PowerShell as administrator), restart the PC, and build again:' Yellow
  Say '  New-ItemProperty HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem -Name LongPathsEnabled -Value 1 -PropertyType DWORD -Force'
}

# React Native's C++ builds nest the repository path inside itself, and the
# Android SDK's ninja cannot go past 260 characters even with long paths on
# ("ninja: error: mkdir(...): No such file or directory"). A short path avoids it.
if ($repo.Length -gt 12) {
  Say "The repository is at $repo, which is too long a path for React Native's C++ build on Windows." Yellow
  Say 'Make a copy for Android builds at a short path, and build from there:' Yellow
  Say "  git clone -b claude/android-auto-lyrics-research-6hh0cy https://github.com/nirvairkataria/kinesync-aa-integration.git C:\ks"
  Say '  C:\ks\scripts\build-android-dev.cmd'
  Say 'Continuing anyway in 10 seconds (close this window to stop)...' Yellow
  Start-Sleep -Seconds 10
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
Say "Node $(node --version), SDK $env:ANDROID_HOME, Java $env:JAVA_HOME"

if (-not $NoPull) {
  Step 'Getting the latest code'
  Push-Location $repo
  & git pull --ff-only
  if ($LASTEXITCODE -ne 0) { Say 'git pull failed (local changes?), building what is checked out.' Yellow }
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
    Say 'JavaScript packages up to date.'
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
    Say 'Signed with the test key: installs over the GitHub dev builds.'
  } else {
    Copy-Item $built.FullName $output -Force
    Say "No test key at $Keystore." Yellow
    Say 'This APK has a different signature, so Android will not install it over the current KineSync Dev' Yellow
    Say '(uninstall that first, which signs you out). Put test.keystore there to avoid it.' Yellow
  }

  $runtime = try { ((npx.cmd expo-updates runtimeversion:resolve --platform android) -join '' | ConvertFrom-Json).runtimeVersion } catch { 'unknown' }

  if ($Install) {
    Step 'Installing on the phone'
    $devices = @(& adb devices | Select-String "`tdevice$")
    if ($devices.Count -eq 0) {
      Say 'No phone found. Plug it in with USB debugging on (Developer options) and allow this PC, then run:' Yellow
      Say "  adb install -r `"$output`""
    } else {
      Run 'adb' @('install', '-r', $output)
    }
  }

  $minutes = [math]::Round(((Get-Date) - $started).TotalMinutes, 1)
  Say ''
  Say "Done in $minutes min." Green
  Say "APK: $output"
  Say "Runtime version: $runtime (Expo updates for this version load into it)"
} catch {
  Fail "$($_.Exception.Message) ($($_.InvocationInfo.PositionMessage))"
} finally {
  Pop-Location
  $script:log.Close()
}
