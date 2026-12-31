---
name: demo-video
description: Produce and package a narrated Ditto product demo from the simulator. Use when asked to create or revise a feature demo, walkthrough, or social clip (including launch films cut to music) and deliver the finished MP4 with its matching SRT. For social publication of a finished video, use publish-demo-video.
---

# Demo video

One pipeline, many videos. The worked examples under `examples/` each made one
video end to end (see [Worked examples](#worked-examples)). Copy the closest one
for each new video.

The pipeline's code is the `@heyditto/video-engine` package in
`packages/video-engine/` (see its `README.md`). Commands below run from the
repo root. Paths like `examples/<slug>` are short for
`.agents/skills/demo-video/examples/<slug>`.

```
record.ts (Playwright)  ──► <work>/rec/<scene>/frames + events.json
video.json (manifest)   ──► tts.py (ElevenLabs, Ditto or Kokoro) ──► <work>/audio/vo/*.wav (+ *.align.json)
                        ──► render-chrome.ts ──► <work>/chrome/*.png
                        ──► build.py (+ audio.py) ──► <work>/out/<output>.mp4 + <output>.srt
```

**Every video ships with an SRT caption file.** `build.py` writes `<output>.srt`
beside the MP4 and embeds the same captions as a soft subtitle track. Cues
hold at most two lines of 42 characters. Cue starts follow the voice's
per-character timing when ElevenLabs supplied it. Otherwise they snap to
pauses in the voiceover.

`packages/video-engine/make.sh <example-dir>` runs all four steps. The work
dir defaults to `.tmp/demo-video/<slug>-<path checksum>/` (pass a second
argument to choose it), which is gitignored. Each step is
also one command of the engine CLI, `packages/video-engine/bin/video-engine
<tts|chrome|record|build|qa> <example-dir> --work <work>`. To change only the
voice, music or sound effects of a finished cut, rerun `tts` if the voice
changed, then `build --audio-only`:

```sh
ve=packages/video-engine/bin/video-engine
$ve tts examples/<slug> --work .tmp/demo-video/<slug>
$ve build examples/<slug> --work .tmp/demo-video/<slug> --audio-only
$ve qa examples/<slug> --work .tmp/demo-video/<slug>   # loudness, captions, voice overlaps
```

That remixes onto the existing
picture in seconds. It refuses when the picture no longer fits the manifest.
A new voice can do that: a line that runs past its scene's action lengthens
the scene. Then either speed that one line up (`tts.lines`, see
[Voice](#voice)) or run a full build.

## Pick the style first

- **Launch film**: the default for X, LinkedIn and any clip meant to win a
  signup. One headline and one enlarged piece of real UI per scene, cut on the
  beat. Read [references/launch-film.md](references/launch-film.md) and copy
  `examples/launch-film`.
- **Walkthrough**: the rest of this file. The app in a window, recorded live.
  Use it when the viewer needs to learn the steps, such as docs and YouTube.

## What makes it look real

- **Ditto is the real app.** Record the simulator build (see the
  [`simulator`](../simulator/SKILL.md) skill). Drive real components, such as
  inline tool cards, toasts and settings. If a flow lacks a mock, add the
  smallest deterministic fixture to the simulator and commit it. Precedents are
  the `discord_bot_setup` prompt in `src/simulator/streams/simulatePrompt.ts` and
  the BYOB routes in `src/simulator/routes/connectionsApps.ts`.
- **Third-party sites are local HTML renders, never the live site.** Never log
  into a real account, create real apps or send real messages for a video.
  Build each page in `examples/<slug>/site/`. Match its real layout, copy,
  spacing and colors. Use real UI strings, such as Discord's "All your edits
  have been carefully recorded.". Use fictional people, servers, IDs and
  tokens. Expose a small `window.<name>` driver for state changes the recorder
  triggers, such as typing into a fake composer or posting a bot reply.
- **Match the backend's real behavior.** Read the backend for the real command
  names, options, permission sets and reply shapes before rendering them. For
  example, `/ditto ask:` and its deferred "is thinking…" reply come from
  `backend/pkg/api/v2/discord_webhook.go` and `pkg/services/discord/register.go`.
- **Browser frame.** Each scene sits 1:1 inside a Chrome-style window on a
  1920×1080 backdrop. Tabs and address bar come from the manifest's `chrome`
  variants. Text stays crisp because nothing is scaled.
- **Cursor.** Headless Chromium has no pointer. `record-lib.ts` draws a macOS
  arrow that moves on an eased arc and ripples on every click.

## Setup (once per machine)

```sh
bun install --frozen-lockfile
# Voiceover model: Kokoro v1.0 (Apache-2.0), about 350 MB, runs locally.
mkdir -p ~/.cache/ditto-demo-video && cd ~/.cache/ditto-demo-video
curl -LO https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
curl -LO https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
```

Also needed: `ffmpeg`, `uv` and Playwright Chromium.

ElevenLabs is the voice for new videos whenever a key is available. The key is
a secret. Never print it, paste it into chat, log it, write it to a file in the
repo or work dir, or put it in a manifest. Pipe it from Secret Manager straight
into the process:

```sh
# The value goes from gcloud into the env var and is never echoed.
ELEVENLABS_API_KEY="$(gcloud secrets versions access latest --secret=<secret> --project=<project>)" \
  packages/video-engine/make.sh examples/<slug>
# or for the voice step alone, as a file descriptor that never touches disk:
packages/video-engine/bin/video-engine tts examples/<slug> --work <work> \
  --key-file <(gcloud secrets versions access latest --secret=<secret> --project=<project>)
```

If gcloud asks you to re-authenticate, run `gcloud auth login` first. Don't
work around it.

Logo intro and outro: download `ditto-logo_intro_4s_1080p.mp4` and
`ditto-logo_outro_6s_1080p.mp4` from the team Drive (search by name). Save
them as `<work>/assets/intro.mp4` and `outro.mp4`. Omit `intro`/`outro` in
the manifest to skip them.

## Record the simulator

```sh
# The production API host makes URLs in the UI read api.heyditto.ai. Mocks
# match by path, and the recorder blocks all non-local traffic.
VITE_SIMULATOR_API_URL=https://api.heyditto.ai bun run build:simulator
bunx vite preview --mode simulator --host 127.0.0.1 --port 3011 --strictPort --outDir build
```

- Use the build, not `bun run simulator`. The dev server can render a blank
  page, and it adds a devtools badge.
- `openDittoChat()` opens `?demo`. That mode drops the 55 synthetic "Archive
  assistant" agents from the sidebar. It also opens a fresh Main Ditto chat and
  hides the "Jump to latest" pill, which otherwise covers cards while they
  scroll.
- Every `record.ts` reads `SIM_URL` (default `http://127.0.0.1:3011`) through
  `SIM_URL` in `record-lib.ts`, and adds its own query string, such as
  `?demo&scenario=workflow-questions`. To record against another port:
  `SIM_URL=http://127.0.0.1:3031 bun examples/<slug>/record.ts <work-dir>`.
- Keep one Ditto page open for the whole recording. Simulator state lives in
  the page. A video that shows a second person needs a second browser
  context, like a second laptop: `newContext(browser)` from `record-lib.ts`
  (see `examples/share-memory`). Pages in one context share storage and the
  app's persisted query cache.
- **Check production feature flags before filming.** The simulator turns every
  flag on, so a video can show a feature users don't have. Look the flags up
  (Backroom `list_feature_flags`) and turn off the ones users have off in the
  recorder, before the app loads:
  `sessionStorage.setItem("ditto-simulator-flags", JSON.stringify({ memory_facts: false }))`
  in `ctx.addInitScript` (see `examples/memory-graph`).
- **Frame variants** (`packages/video-engine/src/frame.html`, set per `chrome` entry in
  `video.json`): a Chrome window with tabs and an address bar; plus an optional
  `"profile": {"name": "Maya", "color": "#e8710a"}` chip, for videos that cut
  between two people's browsers; or `{"app": "<window title>"}`, a native app
  window with a plain title bar for editor and terminal scenes.
- Capture is 1600×900 CSS px. Headless screencast ignores device scale, so
  don't raise it. Compose for that size.

### Ditto Desktop instead of a browser tab

When the story is the desktop app, record the real Electron shell on the
simulator build. `launchDesktop(simURL)` in `packages/video-engine/src/desktop.ts`
starts the built shell (`bunx electron-vite build --config electron.vite.config.ts`
once) with smoke hooks on, which lets it load a loopback renderer URL, attaches
Playwright over CDP and returns the app's page with the drawn cursor. `Scene`
records it like any page, at the window's device scale (2x on a Retina Mac).
Run such a recorder with Node through tsx (`bunx tsx record.ts <work>`);
Playwright's CDP attach to Electron hangs under Bun. For a portrait cut, record a second pass in a narrow window with
`Emulation.setDeviceMetricsOverride` (see `examples/oaxaca-trip/record.ts`)
rather than over-cropping the wide one.

### Voice capture

The composer's dictation (mic button, waveform, live transcript, "Send
dictated message") runs in the simulator once a script is set:
`__dittoSimulator.setDictationScript({ text, words, audioURL })`
(`src/simulator/simulatorDictation.ts`). `audioURL` plays into the microphone,
so the waveform follows the real voice; `words` (ms from the mic opening)
time the live transcript, and `dictationWordsFromAlignment` builds them from
an ElevenLabs `*.align.json`. Voice the line with `tts`, pad it with a short
lead-in, and pass both. A scripted speaker also appears as a microphone, so
the button shows on machines without one.

## Worked examples

Each directory has `record.ts`, `video.json` and any local `site/` renders. Its
simulator fixtures stay behind its `?scenario=` or `?demo`, so the default
simulator is unchanged.

None of these manifests has a `tts`, `music` or `sfx` block yet, so they render
with the Kokoro voice, the original music bed and the `soft` effects palette.
Before re-recording one, pick its voice and score (see [Voice](#voice) and
[Music and sound](#music-and-sound)).

- `discord-byob`: bring your own Discord bot, from the inline setup card to
  `/ditto ask:` in a local Discord render.
- `import-skill`: import a SKILL.md from a GitHub render as a guide, then @ it
  in chat and Ditto follows it (`src/simulator/streams/guideInChat.ts`).
- `share-memory`: Maya shares her Personal Space with Sam, and Sam's Ditto
  answers from it only after he subscribes. Two browser contexts, profile
  chips (`?scenario=share-memory` and `share-memory-friend`,
  `src/simulator/scenarios/shareMemory.ts`).
- `workflow-asks`: workflows that stop and ask a question on the chat card or
  in a notification, then carry on (`?scenario=workflow-questions`,
  `src/simulator/scenarios/workflowQuestions.ts`).
- `memory-graph`: browse memories as a topic graph, open a source, delete an
  outdated memory and see the answer change (`?demo` persona,
  `src/simulator/demoMemoryPersona.ts`).
- `connect-google-workspace`: a new account that skipped setup connects
  Google Workspace from Settings, Connectors (every service starts ticked; one
  is unticked), consents once per service in a local Google render, then asks
  Ditto about the week (`?scenario=empty`, production onboarding flags, the
  `__dittoSimulator.connectComposioApps` control and the prompt-keyed reply in
  `src/simulator/streams/googleWorkspaceDemo.ts`). It has `tts`, `music` and
  `sfx` blocks; its score is `music/crisp-setup.strudel`.
- `oaxaca-trip`: one spoken sentence in Ditto Desktop becomes a travel page
  from a memory and the latest email, sent to a friend's Google Messages
  through the page-link and send approval cards, then the friend's phone
  (`?scenario=oaxaca-trip`, `src/simulator/scenarios/oaxacaTrip.ts`). Desktop
  through `launchDesktop`, scripted dictation, an iOS Simulator phone take of
  a local Google Messages render (`serve.ts`, `site/`), and a hand edit
  (`edit.py`) for X and YouTube.
- `launch-film`: the Oaxaca story as a 26-second launch film (`film.html`,
  see [references/launch-film.md](references/launch-film.md)).
- `chatgpt-export`: "What color is this wall?", a 32-second launch film on the
  `chatgpt-import` scenario. It reads a made-up export ZIP through the real
  import card and uses the website palette and Ditto Display 3.1.
- `mac-launcher`: the Ditto Launcher as one continuous 30-second take. A
  keyboard lights up as it is typed, under the real launcher panel
  (`desktop/launcher/preload.ts`, run by `record.ts` with made-up apps and
  agents). `stage.js` draws on `film:seek`. Its Suno track is not in the repo:
  put one at `music/track.wav` before you build.
- `workflows-as-code`: a workflow in a repo as TOML and TypeScript, checked
  with tsc and applied with the CLI, then run and updated in the app. App-window
  frames; the recorder applies it with `__dittoSimulator.applyWorkflow`
  (`src/simulator/workflowApply.ts`).

## Write a new video

1. **Story first.** Plan 6–9 scenes, about 60–90 s total, one beat per scene:
   ask Ditto → do the thing → the payoff in the other app. Open on a plain
   request in Ditto's composer, like "Hey, I want to …", and end on the result
   happening for other people.
2. **Copy the closest example**: `cp -r examples/discord-byob examples/<slug>`.
3. **`video.json`**: `vo` holds one line per scene, plus an outro line. Pick a
   voice for this video (see [Voice](#voice)) rather than reusing the last
   video's. Lines are spoken as written, so spell out
   symbols ("slash ditto"). Where the written form should differ, add a
   `captions` entry (key → text) for that line, such as `/ditto`. Keep the
   words the same, because cue timing follows the spoken line. `chrome` holds the tab sets and URLs. Each entry in
   `scenes` gives a scene's chrome variant, or `[{match, variant}]` rules matched
   against the scene's `url` events.
4. **`record.ts`**: one `Scene` per beat. `s.click(locator)`, `s.type(text)`,
   `s.hold(ms)` and `s.ev(cue)` cover most of it. Cues become sound:
   `click`/`key` (automatic), `paste`, `send` (whoosh), `success`/`card`
   (chime), `answer`/`message` (pop). Use `url` for an address-bar change in
   the middle of a scene. Hard cuts between scenes read as tab switches. Any
   other name, such as `s.ev("drop")` or `s.ev("pause")`, is silent. Use these
   as markers for music cues.
5. **Run** `packages/video-engine/make.sh examples/<slug>`. Check the timing with
   `build/timeline.json` and a contact sheet:
   `ffmpeg -ss <t> -i out.mp4 -frames:v 1 t.jpg` at several points, combined
   with `xstack`. If a voice line runs longer than its action, build.py holds
   the scene's last frame. Better: add a `hold()` so the action fills the line.
6. **Review**: read the frames for overlapping UI (toasts, pills, the Ditto
   face over text), wrong names and leftover simulator copy. Listen once, with
   attention to music level under the voice, cue timing and repetitive sounds.
   Add `--stems` to write `build/stems/{voice,music,sfx}.wav` and print the
   voice-over-music margin while the voice speaks (percentiles in dB, also in
   `build/stems/report.json`). With `music.voiceEq` on, the report also shows
   each band's dip while the voice speaks and the median margin it added.
   `--phone` (implies `--stems`) adds the same margins measured through a
   phone-speaker simulation. Bass disappears on a phone, so a low phone `p10`
   means the music's mids or presence band compete with the voice. A low `p10` means the music competes with the
   voice: lower `gainDb` or deepen `duckDb`. The master is -16 LUFS integrated and at most
   -1 dBTP, as 48 kHz AAC. Read the `.srt`: wording, wraps, and
   cue starts against `build/timeline.json`.

## Voice

Add a `tts` block. Without one, `tts.py` uses Kokoro with the manifest's `voice`
(default `af_heart`) and `voiceSpeed`, as old manifests do.

```json
"tts": {
  "provider": "elevenlabs",
  "voiceId": "WQP7cQUF5aAS6Axh5yaa",
  "model": "eleven_multilingual_v2",
  "stability": 0.5, "similarity": 0.75, "style": 0.0, "speed": 1.0,
  "fallback": "kokoro", "kokoroVoice": "af_heart", "kokoroSpeed": 1.0,
  "lines": {"s7_discord": {"speed": 1.08, "kokoroSpeed": 1.1}}
}
```

- `provider` is `elevenlabs` (the default inside a `tts` block), `ditto`,
  `kokoro`, or `auto`. `auto` uses ElevenLabs when a key is present and Kokoro
  otherwise. `ditto` goes through the Ditto API with the signed-in user's
  token in `DITTO_TOKEN` (and `DITTO_API_BASE`), so no ElevenLabs key is
  needed locally; it takes the same settings and caches the same way (see the
  package README).
- With no key, or if ElevenLabs fails (bad key, out of credits, unknown voice),
  `tts.py` prints the reason. It then switches every line to Kokoro only when
  `"fallback": "kokoro"` is set *and* no line has a cached ElevenLabs take;
  otherwise it exits 2. A cut never mixes two voices, and a fallback never
  replaces cached takes. Without a key, a complete cache is simply reused.
  Leave the fallback out of a manifest you are about to publish.
- `--cache-only` never calls a provider and never writes the cache. Every
  line must already have a cached ElevenLabs take for its current settings,
  and no key is needed. Otherwise it lists the misses, exits 2, and writes
  nothing. Use it to rebuild a cut on a machine without the key.
- `model`: `eleven_multilingual_v2` is the default. ElevenLabs documents it as
  the stable long-form narration model, and it returns character timestamps.
  `eleven_v4` is their newest and most expressive model. Try it with
  `"model": "eleven_v4"` and compare the result before using it.
- Optional `outputFormat` (default `mp3_44100_128`, available on every plan),
  `seed`, `speakerBoost`, `languageCode` and `textNormalization` pass straight
  through to the API.
- `speed` is ElevenLabs' delivery speed. `kokoroSpeed` (or the top-level
  `voiceSpeed` in old manifests) is Kokoro's, used when Kokoro speaks.
- `lines.<key>` overrides any setting for one line. Use it to speed up a line
  that runs past its scene's action, which would otherwise lengthen the scene
  and make `--audio-only` refuse the old picture.
- Audio is cached in `<work>/audio/tts-cache/` by a hash of text, voice, model
  and settings, so a rerun bills only lines that changed. Use `--no-cache` to
  force fresh takes.
- ElevenLabs also returns per-character timing (`<key>.align.json`).
  `captions.py` uses it to start each cue on its first word.

Voices to start from. These are ElevenLabs Infinity voices, which stay
available long term; ElevenLabs retires its old Default voices on 2026-12-31:

| Voice | `voiceId` | Use for |
|---|---|---|
| Elara: Crisp Pro Narrator | `WQP7cQUF5aAS6Axh5yaa` | the default; clear, polished product walkthroughs |
| Caleb: Trusted Guide | `AaOhDHYJ1XLZk74lXhdE` | calm, warm male how-to narration |
| Jade: Upbeat and Natural | `g7LVvkPWALzPxOQbF6OE` | short, energetic social clips |

Browse the Voice Library for more, and vary voices across a series. If the API
returns 404 for a voice, add it to My Voices in the library first.

## Music and sound

Score every video for its own mood: a calm explainer, a punchy launch clip
and a playful feature tour shouldn't share a track. The synthesized bed is only
a fallback. Render a track per video (see the next section) and point `music`
at it. Give the sound effects a palette or kit that suits the product surface.

### Music

```json
"music": {
  "file": "music/track.wav", "gainDb": -12, "duckDb": -10,
  "fadeIn": 1.5, "fadeOut": 3, "offset": 0,
  "loop": true, "loopBars": {"bpm": 86, "beatsPerBar": 4},
  "cues": [
    {"at": "s3_paste", "gainDb": -6},
    {"at": 12.5, "gainDb": -40, "ramp": 0.3},
    {"scene": "s4", "event": "pause", "gainDb": -40},
    {"scene": "s7", "event": "message", "nth": 0, "offset": -0.2, "gainDb": 0, "ramp": 1}
  ]
}
```

- `file`: WAV, FLAC or anything ffmpeg reads, mono or stereo. A relative path
  is resolved against the manifest's directory first, then the work dir.
  Don't commit large renders; keep them in the work dir.
- `stems` instead of `file`: the song's stems, mixed on the music bus, e.g.
  `{"drums": "music/track.orbit1.wav", "keys": {"file": "music/track.orbit2.wav", "gainDb": -2, "cues": [{"at": "s4", "gainDb": -60}], "voiceEq": true}}`.
  The stems share the bus's `offset`, `alignBar`, `loop` and fades, so they
  stay in sync. A shorter stem is padded with silence. They are normalized
  together, from their sum, which keeps the render's balance. Each stem then
  gets its own `gainDb`, `cues` and `voiceEq`, and the bus's `gainDb`, duck,
  `cues` and `voiceEq` apply on top. That makes "drums out, keys stay" one cue.
- Level: the track is normalized to -14 dB (a weighted RMS, roughly a streaming
  master), then `gainDb` is applied (default -12). The voice sits near -21.5
  dB, so -12 puts the music about 5 dB under the voice and -18 about 11 dB
  under. The final mix is still loudness-normalized to -16 LUFS.
- `duckDb`: how far the music dips while the voice speaks (default -10). It
  uses a sidechain-style envelope with a 60 ms lookahead, 80 ms attack and
  450 ms release, holding through gaps between words.
- `voiceEq`: a narrator-keyed dynamic EQ on top of the duck. It is off by
  default. `true` dips 200 Hz (chest) and 3 kHz (consonants) by 3 dB while
  the voice speaks, with Q 1. To set it yourself, use
  `{"bands": [{"f": 200, "q": 1, "gainDb": -3}, {"f": 3000, "q": 1, "gainDb": -3}], "attack": 0.08, "release": 0.45}`.
  It follows the duck's voice envelope, and its attack and release default to
  the duck's. Reach for it when listeners say the music muddies or masks the
  voice but a deeper duck makes the bed pump.
- `alignBar: {"bpm": 102, "beatsPerBar": 4, "bar": 24, "at": "s5_answer"}`
  computes `offset` so that bar 24 (bar 1 is the track's first sample) lands
  on a scene start, on seconds, or on an event (`"at": {"scene": "s5",
  "event": "drop"}`). Use it to put a drop or a change on the payoff. A
  negative result starts the track after the video starts. Don't also set
  `offset`.
- `offset` skips into the track. A track longer than the video is faded out
  over `fadeOut` ending at the last frame. A shorter one plays once and fades
  where it ends, unless `loop` is set. With `loopBars`, the loop cuts on a
  whole bar and crossfades over one beat, so the downbeats stay on the grid.
  `loopCrossfade` sets the crossfade in seconds.
- `cues` automate the music level, in dB relative to `gainDb`. Each cue ramps
  linearly in dB from the current level to its `gainDb` over `ramp` seconds
  (default 0.5), then holds. `at` is a scene name (its start), absolute
  seconds in the final video (logo intro included), or `"end"`. Alternatively
  give `scene` and `event` (with optional `nth` and `data`) to cue on a
  recorded event, such as a silent `s.ev("drop")` marker. `offset` shifts any
  cue. Use cues to drop out for a reveal and to swell into the payoff.
- `{"synth": "default"}`, or no `music` block, is the original
  Fmaj7–Am7–Dm9–Cmaj9 bed. It reads the top-level `bpm` and `musicGain`, and
  cues apply to it too.

### Mix and master

- The bus: a music file, an sfx palette or kit, or `"mix": {"limiter": true}`
  sums voice, music and sfx at their set levels. It then catches peaks with a
  look-ahead limiter (`mix.ceilingDb`, default -1). Old manifests keep the
  original peak-scaled soft clip, which let one loud transient lower the whole
  mix, so they rebuild sample-identically. `"mix": {"limiter": false}` forces
  the old behavior.
- The master, for every video: linear gain to -16 LUFS integrated, then a true
  peak limiter, then 48 kHz AAC. build.py decodes the AAC and tightens the
  ceiling until its true peak is at most -1 dBTP. There's no dynamic
  compression.

### Sound effects

```json
"sfx": {"palette": "wood", "kit": "sfx/", "gainDb": -4, "seed": 3,
        "normalize": "per-type", "intro": {"notes": ["D5", "A5"]},
        "types": {"tab": {"gainDb": -6}, "key": {"jitter": {"pitch": 40}}, "react": {"enabled": false}}}
```

- `palette`: built-in synthesized sounds. `glass` is bright and bell-like,
  `wood` is marimba and knocks, `analog` is synth blips, and `soft` (the
  default) is muffled and gentle. Every hit is newly generated with its own
  pitch, decay and noise, so no two keystrokes match.
- `kit`: a folder of samples named `<type>_<anything>.wav`. The types are
  `click`, `key`, `paste`, `send`, `whoosh`, `tab`, `success`, `chime`, `card`,
  `answer`, `message`, `react`, `pop` and `intro`. Give several variants per
  type, especially `key`. Events fall back from a specific type to a general
  one (`success` to `chime`; `card` to `success`, then `chime`; `send` and
  `tab` to `whoosh`; `answer`, `message` and `react` to `pop`), and from there
  to the palette. A missing `paste` becomes two quick keys.
- `normalize`: `per-type` (default) scales each type so its loudest variant
  peaks at 1, keeping the variants' own dynamics. `per-file` first brings
  every variant to the same short-term loudness. Use it for kits recorded at
  uneven levels.
- `types.<event>`: `gainDb`, `enabled: false` and `jitter` for one event type
  (`click`, `key`, `paste`, `send`, `success`, `card`, `answer`, `message`,
  `react`, `tab`). To thin dense bursts, such as fast typing, use
  `every: N` (play the 1st, N+1th, … event) and `maxRate` (at most that many
  per second). Skipped events draw nothing from the seed.
- `intro`: the sound under the logo intro. Absent or `true` gives the default
  shimmer and C5+G5 bells. `false` gives none. `"kit"` uses the kit's
  `intro_*.wav`, with its loudest moment on the logo landing.
  `{"notes": ["D5", "A5"], "shimmer": true, "gainDb": 0}` rings bells in the
  score's key.
- Variants are picked at random from a seed, never the same one twice in a
  row (`"pick": "roundrobin"` cycles them in order instead). Each hit gets
  small pitch, gain and timing jitter (keys ±70 cents, ±3 dB, ±8 ms). Pitched
  sounds (chimes, success, card, pops) get no pitch jitter, so they stay in
  tune with the score. Override everything with `"jitter": {"pitch": 40,
  "gainDb": 2, "timeMs": 5}`, or one type with `types.<event>.jitter`. The seed
  defaults to a hash of the slug, so a rebuild sounds the same and two videos
  sound different.
- No `sfx` block, or `{"palette": "classic"}` without a kit, is the original
  sound set, unchanged. `gainDb` works with every option.

### Composing the score with OmniSynth

[OmniSynth](https://github.com/omniaura/omnisynth)'s `omnisynth` CLI writes,
checks and renders Strudel tracks to WAV. Run it from a checkout (`bun install`
once, then `bun cli/omnisynth.mjs <command>`, or `npm link` for an `omnisynth`
bin). Its `docs/CLI.md` is the reference, including a Strudel genre cookbook.

1. **Pick one genre and mood per video**, from what the demo is about.
   Examples: unhurried lofi for memory and recall, bright 7/8 fusion for
   workflows as code, warm boom bap for a social or Discord feature. Never
   reuse a bed: check the earlier videos' `music/*.strudel` and go elsewhere.
2. **Cut first.** Do a full build (the synth bed is fine as a placeholder) and
   take the length `L` of the cut from `ffprobe out/<output>.mp4`. Render the
   track at least 15 s longer than `L`. The extra room lets you move `offset`
   and lets `fadeOut` land on music rather than silence.
3. **Compose, check, render, analyze:**

   ```sh
   omnisynth compose "<genre>, <mood>, bed under narration for a demo of <feature>" \
     --bpm 86 --key "D dorian" --seconds $((L + 15)) --taste \
     --out examples/<slug>/music/<name>.strudel
   omnisynth check examples/<slug>/music/<name>.strudel        # every edit; under 1 s
   omnisynth render examples/<slug>/music/<name>.strudel --out <work>/music/track.wav \
     --seconds $((L + 15)) --tail 2 --fade-out 3 --normalize -14
   omnisynth analyze <work>/music/track.wav                    # LUFS, BPM, energy over time
   ```

   `--taste` folds the requester's music taste, taken from their Ditto memories
   through `heyditto` (log in with `heyditto login`), into the brief. Use it
   when the video is for a particular person. `compose` spends Ditto Router
   credits. Edit the `.strudel` by hand freely and re-`check` after each edit.
   Then set `music.file` to `music/track.wav` and `loopBars.bpm` to the track's
   tempo, and run `build.py --audio-only`. To cue layers separately, render
   with `--stems` (one WAV per Strudel orbit, e.g. drums on `.orbit(1)` and
   keys on `.orbit(2)`) and list them under `music.stems`.
4. **Score the story with cues.** Write `music.cues` as the narrative: the beat
   drops out (`gainDb: -40`) when a workflow pauses to ask the user, and comes
   back on the user's answer, cued on a recorded event. It swells into the
   payoff and settles under the outro line. In Strudel, `arrange()` and
   `.mask()` give sections that fit the scene lengths in timeline.json.
5. **A matching SFX kit.** Render short one-shots in the track's key, using the
   track's instruments: a Rhodes or vibraphone `chime` on a chord tone, a
   muted `key` tick, a soft `pop`, a filtered-noise `whoosh`. Render each
   variant separately into `<work>/sfx/<type>_NN.wav`, changing the note or
   `--seed`, and point `sfx.kit` at `sfx/`:

   ```sh
   for n in d5 f5 a5 c6; do sed "s/NOTE/$n/" examples/<slug>/music/sfx/chime.strudel > /tmp/chime.strudel
     omnisynth render /tmp/chime.strudel --out <work>/sfx/chime_$n.wav --seconds 0.9 --tail 0.5; done
   ```

**Commit the source, never the audio:** `examples/<slug>/music/<name>.strudel`
(plus `music/sfx/*.strudel` templates). Renders are deterministic for the
same source, seed and cached samples, so the WAVs can always be rebuilt in the
work dir. If the track uses a sample bank, note its license from
`omnisynth sounds --type banks` in the handoff.

### Checking the audio

Run the tests after changing any script:

```sh
bun run --cwd packages/video-engine test       # Python stages
bun run --cwd packages/video-engine test:cli   # the CLI
```

They cover TTS cache keys and key hygiene, cue math, loops and fades, bar
alignment, sfx selection, jitter, types and intro, the bus limiter and master,
a decoded 48 kHz AAC at most -1 dBTP, stems, captions alignment, `--audio-only`
guards, and an exact match with the original mix when the new blocks are
absent.

## Delivery

- Upload **both** files to the same Drive folder: the MP4 (Drive `stage_file`
  → PUT → `resumable_upload`) and the `.srt` (`stage_file` → PUT →
  `upload_file`, MIME type `application/x-subrip`). Files uploaded through the
  Ditto Drive connector belong to the requester's account, so no extra share
  is needed. Hand back both links.
- An `.srt` matches only the cut it was built with. To caption an older cut,
  run `uv run -q --python 3.12 --with numpy --with soundfile python -I
  packages/video-engine/python/captions.py <video.json> <work-dir> <out.srt>`. It needs that
  cut's `build/timeline.json` and `audio/vo/`.
- Include the video title and any supplied platform copy or requested copy
  options in the handoff. Base draft copy on the reviewed cut and verified
  feature behavior. Identify any pending public-use review, including a brand
  check for renders that use a third party's look.
- Use [`publish-demo-video`](../publish-demo-video/SKILL.md) when the user asks
  to publish. Pass the matching MP4 and SRT links, the requested destinations,
  and any selected post copy to that skill.
- Commit reusable pieces: simulator fixtures, the example directory and
  improvements to the engine in `packages/video-engine/`. Never commit the MP4, the logo clips, music
  renders or anything holding a key.
