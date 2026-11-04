#!/bin/bash
set -euo pipefail
: "${TOOL_DIR:?}"
[[ "$(git rev-parse HEAD)" == "$(git rev-parse 'refs/tags/v3.41.4^{commit}')" ]] || { echo 'Wrong catch-up commit' >&2; exit 1; }
git apply --check "$TOOL_DIR/scripts/ios-release/catchup-3.41.4.patch"
git apply "$TOOL_DIR/scripts/ios-release/catchup-3.41.4.patch"
mkdir -p scripts/ios-release
cp "$TOOL_DIR/scripts/ios-release/archive.sh" "$TOOL_DIR/scripts/ios-release/verify.sh" scripts/ios-release/
