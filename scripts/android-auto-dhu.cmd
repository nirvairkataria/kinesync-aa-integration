@echo off
rem Double-click (or make a desktop shortcut to this file) to open Android Auto on this PC with the phone plugged in.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0android-auto-dhu.ps1" %*
if errorlevel 1 pause
