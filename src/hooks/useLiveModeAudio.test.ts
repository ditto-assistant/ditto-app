import { flush } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { createComponent } from "@solidjs/web"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "@/lib/toast"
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
  static instances: MockAnalyserNode[] = []

  fftSize = 0
  frequencyBinCount = 2
  getByteTimeDomainData = vi.fn((array: Uint8Array) => {
    array.fill(128)
  })
  connect = vi.fn()
  disconnect = vi.fn()

  constructor() {
    MockAnalyserNode.instances.push(this)
  }
}

class MockAudioBuffer {
  copyToChannel = vi.fn()

  constructor(public readonly duration: number) {}
}

class MockAudioBufferSourceNode {
  static instances: MockAudioBufferSourceNode[] = []

  buffer: AudioBuffer | null = null
  onended: (() => void) | null = null
  connect = vi.fn()
  start = vi.fn()
  stop = vi.fn()

  constructor() {
    MockAudioBufferSourceNode.instances.push(this)
  }

  finish(): void {
    this.onended?.()
  }
}

class MockScriptProcessorNode {
  onaudioprocess: ((event: AudioProcessingEvent) => void) | null = null
  connect = vi.fn()
  disconnect = vi.fn()
}

class MockMediaStreamAudioSourceNode {
  disconnect = vi.fn()
  connect = vi.fn()
}

class MockAudioContext {
  static instances: MockAudioContext[] = []

  destination = {}
  state: AudioContextState = "running"
  currentTime = 10
  private listeners = new Map<string, Set<() => void>>()
  resume = vi.fn(async () => {
    if (this.state !== "closed") this.state = "running"
  })
  close = vi.fn(async () => {
    this.state = "closed"
  })
  addEventListener = vi.fn((event: string, listener: () => void) => {
    let set = this.listeners.get(event)
    if (!set) {
      set = new Set()
      this.listeners.set(event, set)
    }
    set.add(listener)
  })
  removeEventListener = vi.fn((event: string, listener: () => void) => {
    this.listeners.get(event)?.delete(listener)
  })

  emitStateChange(nextState: string): void {
    this.state = nextState as AudioContextState
    for (const listener of this.listeners.get("statechange") ?? []) {
      listener()
    }
  }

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
  createBuffer = vi.fn(
    (_channels: number, length: number, sampleRate: number) =>
      new MockAudioBuffer(length / sampleRate) as unknown as AudioBuffer
  )
  createBufferSource = vi.fn(
    () => new MockAudioBufferSourceNode() as unknown as AudioBufferSourceNode
  )
}

type MockVadOptions = {
  redemptionMs: number
  maxSpeechPauseMs: number
  submitUserSpeechOnPause: boolean
  onnxWASMBasePath: string
  ortConfig?: (ort: {
    env: { wasm: { wasmPaths?: string | { mjs?: string; wasm?: string } } }
  }) => void
  getStream: () => Promise<MediaStream>
  pauseStream?: (stream: MediaStream) => Promise<void>
  resumeStream?: (stream: MediaStream) => Promise<MediaStream>
  onFrameProcessed: (
    probabilities: unknown,
    frame: Float32Array
  ) => void | Promise<void>
  onSpeechStart: () => void | Promise<void>
  onSpeechRealStart: () => void | Promise<void>
  onSpeechEnd: () => void | Promise<void>
}

type MockVad = {
  setOptions: ReturnType<typeof vi.fn>
  resetSpeech: ReturnType<typeof vi.fn>
  start: ReturnType<typeof vi.fn>
  pause: ReturnType<typeof vi.fn>
  destroy: ReturnType<typeof vi.fn>
}

let lastAudioTracks: Array<{
  enabled: boolean
  readyState: MediaStreamTrackState
  stop: ReturnType<typeof vi.fn>
  addEventListener: ReturnType<typeof vi.fn>
  removeEventListener: ReturnType<typeof vi.fn>
  emitEnded: () => void
}>
let lastMockVad: MockVad | null = null

function createMockMediaStream(): MediaStream {
  const endedListeners = new Set<() => void>()
  const track = {
    enabled: true,
    readyState: "live" as MediaStreamTrackState,
    stop: vi.fn(() => {
      track.readyState = "ended"
    }),
    addEventListener: vi.fn((event: string, listener: () => void) => {
      if (event === "ended") endedListeners.add(listener)
    }),
    removeEventListener: vi.fn((event: string, listener: () => void) => {
      if (event === "ended") endedListeners.delete(listener)
    }),
    emitEnded: () => {
      track.readyState = "ended"
      for (const listener of endedListeners) listener()
    },
  }
  const tracks = [track]
  lastAudioTracks = tracks

  return {
    getAudioTracks: () => tracks,
    getTracks: () => tracks,
  } as unknown as MediaStream
}

