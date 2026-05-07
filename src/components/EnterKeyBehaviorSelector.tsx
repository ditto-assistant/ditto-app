import { Keyboard } from "lucide-solid"
import { For } from "solid-js"
import type { EnterKeyBehavior } from "@/api/userSchema"
import { useEnterKeyBehavior } from "@/hooks/useEnterKeyBehavior"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

const OPTIONS: Array<{
  value: EnterKeyBehavior
  label: string
  description: string
}> = [
  {
    value: "send",
    label: "Enter sends",
    description: "Ctrl/Cmd+Enter adds a new line",
  },
  {
    value: "newline",
    label: "Enter adds line break",
    description: "Ctrl/Cmd+Enter sends",
  },
]

type EnterKeyBehaviorSelectorProps = {
  class?: string
}

export function EnterKeyBehaviorSelector(props: EnterKeyBehaviorSelectorProps) {
  const { enterKeyBehavior, isPending, setEnterKeyBehavior } =
    useEnterKeyBehavior()

  return (
    <div class={cn("space-y-3", props.class)}>
      <div class="flex items-start gap-3">
        <div class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-500/10 text-blue-500">
          <Keyboard class="h-4 w-4" />
        </div>
        <div class="min-w-0 flex-1 space-y-1">
          <div class="font-medium">Enter Key</div>
          <p class="text-sm text-muted-foreground">
            Choose whether Enter sends a message or starts a new line.
          </p>
        </div>
      </div>

      <div class="grid gap-2 sm:grid-cols-2">
        <For each={OPTIONS}>
          {(option) => {
            const isSelected = () => enterKeyBehavior() === option.value

            return (
              <button
                type="button"
                disabled={isPending}
                aria-pressed={isSelected()}
                class={cn(
                  "rounded-lg border px-3 py-3 text-left transition-colors",
                  "disabled:cursor-not-allowed disabled:opacity-60",
                  isSelected()
                    ? "border-primary bg-primary/8"
                    : "border-border hover:bg-muted/50"
                )}
                onClick={() => {
                  track("settings", {
                    action: "update",
                    context: "enter_key_behavior",
                  })
                  setEnterKeyBehavior(option.value)
                }}
              >
                <div class="text-sm font-medium">{option.label}</div>
                <div class="mt-1 text-xs text-muted-foreground">
                  {option.description}
                </div>
              </button>
            )
          }}
        </For>
      </div>
    </div>
  )
}
