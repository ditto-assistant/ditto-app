#!/usr/bin/env bash
# Sync permanent Firebase Auth authorized domains from repo config.
#
# This is intentionally additive by default: it preserves Firebase preview
# domains and other live entries, then adds any missing expected domains.
#
# Usage:
#   ./scripts/sync-firebase-auth-domains.sh
#   ./scripts/sync-firebase-auth-domains.sh --apply
#   ./scripts/sync-firebase-auth-domains.sh --add <domain>
#   ./scripts/sync-firebase-auth-domains.sh --remove <domain>
#   ./scripts/sync-firebase-auth-domains.sh --remove-pr <pr-number>
#   ./scripts/sync-firebase-auth-domains.sh --list
#
# --add/--remove operate on the LIVE Firebase config only (read-modify-write of
# exactly one domain, no-op when already present/absent). They never write the
# checked-in JSON's list wholesale, so concurrent PR previews' ephemeral domains
# are untouched. The checked-in JSON remains the source of truth for FIXED
# domains only; per-PR preview domains are never added to it.
#
# --remove-pr removes every authorized domain matching this PR's preview
# channels (<site>--pr<N>-*.web.app). It never touches other PRs' domains and
# succeeds when none are present.

set -euo pipefail

APPLY=false
CONFIG_FILE="scripts/firebase-auth-authorized-domains.json"
MODE="sync"
DOMAIN=""

