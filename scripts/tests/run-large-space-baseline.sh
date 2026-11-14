#!/usr/bin/env bash
# DITTO-2802 initial fixed matrix. Run only on authorized compute.
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p .tmp/ditto-2802
run_dir=$(mktemp -d .tmp/ditto-2802/baseline.XXXXXX)
SIMULATOR_SOLID_BUILD=production bun run build:simulator
SIMULATOR_GZIP=1 SIMULATOR_HOST=127.0.0.1 SIMULATOR_PORT=0 SIMULATOR_READY_FILE="$PWD/$run_dir/ready" \
  bun scripts/tests/start-simulator-preview.ts >"$run_dir/server.log" 2>&1 &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true' EXIT
for ((attempt=0; attempt<60; attempt++)); do
  test -s "$run_dir/ready" && break
  kill -0 "$server_pid" 2>/dev/null || { cat "$run_dir/server.log"; exit 1; }
  sleep 1
done
test -s "$run_dir/ready" || { cat "$run_dir/server.log"; exit 1; }
export SIMULATOR_URL
SIMULATOR_URL=$(cat "$run_dir/ready")
# Index-only Boat sync deliberately has no .git or credentials.
if [[ -n "${BENCHMARK_SHA:-}" ]]; then
  [[ "$BENCHMARK_SHA" =~ ^[0-9a-f]{40}$ ]] || { echo 'BENCHMARK_SHA must be a full SHA' >&2; exit 1; }
  printf '%s\n' "$BENCHMARK_SHA" >"$run_dir/head.txt"
else
  git rev-parse HEAD >"$run_dir/head.txt"
fi
export BENCHMARK_SHA
BENCHMARK_SHA=$(cat "$run_dir/head.txt")
uname -a >"$run_dir/hardware.txt"
exit_code=0
for scenario in large-space-20k large-space-50k; do
  for cpu in 1 4 6; do
    network=slow3g
    latency=1500
    if [[ "$cpu" == 1 ]]; then network=native; latency=0; fi
    status=0
    LS_SCENARIO="$scenario" LS_CPU="$cpu" LS_NETWORK="$network" \
      SIM_LATENCY="$latency" LS_RUNS=3 LS_PHASE_MS=6000 \
      LS_OUT="$run_dir/$scenario-$cpu.json" \
      bun scripts/tests/simulator-large-space-perf.ts >"$run_dir/$scenario-$cpu.log" 2>&1 || status=$?
    cat "$run_dir/$scenario-$cpu.log"
    if [[ "$status" == 1 ]] && grep -q '^RESULT: FAIL' "$run_dir/$scenario-$cpu.log"; then exit_code=1
    elif [[ "$status" != 0 && "$exit_code" == 0 ]]; then exit_code=2; fi
  done
done
printf 'Raw results: %s (exit %s)\n' "$run_dir" "$exit_code"
exit "$exit_code"
