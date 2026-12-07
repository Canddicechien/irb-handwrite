@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist "%LOCALAPPDATA%\Programs\node24\node.exe" set "PATH=%LOCALAPPDATA%\Programs\node24;%PATH%"
if exist "%LOCALAPPDATA%\Programs\cloudflared\cloudflared.exe" set "PATH=%LOCALAPPDATA%\Programs\cloudflared;%PATH%"
where node >nul 2>nul
if errorlevel 1 goto missing
node scripts/local-tool.mjs serve
if errorlevel 1 goto failed
exit /b 0
:missing
echo 請先從 https://nodejs.org/en/download 安裝 Node.js 24 LTS。
:failed
echo 啟動未完成，請保留上方錯誤訊息。第一次使用請先執行「伺服器設定.cmd」。
pause
exit /b 1
