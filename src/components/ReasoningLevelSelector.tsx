import { Brain } from "lucide-solid"
import { Component, For } from "solid-js"
import { getReasoningLabel, getReasoningLevels } from "@/lib/reasoning"
import { cn } from "@/lib/utils"
import { ReasoningEffort } from "@/types/llm"

interface ReasoningLevelSelectorProps {
  maxReasoningLevel: number
  value: ReasoningEffort
  onChange: (level: ReasoningEffort) => void
  disabled?: boolean
}

export const ReasoningLevelSelector: Component<ReasoningLevelSelectorProps> = (
  props
) => {
  const levels = () => getReasoningLevels(props.maxReasoningLevel)

  return (
    <div class="flex items-center gap-2 px-1 py-1">
      <Brain class="h-3.5 w-3.5 text-blue-500 shrink-0" />
      <div class="flex items-center gap-0.5 rounded-full bg-muted/50 p-0.5">
        <For each={levels()}>
          {(level) => (
            <button
              type="button"
              onClick={() => props.onChange(level)}
              disabled={props.disabled}
              class={cn(
                "px-2.5 py-0.5 rounded-full text-xs font-medium transition-all",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                "disabled:opacity-50 disabled:cursor-not-allowed",
                props.value === level
                  ? "bg-blue-500 text-white shadow-sm"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted"
              )}
            >
              {getReasoningLabel(level)}
            </button>
          )}
        </For>
      </div>
    </div>
  )
}
