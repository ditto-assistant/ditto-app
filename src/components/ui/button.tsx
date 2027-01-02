import { Polymorphic } from "@kobalte/core/polymorphic"
import { cva, type VariantProps } from "class-variance-authority"
import { createSignal, omit } from "solid-js"

import { cn } from "@/lib/cn"
import type { ComponentProps, ValidComponent } from "@solidjs/web"

const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-[background-color,color,border-color,box-shadow,opacity] disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-xs hover:bg-primary/90",
        destructive:
          "bg-destructive text-destructive-foreground shadow-xs hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40",
        outline:
          // Its border is strong enough to read as a second line inside the focus
          // frame, so it clears while focused (DITTO-5356).
          "border border-foreground/50 bg-secondary text-secondary-foreground shadow-xs hover:border-foreground hover:bg-accent hover:text-accent-foreground focus-visible:border-transparent",
        secondary:
          "bg-secondary text-secondary-foreground shadow-xs hover:bg-secondary/80",
        ghost:
          "underline underline-offset-4 hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50",
        link: "text-primary underline underline-offset-4 hover:decoration-2",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        sm: "h-8 rounded-md gap-1.5 px-3 has-[>svg]:px-2.5",
        lg: "h-10 rounded-md px-6 has-[>svg]:px-4",
        icon: "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

type ButtonProps<T extends ValidComponent = "button"> = ComponentProps<T> &
  VariantProps<typeof buttonVariants> & {
    as?: T
    class?: string
    className?: string
  }

function Button<T extends ValidComponent = "button">(props: ButtonProps<T>) {
  const local = props as ButtonProps<"button">
  const [focused, setFocused] = createSignal(false)
  const rest = omit(
    props as ButtonProps<"button">,
    "class",
    "className",
    "variant",
    "size",
    "as",
    "disabled",
    "aria-disabled",
    "onPointerDown",
    "onFocus",
    "onBlur",
    "onClick",
    "onKeyDown"
  )

  const isDisabled = () => !!local.disabled
  // A focused native disabled button drops keyboard focus to <body>. Keep the
  // focused control in the tab order with aria-disabled; unfocused disabled
  // buttons stay natively disabled so they leave the tab order.
  const rendersNativeButton = () => !local.as || local.as === "button"
  const holdNativeDisabled = () =>
    rendersNativeButton() ? isDisabled() && !focused() : isDisabled()

  const handlePointerDown = (e: PointerEvent) => {
    // Vibrate on press for tactile feedback (10ms is subtle, 20ms for destructive)
    navigator.vibrate?.(local.variant === "destructive" ? 20 : 10)

    // Forward the original onPointerDown handler if it exists
    if (typeof local.onPointerDown === "function") {
      ;(local.onPointerDown as (e: PointerEvent) => void)(e)
    }
  }

  const handleFocus = (e: FocusEvent) => {
    setFocused(true)
    if (typeof local.onFocus === "function") {
      ;(local.onFocus as (e: FocusEvent) => void)(e)
    }
  }

  const handleBlur = (e: FocusEvent) => {
    setFocused(false)
    if (typeof local.onBlur === "function") {
      ;(local.onBlur as (e: FocusEvent) => void)(e)
    }
  }

  const handleClick = (e: MouseEvent) => {
    if (isDisabled()) {
      e.preventDefault()
      e.stopPropagation()
      return
    }
    if (typeof local.onClick === "function") {
      ;(local.onClick as (e: MouseEvent) => void)(e)
    }
  }

  const handleKeyDown = (e: KeyboardEvent) => {
    if (isDisabled() && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault()
    }
    if (typeof local.onKeyDown === "function") {
      ;(local.onKeyDown as (e: KeyboardEvent) => void)(e)
    }
  }

  return (
    <Polymorphic
      as={local.as || "button"}
      type={local.as ? undefined : "button"}
      data-slot="button"
      data-variant={local.variant || "default"}
      data-button-size={local.size || "default"}
      class={cn(
        buttonVariants({ variant: local.variant, size: local.size }),
        local.class || local.className
      )}
      disabled={holdNativeDisabled()}
      aria-disabled={
        isDisabled() ? "true" : (local["aria-disabled"] ?? undefined)
      }
      {...rest}
      onPointerDown={local.as ? local.onPointerDown : handlePointerDown}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
    />
  )
}

export { Button, buttonVariants }
