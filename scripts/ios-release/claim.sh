#!/bin/bash
set -euo pipefail
: "${VERSION:?}" "${GH_TOKEN:?}" "${REPO:?}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Invalid version" >&2; exit 1; }
# shellcheck disable=SC2016 # the credential helper expands the token
auth=(-c credential.helper= -c credential.helper='!f() { echo "username=x-access-token"; echo "password=${GH_TOKEN}"; }; f')
remote="https://github.com/${REPO}.git"
markers=$(git "${auth[@]}" ls-remote --tags "$remote" 'refs/tags/ios/v*')
newest=$(printf '%s\n' "$markers" | sed 's#.*refs/tags/ios/v##' | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -n 1 || true)
if [[ -n "$newest" ]] && [[ "$(printf '%s\n%s\n' "$VERSION" "$newest" | sort -V | tail -n 1)" == "$newest" ]]; then
  echo "::error::Refusing v$VERSION: v$newest is already claimed or newer" >&2
  exit 1
fi
git tag "ios/v$VERSION" HEAD
git "${auth[@]}" push "$remote" "refs/tags/ios/v$VERSION"
