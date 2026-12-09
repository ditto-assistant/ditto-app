import { createEffect, createMemo, onCleanup } from "solid-js"
import { FLAG_DESKTOP_PRESERVE_SESSIONS_ON_UPDATE } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useFeature, useFeaturesCurrent } from "@/hooks/useFeatures"

const RETRY_DELAYS_MS = [2_000, 5_000, 15_000]

/**
 * Syncs the resolved `desktop_preserve_sessions_on_update` feature flag to the
 * Electron main process once `/api/v5/features` has returned a current answer.
 *
 * Waiting on `useFeaturesCurrent()` guarantees that an offline launch or
 * transient features-fetch failure after a desktop update never overwrites a
 * previously persisted `enabled: true` flag back to `false`.
 */
export default function DesktopSessionPersistenceController() {
  const { user } = useAuth()
  const featuresCurrent = useFeaturesCurrent()
  const preserveSessions = useFeature(FLAG_DESKTOP_PRESERVE_SESSIONS_ON_UPDATE)

  let lastSyncedKey = ""
  let syncGeneration = 0
  let retryTimer: ReturnType<typeof setTimeout> | null = null

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
  }

  onCleanup(() => {
    syncGeneration += 1
    clearRetryTimer()
  })

  const desiredTarget = createMemo(() => {
    const uid = user()?.uid ?? null
    if (!uid || !featuresCurrent()) return null
    return { uid, enabled: preserveSessions() }
  })

  createEffect(desiredTarget, (target) => {
    if (!target) return
    const syncFn = window.dittoDesktop?.identity?.setSessionPersistenceEnabled
    if (!syncFn) return
    const key = `${target.uid}:${target.enabled ? "1" : "0"}`
    if (key === lastSyncedKey) return

    const generation = ++syncGeneration
    clearRetryTimer()

    const attempt = (retryIndex: number) => {
      void syncFn(target.enabled)
        .then((res) => {
          if (generation !== syncGeneration) return
          if (res?.ok) {
            lastSyncedKey = key
            clearRetryTimer()
            return
          }
          if (retryIndex < RETRY_DELAYS_MS.length) {
            retryTimer = setTimeout(
              () => attempt(retryIndex + 1),
              RETRY_DELAYS_MS[retryIndex]
            )
          }
        })
        .catch(() => {
          if (generation !== syncGeneration) return
          if (retryIndex < RETRY_DELAYS_MS.length) {
            retryTimer = setTimeout(
              () => attempt(retryIndex + 1),
              RETRY_DELAYS_MS[retryIndex]
            )
          }
        })
    }

    attempt(0)
  })

  return null
}
