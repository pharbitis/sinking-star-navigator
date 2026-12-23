@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js not found. Please install Node.js v22.6+ from https://nodejs.org/
    pause
    exit /b 1
)

if not exist "dist\index.html" (
    if not exist "data\progress.json" (
        echo [1/2] Extracting game data from local Steam installation...
        call npm run data
        if errorlevel 1 (
            echo [ERROR] Failed to extract game data.
            pause
            exit /b 1
        )
    )
    echo [2/2] Building web app...
    call npm run build
    if errorlevel 1 (
        echo [ERROR] Build failed.
        pause
        exit /b 1
    )
)

node server/index.ts --open
if errorlevel 1 (
    echo.
    echo [ERROR] Server exited unexpectedly. See message above.
    pause
    exit /b 1
)
endlocal
