#!/usr/bin/env bash
set -euo pipefail

# Read a PR/base diff; match the native workflow's platform and bridge inputs.
native=false
count=0
while IFS= read -r file; do
  [[ -n "$file" ]] || continue
  count=$((count + 1))
  case "$file" in
    android/*|ios/*|capacitor.config.ts|package.json|bun.lock|src/App.tsx|src/lib/*Keyboard*|src/lib/systemBars*|src/lib/androidNavigationSurface*|src/components/shell/Chat*|src/components/shell/app.css|src/components/SendMessage*|src/styles/*|scripts/tests/*native*|scripts/ci/native-mobile-change-scope.sh|.github/workflows/native-mobile.yml|.depot/workflows/ci.yml)
      native=true
      ;;
  esac
done
if (( count == 0 )); then native=true; fi
printf 'native=%s\n' "$native"
