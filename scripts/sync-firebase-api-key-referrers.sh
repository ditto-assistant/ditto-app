#!/usr/bin/env bash
# Sync expected Firebase API key browser referrers.
#
# This is additive for keys that declare expectedAllowedReferrers. It preserves
# existing referrers and adds missing expected entries. For production, the
# checked-in expectation is intentionally no browser referrer restriction.
#
# Usage:
#   ./scripts/sync-firebase-api-key-referrers.sh dev
#   ./scripts/sync-firebase-api-key-referrers.sh dev --apply
#   ./scripts/sync-firebase-api-key-referrers.sh prod

set -euo pipefail

ENV_TYPE="${1:-}"
APPLY=false
CONFIG_FILE="scripts/firebase-api-key-referrers.json"

if [ -z "$ENV_TYPE" ]; then
    echo "Usage: $0 <dev|prod|local-qa> [--apply]"
    exit 1
fi

shift || true
while [ "$#" -gt 0 ]; do
    case "$1" in
        --apply)
            APPLY=true
            shift
            ;;
        --config)
            CONFIG_FILE="${2:-}"
            if [ -z "$CONFIG_FILE" ]; then
                echo "Missing value for --config"
                exit 1
            fi
            shift 2
            ;;
        -h|--help)
            sed -n '1,14p' "$0"
            exit 0
            ;;
        *)
            echo "Unknown argument: $1"
            exit 1
            ;;
    esac
done

case "$ENV_TYPE" in
    dev)
        CONFIG_KEY="development"
        ENV_LABEL="Development"
        ;;
    prod)
        CONFIG_KEY="production"
        ENV_LABEL="Production"
        ;;
    local-qa)
        CONFIG_KEY="localQa"
        ENV_LABEL="Local QA"
        ;;
    *)
        echo "Invalid environment: $ENV_TYPE. Use dev, prod or local-qa."
        exit 1
        ;;
esac

if [ ! -f ".env.firebase" ]; then
    echo ".env.firebase not found. Run ./scripts/setup-dev.sh or copy .env.firebase.example."
    exit 1
fi

if [ ! -f "$CONFIG_FILE" ]; then
    echo "Config file not found: $CONFIG_FILE"
    exit 1
fi

source .env.firebase

if [ -z "${FIREBASE_PROJECT_ID:-}" ]; then
    echo "FIREBASE_PROJECT_ID not set in .env.firebase"
    exit 1
fi

for tool in gcloud jq; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        echo "$tool is required"
        exit 1
    fi
done

KEY_ENV=$(jq -r --arg key "$CONFIG_KEY" '.[$key].keyEnv' "$CONFIG_FILE")
ALLOW_MISSING_BROWSER_RESTRICTIONS=$(jq -r --arg key "$CONFIG_KEY" '.[$key].allowMissingBrowserRestrictions // false' "$CONFIG_FILE")

if [ "$KEY_ENV" = "FIREBASE_DEV_API_KEY_NAME" ]; then
    if [ -z "${FIREBASE_DEV_API_KEY_NAME:-}" ]; then
        echo "FIREBASE_DEV_API_KEY_NAME not set in .env.firebase"
        exit 1
    fi
    API_KEY_ID=$(
        gcloud services api-keys list \
            --filter="displayName:'${FIREBASE_DEV_API_KEY_NAME}'" \
            --format="value(uid)" \
            --project="${FIREBASE_PROJECT_ID}" 2>/dev/null | head -n1
    )
elif [ "$KEY_ENV" = "FIREBASE_PROD_API_KEY_ID" ]; then
    API_KEY_ID="${FIREBASE_PROD_API_KEY_ID:-}"
elif [ "$KEY_ENV" = "FIREBASE_LOCAL_QA_API_KEY_ID" ]; then
    API_KEY_ID="${FIREBASE_LOCAL_QA_API_KEY_ID:-}"
else
    echo "Unsupported keyEnv in $CONFIG_FILE: $KEY_ENV"
    exit 1
fi

if [ -z "$API_KEY_ID" ]; then
    echo "Could not resolve $ENV_LABEL Firebase API key"
    exit 1
fi

TMP_DIR=$(mktemp -d)
trap 'rm -rf "$TMP_DIR"' EXIT

CURRENT_CONFIG="$TMP_DIR/current-api-key.json"
PATCH_REFERRERS="$TMP_DIR/allowed-referrers.txt"

gcloud services api-keys describe "$API_KEY_ID" \
    --project="$FIREBASE_PROJECT_ID" \
    --location=global \
    --format=json > "$CURRENT_CONFIG"

if [ "$CONFIG_KEY" = "localQa" ] && \
    [ "$(jq -r '.displayName' "$CURRENT_CONFIG")" != "Browser key - Local QA" ]; then
    echo "Refusing to modify a key that is not the dedicated Local QA key." >&2
    exit 1
fi

CURRENT_COUNT=$(jq -r '.restrictions.browserKeyRestrictions.allowedReferrers | length // 0' "$CURRENT_CONFIG")
EXPECTED_COUNT=$(jq -r --arg key "$CONFIG_KEY" '.[$key].expectedAllowedReferrers | length' "$CONFIG_FILE")

echo "Firebase project: ${FIREBASE_PROJECT_ID}"
echo "${ENV_LABEL} key: ${API_KEY_ID}"

if [ "$ALLOW_MISSING_BROWSER_RESTRICTIONS" = "true" ] && [ "$EXPECTED_COUNT" -eq 0 ]; then
    if [ "$CURRENT_COUNT" -eq 0 ]; then
        echo ""
        echo "Browser referrer restrictions are absent, as expected."
        exit 0
    fi

    echo ""
    echo "Unexpected browser referrer restrictions are present:"
    jq -r '.restrictions.browserKeyRestrictions.allowedReferrers[] | "  - \(.)"' "$CURRENT_CONFIG"
    echo ""
    echo "Not modifying this key. Remove the referrer allowlist manually only after confirming blast radius."
    exit 2
fi

MISSING=$(
    jq -r --arg key "$CONFIG_KEY" --slurpfile config "$CONFIG_FILE" \
        '($config[0][$key].expectedAllowedReferrers // []) - (.restrictions.browserKeyRestrictions.allowedReferrers // []) | .[]?' \
        "$CURRENT_CONFIG"
)

if [ -z "$MISSING" ]; then
    echo ""
    echo "No expected referrers are missing."
else
    echo ""
    echo "Missing expected referrers:"
    echo "$MISSING" | sed 's/^/  - /'
fi

jq -r --arg key "$CONFIG_KEY" --slurpfile config "$CONFIG_FILE" \
    '(((.restrictions.browserKeyRestrictions.allowedReferrers // []) + ($config[0][$key].expectedAllowedReferrers // [])) | unique) | join(",")' \
    "$CURRENT_CONFIG" > "$PATCH_REFERRERS"

NEXT_COUNT=$(tr ',' '\n' < "$PATCH_REFERRERS" | sed '/^$/d' | wc -l | tr -d ' ')
echo ""
echo "Allowed referrer count: ${CURRENT_COUNT} current, ${NEXT_COUNT} after sync"

if [ "$APPLY" != true ]; then
    echo ""
    echo "Dry run only. Re-run with --apply to update Firebase API key referrers."
    exit 0
fi

gcloud services api-keys update "$API_KEY_ID" \
    --project="$FIREBASE_PROJECT_ID" \
    --location=global \
    --allowed-referrers="$(cat "$PATCH_REFERRERS")" \
    --quiet >/dev/null

echo ""
echo "Firebase API key referrers updated."
