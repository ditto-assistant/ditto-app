#!/usr/bin/env bash
set -euo pipefail

# Run only on a disposable emulator. Build simulator assets, cap sync android,
# and assembleDebug/assembleDebugAndroidTest before invoking this runner.
mkdir -p artifacts/native-android
capture_evidence() {
  adb logcat -d > artifacts/native-android/logcat.log 2>&1 || true
  # Keep the frame/copy/marker evidence visible in CI logs as well as artifacts.
  grep -E 'KeyboardMotionTest:|NativeTestGeometry:' artifacts/native-android/logcat.log || true
  adb shell dumpsys window > artifacts/native-android/final-windows.txt 2>&1 || true
  adb exec-out screencap -p > artifacts/native-android/final-screen.png 2>/dev/null || true
  adb pull /sdcard/Android/data/ai.omniaura.ditto/files/native-keyboard/ artifacts/native-android/ >/dev/null 2>&1 || true
  adb pull /sdcard/Android/data/ai.omniaura.ditto/files/native-navigation/ artifacts/native-android/ >/dev/null 2>&1 || true
}
trap capture_evidence EXIT
adb wait-for-device
# Keep the Pixel 5's logical viewport while reducing software-GPU pixel work.
# This changes only the disposable emulator; system animation timing is intact.
adb shell wm size 720x1560
adb shell wm density 293
adb shell wm size | tee artifacts/native-android/display-size.txt
adb shell wm density | tee artifacts/native-android/display-density.txt
grep -q 'Override size: 720x1560' artifacts/native-android/display-size.txt
grep -q 'Override density: 293' artifacts/native-android/display-density.txt
python3 scripts/tests/prepare-native-android-emulator.py
# The AOSP image must supply real platform rendering and a software keyboard.
# Fail during setup with provider evidence if a future SDK image omits either.
adb shell dumpsys webviewupdate | tee artifacts/native-android/webview-provider.txt
grep -Eq 'Current WebView package .*: \([^,]+, ' artifacts/native-android/webview-provider.txt
adb shell ime list -s | tee artifacts/native-android/input-methods.txt
grep -q 'LatinIME' artifacts/native-android/input-methods.txt
adb shell settings put secure show_ime_with_hard_keyboard 1
adb shell settings put system accelerometer_rotation 0
# These are motion tests: the emulator action must not disable animations.
for setting in window_animation_scale transition_animation_scale animator_duration_scale; do
  adb shell settings put global "$setting" 1
done
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb install -r android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk

run_test() {
  local test_class="$1" evidence="$2" rotation="$3"
  adb shell am force-stop ai.omniaura.ditto
  python3 - "$test_class" "$rotation" <<'PY' | tee "$evidence"
import subprocess
import sys

try:
    result = subprocess.run([
        "adb", "shell", "am", "instrument", "-w", "-r", "-e", "class",
        "ai.omniaura.ditto." + sys.argv[1],
        "-e", "expectedRotation", sys.argv[2],
        "ai.omniaura.ditto.test/androidx.test.runner.AndroidJUnitRunner",
    ], timeout=180)
except subprocess.TimeoutExpired:
    sys.exit("Native Android instrumentation exceeded 180 seconds")
sys.exit(result.returncode)
PY
  # `am instrument` can exit zero after an assertion failure or a crash.
  grep -Eq '^OK \(1 test\)' "$evidence"
}

for mode in gestural threebutton; do
  adb shell cmd overlay enable-exclusive --category "com.android.internal.systemui.navbar.$mode"
  for rotation in 0 1; do
    run_test NavigationBarInsetsTest "artifacts/native-android/navigation-$mode-$rotation.log" "$rotation"
  done
  run_test KeyboardMotionRenderingTest "artifacts/native-android/keyboard-$mode.log" 0
done
