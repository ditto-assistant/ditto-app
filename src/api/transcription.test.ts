import { beforeEach, describe, expect, it, vi } from "vitest"
import { transcribeAudio } from "./transcription"

const mockFetchWithDittoHeaders = vi.fn()

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: (...args: unknown[]) =>
    mockFetchWithDittoHeaders(...args),
}))

function makeResponse(
  status: number,
  body: string | Record<string, unknown>,
  contentType = "text/plain"
): Response {
  const payload = typeof body === "string" ? body : JSON.stringify(body)
  return new Response(payload, {
    status,
    headers: { "content-type": contentType },
  })
}

describe("transcribeAudio", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("returns a recoverable message for 400 audio-too-long errors", async () => {
    mockFetchWithDittoHeaders.mockResolvedValue(
      makeResponse(400, "audio too long: more than 60 seconds")
    )

    const audioFile = new File(["audio"], "voice.webm", { type: "audio/webm" })
    const result = await transcribeAudio(audioFile)

    expect(result).toEqual({
      err: "Audio is too long to transcribe. You can still attach and send the recording.",
    })
  })

  it("returns a recoverable generic error for non-400 failures", async () => {
    mockFetchWithDittoHeaders.mockResolvedValue(
      makeResponse(500, "internal error")
    )

    const audioFile = new File(["audio"], "voice.webm", { type: "audio/webm" })
    const result = await transcribeAudio(audioFile)

    expect(result).toEqual({
      err: "Transcription failed. You can still attach and send the recording.",
    })
  })

  it("returns parsed transcription text on success", async () => {
    mockFetchWithDittoHeaders.mockResolvedValue(
      makeResponse(200, { text: "hello world" }, "application/json")
    )

    const audioFile = new File(["audio"], "voice.webm", { type: "audio/webm" })
    const result = await transcribeAudio(audioFile)

    expect(result).toEqual({ ok: { text: "hello world" } })
  })
})
