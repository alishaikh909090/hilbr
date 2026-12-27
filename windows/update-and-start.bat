@echo off
rem One step: build and test the new version (update.bat), start the old chain again (testnet-up.bat), then the test chain of the new rules
rem (new-rules.bat). If the build or a test fails, nothing is replaced and the old nodes keep running. Deletes no chain.
cd /d "%~dp0"
echo Hilbr: naya version ban raha hai. 10 se 20 minute lagenge, ye window khuli rehne dein.
call update.bat
if errorlevel 1 (echo Nahi bana: logs\update.log dekhein. Purana version waisa hi hai. & pause & exit /b 1)
findstr /C:"SELFTEST OK" logs\update.log >nul || (echo SELFTEST nahi hua: logs\update.log & pause & exit /b 1)
echo Purani chain dobara chal rahi hai...
call testnet-up.bat
echo Naye rules ki test chain...
call new-rules.bat
if errorlevel 1 (echo Nahi chali: logs\new-rules.log & pause & exit /b 1)
echo.
echo Ho gaya. Purani chain: http://127.0.0.1:8080    Nayi: http://127.0.0.1:8740
pause
