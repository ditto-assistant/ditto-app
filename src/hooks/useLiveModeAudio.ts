import { type Accessor, createSignal, onCleanup } from "solid-js"
import type { MicVAD } from "@ricky0123/vad-web"
import ortWasmModuleUrl from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url"
import ortWasmBinaryUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url"
import { toast } from "sonner-solid"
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

  let captureStream: MediaStream | null = null
  let captureContext: AudioContext | null = null
  let scriptProcessor: ScriptProcessorNode | null = null
  let analyser: AnalyserNode | null = null
  let micVad: MicVAD | null = null
  let vadGate: LiveModeVadGate | null = null
  let captureHandlers: LiveModeAudioCaptureHandlers | null = null

  let playbackContext: AudioContext | null = null
  let playbackAnalyser: AnalyserNode | null = null
  let playbackAnalyserDataArray: Uint8Array<ArrayBuffer> | null = null
  let playbackAmplitudeFrameId: number | null = null
  let nextPlayTime = 0
  let activeSources: AudioBufferSourceNode[] = []

  let isContinuousCaptureActive = false
  let amplitudeFrameId: number | null = null
  let analyserDataArray: Uint8Array<ArrayBuffer> | null = null

  function updateAmplitudeFromFrame(frame: Float32Array) {
    if (isMuted()) {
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

  function updateAmplitudeFromAnalyser() {
    if (!isContinuousCaptureActive) {
      amplitudeFrameId = null
      return
    }

    if (analyser && analyserDataArray) {
      analyser.getByteTimeDomainData(analyserDataArray)
      let sum = 0
      for (let i = 0; i < analyserDataArray.length; i++) {
        const val = (analyserDataArray[i] - 128) / 128
        sum += val * val
      }
      const rms = Math.sqrt(sum / analyserDataArray.length)
      setAmplitude(isMuted() ? 0 : Math.min(1, rms * 3))
    }
    if (isContinuousCaptureActive) {
      amplitudeFrameId = requestAnimationFrame(updateAmplitudeFromAnalyser)
    }
  }

  function updatePlaybackAmplitudeFromAnalyser() {
    if (!isPlaying()) {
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
    if (!isPlaying()) {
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
    const wasPlaying = isPlaying()
    setIsPlaying(false)
    setPlaybackAmplitude(0)
    if (playbackAmplitudeFrameId !== null) {
      cancelAnimationFrame(playbackAmplitudeFrameId)
      playbackAmplitudeFrameId = null
    }
    if (wasPlaying) playbackHandlers.onPlaybackEnd?.()
  }

  function emitVadGateEvents(events: LiveModeVadGateEvent[]) {
    const handlers = captureHandlers
    if (!handlers) return

    for (const event of events) {
      switch (event.type) {
        case "activity_start":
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

  async function requestCaptureStream(): Promise<MediaStream> {
    const stream = await navigator.mediaDevices.getUserMedia(
      liveModeAudioConstraints()
    )
    captureStream = stream
    for (const track of stream.getAudioTracks()) {
      track.enabled = !isMuted()
    }
    return stream
  }

  async function startVadCapture(): Promise<void> {
    const { MicVAD } = await import("@ricky0123/vad-web")
    vadGate = new LiveModeVadGate(LIVE_MODE_VAD_MAX_PRE_ROLL_FRAMES)

    micVad = await MicVAD.new({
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
      positiveSpeechThreshold: 0.6,
      negativeSpeechThreshold: 0.45,
      redemptionMs: 600,
      preSpeechPadMs: LIVE_MODE_VAD_PRE_SPEECH_PAD_MS,
      minSpeechMs: 250,
      submitUserSpeechOnPause: true,
      processorType: "auto",
      getStream: requestCaptureStream,
      pauseStream: async (stream: MediaStream) => {
        stream.getTracks().forEach((track: MediaStreamTrack) => track.stop())
      },
      resumeStream: requestCaptureStream,
      onFrameProcessed: (_probabilities: unknown, frame: Float32Array) => {
        if (isMuted()) {
          setAmplitude(0)
          return
        }
        updateAmplitudeFromFrame(frame)
        emitVadGateEvents(vadGate?.handleFrame(frame) ?? [])
      },
      onSpeechRealStart: () => {
        if (isMuted()) return
        emitVadGateEvents(vadGate?.startSpeech() ?? [])
      },
      onSpeechEnd: () => {
        emitVadGateEvents(vadGate?.endSpeech() ?? [])
      },
      onVADMisfire: () => {
        vadGate?.discardBufferedFrames()
      },
      onSpeechStart: () => {
        if (isMuted()) return
        vadGate?.markSpeechStarted()
      },
    })

    await micVad.start()
  }

  async function startContinuousCapture(
    handlers: LiveModeAudioCaptureHandlers
  ): Promise<void> {
    const stream = await requestCaptureStream()
    captureContext = new AudioContext({
      sampleRate: LIVE_MODE_INPUT_SAMPLE_RATE,
    })
    const source = captureContext.createMediaStreamSource(stream)

    analyser = captureContext.createAnalyser()
    analyser.fftSize = 256
    analyserDataArray = new Uint8Array(analyser.frequencyBinCount)
    source.connect(analyser)

    scriptProcessor = captureContext.createScriptProcessor(1024, 1, 1)
    source.connect(scriptProcessor)
    scriptProcessor.connect(captureContext.destination)

    scriptProcessor.onaudioprocess = (e) => {
      if (isMuted()) return
      const inputData = e.inputBuffer.getChannelData(0)
      handlers.onAudioChunk(float32FrameToBase64(inputData))
    }

    isContinuousCaptureActive = true
    amplitudeFrameId = requestAnimationFrame(updateAmplitudeFromAnalyser)
  }

  async function startCapture(
    handlers: LiveModeAudioCaptureHandlers
  ): Promise<LiveModeCaptureMode> {
    stopCapture()
    captureHandlers = handlers

    try {
      await startVadCapture()
      return "client_vad"
    } catch (error) {
      console.warn("[LiveMode] Client VAD unavailable; falling back", error)
      toast.info(t(msg("Voice activity detection unavailable")), {
        description: t(msg("Using continuous audio capture for this session.")),
      })
      stopVadCapture()
      await startContinuousCapture(handlers)
      return "continuous"
    }
  }

  function stopVadCapture() {
    const vad = micVad
    micVad = null
    if (vad) {
      // Keep stopCapture synchronous; VAD cleanup can finish in the background.
      void vad.destroy().catch(() => {})
    }
    vadGate = null
  }

  function stopContinuousCapture() {
    isContinuousCaptureActive = false

    if (amplitudeFrameId !== null) {
      cancelAnimationFrame(amplitudeFrameId)
      amplitudeFrameId = null
    }

    if (scriptProcessor) {
      scriptProcessor.disconnect()
      scriptProcessor = null
    }

    if (analyser) {
      analyser.disconnect()
      analyser = null
    }
    analyserDataArray = null

    if (captureContext) {
      // AudioContext.close() is async, but callers expect immediate teardown.
      void captureContext.close()
      captureContext = null
    }
  }

  function stopCapture() {
    if (vadGate?.isSpeechActive()) {
      emitVadGateEvents(vadGate.reset())
    }

    stopVadCapture()
    stopContinuousCapture()

    if (captureStream) {
      captureStream.getTracks().forEach((track) => track.stop())
      captureStream = null
    }

    captureHandlers = null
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
  }

  function toggleMute() {
    const newMuted = !isMuted()
    setIsMuted(newMuted)

    if (newMuted) {
      emitVadGateEvents(vadGate?.commitPendingSpeech() ?? [])
      setAmplitude(0)
    }

    if (captureStream) {
      for (const track of captureStream.getAudioTracks()) {
        track.enabled = !newMuted
      }
    }
  }

  onCleanup(() => {
    stopCapture()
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
