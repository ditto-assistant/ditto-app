import { createEffect } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { getAPIBaseURL } from "@/firebaseConfig"

export const LOCAL_COMPUTERS_FLAG = "local_computers"

const INITIAL_BACKOFF_MS = 1_000
const MAX_BACKOFF_MS = 60_000
const STABLE_UPTIME_RESET_MS = 30_000

/**
 * Keeps Ditto Desktop's device-bound computer RPC relay connected when
 * `local_computers` is enabled for the signed-in account, refreshing the
 * Firebase ID token with exponential backoff + jitter on disconnects,
 * stopping immediately on sign-out, flag-off, revocation, peer replacement,
 * server disable, or Mac-local STOP.
 */
export default function DesktopComputerRelayController() {
  const api = window.dittoDesktop?.computerRelay
  const localBrowserApi = window.dittoDesktop?.localBrowser
  if (!api?.link && !localBrowserApi?.setAvailable) return null

  const auth = useAuth()
  const flag = useFeature(LOCAL_COMPUTERS_FLAG)

  createEffect(
    () => Boolean(flag() && auth.user()),
    (enabled) => {
      void localBrowserApi?.setAvailable?.(enabled)?.catch(() => {})
      return () => {
        if (enabled) {
          void localBrowserApi?.setAvailable?.(false)?.catch(() => {})
        }
      }
    }
  )

  createEffect(
    () => (api?.link && flag() ? auth.user() : null),
    (user) => {
      if (!api?.link) return
      if (!user) {
        void api.unlink?.()?.catch(() => {})
        return
      }

      let disposed = false
      let connecting = false
      let reconnect = false
      let stoppedLocally = false
      let policyRevision = 0
      let latestPolicyStopped = false
      let blockedByTerminalState = false
      let pausedBySuspend = false
      let relayConnected = false
      let lastStatusSeq = -1
      let backoffMs = INITIAL_BACKOFF_MS
      let retryTimer: ReturnType<typeof setTimeout> | undefined
      let stableResetTimer: ReturnType<typeof setTimeout> | undefined

      function clearRetryTimer() {
        if (retryTimer !== undefined) {
          clearTimeout(retryTimer)
          retryTimer = undefined
        }
      }

      function clearStableResetTimer() {
        if (stableResetTimer !== undefined) {
          clearTimeout(stableResetTimer)
          stableResetTimer = undefined
        }
      }

      function isOffline(): boolean {
        return typeof navigator !== "undefined" && navigator.onLine === false
      }

      function scheduleReconnect(immediate = false) {
        if (
          disposed ||
          blockedByTerminalState ||
          pausedBySuspend ||
          isOffline()
        )
          return
        if (immediate) {
          clearRetryTimer()
        } else if (retryTimer !== undefined) {
          return
        }
        if (immediate) {
          void connect()
          return
        }
        const jitter = Math.floor(
          Math.random() * Math.min(1_000, backoffMs * 0.25)
        )
        const delay = backoffMs + jitter
        backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS)
        retryTimer = setTimeout(() => {
          retryTimer = undefined
          if (
            !disposed &&
            !blockedByTerminalState &&
            !pausedBySuspend &&
            !relayConnected &&
            !isOffline()
          ) {
            void connect()
          }
        }, delay)
      }

      async function connect() {
        if (
          disposed ||
          blockedByTerminalState ||
          pausedBySuspend ||
          isOffline()
        )
          return
        if (connecting) {
          reconnect = true
          return
        }
        clearRetryTimer()
        connecting = true
        try {
          const base = getAPIBaseURL()
          // Force a fresh Firebase ID token when linking so P3 control calls
          // always start with a full lifetime rather than a nearly-expired token.
          const token = await user!.getIdToken(true)
          if (disposed || auth.user()?.uid !== user!.uid || !flag()) return
          const linkRevision = policyRevision
          const res = await api!.link(user!.uid, token, base)
          if (res && res.ok && res.value) {
            const stale =
              typeof res.value.seq === "number" && res.value.seq < lastStatusSeq
            if (
              typeof res.value.seq === "number" &&
              res.value.seq > lastStatusSeq
            ) {
              lastStatusSeq = res.value.seq
            }
            const terminal = Boolean(
              res.value.replaced ||
              res.value.revoked ||
              res.value.authFailed ||
              res.value.disabled
            )
            // A local resume can race the reply from a link attempted during
            // STOP. Retry through main, which rechecks current local consent.
            if (
              !stale &&
              !terminal &&
              res.value.localStopped &&
              linkRevision !== policyRevision &&
              !latestPolicyStopped &&
              !blockedByTerminalState
            ) {
              reconnect = true
              return
            }
            if (!stale && (terminal || res.value.localStopped)) {
              stoppedLocally = !terminal && Boolean(res.value.localStopped)
              blockedByTerminalState = true
              pausedBySuspend = false
              relayConnected = false
              clearRetryTimer()
              clearStableResetTimer()
            } else if (!stale && res.value.suspended) {
              pausedBySuspend = true
              relayConnected = false
              clearRetryTimer()
              clearStableResetTimer()
            } else if (!stale && (res.value.connected || !res.value.enabled)) {
              pausedBySuspend = false
              relayConnected = res.value.connected
            } else if (
              !stale &&
              !disposed &&
              !blockedByTerminalState &&
              res.value.state === "disconnected"
            ) {
              pausedBySuspend = false
              scheduleReconnect(false)
            }
          } else if (
            res &&
            !res.ok &&
            (res.code === "unauthorized" ||
              res.code === "invalid-operation" ||
              res.code === "closed")
          ) {
            stoppedLocally = false
            blockedByTerminalState = true
            relayConnected = false
            clearRetryTimer()
            clearStableResetTimer()
          } else if (!disposed && !blockedByTerminalState && !pausedBySuspend) {
            scheduleReconnect(false)
          }
        } catch {
          if (!disposed && !blockedByTerminalState && !pausedBySuspend) {
            scheduleReconnect(false)
          }
        } finally {
          connecting = false
          if (
            reconnect &&
            !disposed &&
            !blockedByTerminalState &&
            !pausedBySuspend
          ) {
            reconnect = false
            scheduleReconnect(false)
          }
        }
      }

      const off = api!.onStatus((status) => {
        if (disposed) return
        if (typeof status.seq === "number") {
          if (status.seq < lastStatusSeq) return
          lastStatusSeq = status.seq
        }
        const terminal =
          status.replaced ||
          status.revoked ||
          status.authFailed ||
          status.disabled
        if (terminal || status.localStopped) {
          stoppedLocally = !terminal && Boolean(status.localStopped)
          blockedByTerminalState = true
          pausedBySuspend = false
          relayConnected = false
          clearRetryTimer()
          clearStableResetTimer()
          return
        }
        if (status.suspended) {
          pausedBySuspend = true
          relayConnected = false
          clearRetryTimer()
          clearStableResetTimer()
          return
        }
        pausedBySuspend = false
        if (status.connected) {
          stoppedLocally = false
          blockedByTerminalState = false
          relayConnected = true
          clearRetryTimer()
          if (stableResetTimer === undefined) {
            stableResetTimer = setTimeout(() => {
              stableResetTimer = undefined
              if (relayConnected) backoffMs = INITIAL_BACKOFF_MS
            }, STABLE_UPTIME_RESET_MS)
          }
          return
        }
        relayConnected = false
        clearStableResetTimer()
        if (status.enabled && status.state === "disconnected") {
          stoppedLocally = false
          blockedByTerminalState = false
          scheduleReconnect(false)
        }
      })

      // Video Studio asks for a current token before each cloud call; the
      // link token expires about an hour into a connection. A terminal state
      // (revoked, replaced, auth failure, disabled, local stop) ends the
      // answers too, including for a token fetch already in flight.
      const offTokenRequest = api!.onTokenRequest?.((requestId) => {
        if (disposed || blockedByTerminalState) return
        void (async () => {
          try {
            const token = await user!.getIdToken()
            if (
              disposed ||
              blockedByTerminalState ||
              auth.user()?.uid !== user!.uid
            ) {
              return
            }
            await api!.provideToken?.(
              requestId,
              user!.uid,
              token,
              getAPIBaseURL()
            )
          } catch {
            // Main keeps the last token when no answer arrives.
          }
        })()
      })

      // STOP is sticky. Only a local policy event can release this block.
      // Re-enter normal linking with fresh credentials and existing consent.
      const offPolicy = window.dittoDesktop?.computerLocalPolicy?.onStatus(
        (policy) => {
          if (disposed) return
          policyRevision++
          latestPolicyStopped = policy.localStopped
          if (policy.localStopped || !stoppedLocally) return
          stoppedLocally = false
          blockedByTerminalState = false
          backoffMs = INITIAL_BACKOFF_MS
          scheduleReconnect(true)
        }
      )

      const onOnline = () => {
        if (disposed || blockedByTerminalState || pausedBySuspend) return
        backoffMs = INITIAL_BACKOFF_MS
        if (!relayConnected) {
          scheduleReconnect(true)
        }
      }
      const onOffline = () => {
        clearRetryTimer()
      }
      window.addEventListener("online", onOnline)
      window.addEventListener("offline", onOffline)

      void connect()
      const timer = setInterval(() => {
        if (
          !relayConnected &&
          !blockedByTerminalState &&
          !pausedBySuspend &&
          !isOffline() &&
          retryTimer === undefined
        ) {
          void connect()
        }
      }, 30_000)

      // Keep the main-process bearer token fresh for P3 control endpoint calls
      // (Take over / Hand back from the Ditto Companion extension) while the
      // relay WebSocket stays open across 1-hour Firebase token lifetimes.
      const pushFreshToken = () => {
        if (disposed || !relayConnected || isOffline()) return
        if (!api?.updateToken) return
        void user!
          .getIdToken(true)
          .then(async (freshToken) => {
            if (disposed || auth.user()?.uid !== user!.uid || !flag()) return
            const res = await api.updateToken?.(
              user!.uid,
              freshToken,
              getAPIBaseURL()
            )
            if (!res || res.ok === false) {
              if (!disposed) void connect()
            }
          })
          .catch(() => {
            if (!disposed) void connect()
          })
      }

      const tokenRefreshTimer = setInterval(pushFreshToken, 25 * 60_000)

      return () => {
        disposed = true
        clearInterval(timer)
        clearInterval(tokenRefreshTimer)
        clearRetryTimer()
        clearStableResetTimer()
        window.removeEventListener("online", onOnline)
        window.removeEventListener("offline", onOffline)
        off()
        offPolicy?.()
        offTokenRequest?.()
        void api!.unlink?.()?.catch(() => {})
      }
    }
  )

  return null
}
