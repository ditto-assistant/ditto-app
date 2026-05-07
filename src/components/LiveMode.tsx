import { CircleDollarSign, Mic, MicOff, Phone } from "lucide-solid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import AudioWaveVisualizer from "@/components/AudioWaveVisualizer"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { cn } from "@/lib/utils"

function formatUsd(amount: number) {
  if (amount > 0 && amount < 0.01) {
    return `$${amount.toFixed(6)}`
  }
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount)
}

export default function LiveMode() {
  const liveMode = useLiveMode()
  // Cost pill starts collapsed (just a dollar icon) to stay out of the way.
  const [costPillExpanded, setCostPillExpanded] = createSignal(false)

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
        return "bg-blue-500 animate-pulse"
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
          {/* Collapsible session cost pill; defaults to the dollar icon. */}
          <button
            type="button"
            onClick={() => setCostPillExpanded((v) => !v)}
            class={cn(
              "flex items-center gap-1.5 rounded-full border border-border/60 bg-background/80 backdrop-blur-sm",
              "px-2.5 py-1 text-xs font-mono transition-all",
              "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            )}
            aria-expanded={costPillExpanded()}
            aria-label={
              costPillExpanded()
                ? "Collapse session cost"
                : "Expand session cost"
            }
          >
            <CircleDollarSign class="h-3.5 w-3.5 text-primary" />
            <Show
              when={costPillExpanded()}
              fallback={
                <Show when={liveMode.sessionUsage()}>
                  {(u) => <span>{formatUsd(u().sessionCostUsd)}</span>}
                </Show>
              }
            >
              <Show
                when={liveMode.sessionUsage()}
                fallback={<span>Session cost unavailable</span>}
              >
                {(u) => (
                  <span>
                    Session: {formatUsd(u().sessionCostUsd)} · Balance:{" "}
                    {formatUsd(u().creditBalanceUsd)} remaining
                  </span>
                )}
              </Show>
            </Show>
          </button>
        </div>

        {/* Audio wave visualizer - center of screen */}
        <div class="flex-1 flex items-center justify-center">
          <AudioWaveVisualizer
            amplitude={liveMode.amplitude()}
            state={liveMode.state()}
          />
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
        </div>
      </div>
    </Show>
  )
}
