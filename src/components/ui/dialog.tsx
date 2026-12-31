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
  createContext,
  createEffect,
  createSignal,
  omit,
  onCleanup,
  Show,
  untrack,
  useContext,
} from "solid-js"

import { T } from "@/i18n"
import { onNotificationScopeReset } from "@/components/notifications/notificationList"
import {
  captureDialogOpener,
  getModalReturnFocusDefault,
  lockAppRootForModal,
  restoreFocusAfterModalClose,
} from "@/lib/modal-accessibility"
import { EnclosingDialogContext } from "@/lib/overlayMount"
import {
  acquireTopDrawerDialog,
  createTopDrawerDialogSlot,
  getTopDrawerPortalRoot,
} from "@/lib/topDrawer"
import { cn } from "@/lib/utils"
import type { ComponentProps, JSX } from "@solidjs/web"

const DEFAULT_DIALOG_PORTAL_MOUNT = getTopDrawerPortalRoot

const DIALOG_MODAL_Z_INDEX = 50

export const DrawerDialogContext = createContext<{
  requestedOpen: Accessor<boolean>
  active: Accessor<boolean>
  isUnmounted?: () => boolean
  returnFocusTo?: () => HTMLElement | null
} | null>(null)

function Dialog(
  props: ComponentProps<typeof DialogRoot> & {
    drawerPriority?: boolean
    /**
     * The control that asked for this dialog, for a caller that opens it later.
     * By then the control's menu may have closed and dropped focus, so there is
     * nothing left to capture at open.
     */
    returnFocusTo?: () => HTMLElement | null | undefined
  }
) {
  // Use stable subpath exports rather than Kobalte's compound namespace (in
  // Kobalte 0.13 loading AlertDialog mutated the shared root function).
  const parent = useContext(DrawerDialogContext)
  const local = props
  const rest = omit(
    props,
    "children",
    "open",
    "defaultOpen",
    "onOpenChange",
    "drawerPriority",
    "returnFocusTo",
    "forceMount"
  )
  const [uncontrolledOpen, setUncontrolledOpen] = createSignal(
    local.defaultOpen ?? false
  )
  const [scopeCanceled, setScopeCanceled] = createSignal(false)
  const callerRequestedOpen = () => local.open ?? uncontrolledOpen()
  const requestedOpen = () => !scopeCanceled() && callerRequestedOpen()
  const slot = createTopDrawerDialogSlot()
  const [hasPresented, setHasPresented] = createSignal(false)
  let unmounted = false
  const resolveOpener = () => {
    const requester = untrack(() => local.returnFocusTo?.())
    return requester?.isConnected ? requester : captureDialogOpener()
  }
  let capturedOpener: HTMLElement | null = untrack(requestedOpen)
    ? resolveOpener()
    : null
  createEffect(requestedOpen, (open, previous) => {
    if (open && previous === false) {
      capturedOpener = resolveOpener()
    }
  })
  onCleanup(() => {
    unmounted = true
  })
  createEffect(
    () => (requestedOpen() ? slot.isActive() : undefined),
    (active) => {
      if (active === undefined) setHasPresented(false)
      else if (active) setHasPresented(true)
    }
  )
  createEffect(callerRequestedOpen, (requested) => {
    if (!requested) setScopeCanceled(false)
  })
  onCleanup(
    onNotificationScopeReset(() => {
      // Initial account setup also resets the scope. A closed, mounted dialog
      // has no stale request to cancel and must remain available to open later.
      const wasRequested = callerRequestedOpen()
      setScopeCanceled(wasRequested)
      setUncontrolledOpen(false)
      slot.release()
      if (wasRequested) local.onOpenChange?.(false)
    })
  )
  createEffect(
    () =>
      requestedOpen()
        ? !!local.drawerPriority ||
          (!!parent && parent.requestedOpen() && parent.active())
        : undefined,
    (priority) => {
      if (priority === undefined) slot.release()
      else slot.request(priority)
    }
  )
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
      <DrawerDialogContext
        value={{
          requestedOpen,
          active: slot.isActive,
          isUnmounted: () => unmounted,
          returnFocusTo: () => capturedOpener,
        }}
      >
        {local.children}
      </DrawerDialogContext>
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
  const local = props
  const rest = omit(props, "class")
  return (
    <DialogOverlayPrimitive
      data-slot="dialog-overlay"
      class={cn("top-drawer-backdrop fixed inset-0 z-50", local.class)}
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
  let contentElement: HTMLElement | undefined
  const local = props
  const rest = omit(
    props,
    "children",
    "class",
    "forceMount",
    "hideCloseButton",
    "ref",
    "onCloseAutoFocus"
  )

  createEffect(
    () => (context.isOpen() ? context.modal() : undefined),
    (modal) => {
      if (modal === undefined) return

      const releaseBackgroundLock = modal ? lockAppRootForModal() : undefined
      const releaseDrawer = acquireTopDrawerDialog()
      return () => {
        releaseBackgroundLock?.()
        releaseDrawer()
      }
    }
  )

  return (
    <DialogPortalPrimitive
      data-slot="dialog-portal"
      mount={DEFAULT_DIALOG_PORTAL_MOUNT()}
    >
      <Show when={context.modal()}>
        <DialogOverlayPrimitive
          hidden={!context.isOpen()}
          data-slot="dialog-overlay"
          class="top-drawer-backdrop fixed inset-0 z-50"
        />
      </Show>
      <DialogContentPrimitive
        hidden={!context.isOpen()}
        inert={!context.isOpen()}
        onCloseAutoFocus={(event) => {
          if (
            drawer &&
            !drawer.isUnmounted?.() &&
            drawer.requestedOpen() &&
            !drawer.active()
          ) {
            event.preventDefault()
            return
          }
          local.onCloseAutoFocus?.(event)
          if (event.defaultPrevented) return
          const trigger = context.triggerRef()
          const opener = drawer?.returnFocusTo?.() ?? null
          const target =
            (trigger?.isConnected ? trigger : null) ??
            (opener?.isConnected ? opener : null) ??
            getModalReturnFocusDefault()
          if (!target) return
          event.preventDefault()
          restoreFocusAfterModalClose(target, {
            explicit: false,
            closingRoot: contentElement ?? null,
          })
        }}
        ref={(element) => {
          contentElement = element
          if (typeof local.ref === "function") {
            local.ref(element)
          }
        }}
        data-slot="dialog-content"
        data-has-close={!local.hideCloseButton ? "true" : "false"}
        data-modal-root="true"
        data-modal-z-index={String(DIALOG_MODAL_Z_INDEX)}
        aria-modal={context.modal() ? "true" : "false"}
        // One column that never grows past the drawer: with the implicit
        // `auto` track, a grid item's min-content (an unwrapped code line,
        // a wide table) sized the track, so the whole body widened and the
        // dialog scrolled sideways. Long content scrolls in its own box.
        class={cn(
          "top-drawer-dialog z-50 grid w-full grid-cols-[minmax(0,1fr)] gap-4 p-6 sm:max-w-lg",
          local.class
        )}
        {...rest}
      >
        <EnclosingDialogContext
          value={{
            mount: DEFAULT_DIALOG_PORTAL_MOUNT,
            close: () => context.close(),
          }}
        >
          {local.children}
        </EnclosingDialogContext>
        {!local.hideCloseButton && (
          <DialogCloseButtonPrimitive
            data-slot="dialog-close"
            class="top-drawer-icon-button absolute z-30 disabled:pointer-events-none"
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
  const local = props
  const rest = omit(props, "class")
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

/**
 * Holds a dialog's result text and its footer, and keeps both in view when the
 * rest is taller than the dialog. A direct child of `DialogContent`.
 */
function DialogPinnedActions(props: { children?: JSX.Element }) {
  return <div data-slot="dialog-pinned-actions">{props.children}</div>
}

function DialogFooter(props: ComponentProps<"div">) {
  const local = props
  const rest = omit(props, "class")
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
  const local = props
  const rest = omit(props, "class")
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
  const local = props
  const rest = omit(props, "class")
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
  DialogPinnedActions,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
