$ErrorActionPreference = "Stop"
$root = "D:\Development Docs 2\CloudOrder"
Set-Location $root

Write-Host "== 1. Starting Docker infrastructure & Inventory..." -ForegroundColor Cyan
Push-Location "$root\group-b-infra"
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Docker Compose failed. Make sure Docker Desktop is running!" }
Pop-Location

Write-Host "== 2. Waiting for Floci (port 4577)..." -ForegroundColor Cyan
$flociOk = $false
for ($i = 1; $i -le 30; $i++) {
    try {
        $resp = Invoke-WebRequest -UseBasicParsing "http://127.0.0" -TimeoutSec 2
        if ($resp.StatusCode -eq 200) { $flociOk = $true; break }
    } catch {}
    Write-Host "  Waiting for Floci ($i/30)..." -ForegroundColor DarkGray
    Start-Sleep -Seconds 2
}
if (-not $flociOk) { throw "Floci did not respond on port 4577 after 60s. Run 'docker compose ps' in group-b-infra to check container logs." }
Write-Host "Floci is up!" -ForegroundColor Green

Write-Host "== 3. Seeding Key Vault..." -ForegroundColor Cyan
node "$root\scripts\seed-keyvault.mjs"
if ($LASTEXITCODE -ne 0) { throw "Key Vault seeding failed." }

Write-Host "== 4. Waiting for Azure SQL & running migrations..." -ForegroundColor Cyan
Push-Location "$root\group-a-apps\order"
$migrated = $false
for ($i = 1; $i -le 15; $i++) {
    $ErrorActionPreference = "Continue"
    node scripts\migrate.mjs
    $code = $LASTEXITCODE
    $ErrorActionPreference = "Stop"
    if ($code -eq 0) { $migrated = $true; break }
    Write-Host "  SQL still booting, retrying in 5s ($i/15)..." -ForegroundColor Yellow
    Start-Sleep -Seconds 5
}
Pop-Location
if (-not $migrated) { throw "SQL migration failed after 15 attempts." }

Write-Host "== 5. Launching Order x2 and Invoice in separate windows..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root\group-a-apps\order'; `$env:INSTANCE_ID='order-1'; npm start"
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root\group-a-apps\order'; `$env:PORT='8083'; `$env:INSTANCE_ID='order-2'; `$env:RUN_WORKERS='false'; npm start"
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root\group-a-apps\invoice'; npm start"

Write-Host "== 6. Waiting for Order services (8080 & 8083) to listen..." -ForegroundColor Cyan
$ordersOk = $false
for ($i = 1; $i -le 30; $i++) {
    $p8080 = $false
    $p8083 = $false
    try { $p8080 = (New-Object System.Net.Sockets.TcpClient("127.0.0.1", 8080)).Connected } catch {}
    try { $p8083 = (New-Object System.Net.Sockets.TcpClient("127.0.0.1", 8083)).Connected } catch {}
    if ($p8080 -and $p8083) { $ordersOk = $true; break }
    Write-Host "  Waiting for Order instances ($i/30) [8080: $p8080 | 8083: $p8083]..." -ForegroundColor DarkGray
    Start-Sleep -Seconds 2
}
if (-not $ordersOk) { throw "Order services did not start within 60s. Check the newly opened PowerShell windows for errors." }
Start-Sleep -Seconds 5

Write-Host "== 7. Running Event Grid & APIM gateway setup..." -ForegroundColor Cyan
node "$root\scripts\setup-eventgrid.mjs"
node "$root\scripts\setup-apim.mjs"

Write-Host "`n==========================================" -ForegroundColor Green
Write-Host "ALL SERVICES ARE RUNNING!" -ForegroundColor Green
Write-Host "Copy the SUBSCRIPTION KEY printed above for your gateway tests." -ForegroundColor Yellow
Write-Host "==========================================" -ForegroundColor Green
