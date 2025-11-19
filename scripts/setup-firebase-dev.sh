#!/usr/bin/env bash
set -e

# Load Firebase configuration
if [ ! -f ".env.firebase" ]; then
    echo "❌ .env.firebase not found!"
    echo ""
    echo "Please copy .env.firebase.example to .env.firebase and fill in your values:"
    echo "  cp .env.firebase.example .env.firebase"
    echo ""
    exit 1
fi

# Source the configuration
source .env.firebase

# Validate required variables
REQUIRED_VARS=("FIREBASE_PROJECT_ID" "FIREBASE_WEB_APP_ID" "FIREBASE_DEV_API_KEY_NAME" "FIREBASE_WEBSOCKET_URL")
for var in "${REQUIRED_VARS[@]}"; do
    if [ -z "${!var}" ]; then
        echo "❌ Required variable $var is not set in .env.firebase"
        exit 1
    fi
done

echo "🔥 Fetching Firebase configuration..."

# Get the development API key ID first
DEV_API_KEY_ID=$(gcloud services api-keys list \
    --filter="displayName:'${FIREBASE_DEV_API_KEY_NAME}'" \
    --format="value(uid)" \
    --project="${FIREBASE_PROJECT_ID}" 2>/dev/null | head -n1)

if [ -z "$DEV_API_KEY_ID" ]; then
    echo "❌ Development API key not found!"
    echo "   Looking for: ${FIREBASE_DEV_API_KEY_NAME}"
    echo ""
    echo "   Available keys:"
    gcloud services api-keys list --project="${FIREBASE_PROJECT_ID}" --format="table(displayName)"
    exit 1
fi

# Get the actual key string
DEV_API_KEY=$(gcloud services api-keys get-key-string "$DEV_API_KEY_ID" \
    --location=global 2>/dev/null | grep keyString | cut -d: -f2 | tr -d ' ')

if [ -z "$DEV_API_KEY" ]; then
    echo "❌ Could not retrieve development API key string!"
    exit 1
fi

# Get Firebase app config
CONFIG=$(firebase apps:sdkconfig WEB "${FIREBASE_WEB_APP_ID}" \
    --project "${FIREBASE_PROJECT_ID}" 2>/dev/null | grep -A 20 '{')

AUTH_DOMAIN=$(echo "$CONFIG" | grep authDomain | cut -d'"' -f4)
PROJECT_ID=$(echo "$CONFIG" | grep projectId | cut -d'"' -f4)
STORAGE_BUCKET=$(echo "$CONFIG" | grep storageBucket | cut -d'"' -f4)
MESSAGING_SENDER_ID=$(echo "$CONFIG" | grep messagingSenderId | cut -d'"' -f4)
APP_ID=$(echo "$CONFIG" | grep appId | cut -d'"' -f4)
MEASUREMENT_ID=$(echo "$CONFIG" | grep measurementId | cut -d'"' -f4)

# Create .env.development.local
cat > .env.development.local << 'EOF'
# Auto-generated Firebase configuration for LOCAL DEVELOPMENT
# This file is git-ignored and uses the localhost-only API key
EOF

echo "VITE_FIREBASE_API_KEY=$DEV_API_KEY" >> .env.development.local
echo "VITE_FIREBASE_AUTH_DOMAIN=$AUTH_DOMAIN" >> .env.development.local
echo "VITE_FIREBASE_PROJECT_ID=$PROJECT_ID" >> .env.development.local
echo "VITE_FIREBASE_STORAGE_BUCKET=$STORAGE_BUCKET" >> .env.development.local
echo "VITE_FIREBASE_MESSAGING_SENDER_ID=$MESSAGING_SENDER_ID" >> .env.development.local
echo "VITE_FIREBASE_APP_ID=$APP_ID" >> .env.development.local
echo "VITE_FIREBASE_MEASUREMENT_ID=$MEASUREMENT_ID" >> .env.development.local
echo "VITE_WEBSOCKET_URL=${FIREBASE_WEBSOCKET_URL}" >> .env.development.local

echo "✅ Created .env.development.local with localhost-only API key"
echo "✅ You can now run: just start"
