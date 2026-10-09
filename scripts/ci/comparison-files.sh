#!/usr/bin/env bash
set -euo pipefail

# A queued stack event can name commits no longer reachable from a branch.
# Fetch those exact objects, rather than diffing against a newer base. Callers
# must select all affected checks if this comparison is unavailable.
base="${1:-}"
head="${2:-}"
for comparison_sha in "$base" "$head"; do
  if [[ ! "$comparison_sha" =~ ^[0-9a-fA-F]{40}$ && ! "$comparison_sha" =~ ^[0-9a-fA-F]{64}$ ]]; then
    echo "Cannot compare a missing or invalid event commit; run all affected checks." >&2
    exit 1
  fi
  if ! git cat-file -e "${comparison_sha}^{commit}" 2>/dev/null; then
    if ! git fetch --no-tags --depth=1 origin "$comparison_sha" >&2; then
      echo "Cannot fetch event commit $comparison_sha; run all affected checks." >&2
      exit 1
    fi
  fi
done

git diff --name-only "$base" "$head"
