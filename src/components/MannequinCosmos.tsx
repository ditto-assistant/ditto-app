import type { Component, JSX } from "solid-js"
import { createMemo } from "solid-js"
import { cn } from "@/lib/utils"
import "./MannequinCosmos.css"

type MannequinLiveState =
  | "idle"
  | "connecting"
  | "listening"
  | "speaking"
  | "tool_calling"

interface MannequinCosmosProps {
  variant?: "home" | "live"
  liveState?: MannequinLiveState
  amplitude?: number
  class?: string
}

export const MannequinCosmos: Component<MannequinCosmosProps> = (props) => {
  const visualState = createMemo(() => {
    if (props.variant !== "live") return undefined
    if (props.liveState === "speaking") return "speaking"
    if (props.liveState === "listening") return "listening"
    if (props.liveState === "connecting") return "connecting"
    if (props.liveState === "tool_calling") return "thinking"
    return "idle"
  })

  const liveAmplitude = createMemo(() =>
    Math.max(0, Math.min(props.amplitude ?? 0, 1))
  )

  const liveStyle = createMemo(
    () =>
      ({
        "--live-amplitude": liveAmplitude().toFixed(3),
        "--live-glow-opacity": (0.24 + liveAmplitude() * 0.34).toFixed(3),
        "--live-flow-duration": `${Math.max(
          8,
          20 - liveAmplitude() * 6
        ).toFixed(2)}s`,
        "--live-saturation": (1.08 + liveAmplitude() * 0.34).toFixed(3),
      }) as JSX.CSSProperties
  )

  return (
    <div
      class={cn(
        "new-chat-cosmos",
        props.variant === "live" && "new-chat-cosmos-live",
        visualState() && `is-${visualState()}`,
        props.class
      )}
      style={props.variant === "live" ? liveStyle() : undefined}
      aria-hidden="true"
    >
      <div class="new-chat-mannequin">
        <div class="new-chat-mannequin-color" />
        <div class="new-chat-mannequin-flow" />
        <div class="new-chat-mannequin-state is-listening" />
        <div class="new-chat-mannequin-state is-thinking" />
        <div class="new-chat-mannequin-state is-speaking" />
        <div class="new-chat-mannequin-depth" />
        <div class="new-chat-mannequin-sheen" />
        <div class="new-chat-mannequin-live-glow" />
        <div class="new-chat-mannequin-mouth-light" />
      </div>
    </div>
  )
}
