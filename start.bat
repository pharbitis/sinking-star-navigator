@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist "data\progress.json" (
    echo [1/3] 首次运行：正在从本机游戏提取中文地图与关卡数据...
    call npm run data
    if errorlevel 1 (
        echo 提取游戏数据失败，请确认游戏已安装。
        pause
        exit /b 1
    )
)

if not exist "dist\index.html" (
    echo [2/3] 正在构建网页前端...
    call npm run build
    if errorlevel 1 (
        echo 构建失败。
        pause
        exit /b 1
    )
)

echo [3/3] 启动《沉星之序》可打关卡实时定位器...
start "" "http://127.0.0.1:4173/"
node server/index.ts
pause
