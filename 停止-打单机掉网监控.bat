@echo off
chcp 65001 >nul
title COD8 Printer Network Monitor - Stop
powershell -NoProfile -ExecutionPolicy Bypass -Command "$raw = Get-Content -LiteralPath '%~f0' -Raw -Encoding UTF8; $m = '###' + 'COD8_MONITOR_STOP###'; $code = ($raw -split $m, 2)[1]; Invoke-Expression $code"
echo.
pause
exit /b %ERRORLEVEL%

###COD8_MONITOR_STOP###
$procs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
  $_.CommandLine -and $_.CommandLine -like '*printer-net-monitor.ps1*'
}
$count = 0
foreach ($p in $procs) {
  try {
    Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    $count++
  } catch {}
}
$startupVbs = Join-Path ([Environment]::GetFolderPath('Startup')) 'COD8-PrinterNetMonitor.vbs'
if (Test-Path -LiteralPath $startupVbs) {
  Remove-Item -LiteralPath $startupVbs -Force -ErrorAction SilentlyContinue
}
Write-Host ('已停止后台监控进程 (' + $count + ' 个) 并移除开机自启项。') -ForegroundColor Yellow
