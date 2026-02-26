import { FileAudio, Loader2, Square, Type, X } from "lucide-solid"
import {
  createEffect,
  createMemo,
  For,
  Match,
  on,
  onMount,
  Switch,
} from "solid-js"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useVoiceRecorder } from "@/hooks/useVoiceRecorder"
import { track } from "@/lib/analytics"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"

const BAR_COUNT = 24

interface InlineVoiceRecorderProps {
  onAttachAudio: (file: File) => void
  onTranscribe: (text: string) => void
  onCancel: () => void
}

export default function InlineVoiceRecorder(props: InlineVoiceRecorderProps) {
  const recorder = useVoiceRecorder()

  // Auto-start recording once when mounted
  let hasStarted = false
  onMount(() => {
    hasStarted = true
    track("compose", { action: "record_start", context: "voice" })
    recorder.startRecording()
  })

  // Auto-dismiss when phase returns to idle (recording flow complete)
  // Skip the initial idle state before recording starts
  createEffect(
    on(
      () => recorder.phase().state,
      (state) => {
        if (hasStarted && state === "idle" && !recorder.error()) {
          props.onCancel()
        }
      }
    )
  )

  const bars = createMemo(() => {
    const data = recorder.frequencyData()
    if (!data || data.length === 0) {
      return new Array(BAR_COUNT).fill(4) as number[]
    }
    const step = Math.max(1, Math.floor(data.length / BAR_COUNT))
    return Array.from({ length: BAR_COUNT }, (_, i) => {
      const value = data[i * step] || 0
      return Math.max(4, (value / 255) * 100)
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

  const handleAttach = () => {
    const file = recorder.getAudioFile()
    if (file) {
      recorder.cancel()
      props.onAttachAudio(file)
    }
  }

  const handleTranscribe = async () => {
    const text = await recorder.transcribe()
    if (text) {
      props.onTranscribe(text)
    }
    // If transcription failed, the hook sets error + stays in post-recording.
    // If it succeeded and phase went idle, the createEffect auto-dismisses.
  }

  return (
    <div class="flex items-center w-full relative">
      <Switch>
        {/* Error state */}
        <Match when={recorder.error()}>
          <div class="flex items-center gap-2 w-full">
            <div class="flex-1 text-sm text-destructive truncate">
              {recorder.error()}
            </div>
            <Button
              variant="ghost"
              size="icon"
              class="h-10 w-10 shrink-0 rounded-full"
              onClick={handleCancel}
              aria-label="Dismiss error"
            >
              <X class="h-5 w-5" />
            </Button>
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
                  aria-label="Cancel recording"
                >
                  <X class="h-5 w-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Cancel</TooltipContent>
            </Tooltip>

            {/* Soundwave visualization */}
            <div
              role="img"
              aria-label="Audio level visualization"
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
                  class="h-10 w-10 shrink-0 rounded-full"
                  onClick={handleStop}
                  aria-label="Stop recording"
                  onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                >
                  <Square class="h-5 w-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Stop recording</TooltipContent>
            </Tooltip>
          </div>
        </Match>

        {/* Post-recording state */}
        <Match when={recorder.phase().state === "post-recording"}>
          <div class="flex items-center justify-center gap-1.5 w-full">
            {/* Attach Audio */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  class="h-10 w-10 rounded-full bg-white dark:bg-background ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50 hover:scale-110 hover:ring-blue-500 hover:shadow-md hover:shadow-blue-500/80 transition-all"
                  onClick={handleAttach}
                  aria-label="Attach audio recording"
                  onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                >
                  <FileAudio class="h-5 w-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Attach audio</TooltipContent>
            </Tooltip>

            {/* Transcribe */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  class="h-10 w-10 rounded-full bg-white dark:bg-background ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50 hover:scale-110 hover:ring-blue-500 hover:shadow-md hover:shadow-blue-500/80 transition-all"
                  onClick={handleTranscribe}
                  aria-label="Transcribe to text"
                  onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                >
                  <Type class="h-5 w-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Transcribe to text</TooltipContent>
            </Tooltip>

            {/* Cancel */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  class="h-10 w-10 shrink-0 rounded-full"
                  onClick={handleCancel}
                  aria-label="Discard recording"
                  onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                >
                  <X class="h-5 w-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Discard</TooltipContent>
            </Tooltip>
          </div>
        </Match>

        {/* Transcribing state */}
        <Match when={recorder.phase().state === "transcribing"}>
          <div class="flex items-center gap-2 w-full justify-center">
            <Loader2 class="h-5 w-5 animate-spin text-primary" />
            <span class="text-sm text-muted-foreground">Transcribing...</span>
          </div>
        </Match>
      </Switch>
    </div>
  )
}
