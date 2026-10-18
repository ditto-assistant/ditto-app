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
  type Accessor,
  ComponentProps,
  createContext,
  createEffect,
  createSignal,
  JSX,
  onCleanup,
  Show,
  splitProps,
  useContext,
} from "solid-js"

import { T } from "@/i18n"
import { onV2NotificationScopeReset } from "@/components/v2/v2Notifications"
import { lockAppRootForModal } from "@/lib/modal-accessibility"
import {
  acquireTopDrawerDialog,
  createTopDrawerDialogSlot,
  getTopDrawerPortalRoot,
} from "@/lib/topDrawer"
import { cn } from "@/lib/utils"

const DEFAULT_DIALOG_PORTAL_MOUNT = getTopDrawerPortalRoot

const DIALOG_MODAL_Z_INDEX = 50

export const DrawerDialogContext = createContext<{
  requestedOpen: Accessor<boolean>
  active: Accessor<boolean>
}>()

function Dialog(
  props: ComponentProps<typeof DialogRoot> & { drawerPriority?: boolean }
) {
  // Use stable subpath exports rather than Kobalte's mutable compound namespace.
  // Loading AlertDialog from the root barrel assigns AlertDialog.Content onto the
  // shared root function in Kobalte 0.13, which otherwise turns ordinary dialogs
  // into alert dialogs depending on module evaluation order.
  const parent = useContext(DrawerDialogContext)
  const [local, rest] = splitProps(props, [
    "children",
    "open",
    "defaultOpen",
    "onOpenChange",
    "drawerPriority",
    "forceMount",
  ])
  const [uncontrolledOpen, setUncontrolledOpen] = createSignal(
    local.defaultOpen ?? false
  )
  const [scopeCanceled, setScopeCanceled] = createSignal(false)
  const callerRequestedOpen = () => local.open ?? uncontrolledOpen()
  const requestedOpen = () => !scopeCanceled() && callerRequestedOpen()
  const slot = createTopDrawerDialogSlot()
  const [hasPresented, setHasPresented] = createSignal(false)
  createEffect(() => {
    if (!requestedOpen()) setHasPresented(false)
    else if (slot.isActive()) setHasPresented(true)
  })
  createEffect(() => {
    if (!callerRequestedOpen()) setScopeCanceled(false)
  })
  onCleanup(
    onV2NotificationScopeReset(() => {
      // Initial account setup also resets the scope. A closed, mounted dialog
      // has no stale request to cancel and must remain available to open later.
      const wasRequested = callerRequestedOpen()
      setScopeCanceled(wasRequested)
      setUncontrolledOpen(false)
      slot.release()
      if (wasRequested) local.onOpenChange?.(false)
    })
  )
  createEffect(() => {
    if (requestedOpen())
      slot.request(
        local.drawerPriority ||
          (!!parent && parent.requestedOpen() && parent.active())
      )
    else slot.release()
  })
  onCleanup(slot.release)
  return (
    <DialogRoot
      data-slot="dialog"
      {...rest}
      forceMount={local.forceMount || (requestedOpen() && hasPresented())}
      open={requestedOpen() && slot.isActive()}
      onOpenChange={(open) => {
        setUncontrolledOpen(open)
        local.onOpenChange?.(open)
      }}
    >
      <DrawerDialogContext.Provider
        value={{ requestedOpen, active: slot.isActive }}
      >
        {local.children}
      </DrawerDialogContext.Provider>
    </DialogRoot>
  )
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
      class={cn("v2-top-drawer-backdrop fixed inset-0 z-50", local.class)}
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
  const drawer = useContext(DrawerDialogContext)
  const [local, rest] = splitProps(props, [
    "children",
    "class",
    "forceMount",
    "hideCloseButton",
    "ref",
    "onCloseAutoFocus",
  ])

  createEffect(() => {
    if (!context.isOpen()) return

    const releaseBackgroundLock = context.modal()
      ? lockAppRootForModal()
      : undefined
    const releaseDrawer = acquireTopDrawerDialog()
    onCleanup(() => {
      releaseBackgroundLock?.()
      releaseDrawer()
    })
  })

  return (
    <DialogPortalPrimitive
      data-slot="dialog-portal"
      mount={DEFAULT_DIALOG_PORTAL_MOUNT()}
    >
      <Show when={context.modal()}>
        <DialogOverlayPrimitive
          hidden={!context.isOpen()}
          data-slot="dialog-overlay"
          class="v2-top-drawer-backdrop fixed inset-0 z-50"
        />
      </Show>
      <DialogContentPrimitive
        hidden={!context.isOpen()}
        inert={!context.isOpen()}
        onCloseAutoFocus={(event) => {
          if (drawer?.requestedOpen() && !drawer.active()) {
            event.preventDefault()
            return
          }
          local.onCloseAutoFocus?.(event)
        }}
        ref={(element) => {
          if (typeof local.ref === "function") {
            local.ref(element)
          }
        }}
        data-slot="dialog-content"
        data-has-close={!local.hideCloseButton ? "true" : "false"}
        data-modal-root="true"
        data-modal-z-index={String(DIALOG_MODAL_Z_INDEX)}
        aria-modal={context.modal() ? "true" : "false"}
        class={cn(
          "v2-top-drawer-dialog z-50 grid w-full gap-4 p-6 sm:max-w-lg",
          local.class
        )}
        {...rest}
      >
        {local.children}
        {!local.hideCloseButton && (
          <DialogCloseButtonPrimitive
            data-slot="dialog-close"
            class="v2-top-drawer-icon-button absolute z-30 disabled:pointer-events-none"
          >
            <XIcon size={18} />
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
