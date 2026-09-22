import {
  CloseButton as DialogCloseButtonPrimitive,
  Content as DialogContentPrimitive,
  Description as DialogDescriptionPrimitive,
  Overlay as DialogOverlayPrimitive,
  Portal as DialogPortalPrimitive,
  Root as DialogRoot,
  Title as DialogTitlePrimitive,
  Trigger as DialogTriggerPrimitive,
  useDialogContext,
} from "@kobalte/core/dialog"
import { XIcon } from "lucide-solid"
import {
  ComponentProps,
  createEffect,
  JSX,
  onCleanup,
  splitProps,
} from "solid-js"

import { T } from "@/i18n"
import { lockAppRootForModal } from "@/lib/modal-accessibility"
import { cn } from "@/lib/utils"

const DEFAULT_DIALOG_PORTAL_MOUNT = () =>
  document.getElementById("modal-root") ?? document.body

const DIALOG_MODAL_Z_INDEX = 50

function Dialog(props: ComponentProps<typeof DialogRoot>) {
  // Use stable subpath exports rather than Kobalte's mutable compound namespace.
  // Loading AlertDialog from the root barrel assigns AlertDialog.Content onto the
  // shared root function in Kobalte 0.13, which otherwise turns ordinary dialogs
  // into alert dialogs depending on module evaluation order.
  return <DialogRoot data-slot="dialog" {...props} />
}

function DialogTrigger({
  ...props
}: ComponentProps<typeof DialogTriggerPrimitive>) {
  return <DialogTriggerPrimitive data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: ComponentProps<typeof DialogPortalPrimitive>) {
  return (
    <DialogPortalPrimitive
      data-slot="dialog-portal"
      mount={DEFAULT_DIALOG_PORTAL_MOUNT()}
      {...props}
    />
  )
}

function DialogClose({
  ...props
}: ComponentProps<typeof DialogCloseButtonPrimitive>) {
  return <DialogCloseButtonPrimitive data-slot="dialog-close" {...props} />
}

function DialogOverlay(props: ComponentProps<typeof DialogOverlayPrimitive>) {
  const [local, rest] = splitProps(props, ["class"])
  return (
    <DialogOverlayPrimitive
      data-slot="dialog-overlay"
      class={cn(
        "data-[expanded]:animate-in data-[closed]:animate-out data-[closed]:fade-out-0 data-[expanded]:fade-in-0 fixed inset-0 z-50 bg-background/80",
        local.class
      )}
      {...rest}
    />
  )
}

function DialogContent(
  props: ComponentProps<typeof DialogContentPrimitive> & {
    children?: JSX.Element
    class?: string
    forceMount?: boolean
    hideCloseButton?: boolean
  }
) {
  const context = useDialogContext()
  const [local, rest] = splitProps(props, [
    "children",
    "class",
    "forceMount",
    "hideCloseButton",
    "ref",
  ])

  createEffect(() => {
    if (!context.isOpen()) return

    const releaseBackgroundLock = lockAppRootForModal()
    onCleanup(() => {
      releaseBackgroundLock()
    })
  })

  return (
    <DialogPortalPrimitive
      data-slot="dialog-portal"
      mount={DEFAULT_DIALOG_PORTAL_MOUNT()}
    >
      <DialogOverlayPrimitive
        data-slot="dialog-overlay"
        class="data-[expanded]:animate-in data-[closed]:animate-out data-[closed]:fade-out-0 data-[expanded]:fade-in-0 fixed inset-0 z-50 bg-background/80"
      />
      <DialogContentPrimitive
        ref={(element) => {
          if (typeof local.ref === "function") {
            local.ref(element)
          }
        }}
        data-slot="dialog-content"
        data-modal-root="true"
        data-modal-z-index={String(DIALOG_MODAL_Z_INDEX)}
        aria-modal="true"
        class={cn(
          "bg-background data-[expanded]:animate-in data-[closed]:animate-out data-[closed]:fade-out-0 data-[expanded]:fade-in-0 data-[closed]:zoom-out-95 data-[expanded]:zoom-in-95 fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border p-6 shadow-lg duration-200 sm:max-w-lg",
          !local.hideCloseButton && "[&_[data-slot=dialog-header]]:pr-10",
          local.class
        )}
        {...rest}
      >
        {local.children}
        {!local.hideCloseButton && (
          <DialogCloseButtonPrimitive
            data-slot="dialog-close"
            class="ring-offset-background focus-visible:ring-ring absolute right-2 flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 z-30"
            style={{ top: "calc(0.5rem + env(safe-area-inset-top, 0px))" }}
          >
            <XIcon />
            <span class="sr-only">
              <T>Close</T>
            </span>
          </DialogCloseButtonPrimitive>
        )}
      </DialogContentPrimitive>
    </DialogPortalPrimitive>
  )
}

function DialogHeader(props: ComponentProps<"div">) {
  const [local, rest] = splitProps(props, ["class"])
  return (
    <div
      data-slot="dialog-header"
      class={cn(
        "flex min-w-0 flex-col gap-2 text-center sm:text-left",
        local.class
      )}
      {...rest}
    />
  )
}

function DialogFooter(props: ComponentProps<"div">) {
  const [local, rest] = splitProps(props, ["class"])
  return (
    <div
      data-slot="dialog-footer"
      class={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        local.class
      )}
      {...rest}
    />
  )
}

function DialogTitle(props: ComponentProps<typeof DialogTitlePrimitive>) {
  const [local, rest] = splitProps(props, ["class"])
  return (
    <DialogTitlePrimitive
      data-slot="dialog-title"
      class={cn(
        "min-w-0 flex-wrap text-lg leading-snug font-semibold",
        local.class
      )}
      {...rest}
    />
  )
}

function DialogDescription(
  props: ComponentProps<typeof DialogDescriptionPrimitive>
) {
  const [local, rest] = splitProps(props, ["class"])
  return (
    <DialogDescriptionPrimitive
      data-slot="dialog-description"
      class={cn("text-muted-foreground text-sm", local.class)}
      {...rest}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
