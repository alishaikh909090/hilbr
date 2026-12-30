@echo off
rem The launchpad on the test chain of the new rules (http://127.0.0.1:8740): puts its contract there the first time, then opens the app in the browser.
rem Run update-and-start.bat (v0.42.0 or newer) before. Can be opened again at any time. Deletes nothing.
setlocal
cd /d "%~dp0"
set APP=
for /d %%d in (qchain-v*) do if exist "%%d\apps\launchpad\index.html" set APP=%%d\apps\launchpad
if not defined APP (echo The app is not here yet. Run update-and-start.bat first. & pause & exit /b 1)
if not exist contracts\launchpad.wasm (echo The contract is not here yet. Run update-and-start.bat first. & pause & exit /b 1)
qchain.exe status --dir newrules --node 127.0.0.1:9740 >nul 2>&1 || (echo The test chain does not run. Open new-rules.bat first. & pause & exit /b 1)
if not exist logs mkdir logs
if exist newrules\contracts\pad41 goto open
echo Putting the launchpad on the chain...
qchain.exe deploy --dir newrules --node 127.0.0.1:9740 --from alice --wasm contracts\launchpad.wasm --name pad41 > logs\launchpad.log 2>&1
if not exist newrules\contracts\pad41 (echo It did not work, see logs\launchpad.log & pause & exit /b 1)
:open
set PAD=
for /f "usebackq tokens=1" %%a in ("newrules\contracts\pad41") do set PAD=%%a
if not defined PAD (echo newrules\contracts\pad41 is empty & pause & exit /b 1)
> "%APP%\open.html" echo ^<meta http-equiv="refresh" content="0;url=index.html#node=http://127.0.0.1:8740&pad=%PAD%"^>
start "" "%APP%\open.html"
