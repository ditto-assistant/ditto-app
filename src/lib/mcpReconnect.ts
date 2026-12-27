import { createSignal } from "solid-js"
import { onNotificationScopeReset } from "@/components/notifications/notificationList"
import { mainSurface, requestSettings } from "@/hooks/useHomeScreen"
import { settingsHeld } from "@/lib/settingsHold"
import { afterPendingSurfaceLeave } from "@/lib/surfaceLeaveGuard"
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

/**
 * Called synchronously from the notification click, before navigation.
 *
 * An editor with unsaved changes may hold that navigation back. Staying in it
 * (or going somewhere else instead) closes the window at once, and `onLeave`
 * runs only when Settings really opens, so the notice can stay unread.
 */
export function openMCPReconnect(
  href: string,
  options?: OpenSignInPopupOptions,
  onLeave?: () => void
): boolean {
  const serverId = mcpReconnectServerId(href)
  if (!serverId) return false
  clearMCPReconnect()
  // Setup keeps Settings shut: asking says why, and there is nothing to open a
  // window for yet.
  if (settingsHeld() && mainSurface() !== "settings") {
    requestSettings("mcp")
    return true
  }
  const request: ReconnectRequest = {
    serverId,
    popup: openSignInPopup("width=600,height=720", options),
  }
  currentRequest = request
  setPendingReconnect(request)
  const opened = () => {
    // Do not strand a blank window if settings cannot finish loading.
    if (currentRequest === request)
      timeout = setTimeout(() => clearMCPReconnect(), 30_000)
    onLeave?.()
  }
  const dropped = () => {
    if (currentRequest === request) clearMCPReconnect()
  }
  requestSettings("mcp")
  if (!afterPendingSurfaceLeave(opened, dropped, dropped)) opened()
  return true
}
