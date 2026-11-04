#!/bin/bash
set -euo pipefail
: "${EVENT_NAME:?}" "${GITHUB_OUTPUT:?}"
strict='^v[0-9]+\.[0-9]+\.[0-9]+$'
tag=''
if [[ "${CATCHUP:-false}" == true ]]; then
  tag=v3.41.4
elif [[ "$EVENT_NAME" == workflow_run ]]; then
  : "${RELEASE_SHA:?}"
  tag=$(git tag --points-at "$RELEASE_SHA" --list 'v*' | grep -E "$strict" | sort -V | tail -n 1 || true)
else
  tag=$(git tag --merged HEAD --list 'v*' | grep -E "$strict" | sort -V | tail -n 1 || true)
fi
version=${tag#v}
if [[ -z "$version" ]]; then version=$(jq -r '.version' package.json); fi
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Invalid release version" >&2; exit 1; }
if [[ "$EVENT_NAME" == workflow_run && -n "$tag" &&
      "$(git rev-parse "$tag^{commit}")" != "$(git rev-parse "$RELEASE_SHA^{commit}")" ]]; then
  echo "::error::Release tag does not match the completed merge commit" >&2
  exit 1
fi
sha=$(git rev-parse HEAD)
if [[ "$EVENT_NAME" == workflow_run && -n "$tag" ]]; then sha=$(git rev-parse "$tag^{commit}"); fi
if [[ "${CATCHUP:-false}" == true ]]; then sha=$(git rev-parse "$tag^{commit}"); fi
newest=$(git tag --list 'ios/v*' | sed 's#^ios/v##' | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -n 1 || true)
claimed=false
if [[ -n "$newest" && "$(printf '%s\n%s\n' "$version" "$newest" | sort -V | tail -n 1)" == "$newest" ]]; then claimed=true; fi
build=true
publish=false
if [[ "${CATCHUP:-false}" == true ]]; then
  if [[ "$claimed" == true ]]; then build=false; else publish=true; fi
elif [[ "$EVENT_NAME" == workflow_run ]]; then
  if [[ -z "$tag" || "$claimed" == true ]]; then build=false; else publish=true; fi
elif [[ "$EVENT_NAME" == workflow_dispatch && "${INPUT_PUBLISH:-false}" == true ]]; then
  if [[ -n "$tag" && "$claimed" == false && "$sha" == "$(git rev-parse "$tag^{commit}")" ]]; then publish=true;
  else echo "::warning::Ref is not an unclaimed exact release; building artifact only"; fi
fi
printf 'version=%s\nsha=%s\nbuild=%s\npublish=%s\n' "$version" "$sha" "$build" "$publish" >> "$GITHUB_OUTPUT"
