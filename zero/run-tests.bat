@echo off
rem Zero Windows measure v2 - synthetic only, no network, no accounts.
cd /d %~dp0
where python >nul 2>nul
if errorlevel 1 (
  echo Python not found. Install Python from python.org and tick "Add to PATH", then run again.
  pause
  exit /b 2
)
python measure_windows.py
set CODE=%ERRORLEVEL%
echo.
echo Exit code %CODE%  ^(0=all thresholds pass, 1=threshold failed, 2=skill missing/broken^)
echo Result file: %~dp0results\windows-measure.json
echo Blood note: engine=fallback on Windows is expected and honest - it is NOT Blood.
pause
exit /b %CODE%
