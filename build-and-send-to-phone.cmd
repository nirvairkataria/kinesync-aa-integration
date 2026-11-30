@echo off
rem Full KineSync build on this PC, then the APK goes to the phone's Download
rem folder over USB (and a copy to this PC's Downloads), ready for UnknownAuto.
rem For when the phone is plugged in.
setlocal
set "KS_NO_PAUSE=1"
call "%~dp0build.cmd"
if errorlevel 1 (
  echo The build stopped, so nothing was sent to the phone.
  goto end
)
call "%~dp0send-to-phone.cmd"
:end
echo.
pause
