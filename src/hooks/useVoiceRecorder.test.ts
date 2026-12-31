import { flush } from "solid-js"
import { createRoot } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  LOW_CONFIDENCE_RECORDING_WARNING,
  NO_SPEECH_ERROR,
  TranscriptionEmptyError,
} from "@/lib/dictation/transcriptionErrors"
import type { UseVoiceRecorderReturn } from "./useVoiceRecorder"
import { useVoiceRecorder } from "./useVoiceRecorder"

const mockTranscribeAudio = vi.fn()
const mockIsNativePlatform = vi.fn(() => true)
const mockIsDesktopApp = vi.fn(() => false)

vi.mock("@/api/transcription", () => ({
  transcribeAudio: (...args: unknown[]) => mockTranscribeAudio(...args),
}))

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: 10, Medium: 15, Heavy: 20, Success: 25, Error: 30 },
  triggerHaptic: vi.fn(),
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mockIsNativePlatform(),
  isDesktopApp: () => mockIsDesktopApp(),
}))

class MockMediaRecorder {
  static isTypeSupported = vi.fn(() => true)
  state: "inactive" | "recording" = "inactive"
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null

  start() {
    this.state = "recording"
  }

  stop() {
    this.state = "inactive"
    this.ondataavailable?.({
      data: new Blob(["audio"], { type: "audio/webm" }),
    })
    this.onstop?.()
  }
}

describe("useVoiceRecorder", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockIsNativePlatform.mockReturnValue(true)
    mockIsDesktopApp.mockReturnValue(false)

    const mockTrack = { stop: vi.fn() }
    const mockStream = {
      getTracks: () => [mockTrack],
    }

    const mockAnalyser = {
      fftSize: 0,
      frequencyBinCount: 8,
      getByteFrequencyData: (data: Uint8Array) => data.fill(0),
    }

    class MockAudioContext {
      createMediaStreamSource() {
        return { connect: vi.fn() }
      }

      createAnalyser() {
        return mockAnalyser
      }

      close() {
        return Promise.resolve()
      }
    }

    Object.defineProperty(globalThis, "MediaRecorder", {
      value: MockMediaRecorder,
      writable: true,
    })

    Object.defineProperty(globalThis, "AudioContext", {
      value: MockAudioContext,
      writable: true,
    })

    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      value: {
        getUserMedia: vi.fn().mockResolvedValue(mockStream),
      },
      configurable: true,
    })

    globalThis.requestAnimationFrame = vi.fn(() => 1)
    globalThis.cancelAnimationFrame = vi.fn()
  })

  it("keeps audio after failed transcription and clears error on successful retry", async () => {
    let recorder: UseVoiceRecorderReturn | undefined
    let dispose: (() => void) | undefined

    createRoot((rootDispose) => {
      recorder = useVoiceRecorder()
      dispose = rootDispose
    })

    if (!recorder) throw new Error("Failed to initialize recorder")

    await recorder.startRecording()
    recorder.stopRecording()

    flush()
    expect(recorder.phase().state).toBe("post-recording")
    flush()
    expect(recorder.getAudioFile()).toBeInstanceOf(File)

    mockTranscribeAudio.mockResolvedValueOnce({
      err: "Audio is too long to transcribe. You can attach and send it instead.",
    })
    const failedAttempt = await recorder.transcribe()

    flush()
    expect(failedAttempt).toBeNull()
    flush()
    expect(recorder.phase().state).toBe("post-recording")
    flush()
    expect(recorder.error()).toContain("Your audio has been saved")
    flush()
    expect(recorder.getAudioFile()).toBeInstanceOf(File)

    mockTranscribeAudio.mockResolvedValueOnce({ ok: { text: "retry worked" } })
    const success = await recorder.transcribe()

    flush()
    expect(success).toBe("retry worked")
    flush()
    expect(recorder.phase().state).toBe("idle")
    flush()
    expect(recorder.error()).toBeNull()

    dispose?.()
  })

  it("keeps audio and shows a clear error when transcription finds no words", async () => {
    let recorder: UseVoiceRecorderReturn | undefined
    let dispose: (() => void) | undefined
    createRoot((rootDispose) => {
      recorder = useVoiceRecorder()
      dispose = rootDispose
    })
    if (!recorder) throw new Error("Failed to initialize recorder")

    await recorder.startRecording()
    recorder.stopRecording()
    flush()

    mockTranscribeAudio.mockResolvedValueOnce({
      err: new TranscriptionEmptyError(),
    })
    const result = await recorder.transcribe()
    flush()

    expect(result).toBeNull()
    expect(recorder.phase().state).toBe("post-recording")
    expect(recorder.error()).toBe(NO_SPEECH_ERROR)
    expect(recorder.getAudioFile()).toBeInstanceOf(File)

    dispose?.()
  })

  it("keeps audio instead of inserting a low-confidence transcript", async () => {
    let recorder: UseVoiceRecorderReturn | undefined
    let dispose: (() => void) | undefined
    createRoot((rootDispose) => {
      recorder = useVoiceRecorder()
      dispose = rootDispose
    })
    if (!recorder) throw new Error("Failed to initialize recorder")

    await recorder.startRecording()
    recorder.stopRecording()
    flush()

    mockTranscribeAudio.mockResolvedValueOnce({
      ok: { text: "a few words", lowConfidence: true },
    })
    const result = await recorder.transcribe()
    flush()

    expect(result).toBeNull()
    expect(recorder.phase().state).toBe("post-recording")
    expect(recorder.error()).toBe(LOW_CONFIDENCE_RECORDING_WARNING)
    expect(recorder.getAudioFile()).toBeInstanceOf(File)

    dispose?.()
  })

  it("gives Desktop app-level guidance after microphone denial", async () => {
    mockIsNativePlatform.mockReturnValue(false)
    mockIsDesktopApp.mockReturnValue(true)
    navigator.mediaDevices.getUserMedia = vi
      .fn()
      .mockRejectedValue(new DOMException("Denied", "NotAllowedError"))
    let recorder!: UseVoiceRecorderReturn
    const dispose = createRoot((dispose) => {
      recorder = useVoiceRecorder()
      return dispose
    })
    await recorder.startRecording()
    flush()
    expect(recorder.phase().state).toBe("idle")
    expect(recorder.error()).toBe(
      "Microphone access is disabled for Ditto. Enable it in your system settings, then try again."
    )
    expect(recorder.permissionError()?.canOpenSettings).toBe(false)
    dispose()
  })

  it("exposes structured recovery after microphone permission is denied", async () => {
    navigator.mediaDevices.getUserMedia = vi
      .fn()
      .mockRejectedValue(new DOMException("Denied", "NotAllowedError"))
    let recorder: UseVoiceRecorderReturn | undefined
    let dispose: (() => void) | undefined

    createRoot((rootDispose) => {
      recorder = useVoiceRecorder()
      dispose = rootDispose
    })

    if (!recorder) throw new Error("Failed to initialize recorder")

    await recorder.startRecording()

    flush()
    expect(recorder.phase().state).toBe("idle")
    flush()
    expect(recorder.error()).toContain("Microphone access")
    flush()
    expect(recorder.permissionError()).toMatchObject({
      reason: "denied",
      canOpenSettings: true,
    })

    dispose?.()
  })
})
