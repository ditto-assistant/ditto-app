# Runs queued commands inside the interactive desktop session (Session 1+),
# where windows can be drawn, clicked and screenshotted. SSH sessions cannot.
# winvm.sh gui drops C:\ditto-agent\queue\<id>.ps1, triggers this task, and
# waits for <id>.done.
$AgentDir = 'C:\ditto-agent'
Get-ChildItem "$AgentDir\queue\*.ps1" | Sort-Object Name | ForEach-Object {
  $done = [IO.Path]::ChangeExtension($_.FullName, '.done')
  try {
    $out = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $_.FullName 2>&1 | Out-String
  } catch {
    $out = "ERROR: $($_.Exception.Message)"
  }
  Remove-Item $_.FullName -Force
  Set-Content -Path $done -Value $out -Encoding UTF8
}
