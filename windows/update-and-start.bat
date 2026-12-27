@echo off
rem One step: build and test the new version (update.bat), start the old chain again (testnet-up.bat), then the test chain of the new rules
rem (new-rules.bat). If the build or a test fails, nothing is replaced and the old nodes keep running. Deletes no chain.
cd /d "%~dp0"
echo Hilbr: building the new version. This takes 10 to 20 minutes, keep this window open.
call update.bat
if errorlevel 1 (echo Not built, see logs\update.log. The old version is still in place. & pause & exit /b 1)
findstr /C:"SELFTEST OK" logs\update.log >nul || (echo The self-test did not pass, see logs\update.log & pause & exit /b 1)
echo Starting the old chain again...
call testnet-up.bat
echo Starting the test chain of the new rules...
call new-rules.bat
if errorlevel 1 (echo It did not start, see logs\new-rules.log & pause & exit /b 1)
echo.
echo Done. Old chain: http://127.0.0.1:8080    New: http://127.0.0.1:8740
pause
