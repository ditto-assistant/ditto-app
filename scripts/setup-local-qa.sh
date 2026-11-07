#!/usr/bin/env bash
# Fetch only the dedicated local-QA Firebase config; never print its contents.
set -euo pipefail
umask 077

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
for tool in gcloud python3; do
    command -v "$tool" >/dev/null 2>&1 || { echo "Missing $tool. See docs/local-qa.md." >&2; exit 1; }
done

ACCOUNT=${DITTO_LOCAL_QA_ACCOUNT:-$(gcloud config get-value account 2>/dev/null || true)}
if [[ ! "$ACCOUNT" =~ ^[^[:space:]@]+@omniaura\.ai$ ]]; then
    echo "Sign in with your Omniaura account: gcloud auth login YOUR_NAME@omniaura.ai" >&2
    exit 1
fi

LOCAL_QA_PAYLOAD=$(mktemp "${TMPDIR:-/tmp}/ditto-local-qa.XXXXXX")
trap 'rm -f "$LOCAL_QA_PAYLOAD"' EXIT
if ! gcloud secrets versions access latest \
    --secret=ditto-app-local-qa-firebase --project=ditto-app-dev \
    --account="$ACCOUNT" >"$LOCAL_QA_PAYLOAD"; then
    echo "Could not fetch local QA config. Refresh gcloud auth for $ACCOUNT; see docs/local-qa.md." >&2
    exit 1
fi
python3 "$SCRIPT_DIR/local-qa-env.py" --input "$LOCAL_QA_PAYLOAD"
echo "Local QA Firebase config ready. Run just (staging API) or just start-local (local API)."
