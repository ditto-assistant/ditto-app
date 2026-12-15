#!/usr/bin/env bash
# Only signed, successfully uploaded main releases with matching release and claim tags.
set -euo pipefail
case "$PLATFORM" in
  ios) upload="Upload IPA to App Store Connect" ;;
  android) upload="Upload to Play internal testing track" ;;
  *) exit 1 ;;
esac
repo="repos/$GITHUB_REPOSITORY"
runs=$(gh api "$repo/actions/workflows/$PLATFORM-release.yml/runs?branch=main&event=workflow_run&status=success&per_page=50" --jq '.workflow_runs[].id')
for run in $runs; do
  artifacts=$(gh api "$repo/actions/runs/$run/artifacts" --jq '.artifacts[].name')
  if [[ "$PLATFORM" == ios && "$artifacts" =~ ^ios-([0-9]+\.[0-9]+\.[0-9]+)-$run$ ]] ||
     [[ "$PLATFORM" == android && "$artifacts" =~ ^ditto-([0-9]+\.[0-9]+\.[0-9]+)-[0-9]+\.aab$ ]]; then
    version=${BASH_REMATCH[1]}
    steps=$(gh api "$repo/actions/runs/$run/jobs" --jq '.jobs[].steps[] | select(.conclusion=="success") | .name')
    grep -Fxq "$upload" <<<"$steps" || continue
    published=$(gh api "$repo/releases/tags/v$version" --jq 'select(.draft == false and .prerelease == false and .published_at != null) | .tag_name')
    [[ "$published" == "v$version" ]]
    sha=$(gh api "$repo/git/ref/tags/v$version" --jq .object.sha)
    claim=$(gh api "$repo/git/ref/tags/$PLATFORM/v$version" --jq .object.sha)
    [[ "$sha" =~ ^[a-f0-9]{40}$ && "$sha" == "$claim" ]]
    base=$(gh api "$repo/compare/$sha...$GITHUB_SHA?per_page=1" --jq .merge_base_commit.sha)
    [[ "$base" == "$sha" ]]
    echo "Testing $PLATFORM $version from run $run at $sha"
    printf 'version=%s\nsha=%s\n' "$version" "$sha" >> "$GITHUB_OUTPUT"
    exit 0
  fi
done
echo "No verified upload in recent releases" >&2
exit 1
