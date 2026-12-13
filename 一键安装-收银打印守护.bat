@echo off
chcp 65001 >nul
title COD8 Feie Print Guard Installer
set "COD8_DEFAULT_IP=192.168.43.52"
set "COD8_INTERVAL_SEC=15"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$m = '###COD8_' + 'GUARD_INSTALLER###'; $raw = Get-Content -LiteralPath '%~f0' -Raw -Encoding UTF8; $parts = $raw -split $m, 2; if ($parts.Length -lt 2) { Write-Host 'Installer script parse error'; exit 1 }; Invoke-Expression $parts[1]"
echo.
pause
exit /b
###COD8_GUARD_INSTALLER###
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

$defaultIp = [string]$env:COD8_DEFAULT_IP
if ($defaultIp) { $defaultIp = $defaultIp.Trim() }
$intervalSec = 15
if ($env:COD8_INTERVAL_SEC -match '^\d+$') {
  $intervalSec = [Math]::Max(10, [Math]::Min(300, [int]$env:COD8_INTERVAL_SEC))
}
$port = 19199

Write-Host '============================================================' -ForegroundColor Cyan
Write-Host '  COD8 收银打印守护（极速出票 + 防掉网合二为一）一键安装' -ForegroundColor Green
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host ''

# 1. Stop any old bridge / keepalive / guard processes
Write-Host '[1/5] 正在清理旧版打印桥接与保活进程...' -ForegroundColor Gray
try {
  $oldProcs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $_.ProcessId -ne $PID -and $_.CommandLine -and (
      $_.CommandLine -like '*cod8-feie-guard.ps1*' -or
      $_.CommandLine -like '*COD8_PS_BRIDGE*' -or
      $_.CommandLine -like '*feie-local-print-bridge*' -or
      $_.CommandLine -like '*feie-printer-keepalive*'
    )
  }
  foreach ($p in $oldProcs) {
    try { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
  }
} catch {}

try {
  $listeners = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  foreach ($l in $listeners) {
    if ($l.OwningProcess -and $l.OwningProcess -ne $PID) {
      try { Stop-Process -Id $l.OwningProcess -Force -ErrorAction SilentlyContinue } catch {}
    }
  }
} catch {}
Start-Sleep -Milliseconds 300

# 2. Prepare installation directory & config.json
$installDir = Join-Path $env:LOCALAPPDATA 'COD8FeiePrintGuard'
if (-not (Test-Path -LiteralPath $installDir)) {
  New-Item -ItemType Directory -Path $installDir -Force | Out-Null
}
$guardPsPath = Join-Path $installDir 'cod8-feie-guard.ps1'
$configPath = Join-Path $installDir 'config.json'
$vbsPath = Join-Path $installDir 'start-silent.vbs'
$startupDir = [Environment]::GetFolderPath('Startup')
$startupVbsPath = Join-Path $startupDir 'COD8-FeiePrintGuard.vbs'

$effectiveIp = $defaultIp
if ((-not $effectiveIp) -and (Test-Path -LiteralPath $configPath)) {
  try {
    $oldCfg = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($oldCfg -and $oldCfg.keepalive_ip) {
      $effectiveIp = [string]$oldCfg.keepalive_ip
    }
  } catch {}
}

$cfgObj = [ordered]@{
  keepalive_ip = $effectiveIp
  interval_sec = $intervalSec
  port = $port
  updated_at = (Get-Date).ToString('o')
}
$cfgJson = $cfgObj | ConvertTo-Json -Depth 3
[System.IO.File]::WriteAllText($configPath, $cfgJson, (New-Object System.Text.UTF8Encoding($false)))

# 3. Write unified silent daemon script
Write-Host '[2/5] 正在写入后台静默守护程序...' -ForegroundColor Gray
$daemonCode = @'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ErrorActionPreference = 'Continue'

$installDir = Join-Path $env:LOCALAPPDATA 'COD8FeiePrintGuard'
$configPath = Join-Path $installDir 'config.json'
$port = 19199
$prefix = "http://127.0.0.1:$port/"

$script:keepaliveIp = ''
$script:intervalSec = 15
$script:keepaliveOk = $null
$script:keepaliveLastAt = ''
$script:keepaliveMode = 'init'
$script:keepalivePort = 0

function Test-ValidIpv4([string]$ip) {
  if (-not $ip) { return $false }
  $v = $ip.Trim()
  if ($v -notmatch '^(\d{1,3}\.){3}\d{1,3}$') { return $false }
  foreach ($part in $v.Split('.')) {
    $n = [int]$part
    if ($n -lt 0 -or $n -gt 255) { return $false }
  }
  return $true
}

function Load-GuardConfig {
  if (Test-Path -LiteralPath $configPath) {
    try {
      $raw = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8
      $cfg = $raw | ConvertFrom-Json
      if ($cfg) {
        $ip = [string]$cfg.keepalive_ip
        if (Test-ValidIpv4 $ip) { $script:keepaliveIp = $ip.Trim() } else { $script:keepaliveIp = '' }
        if ($cfg.interval_sec) {
          $iv = [int]$cfg.interval_sec
          if ($iv -ge 10 -and $iv -le 300) { $script:intervalSec = $iv }
        }
      }
    } catch {}
  }
}

