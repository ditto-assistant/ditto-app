import { Progress as ProgressPrimitive } from "@kobalte/core/progress"
import { ComponentProps } from "solid-js"

import { cn } from "@/lib/utils"

function Progress({
  class: className,
  value,
  ...props
}: ComponentProps<typeof ProgressPrimitive>) {
  return (
    <ProgressPrimitive
      data-slot="progress"
      value={value}
      class={cn(
        "bg-primary/20 relative h-2 w-full overflow-hidden rounded-full",
        className
      )}
      {...props}
    >
      <ProgressPrimitive.Track class="h-full w-full">
        <ProgressPrimitive.Fill
          data-slot="progress-indicator"
          class="bg-primary h-full transition-all"
        />
      </ProgressPrimitive.Track>
    </ProgressPrimitive>
  )
}

export { Progress }
