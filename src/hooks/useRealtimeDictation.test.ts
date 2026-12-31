import { createRoot, flush } from "solid-js"
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import type { RealtimeSocketLike } from "@/lib/dictation/elevenLabsRealtimeClient"
import {
  LOW_CONFIDENCE_WARNING,
  NO_SPEECH_ERROR,
  TranscriptionEmptyError,
} from "@/lib/dictation/transcriptionErrors"
import type { RecordingSafekeeper } from "@/lib/dictation/recordingSafekeeper"
import {
  RECORDING_GONE_ERROR,
  RECORDING_UNREADABLE_ERROR,
  RECOVERED_NOTICE,
  useRealtimeDictation,
  type UseRealtimeDictationReturn,
} from "./useRealtimeDictation"

const mockRequestRealtimeToken = vi.fn()
const mockTranscribeAudio = vi.fn()
const mockIsNativePlatform = vi.fn(() => true)
const mockIsDesktopApp = vi.fn(() => false)

vi.mock("@/api/transcription", () => ({
  requestRealtimeTranscriptionToken: (...args: unknown[]) =>
    mockRequestRealtimeToken(...args),
  transcribeAudio: (...args: unknown[]) => mockTranscribeAudio(...args),
}))

const mockTranscribeSession = vi.fn()
const mockLoadRecordingPcm = vi.fn()
const mockDeleteRecording = vi.fn()
const mockMarkReleased = vi.fn()

vi.mock("@/api/dictationSessions", () => {
  class DictationChunksMissingError extends Error {}
  return {
    DictationChunksMissingError,
    transcribeDictationSession: (...args: unknown[]) =>
      mockTranscribeSession(...args),
    createDictationSession: vi.fn(),
    uploadDictationChunk: vi.fn(),
    deleteDictationSession: vi.fn(),
  }
})

