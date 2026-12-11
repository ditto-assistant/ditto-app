import { createEffect } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { getAPIBaseURL } from "@/firebaseConfig"

const INITIAL_BACKOFF_MS = 2_000
const MAX_BACKOFF_MS = 60_000
/** Also picks up a refreshed ID token, which relinks with it. */
const RECONCILE_MS = 30_000

/**
 * Keeps Ditto Desktop's coding-jobs relay linked for the signed-in account
 * while that account has turned on "Run Ditto coding jobs on this computer".
 * The shell decides from the account's opt-in: a link while it is off
 * connects nothing and constructs nothing. Relinks when the setting changes,
 * after a disconnect (with backoff), when the ID token refreshes, and when
 * the network returns; unlinks on sign-out or an account switch.
 */
export default function DesktopCodingJobsRelayController() {
  const api = window.dittoDesktop?.codingJobs
  if (!api?.link) return null
  const auth = useAuth()

  createEffect(auth.user, (user) => {
    if (!user) {
      void api.unlink?.()?.catch(() => {})
      return
    }
    const uid = user.uid
    let disposed = false
    let connecting = false
    let reconnect = false
    let enabled = false
    let connected = false
    let backoffMs = INITIAL_BACKOFF_MS
    let retryTimer: ReturnType<typeof setTimeout> | undefined

    const isOffline = () =>
      typeof navigator !== "undefined" && navigator.onLine === false

    function clearRetryTimer() {
      if (retryTimer !== undefined) {
        clearTimeout(retryTimer)
        retryTimer = undefined
      }
    }

    function scheduleReconnect() {
      if (disposed || !enabled || isOffline() || retryTimer !== undefined)
        return
      const jitter = Math.floor(
        Math.random() * Math.min(1_000, backoffMs * 0.25)
      )
      const delay = backoffMs + jitter
      backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS)
      retryTimer = setTimeout(() => {
        retryTimer = undefined
        void connect()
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
      try {
        const base = getAPIBaseURL()
        const token = await user!.getIdToken()
        // Token refresh can finish after sign-out or an account switch; never
        // link a previous account's relay.
        if (disposed || auth.user()?.uid !== uid) return
        const result = await api!.link(uid, token, base)
        if (disposed) return
        if (result?.ok) {
          enabled = result.value.enabled
          connected = result.value.connected
          if (connected) backoffMs = INITIAL_BACKOFF_MS
          else scheduleReconnect()
        } else {
          connected = false
          // The shell refused this window or call; retrying cannot help.
          if (result?.code !== "unauthorized") scheduleReconnect()
        }
      } catch {
        connected = false
        scheduleReconnect()
      } finally {
        connecting = false
        if (reconnect && !disposed) {
          reconnect = false
          void connect()
        }
      }
    }

    const off = api.onEvent((event) => {
      if (disposed || !event || typeof event !== "object") return
      if (event.type === "settings") {
        // Possibly this account's opt-in: ask the shell again.
        backoffMs = INITIAL_BACKOFF_MS
        enabled = true
        void connect()
      } else if (event.type === "relay") {
        connected = event.connected
        if (connected) {
          backoffMs = INITIAL_BACKOFF_MS
          clearRetryTimer()
        } else {
          scheduleReconnect()
        }
      }
    })

    const onOnline = () => {
      if (disposed) return
      backoffMs = INITIAL_BACKOFF_MS
      void connect()
    }
    const onOffline = () => clearRetryTimer()
    window.addEventListener("online", onOnline)
    window.addEventListener("offline", onOffline)

    void connect()
    const timer = setInterval(() => {
      if (enabled && retryTimer === undefined) void connect()
    }, RECONCILE_MS)

    return () => {
      disposed = true
      clearInterval(timer)
      clearRetryTimer()
      window.removeEventListener("online", onOnline)
      window.removeEventListener("offline", onOffline)
      off()
      void api.unlink?.(uid)?.catch(() => {})
    }
  })

  return null
}
