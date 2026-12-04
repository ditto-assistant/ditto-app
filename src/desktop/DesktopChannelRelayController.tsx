import { createEffect } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { getAPIBaseURL } from "@/firebaseConfig"
import { getLocalChannelBridge } from "@/lib/localChannelBridge"

const INITIAL_BACKOFF_MS = 2_000
const MAX_BACKOFF_MS = 60_000
const HEARTBEAT_RECONCILE_MS = 60_000

/**
 * Keeps Ditto's authenticated outbound local channel relay linked for the
 * currently signed-in account so Main Ditto and custom agents across Desktop,
 * Web, and Mobile can read live channels and send Ditto-approved messages while
 * credentials stay on this device.
 */
export default function DesktopChannelRelayController() {
  const api = getLocalChannelBridge()
  if (!api?.channelRelayLink) return null
  const auth = useAuth()

  createEffect(auth.user, (user) => {
    if (!user) return
    let disposed = false
    let connecting = false
    let reconnect = false
    let backoffMs = INITIAL_BACKOFF_MS
    let retryTimer: ReturnType<typeof setTimeout> | undefined

    function isOffline(): boolean {
      return typeof navigator !== "undefined" && navigator.onLine === false
    }

    function clearRetryTimer() {
      if (retryTimer !== undefined) {
        clearTimeout(retryTimer)
        retryTimer = undefined
      }
    }

    function scheduleReconnect(immediate = false) {
      if (disposed || isOffline()) return
      if (immediate) {
        clearRetryTimer()
        void connect()
        return
      }
      if (retryTimer !== undefined) return
      const jitter = Math.floor(
        Math.random() * Math.min(1_000, backoffMs * 0.25)
      )
      const delay = backoffMs + jitter
      backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS)
      retryTimer = setTimeout(() => {
        retryTimer = undefined
        if (!disposed && !isOffline()) {
          void connect()
        }
      }, delay)
    }

    async function connect() {
      if (disposed || isOffline()) return
      if (connecting) {
        reconnect = true
        return
      }
      clearRetryTimer()
      connecting = true
      let succeeded = false
      try {
        const base = getAPIBaseURL()
        const token = await user!.getIdToken()
        // Token refresh can finish after sign-out or an account switch; never
        // link a previous account's relay.
        if (disposed || auth.user()?.uid !== user!.uid) return
        const result: unknown = await api!.channelRelayLink!(
          user!.uid,
          token,
          base
        )
        if (
          result &&
          typeof result === "object" &&
          "ok" in result &&
          (result as { ok?: boolean }).ok === false
        ) {
          if (!disposed) {
            scheduleReconnect(false)
          }
          return
        }
        succeeded = true
        backoffMs = INITIAL_BACKOFF_MS
      } catch {
        if (!disposed) {
          scheduleReconnect(false)
        }
      } finally {
        connecting = false
        if (reconnect && !disposed) {
          reconnect = false
          scheduleReconnect(succeeded)
        }
      }
    }

    const offChannelEvent = api!.onChannelEvent?.((event) => {
      if (
        disposed ||
        !event ||
        (event.service !== "discord" && event.service !== "googlemessages")
      )
        return
      if (
        event.event === "login.completed" ||
        event.event === "connection.ready" ||
        (event.event === "connection.status" &&
          (event.data as { connected?: boolean } | undefined)?.connected ===
            true)
      ) {
        backoffMs = INITIAL_BACKOFF_MS
        scheduleReconnect(true)
      }
    })
    const onOnline = () => {
      if (disposed) return
      backoffMs = INITIAL_BACKOFF_MS
      scheduleReconnect(true)
    }
    const onOffline = () => {
      clearRetryTimer()
    }
    window.addEventListener("online", onOnline)
    window.addEventListener("offline", onOffline)

    void connect()
    const timer = setInterval(() => {
      if (!isOffline() && retryTimer === undefined && !connecting) {
        void connect()
      }
    }, HEARTBEAT_RECONCILE_MS)

    return () => {
      disposed = true
      clearInterval(timer)
      clearRetryTimer()
      window.removeEventListener("online", onOnline)
      window.removeEventListener("offline", onOffline)
      offChannelEvent?.()
      void api!.channelRelayUnlink?.()?.catch(() => {})
    }
  })

  return null
}
