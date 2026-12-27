import { Accessor, createSignal, onCleanup } from "solid-js"
import { transcribeAudio } from "@/api/transcription"
import {
  isTranscriptionEmptyError,
  LOW_CONFIDENCE_RECORDING_WARNING,
  NO_SPEECH_ERROR,
} from "@/lib/dictation/transcriptionErrors"
import { useT } from "@/i18n"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import {
  classifyMicrophoneError,
  type MicrophoneErrorInfo,
} from "@/lib/microphoneErrors"
import { isDesktopApp, isNativePlatform } from "@/lib/platform"
import { getErrorMessage } from "@/types/errors"

export type VoicePhase =
  | { state: "idle" }
  | { state: "recording" }
  | { state: "post-recording"; audioFile: File }
  | { state: "transcribing"; audioFile: File }

export interface UseVoiceRecorderReturn {
  phase: Accessor<VoicePhase>
  error: Accessor<string | null>
  permissionError: Accessor<MicrophoneErrorInfo | null>
  recordingTime: Accessor<number>
  frequencyData: Accessor<Uint8Array>
  startRecording: () => Promise<void>
  stopRecording: () => void
  cancel: () => void
  getAudioFile: () => File | null
  transcribe: () => Promise<string | null>
}

const EMPTY_FREQUENCY_DATA = new Uint8Array(0)

export function useVoiceRecorder(): UseVoiceRecorderReturn {
  const t = useT()
  const [phase, setPhase] = createSignal<VoicePhase>({ state: "idle" })
  const [error, setError] = createSignal<string | null>(null)
  const [permissionError, setPermissionError] =
    createSignal<MicrophoneErrorInfo | null>(null)
  const [recordingTime, setRecordingTime] = createSignal(0)
  const [frequencyData, setFrequencyData] =
    createSignal<Uint8Array>(EMPTY_FREQUENCY_DATA)

  let mediaRecorderRef: MediaRecorder | null = null
  let audioChunksRef: Blob[] = []
  let streamRef: MediaStream | null = null
  let animationFrameRef: number | null = null
  let timerIntervalRef: ReturnType<typeof setInterval> | null = null
  let audioContextRef: AudioContext | null = null
  let analyserRef: AnalyserNode | null = null
  let mimeTypeRef = "audio/webm"

  const startRecording = async () => {
    try {
      setError(null)
      setPermissionError(null)

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })

      streamRef = stream
      audioChunksRef = []

      // Set up audio visualization
      audioContextRef = new AudioContext()
      const source = audioContextRef.createMediaStreamSource(stream)
      analyserRef = audioContextRef.createAnalyser()
      analyserRef.fftSize = 256
      source.connect(analyserRef)

      // Expose full frequency data for soundwave bars
      const updateFrequencyData = () => {
        if (!analyserRef) return
        const dataArray = new Uint8Array(analyserRef.frequencyBinCount)
        analyserRef.getByteFrequencyData(dataArray)
        setFrequencyData(dataArray)
        animationFrameRef = requestAnimationFrame(updateFrequencyData)
      }
      updateFrequencyData()

      // Create MediaRecorder
      mimeTypeRef = MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "audio/mp4"

      mediaRecorderRef = new MediaRecorder(stream, {
        mimeType: mimeTypeRef,
      })

      mediaRecorderRef.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.push(event.data)
        }
      }

      mediaRecorderRef.onstop = () => {
        const audioBlob = new Blob(audioChunksRef, { type: mimeTypeRef })
        const fileName = `voice-recording-${Date.now()}.${mimeTypeRef.split("/")[1]}`
        const audioFile = new File([audioBlob], fileName, {
          type: mimeTypeRef,
        })

        // Stop visualization and timer but keep the audio file
        stopVisualization()
        setPhase({ state: "post-recording", audioFile })
      }

      mediaRecorderRef.start()
      setPhase({ state: "recording" })
      triggerHaptic(HapticPattern.Medium)

      // Start timer
      setRecordingTime(0)
      timerIntervalRef = setInterval(() => {
        setRecordingTime((prev) => prev + 1)
      }, 1000)
    } catch (err) {
      console.error("Failed to start recording:", err)
      const microphoneError = classifyMicrophoneError(err, {
        isNative: isNativePlatform(),
        isDesktop: isDesktopApp(),
        t,
      })
      setError(microphoneError.message)
      setPermissionError(
        microphoneError.reason === "denied" ? microphoneError : null
      )
      cleanupRecording()
    }
  }

  const stopRecording = () => {
    if (mediaRecorderRef && mediaRecorderRef.state !== "inactive") {
      mediaRecorderRef.stop()
      triggerHaptic(HapticPattern.Medium)
    }
  }

  const stopVisualization = () => {
    if (animationFrameRef !== null) {
      cancelAnimationFrame(animationFrameRef)
      animationFrameRef = null
    }
    if (timerIntervalRef !== null) {
      clearInterval(timerIntervalRef)
      timerIntervalRef = null
    }
    if (streamRef) {
      streamRef.getTracks().forEach((track) => track.stop())
      streamRef = null
    }
    if (audioContextRef) {
      audioContextRef.close()
      audioContextRef = null
    }
    analyserRef = null
    setFrequencyData(EMPTY_FREQUENCY_DATA)
  }

  const cleanupRecording = () => {
    stopVisualization()
    mediaRecorderRef = null
    setRecordingTime(0)
  }

  const cancel = () => {
    if (mediaRecorderRef && mediaRecorderRef.state !== "inactive") {
      // Detach onstop handler to prevent post-recording phase
      mediaRecorderRef.onstop = null
      mediaRecorderRef.stop()
    }
    cleanupRecording()
    setError(null)
    setPermissionError(null)
    setPhase({ state: "idle" })
  }

  const getAudioFile = (): File | null => {
    const current = phase()
    if (
      current.state === "post-recording" ||
      current.state === "transcribing"
    ) {
      return current.audioFile
    }
    return null
  }

  const transcribe = async (): Promise<string | null> => {
    const current = phase()
    if (current.state !== "post-recording") return null

    const audioFile = current.audioFile
    setError(null)
    setPhase({ state: "transcribing", audioFile })

    const result = await transcribeAudio(audioFile)

    if (result.err) {
      setError(
        isTranscriptionEmptyError(result.err)
          ? NO_SPEECH_ERROR
          : `Transcription failed. Your audio has been saved. ${getErrorMessage(result.err)}`
      )
      setPhase({ state: "post-recording", audioFile })
      return null
    }

    if (result.ok?.lowConfidence) {
      // Too little text for the recording: keep the audio and let the person
      // decide, instead of inserting an unreliable transcript.
      setError(LOW_CONFIDENCE_RECORDING_WARNING)
      setPhase({ state: "post-recording", audioFile })
      return null
    }

    setError(null)
    setPhase({ state: "idle" })
    cleanupRecording()
    return result.ok?.text ?? null
  }

  onCleanup(() => {
    if (mediaRecorderRef && mediaRecorderRef.state !== "inactive") {
      mediaRecorderRef.onstop = null
      mediaRecorderRef.stop()
    }
    cleanupRecording()
  })

  return {
    phase,
    error,
    permissionError,
    recordingTime,
    frequencyData,
    startRecording,
    stopRecording,
    cancel,
    getAudioFile,
    transcribe,
  }
}