vi.mock("@/lib/dictation/recordingStore", () => ({
  loadRecordingPcm: (...args: unknown[]) => mockLoadRecordingPcm(...args),
  deleteRecording: (...args: unknown[]) => mockDeleteRecording(...args),
  markReleased: (...args: unknown[]) => mockMarkReleased(...args),
  createRecording: vi.fn(),
  appendChunk: vi.fn(),
  markStopped: vi.fn(),
}))

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: 10, Medium: 15, Heavy: 20, Success: 25, Error: 30 },
  triggerHaptic: vi.fn(),
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mockIsNativePlatform(),
  isDesktopApp: () => mockIsDesktopApp(),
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

  describe("voice incident 2026-12-10: nothing is lost", () => {
    const startFallbackSession = async () => {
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
      // Dispose even when an assertion fails, so a failing case cannot leak
      // its recorder into the next test.
      onTestFinished(() => {
        dispose()
        // An early return must not leave a queued result for the next test.
        mockTranscribeAudio.mockReset()
      })
      await dictation.start("Draft")
      flush()
      emitMicFrame(0.25, 480)
      return { dictation, liveUpdates }
    }

    it("shows a clear error and keeps the recording when no words come back", async () => {
      const { dictation, liveUpdates } = await startFallbackSession()
      mockTranscribeAudio.mockResolvedValueOnce({
        err: new TranscriptionEmptyError(),
      })

      const result = await dictation.stop()
      flush()

      // Not a silent success: nothing is handed to send, the recorder stays
      // open with the reason, and the audio is still there to retry or attach.
      expect(result).toBeNull()
      expect(dictation.status()).toBe("post-recording")
      expect(dictation.error()).toBe(NO_SPEECH_ERROR)
      expect(dictation.getFallbackAudioFile()?.type).toBe("audio/wav")
      expect(liveUpdates.at(-1) ?? "Draft").toBe("Draft")
    })

    it("does not auto-send a low-confidence transcript and keeps the audio", async () => {
      const { dictation, liveUpdates } = await startFallbackSession()
      mockTranscribeAudio.mockResolvedValueOnce({
        ok: { text: "only a few words", lowConfidence: true },
      })

      const result = await dictation.stop()
      flush()

      expect(result).toBeNull()
      expect(dictation.status()).toBe("post-recording")
      expect(dictation.lowConfidence()).toBe(true)
      expect(dictation.error()).toBe(LOW_CONFIDENCE_WARNING)
      expect(dictation.getFallbackAudioFile()).toBeInstanceOf(File)
      expect(liveUpdates.at(-1)).toBe("Draft only a few words")

      // Keeping the text finalizes it and releases the audio.
      expect(dictation.acceptTranscript()).toBe("Draft only a few words")
      flush()
      expect(dictation.status()).toBe("idle")
      expect(dictation.lowConfidence()).toBe(false)
      expect(dictation.getFallbackAudioFile()).toBeNull()
    })

    it("a retry after a low-confidence result replaces the text instead of appending it", async () => {
      const { dictation, liveUpdates } = await startFallbackSession()
      mockTranscribeAudio.mockResolvedValueOnce({
        ok: { text: "only a few words", lowConfidence: true },
      })
      await dictation.stop()
      flush()

      mockTranscribeAudio.mockResolvedValueOnce({
        ok: { text: "the whole message this time" },
      })
      const retried = await dictation.retryBatchTranscribe()
      flush()

      expect(retried).toBe("Draft the whole message this time")
      expect(liveUpdates.at(-1)).toBe("Draft the whole message this time")
      expect(dictation.status()).toBe("idle")
      expect(dictation.getFallbackAudioFile()).toBeNull()
    })

    it("keeping a low-confidence transcript of a truncated recording still warns", async () => {
      mockRequestRealtimeToken.mockResolvedValueOnce({
        err: new Error("offline"),
      })
      let dictation!: UseRealtimeDictationReturn
      let dispose!: () => void
      createRoot((rootDispose) => {
        dictation = useRealtimeDictation({ maxFallbackSamples: 200 })
        dispose = rootDispose
      })
      onTestFinished(() => {
        dispose()
        mockTranscribeAudio.mockReset()
      })
      await dictation.start("")
      emitMicFrame(0.2, 480)
      emitMicFrame(0.2, 480) // exceeds the 200-sample cap -> truncated

      mockTranscribeAudio.mockResolvedValueOnce({
        ok: { text: "Retained portion", lowConfidence: true },
      })
      expect(await dictation.stop()).toBeNull()
      flush()
      expect(dictation.truncationWarning()).toContain("was cut off")

      expect(dictation.acceptTranscript()).toBe("Retained portion")
      flush()
      expect(dictation.truncationWarning()).toContain("was cut off")
    })

    it("discarding tentative text restores the pre-batch transcript and keeps the audio", async () => {
      const { dictation, liveUpdates } = await startFallbackSession()
      mockTranscribeAudio.mockResolvedValueOnce({
        ok: { text: "only a few words", lowConfidence: true },
      })
      await dictation.stop()
      flush()

      expect(dictation.discardBatchText()).toBe("Draft")
      flush()

      expect(liveUpdates.at(-1)).toBe("Draft")
      expect(dictation.lowConfidence()).toBe(false)
      expect(dictation.getFallbackAudioFile()).toBeInstanceOf(File)
    })

    it("a failed retry keeps the low-confidence text and the audio", async () => {
      const { dictation, liveUpdates } = await startFallbackSession()
      mockTranscribeAudio.mockResolvedValueOnce({
        ok: { text: "only a few words", lowConfidence: true },
      })
      await dictation.stop()
      flush()

      mockTranscribeAudio.mockResolvedValueOnce({
        err: new Error("Temporary server error"),
      })
      expect(await dictation.retryBatchTranscribe()).toBeNull()
      flush()

      expect(dictation.status()).toBe("post-recording")
      expect(dictation.lowConfidence()).toBe(true)
      expect(dictation.getFallbackAudioFile()).toBeInstanceOf(File)
      expect(liveUpdates.at(-1)).toBe("Draft only a few words")
    })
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

  it("points Desktop to system settings when the microphone is denied", async () => {
    mockIsNativePlatform.mockReturnValueOnce(false)
    mockIsDesktopApp.mockReturnValueOnce(true)
    navigator.mediaDevices.getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"))

    let dictation!: UseRealtimeDictationReturn
    let dispose!: () => void
    createRoot((rootDispose) => {
      dictation = useRealtimeDictation()
      dispose = rootDispose
    })

    await dictation.start("")
    flush()
    expect(dictation.error()).toBe(
      "Microphone access is disabled for Ditto. Enable it in your system settings, then try again."
    )
    expect(dictation.permissionError()?.canOpenSettings).toBe(false)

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
    expect(dictation.truncationWarning()).toContain("was cut off")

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

  describe("safekeeping: the recording outlives failures", () => {
    interface FakeKeeper {
      pushed: number
      finished: number
      discarded: number
      serverReleased: number
      session: { sessionId: string; chunkCount: number } | null
    }

    const makeKeeper = (
      session: FakeKeeper["session"] = null
    ): { keeper: RecordingSafekeeper; state: FakeKeeper } => {
      const state: FakeKeeper = {
        pushed: 0,
        finished: 0,
        discarded: 0,
        serverReleased: 0,
        session,
      }
      const keeper = {
        push: (pcm: Int16Array) => {
          state.pushed += pcm.length
        },
        finish: async () => {
          state.finished += 1
        },
        uploadedSession: async () => state.session,
        discard: () => {
          state.discarded += 1
        },
        releaseServerCopy: () => {
          state.serverReleased += 1
        },
        truncated: false,
        recordingId: "rec-1",
      } as unknown as RecordingSafekeeper
      return { keeper, state }
    }

    const startWithKeeper = async (
      keeper: RecordingSafekeeper,
      extra: { maxFallbackSamples?: number } = {}
    ) => {
      mockRequestRealtimeToken.mockResolvedValueOnce({
        err: new Error("Realtime transcription unavailable"),
      })
      let dictation!: UseRealtimeDictationReturn
      let dispose!: () => void
      createRoot((rootDispose) => {
        dictation = useRealtimeDictation({
          onLiveText: () => {},
          createSafekeeper: () => keeper,
          uploadDrainTimeoutMs: 50,
          ownerUid: () => "uid-1",
          ...extra,
        })
        dispose = rootDispose
      })
      let disposed = false
      const disposeOnce = () => {
        if (disposed) return
        disposed = true
        dispose()
      }
      onTestFinished(() => {
        disposeOnce()
        mockTranscribeAudio.mockReset()
        mockTranscribeSession.mockReset()
        mockLoadRecordingPcm.mockReset()
      })
      await dictation.start("Draft")
      flush()
      emitMicFrame(0.25, 480)
      return { dictation, dispose: disposeOnce }
    }

    it("feeds every captured frame to the safety copy", async () => {
      const { keeper, state } = makeKeeper()
      const { dictation } = await startWithKeeper(keeper)
      emitMicFrame(0.25, 480)
      expect(state.pushed).toBeGreaterThan(0)
      mockTranscribeAudio.mockResolvedValueOnce({ ok: { text: "done" } })
      await dictation.stop()
      expect(state.finished).toBe(1)
    })

    it("releases the copy only once the caller confirms the text landed", async () => {
      const { keeper, state } = makeKeeper()
      const { dictation } = await startWithKeeper(keeper)
      mockTranscribeAudio.mockResolvedValueOnce({ ok: { text: "all good" } })
      const text = await dictation.stop()
      expect(text).toBe("Draft all good")
      expect(state.discarded).toBe(0)
      dictation.releaseRecording()
      expect(state.discarded).toBe(1)
    })

    it("a detached recording is discarded even if delivery closed the recorder", async () => {
      const { keeper, state } = makeKeeper()
      const { dictation, dispose } = await startWithKeeper(keeper)
      mockTranscribeAudio.mockResolvedValueOnce({ ok: { text: "done" } })
      expect(await dictation.stop()).toBe("Draft done")
      const recording = dictation.detachRecording()
      // Delivery unmounts the recorder: its cleanup no longer owns the copy.
      dispose()
      expect(state.serverReleased).toBe(0)
      recording.discard()
      expect(state.discarded).toBe(1)
    })

    it("keeps the copy when the text never lands (recorder closed first)", async () => {
      const { keeper, state } = makeKeeper()
      const { dictation, dispose } = await startWithKeeper(keeper)
      mockTranscribeAudio.mockResolvedValueOnce({ ok: { text: "late" } })
      expect(await dictation.stop()).toBe("Draft late")
      dispose()
      expect(state.discarded).toBe(0)
      expect(state.serverReleased).toBe(1)
    })

    it("keeps the truncation signal a capped device copy recorded", async () => {
      let dictation!: UseRealtimeDictationReturn
      let dispose!: () => void
      createRoot((rootDispose) => {
        dictation = useRealtimeDictation({
          onLiveText: () => {},
          ownerUid: () => "uid-1",
        })
        dispose = rootDispose
      })
      onTestFinished(() => {
        dispose()
        mockTranscribeAudio.mockReset()
        mockLoadRecordingPcm.mockReset()
      })
      mockLoadRecordingPcm.mockResolvedValueOnce({
        chunks: [new Int16Array(1600)],
        truncated: true,
      })
      mockTranscribeAudio.mockResolvedValueOnce({ ok: { text: "start" } })
      expect(await dictation.restore("rec-cap")).toBe("start")
      expect(dictation.truncationWarning()).toContain("was cut off")
    })

    it("keeps the copy when transcription fails, and when the recorder unmounts after", async () => {
      const { keeper, state } = makeKeeper()
      const { dictation, dispose } = await startWithKeeper(keeper)
      mockTranscribeAudio.mockResolvedValueOnce({
        err: new Error("Temporary server error"),
      })
      expect(await dictation.stop()).toBeNull()
      flush()
      expect(dictation.status()).toBe("post-recording")
      dispose()
      expect(state.discarded).toBe(0)
    })

    it("keeps the copy when the recorder unmounts mid-recording", async () => {
      const { keeper, state } = makeKeeper()
      const { dispose } = await startWithKeeper(keeper)
      dispose()
      expect(state.finished).toBe(1)
      expect(state.discarded).toBe(0)
      expect(state.serverReleased).toBe(1)
    })

    it("shows no waveform from an earlier recording while restoring", async () => {
      const { keeper } = makeKeeper()
      const { dictation } = await startWithKeeper(keeper)
      emitMicFrame(0.5, 4800)
      flush()
      expect(dictation.waveformSamples().length).toBeGreaterThan(0)
      type Saved = { chunks: Int16Array[]; truncated: boolean }
      let release!: (value: Saved) => void
      mockLoadRecordingPcm.mockReturnValueOnce(
        new Promise<Saved>((resolve) => {
          release = resolve
        })
      )
      const restoring = dictation.restore("rec-2")
      flush()
      expect(dictation.status()).toBe("finalizing")
      expect(dictation.waveformSamples()).toEqual([])
      mockTranscribeAudio.mockResolvedValueOnce({ ok: { text: "ok" } })
      release({ chunks: [new Int16Array(1600)], truncated: false })
      expect(await restoring).toBe("ok")
    })

    it("discards the copy when recording is cancelled", async () => {
      const { keeper, state } = makeKeeper()
      const { dictation } = await startWithKeeper(keeper)
      dictation.cancel()
      expect(state.discarded).toBe(1)
    })

    it("keeps the device copy when a failed transcription is discarded", async () => {
      const { keeper, state } = makeKeeper()
      const { dictation } = await startWithKeeper(keeper)
      mockTranscribeAudio.mockResolvedValueOnce({
        err: new Error("Temporary server error"),
      })
      await dictation.stop()
      flush()
      expect(dictation.status()).toBe("post-recording")
      dictation.cancel()
      expect(state.discarded).toBe(0)
      // Recovery re-sends from the device, so the server copy goes.
      expect(state.serverReleased).toBe(1)
    })

    it("releases the copy when the recording is attached as audio", async () => {
      const { keeper, state } = makeKeeper()
      const { dictation } = await startWithKeeper(keeper)
      mockTranscribeAudio.mockResolvedValueOnce({
        err: new Error("Temporary server error"),
      })
      await dictation.stop()
      dictation.releaseRecording()
      dictation.cancel()
      expect(state.discarded).toBe(1)
    })

    it("falls back to the WAV on any session failure, and retries use the WAV", async () => {
      const { keeper } = makeKeeper({ sessionId: "sess-9", chunkCount: 4 })
      const { dictation } = await startWithKeeper(keeper)
      mockTranscribeSession.mockResolvedValueOnce({
        err: new Error("Transcription failed (HTTP 502)"),
      })
      mockTranscribeAudio.mockResolvedValueOnce({
        err: new Error("Temporary server error"),
      })
      expect(await dictation.stop()).toBeNull()
      expect(mockTranscribeAudio).toHaveBeenCalledTimes(1)
      mockTranscribeAudio.mockResolvedValueOnce({ ok: { text: "second try" } })
      expect(await dictation.retryBatchTranscribe()).toBe("Draft second try")
      expect(mockTranscribeSession).toHaveBeenCalledTimes(1)
    })

    it("does not upload the WAV when the daily limit is reached", async () => {
      const { keeper } = makeKeeper({ sessionId: "sess-9", chunkCount: 4 })
      const { dictation } = await startWithKeeper(keeper)
      mockTranscribeSession.mockResolvedValueOnce({
        err: Object.assign(new Error("internal"), {
          code: "daily_limit_reached",
        }),
      })
      expect(await dictation.stop()).toBeNull()
      flush()
      expect(dictation.error()).toBe(
        "You've reached today's limit for this. Try again tomorrow. Your recording is saved."
      )
      expect(dictation.status()).toBe("post-recording")
      expect(mockTranscribeAudio).not.toHaveBeenCalled()
    })

    it("does not upload the WAV for a session transcription that was cancelled", async () => {
      const { keeper } = makeKeeper({ sessionId: "sess-9", chunkCount: 4 })
      const { dictation } = await startWithKeeper(keeper)
      const pending = Promise.withResolvers<{ err: Error }>()
      const requested = Promise.withResolvers<void>()
      mockTranscribeSession.mockImplementationOnce(() => {
        requested.resolve()
        return pending.promise
      })
      const stopping = dictation.stop()
      await requested.promise
      dictation.cancel()
      pending.resolve({ err: new Error("Transcription failed (HTTP 502)") })
      expect(await stopping).toBeNull()
      expect(mockTranscribeAudio).not.toHaveBeenCalled()
    })

    it("treats no words from the session as the answer, without a WAV retry", async () => {
      const { keeper } = makeKeeper({ sessionId: "sess-9", chunkCount: 4 })
      const { dictation } = await startWithKeeper(keeper)
      mockTranscribeSession.mockResolvedValueOnce({
        err: new TranscriptionEmptyError(),
      })
      expect(await dictation.stop()).toBeNull()
      flush()
      expect(dictation.error()).toBe(NO_SPEECH_ERROR)
      expect(mockTranscribeAudio).not.toHaveBeenCalled()
    })

    it("does not warn of truncation when the full server copy was transcribed", async () => {
      const { keeper } = makeKeeper({ sessionId: "sess-9", chunkCount: 4 })
      // A tiny WAV buffer: the in-memory copy truncates, the server's did not.
      const { dictation } = await startWithKeeper(keeper, {
        maxFallbackSamples: 200,
      })
      emitMicFrame(0.25, 4800)
      mockTranscribeSession.mockResolvedValueOnce({ ok: { text: "whole" } })
      expect(await dictation.stop()).toBe("Draft whole")
      expect(dictation.truncationWarning()).toBeNull()
    })

    it("transcribes the uploaded session instead of re-sending the WAV", async () => {
      const { keeper } = makeKeeper({ sessionId: "sess-9", chunkCount: 4 })
      const { dictation } = await startWithKeeper(keeper)
      mockTranscribeSession.mockResolvedValueOnce({
        ok: { text: "from the server copy" },
      })
      const text = await dictation.stop()
      expect(text).toBe("Draft from the server copy")
      expect(mockTranscribeSession).toHaveBeenCalledWith("sess-9", 4)
      expect(mockTranscribeAudio).not.toHaveBeenCalled()
    })

    it("falls back to the WAV when the server is missing chunks", async () => {
      const { DictationChunksMissingError } =
        await import("@/api/dictationSessions")
      const { keeper } = makeKeeper({ sessionId: "sess-9", chunkCount: 4 })
      const { dictation } = await startWithKeeper(keeper)
      mockTranscribeSession.mockResolvedValueOnce({
        err: new DictationChunksMissingError(),
      })
      mockTranscribeAudio.mockResolvedValueOnce({ ok: { text: "from wav" } })
      const text = await dictation.stop()
      expect(text).toBe("Draft from wav")
      expect(mockTranscribeAudio).toHaveBeenCalledTimes(1)
      expect(mockTranscribeAudio.mock.calls[0]?.[0]).toBeInstanceOf(File)
    })

    it("restores a recording left on the device and transcribes it", async () => {
      let dictation!: UseRealtimeDictationReturn
      let dispose!: () => void
      createRoot((rootDispose) => {
        dictation = useRealtimeDictation({
          onLiveText: () => {},
          ownerUid: () => "uid-1",
        })
        dispose = rootDispose
      })
      onTestFinished(() => {
        dispose()
        mockTranscribeAudio.mockReset()
        mockLoadRecordingPcm.mockReset()
      })
      mockLoadRecordingPcm.mockResolvedValueOnce({
        chunks: [
          new Int16Array(16000).fill(800),
          new Int16Array(8000).fill(800),
        ],
        truncated: false,
      })
      mockTranscribeAudio.mockResolvedValueOnce({
        err: new Error("Temporary server error"),
      })
      expect(await dictation.restore("rec-7", "Draft")).toBeNull()
      flush()
      expect(mockLoadRecordingPcm).toHaveBeenCalledWith("rec-7", "uid-1")
      expect(dictation.status()).toBe("post-recording")
      expect(dictation.fallbackNotice()).toBe(RECOVERED_NOTICE)
      const wav = dictation.getFallbackAudioFile()
      expect(wav).toBeInstanceOf(File)
      // 44-byte header + 24,000 samples of 16-bit PCM.
      expect(wav?.size).toBe(44 + 24000 * 2)
      expect(mockDeleteRecording).not.toHaveBeenCalled()

      mockTranscribeAudio.mockResolvedValueOnce({ ok: { text: "recovered" } })
      expect(await dictation.retryBatchTranscribe()).toBe("Draft recovered")
      // Released once the caller has put the text in the composer.
      expect(mockMarkReleased).not.toHaveBeenCalled()
      dictation.releaseRecording()
      expect(mockMarkReleased).toHaveBeenCalledWith("rec-7")
    })

    it("says so when the recording is gone", async () => {
      let dictation!: UseRealtimeDictationReturn
      let dispose!: () => void
      createRoot((rootDispose) => {
        dictation = useRealtimeDictation({
          onLiveText: () => {},
          ownerUid: () => "uid-1",
        })
        dispose = rootDispose
      })
      onTestFinished(() => {
        dispose()
        mockLoadRecordingPcm.mockReset()
      })
      mockLoadRecordingPcm.mockResolvedValueOnce(null)
      expect(await dictation.restore("rec-missing")).toBeNull()
      flush()
      expect(dictation.status()).toBe("error")
      expect(dictation.error()).toBe(RECORDING_GONE_ERROR)
      expect(mockTranscribeAudio).not.toHaveBeenCalled()
    })

    it("says the copy is still there when storage cannot be read", async () => {
      let dictation!: UseRealtimeDictationReturn
      let dispose!: () => void
      createRoot((rootDispose) => {
        dictation = useRealtimeDictation({
          onLiveText: () => {},
          ownerUid: () => "uid-1",
        })
        dispose = rootDispose
      })
      onTestFinished(() => {
        dispose()
        mockLoadRecordingPcm.mockReset()
      })
      mockLoadRecordingPcm.mockResolvedValueOnce("unreadable")
      expect(await dictation.restore("rec-u")).toBeNull()
      flush()
      expect(dictation.error()).toBe(RECORDING_UNREADABLE_ERROR)
      dictation.cancel()
      expect(mockDeleteRecording).not.toHaveBeenCalled()
      expect(mockMarkReleased).not.toHaveBeenCalled()
    })

    it("keeps the device copy when cancelled while the tail is being written", async () => {
      const { keeper, state } = makeKeeper()
      // One tail write, however many times finish() is called.
      const tail = Promise.withResolvers<void>()
      const finishTail = () => tail.resolve()
      keeper.finish = () => tail.promise
      const { dictation } = await startWithKeeper(keeper)
      const stopping = dictation.stop()
      flush()
      expect(dictation.status()).toBe("finalizing")
      dictation.cancel()
      finishTail()
      expect(await stopping).toBeNull()
      expect(state.discarded).toBe(0)
    })

    it("never opens a recording without a signed-in owner", async () => {
      let dictation!: UseRealtimeDictationReturn
      let dispose!: () => void
      createRoot((rootDispose) => {
        dictation = useRealtimeDictation({ onLiveText: () => {} })
        dispose = rootDispose
      })
      onTestFinished(() => dispose())
      expect(await dictation.restore("rec-x")).toBeNull()
      expect(mockLoadRecordingPcm).not.toHaveBeenCalled()
      flush()
      expect(dictation.error()).toBe(RECORDING_GONE_ERROR)
    })

    it("keeps the saved recording when recovery is cancelled midway", async () => {
      let dictation!: UseRealtimeDictationReturn
      let dispose!: () => void
      createRoot((rootDispose) => {
        dictation = useRealtimeDictation({
          onLiveText: () => {},
          ownerUid: () => "uid-1",
        })
        dispose = rootDispose
      })
      onTestFinished(() => {
        dispose()
        mockLoadRecordingPcm.mockReset()
      })
      type Saved = { chunks: Int16Array[]; truncated: boolean }
      let release!: (value: Saved) => void
      mockLoadRecordingPcm.mockReturnValueOnce(
        new Promise<Saved>((resolve) => {
          release = resolve
        })
      )
      const restoring = dictation.restore("rec-3")
      flush()
      expect(dictation.status()).toBe("finalizing")
      dictation.cancel()
      release({ chunks: [new Int16Array(1600)], truncated: false })
      expect(await restoring).toBeNull()
      await Promise.resolve()
      expect(mockDeleteRecording).not.toHaveBeenCalled()
      expect(mockMarkReleased).not.toHaveBeenCalled()
      expect(mockTranscribeAudio).not.toHaveBeenCalled()
    })

    it("keeps the device copy when cancelled while waiting for uploads", async () => {
      const { keeper, state } = makeKeeper({ sessionId: "s", chunkCount: 1 })
      keeper.uploadedSession = () => new Promise(() => {})
      const { dictation } = await startWithKeeper(keeper)
      void dictation.stop()
      await vi.waitFor(() => {
        flush()
        expect(dictation.status()).toBe("finalizing")
      })
      dictation.cancel()
      expect(state.discarded).toBe(0)
      expect(state.serverReleased).toBe(1)
    })
  })
})
