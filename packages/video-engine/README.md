# @heyditto/video-engine

The engine behind narrated product demo videos: a Playwright recorder, voice
(a registry of providers: ElevenLabs, Ditto, Google Cloud TTS or Kokoro), browser-frame rendering, and a numpy mix and
ffmpeg build to a mastered MP4 with an SRT. The `demo-video` agent skill
(`.agents/skills/demo-video/SKILL.md`) is the how-to; this package is the code.
Ditto Desktop runs the same CLI for Video Studio.

```
src/record-lib.ts     recorder library that each project's record.ts imports
src/render-chrome.ts  backdrop, mask and browser-chrome PNGs (src/frame.html)
src/film.ts           launch films: film.html scenes -> picture (runtime in src/film/)
src/lint.ts           pre-render clip, caption-safe, overlap, strobe and asset linter
src/lift.ts           lifts real UI elements out of the app for a launch film
src/cli.ts            the video-engine CLI (bin/video-engine)
src/scene-compile.ts  Video Studio step DSL -> scenes/<name>.ts + a generated record.ts
src/manifest-patch.ts RFC 6902 patches on video.json, with validation
src/sim.ts            one-shot simulator snapshot and control (Playwright)
src/inspect.ts        contact sheets from the built cut (ffmpeg)
src/reframe.ts        9:16 and 1:1 cuts that follow the cursor, and cover frames (ffmpeg)
python/tts.py         voice lines -> <work>/audio/vo
python/build.py       cut, soundtrack (python/audio.py) and captions (python/captions.py)
python/qa.py          checks a finished cut against the delivery spec
make.sh               tts, chrome, record, build in one go
```

Requirements: Bun, `uv` (the Python stages run under `uv run --python 3.12`
with numpy, scipy, soundfile and kokoro-onnx), `ffmpeg`, and Playwright
Chromium. Kokoro needs its model files; see the skill's setup section.

The `playwright` package is a dependency, so installing the engine installs
it; the browser is a separate download:

```
bun add -g ./packages/video-engine   # from a ditto-app checkout
bunx playwright install chromium
```

## CLI

```
video-engine <command> <project-dir> [--manifest <path>] [--work <dir>] [--json] [options]
video-engine sim-snapshot --sim-url <url> [--route R] --out <file.jpg> [--max-bytes N] [--journal <file>] [--scenario S] [--json]
video-engine sim-control  --sim-url <url> --op <op> [--args <file.json>] [--journal <file>] [--scenario S] [--json]
video-engine voices [--provider <id>] [--language <code>] [--key-file <path>] [--json]
video-engine --version
```

- `<project-dir>` holds `record.ts`, the manifest and any local `site/`
  renders.
- `--manifest` defaults to `<project-dir>/video.json`. A relative path is
  resolved against the project dir.
- `--work` is where recordings, audio and the cut go. It defaults to the
  project dir.

| Command  | Runs                                     | Options                                                 | `result` with `--json`                                                                                                              |
| -------- | ---------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `tts`    | `python/tts.py <manifest> <work>`        | `--key-file <path>`, `--no-cache`, `--cache-only`       | `{lines: [{key, durSec, aligned, source}]}`                                                                                         |
| `chrome` | `src/render-chrome.ts <manifest> <work>` |                                                         | `{dir, variants: string[]}`                                                                                                         |
| `record` | `<project-dir>/record.ts <work>`         | `--sim-url <url>` (sets `SIM_URL`)                      | `{scenes: [{name, durationSec, events}], durationSec, events}`                                                                      |
| `film`   | `src/film.ts <manifest> <work>`          | `--stills <0.5,3.2>`, `--lint`                          | `{picture, timeline}`, or `{stills}`                                                                                                |
| `lint`   | `src/lint.ts` (pre-render linter)        | `--warn-only`, `--dom`, `--viewport <WxH>`, `--fps <N>` | `{pass, warnOnly, mode, viewport, fps, durationSec, elapsedMs, counts, scenes, findings}`                                           |
| `build`  | `python/build.py <manifest> <work>`      | `--audio-only`, `--stems`, `--phone`                    | `{mp4, srt, durationSec, lufs, truePeakDb, audioOnly}`                                                                              |
| `qa`     | `python/qa.py <manifest> <work>`         | `--flag-registry <snapshot.json>`                       | `{mp4, srt, durationSec, lufs, truePeakDb, cues, captionIssues, overlaps, flagAudit, renders, brandReview, needsHumanReview, pass}` |

