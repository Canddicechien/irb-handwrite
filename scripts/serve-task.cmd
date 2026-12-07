@echo off
chcp 65001 >nul
rem Started by Task Scheduler at boot (see 伺服器開機自動啟動.cmd). Runs hidden, so output goes to logs\server.log,
rem and the server is restarted 30 seconds after it stops for any reason.
cd /d "%~dp0.."
if exist "%LOCALAPPDATA%\Programs\node24\node.exe" set "PATH=%LOCALAPPDATA%\Programs\node24;%PATH%"
if exist "%LOCALAPPDATA%\Programs\cloudflared\cloudflared.exe" set "PATH=%LOCALAPPDATA%\Programs\cloudflared;%PATH%"
if not exist logs mkdir logs
:loop
echo [%date% %time%] starting >> logs\server.log
node scripts/local-tool.mjs serve >> logs\server.log 2>&1
echo [%date% %time%] stopped, restarting in 30 seconds >> logs\server.log
timeout /t 30 /nobreak >nul
goto loop
