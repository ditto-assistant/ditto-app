#!/usr/bin/env bash
# winvm — drive Ditto's on-demand Azure Windows 11 test VM from a Mac.
#
# The VM is meant to be deallocated (zero compute cost) except while someone is
# testing. Every command that can create or delete billable resources asks for
# confirmation unless --yes is passed.
#
# Usage: scripts/azure-win-vm/winvm.sh <command> [args]
#   create [--yes]          Create RG, VM, NSG, auto-shutdown, idle watcher (billable!)
#   bootstrap               (Re)install guest tooling via Run Command
#   start                   Start VM, allow RDP/SSH from your current IP, wait until reachable
#   stop | deallocate       Deallocate the VM (stops compute billing)
#   status                  Power state, size, IP, rough month cost
#   state                   Just the power state (running/deallocated/…), for scripts
#   rdp                     Open an RDP session in Windows App (password goes to clipboard)
#   password                Copy the admin password to the clipboard (never printed)
#   ssh [cmd...]            SSH in (PowerShell); with args, run them and exit
#   push <local> [remote]   Copy a file to the VM (default C:\ditto-agent\in\)
#   pull <remote> [local]   Copy a file from the VM
#   install <Ditto.exe>     Push an NSIS installer and run it silently
#   gui <powershell>        Run a command inside the interactive desktop session
#   screenshot [out.png]    Capture the interactive desktop to a local PNG
#   console                 Hand the RDP session back to the console (keeps desktop unlocked for agents)
#   autologon               Enable auto-logon so agents get a desktop without anyone RDP'd in
#   busy [minutes]          Tell the idle watcher not to deallocate for N minutes (default 60)
#   resize cpu|gpu          Switch between the CPU and GPU sizes (VM must be deallocated)
#   destroy [--yes]         Delete the whole resource group
#
# Config (env vars, or ~/.config/ditto/winvm.env):
#   WINVM_SUBSCRIPTION  Azure subscription id/name (default: az's current one)
#   WINVM_RG            Resource group               (default ditto-win-test)
#   WINVM_NAME          VM name                      (default ditto-win11)
#   WINVM_LOCATION      Region                       (default eastus)
#   WINVM_SIZE          CPU size                     (default Standard_D4s_v5)
#   WINVM_GPU_SIZE      GPU size                     (default Standard_NV6ads_A10_v5)
#   WINVM_ADMIN         Admin username               (default dittoqa)
#   WINVM_OS            win11 | server               (default win11; see licensing in docs/windows-test-vm.md)
#   WINVM_IMAGE         Image URN                    (default: newest Windows 11 Pro / Server 2025 desktop)
#   WINVM_DISK_SKU      OS disk SKU                  (default StandardSSD_LRS)
#   WINVM_SHUTDOWN_UTC  Nightly safety deallocate    (default 0800 = midnight PT)
#   WINVM_IDLE_MINUTES  Idle watcher threshold       (default 45)
#   WINVM_SSH_KEY       Public key to install        (default ~/.ssh/id_ed25519.pub)

set -euo pipefail

CONFIG_FILE="${WINVM_CONFIG:-$HOME/.config/ditto/winvm.env}"
# shellcheck disable=SC1090
[[ -f "$CONFIG_FILE" ]] && source "$CONFIG_FILE"

RG="${WINVM_RG:-ditto-win-test}"
VM="${WINVM_NAME:-ditto-win11}"
LOCATION="${WINVM_LOCATION:-eastus}"
CPU_SIZE="${WINVM_SIZE:-Standard_D4s_v5}"
GPU_SIZE="${WINVM_GPU_SIZE:-Standard_NV6ads_A10_v5}"
ADMIN="${WINVM_ADMIN:-dittoqa}"
DISK_SKU="${WINVM_DISK_SKU:-StandardSSD_LRS}"
OS_KIND="${WINVM_OS:-win11}"
SHUTDOWN_UTC="${WINVM_SHUTDOWN_UTC:-0800}"
IDLE_MINUTES="${WINVM_IDLE_MINUTES:-45}"
SSH_PUBKEY_FILE="${WINVM_SSH_KEY:-$HOME/.ssh/id_ed25519.pub}"
SSH_KEY_FILE="${SSH_PUBKEY_FILE%.pub}"
KEYCHAIN_SERVICE="ditto-winvm"
KEYCHAIN_ACCOUNT="$ADMIN@$VM"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GUEST_DIR="$SCRIPT_DIR/guest"
STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/ditto-winvm"
KNOWN_HOSTS="$STATE_DIR/known_hosts"
AGENT_DIR='C:\ditto-agent'

