@echo off
title SillierTavern
cd /d "%~dp0"

if not exist "apps\web\dist\index.html" (
    echo [SillierTavern] Building web frontend...
    call bun run build
)

echo [SillierTavern] Opening browser...
start "" http://127.0.0.1:3000

echo [SillierTavern] Starting server (press Ctrl+C to stop and shut down Colab GPU)...
call bun run start

echo.
echo [SillierTavern] Sending shutdown signal to Colab gateway...
call bun scripts\shutdown-colab.ts