function Save-GuardConfig {
  try {
    if (-not (Test-Path -LiteralPath $installDir)) {
      New-Item -ItemType Directory -Path $installDir -Force | Out-Null
    }
    $obj = [ordered]@{
      keepalive_ip = $script:keepaliveIp
      interval_sec = $script:intervalSec
      port = $port
      updated_at = (Get-Date).ToString('o')
    }
    $json = $obj | ConvertTo-Json -Depth 3
    [System.IO.File]::WriteAllText($configPath, $json, (New-Object System.Text.UTF8Encoding($false)))
  } catch {}
}

Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue
if (-not ('Cod8RawPrinter' -as [type])) {
  try {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Cod8RawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DOCINFOW {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern int StartDocPrinter(IntPtr hPrinter, int level, ref DOCINFOW di);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr hPrinter, byte[] pBytes, int dwCount, out int dwWritten);
  public static bool SendBytes(string printerName, byte[] bytes, out int errCode) {
    errCode = 0;
    IntPtr hPrinter;
    if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) { errCode = Marshal.GetLastWin32Error(); return false; }
    try {
      DOCINFOW di = new DOCINFOW { pDocName = "COD8-POS58", pDataType = "RAW" };
      if (StartDocPrinter(hPrinter, 1, ref di) == 0) { errCode = Marshal.GetLastWin32Error(); return false; }
      try {
        if (!StartPagePrinter(hPrinter)) { errCode = Marshal.GetLastWin32Error(); return false; }
        try {
          int written = 0;
          if (!WritePrinter(hPrinter, bytes, bytes.Length, out written)) { errCode = Marshal.GetLastWin32Error(); return false; }
          return written == bytes.Length;
        } finally { EndPagePrinter(hPrinter); }
      } finally { EndDocPrinter(hPrinter); }
    } finally { ClosePrinter(hPrinter); }
  }
}
"@ -ErrorAction SilentlyContinue
  } catch {}
}

function Get-LocalPrinterStatusInfo([string]$printerName) {
  $resObj = [ordered]@{ state = 'online'; ok = $true; code = ''; status_text = '正常' }
  if (-not $printerName) { return $resObj }
  try {
    Add-Type -AssemblyName System.Printing -ErrorAction SilentlyContinue
    if ('System.Printing.LocalPrintServer' -as [type]) {
      $srv = New-Object System.Printing.LocalPrintServer
      $q = $srv.GetPrintQueue($printerName)
      if ($q) {
        $q.Refresh()
        if ($q.IsOutOfPaper) { return [ordered]@{ state = 'abnormal'; ok = $false; code = 'PRINTER_OUT_OF_PAPER'; status_text = '缺纸' } }
        if ($q.IsDoorOpened) { return [ordered]@{ state = 'abnormal'; ok = $false; code = 'PRINTER_ABNORMAL'; status_text = '纸仓未合盖' } }
        if ($q.IsPaperJammed) { return [ordered]@{ state = 'abnormal'; ok = $false; code = 'PRINTER_ABNORMAL'; status_text = '卡纸' } }
        if ($q.IsOffline) { return [ordered]@{ state = 'offline'; ok = $false; code = 'PRINTER_OFFLINE'; status_text = '打印机脱机' } }
        if ($q.IsInError) { return [ordered]@{ state = 'abnormal'; ok = $false; code = 'PRINTER_ABNORMAL'; status_text = '打印机状态异常' } }
      }
    }
  } catch {}
  try {
    $escName = $printerName.Replace("'", "''")
    $wp = Get-CimInstance Win32_Printer -Filter "Name='$escName'" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($wp) {
      if ($wp.DetectedErrorState -eq 4 -or $wp.ExtendedDetectedErrorState -eq 4 -or $wp.PrinterStatus -eq 7) {
        return [ordered]@{ state = 'abnormal'; ok = $false; code = 'PRINTER_OUT_OF_PAPER'; status_text = '缺纸' }
      }
      if ($wp.DetectedErrorState -eq 7 -or $wp.ExtendedDetectedErrorState -eq 7) {
        return [ordered]@{ state = 'abnormal'; ok = $false; code = 'PRINTER_ABNORMAL'; status_text = '纸仓未合盖' }
      }
      if ($wp.DetectedErrorState -eq 3 -or $wp.ExtendedDetectedErrorState -eq 3) {
        return [ordered]@{ state = 'abnormal'; ok = $false; code = 'PRINTER_ABNORMAL'; status_text = '卡纸' }
      }
      if ($wp.WorkOffline -or $wp.PrinterStatus -eq 6) {
        return [ordered]@{ state = 'offline'; ok = $false; code = 'PRINTER_OFFLINE'; status_text = '打印机脱机' }
      }
      if ($wp.DetectedErrorState -in @(1, 2, 5, 6, 8, 9, 10, 11) -or $wp.PrinterStatus -eq 1) {
        return [ordered]@{ state = 'abnormal'; ok = $false; code = 'PRINTER_ABNORMAL'; status_text = '打印机状态异常' }
      }
    }
  } catch {}
  return $resObj
}

