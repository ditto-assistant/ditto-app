#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd -- "${SCRIPT_DIR}/.." && pwd)
cd "${REPO_ROOT}"

echo "🚀 Ditto Development Setup"
echo "=========================="
echo ""

if [ ! -f ".env.firebase" ]; then
    echo "❌ .env.firebase not found!"
    echo ""
    echo "Please copy .env.firebase.example to .env.firebase and fill in your values:"
    echo "  cp .env.firebase.example .env.firebase"
    echo ""
    exit 1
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
