import { cleanup, render } from "@solidjs/testing-library"
import { createComponent } from "solid-js/web"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "sonner-solid"
import { useLiveModeAudio } from "./useLiveModeAudio"

const mocks = vi.hoisted(() => ({
  micVadNew: vi.fn(),
}))

vi.mock("@ricky0123/vad-web", () => ({
  MicVAD: {
    new: mocks.micVadNew,
  },
}))

class MockAnalyserNode {
  fftSize = 0
  frequencyBinCount = 2
  getByteTimeDomainData = vi.fn((array: Uint8Array) => {
    array.fill(128)
  })
  disconnect = vi.fn()
}

class MockScriptProcessorNode {
  onaudioprocess: ((event: AudioProcessingEvent) => void) | null = null
  connect = vi.fn()
  disconnect = vi.fn()
}

class MockMediaStreamAudioSourceNode {
  connect = vi.fn()
}

class MockAudioContext {
  static instances: MockAudioContext[] = []

  destination = {}
  state: AudioContextState = "running"
  close = vi.fn(async () => {
    this.state = "closed"
  })

  constructor() {
    MockAudioContext.instances.push(this)
  }

  createMediaStreamSource = vi.fn(
    () =>
      new MockMediaStreamAudioSourceNode() as unknown as MediaStreamAudioSourceNode
  )
  createAnalyser = vi.fn(
    () => new MockAnalyserNode() as unknown as AnalyserNode
  )
  createScriptProcessor = vi.fn(
    () => new MockScriptProcessorNode() as unknown as ScriptProcessorNode
  )
}

function createMockMediaStream(): MediaStream {
  const tracks = [
    {
      enabled: true,
      stop: vi.fn(),
    },
  ]

  return {
    getAudioTracks: () => tracks,
    getTracks: () => tracks,
  } as unknown as MediaStream
}

function renderLiveModeAudio(): () => ReturnType<typeof useLiveModeAudio> {
  let audio!: ReturnType<typeof useLiveModeAudio>

  const Harness = () => {
    audio = useLiveModeAudio()
    return null
  }

  render(() => createComponent(Harness, {}))
  return () => audio
}

describe("useLiveModeAudio", () => {
  let getUserMedia: ReturnType<typeof vi.fn>
  let rafCallbacks: Map<number, FrameRequestCallback>
  let nextFrameId: number

  beforeEach(() => {
    getUserMedia = vi.fn(async () => createMockMediaStream())
    rafCallbacks = new Map()
    nextFrameId = 1
    MockAudioContext.instances = []

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia,
      },
    })
    Object.defineProperty(globalThis, "AudioContext", {
      configurable: true,
      value: MockAudioContext,
    })
    Object.defineProperty(globalThis, "requestAnimationFrame", {
      configurable: true,
      value: vi.fn((callback: FrameRequestCallback) => {
        const frameId = nextFrameId++
        rafCallbacks.set(frameId, callback)
        return frameId
      }),
    })
    Object.defineProperty(globalThis, "cancelAnimationFrame", {
      configurable: true,
      value: vi.fn((frameId: number) => {
        rafCallbacks.delete(frameId)
      }),
    })

    mocks.micVadNew.mockReset()
    vi.mocked(toast.info).mockClear()
  })

  afterEach(() => {
    cleanup()
  })

  it("falls back to continuous capture when VAD initialization fails", async () => {
    mocks.micVadNew.mockRejectedValue(new Error("missing wasm"))
    const audio = renderLiveModeAudio()

    const captureMode = await audio().startCapture({
      onAudioChunk: vi.fn(),
    })

    expect(captureMode).toBe("continuous")
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({
        sampleRate: 16000,
        channelCount: 1,
      }),
    })
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1)
    expect(toast.info).toHaveBeenCalledWith(
      "Voice activity detection unavailable",
      {
        description: "Using continuous audio capture for this session.",
      }
    )
  })

  it("does not restart the analyser frame after capture stops", async () => {
    mocks.micVadNew.mockRejectedValue(new Error("missing wasm"))
    const audio = renderLiveModeAudio()

    await audio().startCapture({
      onAudioChunk: vi.fn(),
    })

    const [frameId, frameCallback] = Array.from(rafCallbacks.entries())[0]
    audio().stopCapture()
    frameCallback(0)

    expect(cancelAnimationFrame).toHaveBeenCalledWith(frameId)
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1)
    expect(MockAudioContext.instances[0].close).toHaveBeenCalledOnce()
  })
})
