import { createEffect } from "solid-js"
import { getAPIBaseURL } from "@/firebaseConfig"
import { useAuth } from "@/hooks/useAuth"
import type {
  DesktopCapabilitiesBridge,
  DesktopCapabilityEvent,
} from "@/types/desktopCapabilities"

interface DesktopToolsRelayOptions {
  enabled: () => boolean
  scope: DesktopCapabilityEvent["scope"]
  /** Events after which the relay may have to open or close. */
  reconnectOn: readonly string[]
  onEvent: DesktopCapabilitiesBridge["onEvent"]
  link: NonNullable<DesktopCapabilitiesBridge["obsidianRelayLink"]>
  unlink: (uid: string) => Promise<unknown> | undefined
  setLease: (
    uid: string,
    lease: string,
    apiBase: string,
    account: () => string
  ) => void
  clearLease: (uid: string) => void
}

/** Keeps one Desktop tools relay linked while its flag is on and signed in. */
export function useDesktopToolsRelay(options: DesktopToolsRelayOptions): void {
  const auth = useAuth()

  createEffect(
    () => (options.enabled() && auth.user()?.uid ? auth.user()!.uid : ""),
    (uid) => {
      if (!uid) {
        const currentUid = auth.user()?.uid
        if (currentUid) {
          options.clearLease(currentUid)
          void options.unlink(currentUid)?.catch(() => {})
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
        if (!currentUser || currentUser.uid !== uid || !options.enabled()) {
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
            !options.enabled()
          )
            return
          const result = await options.link(uid, token, base)
          if (
            disposed ||
            gen !== linkGeneration ||
            auth.user()?.uid !== uid ||
            !options.enabled()
          )
            return
          if (result.ok && result.value.connected) {
            options.setLease(
              uid,
              result.value.leaseID,
              base,
              () => auth.user()?.uid ?? ""
            )
          } else {
            options.clearLease(uid)
          }
        } catch {
          if (!disposed && gen === linkGeneration) options.clearLease(uid)
        } finally {
          connecting = false
          if (reconnect && !disposed) {
            reconnect = false
            void connect()
          }
        }
      }

      const off = options.onEvent((event) => {
        if (
          !event ||
          typeof event !== "object" ||
          !("scope" in event) ||
          event.scope !== options.scope
        )
          return
        if ("connected" in event && event.connected === false) {
          linkGeneration++
          options.clearLease(uid)
        }
        if (
          "type" in event &&
          event.type !== undefined &&
          options.reconnectOn.includes(event.type)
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
        options.clearLease(uid)
        void options.unlink(uid)?.catch(() => {})
      }
    }
  )
}
