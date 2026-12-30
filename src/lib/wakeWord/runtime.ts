/**
 * Browser runtime for the HeyDitto wake word: microphone -> 16 kHz chunks
 * (AudioWorklet) -> sliding 1.5 s window -> log filterbank -> ONNX model ->
 * streaming decider. Runs everywhere the app does (web, Ditto Desktop,
 * Capacitor web views) on the same onnxruntime-web WASM build Live mode's VAD
 * already ships.
 *
 * The model and its config come from `/wake-word/<model>.json`, written by
 * the ditto_activation pipeline's export stage. Nothing here hardcodes the
 * threshold or frontend constants.
 */
import ortWasmModuleUrl from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url"
import ortWasmBinaryUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url"
import {
  createWakeWordDecider,
  SampleRing,
  thresholdFor,
  type WakeWordDetectorConfig,
  type WakeWordSensitivity,
} from "./detector"
import { createWakeWordFrontend, type WakeWordFrontendConfig } from "./frontend"
import { WAKE_WORD_MODEL } from "./model"

export { WAKE_WORD_MODEL }

const ASSET_BASE = "/wake-word/"

export interface WakeWordModelMetadata {
  model: string
  file: string
  sha256: string
  input: { name: string; shape: number[] }
  output: { name: string }
  frontend: WakeWordFrontendConfig
  detector: WakeWordDetectorConfig
}

export interface WakeWordEngine {
  stop(): Promise<void>
}

export interface StartWakeWordOptions {
  sensitivity: WakeWordSensitivity
  onWake: (probability: number) => void
  /** Every window score, for the settings meter and debugging. */
  onScore?: (probability: number) => void
  /** Fires if the microphone track ends (device unplugged, permission revoked). */
  onInterrupted?: () => void
}

type Ort = typeof import("onnxruntime-web/wasm")

let ortPromise: Promise<Ort> | null = null
function loadOrt(): Promise<Ort> {
  ortPromise ??= import("onnxruntime-web/wasm").then(
    (ort) => {
      ort.env.wasm.wasmPaths = { mjs: ortWasmModuleUrl, wasm: ortWasmBinaryUrl }
      // Threads need cross-origin isolation, which the app does not enable.
      ort.env.wasm.numThreads = 1
      return ort
    },
    (error: unknown) => {
      // Let the next start retry a failed chunk load (offline, new deploy).
      ortPromise = null
      throw error
    }
  )
  return ortPromise
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0")
  ).join("")
}

interface LoadedModel {
  metadata: WakeWordModelMetadata
  session: import("onnxruntime-web/wasm").InferenceSession
  ort: Ort
}

let modelPromise: Promise<LoadedModel> | null = null
export function loadWakeWordModel(): Promise<LoadedModel> {
  modelPromise ??= (async () => {
    const ort = await loadOrt()
    const metaResponse = await fetch(`${ASSET_BASE}${WAKE_WORD_MODEL}.json`)
    if (!metaResponse.ok) {
      throw new Error(`wake word metadata HTTP ${metaResponse.status}`)
    }
    const metadata = (await metaResponse.json()) as WakeWordModelMetadata
    const modelResponse = await fetch(`${ASSET_BASE}${metadata.file}`)
    if (!modelResponse.ok) {
      throw new Error(`wake word model HTTP ${modelResponse.status}`)
    }
    const bytes = await modelResponse.arrayBuffer()
    if (crypto?.subtle && (await sha256Hex(bytes)) !== metadata.sha256) {
      throw new Error("wake word model checksum mismatch")
    }
    const session = await ort.InferenceSession.create(new Uint8Array(bytes), {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    })
    return { metadata, session, ort }
  })().catch((error: unknown) => {
    modelPromise = null
    throw error
  })
  return modelPromise
}

const DIGITAL_SILENCE_RMS = 1e-5
/** Consecutive failed inferences (about 0.3 s of audio) before giving up. */
const MAX_CONSECUTIVE_FAILURES = 3

// Tracks ONNX InferenceSession instances with an active `run()` across engine
// restarts so a newly started engine never overlaps a stopped engine's run
// (TLA+ counterexample: Init -> startE1 -> finishE1Setup -> e1AudioFrameStartsInference -> stopE1 -> startE2 -> e2AudioFrameStartsInference).
const runningSessions = new WeakSet<object>()

export function isDigitalSilence(window: Float32Array): boolean {
  let energy = 0
  for (let i = 0; i < window.length; i++) energy += window[i] * window[i]
  return Math.sqrt(energy / window.length) < DIGITAL_SILENCE_RMS
}

