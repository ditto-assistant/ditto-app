#!/usr/bin/env bash
# Refuses to go on unless the second approval cannot be skipped by accident and
# the safe version can be downloaded. Used before and after the approval.
set -euo pipefail
fail() { echo "::error::$1"; exit 1; }
environment="repos/$GITHUB_REPOSITORY/environments/desktop-feature-pause"

# GitHub creates a missing environment without any protection.
gh api "$environment" | jq -e '
  .can_admins_bypass == false
  and .deployment_branch_policy.custom_branch_policies == true
  and ([.protection_rules[] | select(.type == "required_reviewers" and .prevent_self_review == true and (.reviewers | length) > 0)] | length) > 0
' > /dev/null || fail "The environment needs required reviewers, no self-review, no administrator bypass and selected branches only."
gh api "$environment/deployment-branch-policies" | jq -e '
  [.branch_policies[] | [.name, .type]] == [["main", "branch"]]
' > /dev/null || fail "The environment must allow the main branch and nothing else."

[ "$ACTION" = pause ] || exit 0
part='(0|[1-9][0-9]{0,8})'
[[ "$MIN_VERSION" =~ ^$part\.$part\.$part$ ]] || fail "min_version must be x.y.z"
latest="$(gh api repos/ditto-assistant/ditto-desktop-releases/releases/latest)"
version="$(jq -er '.tag_name | capture("^desktop-v(?<v>[0-9]+\\.[0-9]+\\.[0-9]+)-").v' <<< "$latest")" || fail "The latest release has no version."
jq -e --arg zip "Ditto-$version-mac-arm64.zip" '
  [.assets[] | select(.state == "uploaded") | .name] | index($zip) != null and index("latest-mac.yml") != null
' <<< "$latest" > /dev/null || fail "The latest release has no Mac update."
[ "$(printf '%s\n%s\n' "$MIN_VERSION" "$version" | sort -V | tail -1)" = "$version" ] ||
  fail "$MIN_VERSION is newer than the published $version"
