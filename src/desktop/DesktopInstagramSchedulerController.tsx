import { createEffect, onCleanup } from "solid-js"
import {
  FLAG_INSTAGRAM_LOCAL_AUTH,
  FLAG_INSTAGRAM_WRITE_TOOLS,
} from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { getAPIBaseURL } from "@/lib/apiBase"

const RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 15_000, 30_000]

/**
 * Syncs resolved Instagram local-auth and write-tool feature flags to Ditto
 * Desktop's main-process Instagram scheduler.
 *
 * The main-process scheduler starts fail-closed (`false`) and verifies enable
 * requests against the allowlisted Ditto API `/api/v5/features` endpoint.
 * Failed syncs (especially disable kill-switch syncs and unmount cleanup) are
 * retried with bounded backoff against the latest desired state so a stale
 * retry can never re-enable the scheduler after flags turn off.
 */
export default function DesktopInstagramSchedulerController() {
  const localAuthEnabled = useFeature(FLAG_INSTAGRAM_LOCAL_AUTH)
  const writeToolsEnabled = useFeature(FLAG_INSTAGRAM_WRITE_TOOLS)
  const { user } = useAuth()

  let desiredEnabled = false
  let syncGeneration = 0
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let disposed = false

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
  }

  const pushDesiredState = async (generation: number, attempt: number) => {
    const bridge = window.dittoDesktop?.instagramWrite?.setFeatureEnabled
    if (!bridge) return
    const targetEnabled = desiredEnabled

    let synced = false
    try {
      if (targetEnabled) {
        const currentUser = user()
        const bearerToken =
          currentUser && typeof currentUser.getIdToken === "function"
            ? await currentUser.getIdToken()
            : undefined
        if (generation !== syncGeneration || targetEnabled !== desiredEnabled) {
          return
        }
        const res = await bridge({
          enabled: true,
          apiBaseUrl: getAPIBaseURL(),
          ...(bearerToken ? { bearerToken } : {}),
        })
        synced = res.ok && res.enabled === true
      } else {
        const res = await bridge({ enabled: false })
        synced = res.ok && res.enabled === false
      }
    } catch {
      synced = false
    }

    if (generation !== syncGeneration || targetEnabled !== desiredEnabled) {
      return
    }
    if (synced) {
      clearRetryTimer()
      return
    }
    // Stop retrying enable if component unmounted; ALWAYS retry disable on
    // unmount cleanup (up to bounded attempts) so the kill switch lands.
    if (disposed && targetEnabled) return
    if (disposed && attempt >= RETRY_DELAYS_MS.length) return

    const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)]
    clearRetryTimer()
    retryTimer = setTimeout(() => {
      retryTimer = null
      if (generation !== syncGeneration || targetEnabled !== desiredEnabled) {
        return
      }
      void pushDesiredState(generation, attempt + 1)
    }, delay)
  }

  const scheduleSync = (nextEnabled: boolean) => {
    desiredEnabled = nextEnabled
    syncGeneration += 1
    clearRetryTimer()
    void pushDesiredState(syncGeneration, 0)
  }

  createEffect(
    () => localAuthEnabled() && writeToolsEnabled() && Boolean(user()),
    (enabled) => {
      scheduleSync(enabled)
    }
  )

  onCleanup(() => {
    disposed = true
    scheduleSync(false)
  })

  return null
}
