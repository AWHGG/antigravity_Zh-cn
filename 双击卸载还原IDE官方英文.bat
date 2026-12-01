@echo off
chcp 65001 >nul
title Antigravity IDE Restore Tool

echo.
echo [1/2] 正在卸载 Antigravity IDE 汉化并恢复官方原版...
node "%~dp0localization_engine_ide.js" --huifu %*

if %errorlevel% neq 0 (
    echo.
    echo [错误] 恢复失败，请查看上方错误信息或 _install_ide_log.txt。
    pause >nul
    exit /b 1
)

echo.
echo [2/2] 恢复完成！Antigravity IDE 已还原为官方原版状态。
echo.
echo 窗口将在 5 秒后自动关闭...
timeout /t 5 >nul
