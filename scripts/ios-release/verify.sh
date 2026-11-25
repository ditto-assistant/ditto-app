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
[[ ${#extensions[@]} == 2 ]] || { echo "Expected exactly two extensions (Live Activities, Share)" >&2; exit 1; }
expected_build=$(DITTO_APP_VERSION="$DITTO_APP_VERSION" ios/App/scripts/app-version.sh | sed -n 's/^buildNumber=//p')
for spec in "app:ai.heyditto.assistant" "extension:ai.heyditto.assistant.DittoLiveActivities" "share-extension:ai.heyditto.assistant.DittoShare"; do
  label=${spec%%:*}
  expected_id=${spec#*:}
  target=$app
  case $label in
    extension) target="$app/PlugIns/DittoLiveActivities.appex" ;;
    share-extension) target="$app/PlugIns/DittoShare.appex" ;;
  esac
  [[ -d $target ]] || { echo "$label is missing from the IPA" >&2; exit 1; }
  codesign --verify --strict --verbose=2 "$target"
  actual_id=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$target/Info.plist")
  actual_version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$target/Info.plist")
  actual_build=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$target/Info.plist")
  [[ $actual_id == "$expected_id" && $actual_version == "$DITTO_APP_VERSION" && $actual_build == "$expected_build" ]] || { echo "$label identity or version mismatch" >&2; exit 1; }
  # App Store Connect rejects uploads built with an older SDK (ITMS-90725):
  # from April 2027 iOS apps must be built with the iOS 27 SDK or later.
  sdk_name=$(/usr/libexec/PlistBuddy -c 'Print :DTSDKName' "$target/Info.plist")
  sdk_major=$(printf '%s' "$sdk_name" | sed -n 's/^iphoneos\([0-9][0-9]*\)\..*$/\1/p')
  [[ -n $sdk_major && $sdk_major -ge ${DITTO_MIN_IOS_SDK_MAJOR:-27} ]] || { echo "$label was built with SDK '$sdk_name'; the App Store requires iphoneos${DITTO_MIN_IOS_SDK_MAJOR:-27} or later" >&2; exit 1; }
  security cms -D -i "$target/embedded.mobileprovision" > "$RUNNER_TEMP/$label-export-profile.plist"
  profile_id=$(/usr/libexec/PlistBuddy -c 'Print :Entitlements:application-identifier' "$RUNNER_TEMP/$label-export-profile.plist")
  [[ $profile_id == "HS4W876DT9.$expected_id" ]] || { echo "$label profile identifier mismatch" >&2; exit 1; }
  if [[ $label != extension ]]; then
    # The app and its Share extension exchange shared files through this group.
    /usr/libexec/PlistBuddy -c 'Print :Entitlements:com.apple.security.application-groups' "$RUNNER_TEMP/$label-export-profile.plist" | grep -qx '    group.ai.heyditto.assistant' || { echo "$label profile lacks the group.ai.heyditto.assistant App Group" >&2; exit 1; }
  fi
  echo "$label: $actual_id version $actual_version build $actual_build SDK $sdk_name; signature, profile identifier and SDK verified"
done