die() { echo "winvm: $*" >&2; exit 1; }
log() { echo "winvm: $*" >&2; }

need() { command -v "$1" >/dev/null 2>&1 || die "$1 is required (${2:-install it first})"; }

az_() {
  if [[ -n "${WINVM_SUBSCRIPTION:-}" ]]; then
    az "$@" --subscription "$WINVM_SUBSCRIPTION"
  else
    az "$@"
  fi
}

confirm() {
  local prompt="$1"
  [[ "${ASSUME_YES:-0}" == 1 ]] && return 0
  [[ -t 0 ]] || die "refusing to $prompt non-interactively; pass --yes"
  read -r -p "$prompt? [y/N] " reply
  [[ "$reply" =~ ^[Yy]$ ]] || die "aborted"
}

ensure_az() {
  need az "brew install azure-cli"
  az account show >/dev/null 2>&1 || die "not logged in; run: az login"
}

my_ip() {
  curl -fsS --max-time 10 https://api.ipify.org || die "could not determine your public IP"
}

vm_ip() {
  az_ vm list-ip-addresses -g "$RG" -n "$VM" \
    --query "[0].virtualMachine.network.publicIpAddresses[0].ipAddress" -o tsv
}

power_state() {
  az_ vm get-instance-view -g "$RG" -n "$VM" \
    --query "instanceView.statuses[?starts_with(code,'PowerState/')].code | [0]" -o tsv 2>/dev/null |
    sed 's#PowerState/##'
}

nsg_name() { echo "${VM}NSG"; }
role_name() { echo "Ditto WinVM self-deallocate ($RG)"; }

# Give the VM's managed identity only read + deallocate on itself, so a process
# inside the guest that grabs the token cannot run commands, resize or delete.
grant_self_deallocate() {
  local principal="$1" vm_id="$2" rg_id role def
  rg_id="${vm_id%%/providers/*}"
  role="$(role_name)"
  if [[ -z "$(az_ role definition list --custom-role-only true --name "$role" --query '[0].name' -o tsv 2>/dev/null)" ]]; then
    def="$(mktemp "${TMPDIR:-/tmp}/winvm-role.XXXXXX")"
    cat >"$def" <<JSON
{
  "Name": "$role",
  "Description": "Lets the Ditto Windows test VM deallocate itself when idle.",
  "Actions": [
    "Microsoft.Compute/virtualMachines/read",
    "Microsoft.Compute/virtualMachines/deallocate/action"
  ],
  "AssignableScopes": ["$rg_id"]
}
JSON
    az_ role definition create --role-definition @"$def" -o none 2>/dev/null || {
      rm -f "$def"
      return 1
    }
    rm -f "$def"
  fi
  # New role definitions take a little while to replicate.
  local tries=6
  while ((tries-- > 0)); do
    az_ role assignment create --assignee-object-id "$principal" \
      --assignee-principal-type ServicePrincipal \
      --role "$role" --scope "$vm_id" -o none 2>/dev/null && return 0
    sleep 10
  done
  return 1
}

# Generate the admin password locally and keep it only in the macOS Keychain.
ensure_password() {
  if ! security find-generic-password -s "$KEYCHAIN_SERVICE" -a "$KEYCHAIN_ACCOUNT" >/dev/null 2>&1; then
    local pw
    pw="Dt$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 22)!9"
    # `security -i` reads the command from stdin, so the password is never in argv.
    # (pw is [A-Za-z0-9] plus fixed "Dt"/"!9", so it needs no escaping inside quotes.)
    security -i >/dev/null <<SEC || die "could not store the admin password in Keychain"
add-generic-password -s "$KEYCHAIN_SERVICE" -a "$KEYCHAIN_ACCOUNT" -w "$pw" -U
SEC
    pw=""
    # Interactive mode does not always report a failed command; confirm it stuck.
    security find-generic-password -s "$KEYCHAIN_SERVICE" -a "$KEYCHAIN_ACCOUNT" >/dev/null 2>&1 ||
      die "could not store the admin password in Keychain"
    log "stored a new admin password in Keychain ($KEYCHAIN_SERVICE / $KEYCHAIN_ACCOUNT)"
  fi
}

