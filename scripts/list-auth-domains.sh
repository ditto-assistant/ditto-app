#!/usr/bin/env bash
# Script to list API key referrers for Firebase
#
# Note: This shows API key browser restrictions, NOT Firebase Auth authorized domains.
# Firebase Auth domains must be managed separately in the Firebase Console.
#
# Usage: ./scripts/list-auth-domains.sh [environment]
#        environment: 'dev' or 'prod' (default: prod)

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
if [ -z "$FIREBASE_PROJECT_ID" ]; then
    echo "❌ FIREBASE_PROJECT_ID not set in .env.firebase"
    exit 1
fi

ENV_TYPE="${1:-prod}"

# Validate environment type
if [ "$ENV_TYPE" != "dev" ] && [ "$ENV_TYPE" != "prod" ]; then
    echo "❌ Invalid environment: $ENV_TYPE"
    echo "   Must be 'dev' or 'prod'"
    exit 1
fi

if [ "$ENV_TYPE" = "dev" ]; then
    ENV_LABEL="Development"
else
    ENV_LABEL="Production"
fi

echo "🔍 API Key Referrers ($ENV_LABEL)"
echo "================================="
echo ""
echo "Project: $FIREBASE_PROJECT_ID"
echo ""

# Check for gcloud
if ! command -v gcloud &> /dev/null; then
    echo "❌ gcloud CLI not found!"
    echo ""
    echo "Please install the Google Cloud SDK:"
    echo "  https://cloud.google.com/sdk/docs/install"
    echo ""
    exit 1
fi

echo "📋 API Key Browser Restrictions:"
echo "   (These restrict which websites can use the Firebase API key)"
echo ""

if [ "$ENV_TYPE" = "dev" ]; then
    if [ -z "$FIREBASE_DEV_API_KEY_NAME" ]; then
        echo "❌ FIREBASE_DEV_API_KEY_NAME not set in .env.firebase"
        exit 1
    fi
    API_KEY_ID=$(gcloud services api-keys list \
        --filter="displayName:'${FIREBASE_DEV_API_KEY_NAME}'" \
        --format="value(uid)" \
        --project="${FIREBASE_PROJECT_ID}" 2>/dev/null | head -n1)
else
    if [ -z "$FIREBASE_PROD_API_KEY_ID" ]; then
        echo "❌ FIREBASE_PROD_API_KEY_ID not set in .env.firebase"
        exit 1
    fi
    API_KEY_ID="$FIREBASE_PROD_API_KEY_ID"
fi

if [ -z "$API_KEY_ID" ]; then
    echo "❌ Could not find $ENV_LABEL API key!"
    exit 1
fi

# Get API key config
API_KEY_CONFIG=$(gcloud services api-keys describe "$API_KEY_ID" \
    --location=global \
    --format=json)

# Extract and display referrers
REFERRERS=$(echo "$API_KEY_CONFIG" | jq -r '.restrictions.browserKeyRestrictions.allowedReferrers[]?' 2>/dev/null || echo "")

MALFORMED_COUNT=0
VALID_COUNT=0

if [ -z "$REFERRERS" ]; then
    echo "   (No referrers configured - API key is unrestricted!)"
else
    echo "$REFERRERS" | while IFS= read -r referrer; do
        # Highlight malformed entries (double protocol, excessive slashes)
        if [[ "$referrer" =~ ^https?://https?:// ]] || [[ "$referrer" =~ //// ]]; then
            echo "   ❌ $referrer"
            echo "      └─ MALFORMED: duplicate protocol or slashes - should be removed"
        else
            echo "   ✅ $referrer"
        fi
    done
fi

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""
echo "⚠️  IMPORTANT: API key referrers and Firebase Auth domains are DIFFERENT:"
echo ""
echo "   📌 API Key Referrers (shown above):"
echo "      - Restrict which websites can use the Firebase API key"
echo "      - Use full URLs with wildcards: https://example.com/*"
echo "      - Managed via: gcloud or Google Cloud Console"
echo ""
echo "   📌 Firebase Auth Authorized Domains:"
echo "      - Control OAuth redirect URLs for authentication"
echo "      - Use bare domain names: example.com"
echo "      - Managed via Firebase Console (cannot be scripted):"
echo "        https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/settings"
echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""
echo "📝 To add a new domain:"
echo "   ./scripts/add-auth-domain.sh <domain> $ENV_TYPE"
echo ""
echo "🧹 To clean up malformed entries:"
echo "   ./scripts/cleanup-auth-domains.sh $ENV_TYPE"

