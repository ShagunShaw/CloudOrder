$ErrorActionPreference = "Stop"
$root    = Split-Path -Parent $PSScriptRoot
$pidFile = Join-Path $PSScriptRoot ".pids.json"
$script:pids = @()
Set-Location $root

function Test-Port($port) {
    $c = New-Object System.Net.Sockets.TcpClient
    try {
        $iar = $c.BeginConnect("127.0.0.1", $port, $null, $null)
        return ($iar.AsyncWaitHandle.WaitOne(800) -and $c.Connected)
    } catch { return $false } finally { $c.Close() }
}

function Wait-Until($label, $tries, [scriptblock]$check) {
    for ($i = 1; $i -le $tries; $i++) {
        if (& $check) { return $true }
        Write-Host "  waiting for $label ($i/$tries)..." -ForegroundColor DarkGray
        Start-Sleep -Seconds 2
    }
    return $false
}

function Invoke-Node($script, $workdir, [switch]$Quiet) {
    Push-Location $workdir
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $out = & node $script 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
    $ErrorActionPreference = $prev
    Pop-Location
    if (-not $Quiet) { $out | ForEach-Object { Write-Host "  $_" } }
    return @{ Code = $code; Out = ($out -join "`n") }
}

function Start-Window($title, $dir, $envs, $cmd) {
    $setEnv = ($envs.GetEnumerator() | ForEach-Object { "`$env:$($_.Key)='$($_.Value)';" }) -join " "
    $command = "`$host.UI.RawUI.WindowTitle='$title'; cd '$dir'; $setEnv $cmd"
    $p = Start-Process powershell -ArgumentList "-NoExit", "-Command", $command -PassThru
    $script:pids += $p.Id
    ConvertTo-Json -InputObject @($script:pids) | Set-Content $pidFile
}

# ---- 0. pre-checks
$ErrorActionPreference = "Continue"
docker info *> $null
$dockerOk = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = "Stop"
if (-not $dockerOk) { throw "Docker Desktop is not running. Start it and wait until it says running." }
foreach ($port in 8080, 8083, 7071) {
    if (Test-Port $port) { throw "Port $port is already in use. Run scripts\stop-all.ps1 first." }
}

# ---- 1. infrastructure + inventory
Write-Host "== 1. Docker infrastructure and Inventory" -ForegroundColor Cyan
Push-Location "$root\group-b-infra"
$ErrorActionPreference = "Continue"
docker compose up -d --build
$code = $LASTEXITCODE
$ErrorActionPreference = "Stop"
Pop-Location
if ($code -ne 0) { throw "docker compose failed." }

