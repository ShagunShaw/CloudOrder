$ErrorActionPreference = "SilentlyContinue"
$root = "D:\Development Docs 2\CloudOrder"

Write-Host "== 1. Stopping Order and Invoice windows..." -ForegroundColor Cyan
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" | Where-Object {
    $_.CommandLine -match "group-a-apps\\order" -or $_.CommandLine -match "group-a-apps\\invoice"
} | ForEach-Object {
    Stop-Process -Id $_.ProcessId -Force
}

Write-Host "== 2. Stopping Docker infrastructure (preserving volumes)..." -ForegroundColor Cyan
Push-Location "$root\group-b-infra"
docker compose down
Pop-Location

Write-Host "`nAll CloudOrder services and containers have been stopped." -ForegroundColor Green
