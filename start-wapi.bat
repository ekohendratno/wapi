@echo off
title Motion AI Video Editor
cd /d "%~dp0"
echo ===================================================
echo     Menjalankan Motion AI Video Editor...
echo ===================================================
echo.
echo URL Aplikasi: http://localhost:3000
echo Endpoint MCP: http://localhost:3000/api/mcp
echo.
echo Tekan Ctrl+C untuk menghentikan server.
echo.
npm.cmd run start
pause