`record` also takes `--scenes a,b` (record and report only those scenes; the
generated `record.ts` honours it), `--sim-journal <file>` (replay simulator
state, below) and `--scenario S`.

When a scene's target cannot be acted on (renamed, moved, hidden), the
recorder writes `rec/<scene>/locator-failure.json` and `record` fails with
`locator_failed`; `error.details.locatorFailures` lists
`{scene, action, locator, message}`, with the locator as Playwright prints
it (for example `getByRole('button', { name: 'Send invoice', exact: true }).first()`).
A clean recording returns `locatorFailures: []`. `VIDEO_ENGINE_ACTION_TIMEOUT_MS`
bounds every Playwright action of a recording (Playwright's default is 30 s).

A manifest without `chrome` is recorded and built inside a plain app title
bar: `chrome` renders one variant, `default`, titled with the manifest's
`title` (else its `slug`), and a scene without `chrome` uses the manifest's
first variant (or `default`).

### `lint`: fast pre-render clip, overlap, and strobe checks

```
video-engine lint <project-dir> [--manifest <path>] [--work <dir>]
                  [--warn-only] [--dom] [--viewport <WxH>] [--fps <N>] [--json]
```

Checks a launch film's `film.html`, `video.json`, and `<work>/lifts` in
milliseconds before running full frame capture (`film`):

- **Viewport clipping (`clip_violation`)**: headlines, CTAs, lifted cards, or
  foreground containers extending outside the frame (default `1920x1080`, or
  `#film` CSS / `film.viewport` / `--viewport 1080x1350`). Elements marked
  `data-bleed` are exempt.
- **Caption-safe zone (`caption_safe`)**: headlines or key text intruding into
  the bottom 20% caption area (`> 864 px` on 1080p, `> 1080 px` on 1350p).
- **Element overlap (`overlap_violation`)**: headlines/CTAs overlapping lifted
  UI cards or competing text blocks during scene hold periods.
- **Motion strobe and pacing (`strobe_risk`)**: scenes shorter than `1.2 s`,
  rapid dark/light stage flashes (`< 0.5 s` or WCAG 3+ flashes within `1.0 s`),
  and excessive per-frame displacement, scale (`data-drift`), or rotation
  (`data-tilt`) jumps sampled at `--fps` (default `30`).
- **Asset and manifest sanity (`missing_asset`, `asset_budget`,
  `unreferenced_scene`, `manifest_mismatch`, `invalid_attribute`)**: missing
  lift `.json`/`.png` or typing state frames, missing mounted images or cursor
  parts, scene name/order mismatches between `film.html` and `video.json`,
  voice-over duration overflow when `audio/vo/durations.json` exists, and
  oversized image/frame counts.

By default `lint` runs pure static HTML/CSS/timeline simulation without
launching Chromium and exits `1` (`lint_failed`) on errors. Pass `--warn-only`
to report findings and still exit `0`, or `--dom` to also mount `film.html` in
headless Chromium and verify rendered glyph/card bounding boxes. You can also
pass `--lint` to `video-engine film` to fail fast before frame capture.

### `diff`: what a re-cut changed

```
video-engine diff <project-dir> --old <file.mp4> [--work <dir>] [--json]
```

Compares an earlier cut with the one built in `--work`, scene by scene, so a
reviewer sees what a re-cut changed without opening either file. Each scene
of the new cut (`build/timeline.json`) is sampled at 25%, 50% and 75% of its
length, and the old cut at the same fraction of its own duration. Each sample
is a 64-bit difference hash (dHash) of a 9x8 grayscale frame; a scene's
distance is the mean Hamming distance of its samples: up to 5 is `same`, up to
14 `minor` (text, a moved control), above that `changed`. `result` is
`{oldDurationSec, newDurationSec, scenes: [{scene, start, dur, distance,
maxDistance, verdict}], changed, markdown}`.

### `rebuild`: committed videos, headless

```
video-engine rebuild <repo-dir> [--slug a,b] [--dry-run] [--update-committed]
                     [--sim-url <url>] [--scenario S] [--action-timeout <ms>] [--work <dir>] [--json]
```

Rebuilds every committed video of a repository, `.ditto/videos/<slug>/`
(a `video.json` and a `record.ts`), against the repository's own simulator:
the `[simulator]` `build` and `serve` commands of its `.ditto/config.toml`,
served on a free port of 127.0.0.1 and polled at `ready`. `--sim-url` uses a
simulator that is already running (127.0.0.1 or localhost only). Each video
runs `record`, `tts`, `chrome`, `build` and `qa` as the commands above; one
failing video does not stop the others. `--work` is the work root (one
directory per slug; default under the system temp dir).

- `--dry-run` records only (no audio, no cut), with an 8 s action timeout
  unless `--action-timeout` says otherwise. It is the drift check: a video
  whose targets rotted fails with its `locatorFailures`.
- `--update-committed` copies each cut that passed `qa` (its MP4 and SRT)
  over the committed files next to `video.json`. Before it replaces a
  committed MP4 it compares the two cuts (`video-engine diff`, below): the
  video's report gets `perceptualDiff`, and `result.markdown` joins every
  video's table, ready for a maintenance PR's body.

`result` is `{simUrl, dryRun, ok, videos: [{slug, ok, failedStage?, error?,
locatorFailures, record?, tts?, build?, qa?, updated, work}]}`. When any video
fails, the command fails with `rebuild_failed` and the same object in
`error.details`.

Only `tts` sees a credential. In a Ditto Code runner (an `AGENT_MCP_TOKEN`
job token in the environment), the `ditto` provider uses that token as
`DITTO_TOKEN` and the job's API origin as `DITTO_API_BASE`, and no stage gets
an ElevenLabs or Google key. The simulator, `record` (which runs the
repository's `record.ts`), `chrome` and `build` get no Ditto or GitHub
credential at all. A Ditto Code job runs it through
[`runner/rebuild-videos.sh`](runner/README.md).

`--scenario S` (on `record`, `sim-snapshot` and `sim-control`) opens every
simulator page with `?scenario=S`, the query simulators read on load. `record`
passes it to `record.ts` as `SIM_SCENARIO`; record-lib's `openSim`, `simGoto`
and `openDittoChat` add it to every URL they open (`lib.simPage(route)` builds
one by hand). Video Studio passes the scenario `video_sim_start` was given.

The commands Ditto Desktop's Video Studio calls (one per `video_*` tool):

| Command          | Options                                                                      | `result` with `--json`                                            |
| ---------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `scene-compile`  | `--scene <name> --steps <file.json>`                                         | `{file, record}` (`record`: `generated` or `kept`)                |
| `manifest-patch` | `--patch <file.json>`                                                        | `{ok, errors[]}`                                                  |
| `inspect`        | `--at <1.5,3 \| scenes> --out <file.jpg> [--max-bytes N]`                    | `{contactSheet, frames: [{t, scene?, cell}]}`                     |
| `reframe`        | `--aspect <9:16 \| 1:1>`                                                     | `{aspect, mp4, srt, width, height, durationSec, moves, warnings}` |
| `thumbnail`      | `[--at <seconds>]`                                                           | `{t, scene, landscape, portrait}`                                 |
| `sim-snapshot`   | `--sim-url <url> [--route R] --out <file.jpg> [--max-bytes N] [--journal F]` | `{a11yTree, screenshot, inflight: [{method, path, ageMs}]}`       |
| `sim-control`    | `--sim-url <url> --op <op> [--args <file.json>] [--journal F]`               | `{ok, state?}`                                                    |

`--max-bytes` defaults to 1 MiB. The sim commands take no project dir, and
their envelope has no `project`, `manifest` or `work`.

### `reframe` and `thumbnail`

`reframe` crops the built 16:9 cut to `out/<output>-9x16.mp4` (1080x1920) or
`out/<output>-1x1.mp4` (1080x1080). The crop is full height and pans sideways
to keep the cursor and the element it points at or types into in frame: the
recorder writes `cursor` events (`{x, y, ms, box?}`, viewport pixels) from
`moveTo`, `click` and `select`, and `focus` events (`{box}`) when `type`
starts. Pans ease in and out; a target already in view does not move the
crop; each scene opens framed on its first target; the intro and outro stay
centered. An element wider than the crop cannot fit, so the crop keeps the
cursor and the element's start, and the result lists it under `warnings`.
Captions are re-wrapped for the narrow frame (24 characters a line for 9:16,
32 for 1:1, two lines a cue) into `<output>-9x16.srt` and muxed as a soft
track. Recordings made before these events existed reframe centered.

`thumbnail` writes `out/<output>-thumb.jpg` (1280x720) and
`out/<output>-thumb-9x16.jpg` (720x1280, framed like the 9:16 cut) from one
frame: `--at` seconds, else the midpoint of the longest scene. Each stays
under 2 MiB.

### `scene-compile` and the step DSL

Writes `<project-dir>/scenes/<scene>.ts`, a module that drives the
`record-lib.ts` Scene API, and a generated `record.ts` that opens the
simulator (`SIM_URL`) at the manifest's `simRoute` (default `/`; an app
path such as `/?demo`, loaded before recording starts), waits for it, and
records every compiled scene in the manifest's scene order. A hand-written `record.ts` (one without the
`@generated` header) is never overwritten; it can import `scenes/*.ts` itself.
Generated files hold no machine paths: `record` passes record-lib's location
in `VIDEO_ENGINE_RECORD_LIB`.

