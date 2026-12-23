#!/usr/bin/env bash
set -euo pipefail

SIMULATOR_HOST="${SIMULATOR_HOST:-127.0.0.1}"
SIMULATOR_PORT="${SIMULATOR_PORT:-0}"
TEMP_DIR="${TMPDIR:-/tmp}"
TEMP_DIR="${TEMP_DIR%/}"

SIMULATOR_PID=""
REMOVE_SIMULATOR_LOG=false

if [[ -z "${SIMULATOR_LOG_FILE:-}" ]]; then
  SIMULATOR_LOG_FILE="$(mktemp "${TEMP_DIR}/ditto-chrome-hold.XXXXXX")"
  REMOVE_SIMULATOR_LOG=true
fi

SIMULATOR_READY_FILE="$(mktemp "${TEMP_DIR}/ditto-chrome-hold-ready.XXXXXX")"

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

dump_log() {
  if [[ -f "$SIMULATOR_LOG_FILE" ]]; then
    tail -n 200 "$SIMULATOR_LOG_FILE" || true
  fi
}

trap cleanup EXIT

bun run build:simulator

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

# The sidebar fold and the notifications bell must commit on the click while
# an unrelated refetch is held (DITTO-2802). A warm reload restores every
# query, then the conversation history refetch is held for 4 s: on main the
# restore transaction held both controls for those 4 s, 33 clicks each.
if ! SIMULATOR_URL="$SIMULATOR_URL" bun run test:simulator-chrome-hold; then
  dump_log
  exit 1
fi
