import { Dialog as SheetPrimitive } from "@kobalte/core/dialog"
import { XIcon } from "lucide-solid"
import { ComponentProps } from "solid-js"

import { cn } from "@/lib/utils"

function Sheet({
  forceMount = true,
  ...props
}: ComponentProps<typeof SheetPrimitive> & { forceMount?: boolean }) {
  return <SheetPrimitive data-slot="sheet" forceMount={forceMount} {...props} />
}

function SheetTrigger({
  ...props
}: ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

function SheetClose({
  ...props
}: ComponentProps<typeof SheetPrimitive.CloseButton>) {
  return <SheetPrimitive.CloseButton data-slot="sheet-close" {...props} />
}

function SheetPortal({
  ...props
}: ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />
}

function SheetOverlay({
  class: className,
  ...props
}: ComponentProps<typeof SheetPrimitive.Overlay>) {
  return (
    <SheetPrimitive.Overlay
      data-slot="sheet-overlay"
      class={cn(
        "fixed inset-0 z-50 bg-black/50",
        "transition-opacity duration-300 ease-in-out",
        "opacity-0 pointer-events-none data-[expanded]:opacity-100 data-[expanded]:pointer-events-auto",
        className
      )}
      {...props}
    />
  )
}

function SheetContent({
  class: className,
  children,
  side = "right",
  ...props
}: ComponentProps<typeof SheetPrimitive.Content> & {
  side?: "top" | "right" | "bottom" | "left"
}) {
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Content
        data-slot="sheet-content"
        data-side={side}
        class={cn(
          "bg-background fixed z-50 flex flex-col gap-4 shadow-lg",
          "transition-transform duration-300 ease-in-out",
          "pointer-events-none data-[expanded]:pointer-events-auto",
          side === "right" &&
            "inset-y-0 right-0 h-full w-3/4 border-l sm:max-w-sm translate-x-full data-[expanded]:translate-x-0",
          side === "left" &&
            "inset-y-0 left-0 h-full w-3/4 border-r sm:max-w-sm -translate-x-full data-[expanded]:translate-x-0",
          side === "top" &&
            "inset-x-0 top-0 h-auto border-b -translate-y-full data-[expanded]:translate-y-0",
          side === "bottom" &&
            "inset-x-0 bottom-0 h-auto border-t translate-y-full data-[expanded]:translate-y-0",
          className
        )}
        {...props}
      >
        {children}
        <SheetPrimitive.CloseButton class="ring-offset-background focus:ring-ring data-[expanded]:bg-secondary absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none">
          <XIcon class="size-4" />
          <span class="sr-only">Close</span>
        </SheetPrimitive.CloseButton>
      </SheetPrimitive.Content>
    </SheetPortal>
  )
}

function SheetHeader({ class: className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      class={cn("flex flex-col gap-1.5 p-4", className)}
      {...props}
    />
  )
}

function SheetFooter({ class: className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      class={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  )
}

function SheetTitle({
  class: className,
  ...props
}: ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      class={cn("text-foreground font-semibold", className)}
      {...props}
    />
  )
}

function SheetDescription({
  class: className,
  ...props
}: ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      class={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  )
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
