import {
  AccountSettings,
  AgentsSettings,
  ArchivedSettings,
  Bell,
  BrainCircuit,
  CalendarClock,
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
  Plug,
  ReceiptSettings,
  UsageSettings,
  UserPlus,
  Users,
  VoiceSettings,
} from "@/components/shell/AppIcons"
import { SETTINGS_TAB_FEATURE_FLAGS } from "@/lib/settingsFeatureFlags"

import { msg } from "@/i18n"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { isDevSettingsTabVisible } from "@/lib/apiBase"
import { SETTINGS_TABS } from "@/lib/navigationSpaces"
import type { JSX } from "@solidjs/web"

// Shared searchable registry. Settings selects its pages with
// visibleSettingsTabItems; QuickSearch may search the complete registry.
export const SETTINGS_SECTION_ORDER = [
  "Account",
  "Preferences",
  // What Ditto says and does, then what it can reach. These were Customize,
  // a separate destination, until DITTO-2472 made them Settings headings.
  "Ditto",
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
    label: msg("Instructions & style"),
    pageTitle: msg("Instructions & style"),
    icon: <BrainCircuit size={16} />,
    section: "Ditto",
    aliases: [
      "custom instructions",
      "response preferences",
      "instruction keeper",
      "personality",
      "writing style",
      "instructions",
      "style",
      "tone",
      "response length",
      "headers",
      "lists",
      "emoji",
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
    label: msg("Spaces & sharing"),
    icon: <BrainCircuit size={16} />,
    section: "Ditto",
    aliases: [
      "memory settings",
      "sharing",
      "personal space",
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
    aliases: ["credits", "tokens", "billing", "subscription", "plan", "markup"],
  },
  {
    id: "receipts",
    label: msg("Receipts"),
    pageTitle: msg("Receipts"),
    icon: <ReceiptSettings size={16} />,
    section: "Account",
    aliases: [
      "receipts",
      "spend",
      "charges",
      "usage history",
      "transactions",
      "billing history",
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
    label: msg("Connectors"),
    icon: <LayoutGrid size={16} />,
    section: "Connections",
    aliases: [
      "Apps & services",
      "connectors",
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
    section: "Ditto",
    aliases: ["agents", "bots", "assistants", "integrations"],
  },
  {
    id: "workflows",
    label: msg("Workflows"),
    icon: <CalendarClock size={16} />,
    section: "Ditto",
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
    section: "Ditto",
    // Teleport is a section of this page now (DITTO-2124); keep its terms.
    aliases: [
      "code",
      "developer",
      "teleport",
      "capsule",
      "offload",
      "cloud session",
      "backup my repo",
      "move my project",
    ],
  },
  {
    id: "models",
    label: msg("Models"),
    icon: <Models size={16} />,
    section: "Ditto",
    aliases: [
      "ai",
      "llm",
      "claude",
      "openai",
      "gpt",
      "gemini",
      // Provider keys live on Models (DITTO-2127).
      "byok",
      "provider key",
      "provider keys",
      "api keys",
      "own key",
    ],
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
    section: "Data & Privacy",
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
    // Connecting Ditto INTO ChatGPT, Claude, Cursor and the rest (DITTO-2524).
    // It comes before the third-party servers page: it is the one more people
    // come for, and someone scanning for "MCP" found that one first and took
    // it for this (DITTO-2651).
    id: "ditto-mcp",
    label: msg("Use Ditto in other apps"),
    pageTitle: msg("Use Ditto in other apps"),
    icon: <Plug size={16} />,
    section: "Connections",
    aliases: [
      "mcp",
      "ditto mcp",
      "mcp server",
      "ditto mcp server",
      "mcp url",
      "mcp keys",
      "mcp api keys",
      "api keys",
      "chatgpt",
      "claude",
      "claude code",
      "claude desktop",
      "codex",
      "cursor",
      "grok",
      "opencode",
      "antigravity",
      "connect chatgpt",
      "connect claude",
      "connect cursor",
      "connect ditto",
      "connections",
    ],
  },
  {
    // Third-party MCP servers Ditto connects to and uses as tools. The label
    // says whose servers they are, so it does not read as Ditto's own MCP
    // server (DITTO-2651).
    id: "mcp",
    label: msg("Third-party MCP servers"),
    pageTitle: msg("Third-party MCP servers"),
    icon: <McpSettings size={16} />,
    section: "Connections",
    aliases: [
      "mcp",
      "mcp servers",
      "third party mcp",
      "add server",
      "custom server",
      "agent tools",
      "tools",
      "tool permissions",
      "oauth",
    ],
  },
  {
    id: "secrets",
    label: msg("Secrets"),
    pageTitle: msg("Secrets"),
    icon: <Lock size={16} />,
    section: "Data & Privacy",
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
    // Organization administration and developer tooling live in the consoles
    // (admin.heyditto.ai, developer.heyditto.ai). This page only links out;
    // the aliases keep Quick Search finding what used to live here.
    id: "consoles",
    label: msg("Admin & developer"),
    pageTitle: msg("Admin & developer consoles"),
    icon: <DeveloperSettings size={16} />,
    section: "Advanced",
    aliases: [
      "console",
      "consoles",
      "admin",
      "admin console",
      "developer",
      "developer console",
      "company",
      "companies",
      "team",
      "organization",
      "org",
      "members",
      "invite",
      "app development",
      "apps",
      "publish",
      "api keys",
      "admin keys",
      "router",
      "ditto router",
      "model routing",
      "endpoints",
      "inference",
      "inference endpoints",
      "api endpoints",
      "cost savings",
      "savings",
    ],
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
 * `SidebarContext.tsx` each read `getQueryData` at the uid-scoped key, which
 * never touches the query resource and so cannot suspend.
 */
export const visibleSettingsNavItems = (
  featureOn: (flag: string) => boolean
): SettingsNavItem[] =>
  settingsNavItems().filter((item) => {
    // Spaces & sharing owns everyday memory sharing. Dedicated graph tooling is
    // gated inside that page so a disabled developer feature never strands the
    // Privacy → Manage sharing shortcut.
    if (item.id === "groups") return true
    const flags = SETTINGS_TAB_FEATURE_FLAGS[item.id]
    return !flags || flags.some(featureOn)
  })

/** Every Settings page, in order, preserving every feature gate. */
export const visibleSettingsTabItems = (
  featureOn: (flag: string) => boolean
): SettingsNavItem[] => {
  const visible = visibleSettingsNavItems(featureOn)
  return SETTINGS_TABS.flatMap((id) => {
    const item = visible.find((candidate) => candidate.id === id)
    return item ? [item] : []
  })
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
    case "Ditto":
      return msg("Ditto")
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
