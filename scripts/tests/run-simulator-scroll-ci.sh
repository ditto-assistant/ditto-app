#!/usr/bin/env bash
set -euo pipefail

if [[ -n "${SCROLL_HARNESS_SCENARIOS:-}" || -n "${SCROLL_HARNESS_VIEWPORTS:-}" ]]; then
  echo "Simulator scroll filters are local-only; CI must run the full suite" >&2
  exit 2
fi

SIMULATOR_HOST="${SIMULATOR_HOST:-127.0.0.1}"
SIMULATOR_PORT="${SIMULATOR_PORT:-0}"
TEMP_DIR="${TMPDIR:-/tmp}"
TEMP_DIR="${TEMP_DIR%/}"
SCROLL_HARNESS_VIEWPORTS="${SCROLL_HARNESS_VIEWPORTS:-mobile,tablet,desktop}"
SCROLL_HARNESS_SCENARIOS="${SCROLL_HARNESS_SCENARIOS:-compaction-summary-routes-to-notifications-bell,initial-load-at-bottom,send-lifts-prompt-to-top,short-reply-stays-lifted,stream-end-reader-position,stream-invalidate-while-reading,sidebar-open-mid-scroll,sidebar-open-while-streaming,image-mutation-mid-scroll,v2-mobile-connector-header-keeps-context-and-controls,v2-narrow-chat-directory-keeps-last-row-above-command-region,v2-mobile-queued-panel-spans-composer,v2-mobile-chat-contact-sidebar-scrolls,surface-return-resumes-reading-position,surface-return-while-streaming-resumes-reading-position,surface-return-same-thread-scrolls-to-bottom,thread-switch-cached-starts-at-bottom,v2-connector-history-reader-keeps-position,v2-connector-thread-switch-isolates-reading-position,v2-connector-refetch-keeps-focus-and-place,v2-connector-failed-poll-keeps-surface,v2-connector-remount-paints-no-transient-position}"

SIMULATOR_PID=""
REMOVE_SIMULATOR_LOG=false

if [[ -z "${SIMULATOR_LOG_FILE:-}" ]]; then
  SIMULATOR_LOG_FILE="$(mktemp "${TEMP_DIR}/ditto-simulator-scroll.XXXXXX")"
  REMOVE_SIMULATOR_LOG=true
fi

SIMULATOR_READY_FILE="$(mktemp "${TEMP_DIR}/ditto-simulator-scroll-ready.XXXXXX")"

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

mkdir -p artifacts
SCROLL_REPORT="artifacts/simulator-scroll-report.txt"
if ! SIMULATOR_URL="$SIMULATOR_URL" \
  bun run test:simulator-scroll 2>&1 | tee "$SCROLL_REPORT"; then
  dump_log
  exit 1
fi

grep -Eq '^Result: [1-9][0-9]*/[1-9][0-9]* passed' "$SCROLL_REPORT"
