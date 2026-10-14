#!/usr/bin/env bash
set -euo pipefail

ci_dir="$(cd "$(dirname "$0")" && pwd)"
fixture_dir="$(mktemp -d "${TMPDIR:-/tmp}/ditto-ci-comparison.XXXXXX")"
trap 'rm -rf "$fixture_dir"' EXIT
git init --bare --quiet "$fixture_dir/origin.git"
# This local-only fixture models a server that permits exact reachable-SHA
# requests. Unavailable-server behavior is asserted separately below.
git -C "$fixture_dir/origin.git" config uploadpack.allowReachableSHA1InWant true
git init --quiet "$fixture_dir/source"
git -C "$fixture_dir/source" config user.name "CI comparison fixture"
git -C "$fixture_dir/source" config user.email "fixture@example.invalid"
mkdir -p "$fixture_dir/source/src"
printf 'base\n' > "$fixture_dir/source/src/example.ts"
git -C "$fixture_dir/source" add src/example.ts
git -C "$fixture_dir/source" commit --quiet -m base
base="$(git -C "$fixture_dir/source" rev-parse HEAD)"
git -C "$fixture_dir/source" branch -M main
git -C "$fixture_dir/source" remote add origin "file://$fixture_dir/origin.git"
printf 'head\n' > "$fixture_dir/source/src/example.ts"
git -C "$fixture_dir/source" commit --quiet -am head
head="$(git -C "$fixture_dir/source" rev-parse HEAD)"
git -C "$fixture_dir/source" push --quiet origin main
git clone --quiet --depth=1 --branch main "file://$fixture_dir/origin.git" "$fixture_dir/client"

cd "$fixture_dir/client"
if git diff --name-only "$base" "$head" > "$fixture_dir/old-result" 2>/dev/null; then
  echo "Negative control unexpectedly found the missing base." >&2
  exit 1
fi
[[ "$(bash "$ci_dir/comparison-files.sh" "$base" "$head")" == src/example.ts ]]

# An event head can move independently of the base; fetch it by exact SHA too.
printf 'event head\n' > "$fixture_dir/source/src/example.ts"
git -C "$fixture_dir/source" commit --quiet -am event-head
event_head="$(git -C "$fixture_dir/source" rev-parse HEAD)"
git -C "$fixture_dir/source" push --quiet origin HEAD:refs/heads/event
[[ "$(bash "$ci_dir/comparison-files.sh" "$head" "$event_head")" == src/example.ts ]]

# Cached objects require no credentials/network. Unavailable objects fail
# closed; consumers deliberately interpret comparison failure as full scope.
git remote set-url origin "file://$fixture_dir/not-a-repository"
[[ "$(bash "$ci_dir/comparison-files.sh" "$base" "$head")" == src/example.ts ]]
if bash "$ci_dir/comparison-files.sh" aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa "$head" > "$fixture_dir/unavailable" 2>/dev/null; then
  echo "Unavailable comparison unexpectedly succeeded." >&2
  exit 1
fi
[[ ! -s "$fixture_dir/unavailable" ]]
if bash "$ci_dir/comparison-files.sh" --upload-pack "$head" > "$fixture_dir/invalid" 2>/dev/null; then
  echo "Invalid commit unexpectedly succeeded." >&2
  exit 1
fi
[[ ! -s "$fixture_dir/invalid" ]]
[[ "$(bash "$ci_dir/comparison-files.sh" "$head" "$head" | bash "$ci_dir/app-change-scope.sh")" == $'js=true\nbrowser=true' ]]
[[ "$(bash "$ci_dir/comparison-files.sh" "$head" "$head" | bash "$ci_dir/keyboard-change-scope.sh")" == keyboard=true ]]
[[ "$(bash "$ci_dir/comparison-files.sh" "$head" "$head" | bash "$ci_dir/native-mobile-change-scope.sh")" == native=true ]]
echo "Comparison fixtures inspected: 8; missing-base negative control failed as intended; all guards passed."
