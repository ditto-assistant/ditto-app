#!/usr/bin/env bash
# Sync permanent Firebase Auth authorized domains from repo config.
#
# This is intentionally additive by default: it preserves Firebase preview
# domains and other live entries, then adds any missing expected domains.
#
# Usage:
#   ./scripts/sync-firebase-auth-domains.sh
#   ./scripts/sync-firebase-auth-domains.sh --apply

set -euo pipefail

APPLY=false
CONFIG_FILE="scripts/firebase-auth-authorized-domains.json"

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
            sed -n '1,12p' "$0"
            exit 0
            ;;
        *)
            echo "Unknown argument: $1"
            exit 1
            ;;
    esac
done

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

for tool in curl gcloud jq; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        echo "$tool is required"
        exit 1
    fi
done

TMP_DIR=$(mktemp -d)
trap 'rm -rf "$TMP_DIR"' EXIT

CURRENT_CONFIG="$TMP_DIR/current-config.json"
PATCH_BODY="$TMP_DIR/authorized-domains-patch.json"
TOKEN=$(gcloud auth print-access-token)
CONFIG_URL="https://identitytoolkit.googleapis.com/admin/v2/projects/${FIREBASE_PROJECT_ID}/config"

curl -sS \
    -H "Authorization: Bearer ${TOKEN}" \
    -H "X-Goog-User-Project: ${FIREBASE_PROJECT_ID}" \
    "$CONFIG_URL" > "$CURRENT_CONFIG"

if jq -e '.error' "$CURRENT_CONFIG" >/dev/null; then
    jq '.error' "$CURRENT_CONFIG"
    exit 1
fi

jq -s \
    '{ authorizedDomains: (((.[0].authorizedDomains // []) + (.[1].authorizedDomains // [])) | unique) }' \
    "$CURRENT_CONFIG" \
    "$CONFIG_FILE" > "$PATCH_BODY"

echo "Firebase project: ${FIREBASE_PROJECT_ID}"
echo "Expected permanent domains from ${CONFIG_FILE}:"
jq -r '.authorizedDomains[] | "  - \(.)"' "$CONFIG_FILE"

MISSING=$(
    jq -r --slurpfile expected "$CONFIG_FILE" \
        '($expected[0].authorizedDomains // []) - (.authorizedDomains // []) | .[]?' \
        "$CURRENT_CONFIG"
)

if [ -z "$MISSING" ]; then
    echo ""
    echo "No expected domains are missing."
else
    echo ""
    echo "Missing expected domains:"
    echo "$MISSING" | sed 's/^/  - /'
fi

CURRENT_COUNT=$(jq -r '(.authorizedDomains // []) | length' "$CURRENT_CONFIG")
NEXT_COUNT=$(jq -r '.authorizedDomains | length' "$PATCH_BODY")
echo ""
echo "Authorized domain count: ${CURRENT_COUNT} current, ${NEXT_COUNT} after sync"

if [ "$APPLY" != true ]; then
    echo ""
    echo "Dry run only. Re-run with --apply to update Firebase Auth authorized domains."
    exit 0
fi

curl -sS \
    -X PATCH \
    -H "Authorization: Bearer ${TOKEN}" \
    -H "X-Goog-User-Project: ${FIREBASE_PROJECT_ID}" \
    -H "Content-Type: application/json" \
    --data-binary "@${PATCH_BODY}" \
    "${CONFIG_URL}?updateMask=authorizedDomains" > "$TMP_DIR/patch-result.json"

if jq -e '.error' "$TMP_DIR/patch-result.json" >/dev/null; then
    jq '.error' "$TMP_DIR/patch-result.json"
    exit 1
fi

echo ""
echo "Firebase Auth authorized domains updated."
