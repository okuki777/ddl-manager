@echo off
setlocal
for %%F in ("%~dp0DDL*.exe") do (
  start "" "%%F" --no-sandbox %*
  exit /b 0
)
echo DDL Manager executable not found.
pause
