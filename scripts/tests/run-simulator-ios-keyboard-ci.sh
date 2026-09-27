#!/usr/bin/env bash
set -euo pipefail

# Startup coverage delays the simulator's module responses, so it needs the
# development server. HMR is disabled by each probe; production shell stability
# is checked separately by run-simulator-stability-ci.sh.
KEYBOARD_TEMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ditto-ios-keyboard.XXXXXX")"
SIMULATOR_PID=""
cleanup() {
  local status="$?"
  if [[ -n "$SIMULATOR_PID" ]]; then
    kill "$SIMULATOR_PID" 2>/dev/null || true
    # Vite may wait indefinitely for open module/HMR requests during close.
    # Bound teardown on both success and failure so the original result wins.
    for _ in {1..50}; do
      if ! kill -0 "$SIMULATOR_PID" 2>/dev/null; then break; fi
      sleep 0.1
    done
    kill -KILL "$SIMULATOR_PID" 2>/dev/null || true
    wait "$SIMULATOR_PID" 2>/dev/null || true
  fi
  mkdir -p artifacts
  cp "$KEYBOARD_TEMP_DIR"/*.log artifacts/
  rm -rf "$KEYBOARD_TEMP_DIR"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

VITE_SIMULATOR=true VITE_SIMULATOR_DEVTOOLS=true \
  SIMULATOR_BUILD_MODE=development SIMULATOR_PORT=0 \
  SIMULATOR_READY_FILE="$KEYBOARD_TEMP_DIR/ready" \
  node --experimental-strip-types scripts/tests/start-simulator-preview.ts \
  >"$KEYBOARD_TEMP_DIR/ios-keyboard-server.log" 2>&1 &
SIMULATOR_PID="$!"

for _ in {1..60}; do
  if [[ -s "$KEYBOARD_TEMP_DIR/ready" ]]; then break; fi
  if ! kill -0 "$SIMULATOR_PID" 2>/dev/null; then
    cat "$KEYBOARD_TEMP_DIR/ios-keyboard-server.log"
    exit 1
  fi
  sleep 1
done
if [[ ! -s "$KEYBOARD_TEMP_DIR/ready" ]]; then
  cat "$KEYBOARD_TEMP_DIR/ios-keyboard-server.log"
  exit 1
fi
export SIMULATOR_URL="$(<"$KEYBOARD_TEMP_DIR/ready")"
node --experimental-strip-types scripts/tests/run-browser-test.ts scripts/tests/warm-ios-keyboard-simulator.ts 2>&1 | tee "$KEYBOARD_TEMP_DIR/ios-keyboard-warmup.log"
bun run test:simulator-ios-launch-keyboard 2>&1 | tee "$KEYBOARD_TEMP_DIR/ios-keyboard-launch.log"
bun run test:simulator-ios-keyboard-motion 2>&1 | tee "$KEYBOARD_TEMP_DIR/ios-keyboard-motion.log"
bun run test:simulator-native-keyboard-opening 2>&1 | tee "$KEYBOARD_TEMP_DIR/native-keyboard-opening.log"
node --experimental-strip-types scripts/tests/run-browser-test.ts scripts/tests/simulator-file-preview-safe-area.ts 2>&1 | tee "$KEYBOARD_TEMP_DIR/file-preview-safe-area.log"
