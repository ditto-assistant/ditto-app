import { createRoot } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { UseVoiceRecorderReturn } from "./useVoiceRecorder"
import { useVoiceRecorder } from "./useVoiceRecorder"

const mockTranscribeAudio = vi.fn()

vi.mock("@/api/transcription", () => ({
  transcribeAudio: (...args: unknown[]) => mockTranscribeAudio(...args),
}))

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: 10, Medium: 15, Heavy: 20, Success: 25, Error: 30 },
  triggerHaptic: vi.fn(),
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

    expect(recorder.phase().state).toBe("post-recording")
    expect(recorder.getAudioFile()).toBeInstanceOf(File)

    mockTranscribeAudio.mockResolvedValueOnce({
      err: "Transcription failed. You can still attach and send the recording.",
    })
    const failedAttempt = await recorder.transcribe()

    expect(failedAttempt).toBeNull()
    expect(recorder.phase().state).toBe("post-recording")
    expect(recorder.error()).toContain("attach and send the recording")
    expect(recorder.getAudioFile()).toBeInstanceOf(File)

    mockTranscribeAudio.mockResolvedValueOnce({ ok: { text: "retry worked" } })
    const success = await recorder.transcribe()

    expect(success).toBe("retry worked")
    expect(recorder.phase().state).toBe("idle")
    expect(recorder.error()).toBeNull()

    dispose?.()
  })
})
