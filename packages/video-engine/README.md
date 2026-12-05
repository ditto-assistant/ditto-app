# @heyditto/video-engine

The engine behind narrated product demo videos: a Playwright recorder, voice
(ElevenLabs, Ditto or Kokoro), browser-frame rendering, and a numpy mix and
ffmpeg build to a mastered MP4 with an SRT. The `demo-video` agent skill
(`.agents/skills/demo-video/SKILL.md`) is the how-to; this package is the code.
Ditto Desktop runs the same CLI for Video Studio.

```
src/record-lib.ts     recorder library that each project's record.ts imports
src/render-chrome.ts  backdrop, mask and browser-chrome PNGs (src/frame.html)
src/cli.ts            the video-engine CLI (bin/video-engine)
python/tts.py         voice lines -> <work>/audio/vo
python/build.py       cut, soundtrack (python/audio.py) and captions (python/captions.py)
python/qa.py          checks a finished cut against the delivery spec
make.sh               tts, chrome, record, build in one go
```

Requirements: Bun, `uv` (the Python stages run under `uv run --python 3.12`
with numpy, scipy, soundfile and kokoro-onnx), `ffmpeg`, and Playwright
Chromium. Kokoro needs its model files; see the skill's setup section.

## CLI

```
video-engine <command> <project-dir> [--manifest <path>] [--work <dir>] [--json] [options]
video-engine --version
```

- `<project-dir>` holds `record.ts`, the manifest and any local `site/`
  renders.
- `--manifest` defaults to `<project-dir>/video.json`. A relative path is
  resolved against the project dir.
- `--work` is where recordings, audio and the cut go. It defaults to the
  project dir.

| Command  | Runs                                     | Options                                           | `result` with `--json`                                                           |
| -------- | ---------------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------- |
| `tts`    | `python/tts.py <manifest> <work>`        | `--key-file <path>`, `--no-cache`, `--cache-only` | `{lines: [{key, durSec, aligned, source}]}`                                      |
| `chrome` | `src/render-chrome.ts <manifest> <work>` |                                                   | `{dir, variants: string[]}`                                                      |
| `record` | `<project-dir>/record.ts <work>`         | `--sim-url <url>` (sets `SIM_URL`)                | `{scenes: [{name, durationSec, events}], durationSec, events}`                   |
| `build`  | `python/build.py <manifest> <work>`      | `--audio-only`, `--stems`, `--phone`              | `{mp4, srt, durationSec, lufs, truePeakDb, audioOnly}`                           |
| `qa`     | `python/qa.py <manifest> <work>`         |                                                   | `{mp4, srt, durationSec, lufs, truePeakDb, cues, captionIssues, overlaps, pass}` |

`source` is `cached`, `elevenlabs`, `ditto` or `kokoro`. `aligned` means the
line has per-character timing (`<key>.align.json`). `build` and `qa` also
write their results to `<work>/build/result.json` and `<work>/build/qa.json`.

With `--json`, every stage's own output goes to stderr and stdout carries
exactly one line:

```json
{"ok": true, "command": "build", "engineVersion": "0.1.0", "project": "/abs/dir", "manifest": "/abs/dir/video.json", "work": "/abs/work", "result": {}}
{"ok": false, "command": "build", "engineVersion": "0.1.0", "error": {"code": "step_failed", "message": "build exited with code 1", "exitCode": 1}}
```

The process exit code equals `error.exitCode`. Error codes:

- `usage` (exit 2): bad arguments, or no manifest or `record.ts`.
- `video_dependency_missing` (exit 127): `uv`, `ffmpeg` or `ffprobe` is not on
  `PATH`. The message names the install command.
- `step_failed`: the stage exited non-zero. `exitCode` is the stage's own exit
  code; `tts` uses 2 for a missing key, a cache miss under `--cache-only`, or a
  provider failure without an allowed fallback.
- `result_missing`: the stage succeeded but did not write its result file.
- `internal`: anything else.

### Secrets

Keys and tokens pass through the environment or `--key-file`, never as
arguments or in the manifest, and are never printed or written.

- `ELEVENLABS_API_KEY` for `"provider": "elevenlabs"` (or `auto`).
- `DITTO_TOKEN`, the signed-in user's token, for `"provider": "ditto"`, with
  `DITTO_API_BASE` (default `https://api.heyditto.ai`).

## Ditto TTS provider

`"tts": {"provider": "ditto", "voiceId": "...", "model": "..."}` synthesizes
through the Ditto API, so the ElevenLabs key stays server side and the user's
credits pay:

```
POST {DITTO_API_BASE}/api/v5/media/tts
Authorization: Bearer $DITTO_TOKEN
{"text": "...", "voiceId": "...", "modelId": "...", "settings": {"stability": 0.5, "similarityBoost": 0.75, "style": 0, "speed": 1, "useSpeakerBoost": true}}

200 {"audioBase64": "...", "format": "mp3", "sampleRate": 44100,
     "alignment": {"characters": [], "characterStartTimesSeconds": [], "characterEndTimesSeconds": []}}
```

`modelId` and `settings` are sent only when the manifest sets them. The
manifest's `stability`, `similarity`, `style`, `speed` and `speakerBoost` map
to the `settings` keys above. Takes are cached in `<work>/audio/tts-cache/`
like ElevenLabs takes. The provider is part of the cache key, so a Ditto
manifest never reuses an ElevenLabs take. `--cache-only`, `fallback` and the
rule that a cut never mixes voices work as they do for ElevenLabs. Failures show
only the error body's `code` and `ref`, never its message.

## Tests

```sh
bun run --cwd packages/video-engine test       # Python stages (unittest under uv)
bun run --cwd packages/video-engine test:cli   # CLI (bun test)
```

The Python suite covers TTS cache keys and key hygiene for both cloud
providers, the mix, mastering, stems, captions, `--audio-only` guards, QA
checks, and an exact match with the original mix when the newer manifest
blocks are absent.
