// 飞鹅云打印机 Wi-Fi 联网设置共用模块（POS 端 & Admin 后台共用）
// 说明：仅保存非敏感配网辅助信息（门店 2.4G Wi-Fi 名称、配网网关地址），绝不在云端或代码中存储 Wi-Fi 密码。
(function (global) {
  "use strict";

  const STORAGE_KEY = "ymg_feie_wifi_prefs_v1";
  const STARTUP_FOLDER_CMD = "shell:startup";
  const LOCAL_BRIDGE_PORT = 19199;
  const LOCAL_BRIDGE_ORIGIN = `http://127.0.0.1:${LOCAL_BRIDGE_PORT}`;

  let _bridgeHealthCache = {
    checkedAt: 0,
    online: false,
    version: "",
    mode: "",
    keepalive_enabled: false,
    keepalive_ip: "",
    keepalive_ok: null,
    keepalive_last_at: "",
    local_print_supported: false
  };

  const DEFAULT_PREFS = Object.freeze({
    wifi_ssid: "",
    ap_gateway: "http://10.10.100.254",
    static_ip: "",
    hotspot_prefix: "Printer_"
  });

  const GATEWAY_PRESETS = Object.freeze([
    { label: "10.10.100.254（飞鹅标准）", url: "http://10.10.100.254" },
    { label: "192.168.4.1（部分新款）", url: "http://192.168.4.1" }
  ]);

  function normalizeGatewayUrl(raw) {
    let val = String(raw || "").trim();
    if (!val) return DEFAULT_PREFS.ap_gateway;
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(val)) {
      val = "http://" + val;
    }
    try {
      const u = new URL(val);
      if (u.protocol !== "http:" && u.protocol !== "https:") {
        return DEFAULT_PREFS.ap_gateway;
      }
      return u.origin + (u.pathname && u.pathname !== "/" ? u.pathname : "");
    } catch (e) {
      return DEFAULT_PREFS.ap_gateway;
    }
  }

  function normalizeStaticIp(raw) {
    const val = String(raw || "").trim();
    if (!val) return "";
    const parts = val.split(".");
    if (parts.length !== 4) return "";
    const nums = [];
    for (let i = 0; i < 4; i++) {
      if (!/^\d{1,3}$/.test(parts[i])) return "";
      const n = Number(parts[i]);
      if (!Number.isInteger(n) || n < 0 || n > 255) return "";
      nums.push(String(n));
    }
    return nums.join(".");
  }

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_PREFS };
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return { ...DEFAULT_PREFS };
      return {
        wifi_ssid: String(parsed.wifi_ssid || "").trim(),
        ap_gateway: normalizeGatewayUrl(parsed.ap_gateway || DEFAULT_PREFS.ap_gateway),
        static_ip: normalizeStaticIp(parsed.static_ip || ""),
        hotspot_prefix: String(parsed.hotspot_prefix || DEFAULT_PREFS.hotspot_prefix).trim() || DEFAULT_PREFS.hotspot_prefix
      };
    } catch (e) {
      return { ...DEFAULT_PREFS };
    }
  }

  function savePrefs(partial) {
    const cur = loadPrefs();
    const next = {
      wifi_ssid: partial && partial.wifi_ssid !== undefined ? String(partial.wifi_ssid || "").trim() : cur.wifi_ssid,
      ap_gateway: partial && partial.ap_gateway !== undefined ? normalizeGatewayUrl(partial.ap_gateway) : cur.ap_gateway,
      static_ip: partial && partial.static_ip !== undefined ? normalizeStaticIp(partial.static_ip) : cur.static_ip,
      hotspot_prefix: partial && partial.hotspot_prefix !== undefined
        ? (String(partial.hotspot_prefix || "").trim() || DEFAULT_PREFS.hotspot_prefix)
        : cur.hotspot_prefix
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch (e) {}
    return next;
  }

  function applySettingsRows(rows) {
    if (!Array.isArray(rows)) return loadPrefs();
    const patch = {};
    let touched = false;
    rows.forEach((r) => {
      if (!r || !r.key) return;
      if (r.key === "feie_wifi_ssid") {
        patch.wifi_ssid = String(r.value || "").trim();
        touched = true;
      } else if (r.key === "feie_ap_gateway" && String(r.value || "").trim()) {
        patch.ap_gateway = String(r.value || "").trim();
        touched = true;
      } else if (r.key === "feie_static_ip") {
        patch.static_ip = normalizeStaticIp(r.value || "");
        touched = true;
      }
    });
    return touched ? savePrefs(patch) : loadPrefs();
  }

  function openGateway(rawUrl) {
    const url = normalizeGatewayUrl(rawUrl || loadPrefs().ap_gateway);
    const win = global.open(url, "_blank", "noopener");
    return {
      ok: Boolean(win),
      url
    };
  }

  async function copyText(text) {
    const val = String(text || "");
    if (!val) return false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(val);
        return true;
      }
    } catch (e) {}
    try {
      const ta = document.createElement("textarea");
      ta.value = val;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return Boolean(ok);
    } catch (e) {
      return false;
    }
  }

  function parseStatus(statusText) {
    const text = String(statusText || "").trim();
    const lower = text.toLowerCase();
    if (!text) return { state: "unknown", ok: true, status_text: "未知状态" };
    if (text.includes("离线") || text.includes("不在线") || lower.includes("offline")) {
      return { state: "offline", ok: false, status_text: text };
    }
    if (
      text.includes("不正常") ||
      text.includes("缺纸") ||
      text.includes("开盖") ||
      text.includes("异常") ||
      text.includes("错误") ||
      text.includes("故障")
    ) {
      return { state: "abnormal", ok: false, status_text: text };
    }
    if (text.includes("在线") || text.includes("正常")) {
      return { state: "online", ok: true, status_text: text };
    }
    return { state: "unknown", ok: true, status_text: text };
  }

  function buildUnifiedPrintGuardInstallerBat(rawIp = "", intervalSec = 45) {
    const ip = normalizeStaticIp(rawIp || loadPrefs().static_ip || "");
    const sec = Math.max(15, Math.min(300, Math.floor(Number(intervalSec) || 45)));
    const lines = [
      "@echo off",
      "chcp 65001 >nul",
      "title COD8 Feie Print Guard Installer",
      `set "COD8_DEFAULT_IP=${ip}"`,
      `set "COD8_INTERVAL_SEC=${sec}"`,
      "powershell -NoProfile -ExecutionPolicy Bypass -Command \"$m = '###COD8_' + 'GUARD_INSTALLER###'; $raw = Get-Content -LiteralPath '%~f0' -Raw -Encoding UTF8; $parts = $raw -split $m, 2; if ($parts.Length -lt 2) { Write-Host 'Installer script parse error'; exit 1 }; Invoke-Expression $parts[1]\"",
      "echo.",
      "pause",
      "exit /b",
      "###COD8_GUARD_INSTALLER###",
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      "$ErrorActionPreference = 'Stop'",
      "$defaultIp = [string]$env:COD8_DEFAULT_IP",
      "if ($defaultIp) { $defaultIp = $defaultIp.Trim() }",
      "$intervalSec = 45",
      "if ($env:COD8_INTERVAL_SEC -match '^\\d+$') { $intervalSec = [Math]::Max(15, [Math]::Min(300, [int]$env:COD8_INTERVAL_SEC)) }",
      `$port = ${LOCAL_BRIDGE_PORT}`,
      "Write-Host '============================================================' -ForegroundColor Cyan",
      "Write-Host '  COD8 收银打印守护（极速出票 + 防掉网合二为一）一键安装' -ForegroundColor Green",
      "Write-Host '============================================================' -ForegroundColor Cyan",
      "Write-Host '[1/5] 正在清理旧版打印桥接与保活进程...' -ForegroundColor Gray",
      "try {",
      "  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {",
      "    $_.ProcessId -ne $PID -and $_.CommandLine -and (",
      "      $_.CommandLine -like '*cod8-feie-guard.ps1*' -or",
      "      $_.CommandLine -like '*COD8_PS_BRIDGE*' -or",
      "      $_.CommandLine -like '*feie-local-print-bridge*' -or",
      "      $_.CommandLine -like '*feie-printer-keepalive*'",
      "    )",
      "  } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {} }",
      "} catch {}",
      "try {",
      "  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | ForEach-Object {",
      "    if ($_.OwningProcess -and $_.OwningProcess -ne $PID) { try { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue } catch {} }",
      "  }",
      "} catch {}",
      "Start-Sleep -Milliseconds 300",
      "$installDir = Join-Path $env:LOCALAPPDATA 'COD8FeiePrintGuard'",
      "if (-not (Test-Path -LiteralPath $installDir)) { New-Item -ItemType Directory -Path $installDir -Force | Out-Null }",
      "$guardPsPath = Join-Path $installDir 'cod8-feie-guard.ps1'",
      "$configPath = Join-Path $installDir 'config.json'",
      "$vbsPath = Join-Path $installDir 'start-silent.vbs'",
      "$startupDir = [Environment]::GetFolderPath('Startup')",
      "$startupVbsPath = Join-Path $startupDir 'COD8-FeiePrintGuard.vbs'",
      "$effectiveIp = $defaultIp",
      "if ((-not $effectiveIp) -and (Test-Path -LiteralPath $configPath)) {",
      "  try {",
      "    $oldCfg = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json",
      "    if ($oldCfg -and $oldCfg.keepalive_ip) { $effectiveIp = [string]$oldCfg.keepalive_ip }",
      "  } catch {}",
      "}",
      "$cfgObj = [ordered]@{ keepalive_ip = $effectiveIp; interval_sec = $intervalSec; port = $port; updated_at = (Get-Date).ToString('o') }",
      "[System.IO.File]::WriteAllText($configPath, ($cfgObj | ConvertTo-Json -Depth 3), (New-Object System.Text.UTF8Encoding($false)))",
      "Write-Host '[2/5] 正在写入后台静默守护程序...' -ForegroundColor Gray",
      "$daemonCode = @'",
      "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12",
      "$ErrorActionPreference = 'Continue'",
      "$installDir = Join-Path $env:LOCALAPPDATA 'COD8FeiePrintGuard'",
      "$configPath = Join-Path $installDir 'config.json'",
      `$port = ${LOCAL_BRIDGE_PORT}`,
      "$prefix = \"http://127.0.0.1:$port/\"",
      "$script:keepaliveIp = ''",
      "$script:intervalSec = 45",
      "$script:keepaliveOk = $null",
      "$script:keepaliveLastAt = ''",
      "function Test-ValidIpv4([string]$ip) {",
      "  if (-not $ip) { return $false }",
      "  $v = $ip.Trim()",
      "  if ($v -notmatch '^(\\d{1,3}\\.){3}\\d{1,3}$') { return $false }",
      "  foreach ($part in $v.Split('.')) { $n = [int]$part; if ($n -lt 0 -or $n -gt 255) { return $false } }",
      "  return $true",
      "}",
      "function Load-GuardConfig {",
      "  if (Test-Path -LiteralPath $configPath) {",
      "    try {",
      "      $cfg = (Get-Content -LiteralPath $configPath -Raw -Encoding UTF8) | ConvertFrom-Json",
      "      if ($cfg) {",
      "        $ip = [string]$cfg.keepalive_ip",
      "        if (Test-ValidIpv4 $ip) { $script:keepaliveIp = $ip.Trim() } else { $script:keepaliveIp = '' }",
      "        if ($cfg.interval_sec) { $iv = [int]$cfg.interval_sec; if ($iv -ge 15 -and $iv -le 300) { $script:intervalSec = $iv } }",
      "      }",
      "    } catch {}",
      "  }",
      "}",
      "function Save-GuardConfig {",
      "  try {",
      "    if (-not (Test-Path -LiteralPath $installDir)) { New-Item -ItemType Directory -Path $installDir -Force | Out-Null }",
      "    $obj = [ordered]@{ keepalive_ip = $script:keepaliveIp; interval_sec = $script:intervalSec; port = $port; updated_at = (Get-Date).ToString('o') }",
      "    [System.IO.File]::WriteAllText($configPath, ($obj | ConvertTo-Json -Depth 3), (New-Object System.Text.UTF8Encoding($false)))",
      "  } catch {}",
      "}",
      "Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue",
      "if (-not ('Cod8RawPrinter' -as [type])) {",
      "  try {",
      "    Add-Type -TypeDefinition @\"",
      "using System;",
      "using System.Runtime.InteropServices;",
      "public class Cod8RawPrinter {",
      "  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]",
      "  public struct DOCINFOW {",
      "    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;",
      "    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;",
      "    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;",
      "  }",
      "  [DllImport(\"winspool.drv\", EntryPoint = \"OpenPrinterW\", SetLastError = true, CharSet = CharSet.Unicode)]",
      "  public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);",
      "  [DllImport(\"winspool.drv\", SetLastError = true)]",
      "  public static extern bool ClosePrinter(IntPtr hPrinter);",
      "  [DllImport(\"winspool.drv\", EntryPoint = \"StartDocPrinterW\", SetLastError = true, CharSet = CharSet.Unicode)]",
      "  public static extern int StartDocPrinter(IntPtr hPrinter, int level, ref DOCINFOW di);",
      "  [DllImport(\"winspool.drv\", SetLastError = true)]",
      "  public static extern bool EndDocPrinter(IntPtr hPrinter);",
      "  [DllImport(\"winspool.drv\", SetLastError = true)]",
      "  public static extern bool StartPagePrinter(IntPtr hPrinter);",
      "  [DllImport(\"winspool.drv\", SetLastError = true)]",
      "  public static extern bool EndPagePrinter(IntPtr hPrinter);",
      "  [DllImport(\"winspool.drv\", SetLastError = true)]",
      "  public static extern bool WritePrinter(IntPtr hPrinter, byte[] pBytes, int dwCount, out int dwWritten);",
      "  public static bool SendBytes(string printerName, byte[] bytes, out int errCode) {",
      "    errCode = 0;",
      "    IntPtr hPrinter;",
      "    if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) { errCode = Marshal.GetLastWin32Error(); return false; }",
      "    try {",
      "      DOCINFOW di = new DOCINFOW { pDocName = \"COD8-POS58\", pDataType = \"RAW\" };",
      "      if (StartDocPrinter(hPrinter, 1, ref di) == 0) { errCode = Marshal.GetLastWin32Error(); return false; }",
      "      try {",
      "        if (!StartPagePrinter(hPrinter)) { errCode = Marshal.GetLastWin32Error(); return false; }",
      "        try {",
      "          int written = 0;",
      "          if (!WritePrinter(hPrinter, bytes, bytes.Length, out written)) { errCode = Marshal.GetLastWin32Error(); return false; }",
      "          return written == bytes.Length;",
      "        } finally { EndPagePrinter(hPrinter); }",
      "      } finally { EndDocPrinter(hPrinter); }",
      "    } finally { ClosePrinter(hPrinter); }",
      "  }",
      "}",
      "\"@ -ErrorAction SilentlyContinue",
      "  } catch {}",
      "}",
      "function Get-LocalPrinterStatusInfo([string]$printerName) {",
      "  $resObj = [ordered]@{ state = 'online'; ok = $true; code = ''; status_text = '正常' }",
      "  if (-not $printerName) { return $resObj }",
      "  try {",
      "    Add-Type -AssemblyName System.Printing -ErrorAction SilentlyContinue",
      "    if ('System.Printing.LocalPrintServer' -as [type]) {",
      "      $srv = New-Object System.Printing.LocalPrintServer",
      "      $q = $srv.GetPrintQueue($printerName)",
      "      if ($q) {",
      "        $q.Refresh()",
      "        if ($q.IsOutOfPaper) { return [ordered]@{ state = 'abnormal'; ok = $false; code = 'PRINTER_OUT_OF_PAPER'; status_text = '缺纸' } }",
      "        if ($q.IsDoorOpened) { return [ordered]@{ state = 'abnormal'; ok = $false; code = 'PRINTER_ABNORMAL'; status_text = '纸仓未合盖' } }",
      "        if ($q.IsPaperJammed) { return [ordered]@{ state = 'abnormal'; ok = $false; code = 'PRINTER_ABNORMAL'; status_text = '卡纸' } }",
      "        if ($q.IsOffline) { return [ordered]@{ state = 'offline'; ok = $false; code = 'PRINTER_OFFLINE'; status_text = '打印机脱机' } }",
      "        if ($q.IsInError) { return [ordered]@{ state = 'abnormal'; ok = $false; code = 'PRINTER_ABNORMAL'; status_text = '打印机状态异常' } }",
      "      }",
      "    }",
      "  } catch {}",
      "  try {",
      "    $escName = $printerName.Replace(\"'\", \"''\")",
      "    $wp = Get-CimInstance Win32_Printer -Filter \"Name='$escName'\" -ErrorAction SilentlyContinue | Select-Object -First 1",
      "    if ($wp) {",
      "      if ($wp.DetectedErrorState -eq 4 -or $wp.ExtendedDetectedErrorState -eq 4 -or $wp.PrinterStatus -eq 7) { return [ordered]@{ state = 'abnormal'; ok = $false; code = 'PRINTER_OUT_OF_PAPER'; status_text = '缺纸' } }",
      "      if ($wp.DetectedErrorState -eq 7 -or $wp.ExtendedDetectedErrorState -eq 7) { return [ordered]@{ state = 'abnormal'; ok = $false; code = 'PRINTER_ABNORMAL'; status_text = '纸仓未合盖' } }",
      "      if ($wp.DetectedErrorState -eq 3 -or $wp.ExtendedDetectedErrorState -eq 3) { return [ordered]@{ state = 'abnormal'; ok = $false; code = 'PRINTER_ABNORMAL'; status_text = '卡纸' } }",
      "      if ($wp.WorkOffline -or $wp.PrinterStatus -eq 6) { return [ordered]@{ state = 'offline'; ok = $false; code = 'PRINTER_OFFLINE'; status_text = '打印机脱机' } }",
      "      if ($wp.DetectedErrorState -in @(1, 2, 5, 6, 8, 9, 10, 11) -or $wp.PrinterStatus -eq 1) { return [ordered]@{ state = 'abnormal'; ok = $false; code = 'PRINTER_ABNORMAL'; status_text = '打印机状态异常' } }",
      "    }",
      "  } catch {}",
      "  return $resObj",
      "}",
      "function Build-EscPosReceiptBytes($parsedLines, [int]$times) {",
      "  try { $enc = [System.Text.Encoding]::GetEncoding(936) } catch { $enc = [System.Text.Encoding]::UTF8 }",
      "  $ms = New-Object System.IO.MemoryStream",
      "  for ($cp = 1; $cp -le $times; $cp++) {",
      "    $ms.Write([byte[]](0x1B, 0x40), 0, 2)",
      "    $ms.Write([byte[]](0x1C, 0x26), 0, 2)",
      "    foreach ($item in $parsedLines) {",
      "      $st = $item.style; $align = [byte]0; $bold = [byte]0; $size = [byte]0",
      "      if ($st -eq 'cb') { $align = 1; $bold = 1; $size = 0x11 }",
      "      elseif ($st -eq 'b3') { $align = 0; $bold = 1; $size = 0x22 }",
      "      elseif ($st -eq 'b2') { $align = 0; $bold = 1; $size = 0x12 }",
      "      elseif ($st -eq 'b1') { $align = 0; $bold = 0; $size = 0x11 }",
      "      elseif ($st -eq 'b') { $align = 0; $bold = 1; $size = 0x11 }",
      "      elseif ($st -eq 'l3b') { $align = 0; $bold = 1; $size = 0x02 }",
      "      elseif ($st -eq 'l3') { $align = 0; $bold = 0; $size = 0x02 }",
      "      elseif ($st -eq 'lb') { $align = 0; $bold = 1; $size = 0x01 }",
      "      elseif ($st -eq 'l') { $align = 0; $bold = 0; $size = 0x01 }",
      "      elseif ($st -eq 'wb') { $align = 0; $bold = 1; $size = 0x10 }",
      "      elseif ($st -eq 'w') { $align = 0; $bold = 0; $size = 0x10 }",
      "      elseif ($st -eq 'c') { $align = 1 }",
      "      elseif ($st -eq 'bold') { $bold = 1 }",
      "      elseif ($st -eq 'right') { $align = 2 }",
      "      $ms.Write([byte[]](0x1B, 0x61, $align), 0, 3)",
      "      $ms.Write([byte[]](0x1B, 0x45, $bold), 0, 3)",
      "      $ms.Write([byte[]](0x1D, 0x21, $size), 0, 3)",
      "      $tx = ([string]$item.text) -replace '₽', 'RUB' -replace 'Ё', 'Е' -replace 'ё', 'е'",
      "      $b = $enc.GetBytes($tx + \"`n\")",
      "      if ($b.Length -gt 0) { $ms.Write($b, 0, $b.Length) }",
      "    }",
      "    $ms.Write([byte[]](0x1D, 0x21, 0x00, 0x1B, 0x45, 0x00, 0x1B, 0x61, 0x00), 0, 9)",
      "    $feed = $enc.GetBytes(\"`n`n`n`n\"); $ms.Write($feed, 0, $feed.Length)",
      "    $ms.Write([byte[]](0x1D, 0x56, 0x42, 0x00), 0, 4)",
      "  }",
      "  return $ms.ToArray()",
      "}",
      "function Send-JsonResponse($res, [int]$statusCode, [string]$jsonText) {",
      "  try {",
      "    $res.StatusCode = $statusCode",
      "    $res.ContentType = 'application/json; charset=utf-8'",
      "    $res.Headers.Add('Access-Control-Allow-Origin', '*')",
      "    $res.Headers.Add('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')",
      "    $res.Headers.Add('Access-Control-Allow-Headers', 'Content-Type, Authorization')",
      "    $res.Headers.Add('Access-Control-Allow-Private-Network', 'true')",
      "    $res.Headers.Add('Cache-Control', 'no-store')",
      "    $bytes = [System.Text.Encoding]::UTF8.GetBytes($jsonText)",
      "    $res.ContentLength64 = $bytes.Length",
      "    $res.OutputStream.Write($bytes, 0, $bytes.Length)",
      "    $res.OutputStream.Close()",
      "  } catch {}",
      "}",
      "Load-GuardConfig",
      "$listener = New-Object System.Net.HttpListener",
      "$listener.Prefixes.Add($prefix)",
      "try { $listener.Start() } catch { exit 1 }",
      "$endpoints = @('https://api.feieyun.cn/Api/Open/', 'http://api.feieyun.cn/Api/Open/')",
      "$pinger = New-Object System.Net.NetworkInformation.Ping",
      "$pingTask = $null",
      "$lastPingStart = [DateTime]::MinValue",
      "$asyncResult = $listener.BeginGetContext($null, $null)",
      "while ($listener.IsListening) {",
      "  try {",
      "    $signaled = $asyncResult.AsyncWaitHandle.WaitOne(1000)",
      "    if ($null -ne $pingTask -and $pingTask.IsCompleted) {",
      "      try {",
      "        if (-not $pingTask.IsFaulted -and -not $pingTask.IsCanceled -and $null -ne $pingTask.Result) {",
      "          $script:keepaliveOk = ($pingTask.Result.Status -eq [System.Net.NetworkInformation.IPStatus]::Success)",
      "        } else { $script:keepaliveOk = $false }",
      "      } catch { $script:keepaliveOk = $false }",
      "      $script:keepaliveLastAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')",
      "      $pingTask = $null",
      "    }",
      "    if ($script:keepaliveIp -and $null -eq $pingTask) {",
      "      if (([DateTime]::Now - $lastPingStart).TotalSeconds -ge $script:intervalSec) {",
      "        $lastPingStart = [DateTime]::Now",
      "        try { $pingTask = $pinger.SendPingAsync($script:keepaliveIp, 1500) } catch { $pingTask = $null }",
      "      }",
      "    }",
      "    if (-not $signaled) { continue }",
      "    $ctx = $listener.EndGetContext($asyncResult)",
      "    $asyncResult = $listener.BeginGetContext($null, $null)",
      "    $req = $ctx.Request",
      "    $res = $ctx.Response",
      "    $path = $req.Url.AbsolutePath",
      "    if ($req.HttpMethod -eq 'OPTIONS') {",
      "      $res.StatusCode = 204",
      "      $res.Headers.Add('Access-Control-Allow-Origin', '*')",
      "      $res.Headers.Add('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')",
      "      $res.Headers.Add('Access-Control-Allow-Headers', 'Content-Type, Authorization')",
      "      $res.Headers.Add('Access-Control-Allow-Private-Network', 'true')",
      "      $res.OutputStream.Close()",
      "      continue",
      "    }",
      "    if ($req.HttpMethod -eq 'GET' -and ($path -eq '/health' -or $path -eq '/')) {",
      "      $healthObj = [ordered]@{ ok = $true; service = 'cod8-feie-guard'; mode = 'unified-guard'; version = '2.2'; port = $port; local_print_supported = $true; keepalive_enabled = [bool]($script:keepaliveIp); keepalive_ip = $script:keepaliveIp; keepalive_interval = $script:intervalSec; keepalive_ok = $script:keepaliveOk; keepalive_last_at = $script:keepaliveLastAt }",
      "      Send-JsonResponse $res 200 ($healthObj | ConvertTo-Json -Compress)",
      "      continue",
      "    }",
      "    if ($req.HttpMethod -eq 'POST' -and $path -eq '/config') {",
      "      $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)",
      "      $body = $reader.ReadToEnd()",
      "      $reader.Close()",
      "      try {",
      "        $payload = $body | ConvertFrom-Json",
      "        if ($null -ne $payload.keepalive_ip) {",
      "          $newIp = ([string]$payload.keepalive_ip).Trim()",
      "          if ($newIp -eq '') { $script:keepaliveIp = ''; $script:keepaliveOk = $null; $script:keepaliveLastAt = '' }",
      "          elseif (Test-ValidIpv4 $newIp) { $script:keepaliveIp = $newIp; $lastPingStart = [DateTime]::MinValue }",
      "          else { Send-JsonResponse $res 400 '{\"ok\":false,\"error\":\"Invalid IPv4 address\"}'; continue }",
      "        }",
      "        if ($null -ne $payload.interval_sec) { $iv = [int]$payload.interval_sec; if ($iv -ge 15 -and $iv -le 300) { $script:intervalSec = $iv } }",
      "        Save-GuardConfig",
      "        $respObj = [ordered]@{ ok = $true; keepalive_enabled = [bool]($script:keepaliveIp); keepalive_ip = $script:keepaliveIp; keepalive_interval = $script:intervalSec }",
      "        Send-JsonResponse $res 200 ($respObj | ConvertTo-Json -Compress)",
      "      } catch { Send-JsonResponse $res 400 '{\"ok\":false,\"error\":\"Invalid JSON\"}' }",
      "      continue",
      "    }",
      "    if ($req.HttpMethod -eq 'GET' -and $path -eq '/printers') {",
      "      try {",
      "        Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue",
      "        $plist = New-Object System.Collections.Generic.List[string]",
      "        $statuses = [ordered]@{}",
      "        $defPos58 = ''",
      "        foreach ($pn in [System.Drawing.Printing.PrinterSettings]::InstalledPrinters) {",
      "          $s = [string]$pn",
      "          if ($s) { $plist.Add($s); if (-not $defPos58 -and $s -match '(?i)pos\\s*58|58\\s*mm|xp-?58|gp-?58') { $defPos58 = $s }; $statuses[$s] = Get-LocalPrinterStatusInfo $s }",
      "        }",
      "        $pObj = [ordered]@{ ok = $true; printers = @($plist); default_pos58 = $defPos58; statuses = $statuses }",
      "        Send-JsonResponse $res 200 ($pObj | ConvertTo-Json -Depth 4 -Compress)",
      "      } catch { Send-JsonResponse $res 500 ('{\"ok\":false,\"error\":\"' + (($_.Exception.Message -replace '\"', \"'\" -replace '[\\r\\n]+', ' ')) + '\"}') }",
      "      continue",
      "    }",
      "    if ($req.HttpMethod -eq 'POST' -and $path -eq '/local-print') {",
      "      $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)",
      "      $body = $reader.ReadToEnd()",
      "      $reader.Close()",
      "      try {",
      "        $payload = $body | ConvertFrom-Json",
      "        $reqPrinter = if ($null -ne $payload.printer_name) { ([string]$payload.printer_name).Trim() } else { '' }",
      "        $rawContent = if ($null -ne $payload.raw_content) { [string]$payload.raw_content } else { '' }",
      "        $times = if ($null -ne $payload.times) { [Math]::Max(1, [Math]::Min(3, [int]$payload.times)) } else { 1 }",
      "        $paperW = if ($null -ne $payload.paper_width -and [int]$payload.paper_width -eq 80) { 80 } else { 58 }",
      "        if (-not $rawContent.Trim()) { Send-JsonResponse $res 400 '{\"ok\":false,\"error\":\"小票内容为空\"}'; continue }",
      "        Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue",
      "        $installed = @([System.Drawing.Printing.PrinterSettings]::InstalledPrinters | ForEach-Object { [string]$_ })",
      "        $targetPrinter = ''",
      "        if ($reqPrinter) {",
      "          $exact = $installed | Where-Object { $_ -ieq $reqPrinter } | Select-Object -First 1",
      "          if ($exact) { $targetPrinter = $exact } else { $targetPrinter = ($installed | Where-Object { $_ -like \"*$reqPrinter*\" } | Select-Object -First 1) }",
      "          if (-not $targetPrinter) { Send-JsonResponse $res 404 ('{\"ok\":false,\"error\":\"未找到本机打印机：' + ($reqPrinter -replace '\"', \"'\") + '\"}'); continue }",
      "        } else {",
      "          $targetPrinter = $installed | Where-Object { $_ -match '(?i)pos\\s*58|58\\s*mm|xp-?58|gp-?58' } | Select-Object -First 1",
      "          if (-not $targetPrinter) { Send-JsonResponse $res 404 '{\"ok\":false,\"error\":\"未检测到本机 POS58 打印机，请在设置中手动选择打印机\"}'; continue }",
      "        }",
      "        $printerSt = Get-LocalPrinterStatusInfo $targetPrinter",
      "        if (-not $printerSt.ok) {",
      "          $failObj = [ordered]@{ ok = $false; printer_name = $targetPrinter; code = $printerSt.code; status_text = $printerSt.status_text; error = \"本机打印机($targetPrinter)$($printerSt.status_text)，请检查纸卷与机盖\" }",
      "          Send-JsonResponse $res 200 ($failObj | ConvertTo-Json -Compress)",
      "          continue",
      "        }",
      "        $norm = $rawContent -replace '(?i)<BR>', \"`n\" -replace \"`r`n\", \"`n\"",
      "        $rawLines = @($norm -split \"`n\")",
      "        $endIdx = $rawLines.Length - 1",
      "        while ($endIdx -ge 0 -and -not $rawLines[$endIdx].Trim()) { $endIdx-- }",
      "        $parsedLines = New-Object System.Collections.Generic.List[object]",
      "        for ($li = 0; $li -le $endIdx; $li++) {",
      "          $ln = [string]$rawLines[$li]; $st = 'normal'; $tx = $ln",
      "          if ($ln -match '(?i)^<CB>([\\s\\S]*)</CB>$') { $st = 'cb'; $tx = $Matches[1] }",
      "          elseif ($ln -match '(?i)^<B3>([\\s\\S]*)</B3>$') { $st = 'b3'; $tx = $Matches[1] }",
      "          elseif ($ln -match '(?i)^<B2>([\\s\\S]*)</B2>$') { $st = 'b2'; $tx = $Matches[1] }",
      "          elseif ($ln -match '(?i)^<B1>([\\s\\S]*)</B1>$') { $st = 'b1'; $tx = $Matches[1] }",
      "          elseif ($ln -match '(?i)^<B>([\\s\\S]*)</B>$') { $st = 'b'; $tx = $Matches[1] }",
      "          elseif ($ln -match '(?i)^<L3><BOLD>([\\s\\S]*)</BOLD></L3>$') { $st = 'l3b'; $tx = $Matches[1] }",
      "          elseif ($ln -match '(?i)^<L3>([\\s\\S]*)</L3>$') { $st = 'l3'; $tx = $Matches[1] }",
      "          elseif ($ln -match '(?i)^<L><BOLD>([\\s\\S]*)</BOLD></L>$') { $st = 'lb'; $tx = $Matches[1] }",
      "          elseif ($ln -match '(?i)^<L>([\\s\\S]*)</L>$') { $st = 'l'; $tx = $Matches[1] }",
      "          elseif ($ln -match '(?i)^<W><BOLD>([\\s\\S]*)</BOLD></W>$') { $st = 'wb'; $tx = $Matches[1] }",
      "          elseif ($ln -match '(?i)^<W>([\\s\\S]*)</W>$') { $st = 'w'; $tx = $Matches[1] }",
      "          elseif ($ln -match '(?i)^<C>([\\s\\S]*)</C>$') { $st = 'c'; $tx = $Matches[1] }",
      "          elseif ($ln -match '(?i)^<BOLD>([\\s\\S]*)</BOLD>$') { $st = 'bold'; $tx = $Matches[1] }",
      "          elseif ($ln -match '(?i)^<RIGHT>([\\s\\S]*)</RIGHT>$') { $st = 'right'; $tx = $Matches[1] }",
      "          $tx = $tx -replace '(?i)</?(?:CB|B|B1|B2|B3|C|BOLD|L|L3|W|RIGHT|BR)>', ''",
      "          $parsedLines.Add([pscustomobject]@{ style = $st; text = $tx })",
      "        }",
      "        $rawOk = $false",
      "        if ('Cod8RawPrinter' -as [type]) {",
      "          try {",
      "            $escBytes = Build-EscPosReceiptBytes $parsedLines $times",
      "            $rawErr = 0",
      "            $rawOk = [Cod8RawPrinter]::SendBytes($targetPrinter, $escBytes, [ref]$rawErr)",
      "          } catch { $rawOk = $false }",
      "        }",
      "        if ($rawOk) {",
      "          $okObj = [ordered]@{ ok = $true; printer_name = $targetPrinter; times = $times; via = 'local_pos58_raw' }",
      "          Send-JsonResponse $res 200 ($okObj | ConvertTo-Json -Compress)",
      "          continue",
      "        }",
      "        if (-not $script:defaultFontName) {",
      "          $script:defaultFontName = 'NSimSun'",
      "          $famNames = @([System.Drawing.FontFamily]::Families | ForEach-Object { $_.Name })",
      "          if ($famNames -notcontains 'NSimSun') { if ($famNames -contains 'SimSun') { $script:defaultFontName = 'SimSun' } else { $script:defaultFontName = 'Microsoft YaHei' } }",
      "        }",
      "        $fontName = $script:defaultFontName",
      "        $fontNormal = New-Object System.Drawing.Font($fontName, 8.5, [System.Drawing.FontStyle]::Regular)",
      "        $fontBold = New-Object System.Drawing.Font($fontName, 8.5, [System.Drawing.FontStyle]::Bold)",
      "        $fontTall = New-Object System.Drawing.Font($fontName, 10.5, [System.Drawing.FontStyle]::Regular)",
      "        $fontTallBold = New-Object System.Drawing.Font($fontName, 10.5, [System.Drawing.FontStyle]::Bold)",
      "        $fontTall3 = New-Object System.Drawing.Font($fontName, 11.5, [System.Drawing.FontStyle]::Regular)",
      "        $fontTall3Bold = New-Object System.Drawing.Font($fontName, 11.5, [System.Drawing.FontStyle]::Bold)",
      "        $fontWide = New-Object System.Drawing.Font($fontName, 11.5, [System.Drawing.FontStyle]::Regular)",
      "        $fontWideBold = New-Object System.Drawing.Font($fontName, 11.5, [System.Drawing.FontStyle]::Bold)",
      "        $fontBigReg = New-Object System.Drawing.Font($fontName, 12.5, [System.Drawing.FontStyle]::Regular)",
      "        $fontBig = New-Object System.Drawing.Font($fontName, 12.5, [System.Drawing.FontStyle]::Bold)",
      "        $fontBigTall = New-Object System.Drawing.Font($fontName, 14.0, [System.Drawing.FontStyle]::Bold)",
      "        $fontXLarge = New-Object System.Drawing.Font($fontName, 16.0, [System.Drawing.FontStyle]::Bold)",
      "        $sfLeft = New-Object System.Drawing.StringFormat; $sfLeft.Alignment = [System.Drawing.StringAlignment]::Near",
      "        $sfCenter = New-Object System.Drawing.StringFormat; $sfCenter.Alignment = [System.Drawing.StringAlignment]::Center",
      "        $sfRight = New-Object System.Drawing.StringFormat; $sfRight.Alignment = [System.Drawing.StringAlignment]::Far",
      "        try {",
      "          for ($cp = 1; $cp -le $times; $cp++) {",
      "            $doc = New-Object System.Drawing.Printing.PrintDocument",
      "            $doc.PrinterSettings.PrinterName = $targetPrinter",
      "            $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController",
      "            $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(2, 2, 4, 4)",
      "            $state = [pscustomobject]@{ idx = 0; lines = $parsedLines; paperW = $paperW; fn = $fontNormal; fb = $fontBold; ftall = $fontTall; ftallb = $fontTallBold; ftall3 = $fontTall3; ftall3b = $fontTall3Bold; fwide = $fontWide; fwideb = $fontWideBold; fbreg = $fontBigReg; fbig = $fontBig; fbig2 = $fontBigTall; fxbig = $fontXLarge; sfl = $sfLeft; sfc = $sfCenter; sfr = $sfRight }",
      "            $handler = [System.Drawing.Printing.PrintPageEventHandler]{",
      "              param($sender, $e)",
      "              $g = $e.Graphics",
      "              $availW = [float]$e.PageSettings.PrintableArea.Width",
      "              if ($availW -le 20 -or $availW -gt 400) { $availW = if ($state.paperW -eq 80) { 284.0 } else { 188.0 } }",
      "              $maxH = [float]$e.PageSettings.PrintableArea.Height; if ($maxH -le 50) { $maxH = 1100.0 }",
      "              $y = [float]2.0",
      "              while ($state.idx -lt $state.lines.Count) {",
      "                $item = $state.lines[$state.idx]; $f = $state.fn; $sf = $state.sfl",
      "                if ($item.style -eq 'cb') { $f = $state.fbig; $sf = $state.sfc }",
      "                elseif ($item.style -eq 'b3') { $f = $state.fxbig; $sf = $state.sfl }",
      "                elseif ($item.style -eq 'b2') { $f = $state.fbig2; $sf = $state.sfl }",
      "                elseif ($item.style -eq 'b1') { $f = $state.fbreg; $sf = $state.sfl }",
      "                elseif ($item.style -eq 'b') { $f = $state.fbig; $sf = $state.sfl }",
      "                elseif ($item.style -eq 'l3b') { $f = $state.ftall3b; $sf = $state.sfl }",
      "                elseif ($item.style -eq 'l3') { $f = $state.ftall3; $sf = $state.sfl }",
      "                elseif ($item.style -eq 'lb') { $f = $state.ftallb; $sf = $state.sfl }",
      "                elseif ($item.style -eq 'l') { $f = $state.ftall; $sf = $state.sfl }",
      "                elseif ($item.style -eq 'wb') { $f = $state.fwideb; $sf = $state.sfl }",
      "                elseif ($item.style -eq 'w') { $f = $state.fwide; $sf = $state.sfl }",
      "                elseif ($item.style -eq 'c') { $f = $state.fn; $sf = $state.sfc }",
      "                elseif ($item.style -eq 'bold') { $f = $state.fb; $sf = $state.sfl }",
      "                elseif ($item.style -eq 'right') { $f = $state.fn; $sf = $state.sfr }",
      "                $drawText = if ($item.text) { $item.text } else { ' ' }",
      "                $sz = $g.MeasureString($drawText, $f, [int][Math]::Floor($availW), $sf)",
      "                $h = [Math]::Max([float]$f.GetHeight($g), [float]$sz.Height) + 1.5",
      "                if (($y + $h) -gt ($maxH - 4) -and $y -gt 10) { $e.HasMorePages = $true; return }",
      "                $rect = New-Object System.Drawing.RectangleF([float]0.0, [float]$y, [float]$availW, [float]($h + 2.0))",
      "                $g.DrawString($drawText, $f, [System.Drawing.Brushes]::Black, $rect, $sf)",
      "                $y += $h; $state.idx++",
      "              }",
      "              $e.HasMorePages = $false",
      "            }",
      "            $doc.add_PrintPage($handler)",
      "            try { $doc.Print() } finally { $doc.Dispose() }",
      "          }",
      "        } finally { $fontNormal.Dispose(); $fontBold.Dispose(); $fontTall.Dispose(); $fontTallBold.Dispose(); $fontTall3.Dispose(); $fontTall3Bold.Dispose(); $fontWide.Dispose(); $fontWideBold.Dispose(); $fontBigReg.Dispose(); $fontBig.Dispose(); $fontBigTall.Dispose(); $fontXLarge.Dispose(); $sfLeft.Dispose(); $sfCenter.Dispose(); $sfRight.Dispose() }",
      "        $okObj = [ordered]@{ ok = $true; printer_name = $targetPrinter; times = $times; via = 'local_pos58' }",
      "        Send-JsonResponse $res 200 ($okObj | ConvertTo-Json -Compress)",
      "      } catch { Send-JsonResponse $res 500 ('{\"ok\":false,\"error\":\"本机打印失败：' + (($_.Exception.Message -replace '\"', \"'\" -replace '[\\r\\n]+', ' ')) + '\"}') }",
      "      continue",
      "    }",
      "    if ($req.HttpMethod -eq 'POST' -and $path -eq '/feie') {",
      "      $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)",
      "      $body = $reader.ReadToEnd()",
      "      $reader.Close()",
      "      $forwarded = $false",
      "      $errs = New-Object System.Collections.Generic.List[string]",
      "      foreach ($ep in $endpoints) {",
      "        $sw = [System.Diagnostics.Stopwatch]::StartNew()",
      "        try {",
      "          $webReq = [System.Net.HttpWebRequest]::Create($ep)",
      "          $webReq.Method = 'POST'",
      "          $webReq.ContentType = 'application/x-www-form-urlencoded; charset=UTF-8'",
      "          $webReq.Timeout = 10000",
      "          $webReq.ReadWriteTimeout = 10000",
      "          $postBytes = [System.Text.Encoding]::UTF8.GetBytes($body)",
      "          $webReq.ContentLength = $postBytes.Length",
      "          $reqStream = $webReq.GetRequestStream()",
      "          $reqStream.Write($postBytes, 0, $postBytes.Length)",
      "          $reqStream.Close()",
      "          $webRes = $webReq.GetResponse()",
      "          $resReader = New-Object System.IO.StreamReader($webRes.GetResponseStream(), [System.Text.Encoding]::UTF8)",
      "          $respText = $resReader.ReadToEnd()",
      "          $resReader.Close()",
      "          $webRes.Close()",
      "          $sw.Stop()",
      "          Send-JsonResponse $res 200 $respText",
      "          $forwarded = $true",
      "          break",
      "        } catch {",
      "          $sw.Stop()",
      "          $errs.Add(\"$ep ($($sw.ElapsedMilliseconds)ms): $($_.Exception.Message)\")",
      "        }",
      "      }",
      "      if (-not $forwarded) {",
      "        $errDetail = ($errs -join '; ') -replace '\"', \"'\" -replace '[\\r\\n]+', ' '",
      "        Send-JsonResponse $res 502 ('{\"ret\":-1,\"msg\":\"Local guard failed to reach Feie Cloud: ' + $errDetail + '\"}')",
      "      }",
      "      continue",
      "    }",
      "    Send-JsonResponse $res 404 '{\"ok\":false,\"error\":\"Not Found\"}'",
      "  } catch {",
      "    if (-not $listener.IsListening) { break }",
      "    try { if ($null -eq $asyncResult -or $asyncResult.IsCompleted) { $asyncResult = $listener.BeginGetContext($null, $null) } } catch { break }",
      "  }",
      "}",
      "'@",
      "[System.IO.File]::WriteAllText($guardPsPath, $daemonCode, (New-Object System.Text.UTF8Encoding($true)))",
      "Write-Host '[3/5] 正在配置无黑框后台启动与开机自启...' -ForegroundColor Gray",
      "$vbsCode = @\"",
      "Set WshShell = CreateObject(\"WScript.Shell\")",
      "psPath = WshShell.ExpandEnvironmentStrings(\"%LOCALAPPDATA%\") & \"\\COD8FeiePrintGuard\\cod8-feie-guard.ps1\"",
      "WshShell.Run \"powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"\"\" & psPath & \"\"\"\", 0, False",
      "\"@",
      "[System.IO.File]::WriteAllText($vbsPath, $vbsCode, [System.Text.Encoding]::ASCII)",
      "Copy-Item -LiteralPath $vbsPath -Destination $startupVbsPath -Force",
      "Write-Host '[4/5] 正在后台静默启动打印守护...' -ForegroundColor Gray",
      "Start-Process -FilePath 'wscript.exe' -ArgumentList @('//B', '//Nologo', \"`\"$vbsPath`\"\") -WindowStyle Hidden",
      "Write-Host '[5/5] 正在校验服务状态 (127.0.0.1:19199)...' -ForegroundColor Gray",
      "$health = $null",
      "for ($i = 0; $i -lt 25; $i++) {",
      "  Start-Sleep -Milliseconds 350",
      "  try { $health = Invoke-RestMethod -Uri \"http://127.0.0.1:$port/health\" -Method Get -TimeoutSec 2; if ($health -and $health.ok) { break } } catch {}",
      "}",
      "if ($health -and $health.ok) {",
      "  Write-Host '安装成功！COD8 收银打印守护已在后台静默运行，并已设置开机自启。以后只需直接打开 POS 网页即可！' -ForegroundColor Green",
      "} else {",
      "  Write-Host '[警告] 后台守护未能在 5 秒内响应，请检查安全软件是否拦截 wscript/powershell。' -ForegroundColor Red",
      "  exit 1",
      "}"
    ];
    return {
      ok: true,
      ip,
      port: LOCAL_BRIDGE_PORT,
      filename: "COD8-一键安装收银打印守护.bat",
      content: lines.join("\r\n") + "\r\n"
    };
  }

  function buildWindowsKeepaliveBat(rawIp, intervalSec = 45) {
    return buildUnifiedPrintGuardInstallerBat(rawIp, intervalSec);
  }

  function buildWindowsLocalBridgeBat(rawIp = "", intervalSec = 45) {
    return buildUnifiedPrintGuardInstallerBat(rawIp, intervalSec);
  }

  async function checkLocalBridgeHealth(force = false) {
    const now = Date.now();
    const ttl = _bridgeHealthCache.online ? 15000 : 6000;
    if (!force && _bridgeHealthCache.checkedAt && (now - _bridgeHealthCache.checkedAt) < ttl) {
      return { ..._bridgeHealthCache };
    }
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => { try { controller.abort(); } catch (e) {} }, 900) : null;
    try {
      const res = await fetch(`${LOCAL_BRIDGE_ORIGIN}/health`, {
        method: "GET",
        cache: "no-store",
        signal: controller ? controller.signal : undefined
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json().catch(() => ({}));
      if (data && data.ok) {
        _bridgeHealthCache = {
          checkedAt: Date.now(),
          online: true,
          version: String(data.version || "1.0"),
          mode: String(data.mode || "bridge"),
          keepalive_enabled: Boolean(data.keepalive_enabled),
          keepalive_ip: String(data.keepalive_ip || ""),
          keepalive_ok: data.keepalive_ok === undefined ? null : data.keepalive_ok,
          keepalive_last_at: String(data.keepalive_last_at || ""),
          local_print_supported: Boolean(data.local_print_supported)
        };
        return { ..._bridgeHealthCache };
      }
      throw new Error("invalid health response");
    } catch (e) {
      _bridgeHealthCache = {
        checkedAt: Date.now(),
        online: false,
        version: "",
        mode: "",
        keepalive_enabled: false,
        keepalive_ip: "",
        keepalive_ok: null,
        keepalive_last_at: "",
        local_print_supported: false
      };
      return { ..._bridgeHealthCache };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function syncLocalGuardConfig(rawIp, intervalSec = 45) {
    const ip = rawIp ? normalizeStaticIp(rawIp) : "";
    if (rawIp && !ip) {
      return { ok: false, error: "IP 格式不正确" };
    }
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => { try { controller.abort(); } catch (e) {} }, 1500) : null;
    try {
      const res = await fetch(`${LOCAL_BRIDGE_ORIGIN}/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          keepalive_ip: ip,
          interval_sec: Math.max(15, Math.min(300, Math.floor(Number(intervalSec) || 45)))
        }),
        cache: "no-store",
        signal: controller ? controller.signal : undefined
      });
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
      const data = await res.json().catch(() => ({}));
      if (data && data.ok) {
        _bridgeHealthCache.checkedAt = 0;
        return { ok: true, keepalive_ip: String(data.keepalive_ip || "") };
      }
      return { ok: false, error: (data && data.error) || "同步失败" };
    } catch (e) {
      return { ok: false, error: "本机守护未启动" };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function relayFeieSignedRequest(signedData, timeoutMs = 15000) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => { try { controller.abort(); } catch (e) {} }, timeoutMs) : null;
    try {
      const res = await fetch(`${LOCAL_BRIDGE_ORIGIN}/feie`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8"
        },
        body: String(signedData.form_body || ""),
        cache: "no-store",
        signal: controller ? controller.signal : undefined
      });
      const data = await res.json().catch(() => ({}));
      const ret = Number(data.ret !== undefined ? data.ret : -99);
      const msg = String(data.msg || (ret === 0 ? "ok" : "本地桥接请求失败"));
      const targetAction = String(signedData.target_action || "print");
      if (ret !== 0) {
        const label = targetAction === "status"
          ? "飞鹅状态查询失败"
          : (targetAction === "test" ? "飞鹅测试打印失败" : "飞鹅小票打印失败");
        return {
          ok: false,
          ret,
          via: "local_bridge",
          error: `${label}：${msg}`
        };
      }
      if (targetAction === "status") {
        return {
          ok: true,
          sn: signedData.sn || "",
          status_text: String(data.data || "未知状态"),
          via: "local_bridge"
        };
      }
      if (targetAction === "test") {
        return {
          ok: true,
          sn: signedData.sn || "",
          print_id: data.data || "",
          via: "local_bridge"
        };
      }
      return {
        ok: true,
        sn: signedData.sn || "",
        times: Number(signedData.times) || 1,
        print_id: data.data || "",
        via: "local_bridge"
      };
    } catch (e) {
      _bridgeHealthCache = { checkedAt: Date.now(), online: false, version: "" };
      const rawMsg = (e && e.message) ? String(e.message) : "";
      const isTimeout = (e && e.name === "AbortError") || /abort|timeout/i.test(rawMsg);
      return {
        ok: false,
        code: isTimeout ? "BRIDGE_TIMEOUT" : "BRIDGE_ERROR",
        via: "local_bridge",
        error: isTimeout
          ? "本地打印桥接连接飞鹅云超时（15 秒），请检查收银电脑网络"
          : `本地打印桥接异常：${rawMsg || "连接中断"}`
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function invokeFeiePrint(authFetchFn, supabaseOrigin, payload, options = {}) {
    const endpoint = `${String(supabaseOrigin || "").replace(/\/+$/, "")}/functions/v1/feie-print`;
    const targetAction = String((payload && payload.action) || "print").trim().toLowerCase();
    const fetchExtra = {
      skipOfflineMark: true,
      ...(options.fetchExtra || {})
    };

    // 优先检测 Windows 本地打印桥接：若已启动，云端仅做安全签名（约 0.3s），本机直连飞鹅（约 2.5s），彻底绕开海外云端超时
    const bridge = await checkLocalBridgeHealth(false);
    if (bridge.online) {
      try {
        const signPayload = {
          ...(payload || {}),
          action: "sign",
          target_action: targetAction
        };
        const signRes = await authFetchFn(endpoint, {
          method: "POST",
          body: JSON.stringify(signPayload),
          timeoutMs: 12000,
          ...fetchExtra
        });
        const signData = await signRes.json().catch(() => ({}));
        if (signRes.ok && signData && signData.ok && signData.form_body) {
          return await relayFeieSignedRequest(signData, 15000);
        }
        // 若云端尚未部署 sign action（返回 400 不支持的操作类型），则自动回退云端直连
        const errStr = String((signData && signData.error) || "");
        if (!(signRes.status === 400 && errStr.includes("不支持的操作类型"))) {
          return {
            ok: false,
            code: (signData && signData.code) || "",
            error: errStr || `云端打印签名失败 (HTTP ${signRes.status})`
          };
        }
      } catch (e) {
        const rawMsg = (e && e.message) ? String(e.message) : "";
        return {
          ok: false,
          code: (e && (e.isTimeout || e.name === "AbortError")) ? "REQUEST_TIMEOUT" : "",
          error: (e && (e.isTimeout || e.name === "AbortError")) || /aborted/i.test(rawMsg)
            ? "请求云端打印签名超时，请检查网络"
            : (rawMsg || "云端打印签名异常")
        };
      }
    }

    // 回退：走原有云端 Edge Function 直连飞鹅
    try {
      const res = await authFetchFn(endpoint, {
        method: "POST",
        body: JSON.stringify(payload || {}),
        timeoutMs: 30000,
        ...fetchExtra
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        let errText = data.error || `飞鹅云打印调用失败 (HTTP ${res.status})`;
        if (errText.includes("飞鹅云接口连接失败")) {
          errText += "。请在 Windows 收银电脑运行「一键安装-收银打印守护.bat」即可 3 秒极速出票";
        }
        return {
          ok: false,
          code: data.code || "",
          error: errText
        };
      }
      return data;
    } catch (e) {
      const rawMsg = (e && e.message) ? String(e.message) : "";
      const friendlyErr = (e && (e.isTimeout || e.code === "REQUEST_TIMEOUT" || e.name === "AbortError")) || /aborted/i.test(rawMsg)
        ? "飞鹅云打印请求超时（超过 30 秒），建议在 Windows 收银电脑运行「一键安装-收银打印守护.bat」"
        : (rawMsg || "飞鹅云打印请求超时或网络异常");
      return {
        ok: false,
        code: (e && e.isTimeout) ? "REQUEST_TIMEOUT" : "",
        error: friendlyErr
      };
    }
  }

  async function listLocalPrinters() {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => { try { controller.abort(); } catch (e) {} }, 2500) : null;
    try {
      const res = await fetch(`${LOCAL_BRIDGE_ORIGIN}/printers`, {
        method: "GET",
        cache: "no-store",
        signal: controller ? controller.signal : undefined
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        return {
          ok: false,
          printers: [],
          default_pos58: "",
          error: (data && data.error) || (res.status === 404 ? "当前打印守护版本较旧，请重新运行「一键安装-收银打印守护.bat」升级" : `HTTP ${res.status}`)
        };
      }
      return {
        ok: true,
        printers: Array.isArray(data.printers) ? data.printers : [],
        default_pos58: String(data.default_pos58 || ""),
        statuses: (data.statuses && typeof data.statuses === "object") ? data.statuses : {}
      };
    } catch (e) {
      return {
        ok: false,
        printers: [],
        default_pos58: "",
        error: "本机打印守护未启动，请先运行「一键安装-收银打印守护.bat」"
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function invokeLocalPrint({ printer_name = "", raw_content = "", times = 1, paper_width = 58 } = {}) {
    const content = String(raw_content || "");
    if (!content.trim()) {
      return { ok: false, error: "小票内容为空", via: "local_pos58" };
    }
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => { try { controller.abort(); } catch (e) {} }, 25000) : null;
    try {
      const res = await fetch(`${LOCAL_BRIDGE_ORIGIN}/local-print`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          printer_name: String(printer_name || "").trim(),
          raw_content: content,
          times: Math.max(1, Math.min(3, Math.floor(Number(times) || 1))),
          paper_width: Number(paper_width) === 80 ? 80 : 58
        }),
        cache: "no-store",
        signal: controller ? controller.signal : undefined
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        const errText = (data && data.error) || (res.status === 404 ? "当前打印守护版本较旧，请重新运行「一键安装-收银打印守护.bat」升级以支持 POS58" : `本机打印失败 (HTTP ${res.status})`);
        return {
          ok: false,
          code: (data && data.code) || "",
          status_text: (data && data.status_text) || "",
          printer_name: (data && data.printer_name) || printer_name || "",
          error: errText,
          via: "local_pos58"
        };
      }
      return {
        ok: true,
        printer_name: String(data.printer_name || printer_name || "POS58"),
        times: Number(data.times) || 1,
        via: "local_pos58"
      };
    } catch (e) {
      const rawMsg = (e && e.message) ? String(e.message) : "";
      const isTimeout = (e && e.name === "AbortError") || /abort|timeout/i.test(rawMsg);
      return {
        ok: false,
        via: "local_pos58",
        error: isTimeout
          ? "本机 POS58 打印超时（25 秒），请检查打印机电源与连接"
          : "本机打印守护未启动，请先运行「一键安装-收银打印守护.bat」"
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function downloadTextFile(filename, content) {
    try {
      const blob = new Blob([String(content || "")], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename || "feie-printer-keepalive.bat";
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        try {
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        } catch (e) {}
      }, 400);
      return true;
    } catch (e) {
      return false;
    }
  }

  global.FeieWifiGuide = {
    STORAGE_KEY,
    STARTUP_FOLDER_CMD,
    LOCAL_BRIDGE_PORT,
    LOCAL_BRIDGE_ORIGIN,
    DEFAULT_PREFS,
    GATEWAY_PRESETS,
    normalizeGatewayUrl,
    normalizeStaticIp,
    loadPrefs,
    savePrefs,
    applySettingsRows,
    openGateway,
    copyText,
    parseStatus,
    buildUnifiedPrintGuardInstallerBat,
    buildWindowsKeepaliveBat,
    buildWindowsLocalBridgeBat,
    checkLocalBridgeHealth,
    syncLocalGuardConfig,
    relayFeieSignedRequest,
    invokeFeiePrint,
    listLocalPrinters,
    invokeLocalPrint,
    downloadTextFile
  };
})(window);
