import { createEffect, type VoidComponent } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import {
  collectWebBrowserEnvironment,
  syncClientBrowserEnvironment,
} from "@/lib/browserEnvironment"

/**
 * Syncs non-secret browser environment metadata (timezone, locale, desktop OS,
 * Client Hints) from Web, PWA, and Desktop sessions so Cathedral's cloud
 * browser mirrors the user's real browser profile even without Ditto Desktop.
 */
export function useBrowserEnvironmentSync(): void {
  const { user } = useAuth()

  createEffect(user, (currentUser) => {
    const uid = currentUser?.uid
    if (!uid) return
    let disposed = false
    let lastSentKey = ""
    let inFlight = false
    let pending = false
    let retryTimer: ReturnType<typeof setTimeout> | null = null

    const clearRetry = () => {
      if (retryTimer !== null) {
        clearTimeout(retryTimer)
        retryTimer = null
      }
    }

    const sync = async () => {
      if (disposed) return
      if (inFlight) {
        pending = true
        return
      }
      inFlight = true
      clearRetry()
      try {
        const env = await collectWebBrowserEnvironment()
        if (disposed || user()?.uid !== uid) return
        const key = JSON.stringify(env)
        if (!key || key === "{}" || key === lastSentKey) return
        await syncClientBrowserEnvironment(env)
        if (!disposed && user()?.uid === uid) {
          lastSentKey = key
        }
      } catch {
        // Retry transient failures without waiting for another visibility change.
        if (!disposed && user()?.uid === uid && retryTimer === null) {
          retryTimer = setTimeout(() => {
            retryTimer = null
            void sync()
          }, 30_000)
        }
      } finally {
        inFlight = false
        if (pending && !disposed) {
          pending = false
          void sync()
        }
      }
    }

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void sync()
      }
    }

    void sync()
    document.addEventListener("visibilitychange", onVisible)
    // Solid 2 createEffect(compute, effect) runs cleanup via the returned
    // function (the effect callback has no owner for onCleanup).
    return () => {
      disposed = true
      clearRetry()
      document.removeEventListener("visibilitychange", onVisible)
    }
  })
}

export const BrowserEnvironmentSync: VoidComponent = () => {
  useBrowserEnvironmentSync()
  return null
}
