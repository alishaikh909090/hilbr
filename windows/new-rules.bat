@echo off
rem A test chain of the new rules (protocol 6, a draft) on this laptop alone: four validators in newrules\, reachable only from this laptop.
rem Explorer and wallet: http://127.0.0.1:8740. Runs beside pubnet, which it does not touch. Run it again to go on with the same chain after
rem a restart. Coins without value, so the keys are not encrypted. Log: logs\new-rules.log
setlocal
cd /d "%~dp0"
set LOG=%~dp0logs\new-rules.log
if not exist logs mkdir logs
echo [%date% %time%] new rules start >> "%LOG%"
qchain.exe status --dir newrules --node 127.0.0.1:9740 >nul 2>&1 && (echo ALREADY RUNNING >> "%LOG%" & exit /b 0)
if exist newrules\genesis.bin goto run
qchain.exe init --plaintext --dir newrules --validators 4 --wallets faucet,alice,bob --chain-id 20270102 --protocol 6 >> "%LOG%" 2>&1
if errorlevel 1 (echo INIT FAILED >> "%LOG%" & exit /b 1)
:run
start "newrules val0" /min cmd /c "qchain.exe node --dir newrules --key val0 --listen 127.0.0.1:9740 --http 127.0.0.1:8740 --faucet faucet --seeds 127.0.0.1:9741,127.0.0.1:9742 >> logs\newrules-val0.log 2>&1"
for %%i in (1 2 3) do start "newrules val%%i" /min cmd /c "qchain.exe node --dir newrules --key val%%i --listen 127.0.0.1:974%%i --seeds 127.0.0.1:9740,127.0.0.1:9741 >> logs\newrules-val%%i.log 2>&1"
for /l %%w in (1 1 40) do (
  timeout /t 3 >nul
  qchain.exe status --dir newrules --node 127.0.0.1:9743 >nul 2>&1 && goto up
)
echo NOT UP, see logs\newrules-val0.log >> "%LOG%"
exit /b 1
:up
qchain.exe send --dir newrules --node 127.0.0.1:9740 --from alice --to bob --amount 1.5 >> "%LOG%" 2>&1
for %%i in (0 1 2 3) do qchain.exe status --dir newrules --node 127.0.0.1:974%%i >> "%LOG%" 2>&1
echo [%date% %time%] NEW RULES UP >> "%LOG%"
exit /b 0
