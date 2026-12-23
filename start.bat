@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is needed. Install it from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules\stockfish (echo Downloading Stockfish 19, about 160 MB. This happens once. & call npm install --no-audit --no-fund || (pause & exit /b 1))
start "" cmd /c "timeout /t 3 >nul & start http://localhost:4173"
call npm start
pause
