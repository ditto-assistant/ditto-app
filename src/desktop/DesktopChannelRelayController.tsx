import { createEffect } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { getAPIBaseURL } from "@/firebaseConfig"

/**
 * Keeps Ditto Desktop's authenticated outbound local channel relay (Discord
 * as-yourself) linked for the currently signed-in account so Main Ditto and
 * custom agents across Desktop, Web, and Mobile can read live channels and send
 * Ditto-approved messages while Discord credentials stay on this Mac.
 */
export default function DesktopChannelRelayController() {
  const api = window.dittoDesktop?.channels
  if (!api?.channelRelayLink) return null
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
        // Token refresh can finish after sign-out or an account switch; never
        // link a previous account's relay.
        if (disposed || auth.user()?.uid !== user!.uid) return
        await api!.channelRelayLink!(user!.uid, token, base)
      } catch {
        // Retry timer reconnects automatically while Ditto Desktop is open.
      } finally {
        connecting = false
        if (reconnect && !disposed) {
          reconnect = false
          void connect()
        }
      }
    }

    const offChannelEvent = api!.onChannelEvent?.((event) => {
      if (disposed || !event || event.service !== "discord") return
      if (
        event.event === "login.completed" ||
        event.event === "connection.ready" ||
        event.event === "connection.status"
      ) {
        void connect()
      }
    })
    const onOnline = () => void connect()
    window.addEventListener("online", onOnline)

    void connect()
    const timer = setInterval(() => void connect(), 30_000)

    return () => {
      disposed = true
      clearInterval(timer)
      window.removeEventListener("online", onOnline)
      offChannelEvent?.()
      void api!.channelRelayUnlink?.()?.catch(() => {})
    }
  })

  return null
}
