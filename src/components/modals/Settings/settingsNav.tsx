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
  KeyRound,
  LayoutGrid,
  Lock,
  Mail,
  McpSettings,
  Megaphone,
  Models,
  Plug,
  ReceiptSettings,
  Rocket,
  ShieldCheck,
  SkillsSettings,
  UsageSettings,
  UserPlus,
  Users,
  VoiceSettings,
} from "@/components/shell/AppIcons"
import { FLAG_LOCAL_COMPUTERS } from "@/api/features"
import { SETTINGS_TAB_FEATURE_FLAGS } from "@/lib/settingsFeatureFlags"

import { msg } from "@/i18n"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { isDevSettingsTabVisible } from "@/lib/apiBase"
import {
  isLauncherSettingsVisible,
  isLocalComputerSettingsVisible,
} from "@/lib/localComputerSettings"
import { SETTINGS_TABS } from "@/lib/navigationSpaces"
import type { JSX } from "@solidjs/web"

// Shared searchable registry, including pages this person can't open. Settings
// selects its pages with visibleSettingsTabItems; QuickSearch searches the ones
// isSettingsNavItemVisible allows.
// Three headings, like the settings of the apps people compare us with. The
// order follows measured use (DITTO-2597): what everyone touches, then what
// Ditto says, does and reaches, then everything a few people need.
export const SETTINGS_SECTION_ORDER = ["Personal", "Ditto", "More"] as const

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
  /**
   * Set on Settings page entries (see `settingsPages`): the tabs this page
   * groups, already filtered to the ones the user can see. The entry's `id`
   * is the first of them.
   */
  tabs?: SettingsSurfaceTab[]
  /** Visible tabs that belong to the page without a place in its strip. */
  quietTabs?: SettingsSurfaceTab[]
  /** The strip tab a quiet tab is opened from (see `SettingsPage`). */
  quietUnder?: Partial<Record<SettingsSurfaceTab, SettingsSurfaceTab>>
}

export interface SettingsPage {
  label: string
  icon: () => JSX.Element
  section: SettingsSection
  /** The tabs this page's strip shows, in order. */
  tabs: readonly SettingsSurfaceTab[]
  /**
   * Tabs that belong to this page but are opened from inside it rather than
   * from its strip: Delete account opens from the Account page.
   */
  quietTabs?: readonly SettingsSurfaceTab[]
  /**
   * The strip tab a quiet tab is opened from. While the quiet tab is open,
   * that tab stays current in the strip and the page keeps its own title.
   * A quiet tab without one is a destination of its own and is titled by
   * name (Delete account).
   */
  quietUnder?: Partial<Record<SettingsSurfaceTab, SettingsSurfaceTab>>
}

/**
 * The pages the Settings navigation lists (DITTO-2597).
 *
 * Settings used to list every tab on its own, 24 of them, and half the list
 * sat below the fold. Each tab still exists, keeps its `/settings/<tab>` URL
 * and its Quick Search entry; a page groups related tabs behind a tab strip
 * instead. Grouping was chosen from production use and from the settings of
 * the assistants people compare us with: the pages most people touch come
 * first, every concept has one home, and the pages only a handful of people
 * have opened sit together under "Developer".
 */
