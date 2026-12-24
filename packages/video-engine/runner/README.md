# Headless render in the Ditto Code runner

A Ditto Code job can rebuild a repository's committed videos
(`.ditto/videos/<slug>/`) with no Mac and no display: the same engine Ditto
Desktop runs, headless in the sandboxed Cloud Run runner. The nightly drift
job (DITTO-3643) uses it for its dry runs and re-cuts.

```
runner/setup.sh [--check]
runner/rebuild-videos.sh <repo-dir> [--slug a,b] [--dry-run] [--update-committed]
                         [--work <dir>] [--no-install] [--scenario S] [--action-timeout <ms>]
```

`rebuild-videos.sh` checks the toolchain (`setup.sh`), installs the
repository's dependencies from its lockfile (pnpm, bun, yarn or npm), then
runs [`video-engine rebuild`](../README.md#rebuild-committed-videos-headless):
the repository's own `[simulator]` build and serve, then `record`, `tts`,
`chrome`, `build` and `qa` for each video. stdout is exactly one `--json`
line; the exit code is the rebuild's.

## What the runner needs

| Piece                   | Why                                    | In the runner image                                         |
| ----------------------- | -------------------------------------- | ----------------------------------------------------------- |
| Bun                     | the CLI and `record.ts` run under Bun  | copied from the `oven/bun` image layer                      |
| Playwright + Chromium   | the recorder and `chrome`              | the engine's pinned Playwright, `install --with-deps`       |
| ffmpeg / ffprobe        | `build`, `qa`, `inspect`, `reframe`    | Debian `ffmpeg`                                             |
| uv + Python 3.12        | `tts`, `build`, `qa` (numpy, scipy, …) | copied from the `astral-sh/uv` image layer; cache prewarmed |
| Kokoro v1.0 model files | local voice (`"provider": "kokoro"`)   | `VIDEO_ENGINE_KOKORO_DIR`                                   |

The image is backend `pkg/services/agentjobs/runner/Dockerfile.pi`. Its video
layer fetches this package at a pinned ditto-app commit
(`VIDEO_ENGINE_REF`) and runs `setup.sh`, so the image and a runtime
bootstrap install exactly the same things. It puts `video-engine` and
`rebuild-videos` on `PATH`.

On an image without that layer, `setup.sh` installs what is missing at
runtime (the runner is root on Debian bookworm): Debian `ffmpeg`, Bun and uv
at the pinned versions, the engine's Playwright with Chromium and its system
libraries, Python 3.12 with the engine's packages, and the Kokoro files. That
takes a few minutes and needs the network; the baked image skips it.

## Credentials

- **Kokoro** needs none.
- **Cloud voices** go through the `ditto` provider (`POST /api/v5/media/tts`)
  with the job's own token: `AGENT_MCP_TOKEN` (a `ditto_agent_` token, valid
  only while the job runs) becomes `DITTO_TOKEN`, and the origin of
  `AGENT_MCP_ENDPOINT` becomes `DITTO_API_BASE`. The backend admits a job token
  on that one route (backend `middleware.WithMediaTTSJobTokenAuth`), bills the
  job's user and still requires their `video_studio` flag.
- **No provider key** reaches the runner. No ElevenLabs or Google key is in
  the image or the job's environment, and `rebuild` strips any it finds from
  every stage in a runner.
- Only `tts` sees the token. The simulator's build and serve, `record` (which
  runs the repository's `record.ts`), `chrome` and `build` run without any
  Ditto or GitHub credential.

## A job prompt

The drift job writes this for you. By hand, a Ditto Code job with the
repository cloned can run:

```sh
video-engine --version || {
  # image without the video layer: fetch the engine at a ditto-app commit
  git clone --filter=blob:none --no-checkout https://github.com/ditto-assistant/ditto-app /tmp/ditto-app
  git -C /tmp/ditto-app sparse-checkout set --no-cone /packages/video-engine
  git -C /tmp/ditto-app checkout <ditto-app commit>
  cp -r /tmp/ditto-app/packages/video-engine /opt/video-engine
  export PATH="/opt/video-engine/runner:$PATH"
  ln -sf /opt/video-engine/runner/rebuild-videos.sh /usr/local/bin/rebuild-videos
}
rebuild-videos "$PWD" --dry-run                 # drift check: records only
rebuild-videos "$PWD" --update-committed        # re-cut and replace the committed MP4/SRT
```

Copying the package out of the ditto-app checkout keeps npm from adopting
ditto-app's workspace when `setup.sh` installs Playwright.
