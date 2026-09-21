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
SCROLL_HARNESS_SCENARIOS="${SCROLL_HARNESS_SCENARIOS:-v2-android-keyboard-keeps-composer-visible,compaction-summary-routes-to-notifications-bell,initial-load-at-bottom,send-lifts-prompt-to-top,short-reply-stays-lifted,stream-end-reader-position,stream-invalidate-while-reading,sidebar-open-mid-scroll,sidebar-open-while-streaming,image-mutation-mid-scroll,v2-mobile-connector-header-keeps-context-and-controls,v2-narrow-chat-directory-keeps-last-row-above-command-region,v2-mobile-queued-panel-spans-composer,v2-mobile-chat-contact-sidebar-scrolls,surface-return-resumes-reading-position,surface-return-while-streaming-resumes-reading-position,surface-return-same-thread-scrolls-to-bottom,thread-switch-cached-starts-at-bottom,v2-connector-history-reader-keeps-position,v2-connector-thread-switch-isolates-reading-position,v2-connector-refetch-keeps-focus-and-place,v2-connector-failed-poll-keeps-surface,v2-connector-remount-paints-no-transient-position}"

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
SCROLL_VIEWPORTS=(mobile tablet desktop)
SCROLL_VIEWPORT_REPORTS=()
SCROLL_VIEWPORT_PIDS=()

# Each harness process gets its own browser and browser context, while every
# process reads the one already-built simulator bundle from the same preview
# server. The viewport suites do not share client-side simulator state, so
# running them together cuts the critical path without paying for extra installs
# or builds.
for viewport in "${SCROLL_VIEWPORTS[@]}"; do
  viewport_report="artifacts/simulator-scroll-${viewport}-report.txt"
  SCROLL_VIEWPORT_REPORTS+=("$viewport_report")
  (
    SIMULATOR_URL="$SIMULATOR_URL" \
      SCROLL_HARNESS_VIEWPORTS="$viewport" \
      bun run test:simulator-scroll 2>&1 | tee "$viewport_report"
  ) &
  SCROLL_VIEWPORT_PIDS+=("$!")
done

HARNESS_FAILED=false
for index in "${!SCROLL_VIEWPORT_PIDS[@]}"; do
  if ! wait "${SCROLL_VIEWPORT_PIDS[$index]}"; then
    HARNESS_FAILED=true
  fi
done

# Keep the existing single evidence entry point for artifact consumers, while
# retaining the per-viewport reports that make a failed shard immediately clear.
: >"$SCROLL_REPORT"
for viewport_report in "${SCROLL_VIEWPORT_REPORTS[@]}"; do
  cat "$viewport_report" >>"$SCROLL_REPORT"
done

if [[ "$HARNESS_FAILED" == true ]]; then
  dump_log
  exit 1
fi

for viewport_report in "${SCROLL_VIEWPORT_REPORTS[@]}"; do
  grep -Eq '^Result: [1-9][0-9]*/[1-9][0-9]* passed' "$viewport_report"
done

# Reuse the same built simulator and browser installation for the Atlas's
# delayed first-subject and failed-poll regressions. Pipefail preserves failures.
SIMULATOR_URL="$SIMULATOR_URL" \
  bun run test:simulator-atlas-refresh 2>&1 \
  | tee artifacts/simulator-atlas-refresh-report.txt
