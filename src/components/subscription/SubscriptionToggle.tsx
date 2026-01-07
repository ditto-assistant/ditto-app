import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"

interface SubscriptionToggleProps {
  isYearly: boolean
  onChange: (isYearly: boolean) => void
  class?: string
}

const SubscriptionToggle: Component<SubscriptionToggleProps> = ({
  isYearly,
  onChange,
  class: className,
}) => {
  return (
    <div class={cn("flex items-center justify-center space-x-4", className)}>
      <span class={cn("text-sm", !isYearly && "font-semibold text-primary")}>
        Monthly
      </span>

      <div class="flex items-center space-x-2">
        <Switch
          checked={isYearly}
          onChange={onChange}
          id="subscription-toggle"
        />
        <label
          for="subscription-toggle"
          class={cn(
            "text-sm cursor-pointer",
            isYearly && "font-semibold text-primary"
          )}
        >
          Annual (Save 20%)
        </label>
      </div>
    </div>
  )
}

export default SubscriptionToggle
