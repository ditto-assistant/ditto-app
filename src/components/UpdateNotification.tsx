import { createEffect, createSignal, onCleanup, untrack } from "solid-js"
import {
  removeNotification,
  setNotificationScope,
  upsertNotification,
} from "@/components/notifications/notificationList"
import { formatReleaseNotesBlurb } from "@/components/WhatsNew/releaseNotesBlurb"
import {
  decideReleaseNotesOffer,
  hasReleaseNotes,
  readPendingReleaseNotesVersion,
  replacePendingReleaseNotesVersion,
} from "@/components/WhatsNew/releaseNotesOffer"
import { loadVersionNotes } from "@/components/WhatsNew/versionsList"
import { useAuth } from "@/hooks/useAuth"
import {
  PREF_APP_UPDATES,
  useNotificationPreferences,
} from "@/hooks/useNotificationInbox"
import { msg, useAppLocale } from "@/i18n"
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
  const { t, locale } = useAppLocale()
  const { user } = useAuth()
  const { isEnabled } = useNotificationPreferences()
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
      const currentLocale = locale()
      const outdated = state.status === "outdated"
      const applying = updateApplying()
      const applyError = updateApplyError()
      // Routine pre-reload "Update available" prompts stay suppressed; only
      // required stale-chunk recovery or an active/failed update attempt shows.
      const showPendingUpdate = outdated || applying || Boolean(applyError)
      const appUpdatesEnabled = isEnabled(PREF_APP_UPDATES)
      const pendingTitle = applying
        ? t(msg("Updating Ditto"))
        : applyError
          ? t(msg("Update didn’t finish"))
          : t(msg("Update required"))
      const pendingBody = applying
        ? t(msg("Drafts are kept. Ditto will reload when ready."))
        : t(msg("Drafts are saved."))
      const completedTitle = t(msg("Ditto updated"))
      const readyTitle = t(msg("Release notes are ready"))
      // Opt-in What's New notices: only check or consume pending release notes
      // once the user has enabled App updates.
      const pendingVersion = appUpdatesEnabled
        ? readPendingReleaseNotesVersion()
        : null
      const notesOffer = appUpdatesEnabled
        ? decideReleaseNotesOffer({
            justUpdated: state.justUpdated,
            currentVersion: state.currentVersion,
            pendingVersion,
            hasNotes: hasReleaseNotes,
          })
        : { offer: false, pendingVersion: null }
      return {
        scope,
        state,
        currentLocale,
        outdated,
        applying,
        applyError,
        showPendingUpdate,
        appUpdatesEnabled,
        pendingTitle,
        pendingBody,
        completedTitle,
        readyTitle,
        notesOffer,
        pendingVersion,
      }
    },
    ({
      scope,
      state,
      outdated,
      applying,
      applyError,
      showPendingUpdate,
      appUpdatesEnabled,
      pendingTitle,
      pendingBody,
      completedTitle,
      readyTitle,
      notesOffer,
      pendingVersion,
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

      if (!appUpdatesEnabled) return

      if (!notesOffer.offer) {
        // A release can ship before its notes merge; remember it without
        // publishing a generic no-notes notice so we can notify once the
        // What's New blurb is available.
        if (notesOffer.pendingVersion !== pendingVersion) {
          replacePendingReleaseNotesVersion(
            pendingVersion,
            notesOffer.pendingVersion
          )
        }
        return
      }

      let cancelled = false
      const version = state.currentVersion
      const justUpdated = state.justUpdated
      void loadVersionNotes(version)
        .then((notes) => {
          if (cancelled) return
          const blurb = formatReleaseNotesBlurb(notes, t)
          if (!blurb) return
          // Consume any pending marker only once the notes actually loaded,
          // and only over the value this decision read so another tab wins.
          if (notesOffer.pendingVersion !== pendingVersion) {
            replacePendingReleaseNotesVersion(
              pendingVersion,
              notesOffer.pendingVersion
            )
          }
          untrack(() => {
            setNotificationScope(scope)
            upsertNotification({
              id: justUpdated
                ? `app-updated:${version}`
                : `release-notes-ready:${version}`,
              kind: "system",
              title: justUpdated ? completedTitle : readyTitle,
              body: blurb,
              timestamp: Date.now(),
              releaseNotesVersion: version,
              severity: "info",
              feedback: {
                status: justUpdated ? "success" : "info",
                retention: "history",
                duration: 6000,
                dismissible: true,
              },
            })
          })
        })
        .catch(() => {
          // Keep any pending version intact so a later load can retry.
        })

      return () => {
        cancelled = true
      }
    }
  )

  return null
}
