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
# Timestamps are written with ToString('o'); parse them culture-independently.
$inv = [Globalization.CultureInfo]::InvariantCulture
$rt = [Globalization.DateTimeStyles]::RoundtripKind
function Reset-Stamp { Set-Content -Path $stamp -Value $now.ToString('o') }

$busy = $false
# Remote Desktop: a session on an RDP-Tcp#N station in the WTSActive state means
# a client is attached. Read it from the WTS API, not `query user`, whose state
# column is localized; disconnected sessions are not WTSActive, so they don't count.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DittoWts {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct WTS_SESSION_INFO { public int SessionId; public string pWinStationName; public int State; }
  [DllImport("wtsapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool WTSEnumerateSessionsW(IntPtr server, int reserved, int version, out IntPtr info, out int count);
  [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr memory);
  public static bool RdpClientActive() {
    IntPtr info; int count;
    if (!WTSEnumerateSessionsW(IntPtr.Zero, 0, 1, out info, out count)) {
      throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    }
    try {
      int size = Marshal.SizeOf(typeof(WTS_SESSION_INFO));
      for (int i = 0; i < count; i++) {
        var s = (WTS_SESSION_INFO)Marshal.PtrToStructure(new IntPtr(info.ToInt64() + i * size), typeof(WTS_SESSION_INFO));
        bool rdp = s.pWinStationName != null && s.pWinStationName.StartsWith("RDP-Tcp#", StringComparison.OrdinalIgnoreCase);
        if (rdp && s.State == 0 /* WTSActive */) { return true; }
      }
      return false;
    } finally { WTSFreeMemory(info); }
  }
}
'@
try {
  if ([DittoWts]::RdpClientActive()) { $busy = $true }
} catch {
  # If sessions can't be read, err on the side of not deallocating this run.
  Add-IdleLog "could not enumerate sessions ($($_.Exception.Message)); treating as busy"
  $busy = $true
}
# Open SSH or RDP connections (agents running commands, file copies).
$conns = Get-NetTCPConnection -State Established -LocalPort 22, 3389 -ErrorAction SilentlyContinue
if ($conns) { $busy = $true }
# A malformed lease is ignored rather than aborting every run.
try {
  $until = Get-Content "$AgentDir\busy-until" -ErrorAction SilentlyContinue
  if ($until -and ([datetime]::Parse($until, $inv, $rt).ToUniversalTime() -gt $now)) { $busy = $true }
} catch { $until = $null }

if ($busy -or -not (Test-Path $stamp)) {
  Reset-Stamp
  exit 0
}

try {
  $last = [datetime]::Parse((Get-Content $stamp), $inv, $rt).ToUniversalTime()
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
