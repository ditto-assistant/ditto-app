#!/usr/bin/env bash
# SessionStart hook: make headless Chromium trust the Claude Code cloud
# agent proxy's CA, so Playwright QA against preview URLs works without
# ever disabling TLS verification.
#
# Cloud sessions route HTTPS through a proxy that re-terminates TLS with its
# own CA. curl/node/git pick it up from env vars, but Chromium only reads the
# NSS store in ~/.pki/nssdb, so page.goto fails with ERR_CERT_AUTHORITY_INVALID.
# This adds that CA (and only that CA) to the NSS store. It is a no-op outside
# cloud sessions and never fails session start.
set -u

[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || exit 0

ca=/root/.ccr/agent-proxy-ca.crt
[ -f "$ca" ] || exit 0

nssdb="$HOME/.pki/nssdb"
nick=ccr-agent-proxy

if ! command -v certutil >/dev/null 2>&1; then
  if command -v apt-get >/dev/null 2>&1; then
    (apt-get install -y -qq libnss3-tools >/dev/null 2>&1 ||
      (apt-get update -qq >/dev/null 2>&1 &&
        apt-get install -y -qq libnss3-tools >/dev/null 2>&1)) || true
  fi
fi
if ! command -v certutil >/dev/null 2>&1; then
  echo "trust-proxy-ca: certutil unavailable; Chromium will not trust the proxy CA" >&2
  exit 0
fi

mkdir -p "$nssdb"
[ -f "$nssdb/cert9.db" ] || certutil -d "sql:$nssdb" -N --empty-password >/dev/null 2>&1

if ! certutil -d "sql:$nssdb" -L -n "$nick" >/dev/null 2>&1; then
  if certutil -d "sql:$nssdb" -A -t "C,," -n "$nick" -i "$ca" >/dev/null 2>&1; then
    echo "trust-proxy-ca: added agent proxy CA to $nssdb for Chromium"
  else
    echo "trust-proxy-ca: failed to import $ca into $nssdb" >&2
  fi
fi
exit 0
