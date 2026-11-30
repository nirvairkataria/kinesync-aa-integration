# Builds the KineSync Dev APK on this Windows PC, the same way the
# "Android development build" GitHub workflow does, without using any
# GitHub Actions minutes. See docs/local-android-build.md.
#
#   scripts\build-android-dev.cmd              pull, build, sign
#   scripts\build-android-dev.cmd -Install     ...then install on the phone over USB
#   scripts\build-android-dev.cmd -NoPull      build what is checked out now
#   scripts\build-android-dev.cmd -Complete    the JavaScript inside the APK too (no Expo update needed)
#   scripts\build-android-dev.cmd -Regular     the regular KineSync app, not KineSync Dev (as the GitHub test APK)
#   scripts\build-android-dev.cmd -Keystore D:\keys\test.keystore
#
# The APK is signed with the same test key as the GitHub builds, so it installs
# over them. The key stays on this PC (default %USERPROFILE%\.kinesync\test.keystore),
# never in the repository.

param(
  [switch]$Install,
  [switch]$NoPull,
  [switch]$SkipTests,
  # A complete APK: this checkout's JavaScript bundled inside (a release build of
  # KineSync Dev), so it needs no Expo update or dev server, and uses no GitHub minutes.
  # It runs only that JavaScript: JavaScript changes then need a new build.
  [switch]$Complete,
  # The regular KineSync app instead of KineSync Dev, built the way the "Android test
  # APK" workflow does: a release build with the JavaScript inside, signed with the
  # test key, so it installs over a regular KineSync signed with that key. Implies -Complete.
  [switch]$Regular,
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
  try { $script:log.WriteLine($text) } catch { }  # the log is closed once the build has stopped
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

# Leftover Java processes of Gradle or Kotlin (not other Java programs).
function Build-RustRenderer {
  $rustToolchain = '1.97.0'
  $cargoNdk = '4.1.2'
  # Installed after this terminal opened: PATH does not have it yet, so look where rustup installs.
  $cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
  if (-not (Get-Command rustup -ErrorAction SilentlyContinue) -and (Test-Path (Join-Path $cargoBin 'rustup.exe'))) {
    $env:Path = "$cargoBin;$env:Path"
  }
  if (-not (Get-Command rustup -ErrorAction SilentlyContinue)) {
    Fail 'Rust is not installed. Install it from https://rustup.rs (choose the default install; it asks for the Visual Studio C++ build tools), then open a new terminal.'
  }
  Run 'rustup' @('toolchain', 'install', $rustToolchain, '--profile', 'minimal')
  Run 'rustup' @('target', 'add', '--toolchain', $rustToolchain, 'aarch64-linux-android')
  $installed = try { (& cargo "+$rustToolchain" ndk --version 2>$null) } catch { '' }
  if ("$installed".Trim() -ne "cargo-ndk $cargoNdk") {
    Say "Installing cargo-ndk $cargoNdk (once)"
    Run 'cargo' @("+$rustToolchain", 'install', 'cargo-ndk', '--version', $cargoNdk, '--locked', '--force')
  }

  # The same NDK as React Native's Gradle plugin uses.
  $toml = Get-Content (Join-Path $app 'node_modules\react-native\gradle\libs.versions.toml') -Raw
  $ndkMatch = [regex]::Match($toml, '(?m)^ndkVersion\s*=\s*"([0-9.]+)"')
  if (-not $ndkMatch.Success) { Fail 'React Native NDK version not found.' }
  $ndkVersion = $ndkMatch.Groups[1].Value
  $env:ANDROID_NDK_HOME = Join-Path $env:ANDROID_HOME "ndk\$ndkVersion"
  if (-not (Test-Path (Join-Path $env:ANDROID_NDK_HOME 'source.properties'))) {
    $sdkmanager = Join-Path $env:ANDROID_HOME 'cmdline-tools\latest\bin\sdkmanager.bat'
    if (-not (Test-Path $sdkmanager)) {
      Fail "Android NDK $ndkVersion is needed. In Android Studio: Settings > Languages & Frameworks > Android SDK > SDK Tools, tick 'Show Package Details', and install NDK (Side by side) $ndkVersion (and 'Android SDK Command-line Tools')."
    }
    Say "Installing Android NDK $ndkVersion (once)"
    Run $sdkmanager @('--install', "ndk;$ndkVersion")
  }

  $crate = Join-Path $repo 'native\lyrics-renderer'
  $env:CARGO_TARGET_DIR = Join-Path $crate 'target'
  $jni = Join-Path $app 'modules\kinesync-rust-lyrics\android\src\main\jniLibs\arm64-v8a'
  $copied = Join-Path $jni 'liblyrics_renderer.a'
  # An unsuccessful rebuild must not leave an old library for Gradle to use.
  if (Test-Path $copied) { Remove-Item $copied -Force }
  $cargoArgs = @("+$rustToolchain", 'ndk', '--target', 'arm64-v8a', '--platform', '24',
    'build', '--manifest-path', (Join-Path $crate 'Cargo.toml'), '--lib', '--release', '--locked')
  if ($env:KINESYNC_BUILD_KIND -eq 'development') { $cargoArgs += @('--features', 'dev-render-metrics') }
  Push-Location $crate
  try { Run 'cargo' $cargoArgs } finally { Pop-Location }
  $archive = Join-Path $env:CARGO_TARGET_DIR 'aarch64-linux-android\release\liblyrics_renderer.a'
  if (-not (Test-Path $archive)) { Fail "The Rust build finished but $archive is missing." }
  Run 'node' @((Join-Path $repo 'scripts\check-release-diagnostics.cjs'), 'rust-archive', $archive, $env:KINESYNC_BUILD_KIND)
  New-Item -ItemType Directory -Force $jni | Out-Null
  Copy-Item $archive $copied -Force
  Say "Rust renderer built: $copied"
}

function Stop-BuildProcesses($when) {
  # Windows PowerShell stops on a native tool's error output while it is redirected, so allow it here.
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  if (Test-Path '.\gradlew.bat') { & .\gradlew.bat --stop *> $null }
  $ErrorActionPreference = $previous
  $leftovers = @(Get-CimInstance Win32_Process -Filter "Name = 'java.exe' OR Name = 'javaw.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match 'gradle|kotlin' })
  foreach ($process in $leftovers) { Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue }
  if ($leftovers.Count -gt 0) { Say "Stopped $($leftovers.Count) Gradle/Kotlin process(es) $when." }
}

if (-not (Test-Path (Join-Path $app 'package.json'))) { Fail "ExpoLyrics not found next to this script ($repo)." }

# React Native's C++ builds make file paths past Windows' 260-character limit,
# wherever the repository is. Windows long paths must be on for them (once,
# as administrator), and the SDK's ninja must be one that uses them (below).
$longPaths = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem' -Name LongPathsEnabled -ErrorAction SilentlyContinue).LongPathsEnabled
if ($longPaths -ne 1) {
  Say 'Windows long paths are off, and the Android build needs them. Turn them on once:' Yellow
  Say '  1. Open PowerShell as administrator (right-click Start, Terminal (Admin))' Yellow
  Say '  2. Run:  New-ItemProperty HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem -Name LongPathsEnabled -Value 1 -PropertyType DWORD -Force'
  Say '  3. Restart the PC, then build again.' Yellow
  Fail 'Windows long paths are off.'
}

# Shorter is still better: the C++ build nests the repository path inside itself.
if ($repo.Length -gt 40) { Say "Tip: a short repository path (like C:\ks) keeps the C++ build's paths shorter. This one is $repo." Yellow }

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

# The SDK's CMake 3.22.1 ships ninja 1.10, which cannot use Windows long paths
# ("Filename longer than 260 characters"). Ninja 1.12 can: put it in place of
# the old one in every SDK CMake (the old one is kept as ninja.exe.old).
$ninjaUrl = 'https://github.com/ninja-build/ninja/releases/download/v1.12.1/ninja-win.zip'
$cmakeRoot = Join-Path $env:ANDROID_HOME 'cmake'
$ninjas = @(Get-ChildItem $cmakeRoot -Filter ninja.exe -Recurse -ErrorAction SilentlyContinue)
if ($ninjas.Count -eq 0) { Say 'No SDK CMake yet: Gradle will install it. If the build then fails with "Filename longer than 260 characters", run this again.' Yellow }
$newNinja = $null
foreach ($ninja in $ninjas) {
  $version = try { [version]((& $ninja.FullName --version) -replace '[^0-9.].*$', '') } catch { [version]'0.0' }
  if ($version -ge [version]'1.12') { continue }
  if (-not $newNinja) {
    Say "Updating the Android SDK's ninja $version to 1.12.1, which supports long paths"
    $download = Join-Path $env:TEMP 'kinesync-ninja'
    New-Item -ItemType Directory -Force $download | Out-Null
    # Windows PowerShell 5.1 defaults to old TLS, which GitHub refuses.
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing -Uri $ninjaUrl -OutFile (Join-Path $download 'ninja-win.zip')
    Expand-Archive -Force (Join-Path $download 'ninja-win.zip') $download
    $newNinja = Join-Path $download 'ninja.exe'
  }
  $old = "$($ninja.FullName).old"
  if (-not (Test-Path $old)) { Copy-Item $ninja.FullName $old }
  Copy-Item $newNinja $ninja.FullName -Force
  Say "  replaced $($ninja.FullName)"
}
Say "Node $(node --version), SDK $env:ANDROID_HOME, Java $env:JAVA_HOME"

if (-not $NoPull) {
  Step 'Getting the latest code'
  Push-Location $repo
  $scriptBefore = (Get-FileHash $PSCommandPath).Hash
  & git pull --ff-only
  if ($LASTEXITCODE -ne 0) { Say 'git pull failed (local changes?), building what is checked out.' Yellow }
  Pop-Location
  # This window still runs the script as it was before the pull: if the pull
  # changed it, start the new one (without pulling again) and stop this one.
  if ((Get-FileHash $PSCommandPath).Hash -ne $scriptBefore) {
    Say 'The build script itself was updated: running the new version.' Yellow
    $script:log.Close()
    $again = @{ NoPull = $true }
    foreach ($name in $PSBoundParameters.Keys) { if ($name -ne 'NoPull') { $again[$name] = $PSBoundParameters[$name] } }
    & $PSCommandPath @again
    exit $LASTEXITCODE
  }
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
  # A complete build installs as KineSync Dev too, but runs only its own bundled JavaScript.
  if ($Regular) { $Complete = $true }
  $env:KINESYNC_DEV_BUILD = if ($Regular) { '0' } else { '1' }
  $env:KINESYNC_EAS_UPDATES = if ($Complete) { '0' } else { '1' }
  # The Expo project the APK looks for updates in, the same file publish-update reads
  # (the fork's GitHub variables EXPO_PROJECT_ID, EXPO_OWNER, EXPO_SLUG); app.json's without it.
  $expoEnv = Join-Path $env:USERPROFILE '.kinesync\expo.env'
  if (Test-Path $expoEnv) {
    foreach ($line in Get-Content $expoEnv) {
      if ($line -match '^\s*(EXPO_PROJECT_ID|EXPO_OWNER|EXPO_SLUG)\s*=\s*(.*?)\s*$' -and $Matches[2]) {
        Set-Item -Path "Env:$($Matches[1])" -Value $Matches[2]
      }
    }
    Say "Expo project from $expoEnv"
  }
  $variant = if ($Complete) { 'Release' } else { 'Debug' }
  if ($Complete) {
    if (-not (Test-Path $Keystore)) { Fail "A complete APK must be signed with the test key, and there is none at $Keystore." }
    if ($Regular) { Say 'Regular KineSync (not Dev): a release build with the JavaScript inside (a few minutes more).' }
    else { Say 'Complete APK: the JavaScript is bundled inside (a few minutes more).' }
  }

  # The lyrics are drawn by the Rust renderer (native/lyrics-renderer): Gradle
  # links its static library, so it is built first, with the toolchain upstream's
  # builds pin (scripts/build-rust-lyrics-android.sh does the same on Linux and macOS).
  # A release build leaves out the development metrics, as upstream's releases do.
  $env:KINESYNC_BUILD_KIND = if ($Regular) { 'release' } else { 'development' }
  Step "Building the Rust lyrics renderer ($env:KINESYNC_BUILD_KIND)"
  Build-RustRenderer

  Step 'Generating the Android project (expo prebuild)'
  Run 'npx.cmd' @('expo', 'prebuild', '--clean', '--platform', 'android')

  Step 'Building the APK (the first build takes 10 to 20 minutes)'
  $tasks = @("assemble$variant")
  # Library modules only have unit tests for the debug variant (no testReleaseUnitTest).
  if (-not $SkipTests) { $tasks = @(':kinesync-android-auto:testDebugUnitTest') + $tasks }
  Push-Location 'android'
  # Gradle runs without its daemon (as the GitHub build does), and the Kotlin
  # compiler's own process (it needs the memory: compiling inside Gradle runs out)
  # is stopped after the build, success or not. On Windows a leftover process
  # keeps build files open, and the next build fails with "Unable to delete file".
  Stop-BuildProcesses 'from an earlier build'
  $script:stopAfter = $true
  Run '.\gradlew.bat' (@('--stacktrace', '--no-daemon', '-Pkotlin.daemon.jvmargs=-Xmx3g', '-PreactNativeArchitectures=arm64-v8a',
    '-Dorg.gradle.jvmargs=-Xmx4g -XX:MaxMetaspaceSize=1g') + $tasks)
  Pop-Location

  $built = Get-ChildItem "android\app\build\outputs\apk\$($variant.ToLower())\*.apk" | Select-Object -First 1
  if (-not $built) { Fail 'Gradle finished but no APK was found.' }
  $output = Join-Path $app $(if ($Regular) { 'KineSync-Android.apk' } else { 'KineSync-Android-dev.apk' })

  Step 'Signing'
  if (Test-Path $Keystore) {
    $buildTools = Get-ChildItem (Join-Path $env:ANDROID_HOME 'build-tools') -Directory |
      Sort-Object { [version]($_.Name -replace '[^0-9.].*$', '') } | Select-Object -Last 1
    $apksigner = Join-Path $buildTools.FullName 'apksigner.bat'
    Run $apksigner @('sign', '--ks', $Keystore, '--ks-pass', 'pass:android', '--ks-key-alias', 'kinesync-test', '--out', $output, $built.FullName)
    Run $apksigner @('verify', $output)
    Say $(if ($Regular) { 'Signed with the test key: installs over a regular KineSync signed with it (the GitHub test APK).' } else { 'Signed with the test key: installs over the GitHub dev builds.' })
  } else {
    Copy-Item $built.FullName $output -Force
    Say "No test key at $Keystore." Yellow
    Say 'This APK has a different signature, so Android will not install it over the current KineSync Dev' Yellow
    Say '(uninstall that first, which signs you out). Put test.keystore there to avoid it.' Yellow
  }

  # A copy in Downloads, ready to move to the phone and install with UnknownAuto (for the car).
  $downloads = Join-Path $env:USERPROFILE 'Downloads'
  if (Test-Path $downloads) {
    Copy-Item $output (Join-Path $downloads (Split-Path $output -Leaf)) -Force
    Say "Copied to $downloads"
  }

  $runtime = if ($Complete) { 'none (the JavaScript is bundled inside)' } else { try { ((npx.cmd expo-updates runtimeversion:resolve --platform android) -join '' | ConvertFrom-Json).runtimeVersion } catch { 'unknown' } }

  if ($Install) {
    Step 'Installing on the phone'
    $devices = @(& adb devices | Select-String "`tdevice$")
    if ($devices.Count -eq 0) {
      Say 'No phone found. Plug it in with USB debugging on (Developer options) and allow this PC, then run:' Yellow
      Say "  & `"$env:ANDROID_HOME\platform-tools\adb.exe`" install -r `"$output`""
    } else {
      # A plain install: a real car's Android Auto still leaves it out of its launcher.
      # For the car, install the APK with UnknownAuto instead (docs/local-android-build.md).
      Run 'adb' @('install', '-r', $output)
    }
  }

  $minutes = [math]::Round(((Get-Date) - $started).TotalMinutes, 1)
  Say ''
  Say "Done in $minutes min." Green
  Say "APK: $output"
  if ($Complete) { Say 'Complete APK: it runs the JavaScript bundled inside it.' }
  else { Say "Runtime version: $runtime (Expo updates for this version load into it)" }
} catch {
  Fail "$($_.Exception.Message) ($($_.InvocationInfo.PositionMessage))"
} finally {
  if ($script:stopAfter) {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    Push-Location (Join-Path $app 'android')
    Stop-BuildProcesses 'left by this build'
    Pop-Location
    $ErrorActionPreference = $previous
  }
  Pop-Location
  $script:log.Close()
}
