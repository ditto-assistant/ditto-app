import { Polymorphic } from "@kobalte/core/polymorphic"
import { cva, type VariantProps } from "class-variance-authority"
import { Component, omit } from "solid-js"

import { cn } from "@/lib/utils"
import type { ComponentProps } from "@solidjs/web"

const badgeVariants = cva(
  "inline-flex items-center justify-center rounded-md border px-2 py-0.5 text-xs font-medium w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 gap-1 [&>svg]:pointer-events-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive transition-[color,box-shadow] overflow-hidden",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground [a&]:hover:bg-primary/90",
        success:
          "border-transparent bg-[var(--status-positive)] text-[var(--status-positive-foreground)] [a&]:hover:opacity-90",
        warning:
          "border-transparent bg-[var(--status-warning)] text-[var(--status-warning-foreground)] [a&]:hover:opacity-90",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90",
        destructive:
          "border-transparent bg-destructive text-destructive-foreground [a&]:hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40",
        outline:
          "text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge(
  props: ComponentProps<"span"> &
    VariantProps<typeof badgeVariants> & { as?: Component<any> }
) {
  const local = props
  const rest = omit(props, "class", "variant", "as")
  return (
    <Polymorphic
      as={local.as || "span"}
      data-slot="badge"
      class={cn(badgeVariants({ variant: local.variant }), local.class)}
      {...rest}
    />
  )
}

export { Badge, badgeVariants }
