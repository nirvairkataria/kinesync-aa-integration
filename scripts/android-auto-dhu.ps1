# Opens Android Auto on this PC (Google's Desktop Head Unit) with the phone
# plugged in over USB, to try KineSync's car screen without the car.
#
#   scripts\android-auto-dhu.cmd             open it
#   scripts\android-auto-dhu.cmd -Config C:\path\my.ini   another screen setup
#
# Needs, once: Android Studio's SDK Manager > SDK Tools > "Android Auto Desktop
# Head Unit Emulator", USB debugging on the phone, and Android Auto's developer
# settings opened (tap its version 10 times) with "Unknown sources" on.
# Each time: phone plugged in, and in Android Auto's menu, "Start head unit server".

param([string]$Config)

$ErrorActionPreference = 'Stop'
function Fail($text) { Write-Host ''; Write-Host $text -ForegroundColor Red; exit 1 }

$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
$adb = Join-Path $sdk 'platform-tools\adb.exe'
$dhuFolder = Join-Path $sdk 'extras\google\auto'
$dhu = Join-Path $dhuFolder 'desktop-head-unit.exe'
if (-not (Test-Path $adb)) { Fail "adb not found at $adb. Install Android Studio and let it download the SDK." }
if (-not (Test-Path $dhu)) { Fail "The Desktop Head Unit is not installed. In Android Studio: Tools > SDK Manager > SDK Tools > tick 'Android Auto Desktop Head Unit Emulator' > Apply." }

& $adb start-server | Out-Null
$devices = @(& $adb devices | Select-String "`tdevice$")
if ($devices.Count -eq 0) {
  $unauthorized = @(& $adb devices | Select-String "`tunauthorized$")
  if ($unauthorized.Count -gt 0) { Fail 'The phone is asking to allow USB debugging: unlock it, tap Allow, then run this again.' }
  Fail 'No phone found. Plug it in with USB debugging on (Settings > Developer options), then run this again.'
}
if ($devices.Count -gt 1) { Fail 'More than one device is connected. Unplug the others (or close emulators) and run this again.' }

# The head unit talks to Android Auto's head unit server on the phone through this port.
& $adb forward tcp:5277 tcp:5277 | Out-Null
if ($LASTEXITCODE -ne 0) { Fail 'adb could not forward port 5277 to the phone.' }

Write-Host 'Phone connected. If Android Auto does not appear in the window:' -ForegroundColor Cyan
Write-Host '  on the phone, open Android Auto settings, tap the menu (three dots) > "Start head unit server", then run this again.'
Write-Host 'Close the head unit window to finish.'

# The head unit loads its files from its own folder.
Push-Location $dhuFolder
try {
  if ($Config) { & $dhu -c $Config } else { & $dhu }
} finally {
  Pop-Location
  & $adb forward --remove tcp:5277 2>$null | Out-Null
}
