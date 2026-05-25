import { fetchWithDittoHeaders } from "@/lib/fetch"

export type ReadTarget = "prompt" | "response"

interface ReadAloudResult {
  audioUrl: string
  transcript: string | null
}

interface ReadAloudStreamingOptions {
  signal?: AbortSignal
  voice?: string
  onDurationChange?: (duration: number) => void
}

/**
 * Non-streaming read-aloud request. Sends stream=false so the backend
 * generates TTS, uploads to storage, and returns a JSON presigned URL.
 * Used when MediaSource is not supported (e.g. iOS Safari).
 */
export async function requestReadAloud(
  pairID: string,
  target: ReadTarget = "response",
  signal?: AbortSignal,
  voice?: string
): Promise<ReadAloudResult> {
  const res = await fetchReadAloud(pairID, target, signal, voice, false)
  const data = (await res.json()) as { url?: string; transcript?: string }
  return {
    audioUrl: data.url || "",
    transcript: data.transcript || null,
  }
}

/** Whether the browser supports streaming audio via MediaSource. */
export function supportsStreamingAudio(): boolean {
  return (
    typeof MediaSource !== "undefined" &&
    MediaSource.isTypeSupported("audio/mpeg")
  )
}

function getRangeEnd(ranges: TimeRanges): number | null {
  try {
    for (let i = ranges.length - 1; i >= 0; i--) {
      const end = ranges.end(i)
      if (Number.isFinite(end) && end > 0) return end
    }
  } catch {
    // Some browsers can throw while media ranges are changing.
  }

  return null
}

function updateMediaSourceDuration(
  mediaSource: MediaSource,
  audio: HTMLAudioElement,
  sourceBuffer: SourceBuffer,
  onDurationChange?: (duration: number) => void
) {
  if (mediaSource.readyState !== "open") return

  const bufferedEnd =
    getRangeEnd(sourceBuffer.buffered) ?? getRangeEnd(audio.buffered)
  if (bufferedEnd === null) return

  const currentDuration = mediaSource.duration
  if (Number.isFinite(currentDuration) && bufferedEnd <= currentDuration) {
    return
  }

  try {
    mediaSource.duration = bufferedEnd
    onDurationChange?.(bufferedEnd)
  } catch {
    // Duration is best-effort metadata for controls; playback can continue.
  }
}

/**
 * Streaming read-aloud: pipes TTS audio chunks into the audio element via
 * MediaSource so playback begins after the first chunk arrives (~0.5s)
 * instead of waiting for the full response (3-10s+).
 *
 * For cache hits (JSON response), falls back to setting audio.src directly.
 * Returns the transcript and a cleanup function to revoke blob URLs.
 */
export async function requestReadAloudStreaming(
  pairID: string,
  target: ReadTarget,
  audio: HTMLAudioElement,
  options: ReadAloudStreamingOptions = {}
): Promise<{ transcript: string | null; cleanup: () => void }> {
  const { signal, voice, onDurationChange } = options
  const res = await fetchReadAloud(pairID, target, signal, voice)
  const contentType = res.headers.get("content-type") || ""

  // Cache hit: JSON with presigned URL — set src and play directly
  if (contentType.includes("application/json")) {
    const data = (await res.json()) as { url?: string; transcript?: string }
    audio.src = data.url || ""
    try {
      await audio.play()
    } catch {
      // Autoplay may be blocked; user interaction will resume
    }
    return { transcript: data.transcript || null, cleanup: () => {} }
  }

  const raw = res.headers.get("x-transcript")
  const transcript = raw ? decodeURIComponent(raw) : null

  // Stream audio chunks via MediaSource
  const mediaSource = new MediaSource()
  const msUrl = URL.createObjectURL(mediaSource)
  audio.src = msUrl

  await new Promise<void>((resolve) => {
    mediaSource.addEventListener("sourceopen", () => resolve(), { once: true })
  })

  const sourceBuffer = mediaSource.addSourceBuffer("audio/mpeg")
  const reader = res.body!.getReader()
  let started = false

  // Cancel the reader immediately when the abort signal fires so we don't
  // block waiting for the next chunk to arrive from the network.
  signal?.addEventListener("abort", () => reader.cancel(), { once: true })

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done || signal?.aborted) break

      // Wait for any pending append to finish
      if (sourceBuffer.updating) {
        await new Promise<void>((resolve) => {
          sourceBuffer.addEventListener("updateend", () => resolve(), {
            once: true,
          })
        })
      }

      sourceBuffer.appendBuffer(value)
      await new Promise<void>((resolve) => {
        sourceBuffer.addEventListener("updateend", () => resolve(), {
          once: true,
        })
      })
      updateMediaSourceDuration(
        mediaSource,
        audio,
        sourceBuffer,
        onDurationChange
      )

      // Start playback after first chunk
      if (!started && audio.paused) {
        try {
          await audio.play()
          started = true
        } catch {
          // Autoplay may be blocked; will play when user interacts
        }
      }
    }

    if (mediaSource.readyState === "open") {
      updateMediaSourceDuration(
        mediaSource,
        audio,
        sourceBuffer,
        onDurationChange
      )
      mediaSource.endOfStream()
    }
  } catch (e) {
    if (mediaSource.readyState === "open") {
      try {
        mediaSource.endOfStream("network")
      } catch {
        // Ignore if already closed
      }
    }
    throw e
  }

  return {
    transcript,
    cleanup: () => URL.revokeObjectURL(msUrl),
  }
}

/** Shared fetch logic for read-aloud endpoints. */
async function fetchReadAloud(
  pairID: string,
  target: ReadTarget,
  signal?: AbortSignal,
  voice?: string,
  stream = true
): Promise<Response> {
  const params = new URLSearchParams()
  if (voice) params.set("voice", voice)
  if (!stream) params.set("stream", "false")
  const qs = params.size > 0 ? `?${params.toString()}` : ""
  const res = await fetchWithDittoHeaders(
    (userID) =>
      `/api/v3/users/${encodeURIComponent(userID)}/conversations/${encodeURIComponent(pairID)}/${target}/readaloud${qs}`,
    {
      method: "GET",
      headers: { Accept: "*/*" },
      signal,
    }
  )

  if (res.status === 401) {
    throw new Error("User not authenticated")
  }

  if (!res.ok) {
    const ct = res.headers.get("content-type") || ""
    if (ct.includes("application/json")) {
      const data = await res.json().catch(() => null)
      const message = data?.error || data?.message || `HTTP ${res.status}`
      throw new Error(`ReadAloud failed: ${message}`)
    }
    throw new Error(`ReadAloud failed: HTTP ${res.status}`)
  }

  return res
}
