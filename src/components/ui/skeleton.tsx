import { ComponentProps } from "solid-js"
import { cn } from "@/lib/utils"

function Skeleton({ class: className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      class={cn("bg-accent animate-pulse rounded-md", className)}
      {...props}
    />
  )
}

export { Skeleton }
