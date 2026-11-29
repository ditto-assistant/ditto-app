import { createEffect } from "solid-js"
import { FLAG_OBSIDIAN } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { getAPIBaseURL } from "@/firebaseConfig"
import {
  clearDesktopObsidianLease,
  setDesktopObsidianLease,
} from "./desktopObsidianTools"

export default function DesktopObsidianController() {
  const api = window.dittoDesktop?.capabilities
  if (!api?.obsidianRelayLink) return null
  const auth = useAuth()
  const obsidianEnabled = useFeature(FLAG_OBSIDIAN)

  createEffect(
    () => ({ user: auth.user(), enabled: obsidianEnabled() }),
    ({ user, enabled }) => {
      if (!user || !enabled) {
        if (user) {
          clearDesktopObsidianLease(user.uid)
          void api.obsidianRelayUnlink?.(user.uid)?.catch(() => {})
        }
        return
      }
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
          if (disposed || auth.user()?.uid !== user!.uid || !obsidianEnabled())
            return
          const result = await api!.obsidianRelayLink!(user!.uid, token, base)
          if (disposed || auth.user()?.uid !== user!.uid || !obsidianEnabled())
            return
          if (result.ok && result.value.connected) {
            setDesktopObsidianLease(
              user!.uid,
              result.value.leaseID,
              base,
              () => auth.user()?.uid ?? ""
            )
          } else {
            clearDesktopObsidianLease(user!.uid)
          }
        } catch {
          if (!disposed) clearDesktopObsidianLease(user!.uid)
        } finally {
          connecting = false
          if (reconnect && !disposed) {
            reconnect = false
            void connect()
          }
        }
      }

      const off = api.onEvent((event) => {
        if (
          !event ||
          typeof event !== "object" ||
          !("scope" in event) ||
          event.scope !== "obsidian"
        )
          return
        if ("connected" in event && event.connected === false)
          clearDesktopObsidianLease(user.uid)
        if (
          "type" in event &&
          (event.type === "access" || event.type === "vaults")
        )
          void connect()
      })
      void connect()
      const timer = setInterval(() => void connect(), 30000)
      return () => {
        disposed = true
        clearInterval(timer)
        off()
        clearDesktopObsidianLease(user.uid)
        void api.obsidianRelayUnlink?.(user.uid)?.catch(() => {})
      }
    }
  )
  return null
}
