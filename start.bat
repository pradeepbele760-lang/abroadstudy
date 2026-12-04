@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is required. Install it from https://nodejs.org then run this again. & pause & exit /b)
if not exist node_modules (echo Installing, please wait... & call npm install --omit=dev)
if not exist .env copy .env.example .env >nul
start "" http://localhost:3000
node server.js
pause
