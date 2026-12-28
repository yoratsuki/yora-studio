@echo off
cd /d "%~dp0"
title Yora Studio
echo Menjalankan Yora Studio di http://localhost:3457 ...
start "" /b node server.js
timeout /t 2 /nobreak >nul
start "" "http://localhost:3457"
echo Tekan CTRL+C atau tutup jendela ini untuk keluar.
pause
