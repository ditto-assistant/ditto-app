# Runs queued commands inside the interactive desktop session (Session 1+),
# where windows can be drawn, clicked and screenshotted. SSH sessions cannot.
# winvm.sh gui drops C:\ditto-agent\queue\<id>.ps1, triggers this task, and
# waits for <id>.done: first line is the exit code, the rest is the output.
$AgentDir = 'C:\ditto-agent'
Get-ChildItem "$AgentDir\queue\*.ps1" | Sort-Object Name | ForEach-Object {
  # winvm.sh gui gives up after an hour. Anything older was abandoned (e.g. the
  # runner was stopped mid-run); drop it rather than run it in a later session.
  if ($_.LastWriteTime -le (Get-Date).AddHours(-1)) {
    Remove-Item $_.FullName -Force -ErrorAction SilentlyContinue
    return
  }
  $done = [IO.Path]::ChangeExtension($_.FullName, '.done')
  $code = 1
  try {
    $out = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $_.FullName 2>&1 | Out-String
    $code = $LASTEXITCODE
    if ($null -eq $code) { $code = 1 }
  } catch {
    $out = "ERROR: $($_.Exception.Message)"
  }
  Remove-Item $_.FullName -Force
  # Write to a temp name and rename, so the waiter never reads a half-written file.
  Set-Content -Path "$done.tmp" -Value (@("$code") + $out) -Encoding UTF8
  Move-Item -Force "$done.tmp" $done
}
