# Zero Windows measure v2 - synthetic only, no network, no accounts.
Set-Location $PSScriptRoot
if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
  Write-Host 'Python not found. Install Python from python.org and tick "Add to PATH", then run again.'
  Read-Host "Press Enter to close"; exit 2
}
python measure_windows.py
$code = $LASTEXITCODE
Write-Host ""
Write-Host "Exit code $code (0=all thresholds pass, 1=threshold failed, 2=skill missing/broken)"
Write-Host "Result file: $PSScriptRoot\results\windows-measure.json"
Write-Host "Blood note: engine=fallback on Windows is expected and honest - it is NOT Blood."
Read-Host "Press Enter to close"
exit $code
