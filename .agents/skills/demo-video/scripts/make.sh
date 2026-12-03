#!/usr/bin/env bash
# One command from a recording script + manifest to a finished MP4.
#   .agents/skills/demo-video/scripts/make.sh <example-dir> [work-dir]
# Expects the simulator build served on 127.0.0.1:3011 (see SKILL.md) and the
# logo intro/outro in <work-dir>/assets if the manifest names them.
set -euo pipefail
repo="$(git rev-parse --show-toplevel)"
here="$repo/.agents/skills/demo-video/scripts"
ex="$(cd "$1" && pwd)"
slug="$(basename "$ex")"
work="$(mkdir -p "${2:-$repo/.tmp/demo-video/$slug}" && cd "${2:-$repo/.tmp/demo-video/$slug}" && pwd)"
py=(uv run -q --python 3.12 --with numpy --with scipy --with soundfile --with kokoro-onnx python -I)

cd "$repo"
"${py[@]}" "$here/tts.py" "$ex/video.json" "$work"
bun "$here/render-chrome.ts" "$ex/video.json" "$work"
bun "$ex/record.ts" "$work"
"${py[@]}" "$here/build.py" "$ex/video.json" "$work"
