import { Brain, CheckCircle, Sparkles, Zap } from "lucide-solid"
import { Component, For, Show } from "solid-js"
import { cn } from "@/lib/utils"

interface SyncIndicatorProps {
  isVisible: boolean
  currentStage: number
  onComplete?: () => void
}

const SyncIndicator: Component<SyncIndicatorProps> = (props) => {
  const phases = [
    {
      icon: Brain,
      text: "Encoding memory patterns...",
      color: "text-blue-500",
    },
    {
      icon: Sparkles,
      text: "Adding to hippocampus...",
      color: "text-purple-500",
    },
    { icon: Zap, text: "Making connections...", color: "text-green-500" },
    { icon: CheckCircle, text: "Finalizing...", color: "text-amber-500" },
  ]

  // Map stage number to phase index (stage 1-4 → phase 0-3)
  const currentPhase = () =>
    Math.max(0, Math.min(props.currentStage - 1, phases.length - 1))

  return (
    <Show when={props.isVisible}>
      <div
        class="animate-in slide-in-from-bottom-2 duration-300"
        style={{
          "z-index": 1000,
        }}
      >
        <div class="flex items-center justify-center p-2 rounded-md bg-background/90 border border-border/50 shadow-sm backdrop-blur-sm">
          <div class="flex items-center gap-2">
            <div class="relative">
              {(() => {
                const CurrentIcon = phases[currentPhase()].icon
                return (
                  <>
                    <CurrentIcon
                      class={cn(
                        "w-4 h-4 transition-all duration-500 drop-shadow-sm",
                        phases[currentPhase()].color
                      )}
                    />
                    <div class="absolute inset-0 animate-ping">
                      <CurrentIcon
                        class={cn(
                          "w-4 h-4 opacity-20",
                          phases[currentPhase()].color
                        )}
                      />
                    </div>
                  </>
                )
              })()}
            </div>
            <span class="text-xs font-medium text-foreground/80 transition-all duration-300">
              {phases[currentPhase()].text}
            </span>
            <div class="flex gap-0.5">
              <For each={[1, 2, 3, 4]}>
                {(stage) => (
                  <div
                    class={cn(
                      "w-1 h-1 rounded-full transition-all duration-300",
                      stage <= props.currentStage
                        ? "bg-primary/80 shadow-sm"
                        : "bg-muted-foreground/20"
                    )}
                  />
                )}
              </For>
            </div>
          </div>
        </div>
      </div>
    </Show>
  )
}

export default SyncIndicator
