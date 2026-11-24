import { createEffect } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { getAPIBaseURL } from "@/firebaseConfig"

/**
 * Keeps Ditto Desktop's authenticated outbound residential egress tunnel
 * linked for the currently signed-in account, refreshing the Firebase ID token
 * periodically and unlinking immediately on sign-out or account switch.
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

    async function connect() {
      if (disposed) return
      if (connecting) {
        reconnect = true
        return
      }
      connecting = true
      try {
        const base = getAPIBaseURL()
        const token = await user!.getIdToken()
        // Token refresh can finish after sign-out or account switch; do not
        // reactivate a previous account's tunnel.
        if (disposed || auth.user()?.uid !== user!.uid) return
        await api!.link(user!.uid, token, base)
      } catch {
        // Reconnect timer retries automatically while Ditto Desktop is open.
      } finally {
        connecting = false
        if (reconnect && !disposed) {
          reconnect = false
          void connect()
        }
      }
    }

    let tunnelConnected = false
    const off = api!.onStatus((status) => {
      tunnelConnected = !status.enabled || status.connected
      if (disposed) return
      if (status.enabled && status.state === "disconnected") {
        void connect()
      }
    })
    const onOnline = () => void connect()
    window.addEventListener("online", onOnline)

    void connect()
    // Refresh the token when reconnecting, without interrupting an active tunnel.
    const timer = setInterval(() => {
      if (!tunnelConnected) void connect()
    }, 30_000)

    return () => {
      disposed = true
      clearInterval(timer)
      window.removeEventListener("online", onOnline)
      off()
      void api!.unlink?.()?.catch(() => {})
    }
  })

  return null
}
