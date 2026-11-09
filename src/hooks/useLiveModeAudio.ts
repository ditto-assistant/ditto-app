import { type Accessor, createSignal, onCleanup } from "solid-js"
import type { MicVAD } from "@ricky0123/vad-web"
import ortWasmModuleUrl from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url"
import ortWasmBinaryUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url"
import { toast } from "@/lib/toast"
import { msg, useT } from "@/i18n"
import { LiveModeVadGate, type LiveModeVadGateEvent } from "./liveModeVadGate"

type LiveModeCaptureMode = "client_vad" | "continuous"

interface LiveModeAudioCaptureHandlers {
  onAudioChunk: (base64: string) => void
  onActivityStart?: () => void
  onActivityEnd?: () => void
}

interface LiveModeAudioPlaybackHandlers {
  onPlaybackStart?: () => void
  onPlaybackEnd?: () => void
}

interface LiveModeAudio {
  startCapture: (
    handlers: LiveModeAudioCaptureHandlers
  ) => Promise<LiveModeCaptureMode>
  stopCapture: () => void
  playPCM: (base64: string) => void
  flushPlayback: () => void
  amplitude: Accessor<number>
  playbackAmplitude: Accessor<number>
  isPlaying: Accessor<boolean>
  isMuted: Accessor<boolean>
  toggleMute: () => void
}

const LIVE_MODE_INPUT_SAMPLE_RATE = 16000
const LIVE_MODE_OUTPUT_SAMPLE_RATE = 24000
const LIVE_MODE_VAD_ASSET_PATH = "/vad/"
const LIVE_MODE_VAD_FRAME_MS = 32
const LIVE_MODE_VAD_PRE_SPEECH_PAD_MS = 300
const LIVE_MODE_VAD_MAX_PRE_ROLL_FRAMES = Math.ceil(
  LIVE_MODE_VAD_PRE_SPEECH_PAD_MS / LIVE_MODE_VAD_FRAME_MS
)
const LIVE_MODE_VAD_POSITIVE_SPEECH_THRESHOLD = 0.6
// While Ditto is audible, an interruption needs about 256 ms more of
// speech-positive frames (8 of the next 12) on top of the detector's own
// 250 ms minimum: roughly the half second voice agents commonly require
// before yielding the floor. See LiveModeVadGate.
const LIVE_MODE_BARGE_IN = {
  confirmSpeechFrames: 8,
  confirmWindowFrames: 12,
  speechThreshold: LIVE_MODE_VAD_POSITIVE_SPEECH_THRESHOLD,
  maxPendingFrames: LIVE_MODE_VAD_MAX_PRE_ROLL_FRAMES + 32,
}

// Streamed replies arrive in chunks, and the playback queue can briefly run
// dry between them while Gemini is still generating. Treat Ditto as audible
// for this long after the last chunk ends, so such a gap does not bypass
// barge-in confirmation and let a blip interrupt the rest of the reply.
const LIVE_MODE_PLAYBACK_GAP_GRACE_MS = 500

function speechProbability(probabilities: unknown): number | undefined {
  if (typeof probabilities !== "object" || probabilities === null)
    return undefined
  const value = (probabilities as { isSpeech?: unknown }).isSpeech
  return typeof value === "number" ? value : undefined
}

function float32ToInt16(buffer: Float32Array): Int16Array {
  const int16 = new Int16Array(buffer.length)
  for (let i = 0; i < buffer.length; i++) {
    const s = Math.max(-1, Math.min(1, buffer[i]))
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff
  }
  return int16
}

function int16ArrayToBase64(int16: Int16Array): string {
  const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength)
  let binary = ""
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

function float32FrameToBase64(frame: Float32Array): string {
  return int16ArrayToBase64(float32ToInt16(frame))
}

function base64ToInt16Array(base64: string): Int16Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new Int16Array(bytes.buffer)
}

