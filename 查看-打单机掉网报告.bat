@echo off
chcp 65001 >nul
title COD8 Printer Network Monitor - Report
set "REPORT_PS=%~dp0printer-monitor\generate-report.ps1"
if not exist "%REPORT_PS%" (
  echo [Error] Missing %REPORT_PS%
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%REPORT_PS%"
echo.
set "INC_LOG=%LOCALAPPDATA%\COD8PrinterMonitor\logs\incidents.log"
if exist "%INC_LOG%" (
  echo --- 最近异常摘要（incidents.log）---
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-Content -LiteralPath $env:INC_LOG -Encoding UTF8 -Tail 15"
) else (
  echo 暂无异常日志（incidents.log）。
)
echo.
pause
