#!/usr/bin/env bash
# Checks are single-quoted on purpose: check() evals them after each run.
# shellcheck disable=SC2016
# Offline tests for winvm.sh. `az`, `security`, `curl`, `ssh` and `scp` are stubs
# on PATH, so nothing touches Azure or the network. When `pwsh` is installed,
# the guest scripts and the rendered bootstrap are also parsed as PowerShell.
#
#   bash scripts/azure-win-vm/tests/winvm.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WINVM="$HERE/../winvm.sh"
GUEST="$HERE/../guest"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/winvm-test.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
SECRET='Dt-test-secret-Pw123'
pass=0
fail=0

ok() { pass=$((pass + 1)); echo "ok   $*"; }
bad() { fail=$((fail + 1)); echo "FAIL $*"; }
check() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }

mkdir -p "$WORK/bin" "$WORK/home/.ssh"
export HOME="$WORK/home" XDG_STATE_HOME="$WORK/state" TMPDIR="$WORK"
export WINVM_CONFIG="$WORK/none.env"
echo 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample test@example' >"$HOME/.ssh/id_ed25519.pub"
touch "$HOME/.ssh/id_ed25519"

# Every stub appends its argv (one call per line) to $WORK/calls.
cat >"$WORK/bin/az" <<'EOF'
#!/usr/bin/env bash
echo "az $*" >>"$WORK/calls"
args="$*"
if [[ -n "${MOCK_FAIL:-}" && "$args" == *"$MOCK_FAIL"* ]]; then echo "mock failure: $MOCK_FAIL" >&2; exit 1; fi
prev=""
for a in "$@"; do
  # Record what az would read from @file arguments, then make sure the file is private.
  if [[ "$prev" == --admin-password && "$a" == @* ]]; then
    cat "${a#@}" >"$WORK/admin-password-file"
    stat -c %a "${a#@}" 2>/dev/null >"$WORK/admin-password-mode" || stat -f %Lp "${a#@}" >"$WORK/admin-password-mode"
  fi
  if [[ "$prev" == --scripts && "$a" == @* ]]; then cp "${a#@}" "$WORK/rendered-bootstrap.ps1"; fi
  if [[ "$prev" == --role-definition && "$a" == @* ]]; then cp "${a#@}" "$WORK/role.json"; fi
  prev="$a"
done
case "$args" in
"account show"*) echo "Test Subscription" ;;
*"vm image list-skus"*) printf 'win11-24h2-pro\nwin11-25h2-pro\n' ;;
*"identity.principalId"*) echo "00000000-0000-0000-0000-000000000001" ;;
*"vm show"*"--query id"*) echo "/subscriptions/sub/resourceGroups/ditto-win-test/providers/Microsoft.Compute/virtualMachines/ditto-win11" ;;
*"role definition list"*) echo "" ;;
*"vm run-command invoke"*)
  ok_json='{"value":[{"code":"ComponentStatus/StdOut/succeeded","message":"bootstrap complete: test"},{"code":"ComponentStatus/StdErr/succeeded","message":""}]}'
  printf '%s\n' "${MOCK_RUNCMD:-$ok_json}"
  ;;
*"get-instance-view"*) echo "PowerState/${MOCK_POWER:-running}" ;;
*"list-ip-addresses"*) echo "198.51.100.10" ;;
esac
exit 0
EOF
cat >"$WORK/bin/security" <<EOF
#!/usr/bin/env bash
echo "security \$*" >>"\$WORK/calls"
case "\$1" in
find-generic-password) [[ " \$* " == *" -w "* ]] && echo '$SECRET'; exit 0 ;;
esac
exit 0
EOF
cat >"$WORK/bin/curl" <<'EOF'
#!/usr/bin/env bash
echo "curl $*" >>"$WORK/calls"
echo "203.0.113.7"
EOF
cat >"$WORK/bin/ssh" <<'EOF'
#!/usr/bin/env bash
echo "ssh $*" >>"$WORK/calls"
cat >"$WORK/ssh-stdin"
exit "${MOCK_SSH_EXIT:-0}"
EOF
cp "$WORK/bin/ssh" "$WORK/bin/scp"
sed -i.bak 's/^echo "ssh/echo "scp/' "$WORK/bin/scp" && rm -f "$WORK/bin/scp.bak"
chmod +x "$WORK/bin/"*
export WORK PATH="$WORK/bin:$PATH"

