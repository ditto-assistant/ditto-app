import { Image as ImagePrimitive } from "@kobalte/core/image"
import { ComponentProps, JSX, splitProps } from "solid-js"

import { cn } from "@/lib/utils"

// Avatar wraps Kobalte's Image which provides the context
// Using splitProps to prevent class from being overwritten by spread
function Avatar(
  props: ComponentProps<typeof ImagePrimitive> & { children?: JSX.Element }
) {
  const [local, rest] = splitProps(props, ["class", "children"])
  return (
    <ImagePrimitive
      data-slot="avatar"
      class={cn(
        "relative flex h-8 w-8 shrink-0 overflow-hidden rounded-full",
        local.class
      )}
      {...rest}
    >
      {local.children}
    </ImagePrimitive>
  )
}

function AvatarImage({
  class: className,
  ...props
}: ComponentProps<typeof ImagePrimitive.Img>) {
  return (
    <ImagePrimitive.Img
      data-slot="avatar-image"
      class={cn("aspect-square size-full", className)}
      {...props}
    />
  )
}

function AvatarFallback({
  class: className,
  ...props
}: ComponentProps<typeof ImagePrimitive.Fallback>) {
  return (
    <ImagePrimitive.Fallback
      data-slot="avatar-fallback"
      class={cn(
        "bg-muted flex size-full items-center justify-center rounded-full",
        className
      )}
      {...props}
    />
  )
}

export { Avatar, AvatarImage, AvatarFallback }
