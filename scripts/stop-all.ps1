param([switch]$KeepInfra)

$ErrorActionPreference = "Continue"
$root    = Split-Path -Parent $PSScriptRoot
$pidFile = Join-Path $PSScriptRoot ".pids.json"

Write-Host "== Closing service windows" -ForegroundColor Cyan
if (Test-Path $pidFile) {
    foreach ($id in @(Get-Content $pidFile -Raw | ConvertFrom-Json)) {
        if (Get-Process -Id $id -ErrorAction SilentlyContinue) {
            taskkill /PID $id /T /F | Out-Null
            Write-Host "  stopped process tree $id"
        }
    }
    Remove-Item $pidFile -Force
}

# anything still listening on the service ports (windows closed by hand, etc.)
foreach ($port in 8080, 8083, 7071) {
    Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
        $proc = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue
        if ($proc -and ($proc.ProcessName -in @("node", "func", "dotnet"))) {
            Stop-Process -Id $proc.Id -Force
            Write-Host "  stopped $($proc.ProcessName) on port $port"
        }
    }
}

if (-not $KeepInfra) {
    Write-Host "== Stopping Docker containers (data is kept)" -ForegroundColor Cyan
    Push-Location "$root\group-b-infra"
    docker compose stop
    Pop-Location
}

Write-Host "Done." -ForegroundColor Green