Each step has exactly one action:

```json
[
  {
    "click": { "role": "button", "name": "Settings", "exact": true },
    "ms": 650,
    "pause": 140
  },
  {
    "type": "Hello",
    "into": { "placeholder": "Message" },
    "min": 40,
    "max": 95
  },
  { "type": "12", "into": { "label": "Quantity" }, "clear": true },
  { "select": { "label": "Client" }, "option": "Tidewater Ceramics" },
  {
    "upload": { "role": "button", "name": "choose a file" },
    "file": {
      "name": "export.zip",
      "mimeType": "application/zip",
      "sizeBytes": 41943040
    }
  },
  { "hold": 800 },
  { "scroll": { "text": "Result" }, "block": "center" },
  { "ev": "success" },
  { "url": "/settings", "show": "app.example.com/settings" }
]
```

A target is one of `{role, name?, exact?}`, `{text, exact?}`, `{label}`,
`{placeholder}`, `{testId}` or `{css}`, with an optional `nth` (default: the
first match). `select` chooses an option of a native `<select>` by its label,
`upload` clicks the control that opens a file chooser and answers the
chooser with a generated file (`name`, optional `mimeType` and `sizeBytes`
of zero bytes, at most 50 MiB; the media type is case-insensitive); it never reads a path, so the file name is a
plain name and the content is filler. Use it when the app under test only
reads the file's name and size, as a simulator mock does. `type` with `clear`
empties its `into` field first. `ev` adds a sound cue (`click`, `key`, `paste`, `send`,
`success`, `card`, `answer`, `message`); `url` navigates inside the simulator
and logs the address bar change (`show`, default host + path). A scene also
logs the new address (host + path) whenever the page changes path by itself,
for example after a `click` on a link, so the chrome variant follows the page.
Unknown keys, other origins and out-of-range numbers fail with `invalid_steps`
(exit 2), and every string is emitted as a JSON literal.

