import { createEffect } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { getAPIBaseURL } from "@/firebaseConfig"
import {
  clearDesktopMusicLease,
  setDesktopMusicLease,
} from "./desktopMusicTools"

export default function DesktopMusicController() {
  const api = window.dittoDesktop?.capabilities
  if (!api?.omnisynthRelayLink) return null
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
        // Token refresh can finish after sign-out or an account switch. Do not
        // let that stale completion reactivate the old native account.
        if (disposed || auth.user()?.uid !== user!.uid) return
        const result = await api!.omnisynthRelayLink!(user!.uid, token, base)
        if (disposed || auth.user()?.uid !== user!.uid) return
        if (result.ok && result.value.connected)
          setDesktopMusicLease(
            user!.uid,
            result.value.leaseID,
            base,
            () => auth.user()?.uid ?? ""
          )
        else clearDesktopMusicLease(user!.uid)
      } catch {
        if (!disposed) clearDesktopMusicLease(user!.uid)
      } finally {
        connecting = false
        if (reconnect && !disposed) {
          reconnect = false
          void connect()
        }
      }
    }
    const off = api!.onEvent((event) => {
      if (
        !event ||
        typeof event !== "object" ||
        !("scope" in event) ||
        event.scope !== "omnisynth"
      )
        return
      if ("connected" in event && event.connected === false)
        clearDesktopMusicLease(user.uid)
      if ("type" in event && event.type === "access") void connect()
    })
    void connect()
    const timer = setInterval(() => void connect(), 30000)
    return () => {
      disposed = true
      clearInterval(timer)
      off()
      clearDesktopMusicLease(user.uid)
      void api!.omnisynthRelayUnlink?.(user.uid)?.catch(() => {})
    }
  })
  return null
}
