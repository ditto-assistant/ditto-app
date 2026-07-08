#!/usr/bin/env bash
set -euo pipefail

PORT="${SIMULATOR_PORT:-3003}"
HOST="${SIMULATOR_HOST:-127.0.0.1}"
SIMULATOR_URL="${SIMULATOR_URL:-http://${HOST}:${PORT}/}"
SIMULATOR_LOG_FILE="${SIMULATOR_LOG_FILE:-${TMPDIR:-/tmp}/ditto-simulator-stability.log}"

cleanup() {
  if [[ -n "${SIMULATOR_PID:-}" ]]; then
    kill "${SIMULATOR_PID}" 2>/dev/null || true
    wait "${SIMULATOR_PID}" 2>/dev/null || true
  fi
}
trap cleanup EXIT

rm -f "${SIMULATOR_LOG_FILE}"
bun run simulator --host "${HOST}" --port "${PORT}" >"${SIMULATOR_LOG_FILE}" 2>&1 &
SIMULATOR_PID=$!

for _ in {1..60}; do
  if curl -fsS "${SIMULATOR_URL}" >/dev/null 2>&1; then
    break
  fi
  if ! kill -0 "${SIMULATOR_PID}" 2>/dev/null; then
    cat "${SIMULATOR_LOG_FILE}" >&2 || true
    exit 1
  fi
  sleep 1
done

SIMULATOR_URL="${SIMULATOR_URL}" bun run test:simulator-stability
