@echo off
chcp 65001 >nul
title MSC AI AGENT
cd /d "%~dp0"
echo ====================================================
echo   Starting MSC AI AGENT...
echo   URL: http://localhost:3000
echo ====================================================
start "" http://localhost:3000
node server.js
pause
