import { createRoot, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { RealtimeSocketLike } from "@/lib/dictation/elevenLabsRealtimeClient"
import {
  useRealtimeDictation,
  type UseRealtimeDictationReturn,
} from "./useRealtimeDictation"

const mockRequestRealtimeToken = vi.fn()
const mockTranscribeAudio = vi.fn()
const mockIsNativePlatform = vi.fn(() => true)

vi.mock("@/api/transcription", () => ({
  requestRealtimeTranscriptionToken: (...args: unknown[]) =>
    mockRequestRealtimeToken(...args),
  transcribeAudio: (...args: unknown[]) => mockTranscribeAudio(...args),
}))

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: 10, Medium: 15, Heavy: 20, Success: 25, Error: 30 },
  triggerHaptic: vi.fn(),
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mockIsNativePlatform(),
}))

class MockSocket implements RealtimeSocketLike {
  readyState = 0
  onopen: ((event: unknown) => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  onclose: ((event: { code?: number; reason?: string }) => void) | null = null
  sent: string[] = []
  closed = false

  constructor(public readonly url: string) {}

  openAndStart(sessionId = "sess_1"): void {
    this.readyState = 1
    this.onopen?.({})
    this.onmessage?.({
      data: JSON.stringify({
        message_type: "session_started",
        session_id: sessionId,
        config: { model_id: "scribe_v3_live", sample_rate: 16000 },
      }),
    })
  }

  emitMessage(payload: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(payload) })
  }

  emitDrop(): void {
    this.readyState = 3
    this.onclose?.({ code: 1006, reason: "network_lost" })
  }

  send(data: string): void {
    this.sent.push(data)
  }

  close(): void {
    this.readyState = 3
    this.closed = true
  }
}