function renderLiveModeAudio(
  handlers?: Parameters<typeof useLiveModeAudio>[0]
): () => ReturnType<typeof useLiveModeAudio> {
  let audio!: ReturnType<typeof useLiveModeAudio>

  const Harness = () => {
    audio = useLiveModeAudio(handlers)
    return null
  }

  render(() => createComponent(Harness, {}))
  return () => audio
}

function frame(value: number): Float32Array {
  return new Float32Array([value, value])
}

function pcmBase64(values: number[]): string {
  const pcm = new Int16Array(values)
  return btoa(String.fromCharCode(...new Uint8Array(pcm.buffer)))
}

function mockSuccessfulVad(): () => MockVadOptions {
  let options!: MockVadOptions

  mocks.micVadNew.mockImplementation(async (newOptions: MockVadOptions) => {
    options = newOptions
    let activeStream: MediaStream | null = null
    let paused = false
    lastMockVad = {
      setOptions: vi.fn(),
      resetSpeech: vi.fn(),
      start: vi.fn(async () => {
        if (paused && activeStream && options.resumeStream) {
          paused = false
          activeStream = await options.resumeStream(activeStream)
          return
        }
        paused = false
        activeStream = await options.getStream()
      }),
      pause: vi.fn(async () => {
        paused = true
        if (activeStream && options.pauseStream) {
          await options.pauseStream(activeStream)
        }
      }),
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

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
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
    MockAnalyserNode.instances = []
    MockAudioBufferSourceNode.instances = []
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

  it("waits longer for a speaker who pauses, and keeps that for the next call", async () => {
    const getOptions = mockSuccessfulVad()
    const audio = renderLiveModeAudio()
    const { handlers } = createCaptureHandlers()
    await audio().startCapture(handlers)
    const options = getOptions()
    expect(options.redemptionMs).toBe(600)
    const hear = (frames: number, isSpeech: number) => {
      for (let n = 0; n < frames; n++)
        void options.onFrameProcessed({ isSpeech }, frame(0.1))
    }

    void options.onSpeechRealStart()
    hear(12, 0.9)
    hear(25, 0.1)
    void options.onSpeechEnd()
    expect(lastMockVad?.setOptions).not.toHaveBeenCalled()
    void options.onSpeechRealStart()
    hear(12, 0.9)
    expect(lastMockVad?.setOptions).toHaveBeenCalledExactlyOnceWith({
      redemptionMs: 1000,
    })

    audio().stopCapture()
    await audio().startCapture(handlers)
    expect(getOptions().redemptionMs).toBe(1000)
  })

  it("falls back to continuous capture when VAD initialization fails", async () => {
    mocks.micVadNew.mockRejectedValue(new Error("missing wasm"))
    const audio = renderLiveModeAudio()

    const captureMode = await audio().startCapture({
      onAudioChunk: vi.fn(),
    })

    flush()
    expect(captureMode).toBe("continuous")
    flush()
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({
        sampleRate: 16000,
        channelCount: 1,
      }),
    })
    flush()
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1)
    flush()
    expect(toast.info).toHaveBeenCalledWith(
      "Voice activity detection unavailable",
      {
        description: "Using continuous audio capture for this session.",
      }
    )
  })

  it.each(["stop", "unmount"])(
    "stops a late permission stream after %s without fallback",
    async (action) => {
      const pending = deferred<MediaStream>()
      getUserMedia.mockReturnValueOnce(pending.promise)
      const getOptions = mockSuccessfulVad()
      const audio = renderLiveModeAudio()
      const { handlers } = createCaptureHandlers()
      const start = audio().startCapture(handlers)
      const rejected = expect(start).rejects.toMatchObject({
        name: "AbortError",
      })
      await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce())
      if (action === "stop") audio().stopCapture()
      else cleanup()
      const stream = createMockMediaStream()
      const tracks = stream.getTracks()
      pending.resolve(stream)
      await rejected
      await vi.waitFor(() =>
        expect(lastMockVad?.destroy).toHaveBeenCalledOnce()
      )
      tracks.forEach((track) => expect(track.stop).toHaveBeenCalled())
      getOptions().onSpeechRealStart()
      getOptions().onFrameProcessed({}, frame(0.9))
      flush()
      expect(handlers.onAudioChunk).not.toHaveBeenCalled()
      flush()
      expect(audio().amplitude()).toBe(0)
      flush()
      expect(getUserMedia).toHaveBeenCalledOnce()
      flush()
      expect(toast.info).not.toHaveBeenCalled()
    }
  )

  it("destroys a late loaded VAD model without opening the microphone", async () => {
    const pending = deferred<MockVad>()
    mocks.micVadNew.mockReturnValueOnce(pending.promise)
    const audio = renderLiveModeAudio()
    const start = audio().startCapture({ onAudioChunk: vi.fn() })
    const rejected = expect(start).rejects.toMatchObject({ name: "AbortError" })
    await vi.waitFor(() => expect(mocks.micVadNew).toHaveBeenCalledOnce())
    audio().stopCapture()
    const vad = {
      setOptions: vi.fn(),
      resetSpeech: vi.fn(),
      start: vi.fn(),
      pause: vi.fn(),
      destroy: vi.fn(async () => {}),
    }
    pending.resolve(vad)
    await rejected
    await vi.waitFor(() => expect(vad.destroy).toHaveBeenCalledOnce())
    flush()
    expect(vad.start).not.toHaveBeenCalled()
    flush()
    expect(getUserMedia).not.toHaveBeenCalled()
    flush()
    expect(toast.info).not.toHaveBeenCalled()
  })

  it("keeps a newer capture alive when the canceled permission resolves last", async () => {
    const pending = deferred<MediaStream>()
    getUserMedia.mockReturnValueOnce(pending.promise)
    const firstOptions = mockSuccessfulVad()
    const audio = renderLiveModeAudio()
    const first = createCaptureHandlers()
    const oldStart = audio().startCapture(first.handlers)
    const rejected = expect(oldStart).rejects.toMatchObject({
      name: "AbortError",
    })
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce())
    const oldOptions = firstOptions()
    const newOptions = mockSuccessfulVad()
    const next = createCaptureHandlers()
    await audio().startCapture(next.handlers)
    const activeTracks = lastAudioTracks
    const lateStream = createMockMediaStream()
    pending.resolve(lateStream)
    await rejected
    flush()
    expect(activeTracks[0].stop).not.toHaveBeenCalled()
    flush()
    expect(lateStream.getTracks()[0].stop).toHaveBeenCalled()
    oldOptions.onSpeechRealStart()
    oldOptions.onFrameProcessed({}, frame(0.9))
    flush()
    expect(first.events).toEqual([])
    newOptions().onSpeechRealStart()
    newOptions().onFrameProcessed({}, frame(0.9))
    flush()
    expect(next.events).toEqual(["start", "audio"])
    audio().stopCapture()
    flush()
    expect(activeTracks[0].stop).toHaveBeenCalled()
  })

  it("waits for in-flight VAD node setup before destroying it, stopping tracks immediately", async () => {
    const setup = deferred<void>()
    const vad = {
      resetSpeech: vi.fn(),
      start: vi.fn(),
      pause: vi.fn(),
      destroy: vi.fn(async () => {}),
    }
    mocks.micVadNew.mockImplementation(async (options: MockVadOptions) => {
      vad.start.mockImplementation(async () => {
        await options.getStream()
        await setup.promise
      })
      return vad
    })
    const audio = renderLiveModeAudio()
    const start = audio().startCapture({ onAudioChunk: vi.fn() })
    const rejected = expect(start).rejects.toMatchObject({ name: "AbortError" })
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce())
    audio().stopCapture()
    flush()
    expect(lastAudioTracks[0].stop).toHaveBeenCalled()
    flush()
    expect(vad.destroy).not.toHaveBeenCalled()
    setup.resolve()
    await rejected
    await vi.waitFor(() => expect(vad.destroy).toHaveBeenCalledOnce())
  })

  it("treats a canceled permission failure as stale capture without fallback", async () => {
    const pending = deferred<MediaStream>()
    getUserMedia.mockReturnValueOnce(pending.promise)
    mockSuccessfulVad()
    const audio = renderLiveModeAudio()
    const start = audio().startCapture({ onAudioChunk: vi.fn() })
    const rejected = expect(start).rejects.toMatchObject({ name: "AbortError" })
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce())
    audio().stopCapture()
    pending.reject(new DOMException("Permission denied", "NotAllowedError"))
    await rejected
    flush()
    expect(getUserMedia).toHaveBeenCalledOnce()
    flush()
    expect(toast.info).not.toHaveBeenCalled()
  })

  it("does not retry permission/device failures as VAD fallback", async () => {
    mockSuccessfulVad()
    const denied = new DOMException(
      "private technical detail",
      "NotAllowedError"
    )
    getUserMedia.mockRejectedValue(denied)
    const audio = renderLiveModeAudio()
    await expect(audio().startCapture({ onAudioChunk: vi.fn() })).rejects.toBe(
      denied
    )
    flush()
    expect(getUserMedia).toHaveBeenCalledOnce()
    flush()
    expect(toast.info).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(lastMockVad?.destroy).toHaveBeenCalledOnce())
  })

  it("stops a late continuous stream without installing audio nodes", async () => {
    mocks.micVadNew.mockRejectedValue(new Error("missing wasm"))
    const pending = deferred<MediaStream>()
    getUserMedia.mockReturnValueOnce(pending.promise)
    const audio = renderLiveModeAudio()
    const start = audio().startCapture({ onAudioChunk: vi.fn() })
    const rejected = expect(start).rejects.toMatchObject({ name: "AbortError" })
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce())
    audio().stopCapture()
    pending.resolve(createMockMediaStream())
    await rejected
    flush()
    expect(lastAudioTracks[0].stop).toHaveBeenCalled()
    flush()
    expect(MockAudioContext.instances).toHaveLength(0)
    flush()
    expect(requestAnimationFrame).not.toHaveBeenCalled()
  })

  it("loads the ONNX runtime through Vite-managed asset URLs", async () => {
    const getVadOptions = mockSuccessfulVad()
    const audio = renderLiveModeAudio()

    await audio().startCapture({ onAudioChunk: vi.fn() })

    const ort: Parameters<NonNullable<MockVadOptions["ortConfig"]>>[0] = {
      env: { wasm: {} },
    }
    getVadOptions().ortConfig?.(ort)

    flush()
    expect(getVadOptions().ortConfig).toBeTypeOf("function")
    flush()
    expect(ort.env.wasm.wasmPaths).toEqual({
      mjs: expect.stringContaining("ort-wasm-simd-threaded.mjs"),
      wasm: expect.stringContaining("ort-wasm-simd-threaded.wasm"),
    })
    flush()
    expect(ort.env.wasm.wasmPaths).not.toEqual({
      mjs: "/vad/ort-wasm-simd-threaded.mjs",
      wasm: "/vad/ort-wasm-simd-threaded.wasm",
    })
  })

  it("commits pending VAD speech when muted after speech start", async () => {
    const getVadOptions = mockSuccessfulVad()
    const audio = renderLiveModeAudio()
    const { events, handlers } = createCaptureHandlers()

    const captureMode = await audio().startCapture(handlers)
    getVadOptions().onFrameProcessed({}, frame(0.1))
    getVadOptions().onSpeechStart()

    audio().toggleMute()

    flush()
    expect(captureMode).toBe("client_vad")
    flush()
    expect(getVadOptions().submitUserSpeechOnPause).toBe(true)
    flush()
    expect(getVadOptions().maxSpeechPauseMs).toBe(1800)
    flush()
    expect(lastMockVad?.resetSpeech).toHaveBeenCalledOnce()
    flush()
    expect(events).toEqual(["start", "audio", "end"])
    flush()
    expect(lastMockVad?.pause).not.toHaveBeenCalled()
    flush()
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

    flush()
    expect(events).toEqual(["end"])
    flush()
    expect(lastMockVad?.pause).not.toHaveBeenCalled()
    flush()
    expect(lastAudioTracks[0].enabled).toBe(false)
  })

  it("mutes idle VAD capture without pausing stream or sending activity markers", async () => {
    mockSuccessfulVad()
    const audio = renderLiveModeAudio()
    const { events, handlers } = createCaptureHandlers()

    await audio().startCapture(handlers)

    audio().toggleMute()

    flush()
    expect(events).toEqual([])
    flush()
    expect(lastMockVad?.pause).not.toHaveBeenCalled()
    flush()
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

    flush()
    expect(lastMockVad?.pause).not.toHaveBeenCalled()
    flush()
    expect(lastMockVad?.start).toHaveBeenCalledTimes(1)
    flush()
    expect(lastMockVad?.resetSpeech).toHaveBeenCalledOnce()
    flush()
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

    flush()
    expect(cancelAnimationFrame).toHaveBeenCalledWith(frameId)
    flush()
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1)
    flush()
    expect(MockAudioContext.instances[0].close).toHaveBeenCalledOnce()
  })

  it("silences queued Ditto audio locally on a confirmed barge-in", async () => {
    const getVadOptions = mockSuccessfulVad()
    const onPlaybackEnd = vi.fn()
    const audio = renderLiveModeAudio({ onPlaybackEnd })
    const { events, handlers } = createCaptureHandlers()
    await audio().startCapture(handlers)

    // The reply has finished generating, so Gemini will never send an
    // interrupt for it, but seconds of it are still queued to play.
    audio().playPCM(pcmBase64([0, 1000, -1000, 0]))
    audio().playPCM(pcmBase64([0, 2000, -2000, 0]))
    const queued = [...MockAudioBufferSourceNode.instances]
    flush()
    expect(audio().isPlaying()).toBe(true)

    getVadOptions().onSpeechStart()
    getVadOptions().onSpeechRealStart()
    for (let i = 0; i < 8; i++)
      getVadOptions().onFrameProcessed({ isSpeech: 0.9 }, frame(0.2))

    flush()
    expect(events[0]).toBe("start")
    flush()
    expect(queued.every((source) => source.stop.mock.calls.length === 1)).toBe(
      true
    )
    flush()
    expect(audio().isPlaying()).toBe(false)
    flush()
    expect(onPlaybackEnd).toHaveBeenCalledOnce()
  })

  it("keeps Ditto talking through a short noise blip while it is audible", async () => {
    const getVadOptions = mockSuccessfulVad()
    const audio = renderLiveModeAudio()
    const { events, handlers } = createCaptureHandlers()
    await audio().startCapture(handlers)
    audio().playPCM(pcmBase64([0, 1000, -1000, 0]))
    const queued = MockAudioBufferSourceNode.instances[0]

    getVadOptions().onSpeechStart()
    getVadOptions().onSpeechRealStart()
    getVadOptions().onFrameProcessed({ isSpeech: 0.9 }, frame(0.2))
    getVadOptions().onFrameProcessed({ isSpeech: 0.2 }, frame(0.1))
    getVadOptions().onSpeechEnd()

    flush()
    expect(events).toEqual([])
    flush()
    expect(queued.stop).not.toHaveBeenCalled()
    flush()
    expect(audio().isPlaying()).toBe(true)
  })

  it("still requires confirmation in a gap between streamed reply chunks", async () => {
    const getVadOptions = mockSuccessfulVad()
    const audio = renderLiveModeAudio()
    const { events, handlers } = createCaptureHandlers()
    await audio().startCapture(handlers)
    audio().playPCM(pcmBase64([0, 1000, -1000, 0]))
    // The queue runs dry before the next chunk of a still-generating reply.
    MockAudioBufferSourceNode.instances[0].finish()
    flush()
    expect(audio().isPlaying()).toBe(false)

    getVadOptions().onSpeechStart()
    getVadOptions().onSpeechRealStart()
    getVadOptions().onFrameProcessed({ isSpeech: 0.9 }, frame(0.2))
    getVadOptions().onSpeechEnd()

    flush()
    expect(events).toEqual([])
  })

  it("needs no confirmation once the gap grace has passed", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000)
    const getVadOptions = mockSuccessfulVad()
    const audio = renderLiveModeAudio()
    const { events, handlers } = createCaptureHandlers()
    await audio().startCapture(handlers)
    audio().playPCM(pcmBase64([0, 1000, -1000, 0]))
    MockAudioBufferSourceNode.instances[0].finish()
    now.mockReturnValue(1600)

    getVadOptions().onSpeechStart()
    getVadOptions().onSpeechRealStart()

    flush()
    expect(events).toEqual(["start"])
    now.mockRestore()
  })

  it("needs no confirmation right after a deliberate flush", async () => {
    const getVadOptions = mockSuccessfulVad()
    const audio = renderLiveModeAudio()
    const { events, handlers } = createCaptureHandlers()
    await audio().startCapture(handlers)
    audio().playPCM(pcmBase64([0, 1000, -1000, 0]))
    audio().flushPlayback()

    getVadOptions().onSpeechStart()
    getVadOptions().onSpeechRealStart()

    flush()
    expect(events).toEqual(["start"])
  })

  it("needs no confirmation after a flush that lands in a chunk gap", async () => {
    const getVadOptions = mockSuccessfulVad()
    const audio = renderLiveModeAudio()
    const { events, handlers } = createCaptureHandlers()
    await audio().startCapture(handlers)
    audio().playPCM(pcmBase64([0, 1000, -1000, 0]))
    MockAudioBufferSourceNode.instances[0].finish()
    // The server interrupt arrives while the queue is momentarily empty.
    audio().flushPlayback()

    getVadOptions().onSpeechStart()
    getVadOptions().onSpeechRealStart()

    flush()
    expect(events).toEqual(["start"])
  })

  it("starts speech without confirmation when Ditto is quiet", async () => {
    const getVadOptions = mockSuccessfulVad()
    const audio = renderLiveModeAudio()
    const { events, handlers } = createCaptureHandlers()
    await audio().startCapture(handlers)

    getVadOptions().onSpeechStart()
    getVadOptions().onSpeechRealStart()

    flush()
    expect(events).toEqual(["start"])
  })

  it("keeps playback active until the final scheduled PCM source ends", () => {
    const onPlaybackStart = vi.fn()
    const onPlaybackEnd = vi.fn()
    const audio = renderLiveModeAudio({ onPlaybackStart, onPlaybackEnd })

    audio().playPCM(pcmBase64([0, 1000, -1000, 0]))
    audio().playPCM(pcmBase64([0, 2000, -2000, 0]))

    flush()
    expect(audio().isPlaying()).toBe(true)
    flush()
    expect(onPlaybackStart).toHaveBeenCalledOnce()

    MockAudioBufferSourceNode.instances[0].finish()
    flush()
    expect(audio().isPlaying()).toBe(true)
    flush()
    expect(onPlaybackEnd).not.toHaveBeenCalled()

    MockAudioBufferSourceNode.instances[1].finish()
    flush()
    expect(audio().isPlaying()).toBe(false)
    flush()
    expect(onPlaybackEnd).toHaveBeenCalledOnce()
  })

  it("flushes all queued output, closes the mouth, and fences late old-source endings from a new reply", () => {
    const onPlaybackEnd = vi.fn()
    const audio = renderLiveModeAudio({ onPlaybackEnd })
    audio().playPCM(pcmBase64([0, 1000, -1000]))
    audio().playPCM(pcmBase64([0, 2000, -2000]))
    const oldSources = [...MockAudioBufferSourceNode.instances]
    MockAnalyserNode.instances[0].getByteTimeDomainData.mockImplementation(
      (array) => array.fill(255)
    )
    Array.from(rafCallbacks.values())[0](0)
    flush()
    expect(audio().playbackAmplitude()).toBeGreaterThan(0)
    audio().flushPlayback()
    flush()
    expect(
      oldSources.every((source) => source.stop.mock.calls.length === 1)
    ).toBe(true)
    flush()
    expect(audio().isPlaying()).toBe(false)
    flush()
    expect(audio().playbackAmplitude()).toBe(0)
    flush()
    expect(onPlaybackEnd).toHaveBeenCalledOnce()
    audio().playPCM(pcmBase64([0, 3000, -3000]))
    const newSource = MockAudioBufferSourceNode.instances[2]
    flush()
    // A flush ends the reply: the next one starts a fresh run with the
    // initial lead, not one grown as if this were an underrun.
    expect(newSource.start.mock.calls[0][0]).toBeCloseTo(10.12, 6)
    oldSources.forEach((source) => source.finish())
    flush()
    expect(audio().isPlaying()).toBe(true)
    flush()
    expect(onPlaybackEnd).toHaveBeenCalledOnce()
    newSource.finish()
    flush()
    expect(audio().isPlaying()).toBe(false)
  })

  it("mutes and resumes continuous capture on the same owned track without requesting permissions again", async () => {
    mocks.micVadNew.mockRejectedValue(new Error("Synthetic VAD unavailable"))
    const audio = renderLiveModeAudio()
    const chunks = vi.fn()
    flush()
    expect(await audio().startCapture({ onAudioChunk: chunks })).toBe(
      "continuous"
    )
    const processor = MockAudioContext.instances[0].createScriptProcessor.mock
      .results[0].value as unknown as MockScriptProcessorNode
    const event = {
      inputBuffer: { getChannelData: () => frame(0.04) },
    } as unknown as AudioProcessingEvent
    processor.onaudioprocess?.(event)
    flush()
    expect(chunks).toHaveBeenCalledOnce()
    audio().toggleMute()
    processor.onaudioprocess?.(event)
    flush()
    expect(chunks).toHaveBeenCalledOnce()
    flush()
    expect(lastAudioTracks[0].enabled).toBe(false)
    flush()
    expect(lastAudioTracks[0].stop).not.toHaveBeenCalled()
    audio().toggleMute()
    processor.onaudioprocess?.(event)
    flush()
    expect(chunks).toHaveBeenCalledTimes(2)
    flush()
    expect(lastAudioTracks[0].enabled).toBe(true)
    flush()
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledOnce()
    audio().stopCapture()
    flush()
    expect(lastAudioTracks[0].stop).toHaveBeenCalledOnce()
  })

  it("buffers the first chunk of a reply and queues the rest seamlessly behind it", () => {
    const audio = renderLiveModeAudio()
    const samples = new Array(2400).fill(1000) // 100 ms at 24 kHz

    audio().playPCM(pcmBase64(samples))
    audio().playPCM(pcmBase64(samples))
    audio().playPCM(pcmBase64(samples))

    const starts = MockAudioBufferSourceNode.instances.map(
      (source) => source.start.mock.calls[0][0] as number
    )
    expect(starts[0]).toBeCloseTo(10.12, 6)
    expect(starts[1]).toBeCloseTo(10.22, 6)
    expect(starts[2]).toBeCloseTo(10.32, 6)
  })

  it("rides out a late chunk instead of playing it the moment it arrives", () => {
    const audio = renderLiveModeAudio()
    const ctx = () => MockAudioContext.instances[0]
    const samples = new Array(2400).fill(1000) // 100 ms

    audio().playPCM(pcmBase64(samples)) // plays 10.12 to 10.22
    // The next chunk is 50 ms later than the lead could absorb: it lands
    // while the first is still queued, so it plays back to back.
    ctx().currentTime = 10.17
    audio().playPCM(pcmBase64(samples))
    expect(
      MockAudioBufferSourceNode.instances[1].start.mock.calls[0][0]
    ).toBeCloseTo(10.22, 6)
  })

  it("grows the lead after an underrun within a reply, up to a cap", () => {
    const audio = renderLiveModeAudio()
    const ctx = () => MockAudioContext.instances[0]
    const samples = new Array(240).fill(1000) // 10 ms
    const lastStart = () =>
      MockAudioBufferSourceNode.instances.at(-1)!.start.mock.calls[0][0]

    audio().playPCM(pcmBase64(samples)) // 10.12 to 10.13
    // Queue ran dry 20 ms before the next chunk: an underrun.
    ctx().currentTime = 10.15
    audio().playPCM(pcmBase64(samples))
    expect(lastStart()).toBeCloseTo(10.15 + 0.18, 6)

    for (let i = 0; i < 10; i++) {
      ctx().currentTime += 0.5
      audio().playPCM(pcmBase64(samples))
    }
    expect(lastStart() - ctx().currentTime).toBeCloseTo(0.4, 6)
  })

  it("does not treat a new reply after a pause as an underrun", () => {
    const audio = renderLiveModeAudio()
    const ctx = () => MockAudioContext.instances[0]
    const samples = new Array(240).fill(1000)

    audio().playPCM(pcmBase64(samples)) // ends 10.13
    ctx().currentTime = 13
    audio().playPCM(pcmBase64(samples))
    expect(
      MockAudioBufferSourceNode.instances[1].start.mock.calls[0][0]
    ).toBeCloseTo(13.12, 6)
  })

  it("buffers the first chunk when a fresh context is still at time zero", () => {
    const audio = renderLiveModeAudio()
    audio().preparePlayback()
    MockAudioContext.instances[0].currentTime = 0

    audio().playPCM(pcmBase64(new Array(240).fill(1000)))

    expect(
      MockAudioBufferSourceNode.instances[0].start.mock.calls[0][0]
    ).toBeCloseTo(0.12, 6)
  })

  it("does not treat a quick reply after the user speaks as an underrun", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000)
    const getVadOptions = mockSuccessfulVad()
    const audio = renderLiveModeAudio()
    const { events, handlers } = createCaptureHandlers()
    await audio().startCapture(handlers)
    const samples = new Array(240).fill(1000) // 10 ms

    audio().playPCM(pcmBase64(samples)) // 10.12 to 10.13
    const playback = MockAudioContext.instances.at(-1)!
    MockAudioBufferSourceNode.instances[0].finish()
    now.mockReturnValue(1600)
    playback.currentTime = 10.4
    getVadOptions().onSpeechStart()
    getVadOptions().onSpeechRealStart()
    flush()
    expect(events).toEqual(["start"])

    // The next reply lands within a second of the old queue end.
    playback.currentTime = 10.9
    audio().playPCM(pcmBase64(samples))
    expect(
      MockAudioBufferSourceNode.instances[1].start.mock.calls[0][0]
    ).toBeCloseTo(10.9 + 0.12, 6)
    now.mockRestore()
  })

  it("keeps a chunk that lands exactly on the scheduled end contiguous", () => {
    const audio = renderLiveModeAudio()
    const samples = new Array(2400).fill(1000) // 100 ms

    audio().playPCM(pcmBase64(samples)) // 10.12 to 10.22
    const end = MockAudioBufferSourceNode.instances[0].start.mock
      .calls[0][0] as number
    MockAudioContext.instances[0].currentTime = end + 0.1
    audio().playPCM(pcmBase64(samples)) // underrun: re-anchors with a lead
    const secondEnd =
      (MockAudioBufferSourceNode.instances[1].start.mock
        .calls[0][0] as number) + 0.1
    MockAudioContext.instances[0].currentTime = secondEnd
    audio().playPCM(pcmBase64(samples))

    expect(
      MockAudioBufferSourceNode.instances[2].start.mock.calls[0][0]
    ).toBeCloseTo(secondEnd, 6)
  })

  it("fades in only the chunk that starts after a gap", () => {
    const audio = renderLiveModeAudio()
    const samples = new Array(240).fill(16384)

    audio().playPCM(pcmBase64(samples))
    audio().playPCM(pcmBase64(samples))

    const buffers = MockAudioContext.instances[0].createBuffer.mock.results.map(
      (result) => result.value as unknown as MockAudioBuffer
    )
    const first = buffers[0].copyToChannel.mock.calls[0][0] as Float32Array
    const second = buffers[1].copyToChannel.mock.calls[0][0] as Float32Array
    expect(first[0]).toBe(0)
    expect(first[48]).toBeCloseTo(0.25, 6)
    expect(first[96]).toBeCloseTo(0.5, 6)
    expect(second[0]).toBeCloseTo(0.5, 6)
  })

  it("plays a chunk with an odd trailing byte instead of dropping it", () => {
    const audio = renderLiveModeAudio()
    const bytes = new Uint8Array(new Int16Array([1000, -1000]).buffer)
    const odd = btoa(String.fromCharCode(...bytes, 7))

    expect(() => audio().playPCM(odd)).not.toThrow()
    expect(MockAudioBufferSourceNode.instances).toHaveLength(1)
  })

  it("samples the audible output and clears its amplitude when playback ends", () => {
    const audio = renderLiveModeAudio()

    audio().playPCM(pcmBase64([0, 4000, -4000, 0]))
    MockAnalyserNode.instances[0].getByteTimeDomainData.mockImplementation(
      (array: Uint8Array) => {
        array[0] = 255
        array[1] = 0
      }
    )

    const playbackFrame = Array.from(rafCallbacks.values())[0]
    playbackFrame(0)

    flush()
    expect(audio().playbackAmplitude()).toBeGreaterThan(0.5)

    MockAudioBufferSourceNode.instances[0].finish()
    flush()
    expect(audio().playbackAmplitude()).toBe(0)
  })

  it("owns and auto-resumes capture and playback AudioContexts when suspended or interrupted", async () => {
    mockSuccessfulVad()
    const audio = renderLiveModeAudio()

    await audio().startCapture({ onAudioChunk: vi.fn() })
    audio().preparePlayback()

    expect(MockAudioContext.instances).toHaveLength(2)
    const [captureCtx, playbackCtx] = MockAudioContext.instances

    // Simulate iOS WebKit "interrupted" state on screen lock / phone call.
    captureCtx.emitStateChange("interrupted")
    playbackCtx.emitStateChange("suspended")

    expect(captureCtx.resume).toHaveBeenCalledOnce()
    expect(playbackCtx.resume).toHaveBeenCalledOnce()
    expect(captureCtx.state).toBe("running")
    expect(playbackCtx.state).toBe("running")

    // playPCM also resumes a suspended playback context before scheduling audio.
    playbackCtx.state = "suspended"
    audio().playPCM(pcmBase64([1000, -1000]))
    expect(playbackCtx.resume).toHaveBeenCalledTimes(2)

    audio().stopCapture()
    await vi.waitFor(() => expect(captureCtx.close).toHaveBeenCalledOnce())
  })

  it("recovers the microphone stream via VAD pauseStream/resumeStream when the OS ends the audio track", async () => {
    const getOptions = mockSuccessfulVad()
    const audio = renderLiveModeAudio()

    await audio().startCapture({ onAudioChunk: vi.fn() })
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    const firstTrack = lastAudioTracks[0]
    const resumeSpy = vi.spyOn(getOptions(), "resumeStream")

    // Simulate OS killing the mic track on screen lock / interruption.
    firstTrack.emitEnded()
    await audio().ensureActive()

    await vi.waitFor(() => expect(lastMockVad?.pause).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(lastMockVad?.start).toHaveBeenCalledTimes(2))
    expect(resumeSpy).toHaveBeenCalledOnce()
    expect(firstTrack.stop).toHaveBeenCalled()
    expect(getUserMedia).toHaveBeenCalledTimes(2)
  })

  it("retries track recovery automatically when a transient getUserMedia rejection leaves the stream ended", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    try {
      mocks.micVadNew.mockRejectedValueOnce(
        new Error("Synthetic VAD unavailable")
      )
      const audio = renderLiveModeAudio()

      await audio().startCapture({ onAudioChunk: vi.fn() })
      expect(getUserMedia).toHaveBeenCalledTimes(1)

      // First recovery attempt fails (e.g. OS still mid-interruption); second succeeds.
      getUserMedia
        .mockRejectedValueOnce(new Error("Temporary mic unavailable"))
        .mockImplementationOnce(async () => createMockMediaStream())

      lastAudioTracks[0].emitEnded()
      await vi.advanceTimersByTimeAsync(350)
      expect(getUserMedia).toHaveBeenCalledTimes(2)

      // Automatic bounded retry runs after the first rejection settles.
      await vi.advanceTimersByTimeAsync(350)
      expect(getUserMedia).toHaveBeenCalledTimes(3)
      expect(lastAudioTracks[0].readyState).toBe("live")
    } finally {
      vi.useRealTimers()
    }
  })
})
