@echo off
rem Puts the last KineSync APK built on this PC (ExpoLyrics\KineSync-Android.apk)
rem in the phone's Download folder over USB, ready to install with UnknownAuto.
rem For when the build is done and the phone is plugged in later.
setlocal
set "APK=%~dp0ExpoLyrics\KineSync-Android.apk"
if not exist "%APK%" (
  echo No APK yet. Build one first with build.cmd.
  goto end
)
set "ADB=%ANDROID_HOME%\platform-tools\adb.exe"
if not exist "%ADB%" set "ADB=adb"
"%ADB%" get-state >nul 2>&1
if errorlevel 1 (
  echo No phone found. Plug it in with USB debugging on and allow this PC, then run send-to-phone.cmd again.
  goto end
)
"%ADB%" push "%APK%" /sdcard/Download/KineSync-Android.apk
if errorlevel 1 (
  echo Copying to the phone failed.
  goto end
)
echo.
echo On the phone: Download\KineSync-Android.apk. Open UnknownAuto and pick it.
:end
echo.
if not defined KS_NO_PAUSE pause
