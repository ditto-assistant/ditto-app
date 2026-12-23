#!/usr/bin/env bash
# Builds two simulator bundles that keep the real Workbox service worker
# (VITE_SIMULATOR_PWA=true) and differ only in their version, then runs the
# update harness, which serves them itself on an ephemeral port and tears the
# server down when it exits.
set -euo pipefail

TEMP_DIR="${TMPDIR:-/tmp}"
TEMP_DIR="${TEMP_DIR%/}"
BUILD_ROOT="$(mktemp -d "${TEMP_DIR}/ditto-pwa-update.XXXXXX")"
trap 'rm -rf "$BUILD_ROOT"' EXIT

for build in a:9.0.0 b:9.0.1; do
  name="${build%%:*}"
  VITE_SIMULATOR=true VITE_SIMULATOR_PWA=true VITE_APP_VERSION="${build#*:}" \
    bunx vite build --mode simulator --outDir "$BUILD_ROOT/$name" --emptyOutDir
done

for name in a b; do
  if [[ ! -f "$BUILD_ROOT/$name/sw.js" ]]; then
    echo "build $name produced no sw.js; is VITE_SIMULATOR_PWA honoured?" >&2
    exit 1
  fi
done
# Two builds with the same sw.js would make every scenario vacuous: the
# browser would find no update to install.
if cmp -s "$BUILD_ROOT/a/sw.js" "$BUILD_ROOT/b/sw.js"; then
  echo "build a and b produced the same sw.js; nothing to update to" >&2
  exit 1
fi

mkdir -p artifacts
PWA_BUILD_A="$BUILD_ROOT/a" PWA_BUILD_B="$BUILD_ROOT/b" \
  bun scripts/tests/simulator-pwa-update.ts "$@" 2>&1 |
  tee artifacts/simulator-pwa-update-report.txt
