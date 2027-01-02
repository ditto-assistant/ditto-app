import type {
  AgentTasksView,
  FilesMemoryView,
  MainSurface,
  MemoriesTab,
  SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import type { FileCategory } from "@/components/files/filesState"
import { studioPreviewEnabled } from "@/lib/studioPreview"
import {
  navigationPathForTab,
  SETTINGS_TABS,
  settingsTabLayout,
} from "@/lib/navigationSpaces"

/**
 * Every place Live Mode can take the user by voice.
 *
 * Live Mode sends this list to the backend in `client_context`; the backend's
 * Jev resolver picks one opaque `key` from it and sends it back in a
 * `navigate` client action. Keys are therefore a wire contract: a server may
 * hold the list for the whole session, so add keys rather than renaming them.
 * Labels and descriptions are written for the resolver (and may be spoken
 * back), not shown in the UI, so they stay plain English.
 *
 * `view` targets live inside the app shell and are applied through the
 * surface coordinator — the same command the URL adapter and sidebar use.
 * `route` targets are separate router pages outside the shell.
 */
export type LiveDestinationTarget =
  | { kind: "view"; path: string }
  | { kind: "route"; path: string }

export interface LiveDestination {
  key: string
  label: string
  description: string
  aliases: string[]
  target: LiveDestinationTarget
}

/** Shape sent on the wire, per the live orchestrator contract. */
export interface LiveDestinationSummary {
  key: string
  label: string
  description: string
  aliases: string[]
}

export const MAX_LIVE_DESTINATIONS = 200
export const MAX_LIVE_DESTINATION_LABEL = 80
export const MAX_LIVE_DESTINATION_DESCRIPTION = 200

const view = (path: string): LiveDestinationTarget => ({ kind: "view", path })
const route = (path: string): LiveDestinationTarget => ({ kind: "route", path })

type TabCopy = { label: string; description: string; aliases: string[] }

/**
 * Settings-style pages, keyed by the tab id they open. Typed against every
 * tab so adding a tab to `SettingsSurfaceTab` without a voice entry fails the
 * typecheck. `dev` is staff-only and `friends`/`archived` are surfaces.
 */
const TAB_DESTINATIONS: Record<
  Exclude<
    SettingsSurfaceTab,
    "friends" | "archived" | "dev" | "local-computer" | "launcher"
  >,
  TabCopy
> = {
  general: {
    label: "Profile settings",
    description: "Your name, photo, username and account email.",
    aliases: ["profile", "account", "my account", "username"],
  },
  preferences: {
    label: "Appearance settings",
    description: "Theme, colors, dark mode and display preferences.",
    aliases: ["appearance", "theme", "dark mode", "light mode", "display"],
  },
  keyboard: {
    label: "Keyboard shortcuts",
    description: "Keyboard shortcuts and the send-on-enter behavior.",
    aliases: ["shortcuts", "hotkeys", "keyboard"],
  },
  voice: {
    label: "Voice and audio settings",
    description: "Live Mode voice, microphone, read-aloud and audio options.",
    aliases: ["voice", "audio", "microphone", "read aloud", "speech"],
  },
  notifications: {
    label: "Notification settings",
    description: "Push, email and in-app notification preferences.",
    aliases: ["notifications", "alerts", "push notifications"],
  },
  usage: {
    label: "Plans and usage",
    description: "Subscription plan, billing, balance, tokens and usage.",
    aliases: ["billing", "plan", "subscription", "usage", "balance", "tokens"],
  },
  receipts: {
    label: "Receipts",
    description: "Every billed call, by billing type and app, page by page.",
    aliases: [
      "receipts",
      "spend",
      "charges",
      "usage history",
      "billing history",
    ],
  },
  referrals: {
    label: "Referrals",
    description: "Invite friends and see referral rewards.",
    aliases: ["invite friends", "referral code", "refer"],
  },
  import: {
    label: "Import",
    description: "Import conversations and memories from other assistants.",
    aliases: ["import chats", "import from chatgpt", "import memories"],
  },
  passport: {
    label: "Export and backup",
    description: "Export or back up your Ditto data.",
    aliases: ["export", "backup", "download my data", "passport"],
  },
  "security-keys": {
    label: "Security keys and passkeys",
    description:
      "Hardware security key passthrough for the cloud browser and passkeys for purchase approvals.",
    aliases: [
      "security keys",
      "hardware security keys",
      "yubikey",
      "passkeys",
      "passkey",
      "fido2",
    ],
  },
  approvals: {
    label: "Standing approvals",
    description:
      "Review and revoke actions you chose to always approve for specific targets.",
    aliases: [
      "approvals",
      "always approve",
      "always allow",
      "standing approvals",
      "revoke approval",
    ],
  },
  danger: {
    label: "Privacy and account controls",
    description: "Privacy, data consent, sign out and account deletion.",
    aliases: ["privacy", "delete account", "data consent", "sign out"],
  },
  consoles: {
    label: "Admin and developer consoles",
    description: "Links to the admin and developer consoles.",
    aliases: ["admin console", "developer console", "developer"],
  },
  feedback: {
    label: "Feedback",
    description: "Send feedback or report a problem to the Ditto team.",
    aliases: ["report a bug", "send feedback", "support"],
  },
  about: {
    label: "About Ditto",
    description: "App version, release notes and legal information.",
    aliases: ["about", "version", "what's new", "release notes"],
  },
  agents: {
    label: "Agents",
    description: "Connect coding agents and other agents to Ditto.",
    aliases: ["agent settings", "integrations", "claude code", "codex"],
  },
  groups: {
    label: "Spaces & sharing",
    description: "Your personal Space, other Spaces and who can access them.",
    aliases: [
      "memory settings",
      "spaces",
      "sharing",
      "memory spaces",
      "groups",
      "graphs",
    ],
  },
  "email-sequences": {
    label: "Email sequences",
    description:
      "Cold email outreach from your own Google inboxes, with an approval queue.",
    aliases: ["cold email", "outreach", "email outreach", "sequences"],
  },
  workflows: {
    label: "Workflows",
    description: "Scheduled and one-time automations and recipes.",
    aliases: ["automations", "recipes", "scheduled tasks", "routines"],
  },
  models: {
    label: "Models",
    description:
      "Choose the AI models Ditto uses and manage your own provider keys.",
    aliases: ["model", "ai model", "llm", "choose model"],
  },
  instructions: {
    label: "Instructions and style",
    description:
      "Custom instructions and response style (tone, length, formatting, emoji) for how Ditto should respond.",
    aliases: [
      "instructions",
      "custom instructions",
      "system prompt",
      "response style",
    ],
  },
  skills: {
    label: "Skills",
    description:
      "Install Markdown skills from Claude Code, Codex and Cursor plugin stores, and review updates.",
    aliases: ["skills", "plugins", "plugin store", "plugin marketplace"],
  },
  apps: {
    label: "Apps and services",
    description: "Connected apps such as Gmail, Slack, Telegram and Drive.",
    aliases: ["apps", "connected apps", "integrations", "services"],
  },
  mcp: {
    label: "Custom tools (MCP)",
    description: "Third-party MCP servers whose tools Ditto can use.",
    aliases: ["mcp", "tools", "mcp servers"],
  },
  "ditto-mcp": {
    label: "Use Ditto in other apps",
    description:
      "Connect ChatGPT, Claude, Codex, Cursor and other MCP clients to Ditto, and manage personal MCP keys.",
    aliases: [
      "mcp keys",
      "mcp url",
      "ditto mcp server",
      "connect chatgpt",
      "connect claude",
      "connect cursor",
    ],
  },
  "ditto-code": {
    label: "Ditto Code defaults",
    description: "Default coding harness and model for Ditto Code runs.",
    aliases: ["code settings", "coding model", "coding harness", "ditto code"],
  },
  teleport: {
    label: "Teleport",
    description:
      "Move coding sessions and repositories between your machines and Ditto Cloud.",
    aliases: [
      "teleport",
      "capsules",
      "offload",
      "cloud session",
      "github",
      "repositories",
    ],
  },
  storage: {
    label: "Private storage",
    description: "Private storage providers for your data.",
    aliases: ["storage", "private storage", "hippius"],
  },
  security: {
    label: "Encryption",
    description: "Encrypt a Space's memories and check encryption status.",
    aliases: ["encryption", "privacy", "security", "encrypt memories"],
  },
  secrets: {
    label: "Secrets",
    description: "Stored secrets and credentials for tools.",
    aliases: ["secrets", "credentials", "api keys"],
  },
}

function tabDestinations(): LiveDestination[] {
  const destinations: LiveDestination[] = []
  for (const tab of SETTINGS_TABS) {
    if (
      tab === "dev" ||
      tab === "friends" ||
      tab === "archived" ||
      tab === "local-computer" ||
      tab === "launcher"
    )
      continue
    // Keys are a wire contract, so the former Customize pages keep their
    // `ai.` / `connections.` keys although every page is in Settings now
    // (DITTO-2472).
    destinations.push({
      key: `${settingsTabLayout(tab)}.${tab}`,
      ...TAB_DESTINATIONS[tab],
      target: view(navigationPathForTab(tab)),
    })
  }
  return destinations
}

const SURFACE_DESTINATIONS: LiveDestination[] = [
  {
    key: "chats",
    label: "Chats",
    description: "The chat list with every agent and conversation.",
    aliases: ["home", "chat list", "conversations", "inbox", "messages"],
    target: view("/"),
  },
  {
    key: "chat.main",
    label: "Main Ditto chat",
    description: "The main Ditto conversation.",
    aliases: ["main chat", "ditto", "main agent"],
    target: view("/chat"),
  },
  {
    key: "chats.archived",
    label: "Archived chats",
    description: "Conversations you archived.",
    aliases: ["archive", "archived conversations"],
    target: view("/chat/archive"),
  },
  {
    key: "temporary",
    label: "Temporary chat",
    description: "A private chat that is not saved to memory.",
    aliases: ["incognito", "private chat", "temporary chats"],
    target: view("/temporary"),
  },
  {
    key: "friends",
    label: "Friends",
    description: "Friends, friend requests and shared chats.",
    aliases: ["contacts", "friend requests", "people"],
    target: view("/friends"),
  },
  {
    key: "files",
    label: "Library",
    description: "Files, documents and artifacts, starting with recents.",
    aliases: ["files", "documents", "artifacts", "folders", "recents"],
    target: view("/files"),
  },
  {
    key: "bookmarks",
    label: "Bookmarks",
    description: "Messages you bookmarked in any chat.",
    aliases: ["bookmarked messages", "saved messages", "saved answers"],
    target: view("/files/bookmarks"),
  },
  {
    key: "tasks",
    label: "Tasks",
    description: "Agent tasks and their progress.",
    aliases: ["agent tasks", "jobs", "running tasks"],
    target: view("/files/tasks"),
  },
  {
    key: "code",
    label: "Ditto Code",
    description: "Coding tasks and repositories in Ditto Code.",
    aliases: ["code", "coding", "code mode"],
    target: view("/code"),
  },
  {
    key: "memories.map",
    label: "Memory map",
    description: "The visual graph of your memories.",
    aliases: ["memories", "memory graph", "knowledge graph", "map"],
    target: view("/memories/map"),
  },
  {
    key: "memories.subjects",
    label: "Memory subjects",
    description: "Browse your memories by subject.",
    aliases: ["subjects", "topics", "my memories"],
    target: view("/memories/subjects"),
  },
  {
    key: "memories.insights",
    label: "Insights",
    description: "Personality insights Ditto learned about you.",
    aliases: ["personality", "insights"],
    target: view("/memories/insights"),
  },
  {
    key: "memories.facts",
    label: "About you",
    description: "Facts Ditto remembers about you.",
    aliases: ["facts", "about me", "what you know about me"],
    target: view("/memories/facts"),
  },
  {
    key: "memories.decisions",
    label: "Decisions",
    description:
      "A space's decisions, constraints and other important memories.",
    aliases: ["decisions", "constraints", "standing rules"],
    target: view("/memories/decisions"),
  },
  {
    key: "browser",
    label: "Browser",
    description: "Ditto's live remote browser.",
    aliases: ["web browser", "remote browser"],
    target: view("/browser"),
  },
  {
    key: "settings",
    label: "Settings",
    description: "App settings, starting with the profile page.",
    aliases: ["preferences", "options"],
    target: view("/settings/account"),
  },
  {
    // Customize was folded into Settings (DITTO-2472); the key stays for
    // servers holding an older list.
    key: "ai",
    label: "Settings: Ditto",
    description:
      "How Ditto behaves: instructions, memory spaces, models, workflows and agent integrations.",
    aliases: [
      "customize",
      "agents and ai",
      "agents",
      "my agents",
      "agent list",
      "ai settings",
    ],
    target: view("/settings/instructions"),
  },
  {
    key: "connections",
    label: "Settings: Connections",
    description: "Connected apps, MCP tools, devices and storage.",
    aliases: ["connections", "connected apps", "integrations"],
    target: view("/settings/apps"),
  },
]

const STUDIO_DESTINATION: LiveDestination = {
  key: "studio",
  label: "Studio",
  description: "The document-first Studio workspace.",
  aliases: ["studio", "document studio"],
  target: view("/studio"),
}

/** Router pages outside the app shell that make sense to open by voice. */
const ROUTE_DESTINATIONS: LiveDestination[] = [
  {
    key: "rewards",
    label: "Rewards",
    description: "Campaign rewards and bonuses you can claim.",
    aliases: ["rewards", "bonuses", "claim reward"],
    target: route("/rewards"),
  },
  {
    key: "graphs.transfers",
    label: "Memory transfers",
    description: "Pending memory space transfers.",
    aliases: ["transfers", "graph transfers"],
    target: route("/graphs/transfers"),
  },
  {
    key: "connect.claude",
    label: "Connect Claude",
    description: "Connect Claude to Ditto.",
    aliases: ["connect claude", "claude setup"],
    target: route("/connect/claude"),
  },
]

let registry: LiveDestination[] | undefined

export function liveDestinations(): LiveDestination[] {
  registry ??= [
    ...SURFACE_DESTINATIONS,
    ...(studioPreviewEnabled ? [STUDIO_DESTINATION] : []),
    ...tabDestinations(),
    ...ROUTE_DESTINATIONS,
  ]
  return registry
}

export function findLiveDestination(key: unknown): LiveDestination | null {
  if (typeof key !== "string") return null
  const exact = liveDestinations().find((entry) => entry.key === key)
  if (exact) return exact
  // A key from before a tab moved between groups (an older
  // client context, say "connections.secrets") resolves to the tab's home.
  const raw = key.slice(key.indexOf(".") + 1)
  if (!key.includes(".") || !raw) return null
  return (
    liveDestinations().find((entry) => entry.key.endsWith(`.${raw}`)) ?? null
  )
}

function clip(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`
}

/** The wire list for `client_context`, bounded per the contract. */
export function liveDestinationSummaries(): LiveDestinationSummary[] {
  return liveDestinations()
    .slice(0, MAX_LIVE_DESTINATIONS)
    .map(({ key, label, description, aliases }) => ({
      key,
      label: clip(label, MAX_LIVE_DESTINATION_LABEL),
      description: clip(description, MAX_LIVE_DESTINATION_DESCRIPTION),
      aliases,
    }))
}

/** Every non-shell route in FullApp.tsx; everything else is the shell. */
const ROUTE_PREFIXES = [
  "/login",
  "/signup",
  "/onboarding",
  "/rewards",
  "/r",
  "/device",
  "/cli-auth",
  "/google",
  "/github",
  "/slack",
  "/discord",
  "/connect",
  "/oauth",
  "/mcp",
  "/agent/claim",
  "/apps/invite",
  "/companies/join",
  "/build",
  "/apps/tryout",
  "/graphs/transfers",
  "/kg/claim",
  "/apps/consent",
  "/talk",
  "/auth",
]

/** Whether the shell's catch-all route owns this router path. */
export function isShellPath(pathname: string): boolean {
  return !ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  )
}

export interface LiveShellState {
  pathname: string
  surface: MainSurface
  settingsTab: SettingsSurfaceTab
  memoriesTab: MemoriesTab
  agentTasksView: AgentTasksView
  filesMemoryView: FilesMemoryView
  filesCategory?: FileCategory
  /** The open chat is Main's own conversation (not another agent's). */
  mainChat?: boolean
}

/**
 * The registry key that best describes what is on screen, for
 * `client_context.surface`. Derived from shell state rather than the URL
 * because the simulator drives surfaces without reflecting the path.
 */
export function currentLiveSurfaceKey(state: LiveShellState): string {
  if (!isShellPath(state.pathname)) {
    const match = ROUTE_DESTINATIONS.find(
      (entry) =>
        state.pathname === entry.target.path ||
        state.pathname.startsWith(`${entry.target.path}/`)
    )
    return match?.key ?? `route:${state.pathname}`
  }
  switch (state.surface) {
    case "new-chat":
      return "chats"
    case "archived":
      return "chats.archived"
    case "agent-tasks":
      return state.agentTasksView === "code" ? "code" : "tasks"
    case "memories":
      return `memories.${state.memoriesTab}`
    case "files":
      if (state.filesMemoryView === "graph") return "memories.map"
      if (state.filesMemoryView === "list") return "memories.subjects"
      if (state.filesCategory === "bookmarks") return "bookmarks"
      return "files"
    case "settings":
      if (state.settingsTab === "friends") return "friends"
      if (state.settingsTab === "archived") return "chats.archived"
      return `${settingsTabLayout(state.settingsTab)}.${state.settingsTab}`
    case "chat":
      // Main's chat has a registry key. Another agent's chat has none (agents
      // are opened with open_agent); `activeAgentId` names it.
      return state.mainChat ? "chat.main" : "chat"
    default:
      // friends, temporary, browser, studio, todos
      return state.surface
  }
}
