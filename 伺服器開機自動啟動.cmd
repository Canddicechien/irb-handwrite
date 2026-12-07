@echo off
chcp 65001 >nul
cd /d "%~dp0"
net session >nul 2>nul
if errorlevel 1 goto notadmin
if not exist .env.irb-server goto notsetup
echo 這會在 Windows「工作排程器」建立「IRB Handwrite Server」工作：
echo 開機 1 分鐘後自動在背景啟動正式伺服器，就算沒有人登入 Windows 也會執行。
echo 執行紀錄會寫在 logs\server.log；使用臨時通道時，當天網址會寫在 public-url.txt。
echo.
echo 接下來請輸入這個 Windows 帳號（%USERDOMAIN%\%USERNAME%）的登入密碼。
schtasks /Create /F /TN "IRB Handwrite Server" /TR "\"%~dp0scripts\serve-task.cmd\"" /SC ONSTART /DELAY 0001:00 /RU "%USERDOMAIN%\%USERNAME%" /RP *
if errorlevel 1 goto failed
echo.
echo 已設定完成。下次開機就會自動啟動；要立刻啟動，請先關閉「伺服器啟動.cmd」的視窗，再執行：
echo   schtasks /Run /TN "IRB Handwrite Server"
echo 要停止：schtasks /End /TN "IRB Handwrite Server"
echo 要取消開機啟動：schtasks /Delete /TN "IRB Handwrite Server"
pause
exit /b 0
:notadmin
echo 請在這個檔案上按右鍵，選「以系統管理員身分執行」。
pause
exit /b 1
:notsetup
echo 請先執行「伺服器設定.cmd」設定研究者密碼。
pause
exit /b 1
:failed
echo 建立工作失敗，請保留上方錯誤訊息。
pause
exit /b 1
