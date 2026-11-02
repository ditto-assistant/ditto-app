import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"

/** Configuration pages share a renderer, but each belongs to one destination. */
export type NavigationSpace = "settings" | "ai" | "connections"

export const NAVIGATION_SPACE_TABS = {
  settings: [
    "general",
    "preferences",
    "keyboard",
    "voice",
    "notifications",
    "usage",
    "referrals",
    "import",
    "passport",
    // Where your data and credentials live (DITTO-2126); /connections/secrets
    // and /connections/storage open them here.
    "secrets",
    "storage",
    "danger",
    "consoles",
    "dev",
    "feedback",
    "about",
  ],
  // Ditto Code is how Ditto behaves when it codes, so it sits in the Ditto
  // group, with Teleport as a section of its page (DITTO-2124).
  ai: ["instructions", "groups", "models", "workflows", "ditto-code", "agents"],
  connections: ["apps", "mcp"],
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

/**
 * `ai` and `connections` are the two halves of Customize (its Ditto and
 * Connections groups), so both are titled Customize (DITTO-2122). Callers
 * translate the source string with `t()`; this module stays free of i18n so
 * the capability manifest build can import it.
 */
export function navigationSpaceTitle(space: NavigationSpace): string {
  return space === "settings" ? "Settings" : "Customize"
}

/** Canonical links shared by navigation and the generated capability catalog. */
export function navigationPathForTab(tab: SettingsSurfaceTab): string {
  if (tab === "friends") return "/friends"
  if (tab === "archived") return "/chat/archive"
  return `/${getSettingsTabSpace(tab)}/${tab}`
}
