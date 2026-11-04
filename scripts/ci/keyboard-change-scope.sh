#!/usr/bin/env bash
set -euo pipefail

# Read a PR/base diff; select the WebKit iOS keyboard suite
# (test:simulator-ios-keyboard:ci) when it touches anything that suite drives.
# Every native-scope input counts, plus the composer, viewport, safe-area,
# file-preview and simulator-harness paths the suite exercises. The suite also
# runs nightly on main, which catches what this list misses, so keep it
# generous rather than precise.
input="$(cat)"
keyboard=false
count=0
while IFS= read -r file; do
  [[ -n "$file" ]] || continue
  count=$((count + 1))
  case "$file" in
    src/*[Kk]eyboard*|src/*[Ss]afe[Aa]rea*|src/*[Ss]afe-area*|src/*[Ff]ilePreview*|src/lib/platform*|src/lib/viewport/*|src/components/SendMessage*|src/components/shell/Chat*|src/components/shell/app.css|src/styles/*|index.html|vite.config.*|scripts/tests/*ios*|scripts/tests/*keyboard*|scripts/tests/simulator-file-preview-safe-area.ts|scripts/tests/start-simulator-preview.ts|scripts/tests/run-browser-test.ts|scripts/ci/keyboard-change-scope.sh|.depot/workflows/ci.yml|.github/workflows/ci.yml)
      keyboard=true
      ;;
  esac
done <<< "$input"
if (( count == 0 )); then keyboard=true; fi
if [[ "$keyboard" == false ]] &&
  printf '%s\n' "$input" | bash "$(dirname "$0")/native-mobile-change-scope.sh" | grep -qx 'native=true'; then
  keyboard=true
fi
printf 'keyboard=%s\n' "$keyboard"
