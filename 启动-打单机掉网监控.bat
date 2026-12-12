@echo off
chcp 65001 >nul
title COD8 Printer Network Monitor - Start
set "PS_SCRIPT=%~dp0printer-monitor\printer-net-monitor.ps1"
if not exist "%PS_SCRIPT%" (
  echo [Error] Missing %PS_SCRIPT%
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -Command "$raw = Get-Content -LiteralPath '%~f0' -Raw -Encoding UTF8; $m = '###' + 'COD8_MONITOR_START###'; $code = ($raw -split $m, 2)[1]; Invoke-Expression $code"
echo.
pause
exit /b %ERRORLEVEL%

###COD8_MONITOR_START###
$psScript = $env:PS_SCRIPT
$dataDir = Join-Path $env:LOCALAPPDATA 'COD8PrinterMonitor'
if (-not (Test-Path -LiteralPath $dataDir)) {
  New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
}
$oldProcs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
  $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine -like '*printer-net-monitor.ps1*'
}
foreach ($p in $oldProcs) {
  try { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
}

$vbsPath = Join-Path $dataDir 'start-monitor-silent.vbs'
$startupDir = [Environment]::GetFolderPath('Startup')
$startupVbs = Join-Path $startupDir 'COD8-PrinterNetMonitor.vbs'
$q = [char]34
$vbsCode = 'CreateObject(' + $q + 'WScript.Shell' + $q + ').Run ' + $q + 'powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ' + $q + $q + $psScript + $q + $q + $q + ', 0, False'
[System.IO.File]::WriteAllText($vbsPath, $vbsCode, [System.Text.Encoding]::ASCII)
Copy-Item -LiteralPath $vbsPath -Destination $startupVbs -Force

Start-Process -FilePath 'wscript.exe' -ArgumentList @('//B', '//Nologo', ($q + $vbsPath + $q)) -WindowStyle Hidden
Start-Sleep -Seconds 2

$running = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
  $_.CommandLine -and $_.CommandLine -like '*printer-net-monitor.ps1*'
}
if ($running) {
  Write-Host '============================================================' -ForegroundColor Green
  Write-Host '  COD8 打单机掉网原因监控已在后台静默启动（无黑框）' -ForegroundColor Green
  Write-Host '============================================================' -ForegroundColor Green
  Write-Host ('  日志目录: ' + (Join-Path $dataDir 'logs'))
  Write-Host ('  开机自启: ' + $startupVbs)
  Write-Host '  查看报告: 双击「查看-打单机掉网报告.bat」即可'
} else {
  Write-Host '[警告] 未检测到监控后台进程，请检查安全软件是否拦截 wscript/powershell。' -ForegroundColor Red
  exit 1
}
