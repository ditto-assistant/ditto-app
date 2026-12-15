import { createEffect, createMemo, untrack } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { getAPIBaseURL } from "@/firebaseConfig"
import { listSignedInUsers } from "@/lib/firebase"
import type { MachineConnectorGrantsList } from "@/types/desktopChannels"
import {
  machineConnectorGrants,
  machineConnectorGrantsAvailable,
  machineConnectorGrantsLoaded,
  readMachineConnectorGrants,
} from "./machineConnectors"

const INITIAL_BACKOFF_MS = 2_000
const MAX_BACKOFF_MS = 60_000
const HEARTBEAT_RECONCILE_MS = 60_000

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
        (event.service !== "discord" &&
          event.service !== "googlemessages" &&
          event.service !== "linkedin")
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
      // Only this account's relay, and not when it still holds machine
      // connector grants: the granted-accounts effect keeps it linked.
      const uid = user.uid
      const unlink = () => void api!.channelRelayUnlink?.(uid)?.catch(() => {})
      const keepsGrants = (state: MachineConnectorGrantsList) =>
        state.enabled && (state.grants[uid] ?? []).length > 0
      if (!machineConnectorGrantsAvailable()) {
        // A shell without machine connectors: one relay, legacy behavior.
        unlink()
      } else if (machineConnectorGrantsLoaded()) {
        if (!keepsGrants(untrack(machineConnectorGrants))) unlink()
      } else {
        // The mirror has not answered yet, so "disabled" is not known: ask
        // the shell. If it cannot answer, fall back to the legacy unlink;
        // the shell still enforces grants on every relay request.
        void readMachineConnectorGrants([uid]).then((state) => {
          // Back to this account while the read ran: its new effect owns
          // the relay now.
          if (untrack(() => auth.user()?.uid) === uid) return
          if (!state || !keepsGrants(state)) unlink()
        })
      }
    }
  })

  // Machine-level connectors: every other signed-in account that holds a
  // grant keeps its own relay, so its cloud agents can still use the
  // connectors it was granted while another account is active. Grants are
  // enforced by the desktop shell on every request; this only decides which
  // links to keep open.
  const otherGrantedUids = createMemo(() => {
    const state = machineConnectorGrants()
    if (!state.enabled) return ""
    const active = auth.user()?.uid
    return Object.entries(state.grants)
      .filter(([uid, services]) => uid !== active && services.length > 0)
      .map(([uid]) => uid)
      .sort()
      .join("\n")
  })

  createEffect(otherGrantedUids, (joined) => {
    const wanted = new Set(joined ? joined.split("\n") : [])
    if (wanted.size === 0) return
    let disposed = false
    let running = false
    let retryDelay = INITIAL_BACKOFF_MS
    let retry: ReturnType<typeof setTimeout> | undefined
    const stillWanted = (uid: string) => {
      const next = untrack(otherGrantedUids)
      return (next ? next.split("\n") : []).includes(uid)
    }
    const scheduleRetry = () => {
      // Offline: the online listener starts the next pass instead.
      if (disposed || retry !== undefined || navigator.onLine === false) return
      const delay = retryDelay
      retryDelay = Math.min(retryDelay * 2, MAX_BACKOFF_MS)
      retry = setTimeout(() => {
        retry = undefined
        void reconcile()
      }, delay)
    }
    const reconcile = async () => {
      // One pass at a time; a pending backoff retry owns the next attempt.
      if (disposed || running || navigator.onLine === false) return
      running = true
      try {
        if (await reconcileOnce()) retryDelay = INITIAL_BACKOFF_MS
        else scheduleRetry()
      } finally {
        running = false
      }
    }
    const reconcileOnce = async (): Promise<boolean> => {
      let users: Awaited<ReturnType<typeof listSignedInUsers>> = []
      try {
        users = await listSignedInUsers()
      } catch {
        return false
      }
      let ok = true
      const base = getAPIBaseURL()
      for (const { user } of users) {
        if (disposed || !wanted.has(user.uid)) continue
        try {
          const token = await user.getIdToken()
          if (disposed) return true
          await api!.channelRelayLink!(user.uid, token, base)
          // A revoke can land while the link is in flight, after cleanup
          // already ran; close the late link if nobody wants it.
          if (
            disposed &&
            !stillWanted(user.uid) &&
            untrack(() => auth.user()?.uid) !== user.uid
          )
            void api!.channelRelayUnlink?.(user.uid)?.catch(() => {})
        } catch {
          ok = false
        }
      }
      return ok
    }
    const onOnline = () => void reconcile()
    window.addEventListener("online", onOnline)
    void reconcile()
    const timer = setInterval(() => {
      if (retry === undefined) void reconcile()
    }, HEARTBEAT_RECONCILE_MS)
    return () => {
      disposed = true
      clearInterval(timer)
      clearTimeout(retry)
      window.removeEventListener("online", onOnline)
      const next = untrack(otherGrantedUids)
      const stillWanted = new Set(next ? next.split("\n") : [])
      const active = untrack(() => auth.user()?.uid)
      for (const uid of wanted) {
        // Keep the newly active account's relay (main effect) and every
        // account that is still granted; unlink only removed ones.
        if (uid !== active && !stillWanted.has(uid))
          void api!.channelRelayUnlink?.(uid)?.catch(() => {})
      }
    }
  })

  return null
}
