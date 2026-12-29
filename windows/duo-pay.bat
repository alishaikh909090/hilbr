@echo off
rem 100 payments at once on the chain of two laptops (duo-chain.bat has to run, and the friend's side too). Coins without value. Log: logs\duo-pay.log
setlocal
cd /d "%~dp0"
set EXE=
for /d %%d in (qchain-v*) do if exist "%%d\target\release\qchain.exe" set EXE=%%d\target\release\qchain.exe
if not defined EXE (echo qchain.exe is not built yet. Open duo-chain.bat first. & pause & exit /b 1)
if not exist duo-chain\net\genesis.bin (echo There is no chain of two laptops here. Open duo-chain.bat first. & pause & exit /b 1)
echo Sending 100 payments...
echo [%date% %time%] >> logs\duo-pay.log
"%EXE%" loadtest --dir duo-chain\net --node 127.0.0.1:9720 --from alice --txs 100 > logs\duo-pay-last.log 2>&1
type logs\duo-pay-last.log >> logs\duo-pay.log
type logs\duo-pay-last.log
echo.
pause
