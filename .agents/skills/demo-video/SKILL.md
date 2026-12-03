---
name: demo-video
description: Make a polished, narrated 1080p product demo video of a Ditto feature from the real app running in the simulator, with realistic renders of any third-party site (Discord, Slack, Google, etc.), a browser-window frame, a local voiceover, a music bed, UI sound effects, the Ditto logo intro/outro, and an SRT caption file every time. Use when asked for a demo video, feature video, launch clip, walkthrough recording, social video, or "show off <feature>" with sound.
---

# Demo video

One pipeline, many videos. The worked example `examples/discord-byob/` made the
"Bring your own Discord bot" video end to end (86 s, about 10 MB). Copy it for
each new video.

```
record.ts (Playwright)  ──► <work>/rec/<scene>/frames + events.json
video.json (manifest)   ──► tts.py ──► <work>/audio/vo/*.wav
                        ──► render-chrome.ts ──► <work>/chrome/*.png
                        ──► build.py ──► <work>/out/<output>.mp4 + <output>.srt
```

**Every video ships with an SRT caption file.** Upload it with the post on X;
captioned video does better there. build.py writes `<output>.srt` beside the
MP4 and also embeds the same captions as a soft subtitle track. Captions come
from the voiceover lines, timed to the cut: cue boundaries snap to real pauses
in the voice audio, with at most two lines of 42 characters per cue. Never
deliver a video without its `.srt`.

`scripts/make.sh <example-dir>` runs all four steps. The work dir defaults to
`.tmp/demo-video/<slug>/`, which is gitignored.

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
- Keep one Ditto page open for the whole recording. Simulator state lives in
  the page.
- Capture is 1600×900 CSS px. Headless screencast ignores device scale, so
  don't raise it. Compose for that size.

## Write a new video

1. **Story first.** Plan 6–9 scenes, about 60–90 s total, one beat per scene:
   ask Ditto → do the thing → the payoff in the other app. Open on a plain
   request in Ditto's composer, like "Hey, I want to …", and end on the result
   happening for other people.
2. **Copy the example**: `cp -r examples/discord-byob examples/<slug>`.
3. **`video.json`**: `vo` holds one line per scene, plus an outro line. The
   voice is `af_heart`; others are listed in Kokoro's `voices-v1.0.bin`, such
   as `am_michael` and `bf_emma`. Lines are spoken as written, so spell out
   symbols ("slash ditto"). Where the written form should differ, add a
   `captions` entry (key → text) for that line, such as `/ditto`. Keep the
   words the same, because cue timing follows the spoken line. `chrome` holds the tab sets and URLs. Each entry in
   `scenes` gives a scene's chrome variant, or `[{match, variant}]` rules matched
   against the scene's `url` events.
4. **`record.ts`**: one `Scene` per beat. `s.click(locator)`, `s.type(text)`,
   `s.hold(ms)` and `s.ev(cue)` cover most of it. Cues become sound:
   `click`/`key` (automatic), `paste`, `send` (whoosh), `success`/`card`
   (chime), `answer`/`message` (pop). Use `url` for an address-bar change in
   the middle of a scene. Hard cuts between scenes read as tab switches.
5. **Run** `scripts/make.sh examples/<slug>`. Check the timing with
   `build/timeline.json` and a contact sheet:
   `ffmpeg -ss <t> -i out.mp4 -frames:v 1 t.jpg` at several points, combined
   with `xstack`. If a voice line runs longer than its action, build.py holds
   the scene's last frame. Better: add a `hold()` so the action fills the line.
6. **Review**: read the frames for overlapping UI (toasts, pills, the Ditto
   face over text), wrong names and leftover simulator copy. Listen once.
   Loudness is normalized to -16 LUFS. Read the `.srt`: wording, wraps, and
   cue starts against `build/timeline.json`.

## Delivery

- Upload **both** files to the same Drive folder: the MP4 (Drive `stage_file`
  → PUT → `resumable_upload`) and the `.srt` (`stage_file` → PUT →
  `upload_file`, MIME type `application/x-subrip`). Files uploaded through the
  Ditto Drive connector belong to the requester's account, so no extra share
  is needed. Hand back both links.
- An `.srt` matches only the cut it was built with. To caption an older cut,
  run `scripts/captions.py <video.json> <work-dir> <out.srt>`. It needs that
  cut's `build/timeline.json` and `audio/vo/`.
- For the post text, delegate to another model with a precise brief: the feature,
  the beat-by-beat script, and "no invented features or availability claims".
  Give it the contact sheet.
- Before posting publicly, get the marketing copy approved. Renders that use a
  third party's look, such as Discord's, need a brand check before public use.
- Commit reusable pieces: simulator fixtures, the example directory and
  improvements to these scripts. Never commit the MP4 or the logo clips.
