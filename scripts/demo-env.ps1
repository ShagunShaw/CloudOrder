$global:t = (curl.exe -s http://localhost:4577/00000000-0000-0000-0000-000000000002/oauth2/v2.0/token -d grant_type=client_credentials -d client_id=aaaaaaaa-1111-1111-1111-111111111111 -d client_secret=customer-dev-secret -d "scope=api://cloudorder/.default" | ConvertFrom-Json).access_token
$global:k = (Get-Content "$PSScriptRoot\apim-key.txt").Trim()

function order($p, $q) {
  curl.exe -s -X POST http://localhost:8088/api/orders -H "Content-Type: application/json" -H "Authorization: Bearer $t" -H "Ocp-Apim-Subscription-Key: $k" -d "{\`"productId\`":\`"$p\`",\`"quantity\`":$q}"
}
function getorder($id) {
  curl.exe -s http://localhost:8088/api/orders/$id -H "Authorization: Bearer $t" -H "Ocp-Apim-Subscription-Key: $k"
}
function invoice($id) {
  curl.exe -s http://localhost:8088/api/orders/$id/invoice -H "Authorization: Bearer $t" -H "Ocp-Apim-Subscription-Key: $k" --output "invoice-$id.pdf"
  start "invoice-$id.pdf"
}
Write-Host "ready: order <productId> <qty> | getorder <id> | invoice <id>"


# order mouse-301 1        # Confirmed
# getorder <id>            # invoiceStatus Pending, then Ready
# invoice <id>             # PDF opens
# order laptop-101 100     # Rejected, stock unchanged