import { Separator as SeparatorPrimitive } from "@kobalte/core/separator"
import { ComponentProps, splitProps } from "solid-js"
import { cn } from "@/lib/utils"

function Separator(props: ComponentProps<typeof SeparatorPrimitive>) {
  const [local, rest] = splitProps(props, ["class", "orientation"])
  const orientation = local.orientation ?? "horizontal"
  return (
    <SeparatorPrimitive
      data-slot="separator-root"
      orientation={orientation}
      class={cn(
        "bg-border shrink-0 data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full data-[orientation=vertical]:w-px",
        local.class
      )}
      {...rest}
    />
  )
}

export { Separator }
