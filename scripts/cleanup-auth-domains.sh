#!/usr/bin/env bash
# Script to clean up Firebase API key referrer restrictions
#
# This script ONLY removes clearly malformed entries like:
# - Double protocols: https://https://...
# - Excessive slashes: ////
#
# It does NOT consolidate or modify valid entries.
#
# Usage: ./scripts/cleanup-auth-domains.sh [environment]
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

# Select the API key based on environment
if [ "$ENV_TYPE" = "dev" ]; then
    if [ -z "$FIREBASE_DEV_API_KEY_NAME" ]; then
        echo "❌ FIREBASE_DEV_API_KEY_NAME not set in .env.firebase"
        exit 1
    fi
    API_KEY_ID=$(gcloud services api-keys list \
        --filter="displayName:'${FIREBASE_DEV_API_KEY_NAME}'" \
        --format="value(uid)" \
        --project="${FIREBASE_PROJECT_ID}" 2>/dev/null | head -n1)
    ENV_LABEL="Development"
else
    if [ -z "$FIREBASE_PROD_API_KEY_ID" ]; then
        echo "❌ FIREBASE_PROD_API_KEY_ID not set in .env.firebase"
        exit 1
    fi
    API_KEY_ID="$FIREBASE_PROD_API_KEY_ID"
    ENV_LABEL="Production"
fi

if [ -z "$API_KEY_ID" ]; then
    echo "❌ Could not find $ENV_LABEL API key!"
    exit 1
fi

echo "🧹 Cleaning up $ENV_LABEL Firebase API key referrers..."
echo ""

# Get current API key config
API_KEY_CONFIG=$(gcloud services api-keys describe "$API_KEY_ID" \
    --location=global \
    --format=json)

# Extract current allowed referrers
CURRENT_REFERRERS=$(echo "$API_KEY_CONFIG" | jq -r '.restrictions.browserKeyRestrictions.allowedReferrers[]?' 2>/dev/null || echo "")

if [ -z "$CURRENT_REFERRERS" ]; then
    echo "   (No referrers configured)"
    exit 0
fi

# Clean up referrers - ONLY remove clearly malformed entries
CLEANED_REFERRERS=()
REMOVED_ENTRIES=()

while IFS= read -r referrer; do
    [ -z "$referrer" ] && continue
    
    # Only remove clearly malformed entries (double protocol, quadruple slashes)
    if [[ "$referrer" =~ ^https?://https?:// ]] || [[ "$referrer" =~ //// ]]; then
        echo "   🗑️  Removing malformed: $referrer"
        REMOVED_ENTRIES+=("$referrer")
    else
        CLEANED_REFERRERS+=("$referrer")
    fi
done <<< "$CURRENT_REFERRERS"

# Check for duplicates
UNIQUE_REFERRERS=()
for referrer in "${CLEANED_REFERRERS[@]}"; do
    IS_DUPLICATE=false
    for unique in "${UNIQUE_REFERRERS[@]}"; do
        if [ "$referrer" = "$unique" ]; then
            IS_DUPLICATE=true
            echo "   🗑️  Removing duplicate: $referrer"
            REMOVED_ENTRIES+=("$referrer")
            break
        fi
    done
    if [ "$IS_DUPLICATE" = false ]; then
        UNIQUE_REFERRERS+=("$referrer")
    fi
done

REMOVED_COUNT=${#REMOVED_ENTRIES[@]}
FINAL_COUNT=${#UNIQUE_REFERRERS[@]}

if [ "$REMOVED_COUNT" -eq 0 ]; then
    echo "   ✅ No cleanup needed - all referrers are valid"
    echo ""
    echo "📋 Current referrers:"
    for referrer in "${UNIQUE_REFERRERS[@]}"; do
        echo "   ✅ $referrer"
    done
    exit 0
fi

echo ""
echo "📊 Summary:"
echo "   Removed: $REMOVED_COUNT entries"
echo "   Keeping: $FINAL_COUNT referrers"
echo ""

# Show what we're keeping
echo "📋 Referrers to keep:"
for referrer in "${UNIQUE_REFERRERS[@]}"; do
    echo "   ✅ $referrer"
done
echo ""

# Ask for confirmation
read -p "⚠️  Apply these changes? (y/N) " -n 1 -r
echo ""

if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    echo "❌ Aborted - no changes made"
    exit 1
fi

# Convert to comma-separated string
ALL_REFERRERS_STR=$(IFS=','; echo "${UNIQUE_REFERRERS[*]}")

# Update API key
echo "💾 Updating API key..."
gcloud services api-keys update "$API_KEY_ID" \
    --location=global \
    --allowed-referrers="$ALL_REFERRERS_STR" \
    --quiet

echo "   ✅ Cleanup complete!"
echo ""
echo "⏰ Note: API key changes may take 2-3 minutes to propagate"
