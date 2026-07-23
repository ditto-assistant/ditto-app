import type { MainSurface } from "@/hooks/useHomeScreen"
import type { PrimarySurfaceDestination } from "@/hooks/useSurfaceCoordinator"

export type V2PrimaryDestination = PrimarySurfaceDestination

export interface V2DestinationDefinition {
  id: V2PrimaryDestination
  label: string
  path: "/" | "/friends" | "/files" | "/search"
}

export const V2_DOCK_DESTINATIONS: readonly V2DestinationDefinition[] = [
  { id: "chats", label: "Chats", path: "/" },
  { id: "files", label: "Storage", path: "/files" },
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
    default:
      return null
  }
}

export function shouldShowV2Dock(surface: MainSurface): boolean {
  return surface !== "settings"
}

export function shouldShowV2MobileCreate(surface: MainSurface): boolean {
  return (
    surface !== "new-chat" &&
    surface !== "chat" &&
    surface !== "settings" &&
    surface !== "search"
  )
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
