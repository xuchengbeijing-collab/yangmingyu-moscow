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
        version = '2.1'
        port = $port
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
[System.IO.File]::WriteAllText($guardPsPath, $daemonCode, (New-Object System.Text.UTF8Encoding($false)))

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
for ($i = 0; $i -lt 15; $i++) {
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
