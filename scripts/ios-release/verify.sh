#!/bin/bash
set -euo pipefail
: "${RUNNER_TEMP:?}" "${DITTO_APP_VERSION:?}"
shopt -s nullglob
ipas=("$RUNNER_TEMP"/ios-export/*.ipa)
[[ ${#ipas[@]} == 1 ]] || { echo "Expected exactly one IPA" >&2; exit 1; }
mkdir -p "$RUNNER_TEMP/ipa-check"
ditto -x -k "${ipas[0]}" "$RUNNER_TEMP/ipa-check"
apps=("$RUNNER_TEMP"/ipa-check/Payload/*.app)
[[ ${#apps[@]} == 1 ]] || { echo "Expected exactly one app" >&2; exit 1; }
app=${apps[0]}
extensions=("$app"/PlugIns/*.appex)
[[ ${#extensions[@]} == 1 ]] || { echo "Expected exactly one extension" >&2; exit 1; }
expected_build=$(DITTO_APP_VERSION="$DITTO_APP_VERSION" ios/App/scripts/app-version.sh | sed -n 's/^buildNumber=//p')
for spec in "app:ai.heyditto.assistant" "extension:ai.heyditto.assistant.DittoLiveActivities"; do
  label=${spec%%:*}
  expected_id=${spec#*:}
  target=$app
  [[ $label != extension ]] || target=${extensions[0]}
  codesign --verify --strict --verbose=2 "$target"
  actual_id=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$target/Info.plist")
  actual_version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$target/Info.plist")
  actual_build=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$target/Info.plist")
  [[ $actual_id == "$expected_id" && $actual_version == "$DITTO_APP_VERSION" && $actual_build == "$expected_build" ]] || { echo "$label identity or version mismatch" >&2; exit 1; }
  security cms -D -i "$target/embedded.mobileprovision" > "$RUNNER_TEMP/$label-export-profile.plist"
  profile_id=$(/usr/libexec/PlistBuddy -c 'Print :Entitlements:application-identifier' "$RUNNER_TEMP/$label-export-profile.plist")
  [[ $profile_id == "HS4W876DT9.$expected_id" ]] || { echo "$label profile identifier mismatch" >&2; exit 1; }
  echo "$label: $actual_id version $actual_version build $actual_build; signature and profile identifier verified"
done
