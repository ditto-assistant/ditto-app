#!/usr/bin/env bash
# Run an Apple notarization check that needs the network (`xcrun stapler
# validate`, `spctl --assess`) and retry it only when Apple's ticket service
# could not be reached.
#
# Both tools look the notarization ticket up in Apple's CloudKit database. On
# CI runners that lookup intermittently drops ("The network connection was
# lost", stapler Error 68); five desktop publish runs failed that way between
# 2026-11-04 and 2026-11-13, leaving complete, notarized releases as drafts
# that were never published. A genuine rejection prints no network error and
# fails on the first attempt, so this does not weaken the check.
#
# Usage: apple-online-check.sh <command> [args...]
# The command's combined output is printed once, from the final attempt.
set -uo pipefail

[ "$#" -gt 0 ] || {
  echo "usage: apple-online-check.sh <command> [args...]" >&2
  exit 2
}
attempts="${APPLE_CHECK_ATTEMPTS:-4}"
delay="${APPLE_CHECK_DELAY_SECONDS:-20}"
# A non-numeric bound would make the comparison below fail and retry forever.
case "$attempts" in '' | *[!0-9]* | 0) attempts=4 ;; esac
case "$delay" in '' | *[!0-9]*) delay=20 ;; esac
# Network failures only. A bare "CloudKit" is not enough: a genuine rejection
# can mention it and must not be retried.
transient="NSURLErrorDomain|network connection was lost|The request timed out|Internet connection appears to be offline|CloudKit's response is inconsistent|kCFErrorDomainCFNetwork"

for ((attempt = 1; ; attempt++)); do
  output="$("$@" 2>&1)"
  status=$?
  if [ "$status" -eq 0 ] || [ "$attempt" -ge "$attempts" ] || ! grep -qE "$transient" <<< "$output"; then
    printf '%s\n' "$output"
    exit "$status"
  fi
  echo "::warning::$1 could not reach Apple's notarization service (attempt $attempt of $attempts, exit $status); retrying in ${delay}s" >&2
  sleep "$delay"
done
