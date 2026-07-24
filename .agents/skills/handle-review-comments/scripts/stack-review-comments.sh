#!/usr/bin/env bash
# Fetch UNRESOLVED review threads across an ENTIRE GitHub Stack.
#
# When working a GitHub Stack of many PRs, this prints every unresolved
# review thread across every PR in the stack so you can triage which need
# handling — instead of inspecting one PR at a time.
#
# For each branch in the current stack it resolves the PR number, queries the
# GitHub GraphQL API for review threads, keeps only the unresolved ones, and
# prints a compact per-PR summary with a total count.
#
# Flags:
#   --repo <name>          Repo name (default: detect via `gh repo view`)
#   --owner <name>         GitHub org/owner (default: ditto-assistant)
#   --branches "a b c"     Use this explicit branch list instead of the stack
#   -h | --help
#
# Examples:
#   ./scripts/stack-review-comments.sh
#   ./scripts/stack-review-comments.sh --branches "feat-a feat-b feat-c"
#   ./scripts/stack-review-comments.sh --repo backend
#
# Requires: gh (authenticated), the gh-stack extension, and jq.

set -euo pipefail

OWNER_DEFAULT="ditto-assistant"

repo=""
owner="$OWNER_DEFAULT"
branches=""

usage() {
  grep -E '^#( |$)' "$0" | sed 's/^# \{0,1\}//'
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo)      repo="$2"; shift 2 ;;
    --owner)     owner="$2"; shift 2 ;;
    --branches)  branches="$2"; shift 2 ;;
    -h|--help)   usage; exit 0 ;;
    *)           echo "Unknown flag: $1" >&2; usage; exit 1 ;;
  esac
done

command -v gh >/dev/null 2>&1 || { echo "error: gh is required" >&2; exit 1; }
command -v jq >/dev/null 2>&1 || { echo "error: jq is required" >&2; exit 1; }

# Detect repo name if not provided.
if [[ -z "$repo" ]]; then
  repo="$(gh repo view --json name -q .name 2>/dev/null || true)"
  if [[ -z "$repo" ]]; then
    echo "error: could not detect repo; pass --repo <name>" >&2
    exit 1
  fi
fi

# Determine the set of branches to inspect.
if [[ -z "$branches" ]]; then
  branches="$(gh stack view --json 2>/dev/null | jq -r '.branches[].name' || true)"
fi

if [[ -z "$branches" ]]; then
  echo "error: no branches found (empty stack?). Pass --branches \"a b c\"." >&2
  exit 1
fi

# Read branches into an array (split on any whitespace, incl. newlines).
read -ra branch_arr <<< "$(printf '%s' "$branches" | tr '\n' ' ')"

echo "▶ Repo    : $owner/$repo"
echo "▶ Branches: ${branch_arr[*]}"
echo

total_unresolved=0

for branch in "${branch_arr[@]}"; do
  [[ -z "$branch" ]] && continue

  pr_number="$(gh pr list --repo "$owner/$repo" --head "$branch" \
    --json number -q '.[0].number' 2>/dev/null || true)"

  if [[ -z "$pr_number" || "$pr_number" == "null" ]]; then
    echo "— $branch: no open PR (skipped)"
    continue
  fi

  # Fetch review threads via GraphQL; filter to unresolved, take the first
  # comment of each thread as the representative.
  # shellcheck disable=SC2016  # $owner/$repo/$number are GraphQL vars, not shell
  threads="$(gh api graphql \
    -f owner="$owner" -f repo="$repo" -F number="$pr_number" \
    -f query='
query($owner:String!, $repo:String!, $number:Int!) {
  repository(owner:$owner, name:$repo) {
    pullRequest(number:$number) {
      reviewThreads(first:100) {
        nodes {
          isResolved
          comments(first:1) {
            nodes { path body author { login } }
          }
        }
      }
    }
  }
}' \
    --jq '
      .data.repository.pullRequest.reviewThreads.nodes
      | map(select(.isResolved == false))
      | .[]
      | .comments.nodes[0]
      | "[\(.author.login // "?") @ \(.path // "?")] \(.body // "" | gsub("[\r\n]+"; " ") | .[0:200])"
    ' 2>/dev/null || true)"

  if [[ -z "$threads" ]]; then
    echo "#$pr_number $branch — clean (no unresolved threads)"
    continue
  fi

  count="$(printf '%s\n' "$threads" | grep -c '.' || true)"
  total_unresolved=$((total_unresolved + count))

  echo "#$pr_number $branch — $count unresolved:"
  printf '%s\n' "$threads" | sed 's/^/  • /'
  echo
done

echo "──────────────────────────────────────────────"
echo "Total unresolved threads across stack: $total_unresolved"
