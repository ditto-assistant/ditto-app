import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"

/** Configuration pages share a renderer, but each belongs to one destination. */
export type NavigationSpace = "settings" | "ai" | "connections"

export const NAVIGATION_SPACE_TABS = {
  settings: [
    "general",
    "companies",
    "preferences",
    "keyboard",
    "voice",
    "notifications",
    "usage",
    "referrals",
    "import",
    "passport",
    "danger",
    "code-mode",
    "developer",
    "dev",
    "feedback",
    "about",
  ],
  ai: ["agents", "groups", "workflows", "models", "endpoints"],
  connections: ["apps", "mcp", "ditto-code", "teleport", "storage", "secrets"],
} as const satisfies Record<NavigationSpace, readonly SettingsSurfaceTab[]>

export function isNavigationSpace(value: string): value is NavigationSpace {
  return value === "settings" || value === "ai" || value === "connections"
}

export function getSettingsTabSpace(tab: SettingsSurfaceTab): NavigationSpace {
  if ((NAVIGATION_SPACE_TABS.ai as readonly string[]).includes(tab)) return "ai"
  if ((NAVIGATION_SPACE_TABS.connections as readonly string[]).includes(tab)) {
    return "connections"
  }
  return "settings"
}

export function isNavigationSpaceTab(
  tab: SettingsSurfaceTab,
  space: NavigationSpace
): boolean {
  return (NAVIGATION_SPACE_TABS[space] as readonly string[]).includes(tab)
}

export function getNavigationSpaceDefaultTab(
  space: NavigationSpace
): SettingsSurfaceTab {
  return NAVIGATION_SPACE_TABS[space][0]
}

export function navigationSpaceTitle(space: NavigationSpace): string {
  return space === "ai"
    ? "Agents & AI"
    : space === "connections"
      ? "Connections"
      : "Settings"
}

/** Canonical links shared by navigation and the generated capability catalog. */
export function navigationPathForTab(tab: SettingsSurfaceTab): string {
  if (tab === "friends") return "/friends"
  if (tab === "archived") return "/chat/archive"
  return `/${getSettingsTabSpace(tab)}/${tab === "endpoints" ? "router" : tab}`
}
