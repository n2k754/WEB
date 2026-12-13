@echo off
rem Lance setup_mt5_env.ps1 par double-clic (ExecutionPolicy Bypass, pour cette execution seulement).
rem Options transmises telles quelles : setup_mt5_env.bat -CheckOnly   ou   setup_mt5_env.bat -TestMT5
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup_mt5_env.ps1" %*
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
