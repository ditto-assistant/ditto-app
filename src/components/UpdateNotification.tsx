import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { getPlatformInfo } from "@/lib/platform"
import {
  applyUpdate,
  getUpdateState,
  UPDATE_ERROR,
  UPDATE_READY,
} from "@/lib/updateService"
import { upsertV2Notification } from "@/components/v2/v2Notifications"
import { cn } from "@/lib/utils"
import { UpdateServiceState } from "@/types/common"

const UpdateNotification = () => {
  const t = useT()
  const [updateState, setUpdateState] =
    createSignal<UpdateServiceState>(getUpdateState())
  const [visible, setVisible] = createSignal<boolean>(false)
  const { isPWA, safeAreaBottom } = getPlatformInfo()
  const isWidescreen = useMediaQuery("(min-width: 1280px)")

  createEffect(() => {
    // Listen for update events
    const handleUpdateReady = (event: CustomEvent<UpdateServiceState>) => {
      setUpdateState(event.detail)
      setVisible(true)
      // Also publish it to the notification center, so "Later" hides the
      // prompt without hiding the update: the row stays in the bell until the
      // user takes it. Same entry id every time, so repeated checks for the
      // same waiting worker do not stack up rows.
      upsertV2Notification({
        id: `app-update:${event.detail.currentVersion ?? "pending"}`,
        kind: "system",
        title: t(msg("Update available")),
        body: t(
          msg("Tap to restart Ditto on the new version. Drafts are kept.")
        ),
        timestamp: Date.now(),
        action: "apply_update",
        severity: "info",
      })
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
        return t(
          msg("A new version is available. Update now for the latest features.")
        )
      case "outdated":
        return t(
          msg(
            "Your app is outdated and must be updated to continue working properly."
          )
        )
      default:
        return t(msg("Please update the app to continue."))
    }
  }

  // Calculate bottom position based on layout context
  // On mobile: sits above the fixed SendMessage component
  // On desktop (widescreen): SendMessage is sticky inside scroll container,
  // so the notification just needs a small offset from the viewport bottom
  const getBottomOffset = () => {
    if (isWidescreen()) {
      return 24 // Small margin from viewport bottom on desktop
    }
    const sendMessageHeight = 140
    const spacingMargin = 16
    return isPWA
      ? sendMessageHeight + safeAreaBottom + spacingMargin
      : sendMessageHeight + spacingMargin
  }

  return (
    <Show when={visible() && updateState().needsRefresh}>
      <div
        data-testid="update-notification"
        role="status"
        aria-live="polite"
        class={cn(
          "fixed z-150 rounded-lg shadow-lg transition-all",
          updateState().status === "outdated"
            ? "inset-x-4 bg-background/95 backdrop-blur-md"
            : "right-4 bg-background max-w-md"
        )}
        style={{
          bottom: `${getBottomOffset()}px`,
        }}
      >
        <div class="flex items-center justify-between px-4 py-3 space-x-4">
          <div class="text-xl" aria-hidden="true">
            {updateState().status === "outdated" ? "⚠️" : "🔄"}
          </div>
          <div class="flex-1 text-sm">{getMessage()}</div>
          <div class="flex items-center space-x-2">
            <Button data-testid="update-now" onClick={handleUpdate}>
              <T>Update Now</T>
            </Button>
            <Show when={updateState().status !== "outdated"}>
              <Button
                data-testid="update-later"
                variant="outline"
                onClick={handleDismiss}
              >
                <T>Later</T>
              </Button>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  )
}

export default UpdateNotification
