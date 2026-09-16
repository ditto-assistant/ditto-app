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

SIMULATOR_PID=""
# Tailwind scans files under the Vite root and broadcasts full reloads on writes.
# Keep live reports outside that tree; publish artifacts only after shutdown.
HARNESS_REPORT="$(mktemp "${TEMP_DIR}/ditto-stability-report.XXXXXX")"
REMOVE_SIMULATOR_LOG=false

if [[ -z "${SIMULATOR_LOG_FILE:-}" ]]; then
  SIMULATOR_LOG_FILE="$(mktemp "${TEMP_DIR}/ditto-simulator-stability.XXXXXX")"
  REMOVE_SIMULATOR_LOG=true
fi

SIMULATOR_READY_FILE="$(mktemp "${TEMP_DIR}/ditto-simulator-stability-ready.XXXXXX")"

cleanup() {
  if [[ -n "$SIMULATOR_PID" ]] && kill -0 "$SIMULATOR_PID" 2>/dev/null; then
    kill "$SIMULATOR_PID" 2>/dev/null || true
    wait "$SIMULATOR_PID" 2>/dev/null || true
  fi
  mkdir -p artifacts
  cp "$HARNESS_REPORT" artifacts/simulator-stability-report.txt
  cp "$SIMULATOR_LOG_FILE" artifacts/simulator-stability-server.txt
  rm -f "$HARNESS_REPORT" "$SIMULATOR_READY_FILE"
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

if [[ "${SIMULATOR_BUILD_MODE:-production}" == "development" ]]; then
  export VITE_SIMULATOR=true
fi

if [[ "${SIMULATOR_BUILD_MODE:-production}" == "production" ]]; then
  bun run build:simulator
fi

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

if ! SIMULATOR_URL="$SIMULATOR_URL" \
  bun run test:simulator-stability 2>&1 | tee "$HARNESS_REPORT"; then
  dump_log
  exit 1
fi

grep -Eq '^Result: [1-9][0-9]*/[1-9][0-9]* passed$' "$HARNESS_REPORT"

# Exercise actual browser imports and downloads: Node/unit tests alone cannot
# catch bundler interop failures in the lazily loaded PDF library.
SIMULATOR_URL="$SIMULATOR_URL" bun scripts/tests/recovery-kit-browser-smoke.ts
