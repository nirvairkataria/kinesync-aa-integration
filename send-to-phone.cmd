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
rem adb: from ANDROID_HOME, else the Android SDK's usual place (as the build script finds it), else the PATH.
set "ADB="
if defined ANDROID_HOME if exist "%ANDROID_HOME%\platform-tools\adb.exe" set "ADB=%ANDROID_HOME%\platform-tools\adb.exe"
if not defined ADB if exist "%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe" set "ADB=%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe"
if not defined ADB set "ADB=adb"
echo Using %ADB%
"%ADB%" devices -l
"%ADB%" devices | findstr /r /c:"	device$" >nul
if errorlevel 1 (
  "%ADB%" devices | findstr /c:"unauthorized" >nul
  if not errorlevel 1 (
    echo The phone is connected but has not allowed this PC yet: unlock it and tap Allow on the USB debugging prompt, then run send-to-phone.cmd again.
  ) else (
    echo No phone found in the list above. Check the USB mode is File transfer, try another cable or port, then run send-to-phone.cmd again.
  )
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
