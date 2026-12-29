import { Accessor, createSignal, onCleanup } from "solid-js"
import {
  DictationChunksMissingError,
  transcribeDictationSession,
} from "@/api/dictationSessions"
import {
  requestRealtimeTranscriptionToken,
  transcribeAudio,
} from "@/api/transcription"
import {
  ElevenLabsRealtimeClient,
  type RealtimeSocketFactory,
} from "@/lib/dictation/elevenLabsRealtimeClient"
import {
  computeRmsLevel,
  DICTATION_SAMPLE_RATE,
  encodePcm16ChunksToWavFile,
  float32ToInt16Pcm,
  int16ToBase64,
  resampleFloat32,
} from "@/lib/dictation/pcmAudio"
import {
  applyCommittedTranscript,
  applyPartialTranscript,
  clearPartialTranscript,
  createDictationTranscript,
  type DictationTranscriptState,
  finalizeDictationTranscript,
  renderDictationTranscript,
} from "@/lib/dictation/transcriptMerge"
import { getSpeechLanguages } from "@/lib/dictation/speechLanguages"
import {
  RecordingSafekeeper,
  type UploadedSession,
} from "@/lib/dictation/recordingSafekeeper"
import { loadRecordingPcm } from "@/lib/dictation/recordingStore"
import {
  isTranscriptionEmptyError,
  LOW_CONFIDENCE_WARNING,
  transcriptionFailureMessage,
} from "@/lib/dictation/transcriptionErrors"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import {
  classifyMicrophoneError,
  type MicrophoneErrorInfo,
} from "@/lib/microphoneErrors"
import { useT } from "@/i18n"
import { DAILY_LIMIT_CODE } from "@/lib/errors/limitRefusal"
import { isDesktopApp, isNativePlatform } from "@/lib/platform"
import { getErrorCode } from "@/types/errors"

export type RealtimeDictationStatus =
  | "idle"
  | "requesting-mic"
  | "connecting"
  | "streaming"
  | "fallback-recording"
  | "finalizing"
  | "post-recording"
  | "error"

export interface UseRealtimeDictationOptions {
  onLiveText?: (text: string) => void
  createSocket?: RealtimeSocketFactory
  connectTimeoutMs?: number
  commitTimeoutMs?: number
  maxFallbackSamples?: number
  maxPreSessionChunks?: number
  /**
   * Starts the copy of the audio that survives a reload or a failed
   * transcription (IndexedDB, plus the backend session when uploads are on).
   * Omitted in tests and surfaces that do not keep one.
   */
  createSafekeeper?: () => RecordingSafekeeper | null
  /** How long stop() waits for uploads to drain before sending the WAV. */
  uploadDrainTimeoutMs?: number
  /** The signed-in uid; restore() only opens that account's recordings. */
  ownerUid?: () => string | null | undefined
}

export interface UseRealtimeDictationReturn {
  status: Accessor<RealtimeDictationStatus>
  transcript: Accessor<DictationTranscriptState>
  liveText: Accessor<string>
  partialText: Accessor<string>
  recordingTime: Accessor<number>
  levelBars: Accessor<number[]>
  waveformSamples: Accessor<number[]>
  fallbackNotice: Accessor<string | null>
  truncationWarning: Accessor<string | null>
  error: Accessor<string | null>
  /** The batch transcript looks too short for the recording; audio is kept. */
  lowConfidence: Accessor<boolean>
  permissionError: Accessor<MicrophoneErrorInfo | null>
  fallbackAudioFile: Accessor<File | null>
  start: (baseText?: string) => Promise<void>
  stop: () => Promise<string | null>
  cancel: () => string
  retryBatchTranscribe: () => Promise<string | null>
  /** Keep a low-confidence transcript as the final text. */
  acceptTranscript: () => string | null
  /**
   * Drop tentative batch text, e.g. before sending the recording instead.
   * Returns the committed text that remains, read from the hook's own ref so
   * callers need not wait for the transcript signal to settle.
   */
  discardBatchText: () => string
  getFallbackAudioFile: () => File | null
  /**
   * Re-opens a recording a previous visit left on this device and transcribes
   * it, landing in the same post-recording state a failed attempt would.
   */
  restore: (recordingId: string, baseText?: string) => Promise<string | null>
  /**
   * The recording is done with: its text reached the composer, or it left as
   * audio. Drops both copies. stop(), retryBatchTranscribe() and restore()
   * return text without releasing, so text that never lands keeps its copy.
   */
  releaseRecording: () => void
  /**
   * Takes the recording out of the hook before its text is delivered, so a
   * delivery that closes the recorder (and runs its cleanup) cannot keep it.
   * Call discard() once delivery returned, or keep() if it threw.
   */
  detachRecording: () => { discard: () => void; keep: () => void }
}

