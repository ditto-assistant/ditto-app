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

# Generate the admin password locally and keep it only in the macOS Keychain.
ensure_password() {
  if ! security find-generic-password -s "$KEYCHAIN_SERVICE" -a "$KEYCHAIN_ACCOUNT" >/dev/null 2>&1; then
    local pw
    pw="Dt$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 22)!9"
    security add-generic-password -s "$KEYCHAIN_SERVICE" -a "$KEYCHAIN_ACCOUNT" -w "$pw" -U
    log "stored a new admin password in Keychain ($KEYCHAIN_SERVICE / $KEYCHAIN_ACCOUNT)"
  fi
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
run_command_file() {
  az_ vm run-command invoke -g "$RG" -n "$VM" --command-id RunPowerShellScript \
    --scripts @"$1" --query "value[].message" -o tsv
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

  ensure_password
  az_ group create -n "$RG" -l "$LOCATION" -o none
  az_ vm create -g "$RG" -n "$VM" -l "$LOCATION" \
    --image "$image" --size "$CPU_SIZE" \
    "${license_args[@]+"${license_args[@]}"}" \
    --security-type TrustedLaunch --enable-secure-boot true --enable-vtpm true \
    --admin-username "$ADMIN" --admin-password "$(get_password)" \
    --storage-sku "$DISK_SKU" \
    --public-ip-sku Standard --nsg-rule NONE \
    --assign-identity '[system]' \
    -o none
  log "VM created"

  # Let the VM deallocate itself when idle: scope the role to this VM only.
  local principal vm_id
  principal="$(az_ vm show -g "$RG" -n "$VM" --query identity.principalId -o tsv)"
  vm_id="$(az_ vm show -g "$RG" -n "$VM" --query id -o tsv)"
  if ! az_ role assignment create --assignee-object-id "$principal" \
    --assignee-principal-type ServicePrincipal \
    --role "Virtual Machine Contributor" --scope "$vm_id" -o none 2>/dev/null; then
    log "WARNING: could not grant the VM permission to deallocate itself (need Owner/User Access Administrator)."
    log "         The idle watcher will shut Windows down instead, which still bills compute until 'winvm stop'."
  fi

  az_ vm auto-shutdown -g "$RG" -n "$VM" --time "$SHUTDOWN_UTC" -o none
  allow_my_ip
  cmd_bootstrap
  log "done. Next: winvm.sh rdp"
}

cmd_bootstrap() {
  ensure_az
  [[ -f "$SSH_PUBKEY_FILE" ]] || die "no SSH public key at $SSH_PUBKEY_FILE"
  local tmp
  tmp="$(mktemp -t winvm-bootstrap).ps1"
  # Inline the guest scripts so Run Command needs no download.
  {
    printf "\$AdminUser = '%s'\n" "$ADMIN"
    printf "\$PublicKey = '%s'\n" "$(tr -d "\n'" <"$SSH_PUBKEY_FILE")"
    printf "\$IdleMinutes = %d\n" "$IDLE_MINUTES"
    printf "\$IdleWatchScript = @'\n%s\n'@\n" "$(cat "$GUEST_DIR/idle-watch.ps1")"
    printf "\$GuiRunnerScript = @'\n%s\n'@\n" "$(cat "$GUEST_DIR/gui-runner.ps1")"
    printf "\$ScreenshotScript = @'\n%s\n'@\n" "$(cat "$GUEST_DIR/screenshot.ps1")"
    cat "$GUEST_DIR/bootstrap.ps1"
  } >"$tmp"
  log "bootstrapping guest (OpenSSH, idle watcher, GUI runner)… this takes a few minutes"
  run_command_file "$tmp"
  rm -f "$tmp"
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
  printf '%s' "$cmd" | vm_ssh "\$c = [Console]::In.ReadToEnd(); Set-Content -Path '$AGENT_DIR\\queue\\$id.ps1' -Value \$c -Encoding UTF8; schtasks /run /tn DittoGuiRunner | Out-Null; \$o='$AGENT_DIR\\queue\\$id.done'; for(\$i=0;\$i -lt 120 -and -not (Test-Path \$o);\$i++){Start-Sleep 1}; if(Test-Path \$o){Get-Content \$o; Remove-Item \$o}else{Write-Error 'no interactive session ran the command (is someone logged in? try: winvm.sh autologon)'; exit 1}"
}

cmd_screenshot() {
  local out="${1:-winvm-$(date +%Y%m%d-%H%M%S).png}"
  local remote="$AGENT_DIR\\out\\screen.png"
  cmd_gui "& '$AGENT_DIR\\screenshot.ps1' -Path '$remote'" >/dev/null
  cmd_pull "$remote" "$out"
  echo "$out"
}

cmd_console() {
  cmd_gui "\$id = (Get-Process -Id \$PID).SessionId; tscon.exe \$id /dest:console; 'session ' + \$id + ' moved to console'"
}

cmd_autologon() {
  get_password | vm_ssh "\$p = [Console]::In.ReadLine(); & '$AGENT_DIR\\Autologon64.exe' /accepteula '$ADMIN' . \$p; 'autologon enabled for $ADMIN (stored as an LSA secret)'"
  log "takes effect on next boot: winvm.sh stop && winvm.sh start"
}

cmd_busy() {
  local minutes="${1:-60}"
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
  az_ group delete -n "$RG" --yes --no-wait
  security delete-generic-password -s "$KEYCHAIN_SERVICE" -a "$KEYCHAIN_ACCOUNT" >/dev/null 2>&1 || true
  log "deletion started"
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
