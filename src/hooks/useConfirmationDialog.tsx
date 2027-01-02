import { Info, TriangleAlert } from "lucide-solid"
import {
  Accessor,
  createContext,
  createMemo,
  createSignal,
  flush,
  onCleanup,
  Show,
  useContext,
} from "solid-js"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DrawerDialogContext,
} from "@/components/ui/dialog"
import { msg, useT } from "@/i18n"
import { isComposingKey } from "@/lib/isComposingKey"
import { captureDialogOpener } from "@/lib/modal-accessibility"
import { onNotificationScopeReset } from "@/components/notifications/notificationList"
import { getNotificationPendingLabel } from "@/components/notifications/notificationActionLabel"
import type { JSX } from "@solidjs/web"

export interface ConfirmationDialogConfig {
  title: string
  /**
   * Plain text, or a function when the content uses components (`<T>`,
   * `<Var>`, ...). Dialogs are requested from event handlers, which have no
   * reactive owner, and production Solid throws NoOwnerError when a component
   * reads context there: the button then does nothing. A function is rendered
   * later, under this provider. Bare JSX is a type error for that reason.
   */
  content: string | (() => JSX.Element)
  /**
   * Shown below the text and not part of the dialog's description, so it may
   * hold buttons. A function for the same reason as `content`.
   */
  notice?: () => JSX.Element
  confirmLabel?: string
  pendingLabel?: string
  cancelLabel?: string
  onConfirm?: () => unknown
  onCancel?: () => unknown
  /**
   * What the open dialog says when `onConfirm` fails. Without it, the dialog
   * only says that the action didn't complete.
   */
  failureMessage?: (error: unknown) => string
  variant?: "default" | "destructive"
  /**
   * Asked when it is this dialog's turn. True confirms it without showing it, because
   * the answer was given while it waited.
   */
  alreadyConfirmed?: () => boolean
  /** A decision launched by the active drawer may temporarily replace it. */
  drawerPriority?: boolean
}

interface ConfirmationDialogContextType {
  config: Accessor<ConfirmationDialogConfig | null>
  showConfirmationDialog: (config: ConfirmationDialogConfig) => void
  hideConfirmationDialog: () => void
  requestConfirmation: (
    config: Omit<ConfirmationDialogConfig, "onConfirm" | "onCancel">
  ) => Promise<boolean>
}

const ConfirmationDialogContext =
  createContext<ConfirmationDialogContextType | null>(null)

// Focus can move to Cancel on open or back to a failed action before keyup.
function preventRepeatedEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

