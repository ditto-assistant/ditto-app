import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  buildElevenLabsRealtimeUrl,
  ElevenLabsRealtimeClient,
  type RealtimeSocketLike,
} from "./elevenLabsRealtimeClient"

class MockRealtimeSocket implements RealtimeSocketLike {
  readyState = 0
  onopen: ((event: unknown) => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  onclose: ((event: { code?: number; reason?: string }) => void) | null = null
  sent: string[] = []
  closedWith: { code?: number; reason?: string } | null = null

  constructor(public readonly url: string) {}

  open(): void {
    this.readyState = 1
    this.onopen?.({})
  }

  emitServerMessage(payload: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(payload) })
  }

  emitError(): void {
    this.onerror?.({})
  }

  emitClose(code = 1006, reason = ""): void {
    this.readyState = 3
    this.onclose?.({ code, reason })
  }

  send(data: string): void {
    this.sent.push(data)
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3
    this.closedWith = { code, reason }
  }
}

describe("ElevenLabsRealtimeClient", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("builds a secure Scribe v3 Live WebSocket URL with single-use token", () => {
    const url = buildElevenLabsRealtimeUrl({
      token: "sutkn_ephemeral_1",
      modelId: "scribe_v3_live",
      audioFormat: "pcm_16000",
      commitStrategy: "vad",
    })
    const parsed = new URL(url)
    expect(parsed.origin + parsed.pathname).toBe(
      "https://api.elevenlabs.io/v1/speech-to-text/realtime".replace(
        "https:",
        "wss:"
      )
    )
    expect(parsed.searchParams.get("model_id")).toBe("scribe_v3_live")
    expect(parsed.searchParams.get("token")).toBe("sutkn_ephemeral_1")
    expect(parsed.searchParams.get("audio_format")).toBe("pcm_16000")
    expect(parsed.searchParams.get("commit_strategy")).toBe("vad")

    expect(() =>
      buildElevenLabsRealtimeUrl({
        wsUrl: "ws://api.elevenlabs.io/v1/speech-to-text/realtime",
        token: "sutkn_1",
      })
    ).toThrow(/wss:\/\//)
  })

  it("limits language detection to the speaker's languages", () => {
    const parsed = new URL(
      buildElevenLabsRealtimeUrl({
        token: "sutkn_lang",
        languageCode: "en",
        secondaryLanguages: ["en", "es", "de"],
      })
    )
    expect(parsed.searchParams.get("language_code")).toBe("en")
    expect(parsed.searchParams.getAll("secondary_languages")).toEqual([
      "es",
      "de",
    ])

    const auto = new URL(buildElevenLabsRealtimeUrl({ token: "sutkn_auto" }))
    expect(auto.searchParams.has("language_code")).toBe(false)
    expect(auto.searchParams.has("secondary_languages")).toBe(false)
  })

  it("completes a full round-trip: buffers pre-start audio, streams partials/commits, and flushes on stop", async () => {
    let socket!: MockRealtimeSocket
    const partials: string[] = []
    const commits: string[] = []
    const onSessionStarted = vi.fn()
    const onError = vi.fn()

    const client = new ElevenLabsRealtimeClient(
      {
        token: "sutkn_roundtrip",
        modelId: "scribe_v3_live",
        sampleRate: 16000,
        createSocket: (url) => {
          socket = new MockRealtimeSocket(url)
          return socket
        },
      },
      {
        onSessionStarted,
        onPartialTranscript: (text) => partials.push(text),
        onCommittedTranscript: (text) => commits.push(text),
        onError,
      }
    )

    client.connect()

    // Chunks queued before session_started are buffered and flushed in order
    client.sendAudioChunk("chunk-1", { previousText: "Existing draft" })
    client.sendAudioChunk("chunk-2", { previousText: "Should not resend" })
    expect(socket.sent).toHaveLength(0)

    socket.open()
    socket.emitServerMessage({
      message_type: "session_started",
      session_id: "sess_123",
      config: { model_id: "scribe_v3_live", sample_rate: 16000 },
    })

    expect(onSessionStarted).toHaveBeenCalledWith("sess_123")
    expect(client.isStreaming).toBe(true)
    expect(socket.sent).toHaveLength(2)

    const firstMsg = JSON.parse(socket.sent[0]!)
    const secondMsg = JSON.parse(socket.sent[1]!)
    expect(firstMsg).toEqual({
      message_type: "input_audio_chunk",
      audio_base_64: "chunk-1",
      commit: false,
      sample_rate: 16000,
      previous_text: "Existing draft",
    })
    expect(secondMsg).toEqual({
      message_type: "input_audio_chunk",
      audio_base_64: "chunk-2",
      commit: false,
      sample_rate: 16000,
    })

    // Receive partial and committed transcripts
    socket.emitServerMessage({
      message_type: "partial_transcript",
      text: "Book flight",
    })
    socket.emitServerMessage({
      message_type: "committed_transcript",
      text: "Book a flight to Austin.",
    })
    socket.emitServerMessage({
      message_type: "partial_transcript",
      text: "Tomorrow morning",
    })

    expect(partials).toEqual(["Book flight", "Tomorrow morning"])
    expect(commits).toEqual(["Book a flight to Austin."])

    // Graceful commit on stop
    const commitPromise = client.commitAndClose(800)
    expect(socket.sent).toHaveLength(3)
    expect(JSON.parse(socket.sent[2]!)).toEqual({
      message_type: "input_audio_chunk",
      audio_base_64: "",
      commit: true,
      sample_rate: 16000,
    })

    socket.emitServerMessage({
      message_type: "committed_transcript",
      text: "Tomorrow morning at 9.",
    })
    await commitPromise

    expect(commits).toEqual([
      "Book a flight to Austin.",
      "Tomorrow morning at 9.",
    ])
    expect(socket.closedWith?.code).toBe(1000)
    expect(onError).not.toHaveBeenCalled()
  })

  it("surfaces server errors and closes the socket cleanly", () => {
    let socket!: MockRealtimeSocket
    const onError = vi.fn()

    const client = new ElevenLabsRealtimeClient(
      {
        token: "sutkn_bad",
        createSocket: (url) => {
          socket = new MockRealtimeSocket(url)
          return socket
        },
      },
      { onError }
    )

    client.connect()
    socket.open()
    socket.emitServerMessage({
      message_type: "auth_error",
      error: "Token expired",
    })

    expect(onError).toHaveBeenCalledWith({
      code: "auth_error",
      message: "Token expired",
    })
    expect(socket.closedWith?.code).toBe(1000)
  })

  it("times out if session_started never arrives", () => {
    let socket!: MockRealtimeSocket
    const onError = vi.fn()

    const client = new ElevenLabsRealtimeClient(
      {
        token: "sutkn_timeout",
        connectTimeoutMs: 2000,
        createSocket: (url) => {
          socket = new MockRealtimeSocket(url)
          return socket
        },
      },
      { onError }
    )

    client.connect()
    vi.advanceTimersByTime(2000)

    expect(onError).toHaveBeenCalledWith({
      code: "connect_timeout",
      message: "Realtime dictation connection timed out",
    })
    expect(socket.closedWith?.code).toBe(1000)
  })

  it("treats insufficient_audio_activity during final commit as non-fatal", async () => {
    let socket!: MockRealtimeSocket
    const onError = vi.fn()

    const client = new ElevenLabsRealtimeClient(
      {
        token: "sutkn_quiet",
        createSocket: (url) => {
          socket = new MockRealtimeSocket(url)
          return socket
        },
      },
      { onError }
    )

    client.connect()
    socket.open()
    socket.emitServerMessage({
      message_type: "session_started",
      session_id: "sess_quiet",
      config: {},
    })

    const done = client.commitAndClose(800)
    socket.emitServerMessage({
      message_type: "insufficient_audio_activity",
      error: "No speech detected",
    })
    await done

    expect(onError).not.toHaveBeenCalled()
    expect(socket.closedWith?.code).toBe(1000)
  })

  it("reports unexpected socket drops and errors during commitAndClose", async () => {
    let socket!: MockRealtimeSocket
    const onError = vi.fn()
    const onClose = vi.fn()

    const client = new ElevenLabsRealtimeClient(
      {
        token: "sutkn_commit_drop",
        createSocket: (url) => {
          socket = new MockRealtimeSocket(url)
          return socket
        },
      },
      { onError, onClose }
    )

    client.connect()
    socket.open()
    socket.emitServerMessage({
      message_type: "session_started",
      session_id: "sess_drop",
      config: {},
    })

    const done = client.commitAndClose(800)
    socket.emitClose(1006, "transport_lost")
    expect(await done).toBe(false)

    expect(onClose).toHaveBeenCalledWith({
      code: 1006,
      reason: "transport_lost",
      expected: false,
    })
  })

  it("returns false from commitAndClose when the server never acknowledges before timeout", async () => {
    let socket!: MockRealtimeSocket

    const client = new ElevenLabsRealtimeClient(
      {
        token: "sutkn_commit_timeout",
        createSocket: (url) => {
          socket = new MockRealtimeSocket(url)
          return socket
        },
      },
      {}
    )

    client.connect()
    socket.open()
    socket.emitServerMessage({
      message_type: "session_started",
      session_id: "sess_timeout",
      config: {},
    })

    const done = client.commitAndClose(250)
    vi.advanceTimersByTime(250)
    expect(await done).toBe(false)
    expect(socket.closedWith?.code).toBe(1000)
  })

  it("treats commit_throttled during final commit as non-fatal but unacknowledged", async () => {
    let socket!: MockRealtimeSocket
    const onError = vi.fn()

    const client = new ElevenLabsRealtimeClient(
      {
        token: "sutkn_throttled",
        createSocket: (url) => {
          socket = new MockRealtimeSocket(url)
          return socket
        },
      },
      { onError }
    )

    client.connect()
    socket.open()
    socket.emitServerMessage({
      message_type: "session_started",
      session_id: "sess_throttled",
      config: {},
    })

    const done = client.commitAndClose(800)
    socket.emitServerMessage({
      message_type: "commit_throttled",
      error: "Commit throttled",
    })
    expect(await done).toBe(false)
    expect(onError).not.toHaveBeenCalled()
    expect(socket.closedWith?.code).toBe(1000)
  })

  it("fails with buffer_overflow instead of silently evicting pre-session chunks", () => {
    let socket!: MockRealtimeSocket
    const onError = vi.fn()

    const client = new ElevenLabsRealtimeClient(
      {
        token: "sutkn_overflow",
        maxBufferedChunks: 2,
        createSocket: (url) => {
          socket = new MockRealtimeSocket(url)
          return socket
        },
      },
      { onError }
    )

    client.connect()
    client.sendAudioChunk("chunk-1")
    client.sendAudioChunk("chunk-2")
    expect(onError).not.toHaveBeenCalled()

    client.sendAudioChunk("chunk-3")
    expect(onError).toHaveBeenCalledWith({
      code: "buffer_overflow",
      message: "Realtime dictation handshake buffer exceeded",
    })
    expect(socket.closedWith?.code).toBe(1000)
  })

  it("flushes pre-session buffered audio before onSessionStarted so reentrant sends preserve FIFO and previous_text", () => {
    let socket!: MockRealtimeSocket
    const client = new ElevenLabsRealtimeClient(
      {
        token: "sutkn_fifo",
        createSocket: (url) => {
          socket = new MockRealtimeSocket(url)
          return socket
        },
      },
      {
        onSessionStarted: () => {
          client.sendAudioChunk("chunk-2")
        },
      }
    )

    client.connect()
    client.sendAudioChunk("chunk-1", { previousText: "Prior draft" })
    socket.open()
    socket.emitServerMessage({
      message_type: "session_started",
      session_id: "sess_fifo",
    })

    expect(socket.sent).toHaveLength(2)
    expect(JSON.parse(socket.sent[0]!)).toMatchObject({
      audio_base_64: "chunk-1",
      previous_text: "Prior draft",
    })
    expect(JSON.parse(socket.sent[1]!)).toMatchObject({
      audio_base_64: "chunk-2",
    })
    expect(JSON.parse(socket.sent[1]!).previous_text).toBeUndefined()
  })

  it("deduplicates concurrent commitAndClose calls so both resolve without leaking timers", async () => {
    let socket!: MockRealtimeSocket
    const client = new ElevenLabsRealtimeClient(
      {
        token: "sutkn_reentrant_commit",
        createSocket: (url) => {
          socket = new MockRealtimeSocket(url)
          return socket
        },
      },
      {}
    )

    client.connect()
    socket.open()
    socket.emitServerMessage({
      message_type: "session_started",
      session_id: "sess_reentrant",
    })

    const first = client.commitAndClose(800)
    const second = client.commitAndClose(800)

    // Only one final commit frame should be sent.
    expect(socket.sent).toHaveLength(1)

    socket.emitServerMessage({
      message_type: "committed_transcript",
      text: "Done.",
    })
    await expect(Promise.all([first, second])).resolves.toEqual([true, true])
  })

  it("ignores sendAudioChunk calls once commitAndClose has sent the final commit frame", async () => {
    let socket!: MockRealtimeSocket
    const client = new ElevenLabsRealtimeClient(
      {
        token: "sutkn_post_commit",
        createSocket: (url) => {
          socket = new MockRealtimeSocket(url)
          return socket
        },
      },
      {}
    )

    client.connect()
    socket.open()
    socket.emitServerMessage({
      message_type: "session_started",
      session_id: "sess_post_commit",
    })

    const done = client.commitAndClose(800)
    client.sendAudioChunk("late-audio-after-commit")
    expect(socket.sent).toHaveLength(1)

    socket.emitServerMessage({
      message_type: "committed_transcript",
      text: "Final.",
    })
    expect(await done).toBe(true)
  })

  it("resolves commitAndClose as true even if onCommittedTranscript synchronously calls close()", async () => {
    let socket!: MockRealtimeSocket
    const client = new ElevenLabsRealtimeClient(
      {
        token: "sutkn_close_in_cb",
        createSocket: (url) => {
          socket = new MockRealtimeSocket(url)
          return socket
        },
      },
      {
        onCommittedTranscript: () => {
          client.close()
        },
      }
    )

    client.connect()
    socket.open()
    socket.emitServerMessage({
      message_type: "session_started",
      session_id: "sess_close_in_cb",
    })

    const done = client.commitAndClose(800)
    socket.emitServerMessage({
      message_type: "committed_transcript",
      text: "Captured.",
    })
    expect(await done).toBe(true)
  })
})
