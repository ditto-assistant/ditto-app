import { createEffect, createSignal } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { getAPIBaseURL } from "@/firebaseConfig"
import DesktopSecurityKeyApprovalDialog from "@/components/desktop/DesktopSecurityKeyApprovalDialog"
import type { DesktopSecurityKeyPendingRequest } from "@/types/desktop"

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
    let lastAttemptAt = 0
    const MIN_STATUS_RECONNECT_MS = 5_000

    async function connect(opts?: { fromStatus?: boolean }) {
      if (disposed || connecting) return
      const now = Date.now()
      if (opts?.fromStatus && now - lastAttemptAt < MIN_STATUS_RECONNECT_MS) {
        return
      }
      connecting = true
      lastAttemptAt = now
      try {
        const base = getAPIBaseURL()
        const token = await user!.getIdToken()
        if (disposed || auth.user()?.uid !== user!.uid) return
        const result = await api!.link(user!.uid, token, base)
        if (!disposed && result?.ok) {
          setPendingRequest(result.value.pendingRequest ?? null)
        }
      } catch {
        // Reconnect timer retries automatically while Ditto Desktop is open.
      } finally {
        connecting = false
      }
    }

    let bridgeConnected = false
    const off = api!.onStatus((status) => {
      if (disposed) return
      setPendingRequest(status.pendingRequest ?? null)
      bridgeConnected = !status.supported || !status.enabled || status.connected
      if (
        status.supported &&
        status.enabled &&
        status.state === "disconnected"
      ) {
        void connect({ fromStatus: true })
      }
    })
    const onOnline = () => void connect()
    window.addEventListener("online", onOnline)

    void connect()
    const timer = setInterval(() => {
      if (!bridgeConnected) void connect()
    }, 30_000)

    return () => {
      disposed = true
      clearInterval(timer)
      window.removeEventListener("online", onOnline)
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
