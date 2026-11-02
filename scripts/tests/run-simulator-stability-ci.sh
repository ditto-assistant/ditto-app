#!/usr/bin/env bash
set -euo pipefail

if [[ -n "${STABILITY_HARNESS_SCENARIOS:-}" ]]; then
  echo "STABILITY_HARNESS_SCENARIOS is fixed by CI; run the harness directly for the full suite" >&2
  exit 2
fi

# Merge gate: one representative per distinct V2 navigation, layout, state,
# and connected-chat failure mode. All other scenarios remain runnable with
# `bun run test:simulator-stability` against a local simulator server.
STABILITY_HARNESS_SCENARIOS="v2-mobile-chat-navigation-phone-390,v2-narrow-chat-layout-phone-390-light,v2-agent-chats-deep-link-mobile,settings-apps-google-toggle-keeps-panel-shell,settings-usage-reset-refetch-preserves-drafts-selection-layout,v2-mobile-models-filters-preserve-list-height,v2-persisted-reload-features-refetch-keeps-main-content,v2-mobile-sidebar-cold-settings-keeps-main-content,v2-connector-reply-survives-remount-without-navigation,v2-connector-message-parity,v2-connector-hover-geometry,v2-mobile-temporary-chat-drafts-are-isolated,oauth-consent-scrolls-and-separates-mcp-from-app-permissions"
export STABILITY_HARNESS_SCENARIOS

# Mirrors run-simulator-scroll-ci.sh: build the production simulator bundle,
# serve it with vite preview on an OS-assigned port (race-free on shared
# self-hosted runners), then run the stability harness against it.

SIMULATOR_HOST="${SIMULATOR_HOST:-127.0.0.1}"
SIMULATOR_PORT="${SIMULATOR_PORT:-0}"
TEMP_DIR="${TMPDIR:-/tmp}"
TEMP_DIR="${TEMP_DIR%/}"
SIMULATOR_BUILD_MODE="${SIMULATOR_BUILD_MODE:-production}"

# Date.now() is portable across the Linux CI runners and local macOS runs,
# unlike GNU date's millisecond format. Keep timing outside the Vite root so
# it cannot trigger an unnecessary reload in the development-server run.
now_ms() {
  bun -e 'console.log(Date.now())'
}

TIMING_STARTED_MS="$(now_ms)"
BUILD_DURATION_MS=0
SERVER_READY_DURATION_MS=0
HARNESS_DURATION_MS=0

SIMULATOR_PID=""
# Tailwind scans files under the Vite root and broadcasts full reloads on writes.
# Keep live reports outside that tree; publish artifacts only after shutdown.
HARNESS_REPORT="$(mktemp "${TEMP_DIR}/ditto-stability-report.XXXXXX")"
TIMING_REPORT="$(mktemp "${TEMP_DIR}/ditto-stability-timing.XXXXXX")"
APPEARANCE_QA_OUTPUT="$(mktemp -d "${TEMP_DIR}/ditto-appearance.XXXXXX")"
REMOVE_SIMULATOR_LOG=false

if [[ -z "${SIMULATOR_LOG_FILE:-}" ]]; then
  SIMULATOR_LOG_FILE="$(mktemp "${TEMP_DIR}/ditto-simulator-stability.XXXXXX")"
  REMOVE_SIMULATOR_LOG=true
fi

SIMULATOR_READY_FILE="$(mktemp "${TEMP_DIR}/ditto-simulator-stability-ready.XXXXXX")"

