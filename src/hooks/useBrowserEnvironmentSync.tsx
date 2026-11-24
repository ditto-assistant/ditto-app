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

    const sync = async () => {
      if (disposed || inFlight) return
      inFlight = true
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
        // Best-effort background sync; retried on visibility/next session.
      } finally {
        inFlight = false
      }
    }

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void sync()
      }
    }

    void sync()
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      disposed = true
      document.removeEventListener("visibilitychange", onVisible)
    }
  })
}

export const BrowserEnvironmentSync: VoidComponent = () => {
  useBrowserEnvironmentSync()
  return null
}
