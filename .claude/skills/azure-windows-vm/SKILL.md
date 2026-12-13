---
name: azure-windows-vm
description: "Start, use and deallocate Ditto's on-demand Azure Windows 11 test VM (ditto-win11) to install and drive Ditto Desktop on real Windows: RDP for humans, SSH/screenshots/GUI commands for agents. Use when testing a Windows build, reproducing a Windows customer bug, or when asked to spin up / shut down the Windows box."
---

# Azure Windows test VM

**User Input**: $ARGUMENTS

Ditto keeps one Windows 11 VM in Azure (`ditto-win-test` / `ditto-win11`, `Standard_D4s_v5`, CPU only).
It costs money only while it runs, so it is **deallocated by default**. Background, prices and licensing:
[docs/windows-test-vm.md](../../../docs/windows-test-vm.md).

All commands go through `scripts/azure-win-vm/winvm.sh` (run `winvm.sh help`). It needs `az login` on the Mac.

## Rules

1. **Always deallocate a VM you started when you finish**, including on failure: `scripts/azure-win-vm/winvm.sh stop`.
   Wrap your work so `stop` runs even if a step fails. "Stopped" in the portal still bills; only "deallocated" is free.
   A human who started the VM for themselves may want it left on; ask before stopping a VM you did not start.
2. Never run `create`, `destroy` or `resize` unless the user asked for that exact thing. They change billing.
3. Never print, log or paste the admin password. `winvm.sh password` puts it on the clipboard; `autologon` pipes it over SSH.
4. Do not open RDP/SSH to the internet. `start` allows only the caller's current public IP.
5. Long runs: the VM deallocates itself after ~45 idle minutes. While no SSH/RDP connection is open
   (e.g. waiting on a long install), run `winvm.sh busy 90` first.

## Agent loop

```bash
W=scripts/azure-win-vm/winvm.sh
was="$($W state)"                          # running | deallocated | stopped | …
# Stop on exit only if it was off before this run. If it was running, starting or
# unknown, someone else may be using it: ask the user before stopping it.
# Set the trap before `start`, so a start that fails after powering on still stops it.
if [[ "$was" == deallocated || "$was" == stopped ]]; then trap '$W stop' EXIT; fi
$W start                                   # ~1-2 min; prints the IP
$W install dist/Ditto-*-win-x64.exe        # push + silent NSIS install (per-user)
$W gui '$exe = Get-ChildItem "$env:LOCALAPPDATA\Programs" -Recurse -Filter Ditto.exe | Select-Object -First 1; Start-Process $exe.FullName'
$W screenshot /tmp/win.png                 # then Read /tmp/win.png to look at it
$W ssh 'Get-Process Ditto | Select Id,MainWindowTitle'
$W ssh 'Get-ChildItem $env:APPDATA -Recurse -Filter *.log | Sort LastWriteTime | Select -Last 5 FullName'
$W pull 'C:\Users\dittoqa\AppData\Roaming\<app>\logs\main.log' /tmp/   # path from the line above
```

- `ssh <cmd>` runs PowerShell in a **non-interactive** session: good for files, registry, processes, logs, running installers.
  It cannot see or draw windows.
- `gui <cmd>` runs PowerShell inside the logged-in desktop (via the `DittoGuiRunner` scheduled task): use it to launch
  apps, click with UI Automation, and screenshot. It needs someone logged in on the desktop.
  A non-zero exit from the command makes `gui` (and `screenshot`) fail. If it times out because nobody is logged on,
  run `winvm.sh autologon` once, then `stop` + `start`.
- After a human disconnects RDP the desktop locks and screenshots go black. Run `winvm.sh console` (or have the human
  run it before disconnecting) to move the session back to the console unlocked.
- UI driving: prefer Playwright `chromium.connectOverCDP` against `Ditto.exe --remote-debugging-port=9222`
  (forward with `ssh -L 9222:127.0.0.1:9222`), and `pywinauto`/UI Automation for native dialogs (NSIS, SmartScreen, toasts).

## Human loop

```bash
scripts/azure-win-vm/winvm.sh start && scripts/azure-win-vm/winvm.sh rdp   # password is on the clipboard
# ...test...
scripts/azure-win-vm/winvm.sh stop
```

RDP needs Microsoft's **Windows App** from the Mac App Store. A CPU-only VM still has a full desktop over RDP;
the GPU size (`resize gpu`) is only for GPU-specific bugs.

## Config

Defaults live in the script; override with env vars or `~/.config/ditto/winvm.env`
(`WINVM_SUBSCRIPTION`, `WINVM_RG`, `WINVM_NAME`, `WINVM_LOCATION`, `WINVM_SIZE`, `WINVM_OS=win11|server`, …).
The admin password is stored in the macOS Keychain (`ditto-winvm`), so `rdp`, `password` and `autologon`
work only on the Mac that ran `create`. After `autologon`, the password is also stored on the VM as the
`DefaultPassword` LSA secret (never as plaintext in a file or registry value).
