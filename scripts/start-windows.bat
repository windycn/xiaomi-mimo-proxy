@echo off
setlocal
if exist "%~dp0mimo-proxy.config.json" (
  cd /d "%~dp0"
) else (
  cd /d "%~dp0\.."
)

if exist "mimo-proxy.exe" (
  "mimo-proxy.exe" --config "mimo-proxy.config.json"
  goto :end
)

where node >nul 2>nul
if %errorlevel% equ 0 (
  node "src\mimo-proxy-service.cjs" --config "mimo-proxy.config.json"
  goto :end
)

echo Node.js was not found, and no packaged mimo-proxy.exe binary exists.
echo Install Node.js or run npm run package:win to create the binary.

:end
pause
