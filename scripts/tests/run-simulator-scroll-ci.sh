#!/usr/bin/env bash
set -euo pipefail

if [[ -n "${SCROLL_HARNESS_SCENARIOS:-}" || -n "${SCROLL_HARNESS_VIEWPORTS:-}" ]]; then
  echo "Simulator scroll filters are fixed by CI; run the harness directly for the full suite" >&2
  exit 2
fi

SIMULATOR_HOST="${SIMULATOR_HOST:-127.0.0.1}"
SIMULATOR_PORT="${SIMULATOR_PORT:-0}"
TEMP_DIR="${TMPDIR:-/tmp}"
TEMP_DIR="${TEMP_DIR%/}"
SCROLL_HARNESS_VIEWPORTS="${SCROLL_HARNESS_VIEWPORTS:-mobile,tablet,desktop}"
# Keep one representative for each distinct scroll/geometry failure mode.
# The full harness is still available through `bun run test:simulator-scroll`.
SCROLL_HARNESS_SCENARIOS="cold-load-error-retry-recovers,v2-sidebar-create-actions,v2-desktop-sidebar-fold-keeps-layout,visible-chat-completion-stays-quiet,v2-personal-settings-layout,v2-android-keyboard-keeps-composer-visible,v2-android-keyboard-scroll-keeps-composer-docked,v2-mobile-keyboard-keeps-bottom-pin-and-clears-pixel,v2-queued-turns-keep-chronological-order-during-streaming,v2-ios-keyboard-scroll-keeps-composer-docked,v2-mobile-composer-overlays-keep-feed-height,composer-send-has-no-idle-frame-and-ime-clear-sticks,ordinary-send-never-draws-the-queue-panel,send-keeps-one-row-per-turn-and-finished-blocks,v2-android-composer-send-has-no-idle-frame-and-ime-clear-sticks,v2-mobile-connector-header-keeps-context-and-controls,initial-load-at-bottom,long-chat-opens-in-place,pagination-load-older,pagination-load-older-under-day-divider,new-chat-send-lifts-prompt-to-top,long-prompt-keeps-reply-on-screen,reply-box-keeps-answer-in-view,reply-finish-holds-scrolled-up-reader,router-stream-follows-tail-keeps-trace,stream-invalidate-while-reading,image-mutation-mid-scroll,thread-switch-cached-starts-at-bottom,v2-connector-history-reader-keeps-position,v2-connector-refetch-keeps-focus-and-place,v2-connector-remount-paints-no-transient-position,v2-connector-destination-geometry-across-providers,v2-connector-destination-buttons-stay-stable-on-blur,v2-connector-private-pair-stays-inline,v2-slack-cold-image-keeps-bottom,v2-connector-programmatic-scroll-keeps-target,v2-slack-image-collage-gallery"
export SCROLL_HARNESS_SCENARIOS

SIMULATOR_PID=""
REMOVE_SIMULATOR_LOG=false
SIMULATOR_URL=""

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

# Exercise automatic older-history loading using mobile touch gestures.
LARGE_ACCOUNT_URL="$(node -e 'const url = new URL(process.argv[1]); url.searchParams.set("scenario", "large-account"); process.stdout.write(url.href)' "$SIMULATOR_URL")"
SIMULATOR_URL="$LARGE_ACCOUNT_URL" \
  EXPECT_AUTO=1 SCROLL_INPUT=touch \
  bun run test:simulator-auto-history 2>&1 \
  | tee artifacts/simulator-auto-history-report.txt

SIMULATOR_URL="$LARGE_ACCOUNT_URL" \
  bun run test:simulator-underfilled-history 2>&1 \
  | tee artifacts/simulator-underfilled-history-report.txt

# DITTO-2802: nothing pages into a transcript the reader cannot see, and an
# older page in flight when they leave is aborted. Exit 2 (a case whose
# precondition did not hold) fails the gate too; it proved nothing.
SIMULATOR_URL="$SIMULATOR_URL" \
  bun run test:simulator-hidden-history 2>&1 \
  | tee artifacts/simulator-hidden-history-report.txt

SIMULATOR_URL="$LARGE_ACCOUNT_URL" \
  SCROLL_INPUT=touch bun run test:simulator-connector-auto-history 2>&1 \
  | tee artifacts/simulator-connector-auto-history-report.txt

SIMULATOR_URL="$LARGE_ACCOUNT_URL" \
  SCROLL_INPUT=scrollbar bun run test:simulator-connector-auto-history 2>&1 \
  | tee artifacts/simulator-connector-scrollbar-history-report.txt

SIMULATOR_URL="$LARGE_ACCOUNT_URL" EXPECT_AUTO=1 \
  SCROLL_INPUT=scrollbar bun run test:simulator-auto-history 2>&1 \
  | tee artifacts/simulator-scrollbar-history-report.txt