cleanup() {
  local exit_code="$?"
  local finished_ms total_duration_ms
  finished_ms="$(now_ms)"
  total_duration_ms="$((finished_ms - TIMING_STARTED_MS))"

  {
    printf 'mode=%s\n' "$SIMULATOR_BUILD_MODE"
    printf 'exit_code=%s\n' "$exit_code"
    printf 'build_ms=%s\n' "$BUILD_DURATION_MS"
    printf 'server_ready_ms=%s\n' "$SERVER_READY_DURATION_MS"
    printf 'harness_ms=%s\n' "$HARNESS_DURATION_MS"
    printf 'total_ms=%s\n' "$total_duration_ms"
  } >"$TIMING_REPORT"

  echo "Simulator stability timing: mode=${SIMULATOR_BUILD_MODE} build_ms=${BUILD_DURATION_MS} server_ready_ms=${SERVER_READY_DURATION_MS} harness_ms=${HARNESS_DURATION_MS} total_ms=${total_duration_ms} exit_code=${exit_code}"
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    {
      echo "### Simulator stability timing (${SIMULATOR_BUILD_MODE})"
      echo
      echo '```text'
      cat "$TIMING_REPORT"
      echo '```'
    } >>"$GITHUB_STEP_SUMMARY"
  fi

  if [[ -n "$SIMULATOR_PID" ]] && kill -0 "$SIMULATOR_PID" 2>/dev/null; then
    kill "$SIMULATOR_PID" 2>/dev/null || true
    # Vite can keep waiting for open requests after a failed browser probe.
    # Preserve the test result and artifacts instead of hanging in teardown.
    for _ in {1..50}; do
      if ! kill -0 "$SIMULATOR_PID" 2>/dev/null; then break; fi
      sleep 0.1
    done
    kill -KILL "$SIMULATOR_PID" 2>/dev/null || true
    wait "$SIMULATOR_PID" 2>/dev/null || true
  fi
  mkdir -p artifacts
  cp "$HARNESS_REPORT" artifacts/simulator-stability-report.txt
  cp "$SIMULATOR_LOG_FILE" artifacts/simulator-stability-server.txt
  cp "$TIMING_REPORT" artifacts/simulator-stability-timing.txt
  mkdir -p artifacts/appearance
  cp -R "$APPEARANCE_QA_OUTPUT/." artifacts/appearance/
  rm -rf "$APPEARANCE_QA_OUTPUT"
  rm -f "$HARNESS_REPORT" "$TIMING_REPORT" "$SIMULATOR_READY_FILE"
  if [[ "$REMOVE_SIMULATOR_LOG" == true ]]; then
    rm -f "$SIMULATOR_LOG_FILE"
  fi
  exit "$exit_code"
}

dump_log() {
  if [[ -f "$SIMULATOR_LOG_FILE" ]]; then
    tail -n 200 "$SIMULATOR_LOG_FILE" || true
  fi
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ "$SIMULATOR_BUILD_MODE" == "development" ]]; then
  export VITE_SIMULATOR=true
fi

if [[ "$SIMULATOR_BUILD_MODE" == "production" ]]; then
  build_started_ms="$(now_ms)"
  bun run build:simulator
  BUILD_DURATION_MS="$(( $(now_ms) - build_started_ms ))"
fi

server_started_ms="$(now_ms)"
SIMULATOR_HOST="$SIMULATOR_HOST" \
  SIMULATOR_PORT="$SIMULATOR_PORT" \
  SIMULATOR_READY_FILE="$SIMULATOR_READY_FILE" \
  node --experimental-strip-types scripts/tests/start-simulator-preview.ts \
  >"$SIMULATOR_LOG_FILE" 2>&1 &
SIMULATOR_PID="$!"

for _ in {1..60}; do
  if [[ -s "$SIMULATOR_READY_FILE" ]]; then
    SIMULATOR_URL="$(<"$SIMULATOR_READY_FILE")"
    if curl -fsS "$SIMULATOR_URL" >/dev/null; then
      break
    fi
  fi
  if ! kill -0 "$SIMULATOR_PID" 2>/dev/null; then
    dump_log
    exit 1
  fi
  sleep 1
done

if [[ -z "${SIMULATOR_URL:-}" ]] || ! curl -fsS "$SIMULATOR_URL" >/dev/null; then
  dump_log
  exit 1
fi
SERVER_READY_DURATION_MS="$(( $(now_ms) - server_started_ms ))"

# Exercise real range gestures, keyboard adjustments, presets, and native
# appearance CSS against this same built simulator, in Chromium and WebKit.
SIMULATOR_URL="$SIMULATOR_URL" APPEARANCE_QA_OUTPUT="$APPEARANCE_QA_OUTPUT" \
  node --experimental-strip-types scripts/tests/run-browser-test.ts \
  scripts/tests/simulator-appearance-controls.ts 2>&1 | tee -a "$HARNESS_REPORT"

harness_started_ms="$(now_ms)"
if ! SIMULATOR_URL="$SIMULATOR_URL" \
  bun run test:simulator-stability 2>&1 | tee -a "$HARNESS_REPORT"; then
  dump_log
  exit 1
fi
HARNESS_DURATION_MS="$(( $(now_ms) - harness_started_ms ))"

grep -Eq '^Result: [1-9][0-9]*/[1-9][0-9]* passed$' "$HARNESS_REPORT"

# Also cover minified production CSS; the keyboard wrapper covers Vite's
# development CSS delivery separately.
SIMULATOR_URL="$SIMULATOR_URL" \
  node --experimental-strip-types scripts/tests/run-browser-test.ts scripts/tests/simulator-file-preview-safe-area.ts 2>&1 | tee -a "$HARNESS_REPORT"
# Exercise actual browser imports and downloads: Node/unit tests alone cannot
# catch bundler interop failures in the lazily loaded PDF library.
SIMULATOR_URL="$SIMULATOR_URL" bun scripts/tests/recovery-kit-browser-smoke.ts
