@echo off
chcp 65001 >nul
title Antigravity IDE HanHua Tool

echo.
echo 请选择 Antigravity IDE 品牌名显示方式：
echo [1] 保持英文 Antigravity / Antigravity IDE（推荐）
echo [2] 不显示品牌名
echo [3] 显示中文品牌名（反重力 / 反重力 IDE）
set "CHOICE_VAL=1"
set /p "CHOICE_VAL=请输入选项 [1/2/3] (直接按 Enter 默认为 1): "
set "BRAND_ARG=--brand-title english"
if "%CHOICE_VAL%"=="2" set "BRAND_ARG=--brand-title hidden"
if "%CHOICE_VAL%"=="3" set "BRAND_ARG=--brand-title translated"

echo.
echo [1/2] 正在为 Antigravity IDE 注入中文汉化补丁...
node "%~dp0localization_engine_ide.js" %BRAND_ARG% %*

if %errorlevel% neq 0 (
    echo.
    echo [错误] IDE 汉化安装失败，请查看上方日志或 _install_ide_log.txt。
    pause >nul
    exit /b 1
)

echo.
echo [2/2] Antigravity IDE 中文汉化安装完成！
echo.
echo 窗口将在 5 秒后自动关闭...
timeout /t 5 >nul
