import { type Accessor, createSignal, onCleanup } from "solid-js"

interface LiveModeAudio {
  startCapture: (onAudioChunk: (base64: string) => void) => Promise<void>
  stopCapture: () => void
  playPCM: (base64: string) => void
  flushPlayback: () => void
  amplitude: Accessor<number>
  isMuted: Accessor<boolean>
  toggleMute: () => void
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
  const bytes = new Uint8Array(int16.buffer)
  let binary = ""
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

function base64ToInt16Array(base64: string): Int16Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new Int16Array(bytes.buffer)
}

// VAD configuration
const VAD_RMS_THRESHOLD = 0.01 // RMS level to consider as speech
const VAD_HOLD_CHUNKS = 8 // Keep sending for ~512ms after speech stops (8 * 64ms)
const VAD_LEAD_IN_CHUNKS = 3 // Buffer 3 chunks (~192ms) to avoid clipping word starts

interface VADState {
  /** Circular buffer of recent silent chunks for lead-in */
  leadInBuffer: string[]
  /** How many chunks since last speech detected */
  silenceCount: number
  /** Whether we're currently in a speech segment */
  isSpeaking: boolean
}

function createVADState(): VADState {
  return {
    leadInBuffer: [],
    silenceCount: 0,
    isSpeaking: false,
  }
}

function computeRMS(samples: Float32Array): number {
  let sum = 0
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i]
  }
  return Math.sqrt(sum / samples.length)
}

export function useLiveModeAudio(): LiveModeAudio {
  const [amplitude, setAmplitude] = createSignal(0)
  const [isMuted, setIsMuted] = createSignal(false)

  // Capture state
  let captureStream: MediaStream | null = null
  let captureContext: AudioContext | null = null
  let scriptProcessor: ScriptProcessorNode | null = null
  let analyser: AnalyserNode | null = null

  // Playback state
  let playbackContext: AudioContext | null = null
  let nextPlayTime = 0
  let activeSources: AudioBufferSourceNode[] = []

  // Amplitude tracking
  let amplitudeFrameId: number | null = null
  let analyserDataArray: Uint8Array<ArrayBuffer> | null = null

  // VAD state
  let vad: VADState = createVADState()

  function updateAmplitude() {
    if (analyser && analyserDataArray) {
      analyser.getByteTimeDomainData(analyserDataArray)
      let sum = 0
      for (let i = 0; i < analyserDataArray.length; i++) {
        const val = (analyserDataArray[i] - 128) / 128
        sum += val * val
      }
      const rms = Math.sqrt(sum / analyserDataArray.length)
      setAmplitude(Math.min(1, rms * 3)) // Scale up for visibility
    }
    amplitudeFrameId = requestAnimationFrame(updateAmplitude)
  }

  async function startCapture(
    onAudioChunk: (base64: string) => void
  ): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        sampleRate: 16000,
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })

    captureStream = stream
    captureContext = new AudioContext({ sampleRate: 16000 })
    const source = captureContext.createMediaStreamSource(stream)

    // Analyser for amplitude
    analyser = captureContext.createAnalyser()
    analyser.fftSize = 256
    analyserDataArray = new Uint8Array(analyser.frequencyBinCount)
    source.connect(analyser)

    // ScriptProcessor for PCM capture
    scriptProcessor = captureContext.createScriptProcessor(1024, 1, 1)
    source.connect(scriptProcessor)
    scriptProcessor.connect(captureContext.destination)

    scriptProcessor.onaudioprocess = (e) => {
      if (isMuted()) return
      const inputData = e.inputBuffer.getChannelData(0)
      const rms = computeRMS(inputData)
      const int16 = float32ToInt16(inputData)
      const base64 = int16ArrayToBase64(int16)
      const isSpeech = rms >= VAD_RMS_THRESHOLD

      if (isSpeech) {
        // Speech detected — flush lead-in buffer first if transitioning from silence
        if (!vad.isSpeaking) {
          for (const buffered of vad.leadInBuffer) {
            onAudioChunk(buffered)
          }
          vad.leadInBuffer = []
        }
        vad.isSpeaking = true
        vad.silenceCount = 0
        onAudioChunk(base64)
      } else if (vad.isSpeaking) {
        // In hold period — keep sending to avoid clipping word endings
        vad.silenceCount++
        onAudioChunk(base64)
        if (vad.silenceCount >= VAD_HOLD_CHUNKS) {
          vad.isSpeaking = false
          vad.silenceCount = 0
          vad.leadInBuffer = []
        }
      } else {
        // Silence — buffer for lead-in only
        vad.leadInBuffer.push(base64)
        if (vad.leadInBuffer.length > VAD_LEAD_IN_CHUNKS) {
          vad.leadInBuffer.shift()
        }
      }
    }

    // Start amplitude monitoring
    amplitudeFrameId = requestAnimationFrame(updateAmplitude)
  }

  function stopCapture() {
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
      captureContext.close()
      captureContext = null
    }

    if (captureStream) {
      captureStream.getTracks().forEach((t) => t.stop())
      captureStream = null
    }

    setAmplitude(0)
    vad = createVADState()
  }

  function getPlaybackContext(): AudioContext {
    if (!playbackContext || playbackContext.state === "closed") {
      playbackContext = new AudioContext({ sampleRate: 24000 })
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

    const buffer = ctx.createBuffer(1, float32.length, 24000)
    buffer.copyToChannel(float32, 0)

    const source = ctx.createBufferSource()
    source.buffer = buffer

    source.connect(ctx.destination)

    // Seamless scheduling
    const now = ctx.currentTime
    if (nextPlayTime < now) {
      nextPlayTime = now
    }
    source.start(nextPlayTime)
    nextPlayTime += buffer.duration

    activeSources.push(source)
    source.onended = () => {
      const idx = activeSources.indexOf(source)
      if (idx !== -1) activeSources.splice(idx, 1)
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
  }

  function toggleMute() {
    const newMuted = !isMuted()
    setIsMuted(newMuted)
    // Mute/unmute the capture stream tracks
    if (captureStream) {
      const tracks = captureStream.getAudioTracks()
      for (const track of tracks) {
        track.enabled = !newMuted
      }
    }
  }

  onCleanup(() => {
    stopCapture()
    flushPlayback()
    if (playbackContext) {
      playbackContext.close()
      playbackContext = null
    }
  })

  return {
    startCapture,
    stopCapture,
    playPCM,
    flushPlayback,
    amplitude,
    isMuted,
    toggleMute,
  }
}
