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
  MemorySettings,
  Models,
  UsageSettings,
  Users,
  VoiceSettings,
} from "@/components/v2/V2AppIcons"
import { V2Glyph } from "@/components/v2/V2Brand"
import { JSX } from "solid-js"
import { msg } from "@/i18n"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { isDevSettingsTabVisible } from "@/lib/apiBase"

// Presentational grouping for the settings nav. Purely cosmetic — it does NOT
// change tab ids/routes, so deep links keep working. Consumers that want a flat
// list (Settings.tsx, QuickSearch) ignore `section` entirely.
export type SettingsSection =
  | "Account"
  | "Organizations"
  | "Billing"
  | "Tasks"
  | "Connections"
  | "Software Update"
  | "Danger Zone"

// Section render order for the grouped sidebar nav.
export const SETTINGS_SECTION_ORDER: SettingsSection[] = [
  "Account",
  "Organizations",
  "Billing",
  "Tasks",
  "Connections",
  "Software Update",
  "Danger Zone",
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
    label: msg("Interface"),
    pageTitle: msg("Interface"),
    icon: <InterfaceSettings size={16} />,
    section: "Account",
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
    label: "Keyboard",
    pageTitle: "Keyboard Shortcuts",
    icon: <Keyboard size={16} />,
    section: "Account",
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
    section: "Account",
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
    section: "Organizations",
    aliases: ["groups", "graphs", "knowledge graphs", "workspace"],
  },
  {
    id: "usage",
    label: msg("Usage"),
    icon: <UsageSettings size={16} />,
    section: "Billing",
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
    section: "Organizations",
    aliases: ["bots", "assistants"],
  },
  {
    id: "workflows",
    label: msg("Workflows"),
    icon: <CalendarClock size={16} />,
    section: "Tasks",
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
    section: "Tasks",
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
    id: "archived",
    label: msg("Archived"),
    icon: <ArchivedSettings size={16} />,
    section: "Organizations",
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
    section: "Account",
    aliases: ["ai", "llm", "claude", "openai", "gpt", "gemini"],
  },
  {
    id: "memory",
    label: msg("Memory"),
    icon: <MemorySettings size={16} />,
    section: "Organizations",
    aliases: ["memories", "remember", "recall", "context"],
  },
  {
    id: "voice",
    label: msg("Voice"),
    icon: <VoiceSettings size={16} />,
    section: "Account",
    aliases: ["audio", "speech", "microphone", "mic", "tts", "stt"],
  },
  {
    id: "storage",
    label: msg("Storage"),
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
    id: "mcp",
    label: msg("MCP"),
    pageTitle: msg("MCP"),
    icon: <McpSettings size={16} />,
    section: "Connections",
    aliases: ["mcp", "api keys", "tools", "connections"],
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
    id: "developer",
    label: msg("Developer"),
    pageTitle: msg("Developer"),
    icon: <DeveloperSettings size={16} />,
    section: "Connections",
    aliases: ["api keys", "apps", "publish", "developer"],
  },
  {
    id: "companies",
    label: msg("Companies"),
    pageTitle: msg("Companies"),
    icon: <CompaniesSettings size={16} />,
    section: "Organizations",
    aliases: ["company", "team", "organization", "org", "members", "invite"],
  },
  {
    id: "import",
    label: msg("Import"),
    icon: <ImportSettings size={16} />,
    section: "Connections",
    aliases: ["upload"],
  },
  {
    id: "passport",
    label: msg("Export & Backup"),
    pageTitle: msg("Passport"),
    icon: <ExportBackupSettings size={16} />,
    section: "Connections",
    aliases: ["passport", "export", "backup"],
  },
  ...(isDevSettingsTabVisible()
    ? [
        {
          id: "dev" as const,
          label: msg("Dev"),
          icon: <DevSettings size={16} />,
          section: "Software Update" as const,
          aliases: ["development", "debug", "api base", "staging"],
        },
      ]
    : []),
  {
    id: "about",
    label: msg("About"),
    pageTitle: msg("About Ditto"),
    icon: <Info size={16} />,
    section: "Software Update",
    aliases: ["version", "info", "credits", "build"],
  },
  {
    id: "danger",
    label: msg("Danger Zone"),
    icon: <DangerZoneSettings size={16} />,
    section: "Danger Zone",
    customClass: "danger",
    aliases: ["delete account"],
  },
]

export const settingsNavTitleForTab = (tab: SettingsSurfaceTab): string => {
  const item = settingsNavItems().find((navItem) => navItem.id === tab)
  return item?.pageTitle ?? item?.label ?? msg("Account Controls")
}
