import { Mic, Square, X } from "lucide-solid"
import { createEffect, createSignal, on, onCleanup, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"

interface VoiceInputModalProps {
  isOpen: boolean
  onClose: () => void
  onRecordingComplete: (audioFile: File) => void
}

export default function VoiceInputModal(props: VoiceInputModalProps) {
  const [isRecording, setIsRecording] = createSignal(false)
  const [recordingTime, setRecordingTime] = createSignal(0)
  const [audioLevel, setAudioLevel] = createSignal(0)
  const [error, setError] = createSignal<string | null>(null)

  let mediaRecorderRef: MediaRecorder | null = null
  let audioChunksRef: Blob[] = []
  let streamRef: MediaStream | null = null
  let animationFrameRef: number | null = null
  let timerIntervalRef: ReturnType<typeof setInterval> | null = null
  let audioContextRef: AudioContext | null = null
  let analyserRef: AnalyserNode | null = null

  const startRecording = async () => {
    try {
      setError(null)

      // Request microphone permission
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

      // Start visualization loop
      const updateAudioLevel = () => {
        if (!analyserRef) return

        const dataArray = new Uint8Array(analyserRef.frequencyBinCount)
        analyserRef.getByteFrequencyData(dataArray)

        // Calculate average volume (0-100)
        const average = dataArray.reduce((a, b) => a + b, 0) / dataArray.length
        const normalized = Math.min(100, (average / 128) * 100)
        setAudioLevel(normalized)

        animationFrameRef = requestAnimationFrame(updateAudioLevel)
      }
      updateAudioLevel()

      // Create MediaRecorder
      const mimeType = MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "audio/mp4"

      mediaRecorderRef = new MediaRecorder(stream, { mimeType })

      mediaRecorderRef.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.push(event.data)
        }
      }

      mediaRecorderRef.onstop = () => {
        const audioBlob = new Blob(audioChunksRef, { type: mimeType })
        const fileName = `voice-recording-${Date.now()}.${mimeType.split("/")[1]}`
        const audioFile = new File([audioBlob], fileName, { type: mimeType })

        props.onRecordingComplete(audioFile)
        cleanup()
        props.onClose()
      }

      mediaRecorderRef.start()
      setIsRecording(true)
      triggerHaptic(HapticPattern.Medium)

      // Start timer
      setRecordingTime(0)
      timerIntervalRef = setInterval(() => {
        setRecordingTime((prev) => prev + 1)
      }, 1000)
    } catch (err) {
      console.error("Failed to start recording:", err)
      if (err instanceof Error) {
        if (err.name === "NotAllowedError") {
          setError(
            "Microphone permission denied. Please enable microphone access in your browser settings."
          )
        } else if (err.name === "NotFoundError") {
          setError(
            "No microphone found. Please connect a microphone and try again."
          )
        } else {
          setError("Failed to start recording. Please try again.")
        }
      }
      cleanup()
    }
  }

  const stopRecording = () => {
    if (mediaRecorderRef && mediaRecorderRef.state !== "inactive") {
      mediaRecorderRef.stop()
      triggerHaptic(HapticPattern.Medium)
    }
  }

  const cleanup = () => {
    setIsRecording(false)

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

    mediaRecorderRef = null
    analyserRef = null
    setAudioLevel(0)
    setRecordingTime(0)
  }

  const handleClose = () => {
    cleanup()
    props.onClose()
  }

  // Auto-start recording when modal opens (only track props.isOpen to avoid re-triggering)
  createEffect(
    on(
      () => props.isOpen,
      (isOpen: boolean) => {
        if (isOpen && !isRecording() && !error()) {
          startRecording()
        }
      }
    )
  )

  // Cleanup on unmount or close
  onCleanup(() => {
    cleanup()
  })

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins}:${secs.toString().padStart(2, "0")}`
  }

  return (
    <Show when={props.isOpen}>
      <div
        class="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm"
        onClick={handleClose}
      >
        <div
          class="relative w-full max-w-md mx-4 bg-background rounded-lg shadow-lg border border-border p-6"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Close button */}
          <Button
            variant="ghost"
            size="icon"
            class="absolute right-2 top-2 h-8 w-8"
            onClick={handleClose}
            aria-label="Close"
          >
            <X class="h-4 w-4" />
          </Button>

          {/* Content */}
          <div class="flex flex-col items-center gap-6 mt-2">
            <Show when={error()}>
              <div class="w-full p-3 bg-destructive/10 border border-destructive/20 rounded-lg text-sm text-destructive">
                {error()}
              </div>
            </Show>

            <Show when={!error()}>
              <>
                {/* Microphone icon with pulsing animation */}
                <div class="relative">
                  <div
                    class={cn(
                      "absolute inset-0 rounded-full bg-primary/20",
                      isRecording() && "animate-ping"
                    )}
                  />
                  <div class="relative h-24 w-24 rounded-full bg-primary/10 flex items-center justify-center">
                    <Mic class="h-12 w-12 text-primary" />
                  </div>
                </div>

                {/* Recording time */}
                <div class="text-2xl font-mono font-semibold">
                  {formatTime(recordingTime())}
                </div>

                {/* Audio level visualization */}
                <div class="w-full">
                  <div class="h-2 bg-muted rounded-full overflow-hidden">
                    <div
                      class="h-full bg-primary transition-all duration-100"
                      style={{
                        width: `${audioLevel()}%`,
                      }}
                    />
                  </div>
                </div>

                {/* Instructions */}
                <p class="text-sm text-muted-foreground text-center">
                  <Show when={isRecording()} fallback="Starting recording...">
                    Speak now. Tap stop when finished.
                  </Show>
                </p>

                {/* Stop button */}
                <Show when={isRecording()}>
                  <Button
                    variant="destructive"
                    size="lg"
                    onClick={stopRecording}
                    class="w-full gap-2"
                  >
                    <Square class="h-5 w-5" />
                    Stop Recording
                  </Button>
                </Show>
              </>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  )
}
