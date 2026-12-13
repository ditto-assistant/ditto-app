import {
  Popover as PopoverPrimitive,
  usePopoverContext,
} from "@kobalte/core/popover"
import { omit } from "solid-js"

import { useDialogOverlayMount } from "@/lib/overlayMount"
import { cn } from "@/lib/utils"
import type { ComponentProps } from "@solidjs/web"

function Popover(props: ComponentProps<typeof PopoverPrimitive>) {
  return <PopoverPrimitive data-slot="popover" {...props} />
}

function PopoverTrigger(
  props: ComponentProps<typeof PopoverPrimitive.Trigger>
) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

/**
 * Inside a dialog, joins the dialog's layer unless `mount` says otherwise
 * (see overlayMount.ts). Outside one, no mount is passed at all, exactly as
 * before.
 */
function PopoverPortal(props: ComponentProps<typeof PopoverPrimitive.Portal>) {
  const dialogMount = useDialogOverlayMount()
  return (
    <PopoverPrimitive.Portal
      {...(dialogMount ? { mount: dialogMount } : {})}
      {...props}
    />
  )
}

function PopoverContent(
  props: ComponentProps<typeof PopoverPrimitive.Content> & { gapSize?: number }
) {
  const context = usePopoverContext()
  const local = props
  const rest = omit(props, "class", "gapSize", "onEscapeKeyDown")
  return (
    <PopoverPrimitive.Content
      data-slot="popover-content"
      gapSize={local.gapSize ?? 4}
      onEscapeKeyDown={(event) => {
        local.onEscapeKeyDown?.(event)
        if (event.defaultPrevented || context.isModal()) return
        const trigger = context.triggerRef()
        if (!trigger) return
        queueMicrotask(() => {
          if (
            !context.isOpen() &&
            trigger.isConnected &&
            !trigger.closest("[aria-hidden='true'], [inert]")
          ) {
            trigger.focus({ preventScroll: true })
          }
        })
      }}
      class={cn(
        "bg-card text-foreground data-[expanded]:animate-in data-[closed]:animate-out data-[closed]:fade-out-0 data-[expanded]:fade-in-0 data-[closed]:zoom-out-95 data-[expanded]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 w-72 origin-(--kb-popover-content-transform-origin) rounded-xl border-none p-4 shadow-surface ring-1 ring-border outline-hidden",
        local.class
      )}
      {...rest}
    />
  )
}

function PopoverAnchor(props: ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />
}

export { Popover, PopoverTrigger, PopoverPortal, PopoverContent, PopoverAnchor }