run() { : >"$WORK/calls"; bash "$WINVM" "$@" </dev/null >"$WORK/out" 2>&1; }
calls() { cat "$WORK/calls"; }
line_of() { grep -n -- "$1" "$WORK/calls" | head -1 | cut -d: -f1; }

# --- create: NSG before VM, caller-only rules, no secret in argv -----------
if run create --yes; then ok "create succeeds with stubs"; else bad "create succeeds with stubs: $(cat "$WORK/out")"; fi
check "NSG is created before the VM" '[[ -n "$(line_of "network nsg create")" && "$(line_of "network nsg create")" -lt "$(line_of "vm create")" ]]'
check "VM is attached to the named NSG" 'grep -q -- "vm create .*--nsg ditto-win11NSG" "$WORK/calls"'
check "create never passes --nsg-rule NONE" '! grep -q -- "--nsg-rule NONE" "$WORK/calls"'
check "rules allow only the caller IP" '[[ "$(grep -c -- "--source-address-prefixes 203.0.113.7/32" "$WORK/calls")" == 2 ]]'
check "password is not in any az/ssh argv" '! grep -q -- "$SECRET" "$WORK/calls"'
check "password reaches az through an @file" '[[ "$(cat "$WORK/admin-password-file")" == "$SECRET" ]]'
check "password file is mode 600" '[[ "$(cat "$WORK/admin-password-mode")" == 600 ]]'
check "password temp file is removed" '! ls "$WORK"/winvm-pw.* >/dev/null 2>&1'
check "bootstrap temp file is removed" '! ls "$WORK"/winvm-bootstrap.* >/dev/null 2>&1'
check "custom role grants only read + deallocate" 'python3 -c "import json,sys; a=json.load(open(sys.argv[1]))[\"Actions\"]; sys.exit(0 if sorted(a)==[\"Microsoft.Compute/virtualMachines/deallocate/action\",\"Microsoft.Compute/virtualMachines/read\"] else 1)" "$WORK/role.json"'
check "no Virtual Machine Contributor grant" '! grep -q "Virtual Machine Contributor" "$WORK/calls"'
check "role is assigned at the VM scope" 'grep -q -- "role assignment create .*--scope /subscriptions/sub/resourceGroups/ditto-win-test/providers/Microsoft.Compute/virtualMachines/ditto-win11" "$WORK/calls"'
check "successful create does not deallocate" '! grep -q "vm deallocate" "$WORK/calls"'
check "Windows 11 uses the newest Pro image" 'grep -q -- "--image MicrosoftWindowsDesktop:windows-11:win11-25h2-pro:latest" "$WORK/calls"'
check "rendered bootstrap carries exactly one key" '[[ "$(grep -c "^\$PublicKey = " "$WORK/rendered-bootstrap.ps1")" == 1 ]]'

# --- create failure after the VM exists deallocates it --------------------
if MOCK_FAIL="vm auto-shutdown" run create --yes; then bad "create fails when auto-shutdown fails"; else ok "create fails when auto-shutdown fails"; fi
check "failed create deallocates the VM" 'grep -q "vm deallocate -g ditto-win-test -n ditto-win11 --no-wait" "$WORK/calls"'
check "failed create still removes the password file" '! ls "$WORK"/winvm-pw.* >/dev/null 2>&1'

# --- bootstrap: Run Command failure and missing marker --------------------
if MOCK_RUNCMD='{"value":[{"code":"ComponentStatus/StdOut/failed","message":"boom"}]}' run bootstrap; then
  bad "bootstrap fails on a /failed component status"
