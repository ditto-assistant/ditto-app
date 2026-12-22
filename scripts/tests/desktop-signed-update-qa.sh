#!/usr/bin/env bash
set -euo pipefail
test "$(uname -m)" = arm64
: "${RUNNER_TEMP:?}" "${CSC_LINK:?}" "${CSC_KEY_PASSWORD:?}" "${APPLE_API_KEY:?}" "${APPLE_API_KEY_ID:?}" "${APPLE_API_ISSUER:?}"
qa="$RUNNER_TEMP/ditto-signed-update-qa"
mkdir -p "$qa"
node scripts/tests/desktop-update-qa-overlay.mjs
node -e 'const fs=require("fs");const p=require("./package.json");p.version="1.0.0";fs.writeFileSync("package.json",JSON.stringify(p,null,2)+"\n")'
export DITTO_DESKTOP_URL=http://127.0.0.1:39784/
bun run desktop:dist
ditto release/desktop/mac-arm64/Ditto.app "$qa/Ditto.app"
bash scripts/desktop/verify-signatures.sh --app-id ai.omniaura.ditto.desktop.updateqa "$qa/Ditto.app" "${DESKTOP_TEAM_ID:-HS4W876DT9}"
node -e 'const fs=require("fs");const p=require("./package.json");p.version="1.0.1";fs.writeFileSync("package.json",JSON.stringify(p,null,2)+"\n")'
node scripts/stage-desktop-package.mjs --release
ditto release/desktop/Ditto-1.0.1-mac-arm64.zip "$qa/Ditto-1.0.1-mac-arm64.zip"
node scripts/desktop-update-metadata.mjs 1.0.1 "$qa/Ditto-1.0.1-mac-arm64.zip" "$qa/latest-mac.yml"
mkdir "$qa/new"
ditto -x -k "$qa/Ditto-1.0.1-mac-arm64.zip" "$qa/new"
bash scripts/desktop/verify-signatures.sh --app-id ai.omniaura.ditto.desktop.updateqa "$qa/new/Ditto.app" "${DESKTOP_TEAM_ID:-HS4W876DT9}"
mkdir "$qa/adhoc"
/usr/bin/ditto "$qa/new/Ditto.app" "$qa/adhoc/Ditto.app"
codesign --force --deep --sign - "$qa/adhoc/Ditto.app"
codesign --verify --deep --strict "$qa/adhoc/Ditto.app"
/usr/bin/ditto -c -k --sequesterRsrc --keepParent "$qa/adhoc/Ditto.app" "$qa/adhoc/Ditto-1.0.1-mac-arm64.zip"
node scripts/desktop-update-metadata.mjs 1.0.1 "$qa/adhoc/Ditto-1.0.1-mac-arm64.zip" "$qa/adhoc/latest-mac.yml"
rm -f "$APPLE_API_KEY"
unset CSC_LINK CSC_KEY_PASSWORD APPLE_API_KEY APPLE_API_KEY_ID APPLE_API_ISSUER CASTLABS_EVS_ACCOUNT_NAME CASTLABS_EVS_PASSWORD EVS_ACCOUNT_NAME EVS_PASSWD
node scripts/tests/desktop-signed-update-qa.mjs "$qa"
