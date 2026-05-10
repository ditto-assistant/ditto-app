import {
  Accessor,
  createContext,
  createSignal,
  JSX,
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
} from "@/components/ui/dialog"

interface ConfirmationDialogConfig {
  title: string
  content: JSX.Element
  confirmLabel?: string
  cancelLabel?: string
  onConfirm?: () => void
  onCancel?: () => void
  variant?: "default" | "destructive"
}

interface ConfirmationDialogContextType {
  config: Accessor<ConfirmationDialogConfig | null>
  showConfirmationDialog: (config: ConfirmationDialogConfig) => void
  hideConfirmationDialog: () => void
}

const ConfirmationDialogContext = createContext<
  ConfirmationDialogContextType | undefined
>(undefined)

export function ConfirmationDialogProvider(props: { children: JSX.Element }) {
  const [config, setConfig] = createSignal<ConfirmationDialogConfig | null>(
    null
  )
  const [open, setOpen] = createSignal(false)
  let hideTimer: ReturnType<typeof setTimeout> | null = null
  let pendingOpenFrame: number | null = null

  const showConfirmationDialog = (newConfig: ConfirmationDialogConfig) => {
    // Clear any pending hide timer to prevent stale config clearing
    if (hideTimer) {
      clearTimeout(hideTimer)
      hideTimer = null
    }
    if (pendingOpenFrame !== null) {
      cancelAnimationFrame(pendingOpenFrame)
    }
    setConfig(newConfig)
    // Defer open until after the current event finishes propagating. Without
    // this, opening the dialog from inside a dismissable overlay's onSelect
    // (Kobalte DropdownMenu/Popover) races with the overlay's pointer-dismiss
    // and focus-restore cleanup. The race is especially visible for the user
    // message Delete action — the dropdown's pointer events from the same
    // tap can land on the freshly-mounted dialog overlay and immediately
    // dismiss it. See PR #1145 for the same fix applied to the feedback
    // comment dialog.
    pendingOpenFrame = requestAnimationFrame(() => {
      pendingOpenFrame = null
      setOpen(true)
    })
  }

  const hideConfirmationDialog = () => {
    if (pendingOpenFrame !== null) {
      cancelAnimationFrame(pendingOpenFrame)
      pendingOpenFrame = null
    }
    setOpen(false)
    // Clear config after dialog animation finishes
    hideTimer = setTimeout(() => {
      setConfig(null)
      hideTimer = null
    }, 300)
  }

  // If the handler synchronously opens another confirmation dialog
  // (e.g. delete → re-auth prompt), config() will have been swapped for the
  // new one. Skip the hide in that case so the chained dialog stays open.
  // NOTE: this only covers synchronous chaining — async handlers that open
  // a dialog after an `await` will still race with hideConfirmationDialog.
  const handleCancel = () => {
    const currentConfig = config()
    if (currentConfig?.onCancel) {
      currentConfig.onCancel()
    }
    if (config() === currentConfig) {
      hideConfirmationDialog()
    }
  }

  const handleConfirm = () => {
    const currentConfig = config()
    if (currentConfig?.onConfirm) {
      currentConfig.onConfirm()
    }
    if (config() === currentConfig) {
      hideConfirmationDialog()
    }
  }

  return (
    <ConfirmationDialogContext.Provider
      value={{
        config,
        showConfirmationDialog,
        hideConfirmationDialog,
      }}
    >
      {props.children}

      <Dialog open={open()} onOpenChange={setOpen}>
        <DialogContent class="sm:max-w-md">
          <Show when={config()}>
            <DialogHeader>
              <DialogTitle>{config()!.title}</DialogTitle>
              {typeof config()!.content === "string" ? (
                <DialogDescription>{config()!.content}</DialogDescription>
              ) : (
                <div class="mt-2">{config()!.content}</div>
              )}
            </DialogHeader>
            <DialogFooter class="flex gap-2 justify-end mt-4">
              <Button variant="outline" onClick={handleCancel}>
                {config()!.cancelLabel || "Cancel"}
              </Button>
              <Button
                variant={
                  config()!.variant === "destructive"
                    ? "destructive"
                    : "default"
                }
                onClick={handleConfirm}
              >
                {config()!.confirmLabel || "Confirm"}
              </Button>
            </DialogFooter>
          </Show>
        </DialogContent>
      </Dialog>
    </ConfirmationDialogContext.Provider>
  )
}

export function useConfirmationDialog() {
  const context = useContext(ConfirmationDialogContext)

  if (context === undefined) {
    throw new Error(
      "useConfirmationDialog must be used within a ConfirmationDialogProvider"
    )
  }

  return context
}
