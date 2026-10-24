#!/bin/bash
# SessionStart hook for Claude Code on the web (cloud sessions only).
#
# Makes a fresh cloud container ready for this repo's own checks and for
# browser QA against PR previews:
#   1. installs dependencies (lint, typecheck, vitest, simulator harnesses);
#   2. makes headless Chromium trust the agent proxy's CA;
#   3. points Playwright at the preinstalled Chromium when the image ships a
#      different build than the one the repo's playwright package pins.
#
# Local sessions skip it. It never fails session start: every step degrades to
# a warning on stderr.
set -uo pipefail

[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || exit 0
cd "${CLAUDE_PROJECT_DIR:-$(dirname "$0")/../..}" || exit 0

warn() { echo "session-start: $*" >&2; }

# 1. Dependencies. `bun install` (not --frozen-lockfile) so the cached
# container state is reused on the next session.
bun install >/dev/null 2>&1 || warn "bun install failed"

# 2. Proxy CA for Chromium. Cloud sessions send HTTPS through a proxy that
# re-terminates TLS. curl, node and git trust its CA through environment
# variables, but Chromium reads only the NSS store in ~/.pki/nssdb, so page
# loads fail with ERR_CERT_AUTHORITY_INVALID. This adds that one CA to the
# trusted set; certificate verification stays on.
ca=/root/.ccr/agent-proxy-ca.crt
if [ -f "$ca" ]; then
  if ! command -v certutil >/dev/null 2>&1 && command -v apt-get >/dev/null 2>&1; then
    apt-get install -y -qq libnss3-tools >/dev/null 2>&1 ||
      { apt-get update -qq >/dev/null 2>&1 && apt-get install -y -qq libnss3-tools >/dev/null 2>&1; } ||
      true
  fi
  if command -v certutil >/dev/null 2>&1; then
    nssdb="$HOME/.pki/nssdb"
    mkdir -p "$nssdb"
    [ -f "$nssdb/cert9.db" ] || certutil -d "sql:$nssdb" -N --empty-password >/dev/null 2>&1
    certutil -d "sql:$nssdb" -L -n ccr-agent-proxy >/dev/null 2>&1 ||
      certutil -d "sql:$nssdb" -A -t "C,," -n ccr-agent-proxy -i "$ca" >/dev/null 2>&1 ||
      warn "could not add the proxy CA to $nssdb"
  else
    warn "certutil unavailable; Chromium will not trust the proxy CA"
  fi
fi

# 3. Playwright browser build. Cloud images preinstall Chromium under
# PLAYWRIGHT_BROWSERS_PATH and block downloads, so when the pinned revision is
# not there, build a directory of links that presents the installed build under
# the pinned revision's layout and point Playwright at it for this session.
installed="${PLAYWRIGHT_BROWSERS_PATH:-/opt/pw-browsers}"
browsers_json=node_modules/playwright-core/browsers.json
if [ -d "$installed" ] && [ -f "$browsers_json" ] && [ -n "${CLAUDE_ENV_FILE:-}" ]; then
  # node when present, else bun: the hook already needs bun for step 1.
  js=$(command -v node || command -v bun)
  want=$("$js" -e 'const b = require(process.argv[1]).browsers.find((x) => x.name === "chromium"); if (b) console.log(b.revision)' \
    "$PWD/$browsers_json" 2>/dev/null)
  have=$(find "$installed" -maxdepth 1 -name 'chromium-[0-9]*' -printf '%f\n' | sed 's/chromium-//' | sort -n | tail -1)
  if [ -z "$want" ]; then
    warn "could not read the pinned Chromium revision from $browsers_json"
  elif [ -z "$have" ]; then
    warn "no preinstalled Chromium under $installed; leaving PLAYWRIGHT_BROWSERS_PATH unchanged"
  elif [ "$want" != "$have" ] && [ ! -d "$installed/chromium-$want" ]; then
    # Older builds unpack to chrome-linux, newer ones to chrome-linux64.
    src="$installed/chromium-$have/chrome-linux"
    [ -x "$src/chrome" ] || src="$installed/chromium-$have/chrome-linux64"
    shim="$HOME/.cache/ms-playwright-compat"
    rm -rf "$shim"
    if [ -x "$src/chrome" ]; then
      link_build() { # <installed dir> <shim dir> <executable in installed> <executable in shim>
        mkdir -p "$2"
        for f in "$1"/*; do ln -s "$f" "$2/$(basename "$f")"; done
        ln -sf "$1/$3" "$2/$4"
      }
      link_build "$src" "$shim/chromium-$want/chrome-linux64" chrome chrome
      hs="$installed/chromium_headless_shell-$have"
      if [ -x "$hs/chrome-linux/headless_shell" ]; then
        link_build "$hs/chrome-linux" "$shim/chromium_headless_shell-$want/chrome-headless-shell-linux64" \
          headless_shell chrome-headless-shell
      elif [ -x "$hs/chrome-headless-shell-linux64/chrome-headless-shell" ]; then
        link_build "$hs/chrome-headless-shell-linux64" "$shim/chromium_headless_shell-$want/chrome-headless-shell-linux64" \
          chrome-headless-shell chrome-headless-shell
      fi
      # INSTALLATION_COMPLETE only: DEPENDENCIES_VALIDATED would make Playwright
      # skip its host-library check, which nothing here performs.
      for d in "$shim"/*/; do touch "$d/INSTALLATION_COMPLETE"; done
    fi
    if [ -x "$shim/chromium-$want/chrome-linux64/chrome" ]; then
      echo "export PLAYWRIGHT_BROWSERS_PATH=\"$shim\"" >>"$CLAUDE_ENV_FILE"
    else
      warn "no usable Chromium in $installed/chromium-$have; leaving PLAYWRIGHT_BROWSERS_PATH unchanged"
    fi
  fi
fi

exit 0
