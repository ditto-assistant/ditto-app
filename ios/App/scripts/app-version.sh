#!/bin/bash
# Resolves the iOS app version exactly the way android/app/build.gradle derives
# versionName/versionCode, so both stores ship the same numbers for a release:
#
#   1. DITTO_APP_VERSION (env) when set: the release workflow passes the tag it
#      ships.
#   2. Otherwise the higher of package.json's version and the newest vX.Y.Z tag
#      reachable from HEAD.
#
# CFBundleVersion packs semver into a strictly increasing integer, the same
# formula as Android's versionCode:
#   major * 1000000 + minor * 1000 + patch
# e.g. 2.12.1 -> 2012001. The last hand-set build number was 16, so every
# derived 2.x build is safely above the builds already uploaded.
#
# Overrides (env), for one-off or hotfix builds only:
#   DITTO_IOS_VERSION_NAME, DITTO_IOS_BUILD_NUMBER
#
# Usage:
#   app-version.sh          print versionName=… and buildNumber=… lines
#   app-version.sh --stamp  write them into the built Info.plist (Xcode Run
#                           Script phase; needs TARGET_BUILD_DIR/INFOPLIST_PATH)
#
# MARKETING_VERSION / CURRENT_PROJECT_VERSION in project.pbxproj are only the
# values Xcode shows; the stamp overrides them in every build.
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/../../.." && pwd)"
package_json="$repo_root/package.json"

fail() {
  echo "error: $*" >&2
  exit 1
}

# Mirrors the Android formula's bounds: minor and patch below 1000, and a code
# no higher than 2100000000 (Play's ceiling, kept so both platforms agree).
encodable() {
  local major minor patch
  IFS=. read -r major minor patch <<<"$1"
  ((10#$minor < 1000 && 10#$patch < 1000)) &&
    ((10#$major * 1000000 + 10#$minor * 1000 + 10#$patch <= 2100000000))
}

# Prints the higher of two x.y.z versions.
max_version() {
  printf '%s\n%s\n' "$1" "$2" | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1
}

# Prints the newest encodable release tag, or nothing. A failed lookup also
# prints nothing (a source export without git must still build) but says so,
# since the package.json fallback can then lag the newest release.
newest_release_tag() {
  local tags
  if ! tags="$(git -C "$repo_root" tag --merged HEAD --list 'v*' 2>/dev/null)"; then
    echo "warning: Could not list release tags; using package.json's version, which may lag the newest release." >&2
    return 0
  fi
  local tag best=""
  while IFS= read -r tag; do
    [[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || continue
    tag="${tag#v}"
    encodable "$tag" || continue
    if [[ -z "$best" ]]; then best="$tag"; else best="$(max_version "$best" "$tag")"; fi
  done <<<"$tags"
  printf '%s' "$best"
}

version="${DITTO_APP_VERSION:-}"
if [[ -z "$version" ]]; then
  [[ -f "$package_json" ]] || fail "Cannot resolve the app version: $package_json not found"
  version="$(plutil -extract version raw -o - "$package_json")" ||
    fail "Cannot read version from $package_json"
  tag_version="$(newest_release_tag)"
  if [[ -n "$tag_version" && "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    version="$(max_version "$version" "$tag_version")"
  fi
fi

[[ "$version" =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)$ ]] ||
  fail "App version '$version' is not a plain x.y.z semver"
major=$((10#${BASH_REMATCH[1]}))
minor=$((10#${BASH_REMATCH[2]}))
patch=$((10#${BASH_REMATCH[3]}))
((minor <= 999 && patch <= 999)) ||
  fail "App version '$version' overflows the build number formula (minor and patch must each stay below 1000)"
derived_build=$((major * 1000000 + minor * 1000 + patch))
((derived_build <= 2100000000)) ||
  fail "App version '$version' gives build number $derived_build, above the 2100000000 ceiling shared with Android"

version_name="${DITTO_IOS_VERSION_NAME:-$version}"
# App Store Connect only accepts one to three period-separated integers here,
# unlike Play's free-form versionName. The check also keeps line breaks out of
# the print mode, which is appended to $GITHUB_OUTPUT line by line.
[[ "$version_name" =~ ^[0-9]+(\.[0-9]+){0,2}$ ]] ||
  fail "versionName '$version_name' must be one to three period-separated integers"
build_number="${DITTO_IOS_BUILD_NUMBER:-$derived_build}"
if ! [[ "$build_number" =~ ^[1-9][0-9]{0,9}$ ]] || ((build_number > 2100000000)); then
  fail "Build number '$build_number' must be a positive integer no higher than 2100000000"
fi

case "${1:-}" in
  "")
    echo "versionName=$version_name"
    echo "buildNumber=$build_number"
    ;;
  --stamp)
    plist="${TARGET_BUILD_DIR:?}/${INFOPLIST_PATH:?}"
    [[ -f "$plist" ]] || fail "Built Info.plist not found at $plist"
    /usr/libexec/PlistBuddy \
      -c "Set :CFBundleShortVersionString $version_name" \
      -c "Set :CFBundleVersion $build_number" \
      "$plist"
    echo "Stamped ${TARGET_NAME:-target} with $version_name ($build_number)"
    ;;
  *)
    fail "Unknown argument '$1' (expected nothing or --stamp)"
    ;;
esac
