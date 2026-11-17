@echo off
rem Double-click (or make a desktop shortcut to this file) to build the KineSync Dev APK on this PC.
rem Options pass through, e.g.  build-android-dev.cmd -Install
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-android-dev.ps1" %*
echo.
pause
