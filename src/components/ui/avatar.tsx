import { Image as ImagePrimitive } from "@kobalte/core/image"
import { ComponentProps } from "solid-js"

import { cn } from "@/lib/utils"

function Avatar({
  class: className,
  ...props
}: ComponentProps<typeof ImagePrimitive>) {
  return (
    <ImagePrimitive
      data-slot="avatar"
      class={cn(
        "relative flex size-8 shrink-0 overflow-hidden rounded-full",
        className
      )}
      {...props}
    />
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
