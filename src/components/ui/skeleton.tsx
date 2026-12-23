import { omit } from "solid-js"
import { cn } from "@/lib/utils"
import type { ComponentProps } from "@solidjs/web"

function Skeleton(props: ComponentProps<"div">) {
  const local = props
  const rest = omit(props, "class")
  return (
    <div
      data-slot="skeleton"
      class={cn("bg-accent animate-pulse rounded-md", local.class)}
      {...rest}
    />
  )
}

export { Skeleton }
