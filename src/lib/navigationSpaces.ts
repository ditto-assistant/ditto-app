import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"

/**
 * Every configuration page lives in Settings (DITTO-2472).
 *
 * Customize used to be a second destination beside Settings, with its own
 * `/ai/*` and `/connections/*` URLs and its own "previous page" memory. Two
 * places that each remembered the other is how Back looped between them and
 * never reached the chat. Its pages are now ordinary Settings tabs under the
 * Ditto and Connections headings, at `/settings/<tab>`, and the old prefixes
 * (plus `/customize`) are redirects.
 *
 * The three groups below are presentation only: the former Customize pages are
 * full-width directories (Apps, Agents, Models) rather than forms, and keep
 * that layout. They do not change where a page lives or how you leave it.
 */
export type SettingsTabLayout = "settings" | "ai" | "connections"

export const SETTINGS_TAB_LAYOUTS = {
  settings: [
    "general",
    "preferences",
    "keyboard",
    "voice",
    "notifications",
    "usage",
    "receipts",
    "referrals",
    "import",
    "passport",
    "teleport",
    // Where your data and credentials live (DITTO-2126); /connections/secrets
    // and /connections/storage open them here.
    "security",
    "approvals",
    "security-keys",
    "secrets",
    "storage",
    "danger",
    "consoles",
    "dev",
    "feedback",
    "about",
  ],
  // What Ditto says and does. Ditto Code defaults sit beside Models, local
  // desktop controls sit in On this computer, and Workflows stands on its own.
  ai: [
    "instructions",
    "skills",
    "groups",
    "models",
    "ditto-code",
    "local-computer",
    "launcher",
    "workflows",
    "email-sequences",
    "agents",
  ],
  // What Ditto can reach, then where Ditto can be reached from (DITTO-2524).
  connections: ["apps", "mcp", "ditto-mcp"],
} as const satisfies Record<SettingsTabLayout, readonly SettingsSurfaceTab[]>

/** Every Settings page, in registry order. Friends and Archive live elsewhere. */
export const SETTINGS_TABS: readonly SettingsSurfaceTab[] = [
  ...SETTINGS_TAB_LAYOUTS.settings,
  ...SETTINGS_TAB_LAYOUTS.ai,
  ...SETTINGS_TAB_LAYOUTS.connections,
]

export const DEFAULT_SETTINGS_TAB: SettingsSurfaceTab = "general"

export function isSettingsTab(tab: SettingsSurfaceTab): boolean {
  return SETTINGS_TABS.includes(tab)
}

export function settingsTabLayout(tab: SettingsSurfaceTab): SettingsTabLayout {
  if ((SETTINGS_TAB_LAYOUTS.ai as readonly string[]).includes(tab)) return "ai"
  if ((SETTINGS_TAB_LAYOUTS.connections as readonly string[]).includes(tab)) {
    return "connections"
  }
  return "settings"
}

/**
 * The URL prefixes of the retired Customize destination. A bare prefix opens
 * the page that prefix used to open first.
 */
export const LEGACY_CUSTOMIZE_PREFIXES = {
  ai: "instructions",
  customize: "instructions",
  connections: "apps",
} as const satisfies Record<string, SettingsSurfaceTab>

export type LegacyCustomizePrefix = keyof typeof LEGACY_CUSTOMIZE_PREFIXES

export function isLegacyCustomizePrefix(
  value: string
): value is LegacyCustomizePrefix {
  return Object.hasOwn(LEGACY_CUSTOMIZE_PREFIXES, value)
}

/** Canonical links shared by navigation and the generated capability catalog. */
export function navigationPathForTab(tab: SettingsSurfaceTab): string {
  if (tab === "friends") return "/friends"
  if (tab === "archived") return "/chat/archive"
  const resolved = isSettingsTab(tab) ? tab : DEFAULT_SETTINGS_TAB
  // The Account page's tab retains the legacy internal id "general" while the
  // General page opens on "preferences". Canonicalize Account to
  // /settings/account so the URL matches the displayed section (DITTO-2859).
  if (resolved === "general") return "/settings/account"
  return `/settings/${resolved}`
}
