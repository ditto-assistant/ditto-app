import { createEffect, createSignal } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { getAPIBaseURL } from "@/firebaseConfig"
import DesktopSecurityKeyApprovalDialog from "@/components/desktop/DesktopSecurityKeyApprovalDialog"
import type { DesktopSecurityKeyPendingRequest } from "@/types/desktop"

const INITIAL_BACKOFF_MS = 2_000
const MAX_BACKOFF_MS = 60_000
const STABLE_UPTIME_RESET_MS = 30_000

/**
 * Keeps Ditto Desktop's authenticated hardware security key passthrough bridge
 * linked for the signed-in account, unlinks immediately on sign-out or account
 * switch, and renders the mandatory per-use approval prompt whenever the cloud
 * browser asks to use a plugged-in security key.
 */
export default function DesktopSecurityKeyController() {
  const api = window.dittoDesktop?.securityKeyBridge
  if (!api?.link) return null
  const auth = useAuth()
  const [pendingRequest, setPendingRequest] =
    createSignal<DesktopSecurityKeyPendingRequest | null>(null)

  createEffect(auth.user, (user) => {
    if (!user) {
      setPendingRequest(null)
      return
    }
    let disposed = false
    let connecting = false
    let bridgeConnected = false
    let backoffMs = INITIAL_BACKOFF_MS
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let stableResetTimer: ReturnType<typeof setTimeout> | undefined

    function isOffline(): boolean {
      return typeof navigator !== "undefined" && navigator.onLine === false
    }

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

    function scheduleReconnect(immediate = false) {
      if (disposed || bridgeConnected || isOffline()) return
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
        if (!disposed && !bridgeConnected && !isOffline()) {
          void connect()
        }
      }, delay)
    }

    async function connect() {
      if (disposed || connecting || isOffline()) return
      clearRetryTimer()
      connecting = true
      try {
        const base = getAPIBaseURL()
        const token = await user!.getIdToken()
        if (disposed || auth.user()?.uid !== user!.uid) return
        const result = await api!.link(user!.uid, token, base)
        if (!disposed && result?.ok) {
          setPendingRequest(result.value.pendingRequest ?? null)
          bridgeConnected =
            !result.value.supported ||
            !result.value.enabled ||
            result.value.connected
          if (!bridgeConnected) {
            scheduleReconnect(false)
          }
        } else if (!disposed) {
          scheduleReconnect(false)
        }
      } catch {
        if (!disposed) {
          scheduleReconnect(false)
        }
      } finally {
        connecting = false
      }
    }

    const off = api!.onStatus((status) => {
      if (disposed) return
      setPendingRequest(status.pendingRequest ?? null)
      bridgeConnected = !status.supported || !status.enabled || status.connected
      if (bridgeConnected) {
        clearRetryTimer()
        if (status.connected && stableResetTimer === undefined) {
          stableResetTimer = setTimeout(() => {
            stableResetTimer = undefined
            if (bridgeConnected) backoffMs = INITIAL_BACKOFF_MS
          }, STABLE_UPTIME_RESET_MS)
        }
        return
      }
      clearStableResetTimer()
      if (
        status.supported &&
        status.enabled &&
        status.state === "disconnected"
      ) {
        scheduleReconnect(false)
      }
    })
    const onOnline = () => {
      if (disposed) return
      backoffMs = INITIAL_BACKOFF_MS
      if (!bridgeConnected) scheduleReconnect(true)
    }
    const onOffline = () => {
      clearRetryTimer()
    }
    window.addEventListener("online", onOnline)
    window.addEventListener("offline", onOffline)

    void connect()
    const timer = setInterval(() => {
      if (!bridgeConnected && !isOffline() && retryTimer === undefined) {
        void connect()
      }
    }, 60_000)

    return () => {
      disposed = true
      clearInterval(timer)
      clearRetryTimer()
      clearStableResetTimer()
      window.removeEventListener("online", onOnline)
      window.removeEventListener("offline", onOffline)
      off()
      setPendingRequest(null)
      void api!.unlink?.()?.catch(() => {})
    }
  })

  const handleApprove = async (
    requestId: string,
    options?: { pin?: string }
  ) => {
    const result = await api.approveRequest(requestId, options)
    if (!result?.ok) {
      throw new Error("Could not approve security key request.")
    }
    setPendingRequest(result.value.pendingRequest ?? null)
  }

  const handleDeny = async (requestId: string) => {
    const result = await api.denyRequest(requestId)
    if (!result?.ok) {
      throw new Error("Could not deny security key request.")
    }
    setPendingRequest(result.value.pendingRequest ?? null)
  }

  return (
    <DesktopSecurityKeyApprovalDialog
      request={pendingRequest()}
      onApprove={handleApprove}
      onDeny={handleDeny}
    />
  )
}
