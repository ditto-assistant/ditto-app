import {
  AccountSettings,
  AgentsSettings,
  ArchivedSettings,
  Bell,
  BrainCircuit,
  CalendarClock,
  CompaniesSettings,
  ConnectionsSettings,
  DangerZoneSettings,
  DeveloperSettings,
  DevSettings,
  DittoCodeSettings,
  ExportBackupSettings,
  HardDrive,
  ImportSettings,
  Info,
  InterfaceSettings,
  Keyboard,
  LayoutGrid,
  Lock,
  McpSettings,
  Megaphone,
  Models,
  Rocket,
  UsageSettings,
  UserPlus,
  Users,
  VoiceSettings,
} from "@/components/v2/V2AppIcons"
import { SETTINGS_TAB_FEATURE_FLAGS } from "@/lib/settingsFeatureFlags"
import { JSX } from "solid-js"
import { msg } from "@/i18n"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { isDevSettingsTabVisible } from "@/lib/apiBase"
import {
  NAVIGATION_SPACE_TABS,
  type NavigationSpace,
} from "@/lib/navigationSpaces"

// Shared searchable registry. Each primary destination selects its own pages
// with visibleNavigationSpaceItems; QuickSearch may search the complete registry.
export const SETTINGS_SECTION_ORDER = [
  "Account",
  "Preferences",
  "Agents & AI",
  "Connections",
  "Data & Privacy",
  "Advanced",
  "Support",
] as const

export type SettingsSection = (typeof SETTINGS_SECTION_ORDER)[number]

export interface SettingsNavItem {
  id: SettingsSurfaceTab
  label: string
  pageTitle?: string
  icon: JSX.Element
  /** Presentational grouping for the sidebar nav (see SettingsSection). */
  section?: SettingsSection
  customClass?: "danger"
  /**
   * Extra search terms users might type when looking for this tab in
   * Quick Search (⌘K). The label and id are already searchable — aliases
   * cover synonyms and common alternative names.
   */
  aliases?: string[]
}

