import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { getPlatformInfo } from "@/lib/platform"
import {
  applyUpdate,
  getUpdateState,
  UPDATE_ERROR,
  UPDATE_READY,
} from "@/lib/updateService"
import { cn } from "@/lib/utils"
import { UpdateServiceState } from "@/types/common"

const UpdateNotification = () => {
  const [updateState, setUpdateState] = createSignal<UpdateServiceState>(
    getUpdateState()
  )
  const [visible, setVisible] = createSignal<boolean>(false)
  const { isPWA, safeAreaBottom } = getPlatformInfo()

  createEffect(() => {
    // Listen for update events
    const handleUpdateReady = (event: CustomEvent<UpdateServiceState>) => {
      setUpdateState(event.detail)
      setVisible(true)
    }

    const handleUpdateError = (
      event: CustomEvent<{ outdated: boolean; message: string }>
    ) => {
      if (event.detail.outdated) {
        setUpdateState({
          ...getUpdateState(),
          status: "outdated",
          needsRefresh: true,
        })
        setVisible(true)
      }
    }

    // Register event listeners
    window.addEventListener(UPDATE_READY, handleUpdateReady as EventListener)
    window.addEventListener(UPDATE_ERROR, handleUpdateError as EventListener)

    // Clean up event listeners
    onCleanup(() => {
      window.removeEventListener(
        UPDATE_READY,
        handleUpdateReady as EventListener
      )
      window.removeEventListener(
        UPDATE_ERROR,
        handleUpdateError as EventListener
      )
    })
  })

  // Handle update action
  const handleUpdate = () => {
    // Store current version to show What's New after update completes
    const currentState = updateState()
    if (currentState.currentVersion) {
      localStorage.setItem(
        "show-whats-new-version",
        currentState.currentVersion
      )
    }
    applyUpdate()
  }

  // Handle dismiss action (only for non-critical updates)
  const handleDismiss = () => {
    setVisible(false)
  }

  // Different messages based on status
  const getMessage = () => {
    switch (updateState().status) {
      case "update-ready":
        return "A new version is available. Update now for the latest features."
      case "outdated":
        return "Your app is outdated and must be updated to continue working properly."
      default:
        return "Please update the app to continue."
    }
  }

  // Calculate bottom position to sit above SendMessage component
  // SendMessage sticky component includes:
  // - Text input area (min 64px, can expand to 200px)
  // - Action buttons row (~48px)
  // - Padding/margins (~24px)
  // Total estimated range: 136-272px, use conservative 160px baseline
  // Add safe area bottom for iOS and Android PWA, plus spacing margin
  const sendMessageHeight = 160 // Conservative height of SendMessage component
  const spacingMargin = 16 // Gap between notification and SendMessage (1rem)
  const bottomOffset = isPWA
    ? sendMessageHeight + safeAreaBottom + spacingMargin
    : sendMessageHeight + spacingMargin

  return (
    <Show when={visible() && updateState().needsRefresh}>
      <div
        class={cn(
          "fixed z-150 rounded-lg shadow-lg transition-all mx-4",
          updateState().status === "outdated"
            ? "left-0 right-0 bg-background/95 backdrop-blur-md"
            : "right-0 bg-background max-w-md"
        )}
        style={{
          bottom: `${bottomOffset}px`,
        }}
      >
        <div class="flex items-center justify-between px-4 py-3 space-x-4">
          <div class="text-xl">
            {updateState().status === "outdated" ? "⚠️" : "🔄"}
          </div>
          <div class="flex-1 text-sm">{getMessage()}</div>
          <div class="flex items-center space-x-2">
            <Button onClick={handleUpdate}>Update Now</Button>
            <Show when={updateState().status !== "outdated"}>
              <Button variant="outline" onClick={handleDismiss}>
                Later
              </Button>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  )
}

export default UpdateNotification
