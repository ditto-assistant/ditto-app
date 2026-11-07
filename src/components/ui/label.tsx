import { omit } from "solid-js"

import { cn } from "@/lib/utils"
import type { ComponentProps } from "@solidjs/web"

function Label(props: ComponentProps<"label">) {
  const local = props
  const others = omit(props, "class")
  return (
    <label
      class={cn(
        "text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70",
        local.class
      )}
      {...others}
    />
  )
}

export { Label }
