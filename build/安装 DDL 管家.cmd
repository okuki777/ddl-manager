@echo off
setlocal
if not exist "%~dp0install-temp" mkdir "%~dp0install-temp"
set "TEMP=%~dp0install-temp"
set "TMP=%~dp0install-temp"
for /f "delims=" %%I in ('dir /b /o-d "%~dp0DDL-Manager-Setup-*.exe" 2^>nul ^| findstr /v /i "__uninstaller"') do (
  start "" "%~dp0%%I"
  exit /b 0
)
echo Installer not found in this folder.
pause
