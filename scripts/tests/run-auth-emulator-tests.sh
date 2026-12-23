#!/usr/bin/env bash
# Boots the Firebase Auth emulator and runs the credential integration tests
# against the REAL firebase/auth SDK.
#
# Auth is the one emulator that does not need a JVM (Firestore/Database do), so
# this needs nothing but Node. Uses a `demo-` project id, which firebase-tools
# treats as offline-only: no real Firebase project is contacted, and none of
# ditto-app-dev's users or config are touched.
set -euo pipefail

HOST="${FIREBASE_AUTH_EMULATOR_HOST:-127.0.0.1:9099}"
PORT="${HOST##*:}"
PROJECT="demo-ditto"
WORKDIR="$(mktemp -d)"
EMULATOR_PID=""

cleanup() {
  if [[ -n "$EMULATOR_PID" ]] && kill -0 "$EMULATOR_PID" 2>/dev/null; then
    kill "$EMULATOR_PID" 2>/dev/null || true
    wait "$EMULATOR_PID" 2>/dev/null || true
  fi
  rm -rf "$WORKDIR"
}
trap cleanup EXIT

cat > "$WORKDIR/firebase.json" <<JSON
{ "emulators": { "auth": { "host": "${HOST%%:*}", "port": $PORT }, "ui": { "enabled": false }, "singleProjectMode": true } }
JSON

# npx, not bunx: bun's runtime crashes inside firebase-tools' emulator process.
(cd "$WORKDIR" && npx -y firebase-tools@15.30.0 emulators:start --only auth --project "$PROJECT") \
  >"$WORKDIR/emulator.log" 2>&1 &
EMULATOR_PID="$!"

for _ in {1..60}; do
  if curl -fsS "http://$HOST/emulator/v1/projects/$PROJECT/config" >/dev/null 2>&1; then break; fi
  if ! kill -0 "$EMULATOR_PID" 2>/dev/null; then tail -n 30 "$WORKDIR/emulator.log"; exit 1; fi
  sleep 1
done

if ! curl -fsS "http://$HOST/emulator/v1/projects/$PROJECT/config" >/dev/null 2>&1; then
  echo "Auth emulator did not become ready" >&2
  tail -n 30 "$WORKDIR/emulator.log" >&2
  exit 1
fi

FIREBASE_AUTH_EMULATOR_HOST="$HOST" \
  bunx vitest run src/lib/authCredentials.emulator.test.ts "$@"
