#!/usr/bin/env bash
# Makes a Ditto Code runner able to run the video engine headless: Bun,
# Playwright Chromium, ffmpeg, uv with Python 3.12 and the engine's Python
# packages, and the Kokoro voice model. See README.md next to this file.
#
#   runner/setup.sh            install whatever is missing (needs root + apt)
#   runner/setup.sh --check    report what is missing and exit 1 if anything is
#
# The runner image (backend pkg/services/agentjobs/runner/Dockerfile.pi) bakes
# all of it, so there this only checks. On an older image, or any Debian box
# run as root, it installs the missing pieces at the pinned versions below.
# It never installs or reads a provider key.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
engine="$(cd "$here/.." && pwd)"

BUN_VERSION="${VIDEO_ENGINE_BUN_VERSION:-1.3.14}"
UV_VERSION="${VIDEO_ENGINE_UV_VERSION:-0.11.12}"
PLAYWRIGHT_VERSION="${VIDEO_ENGINE_PLAYWRIGHT_VERSION:-1.63.0}"
KOKORO_DIR="${VIDEO_ENGINE_KOKORO_DIR:-$HOME/.cache/ditto-demo-video}"
KOKORO_URL="https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
PY_PACKAGES=(--with numpy --with scipy --with soundfile --with kokoro-onnx)

check=0
[ "${1:-}" = "--check" ] && check=1

have() { command -v "$1" >/dev/null 2>&1; }
log() { echo "video-engine setup: $*" >&2; }
missing=()

# Playwright's CLI as the engine resolves it: its own node_modules, or a
# workspace's hoisted one in a ditto-app checkout. --no-install keeps Bun from
# auto-installing the newest Playwright into its global cache instead.
playwright_cli() {
  have bun || return 0
  (cd "$engine" && bun --no-install -e 'try{const d=require("node:path").dirname(require.resolve("playwright"));require("node:fs").existsSync(d+"/cli.js")&&console.log(d+"/cli.js")}catch{}') 2>/dev/null || true
}

chromium_ok() {
  have bun || return 1
  [ -n "$(playwright_cli)" ] || return 1
  (cd "$engine" && bun --no-install -e 'const {chromiumInstalled}=await import("./src/chromium.ts");process.exit((await chromiumInstalled())?0:1)') >/dev/null 2>&1
}

python_ok() {
  have uv || return 1
  uv run -q --python 3.12 "${PY_PACKAGES[@]}" python -I -c "import numpy, scipy, soundfile, kokoro_onnx" >/dev/null 2>&1
}

kokoro_ok() {
  [ -s "$KOKORO_DIR/kokoro-v1.0.onnx" ] && [ -s "$KOKORO_DIR/voices-v1.0.bin" ]
}

report() {
  missing=()
  have bun || missing+=(bun)
  have ffmpeg || missing+=(ffmpeg)
  have ffprobe || missing+=(ffprobe)
  have uv || missing+=(uv)
  [ -n "$(playwright_cli)" ] || missing+=(playwright)
  chromium_ok || missing+=(chromium)
  python_ok || missing+=(python)
  kokoro_ok || missing+=(kokoro)
}

report
if [ "${#missing[@]}" -eq 0 ]; then
  log "ready (bun $(bun --version), $(ffmpeg -version | head -1 | cut -d' ' -f1-3), $(uv --version))"
  exit 0
fi
if [ "$check" -eq 1 ]; then
  log "missing: ${missing[*]}"
  exit 1
fi
log "installing: ${missing[*]}"

need_root() {
  if [ "$(id -u)" -ne 0 ] || ! have apt-get; then
    log "cannot install $1 here: it needs root and apt-get (the Ditto Code runner has both)"
    exit 1
  fi
}

apt_updated=0
apt_install() {
  need_root "$*"
  if [ "$apt_updated" -eq 0 ]; then
    DEBIAN_FRONTEND=noninteractive apt-get update -qq
    apt_updated=1
  fi
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "$@" >/dev/null
}

if ! have ffmpeg || ! have ffprobe; then
  apt_install ffmpeg
fi

if { ! have bun || ! have uv; } && { ! have curl || ! have unzip; }; then
  apt_install curl ca-certificates unzip
fi

if ! have bun; then
  log "bun $BUN_VERSION"
  curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash -s "bun-v$BUN_VERSION" >/dev/null
fi

if ! have uv; then
  log "uv $UV_VERSION"
  curl -LsSf "https://astral.sh/uv/$UV_VERSION/install.sh" | env UV_INSTALL_DIR=/usr/local/bin UV_NO_MODIFY_PATH=1 sh >/dev/null
fi

if [ -z "$(playwright_cli)" ]; then
  log "playwright $PLAYWRIGHT_VERSION"
  # --prefix keeps npm from adopting a parent workspace (a ditto-app checkout).
  npm install --prefix "$engine" --no-save --no-package-lock --no-audit --no-fund \
    --ignore-scripts "playwright@$PLAYWRIGHT_VERSION" >/dev/null
fi

if ! chromium_ok; then
  need_root "Chromium's system libraries"
  # The engine only launches headless, so the headless shell is enough.
  log "Playwright Chromium (headless shell) and its system libraries"
  node "$(playwright_cli)" install --with-deps --only-shell chromium >/dev/null
fi

if ! python_ok; then
  log "Python 3.12 and the engine's Python packages"
  uv python install 3.12 >/dev/null
  uv run -q --python 3.12 "${PY_PACKAGES[@]}" python -I -c "import kokoro_onnx" >/dev/null
fi

if ! kokoro_ok; then
  log "Kokoro v1.0 model files into $KOKORO_DIR"
  mkdir -p "$KOKORO_DIR"
  for f in kokoro-v1.0.onnx voices-v1.0.bin; do
    curl -fsSL -o "$KOKORO_DIR/$f.part" "$KOKORO_URL/$f"
    mv "$KOKORO_DIR/$f.part" "$KOKORO_DIR/$f"
  done
fi

report
if [ "${#missing[@]}" -ne 0 ]; then
  log "still missing after install: ${missing[*]}"
  exit 1
fi
log "ready"