export const settingsPages = (): SettingsPage[] => [
  {
    label: msg("General"),
    icon: () => <InterfaceSettings size={16} />,
    section: "Personal",
    tabs: ["preferences", "voice", "keyboard", "notifications"],
  },
  {
    label: msg("Account"),
    icon: () => <AccountSettings size={16} />,
    section: "Personal",
    tabs: ["general"],
    // Merging or deleting the account is reached from the bottom of the
    // Account page, where Claude and Perplexity put deletion.
    quietTabs: ["danger"],
  },
  {
    label: msg("Billing"),
    icon: () => <UsageSettings size={16} />,
    section: "Personal",
    tabs: ["usage", "receipts", "referrals"],
  },
  {
    // Export first: it is what people come here for, and it opens in one
    // click like ChatGPT's Data controls. Teleport moves coding capsules
    // between local machines and Ditto Cloud alongside export and import.
    label: msg("Data controls"),
    icon: () => <ExportBackupSettings size={16} />,
    section: "Personal",
    tabs: ["passport", "import", "teleport"],
  },
  {
    // Everything that keeps your data private, in one place: memory
    // encryption first, then the encrypted secrets vault and your own storage.
    label: msg("Privacy & security"),
    icon: () => <ShieldCheck size={16} />,
    section: "Personal",
    tabs: ["security", "approvals", "security-keys", "secrets", "storage"],
  },
  {
    label: msg("Instructions & style"),
    icon: () => <BrainCircuit size={16} />,
    section: "Ditto",
    tabs: ["instructions"],
  },
  {
    // Skills sit beside the instructions they extend (DITTO-1580): Markdown
    // skills from Claude Code, Codex and Cursor plugin stores. A single
    // agent's own skills stay in that agent's menu.
    label: msg("Skills"),
    icon: () => <SkillsSettings size={16} />,
    section: "Ditto",
    tabs: ["skills"],
  },
  {
    label: msg("Models"),
    icon: () => <Models size={16} />,
    section: "Ditto",
    tabs: ["models", "ditto-code"],
  },
  {
    // Shown only inside Ditto Desktop; hidden automatically on web/mobile
    // because `local-computer` is omitted from settingsNavItems() there.
    label: msg("On this computer"),
    icon: () => <HardDrive size={16} />,
    section: "Ditto",
    tabs: ["local-computer"],
  },
  {
    // Only where Ditto has a launcher bar: the Mac app.
    label: msg("Launcher"),
    icon: () => <Rocket size={16} />,
    section: "Ditto",
    tabs: ["launcher"],
  },
  {
    label: msg("Spaces & sharing"),
    icon: () => <Users size={16} />,
    section: "Ditto",
    tabs: ["groups"],
  },
  {
    label: msg("Workflows"),
    icon: () => <CalendarClock size={16} />,
    section: "Ditto",
    tabs: ["workflows"],
  },
  {
    label: msg("Email sequences"),
    icon: () => <Mail size={16} />,
    section: "Ditto",
    tabs: ["email-sequences"],
  },
  {
    label: msg("Connectors"),
    icon: () => <LayoutGrid size={16} />,
    section: "Ditto",
    // Everything that connects Ditto to other software, in one place: apps
    // Ditto uses, apps and agents that use Ditto, and custom MCP tools.
    // Agents is part of "Use Ditto in other apps" (both are software that
    // reaches into Ditto), so it has no tab of its own.
    tabs: ["apps", "ditto-mcp", "mcp"],
    quietTabs: ["agents"],
    quietUnder: { agents: "ditto-mcp" },
  },
  {
    label: msg("Developer"),
    icon: () => <DeveloperSettings size={16} />,
    section: "More",
    tabs: ["consoles", "dev"],
  },
  {
    label: msg("Help & feedback"),
    icon: () => <Megaphone size={16} />,
    section: "More",
    tabs: ["feedback", "about"],
  },
]

