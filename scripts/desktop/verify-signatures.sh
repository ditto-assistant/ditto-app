#!/usr/bin/env bash
# Verify macOS code signatures, hardened runtime, designated requirements,
# notarization/stapling, Info.plist usage descriptions, and per-binary
# entitlements for Ditto.app, Ditto Computer Use.app, and every bundled sidecar
# (DITTO-3255).
#
# Usage:
#   verify-signatures.sh [--offline] [--app-id <bundle-id>] <path/to/Ditto.app> [expected-team-id]
#
# Default expected app bundle ID is ai.omniaura.ditto.desktop.
# Default expected team ID is HS4W876DT9 (Omni Aura LLC).
# --offline skips spctl and stapler checks (for offline local checks only).
set -euo pipefail

script_dir="$(cd "$(dirname "$0")" && pwd)"
online="$script_dir/apple-online-check.sh"
codesign_bin="${CODESIGN_BIN:-/usr/bin/codesign}"
spctl_bin="${SPCTL_BIN:-/usr/sbin/spctl}"
xcrun_bin="${XCRUN_BIN:-/usr/bin/xcrun}"
plist_buddy="${PLIST_BUDDY_BIN:-/usr/libexec/PlistBuddy}"

fail() {
  echo "::error::$*" >&2
  exit 1
}

offline=false
app_id="ai.omniaura.ditto.desktop"
args=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --offline)
      offline=true
      shift
      ;;
    --app-id)
      [ "$#" -ge 2 ] || fail "--app-id requires a bundle identifier"
      app_id="$2"
      shift 2
      ;;
    --*)
      fail "Unknown option: $1"
      ;;
    *)
      args+=("$1")
      shift
      ;;
  esac
done

[ "${#args[@]}" -ge 1 ] && [ "${#args[@]}" -le 2 ] || fail "usage: verify-signatures.sh [--offline] [--app-id <bundle-id>] <Ditto.app> [team-id]"
[[ "$app_id" =~ ^[A-Za-z0-9.-]+$ ]] || fail "Invalid app bundle identifier: $app_id"
app="${args[0]}"
team="${args[1]:-HS4W876DT9}"
[[ "$team" =~ ^[A-Z0-9]{10}$ ]] || fail "Invalid Apple team ID: $team"
[ -d "$app" ] || fail "App bundle not found: $app"
app="$(cd "$app" && pwd)"

extract_entitlement_keys() {
  local target="$1"
  local xml
  if ! xml="$("$codesign_bin" -d --entitlements - --xml "$target" 2>/dev/null)"; then
    fail "Failed to inspect entitlements for $target"
  fi
  printf '%s\n' "$xml" | grep -oE '<key>[^<]+</key>' | sed 's|<key>||;s|</key>||' | sort || true
}

require_dev_id_signature() {
  local label="$1"
  local target="$2"
  local expected_id="$3"
  local info
  info="$("$codesign_bin" -dv --verbose=4 "$target" 2>&1)" || {
    echo "$info" >&2
    fail "$label has no readable signature"
  }
  grep -q '^Authority=Developer ID Application: ' <<< "$info" || fail "$label is not signed with a Developer ID Application certificate"
  grep -qx "TeamIdentifier=$team" <<< "$info" || fail "$label is not signed by team $team"
  grep -q '^Timestamp=' <<< "$info" || fail "$label signature has no secure timestamp"
  grep -qE '^CodeDirectory .*flags=0x[0-9a-fA-F]+\([^)]*runtime[^)]*\)' <<< "$info" || fail "$label is missing hardened runtime"
  if [ -n "$expected_id" ]; then
    grep -qx "Identifier=$expected_id" <<< "$info" || fail "$label identifier does not match $expected_id"
  fi
}

require_designated_requirement() {
  local label="$1"
  local target="$2"
  local expected_id="$3"
  local dr
  dr="$("$codesign_bin" -dr - "$target" 2>&1)" || {
    echo "$dr" >&2
    fail "$label has no designated requirement"
  }
  grep -qE "subject\.OU\] = \"?${team}\"?" <<< "$dr" || fail "$label designated requirement does not pin team $team"
  if [ -n "$expected_id" ]; then
    grep -q "identifier \"$expected_id\"" <<< "$dr" || fail "$label designated requirement does not pin identifier \"$expected_id\""
  fi
}

require_plist_nonempty() {
  local label="$1"
  local plist="$2"
  local key="$3"
  local value
  value="$("$plist_buddy" -c "Print :$key" "$plist" 2>/dev/null || true)"
  [ -n "$value" ] || fail "$label Info.plist is missing non-empty $key"
}

