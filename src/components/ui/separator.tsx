"use client"

import { Separator as SeparatorPrimitive } from "@kobalte/core/separator"
import { ComponentProps } from "solid-js"

import { cn } from "@/lib/utils"

function Separator({
  class: className,
  orientation = "horizontal",
  ...props
}: ComponentProps<typeof SeparatorPrimitive>) {
  return (
    <SeparatorPrimitive
      data-slot="separator-root"
      orientation={orientation}
      class={cn(
        "bg-border shrink-0 data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full data-[orientation=vertical]:w-px",
        className
      )}
      {...props}
    />
  )
}

export { Separator }
