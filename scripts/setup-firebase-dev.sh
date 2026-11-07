#!/usr/bin/env bash
# Compatibility entry point: local Firebase config comes from Secret Manager.
set -euo pipefail
SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
exec "$SCRIPT_DIR/setup-local-qa.sh"