### `manifest-patch`

Applies an RFC 6902 patch (`add`, `remove`, `replace`, `move`, `copy`, `test`)
to a copy of the manifest and validates the result: `output` is a bare
`*.mp4` name, `intro`/`outro` are relative paths inside the project, `vo`
lines are non-empty text, scene names are unique, and a scene's `vo` and
`chrome` name an existing line and variant. Only a patch that applies and
validates is written (atomically). Without a manifest the patch starts from
`{}`, so a new project's first patch can create it. Otherwise the command still succeeds with
`{ok: false, errors}` and the file is unchanged.

### Simulator commands and the control journal

`sim-snapshot` and `sim-control` open headless Chromium on the simulator,
which must be on `127.0.0.1` or `localhost`. The browser may reach only that
origin. Each waits for `window.__dittoSim.ready()` when the simulator has it.

`sim-control` calls `window.__dittoSim[op](args)` for `scenario`, `setFlags`,
`override`, `clock`, `latency` or `emit`, and returns the op's result (or
`__dittoSim.state()`) as `state`. The two ops with more than one parameter take
them as an array in `args.params`, which is spread (other ops get `args` as is): `override` is
`{"params": ["/github/status", {"status": 200, "body": {…}}]}` and `emit` is
`{"params": ["<event>", <payload>]}`. Without `__dittoSim` it falls back to
Ditto's own `window.__dittoSimulator` (same name, or `override` ->
`setEndpointOverride`, `emit` -> `emitChatFrame`, with the same `params`
spreading). An op no API offers fails with `sim_op_unsupported`.

