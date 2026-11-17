@echo off
rem Opens Android Auto on this PC (Desktop Head Unit) with the phone plugged in over USB.
rem On the phone first: Android Auto settings, menu, "Start head unit server".
cd /d "%LOCALAPPDATA%\Android\Sdk\extras\google\auto"
set ADB=%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe
"%ADB%" kill-server
"%ADB%" forward tcp:5277 tcp:5277
desktop-head-unit.exe %*
