import { Switch as SwitchPrimitive } from "@kobalte/core"
import type { Component } from "solid-js"
import { cn } from "@/lib/utils"

interface SwitchProps {
  checked?: boolean
  onChange?: (checked: boolean) => void
  disabled?: boolean
  class?: string
  size?: "sm" | "default"
  "aria-label"?: string
}

const Switch: Component<SwitchProps> = (props) => {
  return (
    <SwitchPrimitive.Root
      checked={props.checked}
      onChange={props.onChange}
      disabled={props.disabled}
      aria-label={props["aria-label"]}
      class={cn("inline-flex items-center", props.class)}
    >
      <SwitchPrimitive.Input />
      <SwitchPrimitive.Control
        class={cn(
          "inline-flex shrink-0 items-center rounded-full border border-transparent shadow-xs transition-all outline-none",
          "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]",
          "disabled:cursor-not-allowed disabled:opacity-50",
          "data-[checked]:bg-primary data-[not-checked]:bg-input dark:data-[not-checked]:bg-input/80",
          props.size === "sm" ? "h-3.5 w-6" : "h-[1.15rem] w-8"
        )}
      >
        <SwitchPrimitive.Thumb
          class={cn(
            "bg-background dark:data-[not-checked]:bg-foreground dark:data-[checked]:bg-primary-foreground",
            "pointer-events-none block rounded-full ring-0 transition-transform",
            props.size === "sm" ? "size-3" : "size-4",
            "data-[checked]:translate-x-[calc(100%-2px)] data-[not-checked]:translate-x-0"
          )}
        />
      </SwitchPrimitive.Control>
    </SwitchPrimitive.Root>
  )
}

export { Switch }
