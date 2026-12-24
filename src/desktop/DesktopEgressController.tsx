import { createEffect } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { getAPIBaseURL } from "@/firebaseConfig"

const INITIAL_BACKOFF_MS = 1_000
const MAX_BACKOFF_MS = 60_000
const STABLE_UPTIME_RESET_MS = 30_000

/**
 * Keeps Ditto Desktop's authenticated outbound residential egress tunnel
 * linked for the currently signed-in account, refreshing the Firebase ID token
 * with exponential backoff + jitter on disconnects, stopping reconnects when
 * superseded by a newer connection from the same device (CloseCodeReplaced),
 * and unlinking immediately on sign-out or account switch.
 */
export default function DesktopEgressController() {
  const api = window.dittoDesktop?.egressTunnel
  if (!api?.link) return null
  const auth = useAuth()

  createEffect(auth.user, (user) => {
    if (!user) return
    let disposed = false
    let connecting = false
    let reconnect = false
    let replacedByPeer = false
    let tunnelConnected = false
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
      if (disposed || replacedByPeer || isOffline()) return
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
        if (!disposed && !replacedByPeer && !tunnelConnected && !isOffline()) {
          void connect()
        }
      }, delay)
    }

    async function connect() {
      if (disposed || replacedByPeer || isOffline()) return
      if (connecting) {
        reconnect = true
        return
      }
      clearRetryTimer()
      connecting = true
      try {
        const base = getAPIBaseURL()
        const token = await user!.getIdToken()
        // Token refresh can finish after sign-out or account switch; do not
        // reactivate a previous account's tunnel.
        if (disposed || auth.user()?.uid !== user!.uid) return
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
          const blocked = Boolean(
            res.value.replaced || res.value.revoked || res.value.authFailed
          )
          if (!stale && blocked) {
            replacedByPeer = true
            tunnelConnected = false
            clearRetryTimer()
            clearStableResetTimer()
          } else if (!stale && (res.value.connected || !res.value.enabled)) {
            tunnelConnected = true
          } else if (
            !stale &&
            !disposed &&
            !replacedByPeer &&
            res.value.state === "disconnected"
          ) {
            scheduleReconnect(false)
          }
        } else if (!disposed && !replacedByPeer) {
          scheduleReconnect(false)
        }
      } catch {
        if (!disposed && !replacedByPeer) {
          scheduleReconnect(false)
        }
      } finally {
        connecting = false
        if (reconnect && !disposed && !replacedByPeer) {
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
      if (status.replaced || status.revoked || status.authFailed) {
        replacedByPeer = true
        tunnelConnected = false
        clearRetryTimer()
        clearStableResetTimer()
        return
      }
      if (status.connected) {
        replacedByPeer = false
        tunnelConnected = true
        clearRetryTimer()
        if (stableResetTimer === undefined) {
          stableResetTimer = setTimeout(() => {
            stableResetTimer = undefined
            if (tunnelConnected) backoffMs = INITIAL_BACKOFF_MS
          }, STABLE_UPTIME_RESET_MS)
        }
        return
      }
      tunnelConnected = !status.enabled
      clearStableResetTimer()
      if (status.enabled) {
        replacedByPeer = false
      }
      if (status.enabled && status.state === "disconnected") {
        scheduleReconnect(false)
      }
    })

    const onOnline = () => {
      if (disposed || replacedByPeer) return
      backoffMs = INITIAL_BACKOFF_MS
      if (tunnelConnected) {
        void api!.refreshEnv?.()?.catch(() => {})
      } else {
        scheduleReconnect(true)
      }
    }
    const onOffline = () => {
      clearRetryTimer()
    }
    window.addEventListener("online", onOnline)
    window.addEventListener("offline", onOffline)

    void connect()
    // Refresh the token periodically if still disconnected, without interrupting
    // an active tunnel or fighting a newer same-device connection.
    const timer = setInterval(() => {
      if (
        !tunnelConnected &&
        !replacedByPeer &&
        !isOffline() &&
        retryTimer === undefined
      ) {
        void connect()
      }
    }, 30_000)

    return () => {
      disposed = true
      clearInterval(timer)
      clearRetryTimer()
      clearStableResetTimer()
      window.removeEventListener("online", onOnline)
      window.removeEventListener("offline", onOffline)
      off()
      void api!.unlink?.()?.catch(() => {})
    }
  })

  return null
}
