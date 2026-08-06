import { type MainSurface, settingsReturnSurface } from "@/hooks/useHomeScreen"
import type { PrimarySurfaceDestination } from "@/hooks/useSurfaceCoordinator"

export type V2PrimaryDestination = PrimarySurfaceDestination

export interface V2DestinationDefinition {
  id: V2PrimaryDestination
  label: string
  path: "/" | "/friends" | "/files" | "/search"
}

// Product-language invariant: the primary destination is Files. "Storage" is
// reserved for provider, connection, quota, and Settings terminology.
export const V2_DOCK_DESTINATIONS: readonly V2DestinationDefinition[] = [
  { id: "chats", label: "Chats", path: "/" },
  { id: "files", label: "Files", path: "/files" },
  { id: "friends", label: "Friends", path: "/friends" },
]

export const V2_SEARCH_DESTINATION: V2DestinationDefinition = {
  id: "search",
  label: "Search",
  path: "/search",
}

export const V2_PRIMARY_DESTINATIONS: readonly V2DestinationDefinition[] = [
  ...V2_DOCK_DESTINATIONS,
  V2_SEARCH_DESTINATION,
]

export function v2DestinationForSurface(
  surface: MainSurface
): V2PrimaryDestination | null {
  switch (surface) {
    case "new-chat":
    case "chat":
      return "chats"
    case "friends":
      return "friends"
    case "files":
    case "memories":
      return "files"
    case "search":
      return "search"
    case "settings":
      return v2DestinationForSurface(settingsReturnSurface()) ?? "chats"
    default:
      return null
  }
}

export function shouldShowV2Dock(_surface: MainSurface): boolean {
  return true
}

/**
 * The command composer is part of the persistent V2 shell. Ditto remains
 * available without making the user leave the current primary surface.
 */
export function shouldShowV2Composer(_surface: MainSurface): boolean {
  return true
}

export type AppShellVariant = "legacy" | "v2"

/**
 * The V2 shell is local-only while parity work is in progress. `?shell=legacy`
 * is the explicit escape hatch; `?shell=v2` lets a production-mode local build
 * render the new shell without changing deployment configuration.
 */
export function resolveAppShellVariant(
  href: string,
  localV2Default: boolean
): AppShellVariant {
  const requested = new URL(href).searchParams.get("shell")
  if (requested === "legacy") return "legacy"
  if (requested === "v2") return "v2"
  return localV2Default ? "v2" : "legacy"
}

export function isV2AppShell(): boolean {
  const href =
    typeof window === "undefined" ? "http://localhost/" : window.location.href
  return (
    resolveAppShellVariant(
      href,
      import.meta.env.DEV || !!import.meta.env.VITE_SIMULATOR
    ) === "v2"
  )
}