export const settingsNavItems = (): SettingsNavItem[] => [
  {
    id: "general",
    label: msg("Profile"),
    pageTitle: msg("Profile"),
    icon: <AccountSettings size={16} />,
    section: "Account",
    aliases: ["profile", "user", "email", "password", "name"],
  },
  {
    id: "preferences",
    label: msg("Appearance"),
    pageTitle: msg("Appearance"),
    icon: <InterfaceSettings size={16} />,
    section: "Preferences",
    aliases: [
      "preferences",
      "personalize",
      "personalization",
      "customize",
      "appearance",
      "theme",
      "dark mode",
      "light mode",
      "font",
      "fonts",
      "colors",
      "palette",
      "density",
      "ui",
      "look",
    ],
  },
  {
    id: "instructions",
    label: msg("Instructions"),
    pageTitle: msg("Instructions"),
    icon: <BrainCircuit size={16} />,
    section: "Agents & AI",
    aliases: [
      "custom instructions",
      "response preferences",
      "instruction keeper",
      "personality",
      "writing style",
    ],
  },
  {
    id: "keyboard",
    label: msg("Keyboard"),
    pageTitle: msg("Keyboard Shortcuts"),
    icon: <Keyboard size={16} />,
    section: "Preferences",
    aliases: [
      "shortcuts",
      "hotkeys",
      "keybindings",
      "bindings",
      "command key",
      "control key",
    ],
  },
  {
    id: "notifications",
    label: msg("Notifications"),
    icon: <Bell size={16} />,
    section: "Preferences",
    aliases: [
      "notification",
      "alerts",
      "inbox",
      "bell",
      "badge",
      "mute",
      "unread",
      "toasts",
    ],
  },
  {
    id: "friends",
    label: msg("Friends"),
    icon: <Users size={16} />,
    section: "Account",
    aliases: ["people", "contacts", "social"],
  },
  {
    id: "groups",
    label: msg("Memory settings"),
    icon: <BrainCircuit size={16} />,
    section: "Agents & AI",
    aliases: [
      "spaces",
      "dittos",
      "groups",
      "graphs",
      "knowledge graphs",
      "memory",
      "memories",
      "workspace",
    ],
  },
  {
    id: "usage",
    label: msg("Plans & usage"),
    icon: <UsageSettings size={16} />,
    section: "Account",
    aliases: [
      "credits",
      "tokens",
      "billing",
      "subscription",
      "plan",
      "byok",
      "provider key",
      "markup",
    ],
  },
  {
    id: "referrals",
    label: msg("Referrals"),
    pageTitle: msg("Referrals"),
    icon: <UserPlus size={16} />,
    section: "Account",
    aliases: [
      "referral",
      "refer a friend",
      "invite",
      "invite friends",
      "invite link",
      "share ditto",
      "earn credits",
      "free credits",
    ],
  },
  {
    id: "feedback",
    label: msg("Feedback"),
    icon: <Megaphone size={16} />,
    section: "Support",
    aliases: [
      "feedback",
      "bug report",
      "feature request",
      "ticket",
      "tickets",
      "support",
      "report a bug",
    ],
  },
  {
    // Every integration lives here: chat apps, GitHub, Google Workspace. The
    // separate "Connections" tab folded into this one, so its aliases have to
    // keep resolving or search stops finding Slack/Telegram/etc.
    id: "apps",
    label: msg("Apps & services"),
    icon: <LayoutGrid size={16} />,
    section: "Connections",
    aliases: [
      "applications",
      "extensions",
      "integrations",
      "connections",
      "connect",
      "chat apps",
      "telegram",
      "whatsapp",
      "slack",
      "discord",
      "signal",
      "messenger",
      "github",
      "google",
      "workspace",
      "gmail",
    ],
  },
  {
    id: "agents",
    label: msg("Agent integrations"),
    icon: <AgentsSettings size={16} />,
    section: "Agents & AI",
    aliases: ["agents", "bots", "assistants", "integrations"],
  },
  {
    id: "workflows",
    label: msg("Workflows"),
    icon: <CalendarClock size={16} />,
    section: "Agents & AI",
    // Merged from the retired Automations + Recipes tabs; keep every old alias so
    // Quick Search never regresses.
    aliases: [
      "automations",
      "automation",
      "scheduled",
      "schedule",
      "cron",
      "recipes",
      "recipe",
      "flows",
      "orchestration",
      "steps",
      "pipelines",
      "multi-step",
      "jobs",
    ],
  },
  {
    id: "companies",
    label: msg("Companies"),
    pageTitle: msg("Companies"),
    icon: <CompaniesSettings size={16} />,
    section: "Account",
    aliases: ["company", "team", "organization", "org", "members", "invite"],
  },
  {
    id: "archived",
    label: msg("Archived"),
    icon: <ArchivedSettings size={16} />,
    section: "Data & Privacy",
    aliases: ["archive", "history", "old", "stored"],
  },
  {
    id: "ditto-code",
    label: msg("Ditto Code"),
    pageTitle: msg("Ditto Code"),
    icon: <DittoCodeSettings size={16} />,
    section: "Connections",
    aliases: ["code", "developer"],
  },
  {
    id: "models",
    label: msg("Models"),
    icon: <Models size={16} />,
    section: "Agents & AI",
    aliases: ["ai", "llm", "claude", "openai", "gpt", "gemini"],
  },
  {
    id: "voice",
    label: msg("Voice & audio"),
    icon: <VoiceSettings size={16} />,
    section: "Preferences",
    aliases: [
      "audio",
      "speech",
      "microphone",
      "mic",
      "tts",
      "stt",
      "live",
      "realtime",
      "gemini",
    ],
  },
  {
    id: "storage",
    label: msg("Private storage"),
    pageTitle: msg("Private Storage"),
    icon: <HardDrive size={16} />,
    section: "Connections",
    aliases: [
      "hippius",
      "bucket",
      "s3",
      "private storage",
      "data storage",
      "byo storage",
      "uploads",
      "files",
    ],
  },
  {
    id: "teleport",
    label: msg("Teleport"),
    pageTitle: msg("Teleport"),
    icon: <Rocket size={16} />,
    section: "Connections",
    aliases: [
      "teleport",
      "capsule",
      "offload",
      "cloud session",
      "ditto code",
      "backup my repo",
      "move my project",
    ],
  },
  {
    id: "mcp",
    label: msg("MCP servers & tools"),
    pageTitle: msg("MCP servers & tools"),
    icon: <McpSettings size={16} />,
    section: "Connections",
    aliases: ["mcp", "api keys", "agent tools", "tools", "connections"],
  },
  {
    id: "secrets",
    label: msg("Secrets"),
    pageTitle: msg("Secrets"),
    icon: <Lock size={16} />,
    section: "Connections",
    aliases: [
      "secrets",
      "vault",
      "api key",
      "api keys",
      "token",
      "tokens",
      "credentials",
      "password",
      "passwords",
      "passphrase",
      "logins",
      "env",
      "environment variables",
    ],
  },
  {
    id: "endpoints",
    label: msg("Model routing"),
    pageTitle: msg("Model routing"),
    icon: <ConnectionsSettings size={16} />,
    section: "Agents & AI",
    aliases: [
      "router",
      "ditto router",
      "endpoints",
      "inference",
      "inference endpoints",
      "api endpoints",
      "cost savings",
      "savings",
    ],
  },
  {
    id: "developer",
    label: msg("App development"),
    pageTitle: msg("App development"),
    icon: <DeveloperSettings size={16} />,
    section: "Advanced",
    aliases: ["api keys", "apps", "publish", "developer"],
  },
  {
    id: "import",
    label: msg("Import"),
    icon: <ImportSettings size={16} />,
    section: "Data & Privacy",
    aliases: ["upload"],
  },
  {
    id: "passport",
    label: msg("Export & backup"),
    pageTitle: msg("Export & backup"),
    icon: <ExportBackupSettings size={16} />,
    section: "Data & Privacy",
    aliases: ["passport", "export", "backup"],
  },
  ...(isDevSettingsTabVisible()
    ? [
        {
          id: "dev" as const,
          label: msg("Dev"),
          icon: <DevSettings size={16} />,
          section: "Advanced" as const,
          aliases: ["development", "debug", "api base", "staging"],
        },
      ]
    : []),
  {
    id: "about",
    label: msg("About"),
    pageTitle: msg("About Ditto"),
    icon: <Info size={16} />,
    section: "Support",
    aliases: ["version", "info", "credits", "build"],
  },
  {
    id: "danger",
    label: msg("Privacy & account"),
    icon: <DangerZoneSettings size={16} />,
    section: "Data & Privacy",
    aliases: ["delete account"],
  },
]

