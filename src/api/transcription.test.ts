import { beforeEach, describe, expect, it, vi } from "vitest"

const mockFetchWithDittoHeaders = vi.fn()

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: (...args: unknown[]) =>
    mockFetchWithDittoHeaders(...args),
}))

import {
  TranscriptionEmptyError,
  transcriptionFailureMessage,
} from "@/lib/dictation/transcriptionErrors"
import { transcribeAudio } from "./transcription"

function createAudioFile() {
  return new File(["fake-audio"], "voice.webm", { type: "audio/webm" })
}

describe("transcribeAudio", () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it("returns a specific message when audio is too long", async () => {
    mockFetchWithDittoHeaders.mockResolvedValue(
      new Response("audio too long: max 60s", {
        status: 400,
        statusText: "Bad Request",
      })
    )

    const result = await transcribeAudio(createAudioFile())

    expect(result.err?.message).toBe(
      "Audio is too long to transcribe. You can attach and send it instead."
    )
    expect(result.ok).toBeUndefined()
  })

  it("returns a fallback error when server body is empty", async () => {
    mockFetchWithDittoHeaders.mockResolvedValue(
      new Response("", {
        status: 500,
        statusText: "Internal Server Error",
      })
    )

    const result = await transcribeAudio(createAudioFile())

    expect(result.err?.message).toBe("Transcription failed (HTTP 500)")
  })

  it("never passes the server's text on", async () => {
    mockFetchWithDittoHeaders.mockResolvedValue(
      new Response('{"message":"internal text","ref":"r"}', { status: 500 })
    )

    const result = await transcribeAudio(createAudioFile())

    expect(result.err?.message).toBe("Transcription failed (HTTP 500)")
  })

  it("says when the daily limit ends and that the recording is kept", async () => {
    mockFetchWithDittoHeaders.mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 429,
          message: "internal text",
          code: "daily_limit_reached",
          retryAfterMs: 4.2 * 3_600_000,
        }),
        { status: 429, headers: { "content-type": "application/json" } }
      )
    )

    const { err } = await transcribeAudio(createAudioFile())

    expect(
      transcriptionFailureMessage(err, (key, params) =>
        key.replace("{{hours}}", String(params?.hours))
      )
    ).toBe(
      "You've reached today's limit for this. Try again in 5 hours. Your recording is saved."
    )
  })

  it("returns success for valid JSON responses", async () => {
    mockFetchWithDittoHeaders.mockResolvedValue(
      new Response(JSON.stringify({ text: "hello world" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    )

    const result = await transcribeAudio(createAudioFile())

    expect(result.ok).toEqual({ text: "hello world" })
    expect(result.err).toBeUndefined()
  })
  describe("voice incident 2026-12-10: no silent drop", () => {
    it("treats a 200 with empty text as TranscriptionEmptyError", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        new Response(JSON.stringify({ text: "   " }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      )

      const result = await transcribeAudio(createAudioFile())

      expect(result.ok).toBeUndefined()
      expect(result.err).toBeInstanceOf(TranscriptionEmptyError)
    })

    it("maps the backend transcription_empty 422 to TranscriptionEmptyError", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        new Response(
          JSON.stringify({
            code: "transcription_empty",
            message: "We couldn't make out any words in that recording.",
            ref: "ref-1",
          }),
          { status: 422, headers: { "content-type": "application/json" } }
        )
      )

      const result = await transcribeAudio(createAudioFile())

      expect(result.err).toBeInstanceOf(TranscriptionEmptyError)
    })

    it("passes the fallback metadata through", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        new Response(
          JSON.stringify({
            text: "partial words",
            provider: "primary",
            fallbackReason: "low_confidence",
            lowConfidence: true,
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      )

      const result = await transcribeAudio(createAudioFile())

      expect(result.ok).toEqual({
        text: "partial words",
        provider: "primary",
        fallbackReason: "low_confidence",
        lowConfidence: true,
      })
    })
  })
})