function Build-EscPosReceiptBytes($parsedLines, [int]$times) {
  try { $enc = [System.Text.Encoding]::GetEncoding(936) } catch { $enc = [System.Text.Encoding]::UTF8 }
  $ms = New-Object System.IO.MemoryStream
  for ($cp = 1; $cp -le $times; $cp++) {
    $ms.Write([byte[]](0x1B, 0x40), 0, 2)
    $ms.Write([byte[]](0x1C, 0x26), 0, 2)
    foreach ($item in $parsedLines) {
      $st = $item.style
      $align = [byte]0
      $bold = [byte]0
      $size = [byte]0
      if ($st -eq 'cb') { $align = 1; $bold = 1; $size = 0x11 }
      elseif ($st -eq 'b3') { $align = 0; $bold = 1; $size = 0x22 }
      elseif ($st -eq 'b2') { $align = 0; $bold = 1; $size = 0x12 }
      elseif ($st -eq 'b1') { $align = 0; $bold = 0; $size = 0x11 }
      elseif ($st -eq 'b') { $align = 0; $bold = 1; $size = 0x11 }
      elseif ($st -eq 'l3b') { $align = 0; $bold = 1; $size = 0x02 }
      elseif ($st -eq 'l3') { $align = 0; $bold = 0; $size = 0x02 }
      elseif ($st -eq 'lb') { $align = 0; $bold = 1; $size = 0x01 }
      elseif ($st -eq 'l') { $align = 0; $bold = 0; $size = 0x01 }
      elseif ($st -eq 'wb') { $align = 0; $bold = 1; $size = 0x10 }
      elseif ($st -eq 'w') { $align = 0; $bold = 0; $size = 0x10 }
      elseif ($st -eq 'c') { $align = 1 }
      elseif ($st -eq 'bold') { $bold = 1 }
      elseif ($st -eq 'right') { $align = 2 }
      $ms.Write([byte[]](0x1B, 0x61, $align), 0, 3)
      $ms.Write([byte[]](0x1B, 0x45, $bold), 0, 3)
      $ms.Write([byte[]](0x1D, 0x21, $size), 0, 3)
      $tx = ([string]$item.text) -replace '₽', 'RUB' -replace 'Ё', 'Е' -replace 'ё', 'е'
      $b = $enc.GetBytes($tx + "`n")
      if ($b.Length -gt 0) { $ms.Write($b, 0, $b.Length) }
    }
    $ms.Write([byte[]](0x1D, 0x21, 0x00, 0x1B, 0x45, 0x00, 0x1B, 0x61, 0x00), 0, 9)
    $feed = $enc.GetBytes("`n`n`n`n")
    $ms.Write($feed, 0, $feed.Length)
    $ms.Write([byte[]](0x1D, 0x56, 0x42, 0x00), 0, 4)
  }
  return $ms.ToArray()
}