# ---- 2. floci
Write-Host "== 2. Waiting for Floci" -ForegroundColor Cyan
$ok = Wait-Until "Floci" 40 {
    try { (Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:4577/health" -TimeoutSec 2).StatusCode -eq 200 } catch { $false }
}
if (-not $ok) { throw "Floci did not answer on 4577 (docker compose ps / logs floci in group-b-infra)." }

# ---- 3. key vault
Write-Host "== 3. Seeding Key Vault" -ForegroundColor Cyan
$seeded = $false
for ($i = 1; $i -le 5; $i++) {
    $r = Invoke-Node "scripts\seed-keyvault.mjs" $root
    if ($r.Code -eq 0) { $seeded = $true; break }
    Write-Host "  retrying in 5s ($i/5)..." -ForegroundColor Yellow
    Start-Sleep -Seconds 5
}
if (-not $seeded) { throw "Key Vault seeding failed." }

# ---- 4. migrations
Write-Host "== 4. Waiting for Azure SQL and migrating" -ForegroundColor Cyan
$migrated = $false
for ($i = 1; $i -le 20; $i++) {
    $m = Invoke-Node "scripts\migrate.mjs" "$root\group-a-apps\order" -Quiet
    if ($m.Code -eq 0) { $migrated = $true; break }
    Write-Host "  SQL still starting, retry in 5s ($i/20)..." -ForegroundColor Yellow
    Start-Sleep -Seconds 5
}
if (-not $migrated) { Write-Host $m.Out; throw "Migration failed after 20 attempts." }

# ---- 5. order x2
Write-Host "== 5. Starting Order x2" -ForegroundColor Cyan
Start-Window "order-1" "$root\group-a-apps\order" @{ INSTANCE_ID = "order-1" } "npm start"
Start-Window "order-2" "$root\group-a-apps\order" @{ PORT = "8083"; INSTANCE_ID = "order-2"; RUN_WORKERS = "false" } "npm start"
$ok = (Wait-Until "Order 8080" 45 { Test-Port 8080 }) -and (Wait-Until "Order 8083" 45 { Test-Port 8083 })
if (-not $ok) { throw "Order did not start. Read the two order windows for the error." }
Start-Sleep -Seconds 3

# ---- 6. event grid (needs Order up for webhook validation), then sync key
Write-Host "== 6. Event Grid topic and subscription" -ForegroundColor Cyan
$eg = Invoke-Node "scripts\setup-eventgrid.mjs" $root
if ($eg.Code -ne 0) { throw "setup-eventgrid failed (see output above)." }
if ($eg.Out -match 'TOPIC KEY[^:]*:\s*(\S+)') {
    $egKey = $Matches[1]
    $seedPath = "$root\scripts\secrets.seed.json"
    $seed = Get-Content $seedPath -Raw | ConvertFrom-Json
    if ($seed.'eventgrid-topic-key' -ne $egKey) {
        Write-Host "  topic key changed, updating seed file and Key Vault" -ForegroundColor Yellow
        $seed | Add-Member -NotePropertyName 'eventgrid-topic-key' -NotePropertyValue $egKey -Force
        [IO.File]::WriteAllText($seedPath, ($seed | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding $false))
        $r = Invoke-Node "scripts\seed-keyvault.mjs" $root
        if ($r.Code -ne 0) { throw "Re-seeding Key Vault failed." }
    }
}

# ---- 7. invoice (started last so it reads the final key)
Write-Host "== 7. Starting Invoice (first start downloads the extension bundle)" -ForegroundColor Cyan
Start-Window "invoice" "$root\group-a-apps\invoice" @{} "npm start"
if (-not (Wait-Until "Invoice host 7071" 60 { Test-Port 7071 })) {
    Write-Warning "Invoice host not listening yet. Check the invoice window; it may still be starting."
}

# ---- 8. inventory + apim
Write-Host "== 8. Checking Inventory and setting up APIM" -ForegroundColor Cyan
$ok = Wait-Until "Inventory" 45 {
    try { (Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:8082/health" -TimeoutSec 2).StatusCode -eq 200 } catch { $false }
}
if (-not $ok) { Write-Warning "Inventory not healthy yet: run 'docker compose logs inventory' in group-b-infra." }

$apim = Invoke-Node "scripts\setup-apim.mjs" $root
if ($apim.Code -ne 0) {
    Write-Warning "APIM setup failed. Order, Inventory and Invoice still work; use the Nginx fallback for the gateway."
} elseif ($apim.Out -match 'SUBSCRIPTION KEY:\s*(\S+)') {
    Set-Content -Path "$root\scripts\apim-key.txt" -Value $Matches[1] -NoNewline
    Write-Host "  APIM subscription key saved to scripts\apim-key.txt" -ForegroundColor Green
}

Write-Host "`n==========================================" -ForegroundColor Green
Write-Host " ALL SERVICES ARE RUNNING" -ForegroundColor Green
Write-Host " Order Swagger:     http://localhost:8080/docs"
Write-Host " Inventory Swagger: http://localhost:8082/docs"
Write-Host " Gateway:           http://localhost:8088/api/orders"
Write-Host " Demo helpers:      . .\scripts\demo-env.ps1"
Write-Host "==========================================" -ForegroundColor Green