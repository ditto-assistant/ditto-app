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
    () => (obsidianEnabled() && auth.user()?.uid ? auth.user()!.uid : ""),
    (uid) => {
      if (!uid) {
        const currentUid = auth.user()?.uid
        if (currentUid) {
          clearDesktopObsidianLease(currentUid)
          void api.obsidianRelayUnlink?.(currentUid)?.catch(() => {})
        }
        return
      }
      let disposed = false
      let connecting = false
      let reconnect = false
      let linkGeneration = 0

      async function connect() {
        if (disposed) return
        if (connecting) {
          reconnect = true
          return
        }
        const currentUser = auth.user()
        if (!currentUser || currentUser.uid !== uid || !obsidianEnabled()) {
          return
        }
        connecting = true
        const gen = ++linkGeneration
        try {
          const base = getAPIBaseURL()
          const token = await currentUser.getIdToken()
          if (
            disposed ||
            gen !== linkGeneration ||
            auth.user()?.uid !== uid ||
            !obsidianEnabled()
          )
            return
          const result = await api!.obsidianRelayLink!(uid, token, base)
          if (
            disposed ||
            gen !== linkGeneration ||
            auth.user()?.uid !== uid ||
            !obsidianEnabled()
          )
            return
          if (result.ok && result.value.connected) {
            setDesktopObsidianLease(
              uid,
              result.value.leaseID,
              base,
              () => auth.user()?.uid ?? ""
            )
          } else {
            clearDesktopObsidianLease(uid)
          }
        } catch {
          if (!disposed && gen === linkGeneration)
            clearDesktopObsidianLease(uid)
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
        if ("connected" in event && event.connected === false) {
          linkGeneration++
          clearDesktopObsidianLease(uid)
        }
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
        linkGeneration++
        clearInterval(timer)
        off()
        clearDesktopObsidianLease(uid)
        void api.obsidianRelayUnlink?.(uid)?.catch(() => {})
      }
    }
  )
  return null
}
