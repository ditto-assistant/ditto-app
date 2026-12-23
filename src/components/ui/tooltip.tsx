import { Tooltip as TooltipPrimitive } from "@kobalte/core/tooltip"
import { omit } from "solid-js"
import { useDialogOverlayMount } from "@/lib/overlayMount"
import { getPlatformInfo } from "@/lib/platform"
import { cn } from "@/lib/utils"
import type { ComponentProps, JSX } from "@solidjs/web"

function TooltipProvider(props: { children: JSX.Element }) {
  return <>{props.children}</>
}

function Tooltip(
  props: ComponentProps<typeof TooltipPrimitive> & { children: JSX.Element }
) {
  const local = props
  const rest = omit(props, "children", "open")
  // Disable tooltips on mobile - they linger after taps and are annoying
  // Use open={false} instead of early return to keep component tree intact
  // (TooltipTrigger/TooltipContent children need Tooltip context)
  const { isMobile } = getPlatformInfo()
  return (
    <TooltipPrimitive
      openDelay={0}
      open={isMobile ? false : local.open}
      {...rest}
    >
      {local.children}
    </TooltipPrimitive>
  )
}

function TooltipTrigger(
  props: ComponentProps<typeof TooltipPrimitive.Trigger>
) {
  const local = props
  const rest = omit(props, "children")
  return (
    <TooltipPrimitive.Trigger {...rest}>
      {local.children}
    </TooltipPrimitive.Trigger>
  )
}

function TooltipContent(
  props: ComponentProps<typeof TooltipPrimitive.Content> & { gapSize?: number }
) {
  const local = props
  const rest = omit(props, "children", "class", "gapSize")
  // Inside a dialog, join the dialog's layer (see overlayMount.ts); outside
  // one, pass no mount, as before.
  const mount = useDialogOverlayMount()
  return (
    <TooltipPrimitive.Portal {...(mount ? { mount } : {})}>
      <TooltipPrimitive.Content
        gapSize={local.gapSize ?? 0}
        class={cn(
          "bg-card text-foreground animate-in fade-in-0 zoom-in-95 data-[closed]:animate-out data-[closed]:fade-out-0 data-[closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 w-fit origin-(--kb-tooltip-content-transform-origin) rounded-lg px-3 py-1.5 text-xs text-balance border-none shadow-surface ring-1 ring-border font-medium",
          local.class
        )}
        {...rest}
      >
        {local.children}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
