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
#
# Every live write is a full-list PATCH, so two writers that read the same
# list can drop each other's change. When the config read carries an ETag the
# PATCH sends If-Match and a conflict (HTTP 412/409) retries the whole
# read-modify-write. The Identity Toolkit config endpoint returns no ETag
# (checked 2026-10-06, DITTO-326), so the usual path is a settled write instead:
#
#   1. The PATCH is sent at most MAX_READ_AGE_SECONDS after the read it was
#      computed from, and may take at most PATCH_MAX_TIME_SECONDS. Every
#      writer's read-to-write window is therefore bounded.
#   2. After its PATCH lands, the writer waits SETTLE_SECONDS, which is longer
#      than that window, and re-reads. Any writer that read before this PATCH
#      has written by then, so if it dropped this change the re-read shows it,
#      and the whole read-modify-write is retried.
#
# The writes are still not atomic. Each writer detects and repairs the loss of
# its own change rather than preventing it. That holds across GitHub and Depot
# runners, where no single CI concurrency group can serialize the writers.

set -euo pipefail

APPLY=false
CONFIG_FILE="scripts/firebase-auth-authorized-domains.json"
MODE="sync"
DOMAIN=""
MAX_RMW_ATTEMPTS=5
MAX_READ_AGE_SECONDS=2
PATCH_MAX_TIME_SECONDS=5
SETTLE_SECONDS="${FIREBASE_AUTH_DOMAINS_SETTLE_SECONDS:-15}"
RETRY_PAUSE_SECONDS="${FIREBASE_AUTH_DOMAINS_RETRY_PAUSE_SECONDS:-2}"
# Set by guarded_patch when a write landed without If-Match.
UNGUARDED_WRITE=false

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
            sed -n '1,45p' "$0"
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
ETAG_HEADERS="$TMP_DIR/etag-headers.txt"
if [ -n "${FIREBASE_ACCESS_TOKEN:-}" ]; then
    # Pre-minted token (CI runners without gcloud; see
    # scripts/firebase-auth-access-token.ts).
    TOKEN="$FIREBASE_ACCESS_TOKEN"
else
    TOKEN=$(gcloud auth print-access-token)
fi
CONFIG_URL="https://identitytoolkit.googleapis.com/admin/v2/projects/${FIREBASE_PROJECT_ID}/config"

# GET the live config, saving the body to CURRENT_CONFIG and the response
# headers to ETAG_HEADERS (used by guarded_patch for If-Match). READ_AT bounds
# how stale the read may be when an unguarded PATCH is computed from it.
http_get_config() {
    local status
    READ_AT=$(date +%s)
    # Explicit: run_with_retry calls this with errexit off, and a failed read
    # (transport error or non-200) must never stand in for "domain already absent".
    status=$(curl -sS -D "$ETAG_HEADERS" -o "$CURRENT_CONFIG" -w '%{http_code}' \
        -H "Authorization: Bearer ${TOKEN}" \
        -H "X-Goog-User-Project: ${FIREBASE_PROJECT_ID}" \
        "$CONFIG_URL") || {
        echo "Firebase Auth config GET failed." >&2
        exit 1
    }
    if [ "$status" != "200" ]; then
        echo "Firebase Auth config GET failed (HTTP ${status})." >&2
        cat "$CURRENT_CONFIG" >&2
        exit 1
    fi

    if jq -e '.error' "$CURRENT_CONFIG" >/dev/null; then
        jq '.error' "$CURRENT_CONFIG"
        exit 1
    fi
}

# The ETag for If-Match: the GET response header when the endpoint returns
# one, otherwise an "etag" field embedded in the response body. Empty when
# neither exists.
config_etag() {
    local etag=""
    if [ -s "$ETAG_HEADERS" ]; then
        etag=$(awk 'tolower($1)=="etag:"{ sub(/\r$/,"", $2); print $2; exit }' "$ETAG_HEADERS")
    fi
    if [ -z "$etag" ] && jq -e 'has("etag")' "$CURRENT_CONFIG" >/dev/null 2>&1; then
        etag=$(jq -r '.etag // empty' "$CURRENT_CONFIG")
        # If-Match takes a quoted entity-tag; a body field may be bare.
        case "$etag" in
            ""|\"*|W/\"*) ;;
            *) etag="\"${etag}\"" ;;
        esac
    fi
    printf '%s' "$etag"
}

