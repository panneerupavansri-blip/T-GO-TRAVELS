@echo off
title T-GO server
cd /d "%~dp0server"
echo Starting the T-GO server. Keep this window open (you can minimise it).
echo Website: http://localhost:3000     Admin: http://localhost:3000/#admin
echo.
node server.js
echo.
echo The server stopped. Press any key to close.
pause >nul