export const settingsNavItems = (): SettingsNavItem[] => [
  {
    id: "general",
    label: msg("Profile"),
    pageTitle: msg("Profile"),
    get icon() {
      return <AccountSettings size={16} />
    },
    section: "Personal",
    aliases: ["profile", "user", "email", "password", "name"],
  },
  {
    id: "preferences",
    label: msg("Appearance"),
    pageTitle: msg("Appearance"),
    get icon() {
      return <InterfaceSettings size={16} />
    },
    section: "Personal",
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
    get icon() {
      return <BrainCircuit size={16} />
    },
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
    id: "skills",
    label: msg("Skills"),
    pageTitle: msg("Skills"),
    get icon() {
      return <SkillsSettings size={16} />
    },
    section: "Ditto",
    aliases: [
      "skills",
      "skill",
      "plugins",
      "plugin",
      "plugin store",
      "plugin marketplace",
      "marketplace",
      "claude plugins",
      "claude code plugins",
      "codex plugins",
      "cursor plugins",
      "skill.md",
      "agent skills",
      "import skills",
    ],
  },
  {
    id: "keyboard",
    label: msg("Keyboard"),
    pageTitle: msg("Keyboard shortcuts"),
    get icon() {
      return <Keyboard size={16} />
    },
    section: "Personal",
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
    get icon() {
      return <Bell size={16} />
    },
    section: "Personal",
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
    get icon() {
      return <Users size={16} />
    },
    section: "Personal",
    aliases: ["people", "contacts", "social"],
  },
  {
    id: "groups",
    label: msg("Spaces & sharing"),
    get icon() {
      return <BrainCircuit size={16} />
    },
    section: "Ditto",
    aliases: [
      "subscribers",
      "space analytics",
      "adoption",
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
    get icon() {
      return <UsageSettings size={16} />
    },
    section: "Personal",
    aliases: ["credits", "tokens", "billing", "subscription", "plan", "markup"],
  },
  {
    id: "receipts",
    label: msg("Receipts"),
    pageTitle: msg("Receipts"),
    get icon() {
      return <ReceiptSettings size={16} />
    },
    section: "Personal",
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
    get icon() {
      return <UserPlus size={16} />
    },
    section: "Personal",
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
    get icon() {
      return <Megaphone size={16} />
    },
    section: "More",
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
    get icon() {
      return <LayoutGrid size={16} />
    },
    section: "Ditto",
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
    label: msg("Agents"),
    get icon() {
      return <AgentsSettings size={16} />
    },
    section: "Ditto",
    aliases: ["agents", "bots", "assistants", "integrations"],
  },
  {
    id: "email-sequences",
    label: msg("Email sequences"),
    pageTitle: msg("Email sequences"),
    get icon() {
      return <Mail size={16} />
    },
    section: "Ditto",
    aliases: [
      "cold email",
      "outreach",
      "email outreach",
      "sequences",
      "drip",
      "follow-ups",
      "instantly",
      "smartlead",
    ],
  },
  {
    id: "workflows",
    label: msg("Workflows"),
    get icon() {
      return <CalendarClock size={16} />
    },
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
    get icon() {
      return <ArchivedSettings size={16} />
    },
    section: "More",
    aliases: ["archive", "history", "old", "stored"],
  },
  {
    id: "ditto-code",
    label: msg("Ditto Code"),
    pageTitle: msg("Ditto Code"),
    get icon() {
      return <DittoCodeSettings size={16} />
    },
    section: "Ditto",
    aliases: [
      "code",
      "developer",
      "coding agent",
      "coding model",
      "harness",
      "codex",
      "claude code",
    ],
  },
  {
    id: "local-computer" as const,
    label: msg("On this computer"),
    pageTitle: msg("On this computer"),
    get icon() {
      return <HardDrive size={16} />
    },
    section: "Ditto" as const,
    aliases: [
      "this computer",
      "on this computer",
      "local computers",
      "enrolled devices",
      "desktop",
      "local project",
      "coding engine",
      "local memory",
      "workspace tasks",
      "remote control",
      "tailnet",
      "obsidian",
      "omnisynth",
      "cloud browser network",
      "ditto edge",
    ],
  },
  {
    id: "launcher" as const,
    label: msg("Launcher"),
    pageTitle: msg("Launcher"),
    get icon() {
      return <Rocket size={16} />
    },
    section: "Ditto" as const,
    aliases: [
      "launcher shortcut",
      "command space",
      "spotlight",
      "raycast",
      "terminal commands",
      "ghostty",
      "iterm",
    ],
  },
  {
    id: "models",
    label: msg("Models"),
    get icon() {
      return <Models size={16} />
    },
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
    get icon() {
      return <VoiceSettings size={16} />
    },
    section: "Personal",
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
    id: "security",
    label: msg("Encryption"),
    pageTitle: msg("Encryption"),
    get icon() {
      return <ShieldCheck size={16} />
    },
    section: "Personal",
    aliases: [
      "encryption",
      "encrypt",
      "end-to-end",
      "e2e",
      "privacy",
      "security",
      "passphrase",
      "encrypt memories",
      "private memory",
    ],
  },
  {
    id: "security-keys",
    label: msg("Security keys & passkeys"),
    pageTitle: msg("Security keys & passkeys"),
    get icon() {
      return <KeyRound size={16} />
    },
    section: "Personal",
    aliases: [
      "security key",
      "security keys",
      "hardware security key",
      "hardware security keys",
      "yubikey",
      "fido",
      "fido2",
      "webauthn",
      "passkey",
      "passkeys",
      "2fa",
      "purchase approval",
    ],
  },
  {
    id: "approvals",
    label: msg("Approvals"),
    pageTitle: msg("Standing approvals"),
    get icon() {
      return <ShieldCheck size={16} />
    },
    section: "Personal",
    aliases: [
      "approvals",
      "always approve",
      "always allow",
      "standing approvals",
      "approval cards",
      "permissions",
      "auto approve",
      "revoke",
    ],
  },
  {
    id: "storage",
    label: msg("Private storage"),
    pageTitle: msg("Private storage"),
    get icon() {
      return <HardDrive size={16} />
    },
    section: "Personal",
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
    // Third-party MCP servers Ditto connects to and uses as tools. Connecting
    // Ditto INTO other apps is the "ditto-mcp" page below (DITTO-2524).
    id: "mcp",
    label: msg("Custom tools (MCP)"),
    pageTitle: msg("Custom tools (MCP)"),
    get icon() {
      return <McpSettings size={16} />
    },
    section: "Ditto",
    aliases: [
      "mcp",
      "mcp servers",
      "add server",
      "custom server",
      "agent tools",
      "tools",
      "tool permissions",
      "oauth",
    ],
  },
  {
    id: "ditto-mcp",
    label: msg("Use Ditto in other apps"),
    pageTitle: msg("Use Ditto in other apps"),
    get icon() {
      return <Plug size={16} />
    },
    section: "Ditto",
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
    id: "secrets",
    label: msg("Secrets"),
    pageTitle: msg("Secrets"),
    get icon() {
      return <Lock size={16} />
    },
    section: "Personal",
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
    label: msg("Admin consoles"),
    pageTitle: msg("Admin & developer consoles"),
    get icon() {
      return <DeveloperSettings size={16} />
    },
    section: "More",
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
    get icon() {
      return <ImportSettings size={16} />
    },
    section: "More",
    aliases: ["upload"],
  },
  {
    id: "passport",
    label: msg("Export & backup"),
    pageTitle: msg("Export & backup"),
    get icon() {
      return <ExportBackupSettings size={16} />
    },
    section: "More",
    aliases: ["passport", "export", "backup"],
  },
  {
    id: "teleport",
    label: msg("Teleport"),
    pageTitle: msg("Teleport"),
    get icon() {
      return <ExportBackupSettings size={16} />
    },
    section: "More",
    aliases: [
      "teleport",
      "capsule",
      "capsules",
      "offload",
      "cloud session",
      "backup my repo",
      "move my project",
    ],
  },
  ...(isDevSettingsTabVisible()
    ? [
        {
          id: "dev" as const,
          label: msg("Dev"),
          get icon() {
            return <DevSettings size={16} />
          },
          section: "More" as const,
          aliases: ["development", "debug", "api base", "staging"],
        },
      ]
    : []),
  {
    id: "about",
    label: msg("About"),
    pageTitle: msg("About Ditto"),
    get icon() {
      return <Info size={16} />
    },
    section: "More",
    aliases: ["version", "info", "credits", "build"],
  },
  {
    id: "danger",
    label: msg("Merge or delete account"),
    get icon() {
      return <DangerZoneSettings size={16} />
    },
    section: "Personal",
    aliases: [
      "delete account",
      "merge accounts",
      "merge account",
      "combine accounts",
      "merge spaces",
      "merge space",
      "combine spaces",
      "danger zone",
    ],
  },
]

/**
 * Whether this person can open the page here. A page that fails this lands on
 * Account instead, so nothing may link to it (DITTO-4399).
 */
export const isSettingsNavItemVisible = (
  item: Pick<SettingsNavItem, "id">,
  featureOn: (flag: string) => boolean
): boolean => {
  // Spaces & sharing owns everyday memory sharing. Dedicated graph tooling is
  // gated inside that page so a disabled developer feature never strands the
  // Privacy → Manage sharing shortcut.
  if (item.id === "groups") return true
  if (item.id === "local-computer") {
    return isLocalComputerSettingsVisible() || featureOn(FLAG_LOCAL_COMPUTERS)
  }
  if (item.id === "launcher") return isLauncherSettingsVisible()
  const flags = SETTINGS_TAB_FEATURE_FLAGS[item.id]
  return !flags || flags.some(featureOn)
}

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
  settingsNavItems().filter((item) => isSettingsNavItemVisible(item, featureOn))

/**
 * The Settings navigation: one entry per page, in order, preserving every
 * feature gate. A page whose tabs are all hidden is left out; otherwise its
 * entry opens the first tab the user can see.
 */
export const visibleSettingsTabItems = (
  featureOn: (flag: string) => boolean
): SettingsNavItem[] => {
  const visible = new Set<SettingsSurfaceTab>(
    visibleSettingsNavItems(featureOn).map((item) => item.id)
  )
  return settingsPages().flatMap((page) => {
    const tabs = page.tabs.filter(
      (tab) => visible.has(tab) && SETTINGS_TABS.includes(tab)
    )
    if (tabs.length === 0) return []
    const quietTabs = (page.quietTabs ?? []).filter(
      (tab) => visible.has(tab) && SETTINGS_TABS.includes(tab)
    )
    return [
      {
        id: tabs[0],
        label: page.label,
        pageTitle: page.label,
        get icon() {
          return page.icon()
        },
        section: page.section,
        tabs,
        ...(quietTabs.length > 0 ? { quietTabs } : {}),
        ...(page.quietUnder ? { quietUnder: page.quietUnder } : {}),
      },
    ]
  })
}

/** The id of the navigation entry whose page holds `tab`, if one does. */
export const settingsPageIdForTab = (
  tab: SettingsSurfaceTab,
  items: readonly SettingsNavItem[]
): SettingsSurfaceTab | undefined =>
  items.find(
    (item) =>
      item.id === tab ||
      item.tabs?.includes(tab) ||
      item.quietTabs?.includes(tab)
  )?.id

/** The heading of the page that holds `tab`, falling back to the tab's own. */
export const settingsPageTitleForTab = (tab: SettingsSurfaceTab): string =>
  settingsPages().find(
    (page) => page.tabs.includes(tab) || page.quietTabs?.includes(tab)
  )?.label ?? settingsNavTitleForTab(tab)

/** A tab's short name inside its page's tab strip. */
export const settingsTabLabel = (tab: SettingsSurfaceTab): string =>
  settingsNavItems().find((item) => item.id === tab)?.label ?? tab

/**
 * Display label for a nav section heading. The `SettingsSection` union values
 * double as ids, so the heading needs its own msg()-marked string rather than
 * rendering the raw union value. Callers translate with `t()`.
 */
export const settingsSectionLabel = (section: SettingsSection): string => {
  switch (section) {
    case "Personal":
      return msg("Personal")
    case "Ditto":
      return msg("Assistant")
    case "More":
      return msg("More")
  }
}

/**
 * What the open Settings page is called on screen, as its heading
 * (SettingsPageTabs) and its navigation entry name it: the page's label, or a
 * quiet destination's own name when it has no strip tab to sit under (Delete
 * account). The browser tab title uses this so it matches what the person
 * sees, not a tab's older standalone name ("Encryption", "Profile").
 */
export const settingsHeadingForTab = (tab: SettingsSurfaceTab): string => {
  const page = settingsPages().find(
    (candidate) =>
      candidate.tabs.includes(tab) || candidate.quietTabs?.includes(tab)
  )
  if (!page) return settingsNavTitleForTab(tab)
  if (page.quietTabs?.includes(tab) && !page.quietUnder?.[tab]) {
    return settingsTabLabel(tab)
  }
  return page.label
}

export const settingsNavTitleForTab = (tab: SettingsSurfaceTab): string => {
  const item = settingsNavItems().find((navItem) => navItem.id === tab)
  return item?.pageTitle ?? item?.label ?? msg("Account Controls")
}
