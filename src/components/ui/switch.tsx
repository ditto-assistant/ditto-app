import { Switch as SwitchPrimitive } from "@kobalte/core/switch"
import { ComponentProps, splitProps } from "solid-js"

import { cn } from "@/lib/utils"

function Switch(props: ComponentProps<typeof SwitchPrimitive>) {
  // Use splitProps to maintain reactivity for specific props in SolidJS
  const [local, others] = splitProps(props, ["class", "onChange", "checked"])

  // Create a handler that vibrates on toggle
  const handleChange = (checked: boolean) => {
    // Vibrate when toggled - 15ms is a good balance for toggle feedback
    navigator.vibrate?.(15)

    // Forward to original handler if provided
    local.onChange?.(checked)
  }

  return (
    <SwitchPrimitive
      data-slot="switch"
      class={cn(
        "peer data-[checked]:bg-primary data-[unchecked]:bg-input focus-visible:border-ring focus-visible:ring-ring/50 dark:data-[unchecked]:bg-input/80 inline-flex h-[1.15rem] w-8 shrink-0 items-center rounded-full border border-transparent shadow-xs transition-all outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50",
        local.class
      )}
      onChange={handleChange}
      checked={local.checked}
      {...others}
    >
      <SwitchPrimitive.Input />
      <SwitchPrimitive.Control>
        <SwitchPrimitive.Thumb
          data-slot="switch-thumb"
          class={cn(
            "bg-background dark:data-[unchecked]:bg-foreground dark:data-[checked]:bg-primary-foreground pointer-events-none block size-4 rounded-full ring-0 transition-transform data-[checked]:translate-x-[calc(100%-2px)] data-[unchecked]:translate-x-0"
          )}
        />
      </SwitchPrimitive.Control>
    </SwitchPrimitive>
  )
}

export { Switch }