# Write the password to a private temp file for `az ... --admin-password @file`,
# so it never appears in a process argument list. Caller removes the file.
password_file() {
  local f
  f="$(mktemp "${TMPDIR:-/tmp}/winvm-pw.XXXXXX")"
  chmod 600 "$f"
  get_password | tr -d '\n' >"$f"
  echo "$f"
}

get_password() {
  security find-generic-password -s "$KEYCHAIN_SERVICE" -a "$KEYCHAIN_ACCOUNT" -w 2>/dev/null ||
    die "no password in Keychain for $KEYCHAIN_ACCOUNT"
}

default_image() {
  if [[ "$OS_KIND" == server ]]; then
    echo "MicrosoftWindowsServer:WindowsServer:2025-datacenter-azure-edition:latest"
    return
  fi
  # Newest Windows 11 Pro SKU (e.g. win11-25h2-pro). See docs/windows-test-vm.md
  # for the multitenant hosting rights this requires.
  local sku
  sku="$(az_ vm image list-skus -l "$LOCATION" -p MicrosoftWindowsDesktop -f windows-11 \
    --query "[?ends_with(name,'-pro')].name" -o tsv | sort -V | tail -1)"
  [[ -n "$sku" ]] || die "could not find a Windows 11 Pro image in $LOCATION"
  echo "MicrosoftWindowsDesktop:windows-11:$sku:latest"
}

allow_my_ip() {
  local ip
  ip="$(my_ip)"
  for spec in "rdp 3389 1000" "ssh 22 1010"; do
    # shellcheck disable=SC2086
    set -- $spec
    az_ network nsg rule create -g "$RG" --nsg-name "$(nsg_name)" -n "allow-$1-me" \
      --priority "$3" --direction Inbound --access Allow --protocol Tcp \
      --source-address-prefixes "$ip/32" --destination-port-ranges "$2" -o none
  done
  log "RDP/SSH open to $ip only"
}

ssh_opts() {
  mkdir -p "$STATE_DIR"
  printf '%s\n' -i "$SSH_KEY_FILE" -o "UserKnownHostsFile=$KNOWN_HOSTS" \
    -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15 -o ServerAliveInterval=30
}

vm_ssh() {
  local ip opts=()
  ip="$(vm_ip)"
  [[ -n "$ip" ]] || die "VM has no public IP (is it running?)"
  while IFS= read -r o; do opts+=("$o"); done < <(ssh_opts)
  # shellcheck disable=SC2029 # the remote command is meant to be sent verbatim
  ssh "${opts[@]}" "$ADMIN@$ip" "$@"
}

vm_scp() {
  local opts=()
  while IFS= read -r o; do opts+=("$o"); done < <(ssh_opts)
  scp "${opts[@]}" "$@"
}

wait_port() {
  local ip="$1" port="$2" tries=60
  while ((tries-- > 0)); do
    nc -z -G 3 "$ip" "$port" >/dev/null 2>&1 && return 0
    sleep 5
  done
  return 1
}

# Run a PowerShell file on the VM via the Azure agent (no network access needed).
# Run Command can return success while the guest script failed, so fail on any
# "/failed" component status, and let callers check for their own success marker.
run_command_file() {
  need python3
  local out
  out="$(az_ vm run-command invoke -g "$RG" -n "$VM" --command-id RunPowerShellScript \
    --scripts @"$1" -o json)"
  python3 -c '
import json, sys
res = json.load(sys.stdin)
failed = False
messages = []
for v in res.get("value", []):
    msg = (v.get("message") or "").strip()
    if msg:
        messages.append(msg)
    if str(v.get("code", "")).endswith("/failed"):
        failed = True
# stdout is captured by callers (they look for markers); on failure also show
# the messages on stderr, since the caller exits before printing its capture.
for msg in messages:
    print(msg)
    if failed:
        print(msg, file=sys.stderr)
sys.exit(1 if failed else 0)
' <<<"$out" || die "run-command reported a failed status on $VM (output above)"
}

