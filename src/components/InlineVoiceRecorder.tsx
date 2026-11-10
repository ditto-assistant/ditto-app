import { AudioWaveform, Loader2, PenLine, Square, X } from "lucide-solid"
import {
  createEffect,
  createMemo,
  For,
  Match,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import { toast } from "@/lib/toast"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { useVoiceRecorder } from "@/hooks/useVoiceRecorder"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { openNativeAppSettings } from "@/lib/nativeAppSettings"

const BAR_COUNT = 24
const NOISE_FLOOR = 0.06
const VISUAL_GAIN = 2.4

interface InlineVoiceRecorderProps {
  /** Dictation inserts the transcript after Stop; audio messages keep review. */
  dictation?: boolean
  audioAttachmentDisabledReason?: string
  onAttachAudio: (file: File) => void
  onTranscribe: (text: string) => void
  onCancel: () => void
}

export default function InlineVoiceRecorder(props: InlineVoiceRecorderProps) {
  const t = useT()
  const recorder = useVoiceRecorder()
  const { ensureAIDataConsent } = useAIDataConsent()

  // Auto-start recording once when mounted
  let hasStarted = false
  onSettled(() => {
    hasStarted = true
    track("compose", { action: "record_start", context: "voice" })
    recorder.startRecording()
  })

  // Auto-dismiss when phase returns to idle (recording flow complete)
  // defer: true = only run on changes, never on initial mount (avoids dismissing before recording starts)
  createEffect(
    () => recorder.phase().state,
    (state, previous) => {
      if (previous === undefined) return
      if (hasStarted && state === "idle" && !recorder.error()) {
        props.onCancel()
      }
    }
  )

  const bars = createMemo(() => {
    const data = recorder.frequencyData()
    if (!data || data.length === 0) {
      return new Array(BAR_COUNT).fill(4) as number[]
    }
    const step = Math.max(1, Math.floor(data.length / BAR_COUNT))
    return Array.from({ length: BAR_COUNT }, (_, i) => {
      const start = i * step
      const end = Math.min(data.length, start + step)

      // Use peak energy in each segment instead of a single sparse bin,
      // then apply a noise floor + gain so speaking is clearly visible.
      let peak = 0
      for (let idx = start; idx < end; idx += 1) {
        if (data[idx] > peak) peak = data[idx]
      }

      const normalized = peak / 255
      const gated = Math.max(0, normalized - NOISE_FLOOR)
      const boosted = Math.min(1, gated * VISUAL_GAIN)

      // Nonlinear curve gives more movement for quiet-to-normal speech.
      const eased = Math.pow(boosted, 0.7)
      return Math.max(4, eased * 100)
    })
  })

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins}:${secs.toString().padStart(2, "0")}`
  }

  const handleStop = () => {
    track("compose", {
      action: "record_stop",
      context: "voice",
      duration: recorder.recordingTime(),
    })
    recorder.stopRecording()
  }

  const handleCancel = () => {
    track("compose", { action: "cancel", context: "voice_recording" })
    recorder.cancel()
    props.onCancel()
  }

  const handleRetry = () => {
    void recorder.startRecording()
  }

  const handleAttach = () => {
    const file = recorder.getAudioFile()
    if (file) {
      recorder.cancel()
      props.onAttachAudio(file)
    }
  }

  const handleTranscribe = async () => {
    const consentGranted = await ensureAIDataConsent("voice_transcription")
    if (!consentGranted) {
      toast.info(
        t(msg("AI processing permission is required before transcription."))
      )
      return
    }

    const text = await recorder.transcribe()
    if (text) {
      props.onTranscribe(text)
    }
    // If transcription failed, the hook sets error + stays in post-recording.
    // If it succeeded and phase went idle, the createEffect auto-dismisses.
  }

  // Attempt each recording only once automatically. On failure keep the
  // existing review/retry controls; returning to post-recording must not loop.
  let attemptedDictation: File | undefined
  createEffect(
    () => {
      const phase = recorder.phase()
      return props.dictation && phase.state === "post-recording"
        ? phase.audioFile
        : undefined
    },
    (file) => {
      if (!file || file === attemptedDictation) return
      attemptedDictation = file
      void handleTranscribe()
    }
  )

  return (
    <div
      class="flex items-center w-full relative min-h-12 flex-shrink-0 rounded-lg border border-border bg-card px-3 py-2"
      data-testid="inline-voice-recorder"
    >
      <Switch
        fallback={
          <div class="flex items-center gap-2 w-full justify-center text-sm text-foreground">
            <Loader2 class="h-5 w-5 animate-spin shrink-0 text-primary" />
            <span>
              <T>Requesting microphone access...</T>
            </span>
          </div>
        }
      >
        {/* Error state */}
        <Match when={recorder.error() && recorder.phase().state === "idle"}>
          <div class="flex flex-col gap-2 w-full py-1">
            <div class="text-sm text-destructive" role="alert">
              {recorder.error()}
            </div>
            <div class="flex items-center justify-end gap-2">
              <Show when={recorder.permissionError()?.canOpenSettings}>
                <Button
                  variant="outline"
                  class="min-h-11"
                  onClick={() => void openNativeAppSettings()}
                  aria-label={t(msg("Open Settings"))}
                >
                  <T>Open Settings</T>
                </Button>
              </Show>
              <Button
                variant="outline"
                class="min-h-11"
                onClick={handleRetry}
                aria-label={t(msg("Try microphone again"))}
              >
                <T>Try Again</T>
              </Button>
              <Button
                variant="ghost"
                size="icon"
                class="h-11 w-11 shrink-0 rounded-full"
                onClick={handleCancel}
                aria-label={t(msg("Dismiss error"))}
              >
                <X class="h-5 w-5" />
              </Button>
            </div>
          </div>
        </Match>

        {/* Recording state */}
        <Match when={recorder.phase().state === "recording"}>
          <div class="flex items-center gap-2 w-full">
            {/* Cancel button */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  class="h-10 w-10 shrink-0 rounded-full"
                  onClick={handleCancel}
                  aria-label={t(msg("Cancel recording"))}
                >
                  <X class="h-5 w-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <T>Cancel</T>
              </TooltipContent>
            </Tooltip>

            {/* Soundwave visualization */}
            <div
              role="img"
              aria-label={t(msg("Audio level visualization"))}
              class="flex items-end gap-[2px] h-8 flex-1 px-1"
            >
              <For each={bars()}>
                {(height) => (
                  <div
                    class="flex-1 bg-primary rounded-full transition-[height] duration-100 ease-out min-w-[2px]"
                    style={{ height: `${height}%` }}
                  />
                )}
              </For>
            </div>

            {/* Timer */}
            <span class="text-sm font-mono text-muted-foreground tabular-nums shrink-0">
              {formatTime(recorder.recordingTime())}
            </span>

            {/* Stop button */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="destructive"
                  size="icon"
                  class="inline-voice-stop h-10 w-10 shrink-0 rounded-full"
                  onClick={handleStop}
                  aria-label={t(msg("Stop recording"))}
                  onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                >
                  <Square class="h-4 w-4 fill-current" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <T>Stop recording</T>
              </TooltipContent>
            </Tooltip>
          </div>
        </Match>

        {/* Post-recording state */}
        <Match when={recorder.phase().state === "post-recording"}>
          <div class="flex flex-col gap-2 w-full">
            <Show when={recorder.error()}>
              <p class="text-sm text-destructive text-center">
                {recorder.error()}
              </p>
            </Show>

            <div class="flex items-center justify-center gap-2 w-full">
              {/* Keep as audio */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    class="h-11 rounded-full bg-card no-underline ring-1 ring-border shadow-sm shadow-surface hover:scale-[1.03] hover:ring-primary hover:shadow-md transition-all px-3 gap-2"
                    onClick={handleAttach}
                    disabled={!!props.audioAttachmentDisabledReason}
                    aria-label={t(msg("Attach audio recording"))}
                    onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                  >
                    <AudioWaveform class="h-4 w-4" />
                    <span class="text-sm font-medium">
                      <T>Audio</T>
                    </span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {props.audioAttachmentDisabledReason || <T>Attach audio</T>}
                </TooltipContent>
              </Tooltip>

              {/* Convert to text */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    class="h-11 rounded-full bg-card no-underline ring-1 ring-border shadow-sm shadow-surface hover:scale-[1.03] hover:ring-primary hover:shadow-md transition-all px-3 gap-2"
                    onClick={handleTranscribe}
                    aria-label={t(msg("Transcribe to text"))}
                    onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                  >
                    <PenLine class="h-4 w-4" />
                    <span class="text-sm font-medium">
                      <T>Text</T>
                    </span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <T>Transcribe to text</T>
                </TooltipContent>
              </Tooltip>

              {/* Cancel */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="h-10 w-10 shrink-0 rounded-full"
                    onClick={handleCancel}
                    aria-label={t(msg("Discard recording"))}
                    onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                  >
                    <X class="h-5 w-5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <T>Discard</T>
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </Match>

        {/* Transcribing state */}
        <Match when={recorder.phase().state === "transcribing"}>
          <div class="flex items-center gap-2 w-full justify-center">
            <Loader2 class="h-5 w-5 animate-spin text-primary" />
            <span class="text-sm text-muted-foreground">
              <T>Transcribing...</T>
            </span>
          </div>
        </Match>
      </Switch>
    </div>
  )
}