export function ConfirmationDialogProvider(props: { children: JSX.Element }) {
  const t = useT()
  const [config, setConfig] = createSignal<ConfirmationDialogConfig | null>(
    null
  )
  // What the dialog draws: the open question, or the last one once `config` is
  // cleared. The parts below must not read `config` themselves. When a page
  // change is still pending, they can run before the <Show> around them removes
  // them, and reading a cleared config there stops every update in the app.
  const shown = createMemo<ConfirmationDialogConfig>(
    (last) => config() ?? last ?? { title: "", content: "" }
  )
  const [open, setOpen] = createSignal(false)
  const [pendingAction, setPendingAction] = createSignal<
    "confirm" | "cancel" | null
  >(null)
  const pending = () => pendingAction() !== null
  const [error, setError] = createSignal("")
  type Request = {
    config: ConfirmationDialogConfig
    /** Read at request time: the menu it came from can be gone at open. */
    opener: HTMLElement | null
    resolve?: (confirmed: boolean) => void
    presented?: boolean
    /**
     * Its answer is being carried out. A plain field, because a second click
     * can land before `pendingAction` is readable.
     */
    settling?: boolean
  }
  const requests: Request[] = []
  let activeRequest: Request | undefined
  let pendingOpenFrame: number | undefined
  let closeTimer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  let dialogContent: HTMLElement | undefined
  let confirmButton: HTMLButtonElement | undefined
  let cancelButton: HTMLButtonElement | undefined

  const openNext = () => {
    if (disposed || activeRequest || closeTimer !== undefined) return
    const next = requests.shift()
    if (!next) return
    if (next.resolve && next.config.alreadyConfirmed?.()) {
      next.resolve(true)
      openNext()
      return
    }
    activeRequest = next
    setConfig(next.config)
    setError("")
    // Let the originating dropdown finish its dismissal/focus restoration.
    pendingOpenFrame = requestAnimationFrame(() => {
      pendingOpenFrame = undefined
      if (!disposed && activeRequest === next) setOpen(true)
    })
  }

  const enqueue = (request: Request) => {
    if (request.config.drawerPriority) {
      // A form must be able to ask its own discard/approval question even if
      // an unrelated decision is already waiting behind it. Preserve that
      // waiting request and its promise; never interrupt a presented decision.
      if (
        activeRequest &&
        !activeRequest.presented &&
        !activeRequest.settling &&
        closeTimer === undefined
      ) {
        if (pendingOpenFrame !== undefined) {
          cancelAnimationFrame(pendingOpenFrame)
          pendingOpenFrame = undefined
        }
        requests.unshift(activeRequest)
        activeRequest = undefined
        setOpen(false)
      }
      requests.unshift(request)
    } else {
      requests.push(request)
    }
    openNext()
  }

  const showConfirmationDialog = (newConfig: ConfirmationDialogConfig) => {
    enqueue({ config: newConfig, opener: captureDialogOpener() })
  }

  const requestConfirmation: ConfirmationDialogContextType["requestConfirmation"] =
    (newConfig) =>
      new Promise<boolean>((resolve) => {
        enqueue({ config: newConfig, opener: captureDialogOpener(), resolve })
      })

  const finish = (request: Request, confirmed: boolean) => {
    if (disposed || activeRequest !== request) return
    if (pendingOpenFrame !== undefined) {
      cancelAnimationFrame(pendingOpenFrame)
      pendingOpenFrame = undefined
    }
    setOpen(false)
    setPendingAction(null)
    request.resolve?.(confirmed)
    // Keep the closing panel's content stable until its drawer motion finishes.
    closeTimer = setTimeout(() => {
      closeTimer = undefined
      activeRequest = undefined
      setConfig(null)
      openNext()
    }, 200)
  }

  const settle = async (confirmed: boolean) => {
    const request = activeRequest
    if (!request || request.settling || closeTimer !== undefined) return
    request.settling = true
    // Keep keyboard focus inside the decision while its controls are disabled
    // and the unavailable close action is removed.
    dialogContent?.focus({ preventScroll: true })
    setPendingAction(confirmed ? "confirm" : "cancel")
    setError("")
    // Show it now: what is written along with a mutation's start stays off the
    // page until the mutation ends (DITTO-5396).
    flush()
    try {
      await (confirmed
        ? request.config.onConfirm?.()
        : request.config.onCancel?.())
      finish(request, confirmed)
    } catch (failure) {
      request.settling = false
      if (disposed || activeRequest !== request) return
      setPendingAction(null)
      setError(
        (confirmed && request.config.failureMessage?.(failure)) ||
          t(msg("Couldn't complete this action. Please try again."))
      )
      queueMicrotask(() => {
        const action = confirmed ? confirmButton : cancelButton
        if (
          !disposed &&
          activeRequest === request &&
          open() &&
          action?.isConnected &&
          !action.disabled
        )
          action.focus({ preventScroll: true })
      })
    }
  }

  // Escape, the close button, and outside dismissal all mean cancellation.
  const hideConfirmationDialog = () => {
    void settle(false)
  }
  const handleCancel = hideConfirmationDialog
  const handleConfirm = () => {
    void settle(true)
  }

  const clearRequests = () => {
    if (pendingOpenFrame !== undefined) cancelAnimationFrame(pendingOpenFrame)
    if (closeTimer !== undefined) clearTimeout(closeTimer)
    pendingOpenFrame = undefined
    closeTimer = undefined
    activeRequest?.resolve?.(false)
    activeRequest = undefined
    for (const request of requests) request.resolve?.(false)
    requests.length = 0
    setOpen(false)
    setConfig(null)
    setPendingAction(null)
    setError("")
  }
  onCleanup(onNotificationScopeReset(clearRequests))
  onCleanup(() => {
    disposed = true
    clearRequests()
  })

  return (
    <ConfirmationDialogContext
      value={{
        config,
        showConfirmationDialog,
        hideConfirmationDialog,
        requestConfirmation,
      }}
    >
      {props.children}

      <Dialog
        drawerPriority={config()?.drawerPriority ?? false}
        returnFocusTo={() => activeRequest?.opener}
        open={open()}
        onOpenChange={(next) => {
          if (!next) handleCancel()
        }}
      >
        <DialogContent
          ref={(element: HTMLElement) => {
            dialogContent = element
          }}
          tabindex={-1}
          class="feedback-dialog confirmation-drawer"
          aria-busy={pending()}
          hideCloseButton={pending()}
          onOpenAutoFocus={(event) => {
            if (activeRequest) activeRequest.presented = true
            if (cancelButton?.isConnected && !cancelButton.disabled) {
              event.preventDefault()
              cancelButton.focus({ preventScroll: true })
            }
          }}
          onEscapeKeyDown={(event) => {
            if (pending()) event.preventDefault()
          }}
          onPointerDownOutside={(event) => {
            if (pending()) event.preventDefault()
          }}
        >
          <Show when={config()}>
            <DialogHeader class="feedback-dialog-header">
              <div class="top-drawer-feedback-heading">
                <span class="top-drawer-feedback-icon" aria-hidden="true">
                  <Show
                    when={shown().variant === "destructive"}
                    fallback={<Info size={20} />}
                  >
                    <TriangleAlert size={20} />
                  </Show>
                </span>
                <DialogTitle class="top-drawer-feedback-title">
                  {shown().title}
                </DialogTitle>
              </div>
              <DialogDescription
                as="div"
                class="top-drawer-feedback-description w-full"
              >
                {shown().content}
              </DialogDescription>
              {shown().notice?.()}
            </DialogHeader>
            <Show when={error()}>
              <div role="alert" class="feedback-dialog-error">
                <TriangleAlert size={20} aria-hidden="true" />
                <p>{error()}</p>
              </div>
            </Show>
            <DialogFooter class="confirmation-actions">
              <Button
                ref={(element: HTMLElement) => {
                  confirmButton = element as HTMLButtonElement
                }}
                variant="default"
                class="notification-action is-primary"
                onKeyDown={preventRepeatedEnter}
                onClick={handleConfirm}
                disabled={pending()}
                aria-busy={pendingAction() === "confirm" ? "true" : "false"}
              >
                <span class="notification-action-label">
                  <span class="is-reserved" aria-hidden="true">
                    {shown().confirmLabel || t(msg("Confirm"))}
                  </span>
                  <span class="is-reserved" aria-hidden="true">
                    {shown().pendingLabel ||
                      t(
                        getNotificationPendingLabel(
                          shown().confirmLabel || t(msg("Confirm"))
                        )
                      )}
                  </span>
                  <span class="is-current">
                    {pendingAction() === "confirm"
                      ? shown().pendingLabel ||
                        t(
                          getNotificationPendingLabel(
                            shown().confirmLabel || t(msg("Confirm"))
                          )
                        )
                      : shown().confirmLabel || t(msg("Confirm"))}
                  </span>
                </span>
              </Button>
              <Button
                ref={(element: HTMLElement) => {
                  cancelButton = element as HTMLButtonElement
                }}
                variant="ghost"
                class="notification-action"
                onKeyDown={preventRepeatedEnter}
                onClick={handleCancel}
                disabled={pending()}
                aria-busy={pendingAction() === "cancel" ? "true" : "false"}
              >
                <span class="notification-action-label">
                  <span class="is-reserved" aria-hidden="true">
                    {shown().cancelLabel || t(msg("Cancel"))}
                  </span>
                  <span class="is-reserved" aria-hidden="true">
                    {t(msg("Canceling…"))}
                  </span>
                  <span class="is-current">
                    {pendingAction() === "cancel"
                      ? t(msg("Canceling…"))
                      : shown().cancelLabel || t(msg("Cancel"))}
                  </span>
                </span>
              </Button>
            </DialogFooter>
          </Show>
        </DialogContent>
      </Dialog>
    </ConfirmationDialogContext>
  )
}

export function useConfirmationDialog() {
  const context = useContext(ConfirmationDialogContext)
  const drawer = useContext(DrawerDialogContext)

  if (context === null) {
    throw new Error(
      "useConfirmationDialog must be used within a ConfirmationDialogProvider"
    )
  }

  return {
    ...context,
    showConfirmationDialog: (config: ConfirmationDialogConfig) =>
      context.showConfirmationDialog({
        ...config,
        drawerPriority: config.drawerPriority ?? drawer?.active() ?? false,
      }),
    requestConfirmation: (
      config: Omit<ConfirmationDialogConfig, "onConfirm" | "onCancel">
    ) =>
      context.requestConfirmation({
        ...config,
        drawerPriority: config.drawerPriority ?? drawer?.active() ?? false,
      }),
  }
}