# PATCH the live config with the body in $1, sending If-Match when $2 is set.
# Prints the HTTP status; curl reports 000 when the request itself failed,
# including hitting the PATCH_MAX_TIME_SECONDS limit.
send_patch() {
    local body_file="$1" etag="${2:-}"
    local args=(-sS -o "$TMP_DIR/patch-result.json" -w '%{http_code}'
        --max-time "$PATCH_MAX_TIME_SECONDS"
        -X PATCH
        -H "Authorization: Bearer ${TOKEN}"
        -H "X-Goog-User-Project: ${FIREBASE_PROJECT_ID}"
        -H "Content-Type: application/json")
    if [ -n "$etag" ]; then
        args+=(-H "If-Match: ${etag}")
    fi
    curl "${args[@]}" --data-binary "@${body_file}" \
        "${CONFIG_URL}?updateMask=authorizedDomains" || true
}

report_patch_failure() {
    echo "Firebase Auth config PATCH failed (HTTP $1)." >&2
    if [ -s "$TMP_DIR/patch-result.json" ] && jq -e '.error != null' "$TMP_DIR/patch-result.json" >/dev/null 2>&1; then
        jq '.error' "$TMP_DIR/patch-result.json" >&2
    elif [ -s "$TMP_DIR/patch-result.json" ]; then
        cat "$TMP_DIR/patch-result.json" >&2
    fi
}

# One PATCH attempt against the live config with the body in $1. Returns 0 on
# success, 2 when the caller should retry the whole read-modify-write (an
# If-Match conflict, or a read too old to write unguarded), and 1 on any other
# failure. A write without If-Match sets UNGUARDED_WRITE so the caller verifies
# it with settled_read.
guarded_patch() {
    local body_file="$1"
    local etag status age

    etag=$(config_etag)
    if [ -n "$etag" ]; then
        status=$(send_patch "$body_file" "$etag")
        if [ "$status" = "200" ]; then
            return 0
        fi
        if [ "$status" = "412" ] || [ "$status" = "409" ]; then
            echo "Concurrent modification detected (HTTP ${status} on If-Match); re-reading config to retry." >&2
            return 2
        fi
        report_patch_failure "$status"
        return 1
    fi

    age=$(( $(date +%s) - READ_AT ))
    if [ "$age" -gt "$MAX_READ_AGE_SECONDS" ]; then
        echo "Config read is ${age}s old; re-reading before an unguarded write." >&2
        return 2
    fi
    status=$(send_patch "$body_file")
    if [ "$status" = "200" ]; then
        UNGUARDED_WRITE=true
        return 0
    fi
    # A timed-out PATCH may still land later, outside the bounded window that
    # settled verification relies on. Fail loudly instead of retrying.
    report_patch_failure "$status"
    return 1
}

# Re-read the config to verify a write. After an unguarded write, first wait
# out every other writer's read-to-write window (see the header).
settled_read() {
    if [ "$UNGUARDED_WRITE" = true ]; then
        echo "The config has no ETag; waiting ${SETTLE_SECONDS}s before verifying that no concurrent writer overwrote this change." >&2
        sleep "$SETTLE_SECONDS"
    fi
    http_get_config
}

# A verification read did not show this writer's change. After an unguarded
# write that means a concurrent writer overwrote it, so retry the whole
# read-modify-write (status 2). After an If-Match write it is a real failure.
verification_failed() {
    echo "Verification failed: $1" >&2
    if [ "$UNGUARDED_WRITE" = true ]; then
        echo "A concurrent writer overwrote this change; retrying." >&2
        UNGUARDED_WRITE=false
        return 2
    fi
    return 1
}

