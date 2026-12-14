# Moves the QA user's session to the console so the desktop stays unlocked (and
# screenshot-able) after an RDP client disconnects. tscon needs SYSTEM, so this
# runs from the DittoConsoleHandoff task. Result file: exit code, then a message.
param([string]$UserName)
$result = 'C:\ditto-agent\out\console-handoff.result'
function Finish([int]$code, [string]$msg) {
  Set-Content -Path "$result.tmp" -Value @("$code", $msg) -Encoding UTF8
  Move-Item -Force "$result.tmp" $result
  exit $code
}
$proc = Get-Process explorer -IncludeUserName -ErrorAction SilentlyContinue |
  Where-Object { $_.UserName -like "*\$UserName" } | Select-Object -First 1
if (-not $proc) { Finish 1 "$UserName has no desktop session (log on over RDP or enable autologon)" }
$id = $proc.SessionId
$out = & "$env:windir\System32\tscon.exe" $id /dest:console 2>&1 | Out-String
if ($LASTEXITCODE -ne 0) { Finish $LASTEXITCODE "tscon $id failed: $out" }
Finish 0 "session $id moved to the console"