create_failed() {
  log "create did not finish; deallocating $VM so it stops billing"
  log "fix the error above, then: winvm.sh start && winvm.sh bootstrap (or winvm.sh destroy)"
  if ! az_ vm deallocate -g "$RG" -n "$VM" --no-wait -o none 2>/dev/null; then
    # Nothing to warn about if the VM was never created.
    if az_ vm show -g "$RG" -n "$VM" -o none 2>/dev/null; then
      log "WARNING: could not deallocate $VM; it may still be running and billing."
      log "         Run 'winvm.sh stop', or deallocate/delete it in the Azure portal."
    fi
  fi
}

cmd_create() {
  ensure_az
  need openssl
  [[ -f "$SSH_PUBKEY_FILE" ]] || die "no SSH public key at $SSH_PUBKEY_FILE (ssh-keygen -t ed25519)"
  local image="${WINVM_IMAGE:-}" license_args=() license_note
  [[ -n "$image" ]] || image="$(default_image)"
  case "$OS_KIND" in
  win11)
    license_args=(--license-type Windows_Client)
    license_note="Windows_Client: you attest Windows 11 multitenant hosting rights (base compute rate)"
    ;;
  server) license_note="pay-as-you-go Windows Server license included in the hourly rate" ;;
  *) die "WINVM_OS must be win11 or server" ;;
  esac

  cat >&2 <<EOF
About to create billable Azure resources:
  subscription  $(az_ account show --query name -o tsv)
  group         $RG ($LOCATION)
  vm            $VM  size=$CPU_SIZE  image=$image
  disk          127 GiB $DISK_SKU   (billed while deallocated)
  public ip     Standard static   (billed while deallocated)
  license       $license_note
  safety        nightly deallocate at ${SHUTDOWN_UTC} UTC + idle deallocate after ${IDLE_MINUTES}m
EOF
  confirm "Create these resources"

  # Refuse to touch an existing VM: the failure cleanup below deallocates $VM,
  # which must never hit a machine from an earlier run that someone is using.
  # Plain assignments, not $(…) inside [[ ]], so a failed lookup stops us (set -e)
  # before the trap below exists.
  local group_exists existing
  group_exists="$(az_ group exists -n "$RG")"
  if [[ "$group_exists" == true ]]; then
    existing="$(az_ vm list -g "$RG" --query "[?name=='$VM'].name | [0]" -o tsv)"
    [[ -z "$existing" ]] || die "$VM already exists in $RG; use 'winvm.sh bootstrap' to re-run setup, or 'destroy' first"
  fi

  ensure_password
  az_ group create -n "$RG" -l "$LOCATION" -o none
  # Create the NSG first with no allow rules; allow_my_ip adds caller-only rules.
  az_ network nsg create -g "$RG" -n "$(nsg_name)" -l "$LOCATION" -o none

  local pwfile
  pwfile="$(password_file)"
  # From here on a failure must not leave a running VM without its safety nets
  # (nightly shutdown, idle watcher). The deallocate is a no-op if nothing exists.
  # shellcheck disable=SC2064 # expand pwfile now: it is local
  trap "rm -f '$pwfile'; create_failed" EXIT
  az_ vm create -g "$RG" -n "$VM" -l "$LOCATION" \
    --image "$image" --size "$CPU_SIZE" \
    "${license_args[@]+"${license_args[@]}"}" \
    --security-type TrustedLaunch --enable-secure-boot true --enable-vtpm true \
    --admin-username "$ADMIN" --admin-password @"$pwfile" \
    --storage-sku "$DISK_SKU" \
    --public-ip-sku Standard --nsg "$(nsg_name)" \
    --assign-identity '[system]' \
    -o none
  rm -f "$pwfile"
  log "VM created"

  local principal vm_id
  principal="$(az_ vm show -g "$RG" -n "$VM" --query identity.principalId -o tsv)"
  vm_id="$(az_ vm show -g "$RG" -n "$VM" --query id -o tsv)"
  if ! grant_self_deallocate "$principal" "$vm_id"; then
    log "WARNING: could not grant the VM permission to deallocate itself (need Owner/User Access Administrator)."
    log "         The idle watcher will shut Windows down instead, which still bills compute until 'winvm stop'."
  fi

  az_ vm auto-shutdown -g "$RG" -n "$VM" --time "$SHUTDOWN_UTC" -o none
  allow_my_ip
  cmd_bootstrap
  trap - EXIT
  log "done. Next: winvm.sh rdp"
}

