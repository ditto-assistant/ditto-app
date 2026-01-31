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
import { trackAction } from "@/lib/analytics"

interface ConfirmationDialogConfig {
  title: string
  content: JSX.Element
  confirmLabel?: string
  cancelLabel?: string
  onConfirm?: () => void
  onCancel?: () => void
  variant?: "default" | "destructive"
  /** Optional analytics ID to track confirm/cancel actions (e.g., "delete_message" -> "delete_message_confirm"/"delete_message_cancel") */
  analyticsId?: string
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

  const showConfirmationDialog = (newConfig: ConfirmationDialogConfig) => {
    // Clear any pending hide timer to prevent stale config clearing
    if (hideTimer) {
      clearTimeout(hideTimer)
      hideTimer = null
    }
    setConfig(newConfig)
    setOpen(true)
  }

  const hideConfirmationDialog = () => {
    setOpen(false)
    // Clear config after dialog animation finishes
    hideTimer = setTimeout(() => {
      setConfig(null)
      hideTimer = null
    }, 300)
  }

  const handleCancel = () => {
    const currentConfig = config()
    if (currentConfig?.analyticsId) {
      trackAction(`${currentConfig.analyticsId}_cancel`)
    }
    if (currentConfig?.onCancel) {
      currentConfig.onCancel()
    }
    hideConfirmationDialog()
  }

  const handleConfirm = () => {
    const currentConfig = config()
    if (currentConfig?.analyticsId) {
      trackAction(`${currentConfig.analyticsId}_confirm`)
    }
    if (currentConfig?.onConfirm) {
      currentConfig.onConfirm()
    }
    hideConfirmationDialog()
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
