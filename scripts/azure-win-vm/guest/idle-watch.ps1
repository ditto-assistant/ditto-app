# Deallocates this VM after N idle minutes so it stops billing.
# "Busy" = an RDP client is connected, an SSH/RDP TCP connection is open,
# or C:\ditto-agent\busy-until is in the future (winvm.sh busy).
$ErrorActionPreference = 'Stop'
$AgentDir = 'C:\ditto-agent'
$stamp = "$AgentDir\last-active"
$log = "$AgentDir\idle-watch.log"
$idleMinutes = [int](Get-Content "$AgentDir\idle-minutes" -ErrorAction SilentlyContinue)
if ($idleMinutes -le 0) { $idleMinutes = 45 }
$now = (Get-Date).ToUniversalTime()

function Write-Log($msg) { Add-Content -Path $log -Value "$($now.ToString('o')) $msg" }

$busy = $false
# Remote Desktop: an active session whose name is rdp-tcp#N means a client is attached.
$sessions = (query user 2>$null) -join "`n"
if ($sessions -match 'rdp-tcp#\d+\s+\d+\s+Active') { $busy = $true }
# Open SSH or RDP connections (agents running commands, file copies).
$conns = Get-NetTCPConnection -State Established -LocalPort 22, 3389 -ErrorAction SilentlyContinue
if ($conns) { $busy = $true }
$until = Get-Content "$AgentDir\busy-until" -ErrorAction SilentlyContinue
if ($until -and ([datetime]::Parse($until).ToUniversalTime() -gt $now)) { $busy = $true }

if ($busy -or -not (Test-Path $stamp)) {
  Set-Content -Path $stamp -Value $now.ToString('o')
  exit 0
}

$last = [datetime]::Parse((Get-Content $stamp)).ToUniversalTime()
if (($now - $last).TotalMinutes -lt $idleMinutes) { exit 0 }

Write-Log "idle for $([int]($now - $last).TotalMinutes)m; deallocating"
Remove-Item $stamp -Force
try {
  $h = @{ Metadata = 'true' }
  $meta = Invoke-RestMethod -Headers $h -Uri 'http://169.254.169.254/metadata/instance/compute?api-version=2021-02-01'
  $tok = Invoke-RestMethod -Headers $h -Uri 'http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&resource=https://management.azure.com/'
  $uri = "https://management.azure.com/subscriptions/$($meta.subscriptionId)/resourceGroups/$($meta.resourceGroupName)/providers/Microsoft.Compute/virtualMachines/$($meta.name)/deallocate?api-version=2024-07-01"
  Invoke-RestMethod -Method Post -Uri $uri -Headers @{ Authorization = "Bearer $($tok.access_token)" } | Out-Null
  Write-Log 'deallocate requested'
} catch {
  # No managed-identity permission: shutting down Windows still leaves the VM
  # "Stopped" (compute billed) until someone runs `winvm.sh stop`.
  Write-Log "deallocate failed ($($_.Exception.Message)); shutting down Windows instead"
  Stop-Computer -Force
}