require_notarized() {
  local label="$1"
  local target="$2"
  local verdict
  if ! verdict="$(bash "$online" "$spctl_bin" --assess --type execute --verbose=2 "$target" 2>&1)"; then
    echo "$verdict" >&2
    fail "Gatekeeper rejects $label"
  fi
  echo "$verdict"
  grep -q '^source=Notarized Developer ID$' <<< "$verdict" || fail "Gatekeeper does not see $label as notarized Developer ID software"
  local staple
  if ! staple="$(bash "$online" "$xcrun_bin" stapler validate "$target" 2>&1)"; then
    echo "$staple" >&2
    fail "$label does not have a valid stapled notarization ticket"
  fi
  echo "$staple"
}

# 1. Verify main Ditto.app
echo "Verifying main app bundle: $app"
app_plist="$app/Contents/Info.plist"
[ -f "$app_plist" ] || fail "Ditto.app missing Contents/Info.plist"
[ "$("$plist_buddy" -c 'Print :CFBundleIdentifier' "$app_plist" 2>/dev/null || true)" = "$app_id" ] || fail "Unexpected CFBundleIdentifier on Ditto.app (expected $app_id)"
require_plist_nonempty "Ditto.app" "$app_plist" "NSMicrophoneUsageDescription"
require_plist_nonempty "Ditto.app" "$app_plist" "NSScreenCaptureUsageDescription"

"$codesign_bin" --verify --deep --strict --verbose=2 "$app"
require_dev_id_signature "Ditto.app" "$app" "$app_id"
require_designated_requirement "Ditto.app" "$app" "$app_id"

expected_app_entitlements="$(printf '%s\n' \
  com.apple.security.cs.allow-jit \
  com.apple.security.cs.allow-unsigned-executable-memory \
  com.apple.security.cs.disable-library-validation \
  com.apple.security.device.audio-input)"
if [ -n "${DITTO_DESKTOP_WEBAUTHN_KEYCHAIN_GROUP:-}" ]; then
  /usr/bin/python3 "$script_dir/touch_id_signing.py" verify "$app/Contents/embedded.provisionprofile" "$app"
  expected_app_entitlements="$(printf '%s\n' "$expected_app_entitlements" \
    com.apple.application-identifier com.apple.developer.team-identifier keychain-access-groups | sort)"
fi
actual_app_entitlements="$(extract_entitlement_keys "$app")"
[ "$actual_app_entitlements" = "$expected_app_entitlements" ] || fail "Ditto.app entitlements drifted: got [$(printf '%s' "$actual_app_entitlements" | tr '\n' ',')] expected [$(printf '%s' "$expected_app_entitlements" | tr '\n' ',')]"

if [ "$offline" != "true" ]; then
  require_notarized "Ditto.app" "$app"
fi

# 2. Verify Ditto Computer Use.app helper
sidecars_dir="$app/Contents/Resources/channel-sidecars"
[ -d "$sidecars_dir" ] || fail "Missing channel-sidecars directory: $sidecars_dir"

helper="$sidecars_dir/Ditto Computer Use.app"
[ -d "$helper" ] || fail "Missing bundled Computer Use helper: $helper"
[ -x "$helper/Contents/MacOS/DittoComputerUse" ] || fail "Missing helper executable in $helper"
[ -x "$helper/Contents/Helpers/cua-driver" ] || fail "Missing Computer Use engine in $helper"
[ -f "$helper/Contents/Resources/engine-policy.yaml" ] || fail "Missing Computer Use engine policy in $helper"
helper_plist="$helper/Contents/Info.plist"
[ -f "$helper_plist" ] || fail "Helper missing Contents/Info.plist"
[ "$("$plist_buddy" -c 'Print :CFBundleIdentifier' "$helper_plist" 2>/dev/null || true)" = "ai.heyditto.computer-use" ] || fail "Unexpected CFBundleIdentifier on Ditto Computer Use.app"
require_plist_nonempty "Ditto Computer Use.app" "$helper_plist" "NSAccessibilityUsageDescription"
require_plist_nonempty "Ditto Computer Use.app" "$helper_plist" "NSScreenCaptureUsageDescription"
[ "$("$plist_buddy" -c 'Print :LSUIElement' "$helper_plist" 2>/dev/null || true)" = "true" ] || fail "Ditto Computer Use.app must set LSUIElement=true"

echo "Verifying Computer Use helper: $helper"
"$codesign_bin" --verify --deep --strict --verbose=2 "$helper"
require_dev_id_signature "Ditto Computer Use.app" "$helper" "ai.heyditto.computer-use"
require_designated_requirement "Ditto Computer Use.app" "$helper" "ai.heyditto.computer-use"

