@echo off
rem Full KineSync build on this PC: pulls the latest changes, builds the APK,
rem signs it with the test key and puts a copy in this PC's Downloads folder.
rem For when the phone is not plugged in (send-to-phone.cmd sends it later).
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\build-android-dev.ps1" -Regular
set "RESULT=%errorlevel%"
echo.
if not defined KS_NO_PAUSE pause
exit /b %RESULT%
