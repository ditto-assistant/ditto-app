import { createEffect, createSignal, onCleanup, untrack } from "solid-js"
import {
  removeV2Notification,
  setV2NotificationScope,
  upsertV2Notification,
} from "@/components/v2/v2Notifications"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import {
  getUpdateState,
  UPDATE_COMPLETED,
  UPDATE_ERROR,
  UPDATE_READY,
  updateApplyError,
  updateApplying,
} from "@/lib/updateService"
import type { UpdateServiceState } from "@/types/common"

/** Update events are notifications; the shared top drawer owns their UI. */
export default function UpdateNotification() {
  const t = useT()
  const { user } = useAuth()
  const [updateState, setUpdateState] = createSignal<UpdateServiceState>({
    ...getUpdateState(),
  })

  const handleUpdate = (event: CustomEvent<UpdateServiceState>) => {
    setUpdateState({ ...event.detail })
  }
  const handleUpdateError = (
    event: CustomEvent<{ outdated?: boolean; message?: string }>
  ) => {
    if (!event.detail.outdated) return
    setUpdateState({
      ...getUpdateState(),
      status: "outdated",
      needsRefresh: true,
    })
  }

  window.addEventListener(UPDATE_READY, handleUpdate as EventListener)
  window.addEventListener(UPDATE_COMPLETED, handleUpdate as EventListener)
  window.addEventListener(UPDATE_ERROR, handleUpdateError as EventListener)
  onCleanup(() => {
    window.removeEventListener(UPDATE_READY, handleUpdate as EventListener)
    window.removeEventListener(UPDATE_COMPLETED, handleUpdate as EventListener)
    window.removeEventListener(UPDATE_ERROR, handleUpdateError as EventListener)
  })

  createEffect(() => {
    const scope = user()?.uid ?? ""
    const state = updateState()
    const outdated = state.status === "outdated"
    const applying = updateApplying()
    const applyError = updateApplyError()
    const pendingTitle = applying
      ? t(msg("Updating Ditto"))
      : applyError
        ? t(msg("Update didn’t finish"))
        : outdated
          ? t(msg("Update required"))
          : t(msg("Update available"))
    const pendingBody = applying
      ? t(msg("Drafts are kept. Ditto will reload when ready."))
      : outdated
        ? t(msg("Update to continue. Drafts are kept."))
        : t(msg("New version ready. Drafts are kept."))
    const completedTitle = t(msg("Ditto updated"))
    const completedBody = t(msg("See what’s new in version {{version}}."), {
      version: state.currentVersion,
    })

    untrack(() => {
      // The controller can mount before the chat shell; bind the same account
      // now so the shell does not subsequently clear an early update event.
      setV2NotificationScope(scope)
      if (state.needsRefresh || outdated) {
        upsertV2Notification({
          id: "app-update:pending",
          kind: "system",
          title: pendingTitle,
          body: applyError ?? pendingBody,
          timestamp: Date.now(),
          action: "apply_update",
          severity: outdated ? "critical" : "info",
          feedback: {
            status: applying
              ? "loading"
              : applyError
                ? "error"
                : outdated
                  ? "warning"
                  : "info",
            retention: "history",
            duration: outdated || applying || applyError ? Infinity : 6000,
            dismissible: !outdated && !applying,
          },
        })
      } else if (state.justUpdated) {
        removeV2Notification("app-update:pending")
      }
      if (state.justUpdated) {
        upsertV2Notification({
          id: `app-updated:${state.currentVersion}`,
          kind: "system",
          title: completedTitle,
          body: completedBody,
          timestamp: Date.now(),
          releaseNotesVersion: state.currentVersion,
          severity: "info",
          feedback: {
            status: "success",
            retention: "history",
            duration: 6000,
            dismissible: true,
          },
        })
      }
    })
  })

  return null
}
