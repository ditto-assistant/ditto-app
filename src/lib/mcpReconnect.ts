import { createSignal } from "solid-js"
import { onNotificationScopeReset } from "@/components/notifications/notificationList"
import { requestConnections } from "@/hooks/useHomeScreen"

interface ReconnectRequest {
  serverId: string
  popup: Window | null
}

const [pendingReconnect, setPendingReconnect] =
  createSignal<ReconnectRequest | null>(null)
export { pendingReconnect }
let currentRequest: ReconnectRequest | null = null
let timeout: ReturnType<typeof setTimeout> | undefined

export function clearMCPReconnect(closePopup = true): void {
  clearTimeout(timeout)
  timeout = undefined
  if (closePopup) currentRequest?.popup?.close()
  currentRequest = null
  setPendingReconnect(null)
}

onNotificationScopeReset(() => clearMCPReconnect())

export function mcpReconnectServerId(href: string): string | undefined {
  try {
    const target = new URL(href, window.location.href)
    if (
      target.origin !== window.location.origin ||
      target.pathname !== "/connections/mcp"
    )
      return undefined
    return target.searchParams.get("reconnect")?.trim() || undefined
  } catch {
    return undefined
  }
}

/** Called synchronously from the notification click, before navigation. */
export function openMCPReconnect(href: string): boolean {
  const serverId = mcpReconnectServerId(href)
  if (!serverId) return false
  clearMCPReconnect()
  currentRequest = {
    serverId,
    popup: window.open("about:blank", "_blank", "width=600,height=720"),
  }
  setPendingReconnect(currentRequest)
  // Do not strand a blank window if settings cannot finish loading.
  timeout = setTimeout(() => clearMCPReconnect(), 30_000)
  requestConnections("mcp")
  return true
}
