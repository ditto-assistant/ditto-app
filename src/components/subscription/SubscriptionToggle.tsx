import { Component } from "solid-js"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"

interface SubscriptionToggleProps {
  isYearly: boolean
  onChange: (isYearly: boolean) => void
  class?: string
}

const SubscriptionToggle: Component<SubscriptionToggleProps> = (props) => {
  // Access props directly to maintain SolidJS reactivity (don't destructure!)
  return (
    <div class={cn("flex items-center justify-center space-x-4", props.class)}>
      <span
        class={cn("text-sm", !props.isYearly && "font-semibold text-primary")}
      >
        Monthly
      </span>

      <div class="flex items-center space-x-2">
        <Switch
          checked={props.isYearly}
          onChange={props.onChange}
          id="subscription-toggle"
        />
        <label
          for="subscription-toggle"
          class={cn(
            "text-sm cursor-pointer",
            props.isYearly && "font-semibold text-primary"
          )}
        >
          Annual (Save 20%)
        </label>
      </div>
    </div>
  )
}

export default SubscriptionToggle
