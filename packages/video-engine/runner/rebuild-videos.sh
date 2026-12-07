#!/usr/bin/env bash
# The Ditto Code job entry point for committed videos: makes sure the engine
# can run (setup.sh), installs the repository's dependencies from its
# lockfile, then runs `video-engine rebuild` on the repository.
#
#   rebuild-videos.sh <repo-dir> [--slug a,b] [--dry-run] [--update-committed]
#                     [--work <dir>] [--no-install] [--scenario S]
#                     [--action-timeout <ms>]
#
# It prints the rebuild's --json line on stdout (everything else goes to
# stderr) and exits with its code: 0 when every video rebuilt (or, with
# --dry-run, recorded) cleanly. See README.md next to this file.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
engine="$(cd "$here/.." && pwd)"

if [ $# -lt 1 ] || [ "${1#-}" != "$1" ]; then
  echo "usage: rebuild-videos.sh <repo-dir> [--slug a,b] [--dry-run] [--update-committed] [--work <dir>] [--no-install] [--scenario S] [--action-timeout <ms>]" >&2
  exit 2
fi
repo="$(cd "$1" && pwd)"
shift

install=1
args=()
while [ $# -gt 0 ]; do
  case "$1" in
    --no-install) install=0 ;;
    --dry-run | --update-committed) args+=("$1") ;;
    --slug | --work | --scenario | --action-timeout)
      [ $# -ge 2 ] || { echo "rebuild-videos: $1 needs a value" >&2; exit 2; }
      args+=("$1" "$2")
      shift
      ;;
    *) echo "rebuild-videos: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done

"$here/setup.sh" >&2

if [ "$install" -eq 1 ]; then
  (
    cd "$repo"
    if [ -f pnpm-lock.yaml ]; then
      corepack enable >/dev/null 2>&1 || npm install -g pnpm >/dev/null
      pnpm install --frozen-lockfile
    elif [ -f bun.lock ] || [ -f bun.lockb ]; then
      bun install --frozen-lockfile
    elif [ -f yarn.lock ]; then
      corepack enable >/dev/null 2>&1 || true
      yarn install --immutable
    elif [ -f package-lock.json ]; then
      npm ci
    fi
  ) >&2
fi

exec bun "$engine/src/cli.ts" rebuild "$repo" --json ${args[@]+"${args[@]}"}
