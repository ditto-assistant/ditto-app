import {
  AccountSettings,
  AgentsSettings,
  ArchivedSettings,
  Bell,
  CalendarClock,
  Code2,
  CompaniesSettings,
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
  Server,
  UsageSettings,
  Users,
  VoiceSettings,
} from "@/components/v2/V2AppIcons"
import {
  FLAG_APPS,
  FLAG_CHAT_CONNECTORS,
  FLAG_COMPANIES,
  FLAG_DEDICATED_GRAPHS,
  FLAG_NOTIFICATIONS,
} from "@/api/features"
import { V2Glyph } from "@/components/v2/V2Brand"
import { JSX } from "solid-js"
import { msg } from "@/i18n"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { isDevSettingsTabVisible } from "@/lib/apiBase"

// Presentational grouping for the settings nav. Purely cosmetic — it does NOT
// change tab ids/routes, so deep links keep working. Consumers that want a flat
// list (Settings.tsx, QuickSearch) ignore `section` entirely.
export type SettingsSection =
  | "Personalization"
  | "Account"
  | "Connections"
  | "Notifications"
  | "Privacy & Data"
  | "Plans & Usage"
  | "Advanced"

// Section render order for the grouped sidebar nav.
export const SETTINGS_SECTION_ORDER: SettingsSection[] = [
  "Personalization",
  "Account",
  "Connections",
  "Notifications",
  "Privacy & Data",
  "Plans & Usage",
  "Advanced",
]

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

const SETTINGS_TAB_FEATURE_FLAGS: Partial<
  Record<SettingsSurfaceTab, readonly string[]>
> = {
  companies: [FLAG_COMPANIES],
  groups: [FLAG_DEDICATED_GRAPHS],
  apps: [FLAG_APPS, FLAG_CHAT_CONNECTORS],
  developer: [FLAG_APPS],
  endpoints: [FLAG_APPS],
  notifications: [FLAG_NOTIFICATIONS],
}

export const settingsNavItems = (): SettingsNavItem[] => [
  {
    id: "general",
    label: msg("Account"),
    pageTitle: msg("Account Controls"),
    icon: <AccountSettings size={16} />,
    section: "Account",
    aliases: ["profile", "user", "email", "password", "name"],
  },
  {
    id: "preferences",
    label: msg("Personalization"),
    pageTitle: msg("Personalization"),
    icon: <InterfaceSettings size={16} />,
    section: "Personalization",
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
    id: "keyboard",
    label: msg("Keyboard"),
    pageTitle: msg("Keyboard Shortcuts"),
    icon: <Keyboard size={16} />,
    section: "Advanced",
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
    section: "Notifications",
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
    label: msg("Dittos"),
    icon: <V2Glyph face size={16} class="v2-settings-ditto-smile" />,
    section: "Account",
    aliases: ["groups", "graphs", "knowledge graphs", "workspace"],
  },
  {
    id: "usage",
    label: msg("Usage"),
    icon: <UsageSettings size={16} />,
    section: "Plans & Usage",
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
    id: "feedback",
    label: msg("Feedback"),
    icon: <Megaphone size={16} />,
    section: "Account",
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
    label: msg("Apps"),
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
    label: msg("Agents"),
    icon: <AgentsSettings size={16} />,
    section: "Account",
    aliases: ["bots", "assistants"],
  },
  {
    id: "workflows",
    label: msg("Workflows"),
    icon: <CalendarClock size={16} />,
    section: "Advanced",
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
    id: "code-mode",
    label: msg("Code Mode"),
    pageTitle: msg("Code Mode"),
    icon: <Code2 size={16} />,
    section: "Advanced",
    aliases: [
      "script",
      "scripting",
      "javascript",
      "js",
      "code mode",
      "tools reference",
      "sandbox",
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
    section: "Account",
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
    section: "Personalization",
    aliases: ["ai", "llm", "claude", "openai", "gpt", "gemini"],
  },
  {
    id: "voice",
    label: msg("Voice"),
    icon: <VoiceSettings size={16} />,
    section: "Personalization",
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
    label: msg("Agent tools"),
    pageTitle: msg("MCP"),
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
      "forgot passphrase",
      "reset passphrase",
      "recovery code",
      "recovery kit",
      "logins",
      "env",
      "environment variables",
    ],
  },
  {
    id: "endpoints",
    label: msg("Router"),
    pageTitle: msg("Router"),
    icon: <Server size={16} />,
    section: "Connections",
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
    pageTitle: msg("Developer"),
    icon: <DeveloperSettings size={16} />,
    section: "Connections",
    aliases: ["api keys", "apps", "publish", "developer"],
  },
  {
    id: "import",
    label: msg("Import"),
    icon: <ImportSettings size={16} />,
    section: "Privacy & Data",
    aliases: ["upload"],
  },
  {
    id: "passport",
    label: msg("Export & Backup"),
    pageTitle: msg("Passport"),
    icon: <ExportBackupSettings size={16} />,
    section: "Privacy & Data",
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
    section: "Advanced",
    aliases: ["version", "info", "credits", "build"],
  },
  {
    id: "danger",
    label: msg("Danger Zone"),
    icon: <DangerZoneSettings size={16} />,
    section: "Advanced",
    customClass: "danger",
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
    const flags = SETTINGS_TAB_FEATURE_FLAGS[item.id]
    return !flags || flags.some(featureOn)
  })

/**
 * Display label for a nav section heading. The `SettingsSection` union values
 * double as ids, so the heading needs its own msg()-marked string rather than
 * rendering the raw union value. Callers translate with `t()`.
 */
export const settingsSectionLabel = (section: SettingsSection): string => {
  switch (section) {
    case "Personalization":
      return msg("Personalization")
    case "Account":
      return msg("Account")
    case "Connections":
      return msg("Connections")
    case "Notifications":
      return msg("Notifications")
    case "Privacy & Data":
      return msg("Privacy & Data")
    case "Plans & Usage":
      return msg("Plans & Usage")
    case "Advanced":
      return msg("Advanced")
  }
}

export const settingsNavTitleForTab = (tab: SettingsSurfaceTab): string => {
  const item = settingsNavItems().find((navItem) => navItem.id === tab)
  return item?.pageTitle ?? item?.label ?? msg("Account Controls")
}
