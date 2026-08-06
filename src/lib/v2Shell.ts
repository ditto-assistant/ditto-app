import { type MainSurface, settingsReturnSurface } from "@/hooks/useHomeScreen"
import type { PrimarySurfaceDestination } from "@/hooks/useSurfaceCoordinator"
import { isNativePlatform } from "@/lib/platform"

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

export const APP_SHELL_STORAGE_KEY = "ditto.appShell"

/**
 * The V2 shell is the default in local development, the simulator, and native
 * iOS/Android builds. Hosted production builds remain opt-in while parity work
 * is in progress. `?shell=legacy` is the explicit escape hatch; `?shell=v2`
 * lets a production-mode web build (a PR preview, or a local production build)
 * render the new shell without changing deployment configuration.
 *
 * The choice is remembered because the app does not preserve query strings
 * across its own navigations — the signed-out redirect to `/login` drops them,
 * so a reviewer who opens `…/?shell=v2` and then signs in would otherwise land
 * back in the legacy shell with no indication why.
 */
export function resolveAppShellVariant(
  href: string,
  v2ByDefault: boolean,
  stored?: AppShellVariant | null
): AppShellVariant {
  const requested = new URL(href).searchParams.get("shell")
  if (requested === "legacy") return "legacy"
  if (requested === "v2") return "v2"
  // A runtime that ships V2 by default must not be silently downgraded by a
  // legacy choice remembered from an earlier QA session. The explicit URL
  // escape hatch above still allows intentional legacy testing.
  if (v2ByDefault) return "v2"
  if (stored === "legacy" || stored === "v2") return stored
  return "legacy"
}

function readStoredAppShell(): AppShellVariant | null {
  if (typeof window === "undefined") return null
  try {
    const value = window.localStorage.getItem(APP_SHELL_STORAGE_KEY)
    return value === "v2" || value === "legacy" ? value : null
  } catch {
    return null
  }
}

// Persist only an explicit `?shell=` choice, so the default for everyone else
// stays whatever the build decides rather than whatever they last happened to
// render.
function persistRequestedAppShell(href: string): void {
  if (typeof window === "undefined") return
  const requested = new URL(href).searchParams.get("shell")
  if (requested !== "v2" && requested !== "legacy") return
  try {
    window.localStorage.setItem(APP_SHELL_STORAGE_KEY, requested)
  } catch {
    // A blocked/full localStorage only costs the reviewer the sticky choice.
  }
}

/**
 * The single resolver for "which shell is this session in". LayoutSelector and
 * every `isV2AppShell()` caller must agree, or the shell gate and the surfaces
 * inside it disagree about which chrome is mounted.
 */
export function currentAppShellVariant(): AppShellVariant {
  const href =
    typeof window === "undefined" ? "http://localhost/" : window.location.href
  persistRequestedAppShell(href)
  return resolveAppShellVariant(
    href,
    import.meta.env.DEV ||
      !!import.meta.env.VITE_SIMULATOR ||
      isNativePlatform(),
    readStoredAppShell()
  )
}

export function isV2AppShell(): boolean {
  return currentAppShellVariant() === "v2"
}
