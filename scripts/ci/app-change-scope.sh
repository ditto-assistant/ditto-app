#!/usr/bin/env bash
set -euo pipefail

# Read git diff --name-only output on stdin. An unknown path always selects
# the browser suite; only known tooling/preview-only paths may skip it.
app=false
browser=false
count=0
while IFS= read -r file; do
  [[ -n "$file" ]] || continue
  count=$((count + 1))
  case "$file" in
    .github/preview-deployer.json|.github/workflows/backend-preview.yml|.github/workflows/backroom-preview.yml|.github/workflows/preview-cleanup.yml|.github/workflows/scheduled-preview-cleanup.yml|.github/workflows/firebase-hosting-pull-request.yml)
      app=true
      continue
      ;;
  esac
  case "$file" in
    src/*|apps/auth/*|public/*|simulator/*|scripts/*|tests/*|test/*|__tests__/*|index.html|package.json|bun.lock|bun.lockb|faircopy.config.ts|tsconfig*.json|vite.config.*|vitest.config.*|oxlint.json|.oxlintrc*|.github/workflows/ci.yml|.github/workflows/ci-fast.yml|.depot/workflows/*)
      app=true
      ;;
  esac
  case "$file" in
    scripts/ci/*|scripts/github/*|scripts/lint/*|.depot/workflows/backend-preview.yml|.depot/workflows/backroom-preview.yml|.depot/workflows/preview-cleanup.yml|.depot/workflows/scheduled-preview-cleanup.yml|.depot/workflows/firebase-hosting-pull-request.yml)
      ;;
    *) browser=true ;;
  esac
done

# Empty diffs are unexpected for a PR and must fail closed.
if (( count == 0 )); then
  app=true
  browser=true
fi

printf 'js=%s\nbrowser=%s\n' "$app" "$browser"