describe("useRealtimeDictation", () => {
  let activeProcessor: {
    onaudioprocess: ((event: AudioProcessingEvent) => void) | null
    connect: ReturnType<typeof vi.fn>
    disconnect: ReturnType<typeof vi.fn>
  }
  let mockTrackStop: ReturnType<typeof vi.fn>

  const emitMicFrame = (sampleValue = 0.25, length = 480) => {
    const samples = new Float32Array(length).fill(sampleValue)
    activeProcessor.onaudioprocess?.({
      inputBuffer: {
        getChannelData: () => samples,
      },
    } as unknown as AudioProcessingEvent)
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockIsNativePlatform.mockReturnValue(true)
    mockTrackStop = vi.fn()

    activeProcessor = {
      onaudioprocess: null,
      connect: vi.fn(),
      disconnect: vi.fn(),
    }

    class MockAudioContext {
      sampleRate = 48000
      state = "running"
      destination = {}
      createMediaStreamSource() {
        return { connect: vi.fn(), disconnect: vi.fn() }
      }
      createScriptProcessor() {
        return activeProcessor
      }
      createGain() {
        return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }
      }
      resume() {
        return Promise.resolve()
      }
      close() {
        return Promise.resolve()
      }
    }

    Object.defineProperty(globalThis, "AudioContext", {
      value: MockAudioContext,
      writable: true,
    })

    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      value: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: mockTrackStop }],
        }),
      },
      configurable: true,
    })
  })

  it("streams mic PCM to Scribe v3 Live, updates live text, and commits cleanly on stop", async () => {
    let socket!: MockSocket
    const liveUpdates: string[] = []

    mockRequestRealtimeToken.mockResolvedValueOnce({
      ok: {
        token: "sutkn_live_abc",
        modelId: "scribe_v3_live",
        wsUrl: "wss://api.elevenlabs.io/v1/speech-to-text/realtime",
        sampleRate: 16000,
        audioFormat: "pcm_16000",
        commitStrategy: "vad",
      },
    })

    let dictation!: UseRealtimeDictationReturn
    let dispose!: () => void
    createRoot((rootDispose) => {
      dictation = useRealtimeDictation({
        onLiveText: (text) => liveUpdates.push(text),
        createSocket: (url) => {
          socket = new MockSocket(url)
          return socket
        },
        commitTimeoutMs: 50,
      })
      dispose = rootDispose
    })

    await dictation.start("Existing:")
    expect(socket.url).toContain("model_id=scribe_v3_live")
    expect(socket.url).toContain("token=sutkn_live_abc")

    socket.openAndStart()
    flush()
    expect(dictation.status()).toBe("streaming")

    emitMicFrame(0.3, 480)
    expect(socket.sent.length).toBeGreaterThanOrEqual(1)
    const sentChunk = JSON.parse(socket.sent[0]!)
    expect(sentChunk.message_type).toBe("input_audio_chunk")
    expect(sentChunk.sample_rate).toBe(16000)
    expect(sentChunk.audio_base_64.length).toBeGreaterThan(0)

    socket.emitMessage({
      message_type: "partial_transcript",
      text: "Check my",
    })
    flush()
    expect(dictation.liveText()).toBe("Existing: Check my")
    expect(dictation.partialText()).toBe("Check my")

    socket.emitMessage({
      message_type: "committed_transcript",
      text: "Check my calendar.",
    })
    flush()
    expect(dictation.liveText()).toBe("Existing: Check my calendar.")
    expect(dictation.partialText()).toBe("")

    socket.emitMessage({
      message_type: "partial_transcript",
      text: "For Friday",
    })
    flush()

    const stopPromise = dictation.stop()
    socket.emitMessage({
      message_type: "committed_transcript",
      text: "For Friday afternoon.",
    })
    const finalText = await stopPromise

    flush()
    expect(finalText).toBe("Existing: Check my calendar. For Friday afternoon.")
    expect(dictation.status()).toBe("idle")
    expect(liveUpdates.at(-1)).toBe(
      "Existing: Check my calendar. For Friday afternoon."
    )
    expect(mockTrackStop).toHaveBeenCalled()
    expect(mockTranscribeAudio).not.toHaveBeenCalled()

    dispose()
  })

  it("falls back to batch transcription when token minting fails and preserves audio on batch retry", async () => {
    mockRequestRealtimeToken.mockResolvedValueOnce({
      err: new Error("Realtime transcription unavailable"),
    })

    const liveUpdates: string[] = []
    let dictation!: UseRealtimeDictationReturn
    let dispose!: () => void
    createRoot((rootDispose) => {
      dictation = useRealtimeDictation({
        onLiveText: (text) => liveUpdates.push(text),
      })
      dispose = rootDispose
    })

    await dictation.start("Draft")
    flush()
    expect(dictation.status()).toBe("fallback-recording")
    expect(dictation.fallbackNotice()).toContain("Live dictation unavailable")

    emitMicFrame(0.25, 480)

    // First batch attempt fails: keeps saved audio in post-recording for manual retry
    mockTranscribeAudio.mockResolvedValueOnce({
      err: new Error("Temporary server error"),
    })
    const failed = await dictation.stop()
    flush()
    expect(failed).toBeNull()
    expect(dictation.status()).toBe("post-recording")
    expect(dictation.error()).toContain("Your audio has been saved")
    expect(dictation.getFallbackAudioFile()).toBeInstanceOf(File)
    expect(dictation.getFallbackAudioFile()?.type).toBe("audio/wav")

    // Retry succeeds and merges cleanly with baseText
    mockTranscribeAudio.mockResolvedValueOnce({
      ok: { text: "fallback succeeded" },
    })
    const retried = await dictation.retryBatchTranscribe()
    flush()
    expect(retried).toBe("Draft fallback succeeded")
    expect(dictation.status()).toBe("idle")
    expect(dictation.error()).toBeNull()
    expect(liveUpdates.at(-1)).toBe("Draft fallback succeeded")

    dispose()
  })

  it("falls back seamlessly after mid-stream socket drop without duplicating committed segments", async () => {
    let socket!: MockSocket
    mockRequestRealtimeToken.mockResolvedValueOnce({
      ok: {
        token: "sutkn_mid_drop",
        modelId: "scribe_v3_live",
        wsUrl: "wss://api.elevenlabs.io/v1/speech-to-text/realtime",
        sampleRate: 16000,
        audioFormat: "pcm_16000",
        commitStrategy: "vad",
      },
    })

    let dictation!: UseRealtimeDictationReturn
    let dispose!: () => void
    createRoot((rootDispose) => {
      dictation = useRealtimeDictation({
        createSocket: (url) => {
          socket = new MockSocket(url)
          return socket
        },
      })
      dispose = rootDispose
    })

    await dictation.start("")
    socket.openAndStart()

    emitMicFrame(0.2, 480)
    socket.emitMessage({
      message_type: "committed_transcript",
      text: "First sentence.",
    })
    socket.emitMessage({
      message_type: "partial_transcript",
      text: "Second sen",
    })
    flush()
    expect(dictation.liveText()).toBe("First sentence. Second sen")

    // Socket drops unexpectedly mid-second sentence
    socket.emitDrop()
    flush()
    expect(dictation.status()).toBe("fallback-recording")
    expect(dictation.fallbackNotice()).toContain("Live connection interrupted")
    // Stale partial is cleared, committed text is preserved
    expect(dictation.liveText()).toBe("First sentence.")

    // User finishes speaking while fallback records uncommitted audio
    emitMicFrame(0.3, 480)
    mockTranscribeAudio.mockResolvedValueOnce({
      ok: { text: "Second sentence finished." },
    })

    const finalText = await dictation.stop()
    flush()
    expect(mockTranscribeAudio).toHaveBeenCalledOnce()
    expect(finalText).toBe("First sentence. Second sentence finished.")
    expect(dictation.status()).toBe("idle")

    dispose()
  })

  it("restores original draft on cancel and exposes permission recovery on mic denial", async () => {
    navigator.mediaDevices.getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"))

    let dictation!: UseRealtimeDictationReturn
    let dispose!: () => void
    createRoot((rootDispose) => {
      dictation = useRealtimeDictation()
      dispose = rootDispose
    })

    await dictation.start("Keep this")
    flush()
    expect(dictation.status()).toBe("error")
    expect(dictation.permissionError()).toMatchObject({
      reason: "denied",
      canOpenSettings: true,
    })

    const restored = dictation.cancel()
    flush()
    expect(restored).toBe("Keep this")
    expect(dictation.status()).toBe("idle")

    dispose()
  })

  it("falls back to batch without losing opening audio when pre-token capture exceeds buffer cap", async () => {
    let resolveToken!: (value: unknown) => void
    mockRequestRealtimeToken.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveToken = resolve
      })
    )

    let dictation!: UseRealtimeDictationReturn
    let dispose!: () => void
    createRoot((rootDispose) => {
      dictation = useRealtimeDictation({
        maxPreSessionChunks: 3,
      })
      dispose = rootDispose
    })

    const startPromise = dictation.start("")
    await Promise.resolve()
    await Promise.resolve()

    // Capture 5 chunks (> maxPreSessionChunks=3) before token resolves
    for (let i = 0; i < 5; i += 1) {
      emitMicFrame(0.2, 480)
    }

    resolveToken({
      ok: {
        token: "sutkn_late",
        modelId: "scribe_v3_live",
        wsUrl: "wss://api.elevenlabs.io/v1/speech-to-text/realtime",
        sampleRate: 16000,
        audioFormat: "pcm_16000",
        commitStrategy: "vad",
      },
    })
    await startPromise
    flush()

    expect(dictation.status()).toBe("fallback-recording")
    expect(dictation.fallbackNotice()).toContain("took too long")

    mockTranscribeAudio.mockResolvedValueOnce({
      ok: { text: "Complete opening sentence" },
    })
    const result = await dictation.stop()
    flush()

    expect(mockTranscribeAudio).toHaveBeenCalledOnce()
    const uploadedFile = mockTranscribeAudio.mock.calls[0]?.[0] as File
    // 5 chunks * 160 samples * 2 bytes + 44 byte WAV header = 1644 bytes (all 5 preserved)
    expect(uploadedFile.size).toBe(44 + 5 * 160 * 2)
    expect(result).toBe("Complete opening sentence")

    dispose()
  })

  it("falls back to batch transcription when the socket drops during the final commit window", async () => {
    let socket!: MockSocket
    mockRequestRealtimeToken.mockResolvedValueOnce({
      ok: {
        token: "sutkn_commit_fail",
        modelId: "scribe_v3_live",
        wsUrl: "wss://api.elevenlabs.io/v1/speech-to-text/realtime",
        sampleRate: 16000,
        audioFormat: "pcm_16000",
        commitStrategy: "vad",
      },
    })

    let dictation!: UseRealtimeDictationReturn
    let dispose!: () => void
    createRoot((rootDispose) => {
      dictation = useRealtimeDictation({
        createSocket: (url) => {
          socket = new MockSocket(url)
          return socket
        },
        commitTimeoutMs: 500,
      })
      dispose = rootDispose
    })

    await dictation.start("")
    socket.openAndStart()
    emitMicFrame(0.25, 480)
    socket.emitMessage({
      message_type: "committed_transcript",
      text: "First part.",
    })
    // Record uncommitted second part
    emitMicFrame(0.3, 480)
    socket.emitMessage({
      message_type: "partial_transcript",
      text: "Second part",
    })

    mockTranscribeAudio.mockResolvedValueOnce({
      ok: { text: "Second part rescued." },
    })

    const stopPromise = dictation.stop()
    // Drop socket before server acknowledges the final commit
    socket.emitDrop()
    const finalText = await stopPromise
    flush()

    expect(mockTranscribeAudio).toHaveBeenCalledOnce()
    expect(finalText).toBe("First part. Second part rescued.")
    expect(dictation.status()).toBe("idle")

    dispose()
  })

  it("surfaces a truncation warning when batch fallback exceeds the buffer cap", async () => {
    mockRequestRealtimeToken.mockResolvedValueOnce({
      err: new Error("offline"),
    })

    let dictation!: UseRealtimeDictationReturn
    let dispose!: () => void
    createRoot((rootDispose) => {
      dictation = useRealtimeDictation({
        maxFallbackSamples: 200, // allow 1 chunk (160 samples), reject the 2nd
      })
      dispose = rootDispose
    })

    await dictation.start("")
    emitMicFrame(0.2, 480) // 160 samples -> retained
    emitMicFrame(0.2, 480) // 160 samples -> exceeds 200 cap -> truncated

    mockTranscribeAudio.mockResolvedValueOnce({
      ok: { text: "Retained portion" },
    })
    const result = await dictation.stop()
    flush()

    expect(result).toBe("Retained portion")
    expect(dictation.truncationWarning()).toContain("exceeded its buffer")

    dispose()
  })

  it("falls back to batch when pre-token capture exactly fills the client buffer cap", async () => {
    let resolveToken!: (value: unknown) => void
    mockRequestRealtimeToken.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveToken = resolve
      })
    )
    const createSocket = vi.fn()

    let dictation!: UseRealtimeDictationReturn
    let dispose!: () => void
    createRoot((rootDispose) => {
      dictation = useRealtimeDictation({
        maxPreSessionChunks: 2,
        createSocket,
      })
      dispose = rootDispose
    })

    const startPromise = dictation.start("")
    await Promise.resolve()
    await Promise.resolve()

    emitMicFrame(0.2, 480)
    emitMicFrame(0.2, 480)

    resolveToken({
      ok: {
        token: "sutkn_exact_cap",
        modelId: "scribe_v3_live",
        wsUrl: "wss://api.elevenlabs.io/v1/speech-to-text/realtime",
        sampleRate: 16000,
        audioFormat: "pcm_16000",
        commitStrategy: "vad",
      },
    })
    await startPromise
    flush()

    expect(dictation.status()).toBe("fallback-recording")
    expect(createSocket).not.toHaveBeenCalled()

    dispose()
  })

  it("batch-transcribes uncommitted audio when final commit times out on an open socket", async () => {
    let socket!: MockSocket
    mockRequestRealtimeToken.mockResolvedValueOnce({
      ok: {
        token: "sutkn_commit_timeout",
        modelId: "scribe_v3_live",
        wsUrl: "wss://api.elevenlabs.io/v1/speech-to-text/realtime",
        sampleRate: 16000,
        audioFormat: "pcm_16000",
        commitStrategy: "vad",
      },
    })

    let dictation!: UseRealtimeDictationReturn
    let dispose!: () => void
    createRoot((rootDispose) => {
      dictation = useRealtimeDictation({
        createSocket: (url) => {
          socket = new MockSocket(url)
          return socket
        },
        commitTimeoutMs: 25,
      })
      dispose = rootDispose
    })

    await dictation.start("")
    socket.openAndStart()
    emitMicFrame(0.25, 480)
    socket.emitMessage({
      message_type: "committed_transcript",
      text: "First part.",
    })
    emitMicFrame(0.3, 480)
    socket.emitMessage({
      message_type: "partial_transcript",
      text: "Uncommitted tail",
    })

    mockTranscribeAudio.mockResolvedValueOnce({
      ok: { text: "Final utterance rescued." },
    })

    // Socket stays open and never sends committed_transcript before commitTimeoutMs
    const finalText = await dictation.stop()
    flush()

    expect(mockTranscribeAudio).toHaveBeenCalledOnce()
    expect(finalText).toBe("First part. Final utterance rescued.")
    expect(dictation.status()).toBe("idle")

    dispose()
  })

  it("initializes AudioContext at native device rate without forcing sampleRate option (Gecko compatibility)", async () => {
    let observedOptions: AudioContextOptions | undefined
    class GeckoStrictAudioContext {
      sampleRate = 48000
      state = "running"
      destination = {}
      constructor(opts?: AudioContextOptions) {
        observedOptions = opts
        if (opts?.sampleRate && opts.sampleRate !== this.sampleRate) {
          throw new DOMException(
            "Connecting AudioNodes from AudioContexts with different sample-rate is currently not supported.",
            "NotSupportedError"
          )
        }
      }
      createMediaStreamSource() {
        return { connect: vi.fn(), disconnect: vi.fn() }
      }
      createScriptProcessor() {
        return activeProcessor
      }
      createGain() {
        return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }
      }
      resume() {
        return Promise.resolve()
      }
      close() {
        return Promise.resolve()
      }
    }
    Object.defineProperty(globalThis, "AudioContext", {
      value: GeckoStrictAudioContext,
      writable: true,
    })

    mockRequestRealtimeToken.mockResolvedValueOnce({
      err: new Error("offline"),
    })

    let dictation!: UseRealtimeDictationReturn
    let dispose!: () => void
    createRoot((rootDispose) => {
      dictation = useRealtimeDictation()
      dispose = rootDispose
    })

    await dictation.start("")
    flush()

    expect(observedOptions).toBeUndefined()
    expect(dictation.status()).toBe("fallback-recording")

    dispose()
  })

  it("accumulates rolling waveformSamples as audio frames arrive and retains them through finalizing", async () => {
    vi.useFakeTimers()
    try {
      let socket!: MockSocket
      mockRequestRealtimeToken.mockResolvedValueOnce({
        ok: {
          token: "sutkn_wave",
          modelId: "scribe_v3_live",
          wsUrl: "wss://api.elevenlabs.io/v1/speech-to-text/realtime",
          sampleRate: 16000,
          audioFormat: "pcm_16000",
          commitStrategy: "vad",
        },
      })

      let dictation!: UseRealtimeDictationReturn
      let dispose!: () => void
      createRoot((rootDispose) => {
        dictation = useRealtimeDictation({
          createSocket: (url) => {
            socket = new MockSocket(url)
            return socket
          },
          commitTimeoutMs: 500,
        })
        dispose = rootDispose
      })

      await dictation.start("")
      socket.openAndStart()
      emitMicFrame(0.3, 480)
      vi.advanceTimersByTime(255)
      flush()

      expect(dictation.waveformSamples().length).toBeGreaterThanOrEqual(3)
      expect(dictation.waveformSamples()[0]).toBeGreaterThan(0)

      const stopPromise = dictation.stop()
      flush()
      expect(dictation.status()).toBe("finalizing")
      // Waveform remains populated during finalizing so UI can cross-fade smoothly
      expect(dictation.waveformSamples().length).toBeGreaterThanOrEqual(3)

      socket.emitMessage({
        message_type: "committed_transcript",
        text: "Final wave.",
      })
      await stopPromise
      dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})
