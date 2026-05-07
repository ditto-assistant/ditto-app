#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd -- "${SCRIPT_DIR}/.." && pwd)
cd "${REPO_ROOT}"

CONFIG_FILE=${FIREBASE_CONFIG_FILE:-.env.firebase}
ENV_FILE=${FIREBASE_OUTPUT_ENV_FILE:-.env.development.local}

die() {
    echo "❌ $*" >&2
    exit 1
}

require_command() {
    local command_name=$1
    local install_hint=$2

    if ! command -v "${command_name}" >/dev/null 2>&1; then
        die "${command_name} CLI not found. ${install_hint}"
    fi
}

trim() {
    local value=$1
    value=${value#"${value%%[![:space:]]*}"}
    value=${value%"${value##*[![:space:]]}"}
    printf '%s' "${value}"
}

extract_config_value() {
    local key=$1
    local value

    value=$(sed -nE "s/.*\"?${key}\"?[[:space:]]*:[[:space:]]*\"([^\"]+)\".*/\1/p" "${SDK_CONFIG_FILE}" | head -n1)
    trim "${value}"
}

require_env_var() {
    local name=$1
    if [ -z "${!name:-}" ]; then
        die "Required variable ${name} is not set in ${CONFIG_FILE}"
    fi
}

if [ ! -f "${CONFIG_FILE}" ]; then
    echo "${CONFIG_FILE} not found; syncing env files from Secret Manager..."
    if ! "${SCRIPT_DIR}/sync-dev-env-secret.sh"; then
        echo "⚠️  Secret Manager sync failed; continuing if ${CONFIG_FILE} already exists."
    fi
fi

if [ ! -f "${CONFIG_FILE}" ]; then
    echo "❌ ${CONFIG_FILE} not found after Secret Manager sync!"
    echo ""
    echo "For team setup, make sure you can access the configured Secret Manager secret."
    echo "For external setup, copy .env.firebase.example to ${CONFIG_FILE} and fill in your values:"
    echo "  cp .env.firebase.example ${CONFIG_FILE}"
    echo ""
    exit 1
fi

require_command "gcloud" "Install it with: brew install --cask google-cloud-sdk"
require_command "firebase" "Install it with: npm install -g firebase-tools"

set -a
# shellcheck source=/dev/null
source "${CONFIG_FILE}"
set +a

REQUIRED_VARS=(
    "FIREBASE_PROJECT_ID"
    "FIREBASE_WEB_APP_ID"
    "FIREBASE_DEV_API_KEY_NAME"
    "FIREBASE_WEBSOCKET_URL"
)

for var in "${REQUIRED_VARS[@]}"; do
    require_env_var "${var}"
done

ACTIVE_ACCOUNT=$(gcloud auth list --filter=status:ACTIVE --format="value(account)" 2>/dev/null | head -n1 || true)
if [ -z "${ACTIVE_ACCOUNT}" ]; then
    die "Not authenticated with gcloud. Run: gcloud auth login"
fi

GCLOUD_AUTH_ERR=$(mktemp "${TMPDIR:-/tmp}/ditto-gcloud-auth.XXXXXX")
if ! gcloud auth print-access-token --account="${ACTIVE_ACCOUNT}" >/dev/null 2>"${GCLOUD_AUTH_ERR}"; then
    cat "${GCLOUD_AUTH_ERR}" >&2
    rm -f "${GCLOUD_AUTH_ERR}"
    die "gcloud credentials need to be refreshed. Run: gcloud auth login"
fi
rm -f "${GCLOUD_AUTH_ERR}"

echo "🔥 Fetching Firebase configuration..."
echo "✅ Authenticated as: ${ACTIVE_ACCOUNT}"
echo "✅ Project: ${FIREBASE_PROJECT_ID}"

API_KEYS_FILE=$(mktemp "${TMPDIR:-/tmp}/ditto-api-keys.XXXXXX")
API_KEYS_ERR=$(mktemp "${TMPDIR:-/tmp}/ditto-api-keys-err.XXXXXX")
if ! gcloud services api-keys list \
    --filter="displayName:'${FIREBASE_DEV_API_KEY_NAME}'" \
    --format="value(uid)" \
    --project="${FIREBASE_PROJECT_ID}" >"${API_KEYS_FILE}" 2>"${API_KEYS_ERR}"; then
    cat "${API_KEYS_ERR}" >&2
    rm -f "${API_KEYS_FILE}" "${API_KEYS_ERR}"
    die "Could not list Firebase API keys for project ${FIREBASE_PROJECT_ID}"
fi
rm -f "${API_KEYS_ERR}"
DEV_API_KEY_ID=$(head -n1 "${API_KEYS_FILE}" || true)
rm -f "${API_KEYS_FILE}"

if [ -z "${DEV_API_KEY_ID}" ]; then
    echo "❌ Development API key not found!"
    echo "   Looking for: ${FIREBASE_DEV_API_KEY_NAME}"
    echo ""
    echo "   Available keys:"
    gcloud services api-keys list --project="${FIREBASE_PROJECT_ID}" --format="table(displayName)"
    exit 1
fi

DEV_API_KEY=$(gcloud services api-keys get-key-string "${DEV_API_KEY_ID}" \
    --location=global \
    --format="value(keyString)" 2>/dev/null | head -n1 || true)
DEV_API_KEY=$(trim "${DEV_API_KEY}")

if [ -z "${DEV_API_KEY}" ]; then
    die "Could not retrieve development API key string for key ${DEV_API_KEY_ID}"
fi

SDK_CONFIG_FILE=$(mktemp "${TMPDIR:-/tmp}/ditto-firebase-sdkconfig.XXXXXX")
ENV_TMP_FILE=$(mktemp "${TMPDIR:-/tmp}/ditto-env-development.XXXXXX")
cleanup() {
    rm -f "${SDK_CONFIG_FILE}" "${ENV_TMP_FILE}"
}
trap cleanup EXIT

if ! firebase apps:sdkconfig WEB "${FIREBASE_WEB_APP_ID}" \
    --project "${FIREBASE_PROJECT_ID}" >"${SDK_CONFIG_FILE}" 2>"${SDK_CONFIG_FILE}.err"; then
    cat "${SDK_CONFIG_FILE}.err" >&2
    rm -f "${SDK_CONFIG_FILE}.err"
    die "Could not fetch Firebase web app SDK config"
fi
rm -f "${SDK_CONFIG_FILE}.err"

AUTH_DOMAIN=$(extract_config_value "authDomain")
PROJECT_ID=$(extract_config_value "projectId")
STORAGE_BUCKET=$(extract_config_value "storageBucket")
MESSAGING_SENDER_ID=$(extract_config_value "messagingSenderId")
APP_ID=$(extract_config_value "appId")
MEASUREMENT_ID=$(extract_config_value "measurementId")

for name in AUTH_DOMAIN PROJECT_ID STORAGE_BUCKET MESSAGING_SENDER_ID APP_ID; do
    if [ -z "${!name}" ]; then
        die "Firebase SDK config did not include ${name}. Check ${FIREBASE_WEB_APP_ID} in ${CONFIG_FILE}."
    fi
done

{
    printf '%s\n' "# Auto-generated Firebase configuration for LOCAL DEVELOPMENT"
    printf '%s\n' "# Generated by scripts/setup-firebase-dev.sh"
    printf '%s\n' "# This file is git-ignored and uses the configured development API key"
    printf '\n'
    printf 'VITE_FIREBASE_API_KEY=%s\n' "${DEV_API_KEY}"
    printf 'VITE_FIREBASE_AUTH_DOMAIN=%s\n' "${AUTH_DOMAIN}"
    printf 'VITE_FIREBASE_PROJECT_ID=%s\n' "${PROJECT_ID}"
    printf 'VITE_FIREBASE_STORAGE_BUCKET=%s\n' "${STORAGE_BUCKET}"
    printf 'VITE_FIREBASE_MESSAGING_SENDER_ID=%s\n' "${MESSAGING_SENDER_ID}"
    printf 'VITE_FIREBASE_APP_ID=%s\n' "${APP_ID}"
    printf 'VITE_FIREBASE_MEASUREMENT_ID=%s\n' "${MEASUREMENT_ID}"
    printf 'VITE_WEBSOCKET_URL=%s\n' "${FIREBASE_WEBSOCKET_URL}"
} >"${ENV_TMP_FILE}"

chmod 600 "${ENV_TMP_FILE}"
mv "${ENV_TMP_FILE}" "${ENV_FILE}"

echo "✅ Created ${ENV_FILE}"
echo "✅ You can now run: just start"
