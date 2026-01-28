#!/bin/bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

cd "$PROJECT_ROOT"

# Colors
cyan_echo() { echo -e "\033[0;36m$1\033[0m"; }
green_echo() { echo -e "\033[0;32m$1\033[0m"; }

DRY_RUN=false

# Parse args
while [[ $# -gt 0 ]]; do
  case $1 in
    --dry-run | -n)
      DRY_RUN=true
      shift
      ;;
    -h | --help)
      echo "Usage: $(basename "$0") [--dry-run]"
      echo "Syncs .claude/commands and .claude/skills to .opencode/"
      exit 0
      ;;
    *)
      echo "Unknown option: $1"
      exit 1
      ;;
  esac
done

if [[ "$DRY_RUN" == "true" ]]; then
  cyan_echo "Dry run - would sync:"
  echo ""
  echo "Commands:"
  ls -1 .claude/commands/*.md 2>/dev/null | sed 's|.claude/|  |'
  echo ""
  echo "Skills:"
  find .claude/skills -type f -name "*.md" | sed 's|.claude/|  |'
  echo ""
  echo "To: .opencode/"
  exit 0
fi

cyan_echo "Syncing .claude → .opencode..."

# Create target directories
mkdir -p .opencode/commands .opencode/skills

# Copy commands
cp .claude/commands/*.md .opencode/commands/

# Copy skills (preserve structure)
cp -r .claude/skills/* .opencode/skills/

# Count what was copied
cmd_count=$(ls -1 .opencode/commands/*.md 2>/dev/null | wc -l | tr -d ' ')
skill_count=$(find .opencode/skills -type f -name "*.md" | wc -l | tr -d ' ')

green_echo "Synced $cmd_count commands, $skill_count skill files"
