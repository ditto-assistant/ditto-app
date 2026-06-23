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
  smoothingTimeConstant = 0
  frequencyBinCount = 2
  connect = vi.fn()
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

class MockAudioBuffer {
  duration = 0.1
  copyToChannel = vi.fn()
}

class MockAudioBufferSourceNode {
  buffer: AudioBuffer | null = null
  connect = vi.fn()
  start = vi.fn()
  onended: (() => void) | null = null
}

class MockAudioContext {
  static instances: MockAudioContext[] = []

  destination = {}
  currentTime = 0
  state: AudioContextState = "running"
  createdAnalysers: MockAnalyserNode[] = []
  createdSources: MockAudioBufferSourceNode[] = []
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
  createAnalyser = vi.fn(() => {
    const analyser = new MockAnalyserNode()
    this.createdAnalysers.push(analyser)
    return analyser as unknown as AnalyserNode
  })
  createScriptProcessor = vi.fn(
    () => new MockScriptProcessorNode() as unknown as ScriptProcessorNode
  )
  createBuffer = vi.fn(() => new MockAudioBuffer() as unknown as AudioBuffer)
  createBufferSource = vi.fn(() => {
    const source = new MockAudioBufferSourceNode()
    this.createdSources.push(source)
    return source as unknown as AudioBufferSourceNode
  })
}

type MockVadOptions = {
  submitUserSpeechOnPause: boolean
  getStream: () => Promise<MediaStream>
  onFrameProcessed: (
    probabilities: unknown,
    frame: Float32Array
  ) => void | Promise<void>
  onSpeechStart: () => void | Promise<void>
  onSpeechRealStart: () => void | Promise<void>
  onSpeechEnd: () => void | Promise<void>
}

type MockVad = {
  start: ReturnType<typeof vi.fn>
  pause: ReturnType<typeof vi.fn>
  destroy: ReturnType<typeof vi.fn>
}

let lastAudioTracks: Array<{
  enabled: boolean
  stop: ReturnType<typeof vi.fn>
}>
let lastMockVad: MockVad | null = null

function createMockMediaStream(): MediaStream {
  const tracks = [
    {
      enabled: true,
      stop: vi.fn(),
    },
  ]
  lastAudioTracks = tracks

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

function frame(value: number): Float32Array {
  return new Float32Array([value, value])
}

function base64PCM(...samples: number[]): string {
  const int16 = new Int16Array(samples)
  const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength)
  let binary = ""
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

function mockSuccessfulVad(): () => MockVadOptions {
  let options!: MockVadOptions

  mocks.micVadNew.mockImplementation(async (newOptions: MockVadOptions) => {
    options = newOptions
    lastMockVad = {
      start: vi.fn(async () => {
        await options.getStream()
      }),
      pause: vi.fn(async () => {}),
      destroy: vi.fn(async () => {}),
    }
    return lastMockVad
  })

  return () => options
}

function createCaptureHandlers() {
  const events: string[] = []
  return {
    events,
    handlers: {
      onAudioChunk: vi.fn(() => events.push("audio")),
      onActivityStart: vi.fn(() => events.push("start")),
      onActivityEnd: vi.fn(() => events.push("end")),
    },
  }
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
    lastAudioTracks = []
    lastMockVad = null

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

  it("commits pending VAD speech when muted after speech start", async () => {
    const getVadOptions = mockSuccessfulVad()
    const audio = renderLiveModeAudio()
    const { events, handlers } = createCaptureHandlers()

    const captureMode = await audio().startCapture(handlers)
    getVadOptions().onFrameProcessed({}, frame(0.1))
    getVadOptions().onSpeechStart()

    audio().toggleMute()

    expect(captureMode).toBe("client_vad")
    expect(getVadOptions().submitUserSpeechOnPause).toBe(true)
    expect(events).toEqual(["start", "audio", "end"])
    expect(lastMockVad?.pause).not.toHaveBeenCalled()
    expect(lastAudioTracks[0].enabled).toBe(false)
  })

  it("ends active VAD speech when muted during speech", async () => {
    const getVadOptions = mockSuccessfulVad()
    const audio = renderLiveModeAudio()
    const { events, handlers } = createCaptureHandlers()

    await audio().startCapture(handlers)
    getVadOptions().onFrameProcessed({}, frame(0.1))
    getVadOptions().onSpeechStart()
    getVadOptions().onSpeechRealStart()
    events.length = 0

    audio().toggleMute()

    expect(events).toEqual(["end"])
    expect(lastMockVad?.pause).not.toHaveBeenCalled()
    expect(lastAudioTracks[0].enabled).toBe(false)
  })

  it("mutes idle VAD capture without pausing stream or sending activity markers", async () => {
    mockSuccessfulVad()
    const audio = renderLiveModeAudio()
    const { events, handlers } = createCaptureHandlers()

    await audio().startCapture(handlers)

    audio().toggleMute()

    expect(events).toEqual([])
    expect(lastMockVad?.pause).not.toHaveBeenCalled()
    expect(lastAudioTracks[0].enabled).toBe(false)
  })

  it("unmutes VAD capture without restarting the VAD instance", async () => {
    mockSuccessfulVad()
    const audio = renderLiveModeAudio()

    await audio().startCapture({
      onAudioChunk: vi.fn(),
    })

    audio().toggleMute()
    audio().toggleMute()

    expect(lastMockVad?.pause).not.toHaveBeenCalled()
    expect(lastMockVad?.start).toHaveBeenCalledTimes(1)
    expect(lastAudioTracks[0].enabled).toBe(true)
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

  it("drives amplitude from audible playback frames", () => {
    const audio = renderLiveModeAudio()

    audio().playPCM(base64PCM(0, 12000, -12000, 0))

    expect(audio().isPlayingBack()).toBe(true)

    const context = MockAudioContext.instances[0]
    const playbackAnalyser = context.createdAnalysers[0]
    playbackAnalyser.getByteTimeDomainData.mockImplementation(
      (array: Uint8Array) => {
        array[0] = 128
        array[1] = 204
      }
    )

    const frameCallback = Array.from(rafCallbacks.values())[0]
    frameCallback(0)

    expect(context.createdSources[0].connect).toHaveBeenCalledWith(
      playbackAnalyser
    )
    expect(audio().amplitude()).toBeGreaterThan(0)

    context.createdSources[0].onended?.()

    expect(audio().isPlayingBack()).toBe(false)
    expect(audio().amplitude()).toBe(0)
  })
})
