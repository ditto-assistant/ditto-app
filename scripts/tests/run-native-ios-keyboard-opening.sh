#!/usr/bin/env bash
set -euo pipefail
# Build App for a simulator first. Point this at its Build/Products/Debug-iphonesimulator.
: "${CAPACITOR_SIMULATOR_FRAMEWORKS:?Set to the simulator build products containing Capacitor.framework and Cordova.framework}"
IOS_SIMULATOR_ID="${IOS_SIMULATOR_ID:-booted}"
PROBE_TEMP="$(mktemp -d "${TMPDIR:-/tmp}/ditto-keyboard-opening.XXXXXX")"
cleanup() {
  xcrun simctl terminate "$IOS_SIMULATOR_ID" ai.ditto.keyboard-opening-regression >/dev/null 2>&1 || true
  rm -rf "$PROBE_TEMP"
}
trap cleanup EXIT
PROBE_APP="$PROBE_TEMP/KeyboardOpeningProbe.app"
mkdir -p "$PROBE_APP/Frameworks"
cp -R "$CAPACITOR_SIMULATOR_FRAMEWORKS/Capacitor.framework" "$CAPACITOR_SIMULATOR_FRAMEWORKS/Cordova.framework" "$PROBE_APP/Frameworks/"
cat > "$PROBE_APP/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>KeyboardOpeningProbe</string>
<key>CFBundleIdentifier</key><string>ai.ditto.keyboard-opening-regression</string>
<key>CFBundleName</key><string>Keyboard opening probe</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>MinimumOSVersion</key><string>15.0</string>
<key>UILaunchScreen</key><dict/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>
</dict></plist>
PLIST
xcrun --sdk iphonesimulator swiftc -parse-as-library \
  -target "$(uname -m)-apple-ios15.0-simulator" \
  -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" \
  -F "$CAPACITOR_SIMULATOR_FRAMEWORKS" -framework Capacitor -framework Cordova \
  -Xlinker -rpath -Xlinker @executable_path/Frameworks \
  -module-cache-path "$PROBE_TEMP/modules" \
  ios/App/App/KeyboardOpeningAnimator.swift scripts/tests/native-ios-keyboard-opening.swift \
  -o "$PROBE_APP/KeyboardOpeningProbe"
codesign --force --deep --sign - "$PROBE_APP"
xcrun simctl install "$IOS_SIMULATOR_ID" "$PROBE_APP"
# Bound even a wedged simctl/WebKit process; the Swift timeout only runs when
# the app's main run loop is healthy. Python is present on macOS CI runners.
python3 - "$IOS_SIMULATOR_ID" "${SIMULATOR_URL:-http://127.0.0.1:3001}" <<'PY' | tee "$PROBE_TEMP/result.log"
import subprocess
import sys

try:
    result = subprocess.run([
        "xcrun", "simctl", "launch", "--terminate-running-process", "--console",
        sys.argv[1], "ai.ditto.keyboard-opening-regression", sys.argv[2],
    ], timeout=120)
except subprocess.TimeoutExpired:
    sys.exit("Native keyboard probe exceeded 120 seconds")
sys.exit(result.returncode)
PY
grep -q 'KEYBOARD_OPENING_PASS run=2' "$PROBE_TEMP/result.log"
