@echo off
setlocal
cd /d "%~dp0"
title Slow Armada
if not exist "node_modules\vite\bin\vite.js" (
    echo Install Node.js 22.12 or later and run npm ci in this folder first.
    pause
    exit /b 1
)
if not exist "packages\client\dist\index.html" (
    call npm.cmd run build
    if errorlevel 1 goto failed
)
echo Slow Armada - close this window to stop the local game.
node.exe "node_modules\vite\bin\vite.js" preview packages/client --host 127.0.0.1 --port 4173 --open
if errorlevel 1 goto failed
exit /b 0
:failed
echo Slow Armada could not start.
pause
exit /b 1
