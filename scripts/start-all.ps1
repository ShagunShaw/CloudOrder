$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host "== 1. infrastructure + inventory container"
Push-Location group-b-infra
docker compose up -d --build
Pop-Location

Write-Host "== 2. waiting for Floci"
do { Start-Sleep 2; $ok = $false; try { $ok = (Invoke-WebRequest -UseBasicParsing http://localhost:4577/health).StatusCode -eq 200 } catch {} } until ($ok)

Write-Host "== 3. waiting for Azure SQL (30s)"
Start-Sleep 30

Write-Host "== 4. seed Key Vault"
node scripts\seed-keyvault.mjs

Write-Host "== 5. migrate order database"
Push-Location group-a-apps\order
node scripts\migrate.mjs
Pop-Location

Write-Host "== 6. starting order x2 and invoice in new windows"
Start-Process powershell -ArgumentList "-NoExit","-Command","cd '$root\group-a-apps\order'; `$env:INSTANCE_ID='order-1'; npm start"
Start-Process powershell -ArgumentList "-NoExit","-Command","cd '$root\group-a-apps\order'; `$env:PORT='8083'; `$env:INSTANCE_ID='order-2'; `$env:RUN_WORKERS='false'; npm start"
Start-Process powershell -ArgumentList "-NoExit","-Command","cd '$root\group-a-apps\invoice'; npm start"
Write-Host "Wait ~40s for the three windows to finish starting."