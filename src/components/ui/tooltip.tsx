"use client"

import { Tooltip as TooltipPrimitive } from "@kobalte/core/tooltip"
import { ComponentProps } from "solid-js"

import { cn } from "@/lib/utils"

function TooltipProvider({
  openDelay = 0,
  ...props
}: ComponentProps<typeof TooltipPrimitive>) {
  return (
    <TooltipPrimitive
      data-slot="tooltip-provider"
      openDelay={openDelay}
      {...props}
    />
  )
}

function Tooltip({ ...props }: ComponentProps<typeof TooltipPrimitive>) {
  return (
    <TooltipProvider>
      <TooltipPrimitive data-slot="tooltip" {...props} />
    </TooltipProvider>
  )
}

function TooltipTrigger({
  ...props
}: ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />
}

function TooltipContent({
  class: className,
  gapSize = 0,
  children,
  ...props
}: ComponentProps<typeof TooltipPrimitive.Content> & { gapSize?: number }) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        gapSize={gapSize}
        class={cn(
          "bg-white dark:bg-gray-800 text-gray-900 dark:text-white animate-in fade-in-0 zoom-in-95 data-[closed]:animate-out data-[closed]:fade-out-0 data-[closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 w-fit origin-(--kb-tooltip-content-transform-origin) rounded-md px-3 py-1.5 text-xs text-balance border border-blue-500 shadow-lg shadow-blue-500/20",
          className
        )}
        {...props}
      >
        {children}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
