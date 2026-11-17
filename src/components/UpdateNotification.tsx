import { createEffect, createSignal, onCleanup, untrack } from "solid-js"
import {
  removeNotification,
  setNotificationScope,
  upsertNotification,
} from "@/components/notifications/notificationList"
import {
  decideReleaseNotesOffer,
  hasReleaseNotes,
  readPendingReleaseNotesVersion,
  replacePendingReleaseNotesVersion,
} from "@/components/WhatsNew/releaseNotesOffer"
import { welcomeOnScreen } from "@/components/onboarding/conversationalOnboardingState"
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

  createEffect(
    () => {
      const scope = user()?.uid ?? ""
      const state = updateState()
      const outdated = state.status === "outdated"
      const applying = updateApplying()
      const applyError = updateApplyError()
      // Ditto's welcome and consent are never covered by an update notice
      // (DITTO-2769): a waiting update is published once the welcome is gone.
      // One the server requires, or one already applying, is not held.
      const held = welcomeOnScreen() && !outdated && !applying && !applyError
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
          ? t(msg("Drafts are saved."))
          : t(msg("New version ready. Drafts are kept."))
      const completedTitle = t(msg("Ditto updated"))
      const notesBody = t(msg("See what’s new in version {{version}}."), {
        version: state.currentVersion,
      })
      // A release can ship before its notes merge; only offer what exists.
      const pendingVersion = readPendingReleaseNotesVersion()
      const notesOffer = decideReleaseNotesOffer({
        justUpdated: state.justUpdated,
        currentVersion: state.currentVersion,
        pendingVersion,
        hasNotes: hasReleaseNotes,
      })
      return {
        scope,
        state,
        held,
        outdated,
        applying,
        applyError,
        pendingTitle,
        pendingBody,
        completedTitle,
        notesBody,
        notesOffer,
        pendingVersion,
        versionBody: t(msg("You’re on version {{version}}."), {
          version: state.currentVersion,
        }),
        readyTitle: t(msg("Release notes are ready")),
      }
    },
    ({
      scope,
      state,
      held,
      outdated,
      applying,
      applyError,
      pendingTitle,
      pendingBody,
      completedTitle,
      notesBody,
      notesOffer,
      pendingVersion,
      versionBody,
      readyTitle,
    }) => {
      if (held) {
        // Nothing about updates shows over Ditto's welcome: not the waiting
        // update, not "Ditto updated", not release notes. This effect runs
        // again when the welcome leaves and publishes them then.
        untrack(() => {
          setNotificationScope(scope)
          removeNotification("app-update:pending")
          removeNotification(`app-updated:${state.currentVersion}`)
          removeNotification(`release-notes-ready:${state.currentVersion}`)
        })
        return
      }
      // Write only a real change, and only over the value this decision read,
      // so it cannot overwrite a version another tab stored in between.
      if (notesOffer.pendingVersion !== pendingVersion) {
        replacePendingReleaseNotesVersion(
          pendingVersion,
          notesOffer.pendingVersion
        )
      }

      untrack(() => {
        // The controller can mount before the chat shell; bind the same account
        // now so the shell does not subsequently clear an early update event.
        setNotificationScope(scope)
        if (state.needsRefresh || outdated) {
          upsertNotification({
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
        } else {
          // A reload can finish an update without changing its release number.
          // Only this page's update service can say an update is still pending.
          removeNotification("app-update:pending")
        }
        if (state.justUpdated) {
          upsertNotification({
            id: `app-updated:${state.currentVersion}`,
            kind: "system",
            title: completedTitle,
            body: notesOffer.offer ? notesBody : versionBody,
            timestamp: Date.now(),
            ...(notesOffer.offer
              ? { releaseNotesVersion: state.currentVersion }
              : {}),
            severity: "info",
            feedback: {
              status: "success",
              retention: "history",
              duration: 6000,
              dismissible: true,
            },
          })
        } else if (notesOffer.offer) {
          // The notes for an earlier "updated" notification arrived since.
          upsertNotification({
            id: `release-notes-ready:${state.currentVersion}`,
            kind: "system",
            title: readyTitle,
            body: notesBody,
            timestamp: Date.now(),
            releaseNotesVersion: state.currentVersion,
            severity: "info",
            feedback: {
              status: "info",
              retention: "history",
              duration: 6000,
              dismissible: true,
            },
          })
        }
      })
    }
  )

  return null
}