const MINI_BAR_COUNT = 5
const EMPTY_BARS = [12, 12, 12, 12, 12]
const WAVEFORM_MAX_BARS = 56
const WAVEFORM_TICK_MS = 85
const DEFAULT_COMMIT_TIMEOUT_MS = 1500
// 10 minutes at 16 kHz mono (19.2 MB): the same cap as the device and server
// copies, so whichever copy is transcribed or attached is the same recording.
const MAX_FALLBACK_SAMPLES = DICTATION_SAMPLE_RATE * 600
const DEFAULT_MAX_PRE_SESSION_CHUNKS = 64
const DEFAULT_UPLOAD_DRAIN_TIMEOUT_MS = 10_000
export const RECORDING_GONE_ERROR =
  "That recording is no longer on this device."
export const RECOVERED_NOTICE = "Recovered your unsent recording."
export const RECORDING_UNREADABLE_ERROR =
  "Couldn't open the saved recording. It is still on this device: close this and choose Recover to try again."
const FALLBACK_TRUNCATION_WARNING =
  "The recording exceeded its length limit and was cut off; the transcript covers only the beginning."

export function useRealtimeDictation(
  options: UseRealtimeDictationOptions = {}
): UseRealtimeDictationReturn {
  const t = useT()
  const maxFallbackSamples = options.maxFallbackSamples ?? MAX_FALLBACK_SAMPLES
  const maxPreSessionChunks =
    options.maxPreSessionChunks ?? DEFAULT_MAX_PRE_SESSION_CHUNKS

  const [status, setStatus] = createSignal<RealtimeDictationStatus>("idle")
  const [transcript, setTranscript] = createSignal<DictationTranscriptState>(
    createDictationTranscript("")
  )
  const [recordingTime, setRecordingTime] = createSignal(0)
  const [levelBars, setLevelBars] = createSignal<number[]>(EMPTY_BARS)
  const [waveformSamples, setWaveformSamples] = createSignal<number[]>([])
  const [fallbackNotice, setFallbackNotice] = createSignal<string | null>(null)
  const [truncationWarning, setTruncationWarning] = createSignal<string | null>(
    null
  )
  const [error, setError] = createSignal<string | null>(null)
  const [lowConfidence, setLowConfidence] = createSignal(false)
  const [permissionError, setPermissionError] =
    createSignal<MicrophoneErrorInfo | null>(null)
  const [fallbackAudioFile, setFallbackAudioFile] = createSignal<File | null>(
    null
  )

  const liveText = () => renderDictationTranscript(transcript()).fullText
  const partialText = () => transcript().partialText

  let sessionSeq = 0
  let baseTextRef = ""
  let statusRef: RealtimeDictationStatus = "idle"
  let transcriptRef: DictationTranscriptState = createDictationTranscript("")
  let streamRef: MediaStream | null = null
  let audioContextRef: AudioContext | null = null
  let sourceNodeRef: MediaStreamAudioSourceNode | null = null
  let processorNodeRef: ScriptProcessorNode | null = null
  let muteGainRef: GainNode | null = null
  let timerIntervalRef: ReturnType<typeof setInterval> | null = null
  let waveformIntervalRef: ReturnType<typeof setInterval> | null = null
  let peakLevelSinceLastTick = 0
  let waveformBuffer: number[] = []
  let tokenAbortRef: AbortController | null = null
  let realtimeClientRef: ElevenLabsRealtimeClient | null = null
  let allPcmChunks: Int16Array[] = []
  let allPcmSamples = 0
  let allPcmTruncated = false
  let uncommittedPcmChunks: Int16Array[] = []
  let uncommittedPcmSamples = 0
  let uncommittedPcmTruncated = false
  let commitTransportFailed = false
  // Transcript before batch text was merged in, so a retry after a
  // low-confidence result replaces that text instead of appending it again.
  let batchBaseTranscript: DictationTranscriptState | null = null
  // The safety copy of this recording (device and, when on, backend), and the
  // backend session to transcribe instead of uploading the WAV.
  let safekeeper: RecordingSafekeeper | null = null
  let uploadedSession: UploadedSession | null = null
  // Whether the server copy was cut at its own (10 min) cap; the WAV's cap is
  // separate, so truncation follows whichever copy was transcribed.
  let sessionTruncated = false

  // Keep this recording's device copy for recovery and stop tracking it: the
  // tail is written, and the server copy, which nothing can reach again, is
  // deleted.
  const retainDeviceCopy = () => {
    const keeper = safekeeper
    safekeeper = null
    uploadedSession = null
    if (!keeper) return
    void keeper.finish()
    keeper.releaseServerCopy()
  }

  const releaseSafekeeping = () => {
    safekeeper?.discard()
    safekeeper = null
    uploadedSession = null
  }

  // The session path transcribes the whole recording server-side. "No words"
  // and a reached limit are answers; any other failure (missing chunks, 5xx, network) falls back
  // to the WAV the client holds, and later retries go straight to the WAV.
  const batchTranscribe = async (
    audioFile: File,
    seq: number
  ): Promise<{
    result: Awaited<ReturnType<typeof transcribeAudio>>
    usedSession: boolean
  }> => {
    const session = uploadedSession
    if (session) {
      const result = await transcribeDictationSession(
        session.sessionId,
        session.chunkCount
      )
      // Superseded (cancelled, restarted): the caller discards the result,
      // so do not touch shared state or upload the WAV for nothing.
      if (seq !== sessionSeq) return { result, usedSession: true }
      if (
        !result.err ||
        isTranscriptionEmptyError(result.err) ||
        // The WAV counts towards the same limit.
        getErrorCode(result.err) === DAILY_LIMIT_CODE
      ) {
        return { result, usedSession: true }
      }
      if (!(result.err instanceof DictationChunksMissingError)) {
        console.warn("[dictation] session transcription failed; using WAV")
      }
      uploadedSession = null
    }
    return { result: await transcribeAudio(audioFile), usedSession: false }
  }

  const updateStatus = (nextStatus: RealtimeDictationStatus) => {
    statusRef = nextStatus
    setStatus(nextStatus)
  }

  const updateTranscript = (nextState: DictationTranscriptState) => {
    transcriptRef = nextState
    setTranscript(nextState)
  }

  const emitLiveText = (nextState: DictationTranscriptState) => {
    updateTranscript(nextState)
    options.onLiveText?.(renderDictationTranscript(nextState).fullText)
  }

  const pushPcmBuffer = (
    target: Int16Array[],
    currentSamples: number,
    chunk: Int16Array
  ): { samples: number; truncated: boolean } => {
    if (currentSamples + chunk.length > maxFallbackSamples) {
      return { samples: currentSamples, truncated: true }
    }
    target.push(chunk)
    return { samples: currentSamples + chunk.length, truncated: false }
  }

  const shapeWaveformAmplitude = (level: number): number => {
    if (level <= 0.04) return 0
    return Math.min(1, Math.pow(level, 0.72))
  }

  const pushWaveformSample = (level: number) => {
    const amplitude = shapeWaveformAmplitude(level)
    const next =
      waveformBuffer.length >= WAVEFORM_MAX_BARS
        ? [...waveformBuffer.slice(1), amplitude]
        : [...waveformBuffer, amplitude]
    waveformBuffer = next
    setWaveformSamples(next)
  }

  const updateMiniBars = (level: number) => {
    const weights = [0.65, 0.9, 1.0, 0.85, 0.6]
    const bars = weights.map((weight, index) => {
      const wave = 0.88 + 0.12 * Math.sin(Date.now() / 120 + index * 1.1)
      const scaled = Math.min(1, level * weight * wave)
      return Math.max(14, Math.round(scaled * 100))
    })
    setLevelBars(bars)
  }

  const stopAudioCapture = () => {
    if (timerIntervalRef !== null) {
      clearInterval(timerIntervalRef)
      timerIntervalRef = null
    }
    if (waveformIntervalRef !== null) {
      clearInterval(waveformIntervalRef)
      waveformIntervalRef = null
    }
    peakLevelSinceLastTick = 0
    if (processorNodeRef) {
      processorNodeRef.onaudioprocess = null
      try {
        processorNodeRef.disconnect()
      } catch {
        // Ignore disconnect errors during teardown.
      }
      processorNodeRef = null
    }
    if (sourceNodeRef) {
      try {
        sourceNodeRef.disconnect()
      } catch {
        // Ignore disconnect errors during teardown.
      }
      sourceNodeRef = null
    }
    if (muteGainRef) {
      try {
        muteGainRef.disconnect()
      } catch {
        // Ignore disconnect errors during teardown.
      }
      muteGainRef = null
    }
    if (streamRef) {
      streamRef.getTracks().forEach((track) => track.stop())
      streamRef = null
    }
    if (audioContextRef) {
      void audioContextRef.close()
      audioContextRef = null
    }
    setLevelBars(EMPTY_BARS)
  }

  const stopRealtimeTransport = () => {
    if (tokenAbortRef) {
      tokenAbortRef.abort()
      tokenAbortRef = null
    }
    if (realtimeClientRef) {
      realtimeClientRef.close()
      realtimeClientRef = null
    }
  }

  const switchToFallbackRecording = (notice: string) => {
    stopRealtimeTransport()
    const currentStatus = statusRef
    if (
      currentStatus !== "connecting" &&
      currentStatus !== "streaming" &&
      currentStatus !== "fallback-recording"
    ) {
      return
    }
    // Discard unverified partial text when live stream drops so we do not
    // duplicate or freeze stale words before batch transcription runs.
    const cleaned = clearPartialTranscript(transcriptRef)
    if (cleaned !== transcriptRef) {
      emitLiveText(cleaned)
    }
    setFallbackNotice(notice)
    updateStatus("fallback-recording")
  }

  const start = async (baseText = ""): Promise<void> => {
    const seq = ++sessionSeq
    stopRealtimeTransport()
    stopAudioCapture()

    baseTextRef = baseText
    allPcmChunks = []
    allPcmSamples = 0
    allPcmTruncated = false
    uncommittedPcmChunks = []
    uncommittedPcmSamples = 0
    uncommittedPcmTruncated = false
    commitTransportFailed = false
    batchBaseTranscript = null
    // A copy from an earlier attempt in this recorder (e.g. a low-confidence
    // result) is kept for recovery, never deleted here.
    retainDeviceCopy()
    sessionTruncated = false
    setLowConfidence(false)
    setError(null)
    setPermissionError(null)
    setFallbackNotice(null)
    setTruncationWarning(null)
    setFallbackAudioFile(null)
    setRecordingTime(0)
    waveformBuffer = []
    peakLevelSinceLastTick = 0
    setWaveformSamples([])
    updateTranscript(createDictationTranscript(baseText))
    updateStatus("requesting-mic")

    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
    } catch (err) {
      if (seq !== sessionSeq) return
      console.error("Failed to start dictation microphone:", err)
      const microphoneError = classifyMicrophoneError(err, {
        isNative: isNativePlatform(),
        isDesktop: isDesktopApp(),
        t,
      })
      setError(microphoneError.message)
      setPermissionError(
        microphoneError.reason === "denied" ? microphoneError : null
      )
      updateStatus("error")
      return
    }

    if (seq !== sessionSeq) {
      stream.getTracks().forEach((track) => track.stop())
      return
    }

    streamRef = stream

    try {
      // Use the device's native sample rate so Gecko/Firefox never throws
      // NotSupportedError on createMediaStreamSource; resampleFloat32 converts
      // from audioContext.sampleRate to DICTATION_SAMPLE_RATE (16 kHz).
      const audioContext = new AudioContext()
      audioContextRef = audioContext
      if (
        audioContext.state === "suspended" &&
        typeof audioContext.resume === "function"
      ) {
        await audioContext.resume().catch(() => {})
      }

      const source = audioContext.createMediaStreamSource(stream)
      sourceNodeRef = source

      const processor = audioContext.createScriptProcessor(2048, 1, 1)
      processorNodeRef = processor

      // Route through a zero-gain node so audio callbacks fire without echoing mic audio.
      const muteGain =
        typeof audioContext.createGain === "function"
          ? audioContext.createGain()
          : null
      if (muteGain) {
        muteGain.gain.value = 0
        muteGainRef = muteGain
        source.connect(processor)
        processor.connect(muteGain)
        muteGain.connect(audioContext.destination)
      } else {
        source.connect(processor)
        processor.connect(audioContext.destination)
      }

      const inputSampleRate = audioContext.sampleRate || DICTATION_SAMPLE_RATE
      safekeeper = options.createSafekeeper?.() ?? null
      const keeper = safekeeper
      processor.onaudioprocess = (event: AudioProcessingEvent) => {
        if (seq !== sessionSeq) return
        const channel = event.inputBuffer.getChannelData(0)
        if (!channel || channel.length === 0) return

        const rmsLevel = computeRmsLevel(channel)
        updateMiniBars(rmsLevel)
        peakLevelSinceLastTick = Math.max(peakLevelSinceLastTick, rmsLevel)
        if (waveformBuffer.length === 0) {
          pushWaveformSample(peakLevelSinceLastTick)
          peakLevelSinceLastTick = 0
        }

        const resampled = resampleFloat32(
          channel,
          inputSampleRate,
          DICTATION_SAMPLE_RATE
        )
        const pcm16 = float32ToInt16Pcm(resampled)

        keeper?.push(pcm16)

        const allPush = pushPcmBuffer(allPcmChunks, allPcmSamples, pcm16)
        allPcmSamples = allPush.samples
        if (allPush.truncated) allPcmTruncated = true

        const uncommittedPush = pushPcmBuffer(
          uncommittedPcmChunks,
          uncommittedPcmSamples,
          pcm16
        )
        uncommittedPcmSamples = uncommittedPush.samples
        if (uncommittedPush.truncated) uncommittedPcmTruncated = true

        if (realtimeClientRef) {
          realtimeClientRef.sendAudioChunk(int16ToBase64(pcm16))
        }
      }
    } catch (err) {
      if (seq !== sessionSeq) return
      console.error("Failed to initialize dictation audio pipeline:", err)
      stopAudioCapture()
      setError("Could not initialize microphone audio capture.")
      updateStatus("error")
      return
    }

    updateStatus("connecting")
    triggerHaptic(HapticPattern.Medium)

    timerIntervalRef = setInterval(() => {
      setRecordingTime((prev) => prev + 1)
    }, 1000)

    waveformIntervalRef = setInterval(() => {
      if (seq !== sessionSeq) return
      pushWaveformSample(peakLevelSinceLastTick)
      peakLevelSinceLastTick = 0
    }, WAVEFORM_TICK_MS)

    const abortController = new AbortController()
    tokenAbortRef = abortController

    const tokenResult = await requestRealtimeTranscriptionToken(
      abortController.signal
    )
    if (seq !== sessionSeq) return
    tokenAbortRef = null

    if (tokenResult.err || !tokenResult.ok) {
      switchToFallbackRecording(
        "Live dictation unavailable. Recording will transcribe when you stop."
      )
      return
    }

    // If token minting took long enough to fill or exceed the pre-session
    // socket buffer, fall back to batch instead of overflowing before
    // session_started or dropping opening speech.
    if (uncommittedPcmChunks.length >= maxPreSessionChunks) {
      switchToFallbackRecording(
        "Live dictation took too long to connect. Recording will transcribe when you stop."
      )
      return
    }

    const tokenInfo = tokenResult.ok
    const [primaryLanguage, ...otherLanguages] = getSpeechLanguages()
    const client = new ElevenLabsRealtimeClient(
      {
        wsUrl: tokenInfo.wsUrl,
        token: tokenInfo.token,
        modelId: tokenInfo.modelId,
        sampleRate: tokenInfo.sampleRate,
        audioFormat: tokenInfo.audioFormat,
        commitStrategy: tokenInfo.commitStrategy,
        languageCode: primaryLanguage,
        secondaryLanguages: otherLanguages,
        connectTimeoutMs: options.connectTimeoutMs,
        maxBufferedChunks: maxPreSessionChunks,
        createSocket: options.createSocket,
      },
      {
        onSessionStarted: () => {
          if (seq !== sessionSeq) return
          updateStatus("streaming")
        },
        onPartialTranscript: (text) => {
          if (seq !== sessionSeq) return
          emitLiveText(applyPartialTranscript(transcriptRef, text))
        },
        onCommittedTranscript: (text) => {
          if (seq !== sessionSeq) return
          const next = applyCommittedTranscript(transcriptRef, text)
          if (text.trim()) {
            uncommittedPcmChunks = []
            uncommittedPcmSamples = 0
            uncommittedPcmTruncated = false
          }
          emitLiveText(next)
        },
        onError: () => {
          if (seq !== sessionSeq) return
          if (statusRef === "finalizing") {
            commitTransportFailed = true
            return
          }
          const hadCommitted = transcriptRef.committedSegments.length > 0
          switchToFallbackRecording(
            hadCommitted
              ? "Live connection interrupted. Remaining audio will transcribe when you stop."
              : "Live dictation unavailable. Recording will transcribe when you stop."
          )
        },
        onClose: ({ expected }) => {
          if (seq !== sessionSeq || expected) return
          if (statusRef === "finalizing") {
            commitTransportFailed = true
            return
          }
          const hadCommitted = transcriptRef.committedSegments.length > 0
          switchToFallbackRecording(
            hadCommitted
              ? "Live connection interrupted. Remaining audio will transcribe when you stop."
              : "Live dictation unavailable. Recording will transcribe when you stop."
          )
        },
      }
    )

    // Queue all pre-token PCM before attaching the live handler so each chunk
    // is sent exactly once in chronological order.
    for (const chunk of uncommittedPcmChunks) {
      client.sendAudioChunk(int16ToBase64(chunk))
    }

    realtimeClientRef = client
    client.connect()
  }

  const runBatchTranscription = async (
    audioFile: File,
    seq: number,
    wasTruncated: boolean
  ): Promise<string | null> => {
    setError(null)
    setLowConfidence(false)
    updateStatus("finalizing")
    if (batchBaseTranscript === null) batchBaseTranscript = transcriptRef
    const base = batchBaseTranscript

    const batch = await batchTranscribe(audioFile, seq)
    const result = batch.result
    const truncated = batch.usedSession ? sessionTruncated : wasTruncated
    if (seq !== sessionSeq) return null

    if (result.err) {
      // Never drop the recording: keep it for retry or to send as audio, and
      // say what happened. A low-confidence transcript from an earlier attempt
      // stays visible and can still be kept.
      setLowConfidence(transcriptRef !== base)
      setFallbackAudioFile(audioFile)
      setError(transcriptionFailureMessage(result.err, t))
      updateStatus("post-recording")
      return null
    }

    const batchText = result.ok?.text?.trim() ?? ""
    const merged = applyCommittedTranscript(base, batchText)
    const rendered = renderDictationTranscript(merged)
    emitLiveText(merged)
    if (result.ok?.lowConfidence) {
      // Show the text but do not hand it to send; the person keeps it,
      // retries, or sends the recording itself.
      setFallbackAudioFile(audioFile)
      setLowConfidence(true)
      // Keep the truncation signal: keeping this text must still warn that
      // part of the recording was cut off.
      setTruncationWarning(truncated ? FALLBACK_TRUNCATION_WARNING : null)
      setError(LOW_CONFIDENCE_WARNING)
      updateStatus("post-recording")
      return null
    }
    batchBaseTranscript = null
    // The copy stays until the caller confirms the text reached the composer
    // (releaseRecording); if the recorder goes away first, it is kept.
    setFallbackAudioFile(null)
    setFallbackNotice(truncated ? FALLBACK_TRUNCATION_WARNING : null)
    setTruncationWarning(truncated ? FALLBACK_TRUNCATION_WARNING : null)
    setError(null)
    updateStatus("idle")
    return rendered.fullText
  }

  const stop = async (): Promise<string | null> => {
    const currentStatus = statusRef
    if (
      currentStatus !== "connecting" &&
      currentStatus !== "streaming" &&
      currentStatus !== "fallback-recording"
    ) {
      return null
    }

    const seq = sessionSeq
    triggerHaptic(HapticPattern.Medium)
    stopAudioCapture()
    const keeper = safekeeper
    // Fire the tail write now; it is short and must not wait on the network.
    const keeperFinished = keeper?.finish() ?? Promise.resolve()

    if (currentStatus === "streaming" && realtimeClientRef) {
      const client = realtimeClientRef
      realtimeClientRef = null
      commitTransportFailed = false
      updateStatus("finalizing")
      const commitAcknowledged = await client.commitAndClose(
        options.commitTimeoutMs ?? DEFAULT_COMMIT_TIMEOUT_MS
      )
      if (seq !== sessionSeq) return null

      if (
        !commitTransportFailed &&
        (commitAcknowledged || uncommittedPcmChunks.length === 0)
      ) {
        const finalized = finalizeDictationTranscript(transcriptRef)
        emitLiveText(finalized.state)
        setFallbackNotice(null)
        setTruncationWarning(null)
        setError(null)
        updateStatus("idle")
        return finalized.text
      }

      // Transport failed or commit timed out with buffered audio remaining:
      // fall back to batch transcribing uncommitted audio so the final segment
      // is not lost.
      const cleaned = clearPartialTranscript(transcriptRef)
      if (cleaned !== transcriptRef) {
        emitLiveText(cleaned)
      }
      setFallbackNotice(
        "Live connection interrupted while finishing. Transcribing remaining audio..."
      )
    }

    // Fallback or stopped while still connecting: transcribe captured audio via batch endpoint.
    stopRealtimeTransport()
    const hasCommitted = transcriptRef.committedSegments.length > 0
    const chunksToTranscribe = hasCommitted
      ? uncommittedPcmChunks
      : allPcmChunks
    const bufferTruncated = hasCommitted
      ? uncommittedPcmTruncated
      : allPcmTruncated

    if (chunksToTranscribe.length === 0) {
      const finalized = finalizeDictationTranscript(transcriptRef)
      emitLiveText(finalized.state)
      setFallbackNotice(null)
      setTruncationWarning(null)
      setError(null)
      updateStatus("idle")
      return finalized.text
    }

    const wavFile = encodePcm16ChunksToWavFile(
      chunksToTranscribe,
      DICTATION_SAMPLE_RATE
    )
    setFallbackAudioFile(wavFile)
    // Stopped: from here a Cancel keeps the device copy.
    updateStatus("finalizing")
    await keeperFinished
    if (seq !== sessionSeq) return null
    // The backend session holds the whole recording, so it can stand in for
    // the WAV only when the whole recording is what needs transcribing.
    if (keeper && !hasCommitted) {
      updateStatus("finalizing")
      const session = await keeper.uploadedSession(
        options.uploadDrainTimeoutMs ?? DEFAULT_UPLOAD_DRAIN_TIMEOUT_MS
      )
      // A cancel or a new recording while waiting owns the shared state now.
      if (seq !== sessionSeq) return null
      uploadedSession = session
      sessionTruncated = keeper.truncated
    }
    return runBatchTranscription(wavFile, seq, bufferTruncated)
  }

  const retryBatchTranscribe = async (): Promise<string | null> => {
    const file = fallbackAudioFile()
    if (!file || statusRef !== "post-recording") return null
    const hasCommitted =
      (batchBaseTranscript ?? transcriptRef).committedSegments.length > 0
    const bufferTruncated = hasCommitted
      ? uncommittedPcmTruncated
      : allPcmTruncated
    return runBatchTranscription(file, sessionSeq, bufferTruncated)
  }

  const acceptTranscript = (): string | null => {
    if (statusRef !== "post-recording" || !lowConfidence()) return null
    const finalized = finalizeDictationTranscript(transcriptRef)
    emitLiveText(finalized.state)
    batchBaseTranscript = null
    // Released by the caller once the text lands (releaseRecording).
    setLowConfidence(false)
    setFallbackAudioFile(null)
    setFallbackNotice(null)
    // truncationWarning stays set so the recorder can still announce it.
    setError(null)
    updateStatus("idle")
    return finalized.text
  }

  const discardBatchText = (): string => {
    if (batchBaseTranscript && transcriptRef !== batchBaseTranscript) {
      emitLiveText(batchBaseTranscript)
    }
    setLowConfidence(false)
    return renderDictationTranscript(clearPartialTranscript(transcriptRef))
      .stableText
  }

  const cancel = (): string => {
    sessionSeq += 1
    stopRealtimeTransport()
    stopAudioCapture()
    // Cancelling an active recording throws it away. Once it has stopped
    // (finalizing, recovering, or post-recording after a failure) the person
    // has no text for it yet, so the device copy is kept: the composer offers
    // it back with a confirmed delete. Attaching it as audio calls
    // releaseRecording() first.
    if (statusRef === "finalizing" || statusRef === "post-recording") {
      retainDeviceCopy()
    } else {
      releaseSafekeeping()
    }
    const original = baseTextRef
    allPcmChunks = []
    allPcmSamples = 0
    allPcmTruncated = false
    uncommittedPcmChunks = []
    uncommittedPcmSamples = 0
    uncommittedPcmTruncated = false
    commitTransportFailed = false
    batchBaseTranscript = null
    setLowConfidence(false)
    setRecordingTime(0)
    waveformBuffer = []
    peakLevelSinceLastTick = 0
    setWaveformSamples([])
    setFallbackNotice(null)
    setTruncationWarning(null)
    setError(null)
    setPermissionError(null)
    setFallbackAudioFile(null)
    updateTranscript(createDictationTranscript(original))
    updateStatus("idle")
    return original
  }

  const releaseRecording = () => {
    releaseSafekeeping()
  }

  const detachRecording = () => {
    const keeper = safekeeper
    safekeeper = null
    uploadedSession = null
    return {
      discard: () => keeper?.discard(),
      keep: () => {
        if (!keeper) return
        void keeper.finish()
        keeper.releaseServerCopy()
      },
    }
  }

  const restore = async (
    recordingId: string,
    baseText = ""
  ): Promise<string | null> => {
    const seq = ++sessionSeq
    stopRealtimeTransport()
    stopAudioCapture()
    // A recording still open in this recorder keeps its device copy.
    retainDeviceCopy()
    safekeeper = RecordingSafekeeper.adopt(recordingId)
    sessionTruncated = false
    baseTextRef = baseText
    batchBaseTranscript = null
    commitTransportFailed = false
    uncommittedPcmChunks = []
    uncommittedPcmSamples = 0
    uncommittedPcmTruncated = false
    setLowConfidence(false)
    setError(null)
    setPermissionError(null)
    setTruncationWarning(null)
    setFallbackAudioFile(null)
    setFallbackNotice(null)
    setRecordingTime(0)
    // Nothing from an earlier recording may be shown as this one's.
    waveformBuffer = []
    peakLevelSinceLastTick = 0
    setWaveformSamples([])
    setLevelBars(EMPTY_BARS)
    updateTranscript(createDictationTranscript(baseText))
    updateStatus("finalizing")

    // Only the signed-in account's recordings can be re-opened.
    const ownerUid = options.ownerUid?.() ?? ""
    const saved = ownerUid
      ? await loadRecordingPcm(recordingId, ownerUid)
      : null
    if (seq !== sessionSeq) return null
    if (saved === "unreadable") {
      // The copy may well still be there; leave it for the notice to offer.
      safekeeper = null
      setError(RECORDING_UNREADABLE_ERROR)
      updateStatus("error")
      return null
    }
    const pcm = saved?.chunks ?? null
    if (!pcm || pcm.length === 0) {
      // Not ours to delete: it is gone, or belongs to another account.
      safekeeper = null
      setError(RECORDING_GONE_ERROR)
      updateStatus("error")
      return null
    }
    allPcmChunks = pcm
    allPcmSamples = pcm.reduce((sum, chunk) => sum + chunk.length, 0)
    // The device copy records whether its cap dropped any audio.
    allPcmTruncated = saved?.truncated ?? false
    setRecordingTime(Math.round(allPcmSamples / DICTATION_SAMPLE_RATE))
    const wavFile = encodePcm16ChunksToWavFile(pcm, DICTATION_SAMPLE_RATE)
    setFallbackAudioFile(wavFile)
    setFallbackNotice(RECOVERED_NOTICE)
    return runBatchTranscription(wavFile, seq, allPcmTruncated)
  }

  onCleanup(() => {
    sessionSeq += 1
    stopRealtimeTransport()
    stopAudioCapture()
    // Leaving mid-recording or with a failed transcript keeps the device copy
    // for recovery: write the tail, never delete it. Recovery re-sends from
    // the device, so the server copy goes.
    retainDeviceCopy()
  })

  return {
    status,
    transcript,
    liveText,
    partialText,
    recordingTime,
    levelBars,
    waveformSamples,
    fallbackNotice,
    truncationWarning,
    error,
    lowConfidence,
    permissionError,
    fallbackAudioFile,
    start,
    stop,
    cancel,
    retryBatchTranscribe,
    acceptTranscript,
    discardBatchText,
    getFallbackAudioFile: fallbackAudioFile,
    restore,
    releaseRecording,
    detachRecording,
  }
}

export { MINI_BAR_COUNT }
