#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd -- "${SCRIPT_DIR}/.." && pwd)
cd "${REPO_ROOT}"

SECRET_PROJECT=${DITTO_DEV_ENV_SECRET_PROJECT:-ditto-app-dev}
SECRET_NAME=${DITTO_DEV_ENV_SECRET_NAME:-ditto-app-dev-env-files}
SECRET_VERSION=${DITTO_DEV_ENV_SECRET_VERSION:-latest}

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

ACTIVE_ACCOUNT=$(gcloud auth list --filter=status:ACTIVE --format="value(account)" 2>/dev/null | head -n1 || true)
if [ -z "${ACTIVE_ACCOUNT}" ]; then
    die "Not authenticated with gcloud. Run: gcloud auth login"
fi

auth_err=$(mktemp "${TMPDIR:-/tmp}/ditto-gcloud-auth.XXXXXX")
if ! gcloud auth print-access-token --account="${ACTIVE_ACCOUNT}" >/dev/null 2>"${auth_err}"; then
    cat "${auth_err}" >&2
    rm -f "${auth_err}"
    die "gcloud credentials need to be refreshed. Run: gcloud auth login"
fi
rm -f "${auth_err}"

payload_file=$(mktemp "${TMPDIR:-/tmp}/ditto-dev-env-secret.XXXXXX.json")
cleanup() {
    rm -f "${payload_file}"
}
trap cleanup EXIT

echo "Downloading ${SECRET_NAME}@${SECRET_VERSION} from ${SECRET_PROJECT}..."
if ! gcloud secrets versions access "${SECRET_VERSION}" \
    --secret="${SECRET_NAME}" \
    --project="${SECRET_PROJECT}" >"${payload_file}"; then
    die "Could not access Secret Manager secret ${SECRET_NAME} in ${SECRET_PROJECT}"
fi

python3 "${SCRIPT_DIR}/dev-env-secret.py" unpack --input "${payload_file}"
echo "✅ Synced local env files from Secret Manager"
