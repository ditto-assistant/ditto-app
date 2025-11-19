#!/usr/bin/env bash
set -e

echo "🚀 Ditto Development Setup"
echo "=========================="
echo ""

# Check for gcloud
if ! command -v gcloud &> /dev/null; then
    echo "❌ gcloud CLI not found!"
    echo ""
    echo "Please install Google Cloud SDK:"
    echo "  macOS: brew install --cask google-cloud-sdk"
    echo "  Linux: https://cloud.google.com/sdk/docs/install"
    echo ""
    exit 1
fi

# Check for firebase CLI
if ! command -v firebase &> /dev/null; then
    echo "❌ Firebase CLI not found!"
    echo ""
    echo "Please install Firebase CLI:"
    echo "  npm install -g firebase-tools"
    echo ""
    exit 1
fi

# Check authentication
if ! gcloud auth list --filter=status:ACTIVE --format="value(account)" | grep -q .; then
    echo "❌ Not authenticated with gcloud"
    echo ""
    echo "Please run: gcloud auth login"
    echo ""
    exit 1
fi

# Set project
CURRENT_PROJECT=$(gcloud config get-value project 2>/dev/null)
if [ "$CURRENT_PROJECT" != "ditto-app-dev" ]; then
    echo "⚠️  Setting project to ditto-app-dev..."
    gcloud config set project ditto-app-dev
fi

echo "✅ Authenticated as: $(gcloud auth list --filter=status:ACTIVE --format='value(account)')"
echo "✅ Project: ditto-app-dev"
echo ""

# Fetch Firebase config
echo "🔥 Fetching Firebase configuration..."

# Get the development API key (localhost-only)
DEV_API_KEY=$(gcloud services api-keys list \
    --filter="displayName:'Browser key - Development (localhost only)'" \
    --format="value(keyString)" \
    --project=ditto-app-dev 2>/dev/null | head -n1)

if [ -z "$DEV_API_KEY" ]; then
    echo "❌ Development API key not found!"
    echo "   Please contact the team for access to the Firebase project."
    exit 1
fi

# Get Firebase app config
CONFIG=$(firebase apps:sdkconfig WEB 1:22790208601:web:b6ee532b2e8a048d1a0548 --project ditto-app-dev 2>/dev/null | grep -A 20 '{')

AUTH_DOMAIN=$(echo "$CONFIG" | grep authDomain | cut -d'"' -f4)
PROJECT_ID=$(echo "$CONFIG" | grep projectId | cut -d'"' -f4)
STORAGE_BUCKET=$(echo "$CONFIG" | grep storageBucket | cut -d'"' -f4)
MESSAGING_SENDER_ID=$(echo "$CONFIG" | grep messagingSenderId | cut -d'"' -f4)
APP_ID=$(echo "$CONFIG" | grep appId | cut -d'"' -f4)
MEASUREMENT_ID=$(echo "$CONFIG" | grep measurementId | cut -d'"' -f4)

# Create .env.development.local
cat > .env.development.local << EOF
# Auto-generated Firebase configuration for LOCAL DEVELOPMENT
# Generated: $(date)
# This file is git-ignored and uses the localhost-only API key

VITE_FIREBASE_API_KEY=$DEV_API_KEY
VITE_FIREBASE_AUTH_DOMAIN=$AUTH_DOMAIN
VITE_FIREBASE_PROJECT_ID=$PROJECT_ID
VITE_FIREBASE_STORAGE_BUCKET=$STORAGE_BUCKET
VITE_FIREBASE_MESSAGING_SENDER_ID=$MESSAGING_SENDER_ID
VITE_FIREBASE_APP_ID=$APP_ID
VITE_FIREBASE_MEASUREMENT_ID=$MEASUREMENT_ID
VITE_WEBSOCKET_URL=wss://websocket-server-m4cg7rn54q-uc.a.run.app
EOF

echo "✅ Created .env.development.local with localhost-only API key"
echo ""

# Install dependencies if needed
if [ ! -d "node_modules" ]; then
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
echo ""
echo "Happy coding! 🚀"