cmd_bootstrap() {
  ensure_az
  [[ -f "$SSH_PUBKEY_FILE" ]] || die "no SSH public key at $SSH_PUBKEY_FILE"
  [[ "$ADMIN" =~ ^[A-Za-z][A-Za-z0-9_-]{0,19}$ ]] || die "WINVM_ADMIN must be a plain Windows user name"
  [[ "$IDLE_MINUTES" =~ ^[0-9]+$ ]] || die "WINVM_IDLE_MINUTES must be a whole number"
  local public_key
  public_key="$(single_public_key "$SSH_PUBKEY_FILE")"
  (
    tmp="$(mktemp "${TMPDIR:-/tmp}/winvm-bootstrap.XXXXXX")"
    trap 'rm -f "$tmp"' EXIT
    render_bootstrap "$public_key" >"$tmp"
    log "bootstrapping guest (OpenSSH, idle watcher, GUI runner)… this takes a few minutes"
    out="$(run_command_file "$tmp")"
    printf '%s\n' "$out" >&2
    grep -q 'bootstrap complete' <<<"$out" || die "bootstrap did not report completion (output above)"
  )
}

# Exactly one non-comment key line; quotes are stripped for the PowerShell literal.
single_public_key() {
  local key
  key="$(awk 'NF && $1 !~ /^#/ { if (++n > 1) exit 1; print } END { if (n != 1) exit 1 }' "$1")" ||
    die "$1 must contain exactly one public key"
  printf '%s' "$key" | tr -d "'\r"
}

# Inline the guest scripts so Run Command needs no download.
render_bootstrap() {
  printf "\$AdminUser = '%s'\n" "$ADMIN"
  printf "\$PublicKey = '%s'\n" "$1"
  printf "\$IdleMinutes = %d\n" "$IDLE_MINUTES"
  local name var
  for name in idle-watch gui-runner screenshot set-autologon console-handoff; do
    case "$name" in
    idle-watch) var=IdleWatchScript ;;
    gui-runner) var=GuiRunnerScript ;;
    screenshot) var=ScreenshotScript ;;
    set-autologon) var=SetAutologonScript ;;
    console-handoff) var=ConsoleHandoffScript ;;
    esac
    # Base64, not a here-string: guest scripts may contain their own '@ lines.
    printf "\$%s = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('%s'))\n" \
      "$var" "$(base64 <"$GUEST_DIR/$name.ps1" | tr -d '\n')"
  done
  cat "$GUEST_DIR/bootstrap.ps1"
}

cmd_start() {
  ensure_az
  local state
  state="$(power_state)"
  if [[ "$state" != running ]]; then
    log "starting $VM (was: ${state:-unknown})"
    az_ vm start -g "$RG" -n "$VM" -o none
  fi
  allow_my_ip
  local ip
  ip="$(vm_ip)"
  log "waiting for RDP on $ip…"
  wait_port "$ip" 3389 || die "RDP did not come up on $ip"
  log "ready: $ip  (winvm.sh rdp | ssh | stop)"
  echo "$ip"
}

cmd_stop() {
  ensure_az
  log "deallocating $VM (compute billing stops when this finishes)"
  az_ vm deallocate -g "$RG" -n "$VM" -o none
  log "deallocated"
}

# Prints only the power state (running, deallocated, stopped, starting, …), for scripts.
cmd_state() {
  ensure_az
  local state
  # For scripts: a failed lookup prints "unknown" (and exits 0) rather than nothing.
  state="$(power_state || true)"
  echo "${state:-unknown}"
}

