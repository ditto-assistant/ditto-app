import { ComponentProps, splitProps } from "solid-js"
import { cn } from "@/lib/utils"

function Skeleton(props: ComponentProps<"div">) {
  const [local, rest] = splitProps(props, ["class"])
  return (
    <div
      data-slot="skeleton"
      class={cn("bg-accent animate-pulse rounded-md", local.class)}
      {...rest}
    />
  )
}

export { Skeleton }