# Run one read-modify-write attempt ($1 = function name); retry the whole
# attempt on a concurrent-modification signal (exit status 2).
run_with_retry() {
    local fn="$1" attempt=1 rc
    while :; do
        set +e
        "$fn"
        rc=$?
        set -e
        if [ "$rc" = "0" ]; then
            return 0
        fi
        if [ "$rc" != "2" ]; then
            return "$rc"
        fi
        attempt=$((attempt + 1))
        if [ "$attempt" -gt "$MAX_RMW_ATTEMPTS" ]; then
            echo "Aborting after ${MAX_RMW_ATTEMPTS} attempts: the config kept changing concurrently. Re-run the command to retry." >&2
            return 1
        fi
        echo "Retrying read-modify-write (attempt ${attempt}/${MAX_RMW_ATTEMPTS})..." >&2
        UNGUARDED_WRITE=false
        sleep "$RETRY_PAUSE_SECONDS"
        # Re-read config and ETag before the next attempt. Without this the
        # retry recomputes its patch body and If-Match from the FIRST read:
        # a real conflict fails identically every time, exhausting the
        # attempts, and a server that laxly enforces If-Match would land the
        # stale list — dropping the concurrent writer's domain.
        http_get_config
    done
}

http_get_config

if [ "$MODE" = "list" ]; then
    COUNT=$(jq -r '(.authorizedDomains // []) | length' "$CURRENT_CONFIG")
    echo "Authorized domains (${COUNT}):"
    jq -r '(.authorizedDomains // []) | .[] | "  - \(.)"' "$CURRENT_CONFIG"
    exit 0
fi

if [ "$MODE" = "remove-pr" ]; then
    rmw_remove_pr() {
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

        guarded_patch "$PATCH_BODY" || return $?

        settled_read

        REMAINING=$(jq -r --arg re "$MATCH_RE" '(.authorizedDomains // []) | map(select(test($re))) | length' \
            "$CURRENT_CONFIG")
        FINAL_COUNT=$(jq -r '(.authorizedDomains // []) | length' "$CURRENT_CONFIG")
        if [ "$REMAINING" != "0" ]; then
            verification_failed "${REMAINING} PR ${DOMAIN} domain(s) still authorized (count ${FINAL_COUNT})"
            return $?
        fi

        echo "Firebase Auth authorized domains updated (verified ${FINAL_COUNT} domains, 0 matching PR ${DOMAIN})."
        exit 0
    }
    run_with_retry rmw_remove_pr
    exit $?
fi

if [ "$MODE" = "add" ] || [ "$MODE" = "remove" ]; then
    rmw_add_remove() {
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

        guarded_patch "$PATCH_BODY" || return $?

        # Verify the change landed with a fresh read rather than trusting the
        # PATCH response; print what was actually inspected.
        settled_read

        VERIFY_PRESENT=$(jq -r --arg d "$DOMAIN" '(.authorizedDomains // []) | any(. == $d)' "$CURRENT_CONFIG")
        VERIFY_COUNT=$(jq -r '(.authorizedDomains // []) | length' "$CURRENT_CONFIG")
        if { [ "$MODE" = "add" ] && [ "$VERIFY_PRESENT" != "true" ]; } ||
            { [ "$MODE" = "remove" ] && [ "$VERIFY_PRESENT" = "true" ]; } then
            verification_failed "after write, domain ${DOMAIN} present=${VERIFY_PRESENT} (count ${VERIFY_COUNT})"
            return $?
        fi

        echo "Firebase Auth authorized domains updated (verified ${VERIFY_COUNT} domains, ${DOMAIN} present=${VERIFY_PRESENT})."
        exit 0
    }
    run_with_retry rmw_add_remove
    exit $?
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

# The merged list is recomputed from each fresh read, so a domain a concurrent
# preview deploy added is kept rather than overwritten by a stale list.
rmw_sync() {
    jq -s \
        '{ authorizedDomains: (((.[0].authorizedDomains // []) + (.[1].authorizedDomains // [])) | unique) }' \
        "$CURRENT_CONFIG" \
        "$CONFIG_FILE" > "$PATCH_BODY"
    guarded_patch "$PATCH_BODY" || return $?
    settled_read
    STILL_MISSING=$(
        jq -r --slurpfile expected "$CONFIG_FILE" \
            '($expected[0].authorizedDomains // []) - (.authorizedDomains // []) | length' \
            "$CURRENT_CONFIG"
    )
    if [ "$STILL_MISSING" != "0" ]; then
        verification_failed "${STILL_MISSING} expected domain(s) missing after the write"
        return $?
    fi
}
run_with_retry rmw_sync

echo ""
echo "Firebase Auth authorized domains updated."
