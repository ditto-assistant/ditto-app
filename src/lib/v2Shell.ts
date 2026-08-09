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

/**
 * Only surfaces with a genuine master-detail relationship earn the full
 * desktop sidebar. Browser-style surfaces already own their directory and
 * controls in the main pane, so they use the compact global rail instead.
 */
export function shouldShowV2MasterSidebar(surface: MainSurface): boolean {
  switch (surface) {
    case "new-chat":
    case "chat":
    case "friends":
    case "settings":
      return true
    case "files":
    case "memories":
    case "search":
    case "agent-tasks":
      return false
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
 * The V2 shell is opt-in while parity work is in progress. `?shell=legacy` is
 * the explicit escape hatch; `?shell=v2` lets a production-mode build (a PR
 * preview, or a local production build) render the new shell without changing
 * deployment configuration.
 *
 * The choice is remembered because the app does not preserve query strings
 * across its own navigations — the signed-out redirect to `/login` drops them,
 * so a reviewer who opens `…/?shell=v2` and then signs in would otherwise land
 * back in the legacy shell with no indication why.
 */
export function resolveAppShellVariant(
  href: string,
  localV2Default: boolean,
  stored?: AppShellVariant | null
): AppShellVariant {
  const requested = new URL(href).searchParams.get("shell")
  if (requested === "legacy") return "legacy"
  if (requested === "v2") return "v2"
  // Local V2 development must not be silently downgraded by a legacy choice
  // remembered from an earlier review session. The explicit URL escape hatch
  // above still allows `?shell=legacy` when legacy QA is intentional.
  if (localV2Default) return "v2"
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
    import.meta.env.DEV || !!import.meta.env.VITE_SIMULATOR,
    readStoredAppShell()
  )
}

export function isV2AppShell(): boolean {
  return currentAppShellVariant() === "v2"
}
