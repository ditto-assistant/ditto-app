import { createEffect, createSignal, onCleanup, untrack } from "solid-js"
import {
  removeNotification,
  setNotificationScope,
  upsertNotification,
} from "@/components/notifications/notificationList"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import {
  getUpdateState,
  UPDATE_ERROR,
  UPDATE_READY,
  updateApplyError,
  updateApplying,
} from "@/lib/updateService"
import type { UpdateServiceState } from "@/types/common"

const LEGACY_PENDING_RELEASE_NOTES_KEY = "whats-new-pending-version"

/**
 * Required stale-chunk recovery and active/failed update activation notices.
 * Routine app update and What's New notifications have been removed; users can
 * read release notes on demand in Settings -> About.
 */
export default function UpdateNotification() {
  const t = useT()
  const { user } = useAuth()
  const [updateState, setUpdateState] = createSignal<UpdateServiceState>(
    { ...getUpdateState() },
    // External update events can be dispatched synchronously while a lazy
    // error fallback is created. Keep this event-ingress write permitted.
    { ownedWrite: true }
  )

  // Clear any legacy pending release-notes marker left by older builds.
  try {
    localStorage.removeItem(LEGACY_PENDING_RELEASE_NOTES_KEY)
  } catch {
    // Storage can be unavailable in private browsing modes.
  }

  const handleUpdate = (event: CustomEvent<UpdateServiceState>) => {
    setUpdateState({ ...event.detail })
  }
  const handleUpdateError = (
    event: CustomEvent<{ outdated?: boolean; message?: string }>
  ) => {
    if (!event.detail.outdated) return
    setUpdateState((current) => ({
      ...getUpdateState(),
      ...current,
      status: "outdated",
      needsRefresh: true,
    }))
  }

  window.addEventListener(UPDATE_READY, handleUpdate as EventListener)
  window.addEventListener(UPDATE_ERROR, handleUpdateError as EventListener)
  onCleanup(() => {
    window.removeEventListener(UPDATE_READY, handleUpdate as EventListener)
    window.removeEventListener(UPDATE_ERROR, handleUpdateError as EventListener)
  })

  createEffect(
    () => {
      const scope = user()?.uid ?? ""
      const outdated = updateState().status === "outdated"
      const applying = updateApplying()
      const applyError = updateApplyError()
      // Routine update notices are never published; only required stale-chunk
      // recovery or an active/failed update activation shows in the drawer.
      const showPendingUpdate = outdated || applying || Boolean(applyError)
      const pendingTitle = applying
        ? t(msg("Updating Ditto"))
        : applyError
          ? t(msg("Update didn’t finish"))
          : t(msg("Update required"))
      const pendingBody = applying
        ? t(msg("Drafts are kept. Ditto will reload when ready."))
        : t(msg("Drafts are saved."))
      return {
        scope,
        outdated,
        applying,
        applyError,
        showPendingUpdate,
        pendingTitle,
        pendingBody,
      }
    },
    ({
      scope,
      outdated,
      applying,
      applyError,
      showPendingUpdate,
      pendingTitle,
      pendingBody,
    }) => {
      untrack(() => {
        // The controller can mount before the chat shell; bind the same account
        // now so the shell does not subsequently clear an early update event.
        setNotificationScope(scope)
        if (showPendingUpdate) {
          upsertNotification({
            id: "app-update:pending",
            kind: "system",
            title: pendingTitle,
            body: applyError ?? pendingBody,
            timestamp: Date.now(),
            action: "apply_update",
            severity: outdated ? "critical" : "info",
            feedback: {
              status: applying ? "loading" : applyError ? "error" : "warning",
              retention: "history",
              duration: Infinity,
              dismissible: !outdated && !applying,
            },
          })
        } else {
          // A reload can finish an update without changing its release number.
          // Only this page's update service can say an update is still pending.
          removeNotification("app-update:pending")
        }
      })
    }
  )

  return null
}
