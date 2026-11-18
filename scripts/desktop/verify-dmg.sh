#!/usr/bin/env bash
# Judge the DMG the way Gatekeeper judges a download (DITTO-2435).
#
# The downloads page links the DMG, so it is the quarantined file a person
# opens first. Gatekeeper assesses the disk image itself before anyone reaches
# the app inside: an unsigned, un-notarized DMG is refused with "Apple could
# not verify ... is free of malware" even when the app it contains is signed,
# notarized and stapled. Checking only the unpacked app or the update ZIP
# cannot catch that, so this checks the DMG container and then the app inside
# the mounted image.
#
# Usage: verify-dmg.sh <Ditto-X.Y.Z-mac-arm64.dmg> <X.Y.Z> <team-id>
set -euo pipefail

online="$(dirname "$0")/apple-online-check.sh"

fail() {
  echo "::error::$*" >&2
  exit 1
}

[ "$#" -eq 3 ] || fail "usage: verify-dmg.sh <dmg> <version> <team-id>"
dmg="$1"
version="$2"
team="$3"
[[ "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || fail "Invalid version: $version"
[[ "$team" =~ ^[A-Z0-9]{10}$ ]] || fail "Invalid Apple team ID"
[ "$(basename "$dmg")" = "Ditto-$version-mac-arm64.dmg" ] || fail "Unexpected DMG name: $(basename "$dmg")"
[ -f "$dmg" ] || fail "DMG not found: $dmg"

# Require a Developer ID Application signature from the expected team, with a
# secure timestamp, plus a stapled ticket so the check also passes offline.
require_signature() {
  local label="$1" info="$2"
  grep -q '^Authority=Developer ID Application: ' <<< "$info" || fail "$label is not signed with a Developer ID Application certificate"
  grep -qx "TeamIdentifier=$team" <<< "$info" || fail "$label is not signed by team $team"
  grep -q '^Timestamp=' <<< "$info" || fail "$label signature has no secure timestamp"
}

# Gatekeeper prints its verdict on stderr and exits non-zero on rejection.
require_notarized() {
  local label="$1"
  shift
  local verdict
  if ! verdict="$(bash "$online" spctl --assess --verbose=2 "$@" 2>&1)"; then
    echo "$verdict" >&2
    fail "Gatekeeper rejects $label"
  fi
  echo "$verdict"
  grep -q '^source=Notarized Developer ID$' <<< "$verdict" || fail "Gatekeeper does not see $label as notarized Developer ID software"
}

echo "Verifying disk image $dmg"
hdiutil verify -quiet "$dmg"
codesign --verify --strict --verbose=2 "$dmg"
require_signature "DMG" "$(codesign -dv --verbose=4 "$dmg" 2>&1)"
bash "$online" xcrun stapler validate "$dmg"
# A disk image is assessed as an opened document with its own signature.
require_notarized "the DMG" --type open --context context:primary-signature "$dmg"

mount="$(mktemp -d "${TMPDIR:-/tmp}/ditto-dmg.XXXXXX")"
detach() {
  hdiutil detach "$mount" -quiet 2> /dev/null || hdiutil detach "$mount" -force -quiet 2> /dev/null || true
  rmdir "$mount" 2> /dev/null || true
}
trap detach EXIT
hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$mount" "$dmg" > /dev/null
app="$mount/Ditto.app"
[ -d "$app" ] || fail "The DMG does not contain Ditto.app"
plist="$app/Contents/Info.plist"
[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist")" = ai.omniaura.ditto.desktop ] || fail "Unexpected bundle identifier in the DMG"
[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist")" = "$version" ] || fail "DMG app version does not match $version"

echo "Verifying Ditto.app inside the disk image"
codesign --verify --deep --strict --verbose=2 "$app"
require_signature "Ditto.app in the DMG" "$(codesign -dv --verbose=4 "$app" 2>&1)"
bash "$online" xcrun stapler validate "$app"
require_notarized "Ditto.app in the DMG" --type execute "$app"
echo "DMG $(basename "$dmg") is signed by $team, notarized and stapled."
