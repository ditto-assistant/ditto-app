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

/**
 * Mount target for floating UI (popovers, menus) that opens from inside a
 * Dialog: rendering into the same modal root as the dialog content keeps it
 * above the dialog overlay instead of behind it.
 */
export const modalPortalMount = (): HTMLElement | undefined =>
  typeof document === "undefined" ? undefined : DEFAULT_DIALOG_PORTAL_MOUNT()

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
          local.class
        )}
        {...rest}
      >
        {local.children}
        {!local.hideCloseButton && (
          <DialogCloseButtonPrimitive
            class="ring-offset-background focus:ring-ring data-[expanded]:bg-accent data-[expanded]:text-muted-foreground absolute right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 z-30"
            style={{ top: "calc(1rem + env(safe-area-inset-top, 0px))" }}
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
      class={cn("flex flex-col gap-2 text-center sm:text-left", local.class)}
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
      class={cn("text-lg leading-none font-semibold", local.class)}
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
