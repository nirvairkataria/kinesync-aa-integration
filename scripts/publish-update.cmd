@echo off
rem Double-click (or make a desktop shortcut to this file) to publish this checkout's JavaScript as an Expo update for KineSync Dev.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0publish-update.ps1" %*
echo.
pause
