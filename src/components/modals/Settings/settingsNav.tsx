import {
  Archive,
  Bot,
  Building2,
  CalendarClock,
  ChefHat,
  Code2,
  FlaskConical,
  Handshake,
  HardDrive,
  Import,
  Info,
  KeyRound,
  LayoutGrid,
  Luggage,
  MemoryStick,
  Network,
  Palette,
  ShieldCheck,
  Skull,
  SlidersHorizontal,
  Terminal,
  UserCircle,
  Users,
  Volume2,
} from "lucide-solid"
import { JSX } from "solid-js"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { isDevSettingsTabVisible } from "@/lib/apiBase"

// Presentational grouping for the settings nav. Purely cosmetic — it does NOT
// change tab ids/routes, so deep links keep working. Consumers that want a flat
// list (Settings.tsx, QuickSearch) ignore `section` entirely.
export type SettingsSection =
  | "Account"
  | "Personalization"
  | "Memory & Graphs"
  | "Workflows"
  | "Integrations & Developer"
  | "Advanced"

// Section render order for the grouped sidebar nav.
export const SETTINGS_SECTION_ORDER: SettingsSection[] = [
  "Account",
  "Personalization",
  "Memory & Graphs",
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
  /**
   * When true the tab is only shown to Ditto staff (verified @omniaura.ai
   * email). The consumer (Settings.tsx) filters it out otherwise, and the tab
   * content guards itself so a deep link can't bypass the nav.
   */
  omniauraOnly?: boolean
}

export const settingsNavItems = (): SettingsNavItem[] => [
  {
    id: "general",
    label: "Account",
    pageTitle: "Account Controls",
    icon: <UserCircle size={16} />,
    section: "Account",
    aliases: ["profile", "user", "email", "password", "name"],
  },
  {
    id: "preferences",
    label: "Interface",
    pageTitle: "Interface",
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
    id: "friends",
    label: "Friends",
    icon: <Users size={16} />,
    section: "Account",
    aliases: ["people", "contacts", "social"],
  },
  {
    id: "graphs",
    label: "Graphs",
    icon: <Network size={16} />,
    section: "Memory & Graphs",
  },
  {
    id: "usage",
    label: "Usage",
    icon: <KeyRound size={16} />,
    section: "Account",
    aliases: ["credits", "tokens", "billing", "subscription", "plan"],
  },
  {
    id: "apps",
    label: "Apps",
    icon: <LayoutGrid size={16} />,
    section: "Integrations & Developer",
    aliases: ["applications", "extensions", "integrations"],
  },
  {
    id: "agents",
    label: "Agents",
    icon: <Bot size={16} />,
    section: "Memory & Graphs",
    aliases: ["bots", "assistants"],
  },
  {
    id: "automations",
    label: "Automations",
    icon: <CalendarClock size={16} />,
    section: "Workflows",
    aliases: ["scheduled", "workflows", "cron"],
  },
  {
    id: "recipes",
    label: "Recipes",
    icon: <ChefHat size={16} />,
    section: "Workflows",
    aliases: ["flows", "orchestration", "steps", "pipelines"],
  },
  {
    id: "code-mode",
    label: "Code Mode",
    pageTitle: "Code Mode",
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
    label: "Archived",
    icon: <Archive size={16} />,
    section: "Memory & Graphs",
    aliases: ["archive", "history", "old", "stored"],
  },
  {
    id: "ditto-code",
    label: "Ditto Code",
    pageTitle: "Ditto Code",
    icon: <Terminal size={16} />,
    section: "Integrations & Developer",
    aliases: ["code", "developer"],
  },
  {
    id: "models",
    label: "Models",
    icon: <SlidersHorizontal size={16} />,
    section: "Personalization",
    aliases: ["ai", "llm", "claude", "openai", "gpt", "gemini"],
  },
  {
    id: "memory",
    label: "Memory",
    icon: <MemoryStick size={16} />,
    section: "Memory & Graphs",
    aliases: ["memories", "remember", "recall", "context"],
  },
  {
    id: "voice",
    label: "Voice",
    icon: <Volume2 size={16} />,
    section: "Personalization",
    aliases: ["audio", "speech", "microphone", "mic", "tts", "stt"],
  },
  {
    id: "storage",
    label: "Storage",
    pageTitle: "Private Storage",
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
    id: "mcp",
    label: "MCP",
    pageTitle: "MCP",
    icon: <KeyRound size={16} />,
    section: "Integrations & Developer",
    aliases: ["mcp", "api keys", "tools", "connections"],
  },
  {
    id: "developer",
    label: "Developer",
    pageTitle: "Developer",
    icon: <Handshake size={16} />,
    section: "Integrations & Developer",
    aliases: ["api keys", "apps", "publish", "developer"],
  },
  {
    id: "admin",
    label: "Admin",
    pageTitle: "App Review",
    icon: <ShieldCheck size={16} />,
    section: "Advanced",
    aliases: ["review", "app review", "staff", "moderation", "approve"],
    omniauraOnly: true,
  },
  {
    id: "companies",
    label: "Companies",
    pageTitle: "Companies",
    icon: <Building2 size={16} />,
    section: "Memory & Graphs",
    aliases: ["company", "team", "organization", "org", "members", "invite"],
  },
  {
    id: "import",
    label: "Import",
    icon: <Import size={16} />,
    section: "Integrations & Developer",
    aliases: ["upload"],
  },
  {
    id: "passport",
    label: "Export & Backup",
    pageTitle: "Passport",
    icon: <Luggage size={16} />,
    section: "Integrations & Developer",
    aliases: ["passport", "export", "backup"],
  },
  ...(isDevSettingsTabVisible()
    ? [
        {
          id: "dev" as const,
          label: "Dev",
          icon: <FlaskConical size={16} />,
          section: "Advanced" as const,
          aliases: ["development", "debug", "api base", "staging"],
        },
      ]
    : []),
  {
    id: "about",
    label: "About",
    pageTitle: "About Ditto",
    icon: <Info size={16} />,
    section: "Advanced",
    aliases: ["version", "info", "credits", "build"],
  },
  {
    id: "danger",
    label: "Danger Zone",
    icon: <Skull size={16} />,
    section: "Advanced",
    customClass: "danger",
    aliases: ["delete account"],
  },
]

export const settingsNavTitleForTab = (tab: SettingsSurfaceTab): string => {
  const item = settingsNavItems().find((navItem) => navItem.id === tab)
  return item?.pageTitle ?? item?.label ?? "Account Controls"
}
