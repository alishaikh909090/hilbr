@echo off
rem 100,000 payments on the chain of two laptops, about 1,000 each minute. Enter stops it, starting it again goes on. Log: logs\duo-load.log
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0duo-load.ps1"
echo.
pause
