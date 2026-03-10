import { fetchWithDittoHeaders } from "@/lib/fetch"

export type ReadTarget = "prompt" | "response"

export interface ReadAloudResult {
  audioUrl: string
  transcript: string | null
}

/**
 * Non-streaming read-aloud request. Returns a blob URL or presigned URL.
 * Used as fallback when MediaSource is not supported.
 */
export async function requestReadAloud(
  pairID: string,
  target: ReadTarget = "response",
  signal?: AbortSignal,
  voice?: string
): Promise<ReadAloudResult> {
  const res = await fetchReadAloud(pairID, target, signal, voice)

  const contentType = res.headers.get("content-type") || ""
  if (contentType.includes("audio/")) {
    const blob = await res.blob()
    const raw = res.headers.get("x-transcript")
    const transcript = raw ? decodeURIComponent(raw) : null
    return { audioUrl: URL.createObjectURL(blob), transcript }
  }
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
  signal?: AbortSignal,
  voice?: string
): Promise<{ transcript: string | null; cleanup: () => void }> {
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
  voice?: string
): Promise<Response> {
  const voiceParam = voice ? `?voice=${encodeURIComponent(voice)}` : ""
  const res = await fetchWithDittoHeaders(
    (userID) =>
      `/api/v3/users/${encodeURIComponent(userID)}/conversations/${encodeURIComponent(pairID)}/${target}/readaloud${voiceParam}`,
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
