import {
  Archive,
  Bot,
  Building2,
  CalendarClock,
  Code2,
  FlaskConical,
  Handshake,
  HardDrive,
  Import,
  Info,
  Keyboard,
  KeyRound,
  LayoutGrid,
  Luggage,
  Megaphone,
  Network,
  Palette,
  Plug,
  Rocket,
  Server,
  Skull,
  SlidersHorizontal,
  Terminal,
  UserCircle,
  Users,
  Volume2,
} from "lucide-solid"
import { JSX } from "solid-js"
import { msg } from "@/i18n"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { isDevSettingsTabVisible } from "@/lib/apiBase"

// Presentational grouping for the settings nav. Purely cosmetic — it does NOT
// change tab ids/routes, so deep links keep working. Consumers that want a flat
// list (Settings.tsx, QuickSearch) ignore `section` entirely.
export type SettingsSection =
  | "Account"
  | "Personalization"
  | "Memory & Dittos"
  | "Workflows"
  | "Integrations & Developer"
  | "Advanced"

// Section render order for the grouped sidebar nav.
export const SETTINGS_SECTION_ORDER: SettingsSection[] = [
  "Account",
  "Personalization",
  "Memory & Dittos",
  "Workflows",
  "Integrations & Developer",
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

export const settingsNavItems = (): SettingsNavItem[] => [
  {
    id: "general",
    label: msg("Account"),
    pageTitle: msg("Account Controls"),
    icon: <UserCircle size={16} />,
    section: "Account",
    aliases: ["profile", "user", "email", "password", "name"],
  },
  {
    id: "preferences",
    label: msg("Interface"),
    pageTitle: msg("Interface"),
    icon: <Palette size={16} />,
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
    label: "Keyboard",
    pageTitle: "Keyboard Shortcuts",
    icon: <Keyboard size={16} />,
    section: "Personalization",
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
    id: "friends",
    label: msg("Friends"),
    icon: <Users size={16} />,
    section: "Account",
    aliases: ["people", "contacts", "social"],
  },
  {
    id: "groups",
    label: msg("Dittos"),
    icon: <Network size={16} />,
    section: "Memory & Dittos",
    aliases: ["groups", "graphs", "knowledge graphs", "workspace"],
  },
  {
    id: "usage",
    label: msg("Usage"),
    icon: <KeyRound size={16} />,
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
    id: "apps",
    label: msg("Apps"),
    icon: <LayoutGrid size={16} />,
    section: "Integrations & Developer",
    aliases: ["applications", "extensions", "integrations"],
  },
  {
    id: "agents",
    label: msg("Agents"),
    icon: <Bot size={16} />,
    section: "Memory & Dittos",
    aliases: ["bots", "assistants"],
  },
  {
    id: "workflows",
    label: msg("Workflows"),
    icon: <CalendarClock size={16} />,
    section: "Workflows",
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
    section: "Workflows",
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
    icon: <Archive size={16} />,
    section: "Memory & Dittos",
    aliases: ["archive", "history", "old", "stored"],
  },
  {
    id: "ditto-code",
    label: msg("Ditto Code"),
    pageTitle: msg("Ditto Code"),
    icon: <Terminal size={16} />,
    section: "Integrations & Developer",
    aliases: ["code", "developer"],
  },
  {
    id: "models",
    label: msg("Models"),
    icon: <SlidersHorizontal size={16} />,
    section: "Personalization",
    aliases: ["ai", "llm", "claude", "openai", "gpt", "gemini"],
  },
  {
    id: "voice",
    label: msg("Voice"),
    icon: <Volume2 size={16} />,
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
    label: msg("Storage"),
    pageTitle: msg("Private Storage"),
    icon: <HardDrive size={16} />,
    section: "Integrations & Developer",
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
    section: "Integrations & Developer",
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
    label: msg("MCP"),
    pageTitle: msg("MCP"),
    icon: <KeyRound size={16} />,
    section: "Integrations & Developer",
    aliases: ["mcp", "api keys", "tools", "connections"],
  },
  {
    id: "endpoints",
    label: msg("Router"),
    pageTitle: msg("Router"),
    icon: <Server size={16} />,
    section: "Integrations & Developer",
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
    label: msg("Developer"),
    pageTitle: msg("Developer"),
    icon: <Handshake size={16} />,
    section: "Integrations & Developer",
    aliases: ["api keys", "apps", "publish", "developer"],
  },
  {
    id: "companies",
    label: msg("Companies"),
    pageTitle: msg("Companies"),
    icon: <Building2 size={16} />,
    section: "Memory & Dittos",
    aliases: ["company", "team", "organization", "org", "members", "invite"],
  },
  {
    id: "import",
    label: msg("Import"),
    icon: <Import size={16} />,
    section: "Integrations & Developer",
    aliases: ["upload"],
  },
  {
    id: "passport",
    label: msg("Export & Backup"),
    pageTitle: msg("Passport"),
    icon: <Luggage size={16} />,
    section: "Integrations & Developer",
    aliases: ["passport", "export", "backup"],
  },
  {
    id: "connections",
    label: "Connections",
    icon: <Plug size={16} />,
    section: "Integrations & Developer",
    aliases: [
      "connect",
      "chat apps",
      "telegram",
      "whatsapp",
      "slack",
      "discord",
      "signal",
      "messenger",
      "integrations",
    ],
  },
  ...(isDevSettingsTabVisible()
    ? [
        {
          id: "dev" as const,
          label: msg("Dev"),
          icon: <FlaskConical size={16} />,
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
    icon: <Skull size={16} />,
    section: "Advanced",
    customClass: "danger",
    aliases: ["delete account"],
  },
]

export const settingsNavTitleForTab = (tab: SettingsSurfaceTab): string => {
  const item = settingsNavItems().find((navItem) => navItem.id === tab)
  return item?.pageTitle ?? item?.label ?? msg("Account Controls")
}