while [ "$#" -gt 0 ]; do
    case "$1" in
        --apply)
            APPLY=true
            shift
            ;;
        --add)
            MODE="add"
            DOMAIN="${2:-}"
            shift $(( $# >= 2 ? 2 : $# ))
            ;;
        --remove)
            MODE="remove"
            DOMAIN="${2:-}"
            shift $(( $# >= 2 ? 2 : $# ))
            ;;
        --remove-pr)
            MODE="remove-pr"
            DOMAIN="${2:-}"
            shift $(( $# >= 2 ? 2 : $# ))
            ;;
        --list)
            MODE="list"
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
            sed -n '1,23p' "$0"
            exit 0
            ;;
        *)
            echo "Unknown argument: $1"
            exit 1
            ;;
    esac
done

if { [ "$MODE" = "add" ] || [ "$MODE" = "remove" ] || [ "$MODE" = "remove-pr" ]; } && [ -z "$DOMAIN" ]; then
    echo "Missing value for --$MODE (expected a domain or PR number argument)"
    exit 1
fi

if [ "$MODE" = "remove-pr" ] && ! printf '%s' "$DOMAIN" | grep -Eq '^[0-9]+$'; then
    echo "Invalid PR number: $DOMAIN (expected digits only)"
    exit 1
fi

if { [ "$MODE" = "add" ] || [ "$MODE" = "remove" ] || [ "$MODE" = "remove-pr" ]; } && [ "$APPLY" = true ]; then
    echo "--apply has no effect together with --$MODE (the live change is applied unconditionally)"
    exit 1
fi

if [ "$MODE" = "sync" ] && [ ! -f "$CONFIG_FILE" ]; then
    echo "Config file not found: $CONFIG_FILE"
    exit 1
fi

# FIREBASE_PROJECT_ID may come from the environment (CI) or .env.firebase (dev).
if [ -z "${FIREBASE_PROJECT_ID:-}" ] && [ -f ".env.firebase" ]; then
    source .env.firebase
fi

if [ -z "${FIREBASE_PROJECT_ID:-}" ]; then
    echo "FIREBASE_PROJECT_ID not set and .env.firebase not found. Run ./scripts/setup-dev.sh or copy .env.firebase.example."
    exit 1
fi

if [ -n "${FIREBASE_ACCESS_TOKEN:-}" ]; then
    REQUIRED_TOOLS="curl jq"
else
    REQUIRED_TOOLS="curl gcloud jq"
fi
for tool in $REQUIRED_TOOLS; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        echo "$tool is required"
        exit 1
    fi
done

# Normalize "https://foo.web.app/" or "foo.web.app:443" to "foo.web.app".
normalize_domain() {
    local d="$1"
    d="${d#http://}"
    d="${d#https://}"
    d="${d%%/*}"
    d="${d%%:*}"
    d=$(printf '%s' "$d" | tr '[:upper:]' '[:lower:]')
    if [ -z "$d" ] || ! printf '%s' "$d" | grep -Eq '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$'; then
        echo "Invalid domain: $1" >&2
        exit 1
    fi
    printf '%s' "$d"
}

case "$MODE" in
    add|remove)
        DOMAIN=$(normalize_domain "$DOMAIN")
        ;;
esac

TMP_DIR=$(mktemp -d)
trap 'rm -rf "$TMP_DIR"' EXIT

CURRENT_CONFIG="$TMP_DIR/current-config.json"
PATCH_BODY="$TMP_DIR/authorized-domains-patch.json"
if [ -n "${FIREBASE_ACCESS_TOKEN:-}" ]; then
    # Pre-minted token (CI runners without gcloud; see
    # scripts/firebase-auth-access-token.ts).
    TOKEN="$FIREBASE_ACCESS_TOKEN"
else
    TOKEN=$(gcloud auth print-access-token)
fi
CONFIG_URL="https://identitytoolkit.googleapis.com/admin/v2/projects/${FIREBASE_PROJECT_ID}/config"

curl -sS \
    -H "Authorization: Bearer ${TOKEN}" \
    -H "X-Goog-User-Project: ${FIREBASE_PROJECT_ID}" \
    "$CONFIG_URL" > "$CURRENT_CONFIG"

if jq -e '.error' "$CURRENT_CONFIG" >/dev/null; then
    jq '.error' "$CURRENT_CONFIG"
    exit 1
fi

if [ "$MODE" = "list" ]; then
    COUNT=$(jq -r '(.authorizedDomains // []) | length' "$CURRENT_CONFIG")
    echo "Authorized domains (${COUNT}):"
    jq -r '(.authorizedDomains // []) | .[] | "  - \(.)"' "$CURRENT_CONFIG"
    exit 0
fi

if [ "$MODE" = "remove-pr" ]; then
    # Match ONLY this PR's preview domains: <site>--pr<N>[-<branch>].web.app.
    # The literal "-pr<N>" segment followed by "-" or end cannot match another
    # PR's number, so pr12 never sweeps pr123.
    HOSTING_SITE="${FIREBASE_HOSTING_SITE:-${FIREBASE_PROJECT_ID}}"
    MATCH_RE="^${HOSTING_SITE}--pr${DOMAIN}(-[a-z0-9-]+)?\\.web\\.app\$"

    echo "Firebase project: ${FIREBASE_PROJECT_ID}"
    echo "Mode: --remove-pr ${DOMAIN} (matching ${MATCH_RE})"

    MATCHED=$(jq -r --arg re "$MATCH_RE" '(.authorizedDomains // []) | map(select(test($re))) | .[]?' \
        "$CURRENT_CONFIG")
    MATCHED_COUNT=$(printf '%s' "$MATCHED" | grep -c . || true)

    CURRENT_COUNT=$(jq -r '(.authorizedDomains // []) | length' "$CURRENT_CONFIG")
    echo "Authorized domain count before: ${CURRENT_COUNT}; matching this PR: ${MATCHED_COUNT}"

    if [ "$MATCHED_COUNT" -eq 0 ]; then
        echo "No preview domains for PR ${DOMAIN} are authorized; no write performed."
        exit 0
    fi

    printf '%s\n' "$MATCHED" | sed 's/^/  removing: /'

    jq '{ authorizedDomains: ((.authorizedDomains // []) | map(select((test($re) | not)))) }' \
        --arg re "$MATCH_RE" "$CURRENT_CONFIG" > "$PATCH_BODY"

    NEXT_COUNT=$(jq -r '.authorizedDomains | length' "$PATCH_BODY")
    echo "Authorized domain count after: ${NEXT_COUNT}"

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

    curl -sS \
        -H "Authorization: Bearer ${TOKEN}" \
        -H "X-Goog-User-Project: ${FIREBASE_PROJECT_ID}" \
        "$CONFIG_URL" > "$CURRENT_CONFIG"

    if jq -e '.error' "$CURRENT_CONFIG" >/dev/null; then
        jq '.error' "$CURRENT_CONFIG"
        exit 1
    fi

    REMAINING=$(jq -r --arg re "$MATCH_RE" '(.authorizedDomains // []) | map(select(test($re))) | length' \
        "$CURRENT_CONFIG")
    FINAL_COUNT=$(jq -r '(.authorizedDomains // []) | length' "$CURRENT_CONFIG")
    if [ "$REMAINING" != "0" ]; then
        echo "Verification failed: ${REMAINING} PR ${DOMAIN} domain(s) still authorized (count ${FINAL_COUNT})"
        exit 1
    fi

    echo "Firebase Auth authorized domains updated (verified ${FINAL_COUNT} domains, 0 matching PR ${DOMAIN})."
    exit 0
fi

if [ "$MODE" = "add" ] || [ "$MODE" = "remove" ]; then
    CURRENT_COUNT=$(jq -r '(.authorizedDomains // []) | length' "$CURRENT_CONFIG")
    PRESENT=$(jq -r --arg d "$DOMAIN" '(.authorizedDomains // []) | any(. == $d)' "$CURRENT_CONFIG")

    echo "Firebase project: ${FIREBASE_PROJECT_ID}"
    echo "Mode: --$MODE ${DOMAIN}"

    if [ "$MODE" = "add" ] && [ "$PRESENT" = "true" ]; then
        echo "Domain already authorized (authorized domain count: ${CURRENT_COUNT}); no write performed."
        exit 0
    fi

    if [ "$MODE" = "remove" ] && [ "$PRESENT" != "true" ]; then
        echo "Domain already absent (authorized domain count: ${CURRENT_COUNT}); no write performed."
        exit 0
    fi

    if [ "$MODE" = "add" ]; then
        jq '{ authorizedDomains: ((.authorizedDomains // []) + [$d] | unique) }' \
            --arg d "$DOMAIN" "$CURRENT_CONFIG" > "$PATCH_BODY"
    else
        jq '{ authorizedDomains: ((.authorizedDomains // []) | map(select(. != $d))) }' \
            --arg d "$DOMAIN" "$CURRENT_CONFIG" > "$PATCH_BODY"
    fi

    NEXT_COUNT=$(jq -r '.authorizedDomains | length' "$PATCH_BODY")
    echo "Authorized domain count before: ${CURRENT_COUNT}, after: ${NEXT_COUNT}"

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

    # Verify the change landed with a fresh read rather than trusting the
    # PATCH response; print what was actually inspected.
    curl -sS \
        -H "Authorization: Bearer ${TOKEN}" \
        -H "X-Goog-User-Project: ${FIREBASE_PROJECT_ID}" \
        "$CONFIG_URL" > "$CURRENT_CONFIG"

    if jq -e '.error' "$CURRENT_CONFIG" >/dev/null; then
        jq '.error' "$CURRENT_CONFIG"
        exit 1
    fi

    VERIFY_PRESENT=$(jq -r --arg d "$DOMAIN" '(.authorizedDomains // []) | any(. == $d)' "$CURRENT_CONFIG")
    VERIFY_COUNT=$(jq -r '(.authorizedDomains // []) | length' "$CURRENT_CONFIG")
    if { [ "$MODE" = "add" ] && [ "$VERIFY_PRESENT" != "true" ]; } ||
        { [ "$MODE" = "remove" ] && [ "$VERIFY_PRESENT" = "true" ]; } then
        echo "Verification failed: after write, domain ${DOMAIN} present=${VERIFY_PRESENT} (count ${VERIFY_COUNT})"
        exit 1
    fi

    echo "Firebase Auth authorized domains updated (verified ${VERIFY_COUNT} domains, ${DOMAIN} present=${VERIFY_PRESENT})."
    exit 0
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