function Send-JsonResponse($res, [int]$statusCode, [string]$jsonText) {
  try {
    $res.StatusCode = $statusCode
    $res.ContentType = 'application/json; charset=utf-8'
    $res.Headers.Add('Access-Control-Allow-Origin', '*')
    $res.Headers.Add('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    $res.Headers.Add('Access-Control-Allow-Headers', 'Content-Type, Authorization')
    $res.Headers.Add('Access-Control-Allow-Private-Network', 'true')
    $res.Headers.Add('Cache-Control', 'no-store')
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($jsonText)
    $res.ContentLength64 = $bytes.Length
    $res.OutputStream.Write($bytes, 0, $bytes.Length)
    $res.OutputStream.Close()
  } catch {}
}

Load-GuardConfig

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($prefix)
try {
  $listener.Start()
} catch {
  exit 1
}

$endpoints = @('https://api.feieyun.cn/Api/Open/', 'http://api.feieyun.cn/Api/Open/')
$pinger = New-Object System.Net.NetworkInformation.Ping
$pingTask = $null
$pingDone = $true
$pingOk = $false

$probePorts = @(9100, 80, 8080, 443, 515, 631)
$probeIdx = 0
$discoveredPort = 0
$tcpClient = $null
$tcpIar = $null
$tcpPort = 0
$tcpStart = [DateTime]::MinValue
$tcpDone = $true
$tcpOk = $false

$lastKeepaliveStart = [DateTime]::MinValue
$keepaliveInFlight = $false

$asyncResult = $listener.BeginGetContext($null, $null)

while ($listener.IsListening) {
  try {
    $signaled = $asyncResult.AsyncWaitHandle.WaitOne(1000)

    # Poll in-flight keepalive (async Ping + async TCP/ESC-POS, never blocks HTTP)
    if ($keepaliveInFlight) {
      if (-not $pingDone -and $null -ne $pingTask -and $pingTask.IsCompleted) {
        try {
          if (-not $pingTask.IsFaulted -and -not $pingTask.IsCanceled -and $null -ne $pingTask.Result) {
            $pingOk = ($pingTask.Result.Status -eq [System.Net.NetworkInformation.IPStatus]::Success)
          } else {
            $pingOk = $false
          }
        } catch {
          $pingOk = $false
        }
        $pingDone = $true
        $pingTask = $null
      }

      if (-not $tcpDone) {
        $tcpTimedOut = (([DateTime]::Now - $tcpStart).TotalMilliseconds -ge 1500)
        if (($null -ne $tcpIar -and $tcpIar.IsCompleted) -or $tcpTimedOut) {
          try {
            if ($null -ne $tcpClient -and $null -ne $tcpIar -and $tcpIar.IsCompleted -and $tcpClient.Connected) {
              $tcpClient.EndConnect($tcpIar)
              $tcpOk = $true
              $discoveredPort = $tcpPort
              $script:keepalivePort = $tcpPort
              if ($tcpPort -eq 9100) {
                # Paperless ESC/POS real-time status query (DLE EOT 1) to keep Wi-Fi & printer awake
                try {
                  $stream = $tcpClient.GetStream()
                  $stream.WriteTimeout = 500
                  $dleEot = [byte[]](0x10, 0x04, 0x01)
                  $stream.Write($dleEot, 0, $dleEot.Length)
                  $stream.Flush()
                  $script:keepaliveMode = 'tcp-9100-escpos'
                } catch {
                  $script:keepaliveMode = 'tcp-9100'
                }
              } else {
                $script:keepaliveMode = "tcp-$tcpPort"
              }
            } else {
              $tcpOk = $false
              if ($discoveredPort -eq $tcpPort) { $discoveredPort = 0 }
              $probeIdx = ($probeIdx + 1) % $probePorts.Count
            }
          } catch {
            $tcpOk = $false
            if ($discoveredPort -eq $tcpPort) { $discoveredPort = 0 }
            $probeIdx = ($probeIdx + 1) % $probePorts.Count
          } finally {
            if ($null -ne $tcpClient) {
              try { $tcpClient.Close() } catch {}
              $tcpClient = $null
            }
            $tcpIar = $null
            $tcpDone = $true
          }
        }
      }

      if ($pingDone -and $tcpDone) {
        $script:keepaliveOk = ($tcpOk -or $pingOk)
        if (-not $tcpOk) {
          if ($pingOk) {
            $script:keepaliveMode = 'ping'
            $script:keepalivePort = 0
          } else {
            $script:keepaliveMode = 'offline'
          }
        }
        $script:keepaliveLastAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
        $keepaliveInFlight = $false
      }
    }

    # Trigger periodic non-blocking keepalive (TCP + Ping fallback, zero paper used)
    if ($script:keepaliveIp -and -not $keepaliveInFlight) {
      $elapsed = ([DateTime]::Now - $lastKeepaliveStart).TotalSeconds
      if ($elapsed -ge $script:intervalSec) {
        $lastKeepaliveStart = [DateTime]::Now
        $keepaliveInFlight = $true
        $pingDone = $false
        $pingOk = $false
        $tcpDone = $false
        $tcpOk = $false

        try {
          $pingTask = $pinger.SendPingAsync($script:keepaliveIp, 1500)
        } catch {
          $pingTask = $null
          $pingDone = $true
        }

        $tcpPort = if ($discoveredPort -gt 0) { $discoveredPort } else { $probePorts[$probeIdx] }
        try {
          $tcpClient = New-Object System.Net.Sockets.TcpClient
          $tcpClient.NoDelay = $true
          $tcpStart = [DateTime]::Now
          $tcpIar = $tcpClient.BeginConnect($script:keepaliveIp, $tcpPort, $null, $null)
        } catch {
          if ($null -ne $tcpClient) { try { $tcpClient.Close() } catch {} }
          $tcpClient = $null
          $tcpIar = $null
          $tcpDone = $true
        }
      }
    }

    if (-not $signaled) {
      continue
    }

    $ctx = $listener.EndGetContext($asyncResult)
    $asyncResult = $listener.BeginGetContext($null, $null)

    $req = $ctx.Request
    $res = $ctx.Response
    $path = $req.Url.AbsolutePath

    if ($req.HttpMethod -eq 'OPTIONS') {
      $res.StatusCode = 204
      $res.Headers.Add('Access-Control-Allow-Origin', '*')
      $res.Headers.Add('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
      $res.Headers.Add('Access-Control-Allow-Headers', 'Content-Type, Authorization')
      $res.Headers.Add('Access-Control-Allow-Private-Network', 'true')
      $res.OutputStream.Close()
      continue
    }

    if ($req.HttpMethod -eq 'GET' -and ($path -eq '/health' -or $path -eq '/')) {
      $healthObj = [ordered]@{
        ok = $true
        service = 'cod8-feie-guard'
        mode = 'unified-guard'
        version = '2.2'
        port = $port
        local_print_supported = $true
        keepalive_enabled = [bool]($script:keepaliveIp)
        keepalive_ip = $script:keepaliveIp
        keepalive_interval = $script:intervalSec
        keepalive_ok = $script:keepaliveOk
        keepalive_mode = $script:keepaliveMode
        keepalive_port = $script:keepalivePort
        keepalive_last_at = $script:keepaliveLastAt
      }
      Send-JsonResponse $res 200 ($healthObj | ConvertTo-Json -Compress)
      continue
    }

    if ($req.HttpMethod -eq 'POST' -and $path -eq '/config') {
      $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
      $body = $reader.ReadToEnd()
      $reader.Close()
      try {
        $payload = $body | ConvertFrom-Json
        if ($null -ne $payload.keepalive_ip) {
          $newIp = ([string]$payload.keepalive_ip).Trim()
          if ($newIp -eq '') {
            $script:keepaliveIp = ''
            $script:keepaliveOk = $null
            $script:keepaliveLastAt = ''
          } elseif (Test-ValidIpv4 $newIp) {
            $script:keepaliveIp = $newIp
            $lastKeepaliveStart = [DateTime]::MinValue
            $discoveredPort = 0
          } else {
            Send-JsonResponse $res 400 '{"ok":false,"error":"Invalid IPv4 address"}'
            continue
          }
        }
        if ($null -ne $payload.interval_sec) {
          $iv = [int]$payload.interval_sec
          if ($iv -ge 10 -and $iv -le 300) { $script:intervalSec = $iv }
        }
        Save-GuardConfig
        $respObj = [ordered]@{
          ok = $true
          keepalive_enabled = [bool]($script:keepaliveIp)
          keepalive_ip = $script:keepaliveIp
          keepalive_interval = $script:intervalSec
        }
        Send-JsonResponse $res 200 ($respObj | ConvertTo-Json -Compress)
      } catch {
        Send-JsonResponse $res 400 '{"ok":false,"error":"Invalid JSON"}'
      }
      continue
    }

    if ($req.HttpMethod -eq 'GET' -and $path -eq '/printers') {
      try {
        Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue
        $plist = New-Object System.Collections.Generic.List[string]
        $statuses = [ordered]@{}
        $defPos58 = ''
        foreach ($pn in [System.Drawing.Printing.PrinterSettings]::InstalledPrinters) {
          $s = [string]$pn
          if ($s) {
            $plist.Add($s)
            if (-not $defPos58 -and $s -match '(?i)pos\s*58|58\s*mm|xp-?58|gp-?58') { $defPos58 = $s }
            $statuses[$s] = Get-LocalPrinterStatusInfo $s
          }
        }
        $pObj = [ordered]@{ ok = $true; printers = @($plist); default_pos58 = $defPos58; statuses = $statuses }
        Send-JsonResponse $res 200 ($pObj | ConvertTo-Json -Depth 4 -Compress)
      } catch {
        $errMsg = ($_.Exception.Message -replace '"', "'" -replace '[\r\n]+', ' ')
        Send-JsonResponse $res 500 ('{"ok":false,"error":"' + $errMsg + '"}')
      }
      continue
    }

    if ($req.HttpMethod -eq 'POST' -and $path -eq '/local-print') {
      $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
      $body = $reader.ReadToEnd()
      $reader.Close()
      try {
        $payload = $body | ConvertFrom-Json
        $reqPrinter = if ($null -ne $payload.printer_name) { ([string]$payload.printer_name).Trim() } else { '' }
        $rawContent = if ($null -ne $payload.raw_content) { [string]$payload.raw_content } else { '' }
        $times = if ($null -ne $payload.times) { [Math]::Max(1, [Math]::Min(3, [int]$payload.times)) } else { 1 }
        $paperW = if ($null -ne $payload.paper_width -and [int]$payload.paper_width -eq 80) { 80 } else { 58 }
        if (-not $rawContent.Trim()) {
          Send-JsonResponse $res 400 '{"ok":false,"error":"小票内容为空"}'
          continue
        }
        Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue
        $installed = @([System.Drawing.Printing.PrinterSettings]::InstalledPrinters | ForEach-Object { [string]$_ })
        $targetPrinter = ''
        if ($reqPrinter) {
          $exact = $installed | Where-Object { $_ -ieq $reqPrinter } | Select-Object -First 1
          if ($exact) { $targetPrinter = $exact }
          else {
            $partial = $installed | Where-Object { $_ -like "*$reqPrinter*" } | Select-Object -First 1
            if ($partial) { $targetPrinter = $partial }
          }
          if (-not $targetPrinter) {
            Send-JsonResponse $res 404 ('{"ok":false,"error":"未找到本机打印机：' + ($reqPrinter -replace '"', "'") + '"}')
            continue
          }
        } else {
          $targetPrinter = $installed | Where-Object { $_ -match '(?i)pos\s*58|58\s*mm|xp-?58|gp-?58' } | Select-Object -First 1
          if (-not $targetPrinter) {
            Send-JsonResponse $res 404 '{"ok":false,"error":"未检测到本机 POS58 打印机，请在设置中手动选择打印机"}'
            continue
          }
        }
        $printerSt = Get-LocalPrinterStatusInfo $targetPrinter
        if (-not $printerSt.ok) {
          $failObj = [ordered]@{
            ok = $false
            printer_name = $targetPrinter
            code = $printerSt.code
            status_text = $printerSt.status_text
            error = "本机打印机($targetPrinter)$($printerSt.status_text)，请检查纸卷与机盖"
          }
          Send-JsonResponse $res 200 ($failObj | ConvertTo-Json -Compress)
          continue
        }
        $norm = $rawContent -replace '(?i)<BR>', "`n" -replace "`r`n", "`n"
        $rawLines = @($norm -split "`n")
        $endIdx = $rawLines.Length - 1
        while ($endIdx -ge 0 -and -not $rawLines[$endIdx].Trim()) { $endIdx-- }
        $parsedLines = New-Object System.Collections.Generic.List[object]
        for ($li = 0; $li -le $endIdx; $li++) {
          $ln = [string]$rawLines[$li]
          $st = 'normal'
          $tx = $ln
          if ($ln -match '(?i)^<CB>([\s\S]*)</CB>$') { $st = 'cb'; $tx = $Matches[1] }
          elseif ($ln -match '(?i)^<B3>([\s\S]*)</B3>$') { $st = 'b3'; $tx = $Matches[1] }
          elseif ($ln -match '(?i)^<B2>([\s\S]*)</B2>$') { $st = 'b2'; $tx = $Matches[1] }
          elseif ($ln -match '(?i)^<B1>([\s\S]*)</B1>$') { $st = 'b1'; $tx = $Matches[1] }
          elseif ($ln -match '(?i)^<B>([\s\S]*)</B>$') { $st = 'b'; $tx = $Matches[1] }
          elseif ($ln -match '(?i)^<L3><BOLD>([\s\S]*)</BOLD></L3>$') { $st = 'l3b'; $tx = $Matches[1] }
          elseif ($ln -match '(?i)^<L3>([\s\S]*)</L3>$') { $st = 'l3'; $tx = $Matches[1] }
          elseif ($ln -match '(?i)^<L><BOLD>([\s\S]*)</BOLD></L>$') { $st = 'lb'; $tx = $Matches[1] }
          elseif ($ln -match '(?i)^<L>([\s\S]*)</L>$') { $st = 'l'; $tx = $Matches[1] }
          elseif ($ln -match '(?i)^<W><BOLD>([\s\S]*)</BOLD></W>$') { $st = 'wb'; $tx = $Matches[1] }
          elseif ($ln -match '(?i)^<W>([\s\S]*)</W>$') { $st = 'w'; $tx = $Matches[1] }
          elseif ($ln -match '(?i)^<C>([\s\S]*)</C>$') { $st = 'c'; $tx = $Matches[1] }
          elseif ($ln -match '(?i)^<BOLD>([\s\S]*)</BOLD>$') { $st = 'bold'; $tx = $Matches[1] }
          elseif ($ln -match '(?i)^<RIGHT>([\s\S]*)</RIGHT>$') { $st = 'right'; $tx = $Matches[1] }
          $tx = $tx -replace '(?i)</?(?:CB|B|B1|B2|B3|C|BOLD|L|L3|W|RIGHT|BR)>', ''
          $parsedLines.Add([pscustomobject]@{ style = $st; text = $tx })
        }
        $rawOk = $false
        if ('Cod8RawPrinter' -as [type]) {
          try {
            $escBytes = Build-EscPosReceiptBytes $parsedLines $times
            $rawErr = 0
            $rawOk = [Cod8RawPrinter]::SendBytes($targetPrinter, $escBytes, [ref]$rawErr)
          } catch { $rawOk = $false }
        }
        if ($rawOk) {
          $okObj = [ordered]@{ ok = $true; printer_name = $targetPrinter; times = $times; via = 'local_pos58_raw' }
          Send-JsonResponse $res 200 ($okObj | ConvertTo-Json -Compress)
          continue
        }
        if (-not $script:defaultFontName) {
          $script:defaultFontName = 'NSimSun'
          $famNames = @([System.Drawing.FontFamily]::Families | ForEach-Object { $_.Name })
          if ($famNames -notcontains 'NSimSun') {
            if ($famNames -contains 'SimSun') { $script:defaultFontName = 'SimSun' }
            else { $script:defaultFontName = 'Microsoft YaHei' }
          }
        }
        $fontName = $script:defaultFontName
        $fontNormal = New-Object System.Drawing.Font($fontName, 8.5, [System.Drawing.FontStyle]::Regular)
        $fontBold = New-Object System.Drawing.Font($fontName, 8.5, [System.Drawing.FontStyle]::Bold)
        $fontTall = New-Object System.Drawing.Font($fontName, 10.5, [System.Drawing.FontStyle]::Regular)
        $fontTallBold = New-Object System.Drawing.Font($fontName, 10.5, [System.Drawing.FontStyle]::Bold)
        $fontTall3 = New-Object System.Drawing.Font($fontName, 11.5, [System.Drawing.FontStyle]::Regular)
        $fontTall3Bold = New-Object System.Drawing.Font($fontName, 11.5, [System.Drawing.FontStyle]::Bold)
        $fontWide = New-Object System.Drawing.Font($fontName, 11.5, [System.Drawing.FontStyle]::Regular)
        $fontWideBold = New-Object System.Drawing.Font($fontName, 11.5, [System.Drawing.FontStyle]::Bold)
        $fontBigReg = New-Object System.Drawing.Font($fontName, 12.5, [System.Drawing.FontStyle]::Regular)
        $fontBig = New-Object System.Drawing.Font($fontName, 12.5, [System.Drawing.FontStyle]::Bold)
        $fontBigTall = New-Object System.Drawing.Font($fontName, 14.0, [System.Drawing.FontStyle]::Bold)
        $fontXLarge = New-Object System.Drawing.Font($fontName, 16.0, [System.Drawing.FontStyle]::Bold)
        $sfLeft = New-Object System.Drawing.StringFormat
        $sfLeft.Alignment = [System.Drawing.StringAlignment]::Near
        $sfCenter = New-Object System.Drawing.StringFormat
        $sfCenter.Alignment = [System.Drawing.StringAlignment]::Center
        $sfRight = New-Object System.Drawing.StringFormat
        $sfRight.Alignment = [System.Drawing.StringAlignment]::Far
        try {
          for ($cp = 1; $cp -le $times; $cp++) {
            $doc = New-Object System.Drawing.Printing.PrintDocument
            $doc.PrinterSettings.PrinterName = $targetPrinter
            $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
            $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(2, 2, 4, 4)
            $state = [pscustomobject]@{ idx = 0; lines = $parsedLines; paperW = $paperW; fn = $fontNormal; fb = $fontBold; ftall = $fontTall; ftallb = $fontTallBold; ftall3 = $fontTall3; ftall3b = $fontTall3Bold; fwide = $fontWide; fwideb = $fontWideBold; fbreg = $fontBigReg; fbig = $fontBig; fbig2 = $fontBigTall; fxbig = $fontXLarge; sfl = $sfLeft; sfc = $sfCenter; sfr = $sfRight }
            $handler = [System.Drawing.Printing.PrintPageEventHandler]{
              param($sender, $e)
              $g = $e.Graphics
              $availW = [float]$e.PageSettings.PrintableArea.Width
              if ($availW -le 20 -or $availW -gt 400) {
                $availW = if ($state.paperW -eq 80) { 284.0 } else { 188.0 }
              }
              $maxH = [float]$e.PageSettings.PrintableArea.Height
              if ($maxH -le 50) { $maxH = 1100.0 }
              $y = [float]2.0
              while ($state.idx -lt $state.lines.Count) {
                $item = $state.lines[$state.idx]
                $f = $state.fn
                $sf = $state.sfl
                if ($item.style -eq 'cb') { $f = $state.fbig; $sf = $state.sfc }
                elseif ($item.style -eq 'b3') { $f = $state.fxbig; $sf = $state.sfl }
                elseif ($item.style -eq 'b2') { $f = $state.fbig2; $sf = $state.sfl }
                elseif ($item.style -eq 'b1') { $f = $state.fbreg; $sf = $state.sfl }
                elseif ($item.style -eq 'b') { $f = $state.fbig; $sf = $state.sfl }
                elseif ($item.style -eq 'l3b') { $f = $state.ftall3b; $sf = $state.sfl }
                elseif ($item.style -eq 'l3') { $f = $state.ftall3; $sf = $state.sfl }
                elseif ($item.style -eq 'lb') { $f = $state.ftallb; $sf = $state.sfl }
                elseif ($item.style -eq 'l') { $f = $state.ftall; $sf = $state.sfl }
                elseif ($item.style -eq 'wb') { $f = $state.fwideb; $sf = $state.sfl }
                elseif ($item.style -eq 'w') { $f = $state.fwide; $sf = $state.sfl }
                elseif ($item.style -eq 'c') { $f = $state.fn; $sf = $state.sfc }
                elseif ($item.style -eq 'bold') { $f = $state.fb; $sf = $state.sfl }
                elseif ($item.style -eq 'right') { $f = $state.fn; $sf = $state.sfr }
                $drawText = if ($item.text) { $item.text } else { ' ' }
                $sz = $g.MeasureString($drawText, $f, [int][Math]::Floor($availW), $sf)
                $h = [Math]::Max([float]$f.GetHeight($g), [float]$sz.Height) + 1.5
                if (($y + $h) -gt ($maxH - 4) -and $y -gt 10) {
                  $e.HasMorePages = $true
                  return
                }
                $rect = New-Object System.Drawing.RectangleF([float]0.0, [float]$y, [float]$availW, [float]($h + 2.0))
                $g.DrawString($drawText, $f, [System.Drawing.Brushes]::Black, $rect, $sf)
                $y += $h
                $state.idx++
              }
              $e.HasMorePages = $false
            }
            $doc.add_PrintPage($handler)
            try { $doc.Print() } finally { $doc.Dispose() }
          }
        } finally {
          $fontNormal.Dispose(); $fontBold.Dispose(); $fontTall.Dispose(); $fontTallBold.Dispose(); $fontTall3.Dispose(); $fontTall3Bold.Dispose(); $fontWide.Dispose(); $fontWideBold.Dispose(); $fontBigReg.Dispose(); $fontBig.Dispose(); $fontBigTall.Dispose(); $fontXLarge.Dispose()
          $sfLeft.Dispose(); $sfCenter.Dispose(); $sfRight.Dispose()
        }
        $okObj = [ordered]@{ ok = $true; printer_name = $targetPrinter; times = $times; via = 'local_pos58' }
        Send-JsonResponse $res 200 ($okObj | ConvertTo-Json -Compress)
      } catch {
        $errMsg = ($_.Exception.Message -replace '"', "'" -replace '[\r\n]+', ' ')
        Send-JsonResponse $res 500 ('{"ok":false,"error":"本机打印失败：' + $errMsg + '"}')
      }
      continue
    }

    if ($req.HttpMethod -eq 'POST' -and $path -eq '/feie') {
      $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
      $body = $reader.ReadToEnd()
      $reader.Close()
      $forwarded = $false
      $errs = New-Object System.Collections.Generic.List[string]
      foreach ($ep in $endpoints) {
        $sw = [System.Diagnostics.Stopwatch]::StartNew()
        try {
          $webReq = [System.Net.HttpWebRequest]::Create($ep)
          $webReq.Method = 'POST'
          $webReq.ContentType = 'application/x-www-form-urlencoded; charset=UTF-8'
          $webReq.Timeout = 10000
          $webReq.ReadWriteTimeout = 10000
          $postBytes = [System.Text.Encoding]::UTF8.GetBytes($body)
          $webReq.ContentLength = $postBytes.Length
          $reqStream = $webReq.GetRequestStream()
          $reqStream.Write($postBytes, 0, $postBytes.Length)
          $reqStream.Close()
          $webRes = $webReq.GetResponse()
          $resReader = New-Object System.IO.StreamReader($webRes.GetResponseStream(), [System.Text.Encoding]::UTF8)
          $respText = $resReader.ReadToEnd()
          $resReader.Close()
          $webRes.Close()
          $sw.Stop()
          Send-JsonResponse $res 200 $respText
          $forwarded = $true
          break
        } catch {
          $sw.Stop()
          $msg = $_.Exception.Message
          $errs.Add("$ep ($($sw.ElapsedMilliseconds)ms): $msg")
        }
      }
      if (-not $forwarded) {
        $errDetail = ($errs -join '; ') -replace '"', "'" -replace '[\r\n]+', ' '
        Send-JsonResponse $res 502 ('{"ret":-1,"msg":"Local guard failed to reach Feie Cloud: ' + $errDetail + '"}')
      }
      continue
    }

    Send-JsonResponse $res 404 '{"ok":false,"error":"Not Found"}'
  } catch {
    if (-not $listener.IsListening) { break }
    try {
      if ($null -eq $asyncResult -or $asyncResult.IsCompleted) {
        $asyncResult = $listener.BeginGetContext($null, $null)
      }
    } catch { break }
  }
}
'@
[System.IO.File]::WriteAllText($guardPsPath, $daemonCode, (New-Object System.Text.UTF8Encoding($true)))

# 4. Write silent VBS launcher & register Windows Startup
Write-Host '[3/5] 正在配置无黑框后台启动与开机自启...' -ForegroundColor Gray
$vbsCode = @"
Set WshShell = CreateObject("WScript.Shell")
psPath = WshShell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\COD8FeiePrintGuard\cod8-feie-guard.ps1"
WshShell.Run "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & psPath & """", 0, False
"@
[System.IO.File]::WriteAllText($vbsPath, $vbsCode, [System.Text.Encoding]::ASCII)
Copy-Item -LiteralPath $vbsPath -Destination $startupVbsPath -Force

# 5. Start silently & verify health
Write-Host '[4/5] 正在后台静默启动打印守护...' -ForegroundColor Gray
Start-Process -FilePath 'wscript.exe' -ArgumentList @('//B', '//Nologo', "`"$vbsPath`"") -WindowStyle Hidden

Write-Host '[5/5] 正在校验服务状态 (127.0.0.1:19199)...' -ForegroundColor Gray
$health = $null
for ($i = 0; $i -lt 25; $i++) {
  Start-Sleep -Milliseconds 350
  try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:$port/health" -Method Get -TimeoutSec 2
    if ($health -and $health.ok) { break }
  } catch {}
}

Write-Host ''
if ($health -and $health.ok) {
  Write-Host '============================================================' -ForegroundColor Green
  Write-Host '  安装成功！COD8 收银打印守护已在后台静默运行' -ForegroundColor Green
  Write-Host '============================================================' -ForegroundColor Green
  Write-Host "  1. 打印加速通道：已就绪（http://127.0.0.1:$port，约 2~3 秒极速出票）"
  if ($health.keepalive_ip) {
    Write-Host "  2. 打印机防掉网：已开启（每 $($health.keepalive_interval) 秒 TCP+Ping 静默心跳 $($health.keepalive_ip)，不走纸）"
  } else {
    Write-Host '  2. 打印机防掉网：待配置 IP（在 POS/后台保存打印机 IP 后自动生效，无需重装）' -ForegroundColor Yellow
  }
  Write-Host "  3. 开机自动启动：已自动写入启动项（$startupVbsPath）"
  Write-Host '  4. 日常使用方式：以后开机完全无黑框，店员只需直接打开 POS 网页即可！' -ForegroundColor Cyan
} else {
  Write-Host '[警告] 后台守护未能在 5 秒内响应 127.0.0.1:19199，请检查安全软件是否拦截 wscript/powershell。' -ForegroundColor Red
  exit 1
}
