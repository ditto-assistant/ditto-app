#!/bin/bash

set -euo pipefail

# Colors for output
cyan_echo() { echo -e "\033[0;36m$1\033[0m"; }
green_echo() { echo -e "\033[0;32m$1\033[0m"; }
yellow_echo() { echo -e "\033[0;33m$1\033[0m"; }
red_echo() { echo -e "\033[0;31m$1\033[0m"; }

# Defaults
WRITE_MODE=false
DIFF_MODE=false

usage() {
  cat <<EOF
Usage: $(basename "$0") [OPTIONS]

Format or check code formatting with Prettier.

OPTIONS:
  --write          Format code (write changes)
  --diff           Only format/check files changed in git (staged + unstaged)
  -h, --help       Show this help message

EXAMPLES:
  $(basename "$0")                    # Check all files
  $(basename "$0") --write            # Format all files
  $(basename "$0") --write --diff     # Format only changed files
EOF
  exit 0
}

# Parse arguments
while [[ $# -gt 0 ]]; do
  case $1 in
    --write)
      WRITE_MODE=true
      shift
      ;;
    --diff)
      DIFF_MODE=true
      shift
      ;;
    -h | --help)
      usage
      ;;
    *)
      red_echo "Unknown option: $1"
      usage
      ;;
  esac
done

# Get changed files for diff mode (staged, unstaged, and untracked)
get_changed_files() {
  {
    # Staged files
    git diff --cached --name-only --diff-filter=ACMR 2>/dev/null || true
    # Unstaged files
    git diff --name-only --diff-filter=ACMR 2>/dev/null || true
    # Untracked files
    git ls-files --others --exclude-standard 2>/dev/null || true
  } | sort -u
}

# Filter files by extensions
# Usage: filter_by_ext "file1\nfile2" ".ts" ".tsx"
filter_by_ext() {
  local files="$1"
  shift
  local patterns=("$@")

  echo "$files" | while IFS= read -r file; do
    [[ -z "$file" ]] && continue
    for ext in "${patterns[@]}"; do
      if [[ "$file" == *"$ext" ]]; then
        echo "$file"
        break
      fi
    done
  done
}

# Count lines in a string (portable)
count_lines() {
  local input="$1"
  if [[ -z "$input" ]]; then
    echo 0
  else
    echo "$input" | wc -l | tr -d ' '
  fi
}

# Prettier extensions
PRETTIER_EXTS=(
  ".ts" ".tsx" ".js" ".jsx" ".mjs" ".cjs"
  ".json"
  ".yaml" ".yml"
  ".md" ".mdx"
  ".css" ".scss" ".less"
  ".html"
)

run_prettier() {
  local write_flag="$1"

  if [[ "$DIFF_MODE" == "true" ]]; then
    local changed_files
    changed_files=$(get_changed_files)

    if [[ -z "$changed_files" ]]; then
      yellow_echo "No changed files to format"
      return 0
    fi

    # Filter files for prettier
    local prettier_files
    prettier_files=$(filter_by_ext "$changed_files" "${PRETTIER_EXTS[@]}")

    if [[ -z "$prettier_files" ]]; then
      yellow_echo "No files matching Prettier extensions found"
      return 0
    fi

    local count
    count=$(count_lines "$prettier_files")
    cyan_echo "Prettier: $count file(s)"

    if [[ "$write_flag" == "true" ]]; then
      if ! echo "$prettier_files" | xargs bun prettier --write; then
        red_echo "❌ Prettier formatting failed"
        return 1
      fi
    else
      if ! echo "$prettier_files" | xargs bun prettier --check; then
        red_echo "❌ Prettier check failed"
        return 1
      fi
    fi
  else
    # Full repo mode
    if [[ "$write_flag" == "true" ]]; then
      if ! bun run format; then
        red_echo "❌ Prettier formatting failed"
        return 1
      fi
    else
      if ! bun run format:check; then
        red_echo "❌ Prettier check failed"
        return 1
      fi
    fi
  fi
}

if [[ "$WRITE_MODE" == "true" ]]; then
  if [[ "$DIFF_MODE" == "true" ]]; then
    cyan_echo "=========================================="
    cyan_echo "Formatting changed files..."
    cyan_echo "=========================================="
  else
    cyan_echo "=========================================="
    cyan_echo "Formatting code..."
    cyan_echo "=========================================="
  fi

  if run_prettier true; then
    green_echo "✅ Formatting complete!"
  else
    exit 1
  fi
else
  if [[ "$DIFF_MODE" == "true" ]]; then
    cyan_echo "=========================================="
    cyan_echo "Checking changed files formatting..."
    cyan_echo "=========================================="
  else
    cyan_echo "=========================================="
    cyan_echo "Checking code formatting..."
    cyan_echo "=========================================="
  fi

  if ! run_prettier false; then
    red_echo "❌ Formatting checks failed. Run with --write to fix."
    exit 1
  else
    green_echo "✅ All formatting checks passed!"
  fi
fi

