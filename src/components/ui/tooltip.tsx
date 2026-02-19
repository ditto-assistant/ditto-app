import { Tooltip as TooltipPrimitive } from "@kobalte/core/tooltip"
import { ComponentProps, JSX, splitProps } from "solid-js"
import { usePlatform } from "@/hooks/usePlatform"
import { cn } from "@/lib/utils"

function TooltipProvider(props: { children: JSX.Element }) {
  return <>{props.children}</>
}

function Tooltip(props: { children: JSX.Element }) {
  // Disable tooltips on mobile - they flash briefly on tap and then linger,
  // which is confusing UX on touch devices.
  // Use open={false} instead of an early return to keep the component tree
  // intact (TooltipTrigger/TooltipContent children require Tooltip context).
  const { isMobile } = usePlatform()
  return (
    <TooltipPrimitive openDelay={0} open={isMobile ? false : undefined}>
      {props.children}
    </TooltipPrimitive>
  )
}

function TooltipTrigger(
  props: ComponentProps<typeof TooltipPrimitive.Trigger>
) {
  const [local, rest] = splitProps(props, ["children"])
  return (
    <TooltipPrimitive.Trigger {...rest}>
      {local.children}
    </TooltipPrimitive.Trigger>
  )
}

function TooltipContent(
  props: ComponentProps<typeof TooltipPrimitive.Content> & { gapSize?: number }
) {
  const [local, rest] = splitProps(props, ["children", "class", "gapSize"])
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        gapSize={local.gapSize ?? 0}
        class={cn(
          "bg-white dark:bg-gray-800 text-gray-900 dark:text-white animate-in fade-in-0 zoom-in-95 data-[closed]:animate-out data-[closed]:fade-out-0 data-[closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 w-fit origin-(--kb-tooltip-content-transform-origin) rounded-md px-3 py-1.5 text-xs text-balance border border-blue-500 shadow-lg shadow-blue-500/20",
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