export async function startWakeWordEngine(
  options: StartWakeWordOptions
): Promise<WakeWordEngine> {
  const { metadata, session, ort } = await loadWakeWordModel()
  const { frontend: fc, detector: dc } = metadata
  const frontend = createWakeWordFrontend(fc)
  const decider = createWakeWordDecider({
    ...dc,
    threshold: thresholdFor(dc.threshold, options.sensitivity),
  })
  const ring = new SampleRing(fc.windowSamples)
  const hopSamples = Math.round(dc.hopSeconds * fc.sampleRate)
  const featureBuffer = new Float32Array(frontend.frames * fc.nfilt)
  const windowBuffer = new Float32Array(fc.windowSamples)

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  })
  let context: AudioContext
  try {
    context = new AudioContext({ sampleRate: fc.sampleRate })
  } catch {
    // Some engines refuse a non-native rate; the worklet resamples instead.
    context = new AudioContext()
  }
  let stopped = false
  let interrupted = false
  let source: MediaStreamAudioSourceNode | null = null
  let node: AudioWorkletNode | null = null
  const notifyInterrupted = () => {
    if (stopped || interrupted) return
    interrupted = true
    options.onInterrupted?.()
  }
  const stop = async (): Promise<void> => {
    if (stopped) return
    stopped = true
    // Detach worklet listener and disconnect audio nodes on stop
    // (TLA+ counterexample: Init -> startE1 -> finishE1Setup -> stopE1).
    if (node) {
      node.port.onmessage = null
      try {
        node.disconnect()
      } catch {
        // Already disconnected.
      }
      node = null
    }
    if (source) {
      try {
        source.disconnect()
      } catch {
        // Already disconnected.
      }
      source = null
    }
    stream.getTracks().forEach((track) => track.stop())
    await context.close().catch(() => {})
  }
  try {
    await context.audioWorklet.addModule(`${ASSET_BASE}capture-worklet.js`)
    if (context.state === "suspended") await context.resume().catch(() => {})
    source = context.createMediaStreamSource(stream)
    node = new AudioWorkletNode(context, "heyditto-wake-word-capture", {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      processorOptions: { targetRate: fc.sampleRate, chunkSamples: hopSamples },
    })
    source.connect(node)

    let busy = false
    // A model that keeps failing must not leave the UI saying "listening".
    let failures = 0
    node.port.onmessage = (event: MessageEvent<Float32Array>) => {
      if (stopped) return
      ring.push(event.data)
      // Drop a hop rather than queue work if inference falls behind or a
      // previous engine's run on the shared ONNX session is still in flight.
      if (!ring.filled || busy || runningSessions.has(session)) return
      const window = ring.snapshot(windowBuffer)
      // A muted or disconnected track delivers exact zeros. The model never
      // trained on digital silence (training dithers every window), so score
      // it as "not the wake word" instead of trusting an out-of-range input.
      if (isDigitalSilence(window)) {
        options.onScore?.(0)
        decider.push(0)
        return
      }
      busy = true
      runningSessions.add(session)
      const features = frontend.features(window, featureBuffer, ring.position)
      const input = new ort.Tensor("float32", features, [
        1,
        frontend.frames,
        fc.nfilt,
        1,
      ])
      session
        .run({ [metadata.input.name]: input })
        .then((result) => {
          if (stopped) return
          failures = 0
          const probability = Number(
            (result[metadata.output.name].data as Float32Array)[0]
          )
          options.onScore?.(probability)
          if (decider.push(probability)) {
            ring.clear()
            options.onWake(probability)
          }
        })
        .catch((error: unknown) => {
          console.warn("[WakeWord] inference failed", error)
          failures++
          if (failures === MAX_CONSECUTIVE_FAILURES) {
            notifyInterrupted()
          }
        })
        .finally(() => {
          busy = false
          runningSessions.delete(session)
        })
    }
    for (const track of stream.getAudioTracks()) {
      track.addEventListener("ended", notifyInterrupted)
    }
    // Reject startup if a track already ended during async addModule/resume
    // (TLA+ counterexample: Init -> startE1 -> trackEndsDuringE1Setup -> finishE1Setup).
    if (stream.getAudioTracks().some((track) => track.readyState === "ended")) {
      throw new Error("wake word microphone track ended during startup")
    }
  } catch (error) {
    await stop()
    throw error
  }
  return { stop }
}
