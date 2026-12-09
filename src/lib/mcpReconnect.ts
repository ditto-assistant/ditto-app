import { createSignal } from "solid-js"
import { onNotificationScopeReset } from "@/components/notifications/notificationList"
import { requestSettings } from "@/hooks/useHomeScreen"
import {
  openSignInPopup,
  type OpenSignInPopupOptions,
} from "@/lib/oauthNavigation"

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

const MCP_PATHS = new Set([
  "/settings/mcp",
  "/connections/mcp",
  "/customize/mcp",
])

export function mcpReconnectServerId(href: string): string | undefined {
  try {
    const target = new URL(href, window.location.href)
    // The backend writes /connections/mcp; MCP is a Settings page now
    // (DITTO-2472), so its own URL and the /customize alias count too.
    if (
      target.origin !== window.location.origin ||
      !MCP_PATHS.has(target.pathname)
    )
      return undefined
    return target.searchParams.get("reconnect")?.trim() || undefined
  } catch {
    return undefined
  }
}

/** Called synchronously from the notification click, before navigation. */
export function openMCPReconnect(
  href: string,
  options?: OpenSignInPopupOptions
): boolean {
  const serverId = mcpReconnectServerId(href)
  if (!serverId) return false
  clearMCPReconnect()
  currentRequest = {
    serverId,
    popup: openSignInPopup("width=600,height=720", options),
  }
  setPendingReconnect(currentRequest)
  // Do not strand a blank window if settings cannot finish loading.
  timeout = setTimeout(() => clearMCPReconnect(), 30_000)
  requestSettings("mcp")
  return true
}
