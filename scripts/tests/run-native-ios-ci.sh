#!/usr/bin/env bash
set -euo pipefail

# Build simulator assets and cap sync ios first. The unsigned app build catches
# native integration errors; the probe runs production KeyboardOpeningAnimator
# inside a real WKWebView with a real software keyboard, without signing secrets.
mkdir -p artifacts/native-ios
NATIVE_TEMP="$(mktemp -d "${TMPDIR:-/tmp}/ditto-native-ios-ci.XXXXXX")"
SIMULATOR_PID=""
CREATED_SIMULATOR=""
cleanup() {
  local status="$?"
  if [[ -n "$SIMULATOR_PID" ]]; then
    kill "$SIMULATOR_PID" 2>/dev/null || true
    for _ in {1..5}; do
      if ! kill -0 "$SIMULATOR_PID" 2>/dev/null; then break; fi
      sleep 1
    done
    if kill -0 "$SIMULATOR_PID" 2>/dev/null; then
      kill -KILL "$SIMULATOR_PID" 2>/dev/null || true
    fi
    wait "$SIMULATOR_PID" 2>/dev/null || true
  fi
  if [[ -n "$CREATED_SIMULATOR" ]]; then
    xcrun simctl shutdown "$CREATED_SIMULATOR" || true
    xcrun simctl delete "$CREATED_SIMULATOR" || true
  fi
  rm -rf "$NATIVE_TEMP"
  exit "$status"
}
trap cleanup EXIT

if [[ -z "${IOS_SIMULATOR_ID:-}" ]]; then
  # Select an installed runtime, rather than depending on a runner's default
  # booted device. This simulator belongs exclusively to this run. Xcode 27
  # also installs device-specific runtimes (e.g. iOS-27-2-iPhone19-4, which
  # supports only iPhone Duo) at the same version, so only consider runtimes
  # that support the device type created below.
  IOS_DEVICE_TYPE=com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro
  IOS_RUNTIME="$(xcrun simctl list runtimes available -j | python3 -c '
import json, sys
device_type = sys.argv[1]
runtimes = [r for r in json.load(sys.stdin)["runtimes"]
            if r["isAvailable"] and r["identifier"].startswith("com.apple.CoreSimulator.SimRuntime.iOS-")
            and any(t["identifier"] == device_type for t in r.get("supportedDeviceTypes", []))]
print(max(runtimes, key=lambda r: tuple(map(int, r["version"].split("."))))["identifier"])
' "$IOS_DEVICE_TYPE")"
  IOS_SIMULATOR_ID="$(xcrun simctl create DittoNativeKeyboardCI "$IOS_DEVICE_TYPE" "$IOS_RUNTIME")"
  CREATED_SIMULATOR="$IOS_SIMULATOR_ID"
  xcrun simctl boot "$IOS_SIMULATOR_ID"
fi
export IOS_SIMULATOR_ID
xcrun simctl bootstatus "$IOS_SIMULATOR_ID" -b
# A connected hardware keyboard suppresses the docked software keyboard.
defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool false

if [[ -z "${CAPACITOR_SIMULATOR_FRAMEWORKS:-}" ]]; then
  xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug \
    -sdk iphonesimulator -destination "id=$IOS_SIMULATOR_ID" \
    -derivedDataPath "$NATIVE_TEMP/build" CODE_SIGNING_ALLOWED=NO \
    build 2>&1 | tee artifacts/native-ios/build.log
  export CAPACITOR_SIMULATOR_FRAMEWORKS="$NATIVE_TEMP/build/Build/Products/Debug-iphonesimulator"
fi

SIMULATOR_BUILD_MODE=production SIMULATOR_PORT=0 \
  SIMULATOR_READY_FILE="$NATIVE_TEMP/ready" \
  node --experimental-strip-types scripts/tests/start-simulator-preview.ts > artifacts/native-ios/server.log 2>&1 &
SIMULATOR_PID="$!"
for _ in {1..60}; do
  if [[ -s "$NATIVE_TEMP/ready" ]]; then break; fi
  if ! kill -0 "$SIMULATOR_PID" 2>/dev/null; then
    cat artifacts/native-ios/server.log
    exit 1
  fi
  sleep 1
done
test -s "$NATIVE_TEMP/ready"
export SIMULATOR_URL="$(<"$NATIVE_TEMP/ready")"
bash scripts/tests/run-native-ios-keyboard-opening.sh 2>&1 | tee artifacts/native-ios/keyboard.log
