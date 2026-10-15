import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { NoticeCard } from "@/components/ui/NoticeCard"
import { msg, T, useT } from "@/i18n"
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
        return t(msg("A new version of Ditto is ready."))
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

  // While this card shows, bottom-right toasts (the "Added to …" notice) sit
  // just above it instead of on top of it: global.css adds this height.
  const stackAbove = (el: HTMLDivElement) => {
    const root = document.documentElement
    const observer = new ResizeObserver(() => {
      root.style.setProperty(
        "--ditto-corner-stack",
        `${Math.round(el.getBoundingClientRect().height) + 8}px`
      )
    })
    observer.observe(el)
    onCleanup(() => {
      observer.disconnect()
      root.style.removeProperty("--ditto-corner-stack")
    })
  }

  return (
    <Show when={visible() && updateState().needsRefresh}>
      <div
        ref={stackAbove}
        class={cn(
          "fixed z-150",
          updateState().status === "outdated"
            ? "inset-x-4"
            : "right-4 w-[min(24rem,calc(100vw-2rem))]"
        )}
        // Docked just above the composer when it reaches under the corner
        // (NoticeCard measures it), 24px from the bottom otherwise.
        style={{ bottom: "var(--ditto-composer-clearance, 24px)" }}
      >
        <NoticeCard
          icon={updateState().status === "outdated" ? "⚠️" : "🔄"}
          message={getMessage()}
          class={
            updateState().status === "outdated"
              ? "max-w-none bg-background/95 backdrop-blur-md"
              : undefined
          }
          onClose={
            updateState().status === "outdated" ? undefined : handleDismiss
          }
          closeLabel={t(msg("Later"))}
        >
          <Button size="sm" onClick={handleUpdate}>
            <T>Update</T>
          </Button>
        </NoticeCard>
      </div>
    </Show>
  )
}

export default UpdateNotification
