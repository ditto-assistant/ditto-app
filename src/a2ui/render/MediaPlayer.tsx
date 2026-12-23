/**
 * MediaPlayer: audio/video for generated UI, driven by a file the user owns.
 *
 * The model supplies a `fileId`, never a URL — see `runtime/fileRefs.ts` for
 * why. An id the viewer cannot access renders an inert "unavailable" card, so
 * a hallucinated id degrades instead of reaching the network.
 *
 * Deliberate behaviours:
 *   - NEVER autoplays. Playback is always user-initiated.
 *   - `preload="none"`: nothing is fetched until the user hits play, so a card
 *     merely appearing in the transcript costs no bandwidth and leaks nothing.
 *   - The scrubber is a real `<input type=range>`, so arrow keys, Home/End and
 *     screen readers work without reimplementing any of it.
 */

import { createMemo, createSignal, For, Show } from "solid-js"
import { formatTime, useFileRefs } from "../runtime/fileRefs"

export interface TranscriptCue {
  timeMs: number
  text: string
}

export interface MediaPlayerProps {
  fileId: string
  title?: string
  /** Explicit override; otherwise inferred from the resolved file's MIME. */
  kind?: "audio" | "video"
  transcript?: TranscriptCue[]
}

export default function MediaPlayer(props: MediaPlayerProps) {
  const files = useFileRefs()
  // A file with no playable URL (e.g. a text artifact) is unavailable HERE
  // even though it is still a valid reference elsewhere.
  const file = createMemo(() => {
    const resolved = files.resolve(props.fileId)
    return resolved?.url ? resolved : undefined
  })

  const kind = createMemo<"audio" | "video">(() => {
    if (props.kind) return props.kind
    return file()?.mime.startsWith("video/") ? "video" : "audio"
  })

  const [playing, setPlaying] = createSignal(false)
  const [current, setCurrent] = createSignal(0)
  // `preload="none"` means metadata never loads until the user presses play,
  // so the element's own duration is 0 up to that point. The host-supplied
  // durationMs fills the gap; without it the transport claimed a 0:00 track
  // with a dead-looking scrubber.
  const [loadedDuration, setLoadedDuration] = createSignal(0)
  const duration = createMemo(() => {
    const loaded = loadedDuration()
    if (loaded > 0) return loaded
    const known = file()?.durationMs
    return known && known > 0 ? known / 1000 : 0
  })
  /** False until a duration is known from EITHER source. */
  const hasDuration = createMemo(() => duration() > 0)
  const [muted, setMuted] = createSignal(false)
  const [failed, setFailed] = createSignal(false)

  let media: HTMLMediaElement | undefined

  const toggle = () => {
    if (!media) return
    if (media.paused) void media.play()
    else media.pause()
  }

  const seekTo = (seconds: number) => {
    if (!media || !Number.isFinite(seconds)) return
    media.currentTime = Math.max(0, Math.min(seconds, duration() || seconds))
  }

  const cues = createMemo(() => props.transcript ?? [])

  /** Index of the cue covering the playhead, or -1. */
  const activeCue = createMemo(() => {
    const list = cues()
    const nowMs = current() * 1000
    let index = -1
    for (let i = 0; i < list.length; i += 1) {
      if (list[i].timeMs <= nowMs) index = i
      else break
    }
    return index
  })

  const attach = (element: HTMLMediaElement) => {
    media = element
    element.addEventListener("play", () => setPlaying(true))
    element.addEventListener("pause", () => setPlaying(false))
    element.addEventListener("ended", () => setPlaying(false))
    element.addEventListener("error", () => setFailed(true))
    element.addEventListener("timeupdate", () =>
      setCurrent(element.currentTime)
    )
    element.addEventListener("loadedmetadata", () =>
      setLoadedDuration(
        Number.isFinite(element.duration) ? element.duration : 0
      )
    )
  }

  const label = () => props.title || file()?.name || "Media"

  return (
    <Show
      when={failed() ? undefined : file()}
      fallback={
        <div
          class="dt-media dt-media-missing"
          role="group"
          aria-label={label()}
        >
          <span class="dt-media-missing-title">{label()}</span>
          <span class="dt-caption">
            {failed()
              ? "This media could not be played."
              : "This file is unavailable."}
          </span>
        </div>
      }
    >
      {(resolved) => (
        <figure class="dt-media" data-kind={kind()}>
          <Show
            when={kind() === "video"}
            fallback={
              <audio
                ref={(el) => attach(el)}
                src={resolved().url}
                preload="none"
                class="dt-media-el"
              />
            }
          >
            <video
              ref={(el) => attach(el)}
              src={resolved().url}
              poster={resolved().posterUrl}
              preload="none"
              playsinline
              class="dt-media-el dt-media-video"
            />
          </Show>

          <figcaption class="dt-media-bar">
            <button
              type="button"
              class="dt-media-play"
              onClick={toggle}
              aria-label={playing() ? `Pause ${label()}` : `Play ${label()}`}
            >
              <span aria-hidden="true">{playing() ? "❙❙" : "▶"}</span>
            </button>

            <div class="dt-media-meta">
              <span class="dt-media-title">{label()}</span>
              <input
                class="dt-media-scrub"
                type="range"
                min="0"
                max={hasDuration() ? duration() : 1}
                step="0.01"
                value={current()}
                disabled={!hasDuration()}
                onInput={(e) => seekTo(e.currentTarget.valueAsNumber)}
                aria-label={`Seek ${label()}`}
                aria-valuetext={
                  hasDuration()
                    ? `${formatTime(current())} of ${formatTime(duration())}`
                    : `${formatTime(current())}, total length unknown until playback starts`
                }
              />
            </div>

            <span class="dt-media-time dt-caption">
              {formatTime(current())} /{" "}
              {hasDuration() ? formatTime(duration()) : "—:—"}
            </span>

            <button
              type="button"
              class="dt-media-mute"
              aria-pressed={muted() ? "true" : "false"}
              aria-label={muted() ? "Unmute" : "Mute"}
              onClick={() => {
                if (!media) return
                media.muted = !media.muted
                setMuted(media.muted)
              }}
            >
              <span aria-hidden="true">{muted() ? "🔇" : "🔊"}</span>
            </button>
          </figcaption>

          <Show when={cues().length > 0}>
            <ol
              class="dt-media-transcript"
              aria-label={`Transcript of ${label()}`}
            >
              <For each={cues()}>
                {(cue, index) => (
                  <li>
                    <button
                      type="button"
                      class="dt-media-cue"
                      data-active={index() === activeCue() ? "" : undefined}
                      aria-current={
                        index() === activeCue() ? "true" : undefined
                      }
                      onClick={() => {
                        seekTo(cue.timeMs / 1000)
                        if (media?.paused) void media.play()
                      }}
                    >
                      <span class="dt-media-cue-time dt-caption">
                        {formatTime(cue.timeMs / 1000)}
                      </span>
                      <span class="dt-media-cue-text">{cue.text}</span>
                    </button>
                  </li>
                )}
              </For>
            </ol>
          </Show>
        </figure>
      )}
    </Show>
  )
}
