import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// Track active concurrent calls on the mocked singleton ONNX InferenceSession.
let activeRuns = 0
let maxConcurrentRuns = 0
let runImpl: () => Promise<
  Record<string, { data: Float32Array }>
> = async () => ({
  output: { data: new Float32Array([0.1]) },
})

vi.mock("onnxruntime-web/ort-wasm-simd-threaded.mjs?url", () => ({
  default: "/ort.mjs",
}))
vi.mock("onnxruntime-web/ort-wasm-simd-threaded.wasm?url", () => ({
  default: "/ort.wasm",
}))
vi.mock("onnxruntime-web/wasm", () => ({
  env: { wasm: { wasmPaths: {}, numThreads: 1 } },
  Tensor: class MockTensor {
    constructor(
      public type: string,
      public data: Float32Array,
      public dims: number[]
    ) {}
  },
  InferenceSession: {
    create: async () => ({
      run: async () => {
        activeRuns += 1
        maxConcurrentRuns = Math.max(maxConcurrentRuns, activeRuns)
        try {
          return await runImpl()
        } finally {
          activeRuns -= 1
        }
      },
    }),
  },
}))

const TEST_METADATA = {
  model: "test-model",
  file: "test-model.onnx",
  sha256: "",
  input: { name: "input", shape: [1, 1, 2, 1] },
  output: { name: "output" },
  frontend: {
    sampleRate: 16000,
    windowSamples: 400,
    nfft: 512,
    frameLength: 400,
    frameStep: 160,
    nfilt: 40,
    lowFreq: 0,
    highFreq: 8000,
    preemphasis: 0.97,
  },
  detector: {
    threshold: 0.5,
    hopSeconds: 0.025,
    minConsecutive: 2,
    cooldownSeconds: 0.1,
  },
}

interface FakeTrack {
  readyState: "live" | "ended"
  listeners: Map<string, Set<() => void>>
  stop: ReturnType<typeof vi.fn>
  addEventListener: (event: string, cb: () => void) => void
  fireEnded: () => void
}

function makeTrack(): FakeTrack {
  const listeners = new Map<string, Set<() => void>>()
  const track: FakeTrack = {
    readyState: "live",
    listeners,
    stop: vi.fn(() => {
      track.readyState = "ended"
    }),
    addEventListener(event: string, cb: () => void) {
      let set = listeners.get(event)
      if (!set) {
        set = new Set()
        listeners.set(event, set)
      }
      set.add(cb)
    },
    fireEnded() {
      track.readyState = "ended"
      for (const cb of listeners.get("ended") ?? []) cb()
    },
  }
  return track
}

let createdNodes: Array<{
  port: { onmessage: ((ev: MessageEvent<Float32Array>) => void) | null }
  disconnect: ReturnType<typeof vi.fn>
}> = []
let createdSources: Array<{
  connect: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
}> = []
let onAddModule: (() => Promise<void>) | null = null
let currentTracks: FakeTrack[] = []

describe("wakeWord runtime concurrency and lifecycle", () => {
  beforeEach(() => {
    activeRuns = 0
    maxConcurrentRuns = 0
    runImpl = async () => ({
      output: { data: new Float32Array([0.1]) },
    })
    createdNodes = []
    createdSources = []
    onAddModule = null
    currentTracks = []

    // Stub fetch for metadata and model bytes (empty subtle digest bypasses check).
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).endsWith(".json")) {
          return { ok: true, status: 200, json: async () => TEST_METADATA }
        }
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () => new ArrayBuffer(4),
        }
      })
    )
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: {},
    })
    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => {
          const track = makeTrack()
          currentTracks.push(track)
          return {
            getTracks: () => [track],
            getAudioTracks: () => [track],
          }
        }),
      },
    })
    vi.stubGlobal(
      "AudioContext",
      class MockAudioContext {
        state = "running"
        audioWorklet = {
          addModule: vi.fn(async () => {
            if (onAddModule) await onAddModule()
          }),
        }
        resume = vi.fn(async () => {})
        close = vi.fn(async () => {})
        createMediaStreamSource = vi.fn(() => {
          const source = { connect: vi.fn(), disconnect: vi.fn() }
          createdSources.push(source)
          return source
        })
      }
    )
    vi.stubGlobal(
      "AudioWorkletNode",
      class MockAudioWorkletNode {
        port: { onmessage: ((ev: MessageEvent<Float32Array>) => void) | null } =
          { onmessage: null }
        disconnect = vi.fn()
        constructor() {
          createdNodes.push(this)
        }
      }
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it("rejects startup and cleans up if the mic track ended during async setup", async () => {
    const { startWakeWordEngine } = await import("./runtime")
    onAddModule = async () => {
      // Track dies before ended listeners are registered.
      currentTracks[0]!.readyState = "ended"
    }
    await expect(
      startWakeWordEngine({
        sensitivity: "default",
        onWake: vi.fn(),
        onInterrupted: vi.fn(),
      })
    ).rejects.toThrow(/ended/i)
    expect(currentTracks[0]!.stop).toHaveBeenCalled()
  })

  it("never invokes concurrent session.run() across rapid engine restarts", async () => {
    const { startWakeWordEngine } = await import("./runtime")
    let resolveFirst!: (val: Record<string, { data: Float32Array }>) => void
    let callCount = 0
    runImpl = () => {
      callCount += 1
      if (callCount === 1) {
        return new Promise((resolve) => {
          resolveFirst = resolve
        })
      }
      return Promise.resolve({ output: { data: new Float32Array([0.1]) } })
    }

    const e1 = await startWakeWordEngine({
      sensitivity: "default",
      onWake: vi.fn(),
    })
    const loud = new Float32Array(400).fill(0.5)
    // Start an in-flight inference on engine 1.
    createdNodes[0]!.port.onmessage?.({
      data: loud,
    } as MessageEvent<Float32Array>)
    expect(activeRuns).toBe(1)

    // Stop engine 1 and immediately start engine 2 while engine 1's session.run() is still in flight.
    await e1.stop()
    const e2 = await startWakeWordEngine({
      sensitivity: "default",
      onWake: vi.fn(),
    })
    createdNodes[1]!.port.onmessage?.({
      data: loud,
    } as MessageEvent<Float32Array>)
    expect(maxConcurrentRuns).toBe(1)

    resolveFirst({ output: { data: new Float32Array([0.1]) } })
    await Promise.resolve()
    await e2.stop()
  })

  it("detaches worklet onmessage and disconnects audio nodes on stop()", async () => {
    const { startWakeWordEngine } = await import("./runtime")
    const engine = await startWakeWordEngine({
      sensitivity: "default",
      onWake: vi.fn(),
    })
    expect(createdNodes[0]!.port.onmessage).toBeTypeOf("function")
    await engine.stop()
    expect(createdNodes[0]!.port.onmessage).toBeNull()
    expect(createdSources[0]!.disconnect).toHaveBeenCalled()
    expect(createdNodes[0]!.disconnect).toHaveBeenCalled()
  })
})
