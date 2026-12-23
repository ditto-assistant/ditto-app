import { Switch as SwitchPrimitive } from "@kobalte/core/switch"
import type { Component } from "solid-js"

import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

const Switch: Component<{
  checked?: boolean
  onChange?: (checked: boolean) => void
  disabled?: boolean
  class?: string
  "aria-label"?: string
  "aria-describedby"?: string
  children?: JSX.Element
}> = (props) => {
  // Kobalte focuses its absolutely positioned hidden input after a click.
  // Anchor it here so focus cannot scroll an overflow-hidden app shell.
  let inputRef: HTMLInputElement | undefined
  return (
    <SwitchPrimitive
      checked={props.checked}
      onChange={props.onChange}
      disabled={props.disabled}
      aria-label={props["aria-label"]}
      class={cn("relative inline-flex items-center", props.class)}
      // A surrounding label forwards clicks on the switch control to its
      // hidden input. Kobalte has already handled the first click, so cancel
      // only that forwarded activation. Clicks on label text and keyboard
      // activation arrive at the input and must still work.
      onClick={(event: MouseEvent) => {
        if (event.target !== inputRef) event.preventDefault()
      }}
    >
      <SwitchPrimitive.Input
        ref={(element) => {
          inputRef = element
        }}
        aria-label={props["aria-label"]}
        aria-describedby={props["aria-describedby"]}
      />
      {/* The OFF state is the base class list, not a `data-[unchecked]:`
          variant: Kobalte only stamps `data-checked`, so every off-state
          variant here silently never matched. That is why the track rendered
          transparent and the control vanished into the panel behind it. */}
      <SwitchPrimitive.Control
        class={cn(
          "inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-border bg-muted shadow-xs transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          "disabled:cursor-not-allowed disabled:opacity-50",
          "data-[checked]:border-transparent data-[checked]:bg-primary"
        )}
      >
        <SwitchPrimitive.Thumb
          class={cn(
            "pointer-events-none block h-4 w-4 translate-x-0 rounded-full bg-foreground shadow-lg ring-0 transition-transform",
            "data-[checked]:translate-x-4 data-[checked]:bg-primary-foreground"
          )}
        />
      </SwitchPrimitive.Control>
    </SwitchPrimitive>
  )
}

export { Switch }