/**
 * `featureOn` is REQUIRED, and deliberately so.
 *
 * There used to be a default that read a passed-in query result's `.data`. Any
 * such default is a trap: the read has to be untracked to avoid registering the
 * app-root Suspense owner and remounting the shell (#2628), and once untracked
 * its only dependency is whatever else the caller happens to track — so the nav
 * could go permanently stale while type-checking cleanly. Making the predicate
 * required moves that decision to the caller, where the reactive source is
 * known.
 *
 * Both production callers pass a cache-backed predicate: `Settings.tsx` and
 * `V2SidebarContext.tsx` each read `getQueryData` at the uid-scoped key, which
 * never touches the query resource and so cannot suspend.
 */
export const visibleSettingsNavItems = (
  featureOn: (flag: string) => boolean
): SettingsNavItem[] =>
  settingsNavItems().filter((item) => {
    // Memory settings owns everyday memory sharing. Dedicated graph tooling is
    // gated inside that page so a disabled developer feature never strands the
    // Privacy → Manage sharing shortcut.
    if (item.id === "groups") return true
    const flags = SETTINGS_TAB_FEATURE_FLAGS[item.id]
    return !flags || flags.some(featureOn)
  })

/** One ordered contextual nav per primary space, preserving every feature gate. */
export const visibleNavigationSpaceItems = (
  space: NavigationSpace,
  featureOn: (flag: string) => boolean
): SettingsNavItem[] => {
  const visible = visibleSettingsNavItems(featureOn)
  return NAVIGATION_SPACE_TABS[space].flatMap((id) => {
    const item = visible.find((candidate) => candidate.id === id)
    return item ? [item] : []
  })
}

/** A Settings shortcut to the single Apps & services page in Connections. */
export const visiblePersonalSettingsItems = (
  featureOn: (flag: string) => boolean
): SettingsNavItem[] => {
  const settings = visibleNavigationSpaceItems("settings", featureOn)
  const apps = visibleNavigationSpaceItems("connections", featureOn).find(
    (item) => item.id === "apps"
  )
  return apps
    ? [
        ...settings,
        { ...apps, label: msg("Chat connections"), section: "Connections" },
      ]
    : settings
}

/**
 * Display label for a nav section heading. The `SettingsSection` union values
 * double as ids, so the heading needs its own msg()-marked string rather than
 * rendering the raw union value. Callers translate with `t()`.
 */
export const settingsSectionLabel = (section: SettingsSection): string => {
  switch (section) {
    case "Account":
      return msg("Account")
    case "Preferences":
      return msg("Preferences")
    case "Agents & AI":
      return msg("Agents & AI")
    case "Connections":
      return msg("Connections")
    case "Data & Privacy":
      return msg("Data & Privacy")
    case "Advanced":
      return msg("Advanced")
    case "Support":
      return msg("Support")
  }
}

export const settingsNavTitleForTab = (tab: SettingsSurfaceTab): string => {
  const item = settingsNavItems().find((navItem) => navItem.id === tab)
  return item?.pageTitle ?? item?.label ?? msg("Account Controls")
}
