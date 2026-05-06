#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd -- "${SCRIPT_DIR}/.." && pwd)
cd "${REPO_ROOT}"

echo "🚀 Ditto Development Setup"
echo "=========================="
echo ""

if [ ! -f ".env.firebase" ] || [ "${DITTO_DEV_ENV_FORCE_SYNC:-}" = "1" ]; then
    if ! "${SCRIPT_DIR}/sync-dev-env-secret.sh"; then
        echo "⚠️  Secret Manager sync failed; continuing if local env files already exist."
    fi
    echo ""
fi

"${SCRIPT_DIR}/setup-firebase-dev.sh"
echo ""

if [ ! -x "node_modules/.bin/vite" ] || [ ! -x "node_modules/.bin/vitest" ]; then
    if ! command -v bun >/dev/null 2>&1; then
        echo "❌ bun CLI not found. Install it from https://bun.sh/"
        exit 1
    fi

    echo "📦 Installing dependencies..."
    bun install
    echo "✅ Dependencies installed"
    echo ""
fi

echo "🎉 Development environment ready!"
echo ""
echo "Next steps:"
echo "  • Start dev server: bun run start (or 'just start' if you have just installed)"
echo "  • Build for production: bun run build"
echo "  • Run tests: bun test"
