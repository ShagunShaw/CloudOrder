$global:Gateway = "http://localhost:8088/api"
$global:lastId  = $null
$tokenUrl = "http://localhost:4577/00000000-0000-0000-0000-000000000002/oauth2/v2.0/token"

function global:refresh {
    $r = Invoke-RestMethod -Method Post -Uri $tokenUrl -Body @{
        grant_type    = "client_credentials"
        client_id     = "aaaaaaaa-1111-1111-1111-111111111111"
        client_secret = "customer-dev-secret"
        scope         = "api://cloudorder/.default"
    }
    $global:t = $r.access_token
    $global:k = (Get-Content "$PSScriptRoot\apim-key.txt" -Raw).Trim()
    Write-Host "token and subscription key loaded" -ForegroundColor Green
}

function global:Invoke-Api {
    param($Method, $Url, $Body, [bool]$Token = $true, [bool]$Key = $true)
    $h = @{}
    if ($Token) { $h["Authorization"] = "Bearer $global:t" }
    if ($Key)   { $h["Ocp-Apim-Subscription-Key"] = $global:k }
    $p = @{ Method = $Method; Uri = $Url; Headers = $h; UseBasicParsing = $true }
    if ($Body) { $p["Body"] = ($Body | ConvertTo-Json -Compress); $p["ContentType"] = "application/json" }
    try {
        $r = Invoke-WebRequest @p
        Write-Host "HTTP $($r.StatusCode)" -ForegroundColor Green
        try { $r.Content | ConvertFrom-Json | ConvertTo-Json -Depth 5 } catch { $r.Content }
    } catch {
        $code = $null
        if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }
        $text = $_.ErrorDetails.Message
        if (-not $text -and $_.Exception.Response) {
            try { $text = (New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())).ReadToEnd() } catch {}
        }
        Write-Host "HTTP $code" -ForegroundColor Red
        $text
    }
}

function global:order($productId, $qty) {
    $r = Invoke-Api POST "$Gateway/orders" @{ productId = $productId; quantity = [int]$qty }
    $r
    if ($r -match '"id":\s*(\d+)') { $global:lastId = [int]$Matches[1] }
}

function global:getorder($id = $global:lastId) {
    Invoke-Api GET "$Gateway/orders/$id"
}

function global:invoice($id = $global:lastId) {
    $file = Join-Path (Get-Location) "invoice-$id.pdf"
    $h = @{ Authorization = "Bearer $global:t"; "Ocp-Apim-Subscription-Key" = $global:k }
    try {
        Invoke-WebRequest -Uri "$Gateway/orders/$id/invoice" -Headers $h -OutFile $file -UseBasicParsing
        Write-Host "saved $file" -ForegroundColor Green
        Start-Process $file
    } catch {
        Write-Host "HTTP $([int]$_.Exception.Response.StatusCode): invoice not ready yet, try getorder first" -ForegroundColor Yellow
    }
}

function global:stock    { Invoke-Api GET "http://localhost:8082/products" -Key $false }
function global:nokey    { Invoke-Api GET "$Gateway/orders/1" -Key $false }
function global:notoken  { Invoke-Api GET "$Gateway/orders/1" -Token $false }

refresh
Write-Host "commands: order <productId> <qty> | getorder [id] | invoice [id] | stock | nokey | notoken | refresh" -ForegroundColor Cyan


## More reliable way, rum in powershell:  . .\scripts\demo-env.ps1

# stock                    # current stock per product
# order mouse-301 1        # HTTP 201, Confirmed (remembers the id)
# getorder                 # Pending, then Ready after a few seconds
# invoice                  # downloads and opens the PDF
# order laptop-101 100     # Rejected, INSUFFICIENT_STOCK
# nokey                    # 401 from API Management
# notoken                  # 401 from the Order service
# stock                    # laptop stock unchanged