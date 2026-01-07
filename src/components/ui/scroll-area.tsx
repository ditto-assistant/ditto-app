"use client"

import { ComponentProps, createSignal, onCleanup, onMount } from "solid-js"

import { cn } from "@/lib/utils"

// Note: Kobalte doesn't have a ScrollArea component, so this uses native scrolling
function ScrollArea({
  class: className,
  children,
  ...props
}: ComponentProps<"div">) {
  return (
    <div
      data-slot="scroll-area"
      class={cn("relative overflow-auto", className)}
      {...props}
    >
      <div
        data-slot="scroll-area-viewport"
        class="focus-visible:ring-ring/50 size-full rounded-[inherit] transition-[color,box-shadow] outline-none focus-visible:ring-[3px] focus-visible:outline-1"
      >
        {children}
      </div>
    </div>
  )
}

function ScrollBar({
  class: className,
  orientation = "vertical",
  ...props
}: ComponentProps<"div"> & {
  orientation?: "vertical" | "horizontal"
}) {
  // This is a placeholder since native scrollbars are used
  return null
}

export { ScrollArea, ScrollBar }
