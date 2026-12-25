@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 Node.js。请先安装 Node.js 24 或更高版本，再运行本脚本。
  pause
  exit /b 1
)
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)"
if errorlevel 1 (
  echo 当前 Node.js 版本过低。后台管理服务需要 Node.js 24 或更高版本。
  node -v
  pause
  exit /b 1
)
if not exist "cloud\.env" (
  echo 提示：首次启动会在下方显示管理员初始密码；下一步可创建 cloud\.env 固定管理员密码。
)
start "" "http://127.0.0.1:8787/admin/"
node --env-file-if-exists=cloud\.env cloud\src\server.mjs
if errorlevel 1 (
  echo.
  echo 后台管理服务已停止或启动失败。请查看上方错误信息。
  pause
)