else ok "bootstrap fails on a /failed component status"; fi
if MOCK_RUNCMD='{"value":[{"code":"ComponentStatus/StdOut/succeeded","message":"half done"},{"code":"ComponentStatus/StdErr/succeeded","message":"Add-WindowsCapability : error"}]}' run bootstrap; then
  bad "bootstrap fails without the completion marker"
else ok "bootstrap fails without the completion marker"; fi
check "failed bootstrap removes its temp file" '! ls "$WORK"/winvm-bootstrap.* >/dev/null 2>&1'

# --- public key validation ------------------------------------------------
cp "$HOME/.ssh/id_ed25519.pub" "$WORK/one.pub"
cat "$WORK/one.pub" "$WORK/one.pub" >"$WORK/two.pub"
if WINVM_SSH_KEY="$WORK/two.pub" run bootstrap; then bad "rejects a key file with two keys"; else ok "rejects a key file with two keys"; fi
check "multi-key error is clear" 'grep -q "must contain exactly one public key" "$WORK/out"'
printf '# comment\n\n%s\n' "$(cat "$WORK/one.pub")" >"$WORK/commented.pub"
if WINVM_SSH_KEY="$WORK/commented.pub" run bootstrap; then ok "accepts one key with comments/blank lines"; else bad "accepts one key with comments/blank lines: $(cat "$WORK/out")"; fi

# --- input validation -----------------------------------------------------
if run busy "5; Remove-Item C:\\"; then bad "busy rejects non-numeric minutes"; else ok "busy rejects non-numeric minutes"; fi
check "rejected busy never reaches ssh" '! grep -q "^ssh" "$WORK/calls"'
if run busy 30; then ok "busy accepts a number"; else bad "busy accepts a number"; fi
touch "$WORK/Ditto';calc;'.exe"
if run install "$WORK/Ditto';calc;'.exe"; then bad "install rejects quotes in the file name"; else ok "install rejects quotes in the file name"; fi
check "rejected install never copies" '! grep -q "^scp" "$WORK/calls"'

# --- autologon: password only on stdin ------------------------------------
if run autologon; then ok "autologon runs"; else bad "autologon runs: $(cat "$WORK/out")"; fi
check "autologon password is not in ssh argv" '! grep -q -- "$SECRET" "$WORK/calls"'
check "autologon password goes over stdin" '[[ "$(cat "$WORK/ssh-stdin")" == "$SECRET" ]]'
check "autologon no longer uses Autologon64.exe" '! grep -q Autologon64 "$WORK/calls"'

# --- gui/screenshot propagate failure -------------------------------------
if MOCK_SSH_EXIT=3 run screenshot "$WORK/shot.png"; then bad "screenshot fails when the GUI command fails"; else ok "screenshot fails when the GUI command fails"; fi
check "failed screenshot does not pull a stale image" '! grep -q "^scp" "$WORK/calls"'
if run console; then ok "console runs"; else bad "console runs"; fi
check "console uses the SYSTEM handoff task" 'grep -q "DittoConsoleHandoff" "$WORK/calls"'

# --- destroy waits before forgetting the password -------------------------
run destroy --yes || true
check "destroy waits for the group delete" 'grep -q "az group delete -n ditto-win-test --yes" "$WORK/calls" && ! grep -q "group delete.*--no-wait" "$WORK/calls"'
check "Keychain entry is deleted after the group" '[[ "$(line_of "group delete")" -lt "$(line_of "delete-generic-password")" ]]'

# --- PowerShell syntax ----------------------------------------------------
if command -v pwsh >/dev/null 2>&1; then
  for f in "$GUEST"/*.ps1 "$WORK/rendered-bootstrap.ps1"; do
    if pwsh -NoProfile -Command '$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile($args[0],[ref]$null,[ref]$e); if ($e) { $e | ForEach-Object { Write-Host $_ }; exit 1 }' "$f"; then
      ok "pwsh parses $(basename "$f")"
    else bad "pwsh parses $(basename "$f")"; fi
  done
else
  echo "skip PowerShell parse checks (pwsh not installed)"
fi

echo "pass=$pass fail=$fail"
[[ $fail == 0 ]]
