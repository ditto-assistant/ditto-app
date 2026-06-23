import { Camera, CameraOff, Mic, MicOff, Phone } from "lucide-solid"
import { createEffect, createMemo, For, Show } from "solid-js"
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

  const displayState = createMemo(() =>
    liveMode.isPlayingBack() || liveMode.state() === "speaking"
      ? "speaking"
      : liveMode.state()
  )

  const stateLabel = createMemo(() => {
    switch (displayState()) {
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
    switch (displayState()) {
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
      <div class="live-mode-shell fixed inset-0 z-300 bg-background/95 backdrop-blur-sm">
        {/* Header with state indicator */}
        <div class="live-mode-status">
          <div class="flex items-center gap-2">
            <div class={cn("h-2.5 w-2.5 rounded-full", stateDotClass())} />
            <span class="text-sm text-muted-foreground">{stateLabel()}</span>
          </div>
        </div>

        {/* Live presence */}
        <div class="live-mode-stage">
          <div class="live-mode-background-lights" aria-hidden="true">
            <span class="live-mode-light is-one" />
            <span class="live-mode-light is-two" />
            <span class="live-mode-light is-three" />
          </div>
          <MannequinCosmos
            variant="live"
            liveState={displayState()}
            amplitude={liveMode.amplitude()}
          />
        </div>

        {/* Transcripts */}
        <div ref={transcriptContainerRef} class="live-mode-transcript-rail">
          <For each={liveMode.transcripts()}>
            {(t) => (
              <div
                class={cn(
                  "live-mode-transcript-line",
                  t.role === "user" ? "is-user" : "is-assistant"
                )}
              >
                <span class="live-mode-transcript-speaker">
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
            <div class="live-mode-tool-badge">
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
        <div class="live-mode-controls">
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
