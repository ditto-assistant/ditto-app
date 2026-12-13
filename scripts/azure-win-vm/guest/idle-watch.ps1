# Deallocates this VM after N idle minutes so it stops billing.
# "Busy" = an RDP client is connected, an SSH/RDP TCP connection is open,
# or C:\ditto-agent\busy-until is in the future (winvm.sh busy).
$ErrorActionPreference = 'Stop'
$AgentDir = 'C:\ditto-agent'
$stamp = "$AgentDir\last-active"
$log = "$AgentDir\idle-watch.log"
$idleMinutes = 0
try { $idleMinutes = [int](Get-Content "$AgentDir\idle-minutes" -ErrorAction SilentlyContinue) } catch { $idleMinutes = 0 }
if ($idleMinutes -le 0) { $idleMinutes = 45 }
$now = (Get-Date).ToUniversalTime()

function Add-IdleLog($msg) { Add-Content -Path $log -Value "$($now.ToString('o')) $msg" }
function Reset-Stamp { Set-Content -Path $stamp -Value $now.ToString('o') }

$busy = $false
# Remote Desktop: an active session named rdp-tcp#N means a client is attached.
# With nobody logged on, `query user` exits 1 and writes to stderr; run it through
# cmd so PowerShell 5.1 does not turn that into a terminating error.
$sessions = (cmd.exe /c 'query user 2>nul') -join "`n"
if ($sessions -match 'rdp-tcp#\d+\s+\d+\s+Active') { $busy = $true }
# Open SSH or RDP connections (agents running commands, file copies).
$conns = Get-NetTCPConnection -State Established -LocalPort 22, 3389 -ErrorAction SilentlyContinue
if ($conns) { $busy = $true }
# A malformed lease is ignored rather than aborting every run.
try {
  $until = Get-Content "$AgentDir\busy-until" -ErrorAction SilentlyContinue
  if ($until -and ([datetime]::Parse($until).ToUniversalTime() -gt $now)) { $busy = $true }
} catch { $until = $null }

if ($busy -or -not (Test-Path $stamp)) {
  Reset-Stamp
  exit 0
}

try {
  $last = [datetime]::Parse((Get-Content $stamp)).ToUniversalTime()
} catch {
  Reset-Stamp
  exit 0
}
# A stamp from before this boot is stale (winvm.sh stop, the nightly shutdown or
# the portal deallocated the VM): start counting idle time from now.
$boot = (Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime()
if ($last -lt $boot) {
  Reset-Stamp
  exit 0
}
if (($now - $last).TotalMinutes -lt $idleMinutes) { exit 0 }

Add-IdleLog "idle for $([int]($now - $last).TotalMinutes)m; deallocating"
# Retry transient metadata/ARM errors. The stamp is removed only once the
# deallocate request is accepted, so a failed run stays eligible on the next tick.
$deallocated = $false
for ($attempt = 1; $attempt -le 3 -and -not $deallocated; $attempt++) {
  try {
    $h = @{ Metadata = 'true' }
    $meta = Invoke-RestMethod -Headers $h -Uri 'http://169.254.169.254/metadata/instance/compute?api-version=2021-02-01'
    $tok = Invoke-RestMethod -Headers $h -Uri 'http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&resource=https://management.azure.com/'
    $uri = "https://management.azure.com/subscriptions/$($meta.subscriptionId)/resourceGroups/$($meta.resourceGroupName)/providers/Microsoft.Compute/virtualMachines/$($meta.name)/deallocate?api-version=2024-07-01"
    Invoke-RestMethod -Method Post -Uri $uri -Headers @{ Authorization = "Bearer $($tok.access_token)" } | Out-Null
    Remove-Item $stamp -Force -ErrorAction SilentlyContinue
    Add-IdleLog 'deallocate requested'
    $deallocated = $true
  } catch {
    Add-IdleLog "deallocate attempt $attempt failed ($($_.Exception.Message))"
    if ($attempt -lt 3) { Start-Sleep -Seconds (5 * $attempt) }
  }
}
if (-not $deallocated) {
  # Most likely no managed-identity permission. Shutting Windows down still leaves
  # the VM "Stopped" (compute billed) until someone runs `winvm.sh stop`; the kept
  # stamp predates the next boot, so it is reset then.
  Add-IdleLog 'deallocate failed after retries; shutting down Windows instead'
  Stop-Computer -Force
}
