# Launch film

A 20 to 60 second film for a feed. It is not a screen recording: each scene is
one big headline and one enlarged piece of the real app. `examples/launch-film`
is the worked example.

## The style

1. **One story, one cast.** The same person, request and result run through
   every scene: ask, understand, make, approve, arrive, brand. Each scene
   follows from the one before.
2. **The headline says what changes for the person**, in 2 to 6 words
   ("Nothing sends without you."), not the feature's name. About 120 px, bold.
3. **One card per scene, very large.** Never the full app window. Tilt it 1.5
   to 4 degrees and leave the stage empty around it.
4. **Something moves about every half second**, then holds long enough to read:
   headline lines, the card, its rows, the cursor. A slow push-in runs under it.
5. **Cuts land on the beat.** Scenes run 5 to 8 beats, about 3 to 4 s.
6. **Clicks cause cuts.** The cursor presses the real button and the next scene
   opens out of it (`data-in="iris"`). Vary the others: push, wipe, fade.
7. **Alternate light and dark.** No more than two similar stages in a row, and
   one scene in a colour from the story itself.
8. **Give approval its own scene** when the story sends, pays or publishes.
9. **The first frame already shows the headline and the card.** It is the
   thumbnail in a muted feed.
10. **End on HeyDitto and one action**, such as "Make a free account at
    heyditto.ai", for 3 to 4 s.

Study other companies' films for pacing, never for their copy, art or brand.

## Rules that still apply

- Cards are the real UI, lifted from the simulator. Do not redraw Ditto in
  HTML. Third-party screens are local renders with fictional people.
- Check production feature flags for everything shown.
- No generated photos. Use brand wavegrids, the product's own output, or
  footage we have the rights to.
- Keep headlines above 864 px so player captions do not cover them. `film`
  warns when they are not, or when anything runs off the frame.

## Make one

```sh
ve=packages/video-engine/bin/video-engine; ex=.agents/skills/demo-video/examples/<slug>
$ve record $ex --work <work>                    # lifts the UI into <work>/lifts
$ve tts $ex --work <work>
$ve film $ex --work <work> --stills 0,2.2,4.2   # look before rendering
$ve film $ex --work <work>                      # picture, about 45 s of work
$ve build $ex --work <work> --audio-only --stems --phone
$ve qa $ex --work <work>
```

1. **Music first.** Get the track, measure its tempo and first beat, and set
   `film.bpm` and `music.offset` (the first beat's time). Requested tempos are
   approximate: a track asked for at 104 measured 105.3. Omar makes tracks in
   Suno on his own Pro account; ask for an instrumental, keep the file in the
   work dir and never commit it. OmniSynth also works (see SKILL.md).
2. **Lift the UI** with `lift()` and `liftTyping()` from
   `packages/video-engine/src/lift.ts`. Name the rows and buttons you need as
   `parts`. For text people must read, set a phone-width viewport first: the
   real layout wraps tighter, so it can be shown two to three times larger.
   `cropWidth` drops the empty end of a wide row.
3. **Write `film.html`.** The attributes are listed at the top of
   `packages/video-engine/src/film/film.js`. Scene names and order must match
   `video.json`. Mount the brand kit at `/brand/`; `/work/`, `/engine/` and the
   project itself are always served.
4. **Voice:** one short line per scene that adds to the headline instead of
   reading it out. `film` refuses a line that runs past its scene, so add beats
   or cut words. The film must also make sense muted.
5. **Mix:** start at `gainDb: -11`, `duckDb: -9`, `voiceEq: true`. In the
   `--phone` report, aim for a `p50` of at least 10 dB.
6. **Review** stills at the middle of every scene and every transition, then
   the whole cut at 390 px wide. If a card's text cannot be read there, crop or
   re-lift it. Then have a person listen to it.

## Optional 3D hero-card plate on Apple Silicon macOS (Narrow Hybrid)

For one signature hero beat (e.g., a 3–5 s feature reveal), an Apple Silicon Mac
with a local [Bloodshot](https://github.com/anomalyco/bloodshot) checkout
(`BLOODSHOT_DIR` or `--bloodshot-dir`) can render a silent path-traced 3D
beveled-card clip from any lifted PNG and drop it directly into `film.html`:

```sh
# 1. Preview a single still at t=1.5s first
$ve hero3d --image <work>/lifts/reply.png --out <work>/plates/hero-still.png \
  --duration 4.0 --yaw -14 --pitch 4 --card-x 0.9 --accent "#22c55e" \
  --bg wavegrid --backdrop public/assets/brand-kit/wavegrids/ditto-wavegrid-signal-dark.png \
  --still 1.5

# 2. Render the silent 1080p30 MP4 plate (MetalRT + OIDN)
$ve hero3d --image <work>/lifts/reply.png --out <work>/plates/hero.mp4 \
  --duration 4.0 --fps 30 --yaw -14 --pitch 4 --card-x 0.9 --accent "#22c55e" \
  --bg wavegrid --backdrop public/assets/brand-kit/wavegrids/ditto-wavegrid-signal-dark.png
```

Then embed the rendered plate in `film.html` using `<video data-plate>`:

```html
<section data-scene="hero" data-beats="8" data-in="iris" data-drift="1" data-ditto-theme="signal" data-ditto-mode="dark">
  <video data-plate src="/work/plates/hero.mp4"></video>
  <h1 style="left: 92px; top: 300px">One prompt.<br />Live watch.</h1>
</section>
```

`video-engine film` steps `<video data-plate>` deterministically frame-by-frame
via `currentTime` (optional `data-at`, `data-offset`, `data-rate`, `data-loop`)
so motion stays locked to the beat grid with zero frame drift, while keeping
Linux CI and non-Mac workflows completely unaffected.