function liveModeAudioConstraints(): MediaStreamConstraints {
  return {
    audio: {
      sampleRate: LIVE_MODE_INPUT_SAMPLE_RATE,
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  }
}

export function useLiveModeAudio(
  playbackHandlers: LiveModeAudioPlaybackHandlers = {}
): LiveModeAudio {
  const t = useT()
  const [amplitude, setAmplitude] = createSignal(0)
  const [playbackAmplitude, setPlaybackAmplitude] = createSignal(0)
  const [isPlaying, setIsPlaying] = createSignal(false)
  const [isMuted, setIsMuted] = createSignal(false)

  let playing = false
  let muted = false
  let playbackEndedAt = Number.NEGATIVE_INFINITY

  function playbackRecentlyAudible(): boolean {
    return (
      playing ||
      performance.now() - playbackEndedAt < LIVE_MODE_PLAYBACK_GAP_GRACE_MS
    )
  }

  interface CaptureAttempt {
    handlers: LiveModeAudioCaptureHandlers
    stream: MediaStream | null
    context: AudioContext | null
    source: MediaStreamAudioSourceNode | null
    processor: ScriptProcessorNode | null
    analyser: AnalyserNode | null
    analyserData: Uint8Array<ArrayBuffer> | null
    frameId: number | null
    vad: MicVAD | null
    vadStart: Promise<void> | null
    gate: LiveModeVadGate | null
    mediaError: unknown
  }
  let capture: CaptureAttempt | null = null
  let disposed = false

  function isCurrent(attempt: CaptureAttempt): boolean {
    return !disposed && capture === attempt
  }

  function assertCurrent(attempt: CaptureAttempt): void {
    if (!isCurrent(attempt)) {
      throw new DOMException("Audio capture canceled", "AbortError")
    }
  }

  let playbackContext: AudioContext | null = null
  let playbackAnalyser: AnalyserNode | null = null
  let playbackAnalyserDataArray: Uint8Array<ArrayBuffer> | null = null
  let playbackAmplitudeFrameId: number | null = null
  let nextPlayTime = 0
  let activeSources: AudioBufferSourceNode[] = []

  function updateAmplitudeFromFrame(frame: Float32Array) {
    if (muted) {
      setAmplitude(0)
      return
    }

    let sum = 0
    for (let i = 0; i < frame.length; i++) {
      sum += frame[i] * frame[i]
    }
    const rms = Math.sqrt(sum / Math.max(frame.length, 1))
    setAmplitude(Math.min(1, rms * 3))
  }

  function updateAmplitudeFromAnalyser(attempt: CaptureAttempt) {
    if (!isCurrent(attempt) || !attempt.analyser || !attempt.analyserData)
      return
    attempt.analyser.getByteTimeDomainData(attempt.analyserData)
    let sum = 0
    for (const sample of attempt.analyserData) {
      const value = (sample - 128) / 128
      sum += value * value
    }
    const rms = Math.sqrt(sum / attempt.analyserData.length)
    setAmplitude(muted ? 0 : Math.min(1, rms * 3))
    attempt.frameId = requestAnimationFrame(() =>
      updateAmplitudeFromAnalyser(attempt)
    )
  }

  function updatePlaybackAmplitudeFromAnalyser() {
    if (!playing) {
      playbackAmplitudeFrameId = null
      setPlaybackAmplitude(0)
      return
    }

    if (playbackAnalyser && playbackAnalyserDataArray) {
      playbackAnalyser.getByteTimeDomainData(playbackAnalyserDataArray)
      let sum = 0
      for (let i = 0; i < playbackAnalyserDataArray.length; i++) {
        const value = (playbackAnalyserDataArray[i] - 128) / 128
        sum += value * value
      }
      const rms = Math.sqrt(sum / playbackAnalyserDataArray.length)
      const nextAmplitude = rms < 0.012 ? 0 : Math.min(1, rms * 3.2)
      setPlaybackAmplitude((current) =>
        nextAmplitude === 0
          ? current * 0.35
          : current * 0.25 + nextAmplitude * 0.75
      )
    }

    playbackAmplitudeFrameId = requestAnimationFrame(
      updatePlaybackAmplitudeFromAnalyser
    )
  }

  function startPlaybackMeter(): void {
    if (!playing) {
      playing = true
      setIsPlaying(true)
      playbackHandlers.onPlaybackStart?.()
    }
    if (playbackAmplitudeFrameId === null) {
      playbackAmplitudeFrameId = requestAnimationFrame(
        updatePlaybackAmplitudeFromAnalyser
      )
    }
  }

  function stopPlaybackMeter(): void {
    const wasPlaying = playing
    playing = false
    if (wasPlaying) playbackEndedAt = performance.now()
    setIsPlaying(false)
    setPlaybackAmplitude(0)
    if (playbackAmplitudeFrameId !== null) {
      cancelAnimationFrame(playbackAmplitudeFrameId)
      playbackAmplitudeFrameId = null
    }
    if (wasPlaying) playbackHandlers.onPlaybackEnd?.()
  }

  function emitVadGateEvents(
    attempt: CaptureAttempt,
    events: LiveModeVadGateEvent[]
  ) {
    if (!isCurrent(attempt)) return
    const handlers = attempt.handlers

    for (const event of events) {
      if (!isCurrent(attempt)) return
      switch (event.type) {
        case "activity_start":
          // Barge-in: silence Ditto here rather than waiting for the server's
          // interrupt. Gemini sends none once it has finished generating, yet
          // seconds of that reply can still be queued for playback.
          if (playing) flushPlayback()
          handlers.onActivityStart?.()
          break
        case "activity_end":
          handlers.onActivityEnd?.()
          break
        case "audio":
          handlers.onAudioChunk(float32FrameToBase64(event.frame))
          break
      }
    }
  }

  async function requestCaptureStream(
    attempt: CaptureAttempt
  ): Promise<MediaStream> {
    assertCurrent(attempt)
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia(
        liveModeAudioConstraints()
      )
    } catch (error) {
      attempt.mediaError = error
      throw error
    }
    if (!isCurrent(attempt)) {
      stream.getTracks().forEach((track) => track.stop())
      assertCurrent(attempt)
    }
    attempt.stream = stream
    for (const track of stream.getAudioTracks()) track.enabled = !muted
    return stream
  }

  async function startVadCapture(attempt: CaptureAttempt): Promise<void> {
    const { MicVAD } = await import("@ricky0123/vad-web")
    assertCurrent(attempt)
    const gate = new LiveModeVadGate(
      LIVE_MODE_VAD_MAX_PRE_ROLL_FRAMES,
      LIVE_MODE_BARGE_IN
    )
    attempt.gate = gate

    const vad = await MicVAD.new({
      model: "v5",
      startOnLoad: false,
      baseAssetPath: LIVE_MODE_VAD_ASSET_PATH,
      onnxWASMBasePath: LIVE_MODE_VAD_ASSET_PATH,
      ortConfig: (ort) => {
        ort.env.wasm.wasmPaths = {
          mjs: ortWasmModuleUrl,
          wasm: ortWasmBinaryUrl,
        }
      },
      positiveSpeechThreshold: LIVE_MODE_VAD_POSITIVE_SPEECH_THRESHOLD,
      negativeSpeechThreshold: 0.45,
      redemptionMs: 600,
      // Bound uncertain background sound without timing out continuous speech.
      maxSpeechPauseMs: 1800,
      preSpeechPadMs: LIVE_MODE_VAD_PRE_SPEECH_PAD_MS,
      minSpeechMs: 250,
      submitUserSpeechOnPause: true,
      processorType: "auto",
      getStream: () => requestCaptureStream(attempt),
      pauseStream: async (stream: MediaStream) => {
        stream.getTracks().forEach((track: MediaStreamTrack) => track.stop())
      },
      resumeStream: () => requestCaptureStream(attempt),
      onFrameProcessed: (probabilities: unknown, frame: Float32Array) => {
        if (!isCurrent(attempt) || attempt.gate !== gate) return
        if (muted) {
          setAmplitude(0)
          return
        }
        updateAmplitudeFromFrame(frame)
        emitVadGateEvents(
          attempt,
          gate.handleFrame(frame, {
            speechProbability: speechProbability(probabilities),
            playbackActive: playbackRecentlyAudible(),
          })
        )
      },
      onSpeechRealStart: () => {
        if (!isCurrent(attempt) || attempt.gate !== gate || muted) return
        emitVadGateEvents(attempt, gate.startSpeech(playbackRecentlyAudible()))
      },
      onSpeechEnd: () => {
        if (attempt.gate === gate) emitVadGateEvents(attempt, gate.endSpeech())
      },
      onVADMisfire: () => {
        if (isCurrent(attempt) && attempt.gate === gate)
          gate.discardBufferedFrames()
      },
      onSpeechStart: () => {
        if (!isCurrent(attempt) || attempt.gate !== gate || muted) return
        gate.markSpeechStarted()
      },
    })

    attempt.vad = vad
    assertCurrent(attempt)
    attempt.vadStart = vad.start()
    await attempt.vadStart
    assertCurrent(attempt)
  }

  async function startContinuousCapture(
    attempt: CaptureAttempt
  ): Promise<void> {
    const stream = await requestCaptureStream(attempt)
    assertCurrent(attempt)
    const context = new AudioContext({
      sampleRate: LIVE_MODE_INPUT_SAMPLE_RATE,
    })
    attempt.context = context
    attempt.source = context.createMediaStreamSource(stream)
    attempt.analyser = context.createAnalyser()
    attempt.analyser.fftSize = 256
    attempt.analyserData = new Uint8Array(attempt.analyser.frequencyBinCount)
    attempt.source.connect(attempt.analyser)
    attempt.processor = context.createScriptProcessor(1024, 1, 1)
    attempt.source.connect(attempt.processor)
    attempt.processor.connect(context.destination)
    attempt.processor.onaudioprocess = (event) => {
      if (!isCurrent(attempt) || muted) return
      attempt.handlers.onAudioChunk(
        float32FrameToBase64(event.inputBuffer.getChannelData(0))
      )
    }
    attempt.frameId = requestAnimationFrame(() =>
      updateAmplitudeFromAnalyser(attempt)
    )
  }

  async function disposeVad(attempt: CaptureAttempt): Promise<void> {
    const vad = attempt.vad
    attempt.vad = null
    attempt.gate = null
    if (!vad) return
    // Do not destroy while start is still installing its audio nodes.
    await attempt.vadStart?.catch(() => {})
    await vad.destroy().catch(() => {})
  }

  function disposeCapture(attempt: CaptureAttempt): void {
    attempt.stream?.getTracks().forEach((track) => track.stop())
    attempt.stream = null
    if (attempt.frameId !== null) cancelAnimationFrame(attempt.frameId)
    attempt.frameId = null
    if (attempt.processor) attempt.processor.onaudioprocess = null
    attempt.processor?.disconnect()
    attempt.source?.disconnect()
    attempt.analyser?.disconnect()
    attempt.processor = null
    attempt.source = null
    attempt.analyser = null
    attempt.analyserData = null
    if (attempt.context) void attempt.context.close().catch(() => {})
    attempt.context = null
    void disposeVad(attempt)
  }

  async function startCapture(
    handlers: LiveModeAudioCaptureHandlers
  ): Promise<LiveModeCaptureMode> {
    stopCapture()
    if (disposed) throw new DOMException("Audio capture canceled", "AbortError")
    const attempt: CaptureAttempt = {
      handlers,
      stream: null,
      context: null,
      source: null,
      processor: null,
      analyser: null,
      analyserData: null,
      frameId: null,
      vad: null,
      vadStart: null,
      gate: null,
      mediaError: undefined,
    }
    capture = attempt
    try {
      try {
        await startVadCapture(attempt)
        return "client_vad"
      } catch (error) {
        assertCurrent(attempt)
        // Media permission/device errors must be handled by the session UI.
        if (error === attempt.mediaError) throw error
        console.warn("[LiveMode] Client VAD unavailable; falling back", error)
        await disposeVad(attempt)
        attempt.stream?.getTracks().forEach((track) => track.stop())
        attempt.stream = null
        assertCurrent(attempt)
        toast.info(t(msg("Voice activity detection unavailable")), {
          description: t(
            msg("Using continuous audio capture for this session.")
          ),
        })
        await startContinuousCapture(attempt)
        return "continuous"
      }
    } catch (error) {
      if (capture === attempt) capture = null
      disposeCapture(attempt)
      throw error
    }
  }

  function stopCapture() {
    const attempt = capture
    if (attempt?.gate?.isSpeechActive())
      emitVadGateEvents(attempt, attempt.gate.reset())
    capture = null
    if (attempt) disposeCapture(attempt)
    setAmplitude(0)
  }

  function getPlaybackContext(): AudioContext {
    if (!playbackContext || playbackContext.state === "closed") {
      playbackContext = new AudioContext({
        sampleRate: LIVE_MODE_OUTPUT_SAMPLE_RATE,
      })
      playbackAnalyser = playbackContext.createAnalyser()
      playbackAnalyser.fftSize = 256
      playbackAnalyserDataArray = new Uint8Array(
        playbackAnalyser.frequencyBinCount
      )
      playbackAnalyser.connect(playbackContext.destination)
      nextPlayTime = 0
    }
    return playbackContext
  }

  function playPCM(base64: string) {
    const ctx = getPlaybackContext()
    const int16 = base64ToInt16Array(base64)
    const float32 = new Float32Array(int16.length)
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768
    }

    const buffer = ctx.createBuffer(
      1,
      float32.length,
      LIVE_MODE_OUTPUT_SAMPLE_RATE
    )
    buffer.copyToChannel(float32, 0)

    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(playbackAnalyser ?? ctx.destination)

    const now = ctx.currentTime
    if (nextPlayTime < now) {
      nextPlayTime = now
    }
    source.start(nextPlayTime)
    nextPlayTime += buffer.duration

    activeSources.push(source)
    startPlaybackMeter()
    source.onended = () => {
      const idx = activeSources.indexOf(source)
      if (idx !== -1) activeSources.splice(idx, 1)
      if (activeSources.length === 0) stopPlaybackMeter()
    }
  }

  function flushPlayback() {
    for (const source of activeSources) {
      try {
        source.stop()
      } catch {
        // Already stopped
      }
    }
    activeSources = []
    nextPlayTime = 0
    stopPlaybackMeter()
    // Every flush is deliberate (barge-in, server interrupt, recovery,
    // teardown) and ends the reply, including one that lands in a chunk gap:
    // the next speech start needs no confirmation.
    playbackEndedAt = Number.NEGATIVE_INFINITY
  }

  function toggleMute() {
    const newMuted = !muted
    muted = newMuted
    setIsMuted(newMuted)

    if (newMuted) {
      if (capture?.gate)
        emitVadGateEvents(capture, capture.gate.commitPendingSpeech())
      // Gate and detector must agree before immediate unmute resumes capture.
      capture?.vad?.resetSpeech()
      setAmplitude(0)
    }

    if (capture?.stream) {
      for (const track of capture.stream.getAudioTracks()) {
        track.enabled = !newMuted
      }
    }
  }

  onCleanup(() => {
    stopCapture()
    disposed = true
    flushPlayback()
    playbackAnalyser?.disconnect()
    playbackAnalyser = null
    playbackAnalyserDataArray = null
    if (playbackContext) {
      void playbackContext.close()
      playbackContext = null
    }
  })

  return {
    startCapture,
    stopCapture,
    playPCM,
    flushPlayback,
    amplitude,
    playbackAmplitude,
    isPlaying,
    isMuted,
    toggleMute,
  }
}
