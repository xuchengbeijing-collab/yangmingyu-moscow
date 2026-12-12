@echo off
title Feie Printer Wi-Fi Keepalive (192.168.43.52)
set TARGET_IP=192.168.43.52
set INTERVAL=45
echo ============================================================
echo  Feie Thermal Printer Wi-Fi Keepalive (No Paper Used)
echo  Target Printer LAN IP: %TARGET_IP%
echo  Ping Interval: every %INTERVAL% seconds
echo  Tip: Put this .bat in Win+R -> shell:startup to auto-run.
echo  Keep this window minimized while POS is running.
echo ============================================================
:loop
ping -n 1 -w 2000 %TARGET_IP% >nul
if %errorlevel%==0 (
  echo [%date% %time:~0,8%] [OK] Printer %TARGET_IP% reachable
) else (
  echo [%date% %time:~0,8%] [WARN] Printer %TARGET_IP% did not reply - check power/Wi-Fi
)
timeout /t %INTERVAL% /nobreak >nul
goto loop