helper_engine="$helper/Contents/Helpers/cua-driver"
require_dev_id_signature "Ditto Computer Use.app engine" "$helper_engine" "ai.heyditto.computer-use.engine"
require_designated_requirement "Ditto Computer Use.app engine" "$helper_engine" "ai.heyditto.computer-use.engine"
engine_entitlements="$(extract_entitlement_keys "$helper_engine")"
[ -z "$engine_entitlements" ] || fail "Ditto Computer Use.app engine must not carry hardened-runtime relaxation entitlements; found: $(printf '%s' "$engine_entitlements" | tr '\n' ',')"

helper_entitlements="$(extract_entitlement_keys "$helper")"
[ -z "$helper_entitlements" ] || fail "Ditto Computer Use.app must not carry hardened-runtime relaxation entitlements; found: $(printf '%s' "$helper_entitlements" | tr '\n' ',')"

if [ "$offline" != "true" ]; then
  require_notarized "Ditto Computer Use.app" "$helper"
fi

# 2b. Verify Ditto Browser.app launcher shim (DITTO-3617)
browser_launcher="$sidecars_dir/Ditto Browser.app"
[ -d "$browser_launcher" ] || fail "Missing bundled Ditto Browser launcher: $browser_launcher"
[ -x "$browser_launcher/Contents/MacOS/DittoBrowser" ] || fail "Missing launcher executable in $browser_launcher"
[ -f "$browser_launcher/Contents/Resources/DittoBrowser.icns" ] || fail "Missing launcher icon in $browser_launcher"
browser_launcher_plist="$browser_launcher/Contents/Info.plist"
[ -f "$browser_launcher_plist" ] || fail "Ditto Browser.app missing Contents/Info.plist"
[ "$("$plist_buddy" -c 'Print :CFBundleIdentifier' "$browser_launcher_plist" 2>/dev/null || true)" = "ai.heyditto.browser" ] || fail "Unexpected CFBundleIdentifier on Ditto Browser.app"
[ "$("$plist_buddy" -c 'Print :CFBundleIconFile' "$browser_launcher_plist" 2>/dev/null || true)" = "DittoBrowser.icns" ] || fail "Unexpected CFBundleIconFile on Ditto Browser.app"
[ "$("$plist_buddy" -c 'Print :LSUIElement' "$browser_launcher_plist" 2>/dev/null || true)" = "true" ] || fail "Ditto Browser.app must set LSUIElement=true"

echo "Verifying Ditto Browser launcher: $browser_launcher"
"$codesign_bin" --verify --deep --strict --verbose=2 "$browser_launcher"
require_dev_id_signature "Ditto Browser.app" "$browser_launcher" "ai.heyditto.browser"
require_designated_requirement "Ditto Browser.app" "$browser_launcher" "ai.heyditto.browser"

browser_launcher_entitlements="$(extract_entitlement_keys "$browser_launcher")"
[ -z "$browser_launcher_entitlements" ] || fail "Ditto Browser.app must not carry hardened-runtime relaxation entitlements; found: $(printf '%s' "$browser_launcher_entitlements" | tr '\n' ',')"

if [ "$offline" != "true" ]; then
  require_notarized "Ditto Browser.app" "$browser_launcher"
fi

# 3. Verify every standalone sidecar binary
required_sidecars=(
  "ditto-codemode-sidecar"
  "ditto-computer-launcher"
  "ditto-computer-use"
  "ditto-device-key"
  "ditto-discord-sidecar"
  "ditto-telegram-sidecar"
  "ditto-security-key"
)
optional_sidecars=(
  "grok"
  "ditto-harness.node"
)

verified_sidecars=0
verify_sidecar_file() {
  local name="$1"
  local file="$sidecars_dir/$name"
  echo "Verifying sidecar: $name"
  "$codesign_bin" --verify --strict --verbose=2 "$file"
  require_dev_id_signature "$name" "$file" ""
  require_designated_requirement "$name" "$file" ""
  local ent
  ent="$(extract_entitlement_keys "$file")"
  [ -z "$ent" ] || fail "Sidecar $name must not carry hardened-runtime relaxation entitlements; found: $(printf '%s' "$ent" | tr '\n' ',')"
  verified_sidecars=$((verified_sidecars + 1))
}

for name in "${required_sidecars[@]}"; do
  [ -f "$sidecars_dir/$name" ] || fail "Missing required sidecar binary: $sidecars_dir/$name"
  verify_sidecar_file "$name"
done

for name in "${optional_sidecars[@]}"; do
  if [ -f "$sidecars_dir/$name" ]; then
    verify_sidecar_file "$name"
  fi
done

echo "Signature verification passed: verified_app=1 verified_helper=1 verified_browser_launcher=1 verified_sidecars=$verified_sidecars team=$team offline=$offline"