Every call is one process with a fresh page, and simulator state lives in the
page. So the **caller owns the state as a journal**: with `--journal <file>`,
`sim-control` appends each stateful op that succeeded (everything but `emit`)
as a JSON line, and `sim-snapshot --journal` and `record --sim-journal` replay
the journal on their fresh page before doing anything else. Ditto Desktop
keeps one journal per running simulator and deletes it when the simulator
stops. No browser stays open between calls.

### Third-party renders and brand review

A scene that navigates to a simulator render (`/__ditto_sim/render/<kind>`,
from `@heyditto/sim-renders`) gets a `render` event (`{kind, brandAssets}`)
in `rec/<scene>/events.json`. `qa` lists them under `renders`, lists those
with `brandAssets: "official"` (real, legally reviewed brand marks) under
`brandReview`, and sets `needsHumanReview` when there is any, printing a
`NEEDS HUMAN REVIEW` line per render. It does not change `pass`: the cut can
be in spec and still need a person to approve its brand use before it ships.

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
- `video_dependency_missing` (exit 127): `uv`, `ffmpeg`, `ffprobe` or
  Playwright Chromium is not installed. The message names the install command.
- `invalid_steps` (exit 2): `scene-compile` steps that do not fit the DSL.
- `sim_unreachable`, `sim_op_unsupported` (exit 2): the simulator did not
  load, or offers no such control op.
- `result_too_large`: an image cannot fit in `--max-bytes`.
- `step_failed`: the stage exited non-zero. `exitCode` is the stage's own exit
  code; `tts` uses 2 for a missing key, a cache miss under `--cache-only`, or a
  provider failure without an allowed fallback.
- `result_missing`: the stage succeeded but did not write its result file.
- `locator_failed`: `record` stopped on a target that no longer acts;
  `error.details.locatorFailures` names it.
- `lint_failed`: `lint` (or `film --lint`) found pre-render errors;
  `error.details` is the full lint report.
- `rebuild_failed`: at least one video of `rebuild` failed;
  `error.details` is the full rebuild result.
- `simulator_failed`: `rebuild` could not build or serve the simulator.
- `internal`: anything else.

### Feature-flag truthfulness

A public video must not show a feature the audience cannot use without saying
so. Three manifest fields and one `qa` report cover it:

```json
{
  "visibility": "public",
  "flags": {
    "used": ["revenue-dashboard"],
    "registry": {
      "source": "growthbook",
      "file": "apps/web/flags/features.json"
    },
    "overrides": [
      {
        "key": "revenue-dashboard",
        "reason": "GA on launch day, with this video",
        "by": "owner"
      }
    ]
  },
  "scenes": [
    {
      "name": "s3_dashboard",
      "lowerThird": {
        "text": "Revenue dashboard is in beta",
        "flags": ["revenue-dashboard"]
      }
    }
  ]
}
```

