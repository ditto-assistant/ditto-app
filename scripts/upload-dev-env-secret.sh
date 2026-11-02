#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd -- "${SCRIPT_DIR}/.." && pwd)
cd "${REPO_ROOT}"

SECRET_PROJECT=${DITTO_DEV_ENV_SECRET_PROJECT:-ditto-app-dev}
SECRET_NAME=${DITTO_DEV_ENV_SECRET_NAME:-ditto-app-dev-env-files}
SOURCE_DIR=${DITTO_DEV_ENV_SOURCE_DIR:-${REPO_ROOT}}

die() {
    echo "❌ $*" >&2
    exit 1
}

if ! command -v gcloud >/dev/null 2>&1; then
    die "gcloud CLI not found. Install it with: brew install --cask google-cloud-sdk"
fi

if ! command -v python3 >/dev/null 2>&1; then
    die "python3 not found"
fi

payload_file=$(mktemp "${TMPDIR:-/tmp}/ditto-dev-env-secret.XXXXXX.json")
cleanup() {
    rm -f "${payload_file}"
}
trap cleanup EXIT

python3 "${SCRIPT_DIR}/dev-env-secret.py" pack \
    --source-dir "${SOURCE_DIR}" \
    --output "${payload_file}" \
    "$@"

if ! gcloud secrets describe "${SECRET_NAME}" --project="${SECRET_PROJECT}" >/dev/null 2>&1; then
    echo "Creating Secret Manager secret ${SECRET_NAME} in ${SECRET_PROJECT}..."
    gcloud secrets create "${SECRET_NAME}" \
        --project="${SECRET_PROJECT}" \
        --replication-policy="automatic" >/dev/null
fi

echo "Uploading new version for ${SECRET_NAME} in ${SECRET_PROJECT}..."
gcloud secrets versions add "${SECRET_NAME}" \
    --project="${SECRET_PROJECT}" \
    --data-file="${payload_file}" >/dev/null

echo "✅ Uploaded local env files to Secret Manager secret ${SECRET_NAME}"
