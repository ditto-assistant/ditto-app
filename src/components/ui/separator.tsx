import { Separator as SeparatorPrimitive } from "@kobalte/core/separator"
import { omit } from "solid-js"
import { cn } from "@/lib/utils"
import type { ComponentProps } from "@solidjs/web"

function Separator(props: ComponentProps<typeof SeparatorPrimitive>) {
  const local = props
  const rest = omit(props, "class", "orientation")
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
