import { createEffect, createMemo, onCleanup } from "solid-js"
import { FLAG_DESKTOP_PRESERVE_SESSIONS_ON_UPDATE } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useFeature, useFeaturesCurrent } from "@/hooks/useFeatures"

const FAST_RETRY_DELAYS_MS = [2_000, 5_000, 15_000]
const STEADY_RETRY_DELAY_MS = 60_000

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

  let lastRequestedKey = ""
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
    if (!target) {
      // Cancel any pending retry or in-flight sync so sign-out or unresolved
      // features can never flush a stale target to the main process.
      syncGeneration += 1
      lastRequestedKey = ""
      lastSyncedKey = ""
      clearRetryTimer()
      return
    }
    const syncFn = window.dittoDesktop?.identity?.setSessionPersistenceEnabled
    if (!syncFn) return
    const key = `${target.uid}:${target.enabled ? "1" : "0"}`
    // Only skip when this exact target is already synced AND no divergent
    // request was issued after it (prevents A -> in-flight B -> A from leaving
    // B's stale write in the main process).
    if (key === lastSyncedKey && key === lastRequestedKey) return

    const generation = ++syncGeneration
    lastRequestedKey = key
    lastSyncedKey = ""
    clearRetryTimer()

    const scheduleRetry = (retryIndex: number) => {
      if (generation !== syncGeneration) return
      const delay =
        retryIndex < FAST_RETRY_DELAYS_MS.length
          ? FAST_RETRY_DELAYS_MS[retryIndex]
          : STEADY_RETRY_DELAY_MS
      retryTimer = setTimeout(() => {
        retryTimer = null
        attempt(retryIndex + 1)
      }, delay)
    }

    const attempt = (retryIndex: number) => {
      if (generation !== syncGeneration) return
      void syncFn(target.enabled)
        .then((res) => {
          if (generation !== syncGeneration) return
          if (res?.ok && res.value?.enabled === target.enabled) {
            lastRequestedKey = key
            lastSyncedKey = key
            clearRetryTimer()
            return
          }
          // Stop retrying permanently if the desktop host explicitly refuses
          // or does not support session persistence.
          if (
            res &&
            !res.ok &&
            (res.code === "refused" || res.code === "unauthorized")
          ) {
            clearRetryTimer()
            return
          }
          scheduleRetry(retryIndex)
        })
        .catch(() => {
          scheduleRetry(retryIndex)
        })
    }

    attempt(0)
  })

  return null
}
