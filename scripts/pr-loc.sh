#!/bin/bash
# Calculate PR diff lines of code excluding documentation files
# Usage: ./scripts/pr-loc.sh [OPTIONS] [PR_NUMBER]
#        ./scripts/pr-loc.sh              # current branch vs main (final diff)
#        ./scripts/pr-loc.sh 641          # specific PR (final diff)
#        ./scripts/pr-loc.sh --cumulative # sum of all commit changes
#        ./scripts/pr-loc.sh -c 641       # cumulative mode for PR

set -e

# Colors
GREEN='\033[0;32m'
RED='\033[0;31m'
BLUE='\033[0;34m'
BOLD='\033[1m'
NC='\033[0m' # No Color

# Parse arguments
CUMULATIVE=false
PR_NUM=""

while [[ $# -gt 0 ]]; do
  case $1 in
    -c|--cumulative)
      CUMULATIVE=true
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [OPTIONS] [PR_NUMBER]"
      echo ""
      echo "Options:"
      echo "  -c, --cumulative  Sum changes across all commits (not final diff)"
      echo "  -h, --help        Show this help message"
      echo ""
      echo "Examples:"
      echo "  $0              # Current branch vs main"
      echo "  $0 641          # PR #641 final diff"
      echo "  $0 -c           # Current branch cumulative changes"
      echo "  $0 -c 641       # PR #641 cumulative changes"
      exit 0
      ;;
    *)
      PR_NUM="$1"
      shift
      ;;
  esac
done

if [ -n "$PR_NUM" ]; then
  # PR number provided - fetch from GitHub
  echo -e "${BLUE}Fetching PR #${PR_NUM}...${NC}"

  # Get the base and head refs
  BASE=$(gh pr view "$PR_NUM" --json baseRefName -q '.baseRefName')
  HEAD=$(gh pr view "$PR_NUM" --json headRefName -q '.headRefName')

  # Fetch the branches
  git fetch origin "$BASE" "$HEAD" 2>/dev/null || true

  DIFF_RANGE="origin/$BASE...origin/$HEAD"
  LOG_RANGE="origin/$BASE..origin/$HEAD"
  echo -e "Comparing: ${BOLD}$BASE${NC} ← ${BOLD}$HEAD${NC}"
else
  # No PR number - use current branch vs main
  CURRENT=$(git branch --show-current)
  DIFF_RANGE="main...HEAD"
  LOG_RANGE="main..HEAD"
  echo -e "Comparing: ${BOLD}main${NC} ← ${BOLD}$CURRENT${NC}"
fi

if [ "$CUMULATIVE" = true ]; then
  echo -e "${BLUE}Mode: Cumulative (sum of all commits)${NC}"
  NUMSTAT_CMD="git log $LOG_RANGE --numstat --pretty=format:"
else
  echo -e "${BLUE}Mode: Final diff (matches GitHub)${NC}"
  NUMSTAT_CMD="git diff --numstat $DIFF_RANGE"
fi

echo ""

# Calculate stats
eval "$NUMSTAT_CMD" | awk -v GREEN="$GREEN" -v RED="$RED" -v BLUE="$BLUE" -v BOLD="$BOLD" -v NC="$NC" '
NF >= 3 {
  add = $1 == "-" ? 0 : $1
  del = $2 == "-" ? 0 : $2
  file = $3

  total_add += add
  total_del += del

  # Documentation files: .md, docs/, README, CHANGELOG, LICENSE
  if (file ~ /\.md$/ || file ~ /^docs\// || file ~ /README/ || file ~ /CHANGELOG/ || file ~ /LICENSE/) {
    doc_add += add
    doc_del += del
  }

  # Lock files: bun.lock, package-lock.json, yarn.lock
  if (file ~ /\.lock$/ || file ~ /lock\.json$/) {
    lock_add += add
    lock_del += del
  }
}
END {
  code_add = total_add - doc_add
  code_del = total_del - doc_del
  code_net = code_add - code_del

  code_no_lock_add = code_add - lock_add
  code_no_lock_del = code_del - lock_del
  code_no_lock_net = code_no_lock_add - code_no_lock_del

  print BOLD "=== Total (all files) ===" NC
  printf "  Additions: %s+%d%s\n", GREEN, total_add, NC
  printf "  Deletions: %s-%d%s\n", RED, total_del, NC
  printf "  Net:       %s%+d%s\n", (total_add - total_del >= 0 ? GREEN : RED), total_add - total_del, NC
  print ""

  print BOLD "=== Excluding docs (.md, docs/, README, etc.) ===" NC
  printf "  Additions: %s+%d%s\n", GREEN, code_add, NC
  printf "  Deletions: %s-%d%s\n", RED, code_del, NC
  printf "  Net:       %s%+d%s\n", (code_net >= 0 ? GREEN : RED), code_net, NC
  print ""

  print BOLD "=== Excluding docs AND lock files ===" NC
  printf "  Additions: %s+%d%s\n", GREEN, code_no_lock_add, NC
  printf "  Deletions: %s-%d%s\n", RED, code_no_lock_del, NC
  printf "  Net:       %s%+d%s\n", (code_no_lock_net >= 0 ? GREEN : RED), code_no_lock_net, NC
  print ""

  print BLUE "Documentation: +" doc_add " -" doc_del NC
  print BLUE "Lock files:    +" lock_add " -" lock_del NC
}'
