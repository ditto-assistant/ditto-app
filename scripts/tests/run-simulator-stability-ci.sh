#!/usr/bin/env bash
set -euo pipefail

if [[ -n "${STABILITY_HARNESS_SCENARIOS:-}" ]]; then
  echo "STABILITY_HARNESS_SCENARIOS is local-only; CI must run every scenario" >&2
  exit 2
fi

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
    wait "$SIMULATOR_PID" 2>/dev/null || true
  fi
  mkdir -p artifacts
  cp "$HARNESS_REPORT" artifacts/simulator-stability-report.txt
  cp "$SIMULATOR_LOG_FILE" artifacts/simulator-stability-server.txt
  cp "$TIMING_REPORT" artifacts/simulator-stability-timing.txt
  rm -f "$HARNESS_REPORT" "$TIMING_REPORT" "$SIMULATOR_READY_FILE"
  if [[ "$REMOVE_SIMULATOR_LOG" == true ]]; then
    rm -f "$SIMULATOR_LOG_FILE"
  fi
}

dump_log() {
  if [[ -f "$SIMULATOR_LOG_FILE" ]]; then
    tail -n 200 "$SIMULATOR_LOG_FILE" || true
  fi
}

trap cleanup EXIT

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
  bun scripts/tests/start-simulator-preview.ts \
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

harness_started_ms="$(now_ms)"
if ! SIMULATOR_URL="$SIMULATOR_URL" \
  bun run test:simulator-stability 2>&1 | tee "$HARNESS_REPORT"; then
  dump_log
  exit 1
fi
HARNESS_DURATION_MS="$(( $(now_ms) - harness_started_ms ))"

grep -Eq '^Result: [1-9][0-9]*/[1-9][0-9]* passed$' "$HARNESS_REPORT"

# Exercise actual browser imports and downloads: Node/unit tests alone cannot
# catch bundler interop failures in the lazily loaded PDF library.
SIMULATOR_URL="$SIMULATOR_URL" bun scripts/tests/recovery-kit-browser-smoke.ts