- `flags`: the flag keys the cut depends on (`["a", "b"]` is shorthand for
  `{used: [...]}`). `registry.source` is `ditto` (default), `growthbook` (with
  `file`, relative to the repository root) or `launchdarkly` (interface stub
  only). `overrides` records a human decision to publish anyway, with a reason.
- `visibility`: `private` (default), `library` or `public`. Ditto Desktop's
  `video_deliver` refuses a `public` cut whose flag audit fails.
- `scenes[].lowerThird`: `{text?, flags?}` burns a "Beta" pill into that whole
  scene (`chrome` renders it, `build` overlays it). Without `flags` it covers
  every flag shown on the scene.

`record` writes a `flags` event at the start of each scene's `events.json`
with the simulator's flag state (`__dittoSim.state()`: `flags`, the flags set
by hand, and `flagsEffective`). `qa` then fetches a registry snapshot for the
flags (into `<work>/build/flag-registry.json`, unless `--flag-registry` names
one) and reports `flagAudit`:

```
{pass, declared, registry: {source, fetchedAt, error?}, captured: [scene],
 flags: [{key, shownIn, inRegistry, enabled, rolloutPct, ga, status, lowerThirdIn?, override?}], issues: []}
```

A flag is checked when the manifest lists it, the snapshot reports it, or a
scene turned it on by hand. It is shown when it is on in at least one
recorded scene (a scene with no capture counts as on). Each shown flag needs
one of: `ga` from the registry; a lower-third in the **built** cut
(`build/timeline.json`) on a scene where it is on; or an override with a
reason. A flag missing from the registry, or a registry that could not be
read, fails the audit. `flagAudit.pass` is separate from the report's `pass`:
it gates public delivery, not the delivery spec.

`video-engine flag-registry <project> --out <file> [--source S] [--file F]`
writes the snapshot alone (`{source, fetchedAt, flags: [{key, known, enabled,
rolloutPct, ga}]}`). The adapters are in `src/flag-registry.ts`:

- `ditto`: `GET /api/v5/features/rollout?keys=` with `DITTO_TOKEN` and
  `DITTO_API_BASE`. It reports each flag's global reach only, never an
  override or any user's data, and needs `video_studio` on for the caller.
- `growthbook`: the repository's committed features JSON (an SDK payload or
  the bare features map). Rules run in order. A feature is GA only when every
  user gets a truthy value.
- `launchdarkly`: `launchDarklyRegistry` documents the REST mapping and throws
  until it is implemented with a read-only API key.

### Secrets

Keys and tokens pass through the environment or `--key-file`, never as
arguments or in the manifest, and are never printed or written.

- `ELEVENLABS_API_KEY` for `"provider": "elevenlabs"` (or `auto`).
- `DITTO_TOKEN`, the signed-in user's token, for `"provider": "ditto"` and
  the `ditto` flag registry, with `DITTO_API_BASE` (default
  `https://api.heyditto.ai`).
- `GOOGLE_TTS_ACCESS_TOKEN`, an OAuth access token, for `"provider": "google"`.

`VIDEO_ENGINE_KOKORO_DIR` points Kokoro at its model files (default
`~/.cache/ditto-demo-video`); the Ditto Code runner image bakes them there.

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

