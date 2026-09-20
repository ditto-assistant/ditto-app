# Record the Live Mode talking animation

This opt-in scenario uses the actual Live Mode overlay, transcript renderer,
PCM playback queue, amplitude meter, and Paper Ditto face. Its prerecorded
synthetic speech is a scripted demo, not a live model response. It does not
request microphone access or connect to the realtime backend.

```sh
bun install --frozen-lockfile
bun run build:simulator
bun run simulator/server.ts
# In a second terminal:
bun run serve --host 127.0.0.1 --port 4318 --strictPort
```

Open `http://127.0.0.1:4318/?scenario=live-mode-talking&snapshotTheme=dark`.
On mobile, open Main Ditto, then **Add context or action → Live mode**.
The scenario appears in the scenario panel as **Live Mode · talking demo**;
use the URL above when opening it so the voice gate and microphone bypass
are explicitly enabled. End the call and reopen it to replay. The scenario
uses real time; changing virtual-clock speed does not resample the audio.
Other simulator scenarios retain their existing voice gate.

With Playwright Chromium, FFmpeg and FFprobe installed:

```sh
bun scripts/tests/record-live-mode-demo.ts
```

Output: `.tmp/live-mode-demo/Ditto-Live-Mode-Portrait.mp4` (1080 × 1920,
H.264 + AAC), a speaking screenshot, and a JSON validation report. The capture
uses a 432 × 768 CSS-pixel mobile viewport. `SIMULATOR_URL` can change the local
server and `OUTPUT_DIR` can change the output directory. The recorder rejects
remote URLs, checks that no microphone access occurs, and requires observed
mouth movement and a return to listening before exporting.

Playwright records silent video. The recorder combines the same speech fixtures
with the video, aligned to the observed prompt and speaking transitions.
See the fixture README for voice provenance and audio format.
