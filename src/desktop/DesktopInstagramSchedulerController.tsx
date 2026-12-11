import { createEffect, onCleanup } from "solid-js"
import {
  FLAG_INSTAGRAM_LOCAL_AUTH,
  FLAG_INSTAGRAM_NATIVE_SCHEDULE,
  FLAG_INSTAGRAM_WRITE_TOOLS,
} from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { getAPIBaseURL } from "@/lib/apiBase"

const RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 15_000, 30_000]
const AUTH_TOKEN_TIMEOUT_MS = 5_000

function createSchedulerSyncRunner(
  getAuthToken: () => Promise<string | undefined>
) {
  let desiredEnabled = false
  let syncGeneration = 0
  let inFlight = false
  let retryAttempt = 0
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let cancelPendingAuthWait: (() => void) | null = null
  let disposed = false

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
  }

  const resolveAuthTokenBounded = async (): Promise<string | undefined> => {
    let authTimeout: ReturnType<typeof setTimeout> | undefined
    let settleCancel: (() => void) | undefined
    const cancelPromise = new Promise<undefined>((resolve) => {
      settleCancel = () => resolve(undefined)
    })
    cancelPendingAuthWait = settleCancel ?? null
    const tokenPromise = Promise.resolve()
      .then(() => getAuthToken())
      .catch(() => undefined)
    try {
      return await Promise.race([
        tokenPromise,
        cancelPromise,
        new Promise<undefined>((resolve) => {
          authTimeout = setTimeout(
            () => resolve(undefined),
            AUTH_TOKEN_TIMEOUT_MS
          )
        }),
      ])
    } finally {
      if (authTimeout !== undefined) clearTimeout(authTimeout)
      if (cancelPendingAuthWait === settleCancel) {
        cancelPendingAuthWait = null
      }
    }
  }

  const sendOnce = async (
    targetEnabled: boolean,
    generation: number
  ): Promise<boolean> => {
    const bridge = window.dittoDesktop?.instagramWrite?.setFeatureEnabled
    if (!bridge) return true
    try {
      if (targetEnabled) {
        const bearerToken = await resolveAuthTokenBounded()
        // If desired state flipped before IPC dispatch, skip sending stale enable.
        if (generation !== syncGeneration || targetEnabled !== desiredEnabled) {
          return false
        }
        // A timed-out or unavailable token must not dispatch a tokenless enable
        // (which main-process verification would reject and pause scheduling);
        // let the retry loop try again once token acquisition recovers.
        if (!bearerToken) {
          return false
        }
        const res = await bridge({
          enabled: true,
          apiBaseUrl: getAPIBaseURL(),
          bearerToken,
        })
        return res.ok && res.enabled === true
      }
      const res = await bridge({ enabled: false })
      return res.ok && res.enabled === false
    } catch {
      return false
    }
  }

  const drain = async () => {
    if (inFlight) return
    inFlight = true
    try {
      while (true) {
        const targetEnabled = desiredEnabled
        const generation = syncGeneration
        const synced = await sendOnce(targetEnabled, generation)

        // If desired state changed while the IPC was in flight, immediately
        // apply the latest desired state so an in-flight enable can never
        // overtake a disable kill switch.
        if (generation !== syncGeneration || targetEnabled !== desiredEnabled) {
          retryAttempt = 0
          continue
        }

        if (synced) {
          retryAttempt = 0
          clearRetryTimer()
          break
        }

        // Stop retrying enable if unmounted; always retry disable on cleanup
        // up to bounded attempts so the kill switch lands.
        if (disposed && targetEnabled) break
        if (disposed && retryAttempt >= RETRY_DELAYS_MS.length) break

        const delay =
          RETRY_DELAYS_MS[Math.min(retryAttempt, RETRY_DELAYS_MS.length - 1)]
        retryAttempt += 1
        clearRetryTimer()
        retryTimer = setTimeout(() => {
          retryTimer = null
          void drain()
        }, delay)
        break
      }
    } finally {
      inFlight = false
    }
  }

  return {
    sync(nextEnabled: boolean) {
      desiredEnabled = nextEnabled
      syncGeneration += 1
      retryAttempt = 0
      clearRetryTimer()
      cancelPendingAuthWait?.()
      void drain()
    },
    dispose() {
      disposed = true
      desiredEnabled = false
      syncGeneration += 1
      retryAttempt = 0
      clearRetryTimer()
      cancelPendingAuthWait?.()
      void drain()
    },
  }
}

/**
 * Syncs resolved Instagram local-auth and write-tool feature flags to Ditto
 * Desktop's main-process Instagram scheduler.
 *
 * The main-process scheduler starts fail-closed (`false`) and verifies enable
 * requests against the allowlisted Ditto API `/api/v5/features` endpoint.
 * IPC writes are serialized so an in-flight enable can never overtake a disable
 * kill switch, and failed syncs (including unmount cleanup) retry with bounded
 * backoff against the latest desired state.
 */
export default function DesktopInstagramSchedulerController() {
  const localAuthEnabled = useFeature(FLAG_INSTAGRAM_LOCAL_AUTH)
  const writeToolsEnabled = useFeature(FLAG_INSTAGRAM_WRITE_TOOLS)
  // Main re-reads every Instagram flag on each sync, so a change to the
  // native-scheduling flag alone must also trigger one.
  const nativeScheduleEnabled = useFeature(FLAG_INSTAGRAM_NATIVE_SCHEDULE)
  const { user } = useAuth()

  const runner = createSchedulerSyncRunner(async () => {
    const currentUser = user()
    return currentUser && typeof currentUser.getIdToken === "function"
      ? currentUser.getIdToken()
      : undefined
  })

  createEffect(
    () => {
      const enabled =
        localAuthEnabled() && writeToolsEnabled() && Boolean(user())
      if (!enabled) return "off"
      return nativeScheduleEnabled() ? "on+native" : "on"
    },
    (state) => {
      runner.sync(state !== "off")
    }
  )

  onCleanup(() => {
    runner.dispose()
  })

  return null
}
