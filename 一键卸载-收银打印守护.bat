@echo off
chcp 65001 >nul
title COD8 Feie Print Guard Uninstaller
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Write-Host '正在停止并卸载 COD8 收银打印守护...' -ForegroundColor Yellow; Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and ($_.CommandLine -like '*cod8-feie-guard.ps1*' -or $_.CommandLine -like '*COD8_PS_BRIDGE*' -or $_.CommandLine -like '*feie-printer-keepalive*') } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {} }; Get-NetTCPConnection -LocalPort 19199 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { try { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue } catch {} }; $startupVbs = Join-Path ([Environment]::GetFolderPath('Startup')) 'COD8-FeiePrintGuard.vbs'; if (Test-Path -LiteralPath $startupVbs) { Remove-Item -LiteralPath $startupVbs -Force -ErrorAction SilentlyContinue }; $dir = Join-Path $env:LOCALAPPDATA 'COD8FeiePrintGuard'; if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue }; Write-Host '已彻底停止服务并移除开机自启。' -ForegroundColor Green"
echo.
pause
exit /b
