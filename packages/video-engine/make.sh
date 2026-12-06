#!/usr/bin/env bash
# One command from a recording script + manifest to a finished MP4.
#   packages/video-engine/make.sh <project-dir> [work-dir]
# Expects the simulator build served on 127.0.0.1:3011 (see the demo-video
# skill) and the logo intro/outro in <work-dir>/assets if the manifest names
# them. Each step is one video-engine CLI command (see README.md).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(git -C "$here" rev-parse --show-toplevel)"
ex="$(cd "$1" && pwd)"
# The basename keeps the default work dir readable; a checksum of the real
# path keeps two projects with the same basename out of each other's work dir.
slug="$(basename "$ex")-$(cd "$ex" && pwd -P | cksum | cut -d' ' -f1)"
work="$(mkdir -p "${2:-$repo/.tmp/demo-video/$slug}" && cd "${2:-$repo/.tmp/demo-video/$slug}" && pwd)"
ve="${VIDEO_ENGINE_BIN:-$here/bin/video-engine}"

cd "$repo"
"$ve" tts "$ex" --work "$work"
"$ve" chrome "$ex" --work "$work"
"$ve" record "$ex" --work "$work"
"$ve" build "$ex" --work "$work"