cmd_status() {
  ensure_az
  local state size
  state="$(power_state)"
  size="$(az_ vm show -g "$RG" -n "$VM" --query hardwareProfile.vmSize -o tsv)"
  echo "vm:     $VM ($RG)"
  echo "state:  ${state:-unknown}"
  echo "size:   $size"
  [[ "$state" == running ]] && echo "ip:     $(vm_ip)"
  echo "note:   'stopped' (not 'deallocated') still bills compute; run winvm.sh stop"
}

cmd_password() {
  need pbcopy
  get_password | tr -d '\n' | pbcopy
  log "admin password for $ADMIN copied to clipboard"
}

cmd_rdp() {
  ensure_az
  local ip rdp
  ip="$(vm_ip)"
  [[ -n "$ip" ]] || die "VM is not running; run winvm.sh start"
  mkdir -p "$STATE_DIR"
  rdp="$STATE_DIR/$VM.rdp"
  cat >"$rdp" <<EOF
full address:s:$ip:3389
username:s:$ADMIN
prompt for credentials on client:i:1
screen mode id:i:2
dynamic resolution:i:1
use multimon:i:0
redirectclipboard:i:1
audiomode:i:0
EOF
  cmd_password
  open "$rdp"
  log "opened Windows App; paste the password when prompted"
}

cmd_ssh() { vm_ssh "$@"; }

# Windows paths use backslashes; scp wants forward slashes.
# shellcheck disable=SC1003
cmd_push() {
  local src="${1:?local file}" dst="${2:-$AGENT_DIR\\in\\}"
  vm_scp "$src" "$ADMIN@$(vm_ip):$(printf '%s' "$dst" | tr '\\' '/')"
}

# shellcheck disable=SC1003
cmd_pull() {
  local src="${1:?remote file}" dst="${2:-.}"
  vm_scp "$ADMIN@$(vm_ip):$(printf '%s' "$src" | tr '\\' '/')" "$dst"
}

cmd_install() {
  local exe="${1:?path to Ditto-*-win-x64.exe}"
  local name
  name="$(basename "$exe")"
  [[ "$name" =~ ^[A-Za-z0-9._+-]+\.exe$ ]] || die "installer name must be a plain .exe file name: $name"
  cmd_push "$exe" "$AGENT_DIR\\in\\$name"
  log "installing $name silently"
  vm_ssh "Start-Process -Wait -FilePath '$AGENT_DIR\\in\\$name' -ArgumentList '/S'; Get-ChildItem \"\$env:LOCALAPPDATA\\Programs\" | Select-Object Name"
}

