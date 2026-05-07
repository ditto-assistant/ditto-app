#!/usr/bin/env bash
# Script to add a domain to Firebase API key referrer restrictions
# Note: You must ALSO manually add the domain to Firebase Auth in the console
#
# Usage: ./scripts/add-auth-domain.sh <domain> [environment]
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

if [ -z "$1" ]; then
    echo "Usage: $0 <domain> [environment]"
    echo ""
    echo "Arguments:"
    echo "  domain      : Domain to add (protocol and trailing slash are optional)"
    echo "               Examples: my-app--pr123.web.app, https://my-app--pr123.web.app/, localhost:3000"
    echo "  environment : 'dev' for development key, 'prod' for production key (default: prod)"
    echo ""
    echo "Examples:"
    echo "  $0 my-app--pr123.web.app prod"
    echo "  $0 https://my-app--pr123.web.app/ prod"
    echo "  $0 localhost:3000 dev"
    exit 1
fi

DOMAIN=$1
ENV_TYPE="${2:-prod}"

# Normalize domain: strip protocol and trailing slashes
# Use -E for extended regex (macOS compatible)
DOMAIN=$(echo "$DOMAIN" | sed -E 's|^https?://||' | sed 's|/$||')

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
    # Get the dev key ID from display name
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

echo "🔐 Adding domain '$DOMAIN' to $ENV_LABEL Firebase API key..."
echo ""

# =================================================================
# Add to API Key Referrer Restrictions
# =================================================================
echo "📋 Updating $ENV_LABEL API key referrer restrictions..."

# Get current API key config
API_KEY_CONFIG=$(gcloud services api-keys describe "$API_KEY_ID" \
    --location=global \
    --format=json)

# Extract current allowed referrers and clean up malformed entries
CURRENT_REFERRERS=$(echo "$API_KEY_CONFIG" | jq -r '.restrictions.browserKeyRestrictions.allowedReferrers[]?')

# Build the referrer pattern
# For localhost, use http:// and https:// patterns
if [[ "$DOMAIN" == "localhost"* ]] || [[ "$DOMAIN" == "127.0.0.1"* ]]; then
    # For localhost domains, add both http and https variants
    REFERRER_PATTERNS=(
        "http://${DOMAIN}/*"
        "https://${DOMAIN}/*"
    )
else
    # For external domains, use https only
    REFERRER_PATTERNS=("https://${DOMAIN}/*")
fi

# Clean up malformed referrers (double https://, double slashes, etc.)
CLEANED_REFERRERS=()
while IFS= read -r referrer; do
    [ -z "$referrer" ] && continue

    # Skip malformed entries (double https://, triple slashes, etc.)
    if [[ "$referrer" =~ ^https?://https?:// ]] || [[ "$referrer" =~ //// ]]; then
        echo "   🧹 Skipping malformed referrer: $referrer"
        continue
    fi
    # Skip if it's a malformed version of the domain we're adding
    if [[ "$referrer" =~ https://https://.*${DOMAIN} ]] || [[ "$referrer" =~ https://.*${DOMAIN}// ]]; then
        echo "   🧹 Skipping malformed referrer for this domain: $referrer"
        continue
    fi
    CLEANED_REFERRERS+=("$referrer")
done <<< "$CURRENT_REFERRERS"

# Check if referrers already exist (check cleaned list)
ALREADY_EXISTS=true
for pattern in "${REFERRER_PATTERNS[@]}"; do
    FOUND=false
    for cleaned in "${CLEANED_REFERRERS[@]}"; do
        if [ "$cleaned" = "$pattern" ]; then
            FOUND=true
            break
        fi
    done
    if [ "$FOUND" = false ]; then
        ALREADY_EXISTS=false
        break
    fi
done

# Count original referrers, including blank entries that should be removed.
ORIGINAL_COUNT=$(echo "$API_KEY_CONFIG" | jq -r '.restrictions.browserKeyRestrictions.allowedReferrers | length // 0')

if [ "$ALREADY_EXISTS" = true ]; then
    echo "   ✅ Domain already in API key referrers"
    # Still update to clean up malformed entries if any were found
    if [ ${#CLEANED_REFERRERS[@]} -lt "$ORIGINAL_COUNT" ]; then
        echo "   🧹 Cleaning up malformed referrers..."
        ALL_REFERRERS=$(IFS=','; echo "${CLEANED_REFERRERS[*]}")
        gcloud services api-keys update "$API_KEY_ID" \
            --location=global \
            --allowed-referrers="$ALL_REFERRERS" \
            --quiet > /dev/null
        echo "   ✅ Cleaned up malformed referrers"
    fi
else
    # Build final referrer list: cleaned referrers + new patterns
    ALL_REFERRERS=("${CLEANED_REFERRERS[@]}")
    for pattern in "${REFERRER_PATTERNS[@]}"; do
        ALL_REFERRERS+=("$pattern")
    done
    
    # Convert to comma-separated string
    ALL_REFERRERS_STR=$(IFS=','; echo "${ALL_REFERRERS[*]}")

    # Update API key
    gcloud services api-keys update "$API_KEY_ID" \
        --location=global \
        --allowed-referrers="$ALL_REFERRERS_STR" \
        --quiet > /dev/null

    echo "   ✅ Added to API key referrers"
fi

echo ""
echo "✅ $ENV_LABEL API key updated!"
echo ""
echo "📝 Next step:"
echo "   You must ALSO add the domain to Firebase Auth authorized domains:"
echo "   👉 https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/settings"
echo ""
echo "   Click 'Add domain' and enter: $DOMAIN"
echo ""
echo "⏰ Note: API key changes may take 2-3 minutes to propagate"
