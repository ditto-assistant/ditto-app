import { createMemo } from "solid-js"
import { cn } from "@/lib/utils"

interface AudioWaveVisualizerProps {
  amplitude: number
  state:
    | "idle"
    | "connecting"
    | "listening"
    | "speaking"
    | "tool_calling"
    | "reconnecting"
    | "resume_unavailable"
}

export default function AudioWaveVisualizer(props: AudioWaveVisualizerProps) {
  const stateColor = createMemo(() => {
    switch (props.state) {
      case "connecting":
      case "reconnecting":
        return {
          inner: "bg-amber-400/80",
          mid: "bg-amber-400/40",
          outer: "bg-amber-400/20",
          glow: "shadow-amber-400/50",
        }
      case "listening":
        return {
          inner: "bg-blue-500/80",
          mid: "bg-blue-500/40",
          outer: "bg-blue-500/20",
          glow: "shadow-blue-500/50",
        }
      case "speaking":
        return {
          inner: "bg-emerald-500/80",
          mid: "bg-emerald-500/40",
          outer: "bg-emerald-500/20",
          glow: "shadow-emerald-500/50",
        }
      case "tool_calling":
        return {
          inner: "bg-orange-500/80",
          mid: "bg-orange-500/40",
          outer: "bg-orange-500/20",
          glow: "shadow-orange-500/50",
        }
      case "resume_unavailable":
        return {
          inner: "bg-destructive/60",
          mid: "bg-destructive/30",
          outer: "bg-destructive/15",
          glow: "shadow-destructive/30",
        }
      default:
        return {
          inner: "bg-muted-foreground/40",
          mid: "bg-muted-foreground/20",
          outer: "bg-muted-foreground/10",
          glow: "",
        }
    }
  })

  const isToolCalling = createMemo(() => props.state === "tool_calling")
  const isConnecting = createMemo(
    () => props.state === "connecting" || props.state === "reconnecting"
  )

  // Scale based on amplitude for active states
  const outerScale = createMemo(() => {
    if (isConnecting()) return 1.05
    return 1 + props.amplitude * 0.6
  })

  const midScale = createMemo(() => {
    if (isConnecting()) return 1.03
    return 1 + props.amplitude * 0.4
  })

  const innerScale = createMemo(() => {
    if (isConnecting()) return 1
    return 1 + props.amplitude * 0.2
  })

  return (
    <div class="relative flex items-center justify-center w-48 h-48">
      {/* Outer circle */}
      <div
        class={cn(
          "absolute w-48 h-48 rounded-full transition-all duration-150 ease-out",
          stateColor().outer,
          isConnecting() && "animate-pulse",
          isToolCalling() && "animate-spin-slow"
        )}
        style={{ transform: `scale(${outerScale()})` }}
      />

      {/* Mid circle */}
      <div
        class={cn(
          "absolute w-36 h-36 rounded-full transition-all duration-150 ease-out",
          stateColor().mid,
          isConnecting() && "animate-pulse",
          isToolCalling() && "animate-spin-slow-reverse"
        )}
        style={{ transform: `scale(${midScale()})` }}
      />

      {/* Inner circle */}
      <div
        class={cn(
          "absolute w-24 h-24 rounded-full transition-all duration-100 ease-out shadow-lg",
          stateColor().inner,
          stateColor().glow,
          isConnecting() && "animate-pulse"
        )}
        style={{ transform: `scale(${innerScale()})` }}
      />

      {/* Center dot */}
      <div
        class={cn(
          "absolute w-4 h-4 rounded-full bg-card shadow-md",
          isToolCalling() && "animate-ping"
        )}
      />
    </div>
  )
}
