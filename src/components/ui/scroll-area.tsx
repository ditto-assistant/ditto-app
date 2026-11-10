import { omit } from "solid-js"
import { cn } from "@/lib/utils"
import type { ComponentProps } from "@solidjs/web"

// Note: Kobalte doesn't have a ScrollArea component, so this uses native scrolling
function ScrollArea(props: ComponentProps<"div">) {
  const local = props
  const rest = omit(props, "class", "children")
  return (
    <div
      data-slot="scroll-area"
      class={cn("relative overflow-auto", local.class)}
      {...rest}
    >
      <div
        data-slot="scroll-area-viewport"
        class="focus-visible:ring-ring/50 size-full rounded-[inherit] transition-[color,box-shadow] outline-none focus-visible:ring-[3px] focus-visible:outline-1"
      >
        {local.children}
      </div>
    </div>
  )
}

function ScrollBar(
  props: ComponentProps<"div"> & {
    orientation?: "vertical" | "horizontal"
  }
) {
  const _local = props
  const _rest = omit(props, "class", "orientation")
  // This is a placeholder since native scrollbars are used
  return null
}

export { ScrollArea, ScrollBar }
