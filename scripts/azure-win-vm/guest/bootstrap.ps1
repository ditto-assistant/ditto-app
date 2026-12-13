# Guest bootstrap for the Ditto Windows 11 test VM. Runs as SYSTEM through
# `az vm run-command`. winvm.sh prepends these variables:
#   $AdminUser, $PublicKey, $IdleMinutes, $IdleWatchScript, $GuiRunnerScript,
#   $ScreenshotScript, $SetAutologonScript, $ConsoleHandoffScript
# Safe to re-run.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$AgentDir = 'C:\ditto-agent'

foreach ($d in @($AgentDir, "$AgentDir\in", "$AgentDir\out", "$AgentDir\queue")) {
  New-Item -ItemType Directory -Force -Path $d | Out-Null
}
# Only SYSTEM, Administrators and the QA user may touch the agent folder.
icacls $AgentDir /inheritance:r /grant:r 'SYSTEM:(OI)(CI)F' 'Administrators:(OI)(CI)F' "${AdminUser}:(OI)(CI)M" | Out-Null
# Native commands don't honor $ErrorActionPreference in PowerShell 5.1.
if ($LASTEXITCODE -ne 0) { throw "icacls failed on $AgentDir (exit code $LASTEXITCODE)" }

# --- OpenSSH server, PowerShell as the default shell, key-only auth --------
if ((Get-WindowsCapability -Online -Name 'OpenSSH.Server*').State -ne 'Installed') {
  Add-WindowsCapability -Online -Name 'OpenSSH.Server~~~~0.0.1.0' | Out-Null
}
Set-Service -Name sshd -StartupType Automatic
Start-Service sshd
New-ItemProperty -Path 'HKLM:\SOFTWARE\OpenSSH' -Name DefaultShell -PropertyType String -Force `
  -Value 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe' | Out-Null
$keys = 'C:\ProgramData\ssh\administrators_authorized_keys'
Set-Content -Path $keys -Value $PublicKey -Encoding ascii
icacls $keys /inheritance:r /grant 'Administrators:F' /grant 'SYSTEM:F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw "icacls failed on $keys (exit code $LASTEXITCODE)" }
$cfg = 'C:\ProgramData\ssh\sshd_config'
$text = Get-Content $cfg -Raw
if ($text -notmatch '(?m)^PasswordAuthentication no') {
  $text = $text -replace '(?m)^#?PasswordAuthentication .*$', 'PasswordAuthentication no'
  if ($text -notmatch '(?m)^PasswordAuthentication no') { $text = "PasswordAuthentication no`r`n" + $text }
  Set-Content -Path $cfg -Value $text -Encoding ascii
  Restart-Service sshd
}
if (-not (Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -DisplayName 'OpenSSH Server (sshd)' `
    -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22 | Out-Null
}

# Windows 11 defaults to Restricted, which blocks the helper scripts run over SSH.
Set-ExecutionPolicy -Scope LocalMachine -ExecutionPolicy RemoteSigned -Force

# --- Keep the desktop awake so agents can screenshot it --------------------
powercfg /change monitor-timeout-ac 0
powercfg /change standby-timeout-ac 0
New-Item -Path 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\Personalization' -Force | Out-Null
Set-ItemProperty -Path 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\Personalization' -Name NoLockScreen -Value 1 -Type DWord

# --- Agent helper scripts --------------------------------------------------
Set-Content -Path "$AgentDir\idle-watch.ps1" -Value $IdleWatchScript -Encoding UTF8
Set-Content -Path "$AgentDir\gui-runner.ps1" -Value $GuiRunnerScript -Encoding UTF8
Set-Content -Path "$AgentDir\screenshot.ps1" -Value $ScreenshotScript -Encoding UTF8
Set-Content -Path "$AgentDir\set-autologon.ps1" -Value $SetAutologonScript -Encoding UTF8
Set-Content -Path "$AgentDir\console-handoff.ps1" -Value $ConsoleHandoffScript -Encoding UTF8
Set-Content -Path "$AgentDir\idle-minutes" -Value $IdleMinutes

# Google Chrome (Ditto's local-profile features need it).
if (-not (Test-Path "$env:ProgramFiles\Google\Chrome\Application\chrome.exe")) {
  $msi = "$env:TEMP\chrome.msi"
  Invoke-WebRequest -UseBasicParsing -Uri 'https://dl.google.com/dl/chrome/install/googlechromestandaloneenterprise64.msi' -OutFile $msi
  # This runs as SYSTEM: refuse anything not validly signed by Google.
  $sig = Get-AuthenticodeSignature -FilePath $msi
  if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch '(^|, )O=Google LLC(,|$)') {
    Remove-Item $msi -Force
    throw "Chrome MSI signature check failed: $($sig.Status) $($sig.SignerCertificate.Subject)"
  }
  $p = Start-Process msiexec.exe -Wait -ArgumentList "/i `"$msi`" /qn /norestart" -PassThru
  if ($p.ExitCode -ne 0) { throw "Chrome install failed with exit code $($p.ExitCode)" }
  Remove-Item $msi -Force
}

# --- Scheduled tasks -------------------------------------------------------
# Idle watcher: SYSTEM, every 5 minutes, deallocates the VM when nobody is using it.
$idleAction = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$AgentDir\idle-watch.ps1`""
$idleTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)
$idlePrincipal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName 'DittoIdleWatch' -Action $idleAction -Trigger $idleTrigger `
  -Principal $idlePrincipal -Force | Out-Null

# GUI runner: runs inside the QA user's interactive desktop when triggered.
$guiAction = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$AgentDir\gui-runner.ps1`""
$guiPrincipal = New-ScheduledTaskPrincipal -UserId $AdminUser -LogonType Interactive -RunLevel Highest
$guiSettings = New-ScheduledTaskSettingsSet -MultipleInstances Queue -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
Register-ScheduledTask -TaskName 'DittoGuiRunner' -Action $guiAction -Principal $guiPrincipal `
  -Settings $guiSettings -Force | Out-Null

# Console handoff: tscon needs SYSTEM, so `winvm.sh console` triggers this task.
$handoffAction = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$AgentDir\console-handoff.ps1`" -UserName $AdminUser"
Register-ScheduledTask -TaskName 'DittoConsoleHandoff' -Action $handoffAction -Principal $idlePrincipal -Force | Out-Null

Write-Output 'bootstrap complete: sshd, idle watcher, GUI runner, console handoff, Chrome'

