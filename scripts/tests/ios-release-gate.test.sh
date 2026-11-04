#!/bin/bash
set -euo pipefail
root=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
git init -q
git config user.email test@example.invalid
git config user.name test
printf '{"version":"3.10.0"}\n' > package.json
git add package.json
git commit -qm one
release=$(git rev-parse HEAD)
git tag v3.10.0
printf 'next\n' > next
git add next
git commit -qm two
later=$(git rev-parse HEAD)
check() {
  local event=$1 release_sha=$2 input=$3 expected_build=$4 expected_publish=$5 expected_sha=$6
  local output="$tmp/output"
  : > "$output"
  EVENT_NAME="$event" RELEASE_SHA="$release_sha" INPUT_PUBLISH="$input" GITHUB_OUTPUT="$output" bash "$root/scripts/ios-release/gate.sh" >/dev/null
  grep -qx "build=$expected_build" "$output"
  grep -qx "publish=$expected_publish" "$output"
  grep -qx "sha=$expected_sha" "$output"
}
check workflow_run "$release" false true true "$release"
check workflow_run "$later" false false false "$later"
check workflow_dispatch '' false true false "$later"
check workflow_dispatch '' true true false "$later"
git checkout -q "$release"
check workflow_dispatch '' true true true "$release"
git tag ios/v3.10.0
check workflow_run "$release" false false false "$release"
check workflow_dispatch '' true true false "$release"
git tag -d ios/v3.10.0 >/dev/null
git tag ios/v3.11.0
check workflow_run "$release" false false false "$release"
check pull_request '' false true false "$release"
git tag -d ios/v3.11.0 >/dev/null
git tag v3.41.4
: > "$tmp/output"
CATCHUP=true EVENT_NAME=push GITHUB_OUTPUT="$tmp/output" bash "$root/scripts/ios-release/gate.sh"
grep -qx 'publish=true' "$tmp/output"
grep -qx 'version=3.41.4' "$tmp/output"
grep -qx "sha=$release" "$tmp/output"
git tag ios/v3.41.4
: > "$tmp/output"
CATCHUP=true EVENT_NAME=push GITHUB_OUTPUT="$tmp/output" bash "$root/scripts/ios-release/gate.sh"
grep -qx 'build=false' "$tmp/output"
grep -qx 'publish=false' "$tmp/output"
printf 'Eleven release gate cases passed\n'
