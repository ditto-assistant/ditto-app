#!/usr/bin/env bash
set -euo pipefail

SIMULATOR_HOST="${SIMULATOR_HOST:-127.0.0.1}"
SIMULATOR_PORT="${SIMULATOR_PORT:-3001}"
SIMULATOR_URL="${SIMULATOR_URL:-http://${SIMULATOR_HOST}:${SIMULATOR_PORT}/}"
SIMULATOR_LOG_FILE="${SIMULATOR_LOG_FILE:-${TMPDIR:-/tmp}/ditto-simulator-scroll.log}"
SCROLL_HARNESS_VIEWPORTS="${SCROLL_HARNESS_VIEWPORTS:-mobile,tablet,desktop}"
SCROLL_HARNESS_SCENARIOS="${SCROLL_HARNESS_SCENARIOS:-initial-load-at-bottom,stream-end-reader-position,stream-invalidate-while-reading,sidebar-open-mid-scroll,sidebar-open-while-streaming,image-mutation-mid-scroll}"

SIMULATOR_PID=""

cleanup() {
  if [[ -n "$SIMULATOR_PID" ]] && kill -0 "$SIMULATOR_PID" 2>/dev/null; then
    kill "$SIMULATOR_PID" 2>/dev/null || true
    wait "$SIMULATOR_PID" 2>/dev/null || true
  fi
}

dump_log() {
  if [[ -f "$SIMULATOR_LOG_FILE" ]]; then
    tail -n 200 "$SIMULATOR_LOG_FILE" || true
  fi
}

trap cleanup EXIT

bun run build:simulator

bun run serve --host "$SIMULATOR_HOST" --port "$SIMULATOR_PORT" --strictPort \
  >"$SIMULATOR_LOG_FILE" 2>&1 &
SIMULATOR_PID="$!"

for _ in {1..60}; do
  if curl -fsS "$SIMULATOR_URL" >/dev/null; then
    break
  fi
  if ! kill -0 "$SIMULATOR_PID" 2>/dev/null; then
    dump_log
    exit 1
  fi
  sleep 1
done

if ! curl -fsS "$SIMULATOR_URL" >/dev/null; then
  dump_log
  exit 1
fi

if ! SIMULATOR_URL="$SIMULATOR_URL" \
  SCROLL_HARNESS_VIEWPORTS="$SCROLL_HARNESS_VIEWPORTS" \
  SCROLL_HARNESS_SCENARIOS="$SCROLL_HARNESS_SCENARIOS" \
  bun run test:simulator-scroll; then
  dump_log
  exit 1
fi
