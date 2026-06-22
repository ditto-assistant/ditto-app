import { Camera, CameraOff, Mic, MicOff, Phone } from "lucide-solid"
import { createEffect, createMemo, For, Show } from "solid-js"
import AudioWaveVisualizer from "@/components/AudioWaveVisualizer"
import { MannequinCosmos } from "@/components/MannequinCosmos"
import VideoPreview from "@/components/VideoPreview"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { cn } from "@/lib/utils"

export default function LiveMode() {
  const liveMode = useLiveMode()

  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let transcriptContainerRef: HTMLDivElement | undefined

  // Auto-scroll transcripts to bottom
  createEffect(() => {
    // Access transcripts to track reactively
    liveMode.transcripts()
    if (transcriptContainerRef) {
      transcriptContainerRef.scrollTop = transcriptContainerRef.scrollHeight
    }
  })

  const stateLabel = createMemo(() => {
    switch (liveMode.state()) {
      case "connecting":
        return "Connecting..."
      case "listening":
        return "Listening..."
      case "speaking":
        return "Speaking..."
      case "tool_calling":
        return "Thinking..."
      default:
        return ""
    }
  })

  const stateDotClass = createMemo(() => {
    switch (liveMode.state()) {
      case "connecting":
        return "bg-amber-400 animate-pulse"
      case "listening":
        return "bg-primary animate-pulse"
      case "speaking":
        return "bg-emerald-500"
      case "tool_calling":
        return "bg-orange-500 animate-pulse"
      default:
        return "bg-muted-foreground"
    }
  })

  return (
    <Show when={liveMode.isActive()}>
      <div class="fixed inset-0 z-300 bg-background/95 backdrop-blur-sm flex flex-col">
        {/* Header with state indicator */}
        <div class="flex items-center justify-between p-4">
          <div class="flex items-center gap-2">
            <div class={cn("h-2.5 w-2.5 rounded-full", stateDotClass())} />
            <span class="text-sm text-muted-foreground">{stateLabel()}</span>
          </div>
        </div>

        {/* Live presence */}
        <div class="live-mode-stage flex-1">
          <MannequinCosmos variant="live" />
          <div class="live-mode-audio-meter" aria-hidden="true">
            <AudioWaveVisualizer
              amplitude={liveMode.amplitude()}
              state={liveMode.state()}
            />
          </div>
        </div>

        {/* Transcripts - scrolling at bottom */}
        <div
          ref={transcriptContainerRef}
          class="max-h-[30vh] overflow-y-auto px-4 pb-2"
        >
          <For each={liveMode.transcripts()}>
            {(t) => (
              <div
                class={cn(
                  "text-sm py-1",
                  t.role === "user"
                    ? "text-muted-foreground"
                    : "text-foreground"
                )}
              >
                <span class="font-medium">
                  {t.role === "user" ? "You" : "Ditto"}:
                </span>{" "}
                {t.text}
              </div>
            )}
          </For>
        </div>

        {/* Tool call badge */}
        <Show when={liveMode.activeToolCall()}>
          {(tc) => (
            <div class="flex justify-center px-4 pb-2">
              <Badge variant="secondary">Using {tc().name}...</Badge>
            </div>
          )}
        </Show>

        {/* Video preview */}
        <VideoPreview
          cameraOn={liveMode.cameraOn()}
          getVideoElement={liveMode.getVideoElement}
        />

        {/* Controls */}
        <div class="flex items-center justify-center gap-4 p-6 pb-safe">
          <Button
            variant="ghost"
            size="icon"
            onClick={liveMode.toggleMute}
            aria-label={
              liveMode.isMuted() ? "Unmute microphone" : "Mute microphone"
            }
            class="h-12 w-12 rounded-full ring-1 ring-border hover:ring-foreground/50 transition-all"
          >
            <Show when={liveMode.isMuted()} fallback={<Mic class="h-5 w-5" />}>
              <MicOff class="h-5 w-5 text-destructive" />
            </Show>
          </Button>

          <Button
            variant="destructive"
            size="lg"
            onClick={liveMode.stopLiveMode}
            aria-label="End live mode"
            class="rounded-full h-16 w-16 shadow-lg"
          >
            <Phone class="h-6 w-6 rotate-[135deg]" />
          </Button>

          <Button
            variant="ghost"
            size="icon"
            onClick={liveMode.toggleCamera}
            aria-label={
              liveMode.cameraOn() ? "Turn off camera" : "Turn on camera"
            }
            class={cn(
              "h-12 w-12 rounded-full ring-1 transition-all",
              liveMode.cameraOn()
                ? "ring-green-500/50 bg-green-500/10 hover:bg-green-500/20"
                : "ring-border hover:ring-foreground/50"
            )}
          >
            <Show
              when={liveMode.cameraOn()}
              fallback={<CameraOff class="h-5 w-5" />}
            >
              <Camera class="h-5 w-5 text-green-400" />
            </Show>
          </Button>
        </div>
      </div>
    </Show>
  )
}
