#!/usr/bin/env bash
# Builds the simulator, serves it on an ephemeral port and runs the chat
# horizontal overflow probe against it. Mirrors run-simulator-thread-title-ci.sh;
# the server is started here and torn down by PID, never by process name, since
# other sessions run identically named preview servers from their own workspaces.
set -euo pipefail

SIMULATOR_HOST="${SIMULATOR_HOST:-127.0.0.1}"
SIMULATOR_PORT="${SIMULATOR_PORT:-0}"
TEMP_DIR="${TMPDIR:-/tmp}"
TEMP_DIR="${TEMP_DIR%/}"

SIMULATOR_PID=""
REMOVE_SIMULATOR_LOG=false

if [[ -z "${SIMULATOR_LOG_FILE:-}" ]]; then
  SIMULATOR_LOG_FILE="$(mktemp "${TEMP_DIR}/ditto-simulator-chat-overflow.XXXXXX")"
  REMOVE_SIMULATOR_LOG=true
fi
SIMULATOR_READY_FILE="$(mktemp "${TEMP_DIR}/ditto-simulator-chat-overflow-ready.XXXXXX")"

cleanup() {
  if [[ -n "$SIMULATOR_PID" ]] && kill -0 "$SIMULATOR_PID" 2>/dev/null; then
    kill "$SIMULATOR_PID" 2>/dev/null || true
    wait "$SIMULATOR_PID" 2>/dev/null || true
  fi
  rm -f "$SIMULATOR_READY_FILE"
  if [[ "$REMOVE_SIMULATOR_LOG" == true ]]; then
    rm -f "$SIMULATOR_LOG_FILE"
  fi
}
dump_log() { [[ -f "$SIMULATOR_LOG_FILE" ]] && tail -n 200 "$SIMULATOR_LOG_FILE" || true; }
trap cleanup EXIT

if [[ "${SKIP_SIMULATOR_BUILD:-}" != "1" ]]; then
  bun run build:simulator
fi

SIMULATOR_HOST="$SIMULATOR_HOST" \
  SIMULATOR_PORT="$SIMULATOR_PORT" \
  SIMULATOR_READY_FILE="$SIMULATOR_READY_FILE" \
  node --experimental-strip-types scripts/tests/start-simulator-preview.ts \
  >"$SIMULATOR_LOG_FILE" 2>&1 &
SIMULATOR_PID="$!"

for _ in {1..60}; do
  if [[ -s "$SIMULATOR_READY_FILE" ]]; then
    SIMULATOR_URL="$(<"$SIMULATOR_READY_FILE")"
    if curl -fsS "$SIMULATOR_URL" >/dev/null; then break; fi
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

mkdir -p artifacts
REPORT="artifacts/simulator-chat-horizontal-overflow-report.txt"
if ! SIMULATOR_URL="$SIMULATOR_URL" \
  bun scripts/tests/simulator-chat-horizontal-overflow.ts 2>&1 | tee "$REPORT"; then
  dump_log
  exit 1
fi

grep -Eq '^PASS surfaces=[1-9][0-9]*$' "$REPORT"