`modelId` is always sent: the manifest's `model`, or `eleven_multilingual_v2`
(the backend's default). The endpoint prices and accepts only
`eleven_multilingual_v2`, `eleven_v4`, `eleven_v4_turbo`, `eleven_v3`,
`eleven_v3_conversational` and `eleven_flash_v2_5`, so any other `model`
(including in `lines`) stops the run before any call, and a 400
`tts_model_unsupported` says which models to use. A manifest without `model`
keeps the cache key it had before, so its cached takes still hit. `settings`
is sent only when the manifest sets one. The
manifest's `stability`, `similarity`, `style`, `speed` and `speakerBoost` map
to the `settings` keys above. Takes are cached in `<work>/audio/tts-cache/`
like ElevenLabs takes. The provider is part of the cache key, so a Ditto
manifest never reuses an ElevenLabs take. `--cache-only`, `fallback` and the
rule that a cut never mixes voices work as they do for ElevenLabs. Failures show
only the error body's `code` and `ref`, never its message.

## Voice providers

`tts.py` holds a provider registry (`REGISTRY`). Each provider has an `id`,
`where` (`local`, `proxy` or `byok`), `capabilities` (`alignment`, `ssml`,
`cloning`, `languages`, `cached`), `list_voices` and `synthesize`, which
returns the audio and, when the provider has it, per-character alignment.

| `id`         | where | Credential                                                | Cached | Alignment |
| ------------ | ----- | --------------------------------------------------------- | ------ | --------- |
| `elevenlabs` | byok  | `ELEVENLABS_API_KEY` (`ELEVENLABS_BASE_URL`)              | yes    | yes       |
| `ditto`      | proxy | `DITTO_TOKEN` (`DITTO_API_BASE`), billed to Ditto credits | yes    | yes       |
| `google`     | byok  | `GOOGLE_TTS_ACCESS_TOKEN` (`GOOGLE_TTS_BASE_URL`)         | yes    | no        |
| `kokoro`     | local | none                                                      | no     | no        |

- **Swapping providers is a manifest change.** Set `tts.provider` and a
  `voiceId` (and `model`) the new provider knows; nothing else changes.
- **A cut never mixes voices.** The provider is chosen once (a line-level
  `provider` is refused). `fallback` must name a local provider (`kokoro`),
  and it replaces every line or the run fails. It never replaces cached takes.
- **Cache keys** hash the provider, text, voice, model, settings and format.
  ElevenLabs and Ditto keys are the same as before the registry.
- **Keys** travel only in request headers and are redacted from every message.

`video-engine voices` prints each provider's voices (`--json`:
`{providers: [{id, name, where, capabilities, credential, models?, note?,
available, voices: [{id, name, …}], error?}]}`). A provider without its
credential is listed as unavailable with what it needs; with `--provider`,
that is an error (`voices_unavailable`, exit 2). Ditto Desktop's
`video_voice_list` runs it without any credentials.

### Google Cloud Text-to-Speech

`"tts": {"provider": "google", "voiceId": "en-US-Chirp3-HD-Charon"}` calls
`POST https://texttospeech.googleapis.com/v1/text:synthesize` with LINEAR16
output (WAV). `voiceId` is a Google voice name, and `languageCode` defaults to
its locale. `model` maps to `voice.modelName`, `speed` to `speakingRate`
(0.25 to 2.0), and `pitch`, `volumeGainDb` and `sampleRate` to `audioConfig`.
`"ssml": true` sends the line as SSML. The token is an OAuth access token, for
example from `gcloud auth print-access-token`, sent as `Authorization:
Bearer`. `GOOGLE_CLOUD_QUOTA_PROJECT` is sent as `x-goog-user-project` when
set. Google was chosen over OpenAI TTS because OpenAI's `/v1/audio/speech`
models (`tts-1`, `tts-1-hd`, `gpt-4o-mini-tts`) are scheduled to shut down on
2027-01-06. v1 returns no timings, so captions pause-snap.

## Tests

```sh
bun run --cwd packages/video-engine test       # Python stages (unittest under uv)
bun run --cwd packages/video-engine test:cli   # CLI and Desktop commands (bun test)
```

The Desktop-command tests drive a stand-in simulator (`src/fixtures/fake-sim.ts`)
with real Chromium and build a contact sheet from an ffmpeg test clip; they
skip only when Chromium or ffmpeg is missing.

The Python suite covers the voice provider registry, TTS cache keys
(pinned for ElevenLabs and Ditto) and key hygiene for every cloud provider, the mix, mastering, stems, captions, `--audio-only` guards, QA
checks, and an exact match with the original mix when the newer manifest
blocks are absent.
