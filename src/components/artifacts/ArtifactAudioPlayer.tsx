import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import {
  AlertCircle,
  Download,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
} from "lucide-solid"
import { mintAgentArtifactStreamToken } from "@/api/agentArtifacts"
import AudioPlaybackWaveform from "@/components/AudioPlaybackWaveform"
import { Button } from "@/components/ui/button"
import { getAPIBaseURL } from "@/firebaseConfig"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import { hasErrorStatus } from "@/types/errors"

export const AUDIO_PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const
const TOKEN_REFRESH_LEAD_MS = 30_000
const SKIP_SECONDS = 15

export function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00"
  const total = Math.floor(seconds)
  const hrs = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const paddedSecs = String(secs).padStart(2, "0")
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${paddedSecs}`
  }
  return `${mins}:${paddedSecs}`
}

function resolveStreamURL(rawURL: string): string {
  const trimmed = rawURL.trim()
  if (!trimmed) return ""
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  const base = getAPIBaseURL().replace(/\/+$/, "")
  return trimmed.startsWith("/") ? `${base}${trimmed}` : `${base}/${trimmed}`
}

export interface ArtifactAudioPlayerProps {
  agentId: string
  artifactId: string
  kg?: string
  /** Set to false while a caller's active graph scope is still resolving so we do not mint a token in Main prematurely. Defaults to true. */
  kgReady?: boolean
  filename: string
  contentType?: string
  /** Optional client-side hint; download visibility is governed by the backend's authoritative canDownload verdict. */
  canDownload?: boolean
  /** Notified whenever the authoritative server canDownload verdict resolves or resets. */
  onCanDownloadChange?: (canDownload: boolean | null) => void
  downloading?: boolean
  onDownload?: () => void
  class?: string
  /** Secondary line under the filename (defaults to "Streamed audio"). */
  subtitle?: string
  /** Resume position applied once when this artifact's metadata loads. */
  startAtSeconds?: number
  /** Imperative seek target (increment `seq` to seek to `seconds`). */
  seekRequest?: { seconds: number; seq: number } | null
  /** Playback position updates (timeupdate, pause, seek). */
  onProgress?: (positionSeconds: number, durationSeconds: number) => void
  /** Fired when playback reaches the end. */
  onEnded?: (durationSeconds: number) => void
}

/**
 * Inline streamed audio player for the artifact browser (mp3, m4a, wav, ogg, ...).
 *
 * Audio bytes always flow through the backend HTTP 206 range proxy using a
 * short-lived signed token minted per viewer. The backend re-checks live Space
 * membership/ACL on every range request, so removing a member halts playback on
 * their next chunk without any 24h presigned URL window. Download controls are
 * rendered only for owners and admins.
 */
const ArtifactAudioPlayer: Component<ArtifactAudioPlayerProps> = (props) => {
  const t = useT()
  const [streamURL, setStreamURL] = createSignal("")
  const [expiresAtMs, setExpiresAtMs] = createSignal(0)
  const [serverCanDownload, setServerCanDownload] = createSignal(false)
  const [loadingToken, setLoadingToken] = createSignal(true)
  const [accessDenied, setAccessDenied] = createSignal(false)
  const [playbackError, setPlaybackError] = createSignal("")
  const [isPlaying, setIsPlaying] = createSignal(false)
  const [currentTime, setCurrentTime] = createSignal(0)
  const [duration, setDuration] = createSignal(0)
  const [playbackRate, setPlaybackRate] = createSignal<number>(1)
  const [scrubbing, setScrubbing] = createSignal(false)
  const [scrubPercent, setScrubPercent] = createSignal(0)

  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let audioRef!: HTMLAudioElement
  let requestSeq = 0
  let activeController: AbortController | null = null
  let refreshingForError = false
  let pendingRestore: { time: number; play: boolean; rate: number } | null =
    null
  // One-shot resume position for the current artifact (props.startAtSeconds).
  let initialSeek = 0
  let currentTarget = {
    agentId: "",
    artifactId: "",
    kg: "",
  }

  const canShowDownload = createMemo(
    () => serverCanDownload() && !!props.onDownload
  )

  const progressPercent = createMemo(() => {
    if (scrubbing()) return scrubPercent()
    const total = duration()
    return total > 0
      ? Math.min(Math.max((currentTime() / total) * 100, 0), 100)
      : 0
  })

  const tokenNearExpiry = () =>
    !streamURL() ||
    (expiresAtMs() > 0 && Date.now() >= expiresAtMs() - TOKEN_REFRESH_LEAD_MS)

  const fetchToken = async (
    target: { agentId: string; artifactId: string; kg?: string },
    options: {
      preservePlayback?: boolean
      targetTime?: number
      resumePlay?: boolean
      rate?: number
    } = {}
  ): Promise<boolean> => {
    const seq = ++requestSeq
    activeController?.abort()
    const controller = new AbortController()
    activeController = controller

    if (!options.preservePlayback) {
      setLoadingToken(true)
    }
    setPlaybackError("")

    try {
      const response = await mintAgentArtifactStreamToken(
        target.agentId || "main",
        target.artifactId,
        { kg: target.kg || undefined, signal: controller.signal }
      )
      if (seq !== requestSeq) return false
      const resolved = resolveStreamURL(response.streamURL)
      if (!resolved) {
        setPlaybackError(t(msg("Unable to start audio stream.")))
        return false
      }
      const parsedExpiry = Date.parse(response.expiresAt)
      const fallbackExpiry =
        Date.now() + Math.max(response.ttlSeconds, 60) * 1000
      setAccessDenied(false)
      setServerCanDownload(response.canDownload)
      props.onCanDownloadChange?.(response.canDownload)
      setExpiresAtMs(
        Number.isFinite(parsedExpiry) ? parsedExpiry : fallbackExpiry
      )

      const rate = options.rate ?? 1
      if (options.preservePlayback) {
        pendingRestore = {
          time: options.targetTime ?? 0,
          play: options.resumePlay ?? false,
          rate,
        }
      }
      setStreamURL(resolved)
      if (audioRef) {
        audioRef.playbackRate = rate
      }
      return true
    } catch (error) {
      if (controller.signal.aborted || seq !== requestSeq) return false
      setIsPlaying(false)
      if (hasErrorStatus(error, 403)) {
        setStreamURL("")
        setServerCanDownload(false)
        props.onCanDownloadChange?.(false)
        setAccessDenied(true)
        setPlaybackError("")
        return false
      }
      setPlaybackError(
        t(msg("This audio file could not be streamed right now. Try again."))
      )
      return false
    } finally {
      if (seq === requestSeq) {
        setLoadingToken(false)
      }
    }
  }

  createEffect(
    () => ({
      agentId: props.agentId,
      artifactId: props.artifactId,
      kg: props.kg ?? "",
      kgReady: props.kgReady !== false,
    }),
    (target) => {
      currentTarget = {
        agentId: target.agentId,
        artifactId: target.artifactId,
        kg: target.kg,
      }
      pendingRestore = null
      initialSeek = Math.max(0, props.startAtSeconds ?? 0)
      refreshingForError = false
      setStreamURL("")
      setExpiresAtMs(0)
      setServerCanDownload(false)
      props.onCanDownloadChange?.(null)
      setAccessDenied(false)
      setPlaybackError("")
      setIsPlaying(false)
      setCurrentTime(0)
      setDuration(0)
      setScrubbing(false)
      if (!target.kgReady) {
        requestSeq += 1
        activeController?.abort()
        setLoadingToken(true)
        return
      }
      void fetchToken(currentTarget)
    }
  )

  onCleanup(() => {
    requestSeq += 1
    activeController?.abort()
    // A detached <audio> keeps its range connection and decoded buffer until
    // GC. Drop the source so the stream (and its signed URL) is released now.
    const audio = audioRef
    if (audio) {
      audio.pause()
      audio.removeAttribute("src")
      audio.load()
    }
  })

  const syncDuration = () => {
    const audio = audioRef
    if (!audio) return
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      setDuration(audio.duration)
    }
    audio.playbackRate = playbackRate()
    if (!pendingRestore && initialSeek > 0 && Number.isFinite(audio.duration)) {
      // Resume where the listener left off, unless they had nearly finished.
      const target = initialSeek
      initialSeek = 0
      if (target < audio.duration - 5) {
        audio.currentTime = target
        setCurrentTime(target)
      }
    }
    if (pendingRestore) {
      const restore = pendingRestore
      pendingRestore = null
      if (restore.time > 0 && Number.isFinite(audio.duration)) {
        audio.currentTime = Math.min(restore.time, audio.duration)
      } else if (restore.time > 0) {
        audio.currentTime = restore.time
      }
      audio.playbackRate = restore.rate
      if (restore.play) {
        void audio.play().catch(() => {
          setIsPlaying(false)
        })
      }
    }
  }

  const handleTimeUpdate = () => {
    const audio = audioRef
    if (!audio || scrubbing()) return
    setCurrentTime(audio.currentTime)
    props.onProgress?.(audio.currentTime, duration())
  }

  const handlePlay = () => {
    refreshingForError = false
    setPlaybackError("")
    setIsPlaying(true)
    if (audioRef) audioRef.playbackRate = playbackRate()
  }

  // Seek when a parent requests jumping to a timestamp (e.g. clicking a
  // synced transcript chunk).
  createEffect(
    () => props.seekRequest,
    (req) => {
      if (!req || !audioRef) return
      const target = Math.max(0, req.seconds)
      const dur = audioRef.duration
      const clamped =
        Number.isFinite(dur) && dur > 0 ? Math.min(target, dur) : target
      audioRef.currentTime = clamped
      setCurrentTime(clamped)
      props.onProgress?.(clamped, Number.isFinite(dur) && dur > 0 ? dur : 0)
    }
  )

  const handlePause = () => {
    setIsPlaying(false)
    if (audioRef) props.onProgress?.(audioRef.currentTime, duration())
  }

  const handleEnded = () => {
    setIsPlaying(false)
    setCurrentTime(0)
    props.onEnded?.(duration())
  }

  const handleAudioError = () => {
    if (!streamURL()) return
    const wasPlaying = isPlaying()
    const savedTime = audioRef?.currentTime || currentTime()
    setIsPlaying(false)
    // A 5-minute stream token may expire mid-lecture, or membership may have
    // been revoked. Attempt one silent refresh: members resume seamlessly;
    // removed members get 403 and transition immediately to accessDenied.
    if (!refreshingForError) {
      refreshingForError = true
      void fetchToken(currentTarget, {
        preservePlayback: true,
        targetTime: savedTime,
        resumePlay: wasPlaying,
        rate: playbackRate(),
      })
      return
    }
    setPlaybackError(
      t(msg("This audio file could not be played inline. Try again."))
    )
  }

  const handlePlayPause = async () => {
    const audio = audioRef
    if (!audio || accessDenied()) return

    if (isPlaying()) {
      audio.pause()
      return
    }

    if (audio.error || playbackError()) {
      refreshingForError = false
      await fetchToken(currentTarget, {
        preservePlayback: true,
        targetTime: currentTime(),
        resumePlay: true,
        rate: playbackRate(),
      })
      return
    }

    if (tokenNearExpiry()) {
      const ok = await fetchToken(currentTarget, {
        preservePlayback: true,
        targetTime: currentTime(),
        resumePlay: true,
        rate: playbackRate(),
      })
      if (!ok) return
    }

    try {
      setPlaybackError("")
      audio.playbackRate = playbackRate()
      await audio.play()
    } catch {
      setIsPlaying(false)
      setPlaybackError(
        t(msg("This audio file could not be played inline. Try again."))
      )
    }
  }

  const seekToSeconds = async (nextSeconds: number) => {
    const audio = audioRef
    const total = duration()
    if (!audio || total <= 0 || accessDenied()) return
    const clamped = Math.min(Math.max(nextSeconds, 0), total)
    setCurrentTime(clamped)

    if (tokenNearExpiry()) {
      await fetchToken(currentTarget, {
        preservePlayback: true,
        targetTime: clamped,
        resumePlay: isPlaying(),
        rate: playbackRate(),
      })
      return
    }
    audio.currentTime = clamped
  }

  const handleScrubInput = (
    event: InputEvent & { currentTarget: HTMLInputElement }
  ) => {
    const total = duration()
    if (total <= 0) return
    const pct = parseFloat(event.currentTarget.value)
    setScrubbing(true)
    setScrubPercent(pct)
    setCurrentTime((pct / 100) * total)
  }

  const handleScrubCommit = (
    event: Event & { currentTarget: HTMLInputElement }
  ) => {
    const total = duration()
    setScrubbing(false)
    if (total <= 0) return
    const pct = parseFloat(event.currentTarget.value)
    void seekToSeconds((pct / 100) * total)
  }

  const handleSpeedChange = (speed: number) => {
    setPlaybackRate(speed)
    if (audioRef) {
      audioRef.playbackRate = speed
    }
  }

  return (
    <div
      class={cn(
        "flex h-full min-h-0 flex-col bg-muted/10 p-4 sm:p-6",
        props.class
      )}
    >
      <div class="mx-auto flex min-h-full w-full max-w-3xl items-center">
        <section
          class="w-full rounded-md border border-border bg-card p-4 shadow-sm sm:p-6"
          aria-label={t(msg("Audio player"))}
        >
          <div class="flex min-w-0 items-start gap-4">
            <div class="flex h-12 w-12 shrink-0 items-center justify-center rounded-md border border-primary/20 bg-primary/10 text-primary">
              <Volume2 class="h-6 w-6" />
            </div>
            <div class="min-w-0 flex-1">
              <p class="truncate text-base font-semibold">{props.filename}</p>
              <p class="mt-1 text-xs text-muted-foreground">
                <Show when={props.subtitle} fallback={<T>Streamed audio</T>}>
                  {props.subtitle}
                </Show>
              </p>
            </div>
          </div>

          <audio
            ref={audioRef}
            src={streamURL() || undefined}
            preload="metadata"
            controlslist="nodownload noplaybackrate"
            onLoadedMetadata={syncDuration}
            onDurationChange={syncDuration}
            onTimeUpdate={handleTimeUpdate}
            onPlay={handlePlay}
            onPause={handlePause}
            onEnded={handleEnded}
            onError={handleAudioError}
            onContextMenu={(event) => event.preventDefault()}
          />

          <Show when={loadingToken() && !streamURL()}>
            <div
              class="mt-6 flex items-center gap-2 text-xs text-muted-foreground"
              role="status"
            >
              <Loader2 class="h-4 w-4 animate-spin" />
              <T>Preparing audio stream…</T>
            </div>
          </Show>

          <Show when={accessDenied()}>
            <div
              class="mt-5 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"
              role="alert"
            >
              <AlertCircle class="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                <T>
                  You no longer have access to play this audio. Contact the
                  Space owner if you think this is a mistake.
                </T>
              </p>
            </div>
          </Show>

          <Show when={!accessDenied()}>
            <div class="mt-6 flex items-center gap-2 sm:gap-3">
              <Button
                size="icon"
                variant="outline"
                class="h-11 w-11 shrink-0 rounded-full"
                disabled={loadingToken() && !streamURL()}
                onClick={() => {
                  void handlePlayPause()
                }}
                aria-label={
                  isPlaying() ? t(msg("Pause audio")) : t(msg("Play audio"))
                }
              >
                <Show when={isPlaying()} fallback={<Play class="h-5 w-5" />}>
                  <Pause class="h-5 w-5" />
                </Show>
              </Button>

              <Button
                size="icon"
                variant="ghost"
                class="h-8 w-8 shrink-0"
                disabled={duration() <= 0}
                onClick={() => {
                  void seekToSeconds(currentTime() - SKIP_SECONDS)
                }}
                aria-label={t(msg("Skip back 15 seconds"))}
                title={t(msg("Skip back 15 seconds"))}
              >
                <RotateCcw class="h-4 w-4" />
              </Button>

              <Button
                size="icon"
                variant="ghost"
                class="h-8 w-8 shrink-0"
                disabled={duration() <= 0}
                onClick={() => {
                  void seekToSeconds(currentTime() + SKIP_SECONDS)
                }}
                aria-label={t(msg("Skip forward 15 seconds"))}
                title={t(msg("Skip forward 15 seconds"))}
              >
                <RotateCw class="h-4 w-4" />
              </Button>

              <div class="min-w-0 flex-1 space-y-1.5">
                <AudioPlaybackWaveform
                  isPlaying={isPlaying()}
                  progressPercent={progressPercent()}
                />
                <div class="flex items-center gap-2">
                  <span
                    class="min-w-[3rem] text-right text-xs tabular-nums text-muted-foreground"
                    data-testid="audio-current-time"
                  >
                    {formatAudioTime(currentTime())}
                  </span>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="0.1"
                    value={progressPercent()}
                    onInput={handleScrubInput}
                    onChange={handleScrubCommit}
                    disabled={duration() <= 0}
                    class="h-2 min-w-0 flex-1 cursor-pointer appearance-none rounded-full bg-muted accent-primary disabled:cursor-not-allowed disabled:opacity-60"
                    style={{
                      background: `linear-gradient(to right, var(--primary) 0%, var(--primary) ${progressPercent()}%, var(--muted) ${progressPercent()}%, var(--muted) 100%)`,
                    }}
                    aria-label={t(msg("Audio progress"))}
                    aria-valuetext={`${formatAudioTime(currentTime())} of ${formatAudioTime(duration())}`}
                  />
                  <span
                    class="min-w-[3rem] text-xs tabular-nums text-muted-foreground"
                    data-testid="audio-duration"
                  >
                    {formatAudioTime(duration())}
                  </span>
                </div>
              </div>
            </div>

            <div class="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div
                class="flex flex-wrap items-center gap-1"
                role="group"
                aria-label={t(msg("Playback speed"))}
              >
                <span class="mr-1 text-xs text-muted-foreground">
                  <T>Speed</T>
                </span>
                <For each={AUDIO_PLAYBACK_SPEEDS}>
                  {(speed) => (
                    <button
                      type="button"
                      class={cn(
                        "rounded-md border px-2 py-1 text-xs font-medium tabular-nums transition-colors",
                        playbackRate() === speed
                          ? "border-primary bg-primary/15 text-primary"
                          : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                      )}
                      aria-pressed={playbackRate() === speed ? "true" : "false"}
                      onClick={() => handleSpeedChange(speed)}
                    >
                      {speed}x
                    </button>
                  )}
                </For>
              </div>

              <Show when={canShowDownload()}>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={props.downloading}
                  onClick={() => props.onDownload?.()}
                >
                  <Download class="h-4 w-4" />
                  <T>Download</T>
                </Button>
              </Show>
            </div>
          </Show>

          <Show when={playbackError()}>
            {(message) => (
              <p class="mt-3 text-xs text-destructive" role="alert">
                {message()}
              </p>
            )}
          </Show>
        </section>
      </div>
    </div>
  )
}

export default ArtifactAudioPlayer