# Queue a command for the scheduled task that runs inside the logged-on desktop.
cmd_gui() {
  [[ $# -gt 0 ]] || die "usage: winvm.sh gui <powershell command>"
  local id cmd
  id="$(date +%s)-$RANDOM"
  cmd="$*"
  # The runner writes "<exit code>" on the first line of <id>.done, then the output.
  # Wait up to an hour: the task queues behind a running instance (30-min limit each).
  printf '%s' "$cmd" | vm_ssh "\$c = [Console]::In.ReadToEnd(); Set-Content -Path '$AGENT_DIR\\queue\\$id.ps1' -Value \$c -Encoding UTF8; schtasks /run /tn DittoGuiRunner | Out-Null; \$o='$AGENT_DIR\\queue\\$id.done'; for(\$i=0;\$i -lt 3600 -and -not (Test-Path \$o);\$i++){Start-Sleep 1}; if(-not (Test-Path \$o)){Write-Error 'timed out waiting for the GUI command (is anyone logged on to the desktop? try: winvm.sh autologon)'; exit 124}; \$lines = @(Get-Content \$o); Remove-Item \$o; \$lines | Select-Object -Skip 1; exit [int]\$lines[0]"
}

cmd_screenshot() {
  local out="${1:-winvm-$(date +%Y%m%d-%H%M%S).png}"
  local remote="$AGENT_DIR\\out\\screen.png"
  # cmd_gui fails (and set -e stops us) if the capture failed, so we never pull a stale image.
  cmd_gui "Remove-Item -ErrorAction SilentlyContinue '$remote'; & '$AGENT_DIR\\screenshot.ps1' -Path '$remote'; if (-not \$?) { exit 1 }" >/dev/null
  cmd_pull "$remote" "$out"
  echo "$out"
}

# tscon needs SYSTEM, so this triggers the DittoConsoleHandoff task (runs as SYSTEM).
cmd_console() {
  vm_ssh "\$r='$AGENT_DIR\\out\\console-handoff.result'; Remove-Item -ErrorAction SilentlyContinue \$r; schtasks /run /tn DittoConsoleHandoff | Out-Null; for(\$i=0;\$i -lt 60 -and -not (Test-Path \$r);\$i++){Start-Sleep 1}; if(-not (Test-Path \$r)){Write-Error 'console handoff did not finish'; exit 1}; \$lines = @(Get-Content \$r); \$lines | Select-Object -Skip 1; exit [int]\$lines[0]"
}

cmd_autologon() {
  # The password travels on stdin only; set-autologon.ps1 stores it as an LSA secret
  # without passing it to any other process.
  get_password | vm_ssh "& '$AGENT_DIR\\set-autologon.ps1' -UserName '$ADMIN'"
  log "takes effect on next boot: winvm.sh stop && winvm.sh start"
}

cmd_busy() {
  local minutes="${1:-60}"
  [[ "$minutes" =~ ^[0-9]{1,4}$ ]] || die "usage: winvm.sh busy [minutes]"
  vm_ssh "Set-Content -Path '$AGENT_DIR\\busy-until' -Value ((Get-Date).ToUniversalTime().AddMinutes($minutes).ToString('o'))"
  log "idle watcher paused for $minutes minutes"
}

cmd_resize() {
  ensure_az
  local target
  case "${1:-}" in
  cpu) target="$CPU_SIZE" ;;
  gpu) target="$GPU_SIZE" ;;
  *) die "usage: winvm.sh resize cpu|gpu" ;;
  esac
  [[ "$(power_state)" == deallocated ]] || die "deallocate first: winvm.sh stop"
  az_ vm resize -g "$RG" -n "$VM" --size "$target" -o none
  if [[ "$1" == gpu ]]; then
    az_ vm extension set -g "$RG" --vm-name "$VM" --name NvidiaGpuDriverWindows \
      --publisher Microsoft.HpcCompute -o none --no-wait || true
    log "GPU driver extension queued; it installs on next start"
  fi
  log "resized to $target"
}

cmd_destroy() {
  ensure_az
  log "this deletes resource group $RG and EVERYTHING in it (VM, disk, IP)"
  confirm "Delete resource group $RG"
  log "deleting (takes a few minutes)…"
  az_ group delete -n "$RG" --yes
  # Only forget the password once the VM is really gone.
  security delete-generic-password -s "$KEYCHAIN_SERVICE" -a "$KEYCHAIN_ACCOUNT" >/dev/null 2>&1 || true
  az_ role definition delete --name "$(role_name)" -o none 2>/dev/null || true
  log "deleted"
}

main() {
  local args=()
  for a in "$@"; do
    if [[ "$a" == --yes || "$a" == -y ]]; then ASSUME_YES=1; else args+=("$a"); fi
  done
  set -- "${args[@]+"${args[@]}"}"
  local cmd="${1:-help}"
  shift || true
  case "$cmd" in
  create) cmd_create "$@" ;;
  bootstrap) cmd_bootstrap "$@" ;;
  start | up) cmd_start "$@" ;;
  stop | deallocate | down) cmd_stop "$@" ;;
  status) cmd_status "$@" ;;
  state) cmd_state "$@" ;;
  rdp) cmd_rdp "$@" ;;
  password) cmd_password "$@" ;;
  ssh) cmd_ssh "$@" ;;
  push) cmd_push "$@" ;;
  pull) cmd_pull "$@" ;;
  install) cmd_install "$@" ;;
  gui) cmd_gui "$@" ;;
  screenshot) cmd_screenshot "$@" ;;
  console) cmd_console "$@" ;;
  autologon) cmd_autologon "$@" ;;
  busy) cmd_busy "$@" ;;
  resize) cmd_resize "$@" ;;
  destroy) cmd_destroy "$@" ;;
  help | -h | --help) sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) die "unknown command: $cmd (try: winvm.sh help)" ;;
  esac
}

main "$@"
