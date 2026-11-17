#!/usr/bin/env bash
set -euo pipefail

repo=ditto-assistant/ditto-desktop-releases
: "${GH_TOKEN:?missing release token}" "${TAG:?missing tag}" "${SOURCE:?missing source}" "${ZIP_SHA256:?missing SHA-256}" "${TEAM_ID:?missing team ID}"
[[ "$TAG" =~ ^desktop-v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)-[0-9a-f]{9}$ ]]
[[ "$SOURCE" =~ ^[0-9a-f]{40}$ && "$ZIP_SHA256" =~ ^[0-9a-f]{64}$ && "$TEAM_ID" =~ ^[A-Z0-9]{10}$ ]]
version="${TAG#desktop-v}"
version="${version%-*}"
zip="Ditto-$version-mac-arm64.zip"
dmg="Ditto-$version-mac-arm64.dmg"
cd "$RUNNER_TEMP"
# GitHub's by-tag REST endpoint excludes drafts until their tag is created.
# List all pages and require exactly one matching draft before verifying it.
read_draft() {
  gh api --paginate --slurp "repos/$repo/releases?per_page=100" |
    jq -e --arg tag "$TAG" '[.[][] | select(.tag_name == $tag and .draft == true)] | if length == 1 then .[0] else error("expected exactly one draft release") end' > "$1"
}
read_draft draft.json
gh release download "$TAG" -R "$repo" --pattern "$zip" --pattern "$dmg" --pattern latest-mac.yml --pattern SHA256SUMS.txt
node "$GITHUB_WORKSPACE/scripts/desktop-verify-release.mjs" draft.json latest-mac.yml "$zip" "$TAG" "$SOURCE" "$ZIP_SHA256" "$dmg" SHA256SUMS.txt
# The DMG is the download people open first; Gatekeeper refuses it unless it is
# itself signed, notarized and stapled (DITTO-2435).
bash "$GITHUB_WORKSPACE/scripts/desktop/verify-dmg.sh" "$PWD/$dmg" "$version" "$TEAM_ID"
mkdir extracted
ditto -x -k "$zip" extracted
app=extracted/Ditto.app
test -d "$app"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist")" = ai.omniaura.ditto.desktop
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist")" = "$version"
codesign --verify --deep --strict --verbose=2 "$app"
actual_team="$(codesign -dv --verbose=4 "$app" 2>&1 | sed -n 's/^TeamIdentifier=//p')"
test "$actual_team" = "$TEAM_ID"
# Both look the ticket up online; retry only when Apple could not be reached.
bash "$GITHUB_WORKSPACE/scripts/desktop/apple-online-check.sh" spctl --assess --type execute --verbose=2 "$app"
bash "$GITHUB_WORKSPACE/scripts/desktop/apple-online-check.sh" xcrun stapler validate "$app"

# Re-read the public latest version and the draft immediately before publish.
github_get() {
  printf 'header = "Authorization: Bearer %s"\n' "$GH_TOKEN" | curl --config - --silent --show-error --location --output "$2" --write-out '%{http_code}' --max-time 30 "$1"
}
status="$(github_get "https://api.github.com/repos/$repo/releases/latest" latest.json)"
if [ "$status" = 200 ]; then
  node "$GITHUB_WORKSPACE/scripts/desktop-update-version-check.mjs" "$version" latest.json
elif [ "$status" = 404 ]; then
  repo_status="$(github_get "https://api.github.com/repos/$repo" repo.json)"
  test "$repo_status" = 200
  jq -e '.private == false' repo.json > /dev/null
  node "$GITHUB_WORKSPACE/scripts/desktop-update-version-check.mjs" "$version"
else
  echo "::error::Cannot verify the latest stable release (HTTP $status)."
  exit 1
fi
read_draft final-draft.json
node "$GITHUB_WORKSPACE/scripts/desktop-verify-release.mjs" final-draft.json latest-mac.yml "$zip" "$TAG" "$SOURCE" "$ZIP_SHA256" "$dmg" SHA256SUMS.txt
gh release edit "$TAG" -R "$repo" --draft=false --latest
