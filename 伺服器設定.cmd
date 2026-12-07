@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist "%LOCALAPPDATA%\Programs\node24\node.exe" set "PATH=%LOCALAPPDATA%\Programs\node24;%PATH%"
where node >nul 2>nul
if errorlevel 1 goto missing
node scripts/local-tool.mjs check
if errorlevel 1 goto failed
if exist node_modules\wrangler\bin\wrangler.js goto configure
echo 第一次設定需要網路下載套件，請稍候。
call npm ci
if errorlevel 1 goto failed
:configure
node scripts/local-tool.mjs setup-server
if errorlevel 1 goto failed
pause
exit /b 0
:missing
echo 請先從 https://nodejs.org/en/download 安裝 Node.js 24 LTS，安裝後重新開啟此檔案。
:failed
echo 設定未完成，請保留這個視窗的錯誤訊息。
pause
exit /b 1
