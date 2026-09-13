import { Switch as SwitchPrimitive } from "@kobalte/core/switch"
import type { Component, JSX } from "solid-js"

import { cn } from "@/lib/utils"

const Switch: Component<{
  checked?: boolean
  onChange?: (checked: boolean) => void
  disabled?: boolean
  class?: string
  "aria-label"?: string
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
      // Switches are usually placed inside a <label> beside their text. A
      // click on the switch is then also a click inside that label, and a
      // label's *activation behavior* forwards a second click to the control
      // it labels — Kobalte's hidden input — so one tap produced two onChange
      // calls, and on a controlled switch the second reverted the first (the
      // "All keys" toggle snapping back after a tap). Only preventDefault
      // cancels activation behavior; stopPropagation does not.
      //
      // Cancel it only for clicks that did NOT come from the input itself:
      // Kobalte has already toggled its state from the control, so the
      // forwarded click is pure duplication. A click on the label's text and
      // a keyboard Space both arrive *as* the input's own click, which must
      // still toggle, so those are left alone.
      onClick={(event: MouseEvent) => {
        if (event.target !== inputRef) event.preventDefault()
      }}
    >
      <SwitchPrimitive.Input ref={inputRef} aria-label={props["aria-label"]} />
      <SwitchPrimitive.Control
        class={cn(
          "inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent shadow-xs transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          "disabled:cursor-not-allowed disabled:opacity-50",
          "data-[checked]:bg-primary data-[unchecked]:bg-input"
        )}
      >
        <SwitchPrimitive.Thumb
          class={cn(
            "pointer-events-none block h-4 w-4 rounded-full bg-background shadow-lg ring-0 transition-transform",
            "data-[checked]:translate-x-4 data-[unchecked]:translate-x-0"
          )}
        />
      </SwitchPrimitive.Control>
    </SwitchPrimitive>
  )
}

export { Switch }
