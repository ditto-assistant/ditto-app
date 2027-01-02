import type { SettingsSurfaceTab } from "../hooks/useHomeScreen"
import type {
  CapabilityAvailability,
  CapabilityCategory,
  Platform,
} from "./schema"

/**
 * Authored capability content. This is the ONLY file a human edits to describe
 * Ditto's features in prose. Everything machine-derivable (settings-tab labels,
 * aliases, deep links) is merged in by `scripts/build-capability-manifest.ts`.
 *
 * Two kinds of authored entry:
 *  - {@link AuthoredSettingsTab}: augments a Settings tab that already exists in
 *    `settingsNav.tsx`. The generator pulls the tab's label + aliases and builds
 *    the deep link; you supply the prose. CI fails if a Settings tab has no
 *    entry here — this file is the enforced "fifth place" when adding a tab.
 *  - {@link AuthoredCapability}: a fully self-described capability with no
 *    Settings-tab backing (agent abilities, integrations, in-chat actions).
 */

export type AuthoredSettingsTab = {
  /** Matches a `SettingsNavItem.id` in settingsNav.tsx. */
  tab: SettingsSurfaceTab
  category: CapabilityCategory
  summary: string
  exampleQueries: string[]
  howTo?: string[]
  /** Extra synonyms beyond the nav item's own aliases. */
  keywords?: string[]
  requires?: string[]
  platforms?: Platform[]
  availability?: CapabilityAvailability
  constraints?: string[]
}

export type AuthoredCapability = {
  id: string
  title: string
  summary: string
  category: CapabilityCategory
  kind: "agent-tool" | "integration" | "action" | "screen" | "concept"
  deepLink?: string
  exampleQueries: string[]
  howTo?: string[]
  keywords?: string[]
  requires?: string[]
  requiresAny?: string[]
  platforms?: Platform[]
  availability?: CapabilityAvailability
  constraints?: string[]
}

/**
 * Prose for every Settings tab. Keep one entry per `SettingsNavItem.id`.
 * The drift check in the generator enforces completeness.
 */
export const settingsTabProse: AuthoredSettingsTab[] = [
  {
    tab: "general",
    category: "account",
    summary:
      "Manage your Ditto account — display name, handle, email, and password.",
    exampleQueries: [
      "how do I change my name",
      "update my email",
      "change my password",
    ],
    howTo: ["Open Settings → Account", "Edit your profile fields and save"],
  },
  {
    tab: "preferences",
    category: "account",
    summary:
      "Personalize Ditto with app language; System, Light, Dark, and advanced themes; a custom palette; text size and spacing; interface density and corner shape; and Enter key behavior. Voice choices live in Settings; model choices live in Settings → Models.",
    exampleQueries: [
      "how do I turn on dark mode",
      "change my app language",
      "make the interface more compact",
      "make text larger and more spaced out",
      "change Enter to start a new line",
    ],
    howTo: [
      "Open Settings → General → Appearance",
      "Choose your app language and a theme: System, Light, Dark, Sepia, High Contrast, Midnight, or Custom",
      "Adjust text size and spacing, interface density, corner shape, and Enter key behavior",
      "Open Settings → General → Voice & audio or Settings → Models for those preferences",
    ],
  },
  {
    tab: "instructions",
    category: "chat",
    summary:
      "Write scoped instructions for your account or a Ditto agent, and pick a response style (tone, length, headers and lists, emoji) with a Default for each. Save response preferences, retain local drafts, and let Ditto keep preferences up to date from evidence in your memories.",
    exampleQueries: [
      "change how Ditto responds",
      "edit my custom instructions",
      "give one agent a writing style",
      "make Ditto more concise",
      "stop using emoji",
    ],
    howTo: [
      "Open Settings → Instructions & style",
      "Choose your account or an agent",
      "Pick a tone, length, headers and lists, and emoji, or leave each on Default",
      "Edit instructions and save; optionally let Ditto learn preferences from memories",
    ],
    keywords: [
      "custom instructions",
      "response preferences",
      "instruction keeper",
      "personality",
    ],
  },
  {
    tab: "skills",
    category: "chat",
    summary:
      "Install Markdown skills from Claude Code, Codex and Cursor plugin stores for your account or a team organization you manage. Paste a public GitHub marketplace, plugin or skills repository, review each skill, its licence and what is not imported, then install. Installs are pinned to the reviewed commit, never update on their own, and show a diff before any update applies. Scripts, hooks and local MCP servers are not imported yet.",
    exampleQueries: [
      "add skills from the Claude plugin marketplace",
      "import a Codex plugin",
      "install skills from a GitHub repository",
      "update an installed plugin",
      "turn off a plugin's skills",
    ],
    howTo: [
      "Open Settings → Skills",
      "Paste a GitHub repository such as owner/repo and choose Preview",
      "Choose a plugin from the marketplace list and review its skills, licence and notices",
      "Choose who it installs for, then Install",
      "Use Check for updates on an installed plugin to review its diff before applying it",
    ],
    keywords: ["third-party skills", "openai plugins", "anthropic plugins"],
  },
  {
    tab: "keyboard",
    category: "account",
    summary:
      "View and customize Ditto's app-wide keyboard shortcuts with platform- and browser-aware key bindings on Apple, Windows, and Linux.",
    exampleQueries: [
      "change my keyboard shortcuts",
      "edit the shortcut for quick search",
      "reset my keybindings",
      "show my hotkeys",
    ],
    howTo: [
      "Open Settings → General → Keyboard",
      "Select a shortcut, then hold at least one modifier and press a key",
      "Use the reset control beside a custom shortcut to restore its default",
    ],
    keywords: ["command", "ctrl", "modifier", "key combination"],
  },
  {
    tab: "notifications",
    category: "account",
    summary:
      "Choose which background events wait for you in the notification bell — replies that finish while you're elsewhere, agent tasks, workflow runs, friend requests, shared files, and file-organization suggestions. Anything switched off is never recorded, not merely hidden.",
    exampleQueries: [
      "stop notifying me when a reply finishes",
      "turn off agent task notifications",
      "mute friend requests",
      "what notifications do I get",
    ],
    howTo: [
      "Open Settings → General → Notifications",
      "Switch off any kind you don't want to be told about",
      "Everything else keeps landing in the bell in the top-right",
    ],
    keywords: ["mute", "unread", "badge", "bell", "inbox", "alerts"],
    requires: ["notifications"],
  },
  {
    tab: "friends",
    category: "account",
    summary:
      "Add friends and manage who you share memory and Space access with.",
    exampleQueries: ["how do I add a friend", "share my memories with someone"],
    howTo: ["Open Friends", "Add people and manage sharing"],
  },
  {
    tab: "groups",
    category: "memory",
    summary:
      "Create and manage Spaces for agents, chats, and memories, with separate access controls, keys, and transfers between accounts.",
    exampleQueries: [
      "how do I make a second Space",
      "how do I make a second knowledge graph",
      "manage my Space keys",
      "manage my graph keys",
    ],
    howTo: ["Open Settings → Spaces & sharing", "Create or manage Spaces"],
  },
  {
    tab: "feedback",
    category: "account",
    summary:
      "See every bug report, feature request and piece of feedback you've sent the Ditto team, its ticket number (FB-12), whether the team has triaged it and whether engineering has shipped it, and follow up with messages or files.",
    exampleQueries: [
      "has the ditto team looked at my feedback",
      "what happened to FB-3",
      "show my feedback tickets",
      "add a screenshot to my bug report",
      "follow up on the export bug I reported",
    ],
    howTo: [
      "Open Settings → Help & feedback to list your tickets, filter by open, drafts or closed, and open one for its full thread",
      "In chat, ask Ditto to file feedback; it drafts a report you review and send from the card — nothing reaches the team until you send",
      'Ask Ditto to revise a draft ("make the title shorter", "leave out the screenshot") before sending; images in your message are proposed as attachments you can switch off',
      'Ask "has the team addressed FB-12?" — Ditto reads the ticket\'s status and engineering state; use "send a follow-up on FB-12" to add a message',
    ],
  },
  {
    tab: "usage",
    category: "account",
    summary:
      "Manage your balance and plan; provider keys are on Settings → Models. Supported BYOK operations use your provider account with no Ditto markup; Ditto-billed services use their listed price, including the standard 15% service markup.",
    exampleQueries: [
      "how many credits do I have left",
      "check my usage",
      "buy more credits",
      "how does BYOK billing work",
      "why did Ditto charge credits with my key enabled",
    ],
    howTo: [
      "Open Settings → Billing to review your balance and subscription; manage provider keys in Settings → Models",
      "Ditto checks the matching enabled key separately for each supported provider-backed operation",
      "When BYOK is used, your provider's rates, quotas, and charges apply; Ditto adds no markup or credit charge",
      "Operations handled by Ditto, including an available fallback after a direct-provider failure, use your balance at the listed price, including the 15% service markup",
      "An unusable key or unavailable route can stop the operation until you reconnect the key; Ditto Live Mode always uses Ditto billing",
    ],
    keywords: ["byok", "provider key", "markup", "direct billing", "live mode"],
  },
  {
    tab: "receipts",
    category: "account",
    summary:
      "See every call billed to your account, page by page: Ditto-billed spend, calls on your own provider keys, calls Ditto covered, and which authorized app made them.",
    exampleQueries: [
      "show my receipts",
      "what did I spend credits on",
      "which app used my credits",
      "show calls billed to my own keys",
    ],
    howTo: [
      "Open Settings → Billing → Receipts",
      "Filter by billing type (Ditto-billed, your own keys, covered), by app, and by the last 7, 30 or 90 days",
      "Totals per billing type cover the whole window; use Previous and Next to page through individual calls",
    ],
    keywords: ["receipts", "spend", "charges", "usage history", "billing"],
  },
  {
    tab: "referrals",
    category: "account",
    summary:
      "Share your invite link and earn Ditto credits when friends subscribe. Your friend gets credits on their first payment; you get part of your reward then, the rest at day 30 once they have used Ditto on 7 days and connected an app or imported memories, and a Stayed Bonus if they are still subscribed at day 90.",
    exampleQueries: [
      "how do I invite a friend",
      "where is my referral link",
      "how much do I earn for referrals",
      "why is my referral still pending",
    ],
    howTo: [
      "Open Settings → Billing → Referrals",
      "Copy or share your invite link",
      "Check each invite's status and the date of its next payout",
    ],
    keywords: ["referral", "invite", "refer", "credits", "stayed bonus"],
    requires: ["referrals"],
  },
  {
    tab: "apps",
    category: "integrations",
    summary:
      "Browse and connect the full app catalog, alongside chat apps whose history syncs into your memory and GitHub for Ditto Code, so Ditto can act across the services you use.",
    exampleQueries: [
      "connect my Gmail",
      "connect my Telegram",
      "connect my WhatsApp",
      "connect Google Messages and RCS",
      "let Ditto read my Slack",
      "let Ditto use my Google Calendar",
      "connect GitHub",
      "connect Notion",
      "show my connected apps",
      "how do I connect a chat app",
    ],
    howTo: [
      "Open Settings → Connectors",
      "Search or filter the catalog and pick the app you want; its status says whether it is connected",
      "For catalog apps, approve access in Composio's hosted connection flow, then return to Ditto",
      "Open it to connect or change what Ditto can do there (chat apps sync history and can host a /ditto bot; Google exposes per-service tools; GitHub scopes to the repositories you install it on)",
      "Chat apps sync on demand, so press Sync on the row to pull new messages",
      "This page connects apps; to read a connected chat app's chats, pick it under Chat apps in the sidebar",
      "With a large app catalog, Ditto switches to Code Mode automatically to discover and combine tools efficiently",
      "Back in chat, just ask Ditto to use it — e.g. 'add lunch to my calendar tomorrow at noon'",
    ],
    keywords: [
      "apps",
      "composio",
      "integrations",
      "connectors",
      "google",
      "workspace",
      "gmail",
      "calendar",
      "docs",
      "sheets",
      "connect",
      "connections",
      "connectors",
      "chat apps",
      "telegram",
      "whatsapp",
      "google messages",
      "rcs",
      "slack",
      "discord",
      "github",
      "composio",
    ],
  },
  {
    tab: "agents",
    category: "integrations",
    summary:
      "Connect developer agents — Claude Code, OpenClaw, Hermes, and the MCP server — and manage their API keys.",
    exampleQueries: [
      "connect Claude Code",
      "set up the MCP server",
      "create an API key for an agent",
    ],
    howTo: [
      "Open Settings → Connectors → Use Ditto in other apps → Manage agents",
      "Pick an integration and follow setup",
    ],
    keywords: ["claude code", "openclaw", "hermes", "mcp", "api key"],
  },
  {
    tab: "archived",
    category: "chat",
    summary:
      "View, restore, or permanently delete archived agents and conversations.",
    exampleQueries: [
      "restore an archived chat",
      "where are my old conversations",
    ],
    howTo: [
      "Open Settings → Archived",
      "Select Unarchive to restore one, or ••• → Delete forever to remove it for good",
    ],
  },
  {
    tab: "ditto-code",
    category: "code",
    summary:
      "Configure Ditto Code cloud defaults: the coding agent harness and model used for coding tasks. Ditto Code's custom instructions are edited in Instructions & style, and Teleport capsules live in Data controls → Teleport.",
    exampleQueries: [
      "change the coding model",
      "pick a default coding agent",
      "set custom instructions for code tasks",
    ],
    howTo: [
      "Open Settings → Models → Ditto Code",
      "Pick a default coding agent and model",
      "Edit Ditto Code's instructions in Settings → Instructions & style, with Apply to set to Ditto Code",
    ],
  },
  {
    tab: "local-computer",
    availability: "conditional",
    platforms: ["web"],
    constraints: [
      "Only shown inside the Ditto Desktop app (macOS, Windows, and Linux), not on the web or mobile apps.",
    ],
    category: "code",
    summary:
      "Manage Ditto Desktop capabilities on this computer: local project and coding engine setup, local memory indexing and search, Ditto workspace tasks, account linking and Remote Control, local bridges (Obsidian and OmniSynth), and Cloud Browser Network / Ditto Edge.",
    exampleQueries: [
      "change my local project folder",
      "index local files for memory search",
      "configure local coding engines",
      "manage desktop workspace tasks",
      "pair my phone with Ditto Desktop",
      "connect my Obsidian vault",
    ],
    howTo: [
      "Open Settings → On this computer in Ditto Desktop",
      "Use Open Workspace to jump into the local coding workspace, or open any capability drawer to configure it",
      "Use Scan now to refresh local memory indexing",
    ],
    keywords: [
      "on this computer",
      "this computer",
      "desktop",
      "local project",
      "coding engine",
      "local memory",
      "workspace tasks",
      "remote control",
      "tailnet",
      "obsidian",
      "omnisynth",
      "ditto edge",
    ],
  },
  {
    tab: "launcher",
    availability: "conditional",
    platforms: ["web"],
    constraints: ["Only shown inside the Ditto Desktop app on a Mac."],
    category: "code",
    summary:
      "Set up the Mac launcher bar: the shortcut that opens it from any app, whether it suggests terminal commands you run often, and which terminal opens them. Suggestions are learned from your shell history, which stays on the Mac.",
    exampleQueries: [
      "change the launcher shortcut",
      "open Ditto with command space",
      "run a terminal command from the launcher",
      "use Ghostty for launcher commands",
    ],
    howTo: [
      "Open Settings → Launcher in Ditto Desktop on a Mac",
      "Pick a shortcut under Open the launcher",
      "Turn on Suggest commands you run often, then type part of a command in the launcher and press Return to run it without a window, or ⌥ Return to run it in your terminal",
    ],
    keywords: [
      "launcher",
      "shortcut",
      "command space",
      "spotlight",
      "raycast",
      "terminal",
      "shell history",
      "ghostty",
      "iterm",
    ],
  },
  {
    tab: "email-sequences",
    category: "integrations",
    summary:
      "Run cold email outreach from your own Google inboxes. A sequence is a first email and up to nine follow-ups with personalised placeholders. Each inbox keeps to a daily limit that warms up over time and to its sending hours, every email carries a footer and an unsubscribe link, and emails can wait in an approval queue until you approve them.",
    exampleQueries: [
      "how do I send a cold email sequence",
      "set up email outreach",
      "approve my outreach emails",
      "add recipients to a sequence",
      "can Ditto replace Instantly",
    ],
    howTo: [
      "Open Settings → Email sequences",
      "Add a sending inbox (a Google account connected with permission to send)",
      "Create a sequence, set it to Active, then paste recipients with a header row and check the list before adding them",
      "Approve, edit or reject emails in the approval queue",
    ],
    keywords: [
      "cold email",
      "outreach",
      "sequence",
      "follow-up",
      "unsubscribe",
    ],
    requires: ["email_sequences"],
  },
  {
    tab: "workflows",
    category: "code",
    summary:
      "Create and manage workflows. A workflow is work Ditto does for you again and again: you describe the job once, Ditto drafts it as a few plain steps, and it runs when you start it or on a schedule. The page lists every workflow with its schedule and last run, and is where you try, edit, pause, and review runs.",
    exampleQueries: [
      "run something every morning",
      "schedule a daily digest",
      "manage my workflows",
      "where are my workflows",
      "pause a workflow",
      "why didn't my workflow run",
    ],
    howTo: [
      "Open Settings → Workflows, or just ask in chat: Ditto builds the workflow and you choose whether to save it",
      "Press New workflow, describe the job and when it should run, then Draft it — or pick a ready-made workflow below the box",
      "Read the draft as an outline of plain sentences; tap an underlined part or describe a change to adjust it",
      "Press Try it to run it once without posting or sending anything, then Create workflow",
      "Each row has Run now, Pause and Edit; open a workflow to see its run history and each run's result",
      "Full guide with pictures: https://heyditto.ai/docs/workflows",
    ],
    keywords: ["workflows", "automation", "automations", "recurring task"],
  },
  {
    tab: "models",
    category: "models",
    summary:
      "Choose which LLMs Ditto uses for chat, coding, and image generation across 100+ models and many vendors, and add your own provider keys so those models run on your account.",
    exampleQueries: [
      "switch to Claude",
      "use GPT for chat",
      "change my image model",
      "what models can I use",
      "add my OpenAI key",
      "where are my provider keys",
    ],
    howTo: [
      "Open Settings → Models",
      "Pick models per role",
      "Open Your model provider keys to add, enable or remove a key",
    ],
    keywords: [
      "llm",
      "claude",
      "openai",
      "gpt",
      "gemini",
      "anthropic",
      "byok",
      "provider key",
    ],
  },
  {
    tab: "voice",
    category: "voice",
    summary:
      "Choose Fast or Smart Gemini Live mode, then pick and preview Ditto's read-aloud voice from 30+ options.",
    exampleQueries: [
      "change Ditto's voice",
      "set up text to speech",
      "voice settings",
      "change the live voice model",
    ],
    howTo: [
      "Open Settings → General → Voice & audio",
      "Choose Fast or Smart for the next Live mode call",
      "Preview read-aloud voices and pick one",
    ],
  },
  {
    tab: "storage",
    category: "files",
    summary:
      "Connect your own Hippius S3 bucket so new Ditto uploads and generated files are stored in private storage you control.",
    exampleQueries: [
      "set up private storage",
      "connect my Hippius bucket",
      "bring my own storage",
      "store my files privately",
    ],
    howTo: [
      "Open Settings → Privacy & security → Private storage",
      "Create a bucket-scoped Hippius Sub Token with read, write, and delete access",
      "Enter the access key ID, secret access key, bucket, endpoint, and region",
      "Test the connection, then save and enable it for new files",
    ],
    keywords: [
      "hippius",
      "s3",
      "bucket",
      "byo storage",
      "private files",
      "uploads",
    ],
  },
  {
    tab: "mcp",
    category: "integrations",
    summary:
      "Add third-party MCP servers whose tools Ditto can use in chats. Each server can be signed in with OAuth, turned off, edited or removed, and its tools reviewed. Connecting Ditto itself to ChatGPT, Claude, Codex or Cursor is on the Use Ditto in other apps page.",
    exampleQueries: [
      "add an MCP server",
      "connect a custom MCP server",
      "manage MCP tools",
      "reconnect an MCP server",
    ],
    howTo: [
      "Open Settings → Connectors → Custom tools (MCP)",
      "Choose Add server and enter its name and URL",
      "If the server uses OAuth, choose Connect and finish signing in",
      "Expand a server to review its tools, or turn it off without removing it",
    ],
    keywords: [
      "model context protocol",
      "mcp server",
      "custom server",
      "third-party tools",
      "oauth",
      "server",
    ],
  },
  {
    tab: "ditto-mcp",
    category: "integrations",
    summary:
      "Use Ditto from ChatGPT, Claude, Codex, Grok, OpenCode, Cursor, Antigravity and other MCP clients: step-by-step setup for each, the Ditto MCP URL, and your personal MCP API keys. ChatGPT adds Ditto on the web as a custom MCP server with OAuth; what it can do depends on the ChatGPT plan. This is the one place to create and revoke personal MCP keys; the Developer console links here.",
    exampleQueries: [
      "use Ditto in ChatGPT",
      "connect ChatGPT to Ditto",
      "connect Cursor",
      "connect Claude Code to Ditto",
      "where is Ditto's MCP server URL",
      "walk me through MCP connection",
      "how do I set up MCP",
      "create an MCP API key",
    ],
    howTo: [
      "Open Settings → Connectors → Use Ditto in other apps",
      "Pick your app (ChatGPT, Claude, Codex, Grok, OpenCode, Cursor or Antigravity) and the surface you use",
      "Follow its steps: most sign in with OAuth using the Ditto MCP URL; others take an API key",
      "To revoke a key or create a custom-named one, open Manage API keys",
    ],
    keywords: [
      "model context protocol",
      "mcp url",
      "mcp keys",
      // Custom tools (MCP) carries "server" as well, so a question about
      // Ditto's own MCP server is decided by the words that tell the two
      // pages apart, not handed to the third-party page (DITTO-2651).
      "server",
      "chatgpt",
      "cursor",
      "codex",
      "claude",
      "client",
      "connect",
    ],
  },
  {
    tab: "security",
    category: "memory",
    summary:
      "Encrypt a Space's memories in Ditto's database with keys stored separately, check how much is encrypted, and unlock an encrypted Space. Ditto's servers can still decrypt them to answer you; this is not end-to-end encryption.",
    exampleQueries: [
      "how do I encrypt my memories",
      "is my memory encrypted",
      "is Ditto end-to-end encrypted",
      "privacy and security settings",
      "unlock my encrypted space",
    ],
    howTo: [
      "Open Settings → Privacy & security → Encryption",
      "Pick the Space to protect",
      "Set or enter your vault passphrase, then turn on encryption",
    ],
    constraints: [
      "Not end-to-end encryption: Ditto's servers can decrypt encrypted memories to run features, and AI model providers see what is sent to them",
      "Protects the selected Space's memories and search data. Some content isn't covered yet, such as files and chat-app message history; the list is in Settings under About encryption",
      "Once encryption is on, it can't be turned off",
    ],
  },
  {
    tab: "security-keys",
    category: "account",
    summary:
      "Forward a hardware security key (such as a YubiKey) connected to your computer to Ditto's cloud browser with mandatory per-use approval, and manage passkeys used to approve purchases from this computer.",
    exampleQueries: [
      "use my YubiKey in the cloud browser",
      "turn on hardware security keys",
      "add a passkey for purchases",
      "manage my passkeys",
      "hardware security key passthrough",
    ],
    howTo: [
      "Open Settings → Privacy & security → Security keys & passkeys (or /settings?id=security-keys)",
      "Toggle Use hardware security keys in Ditto Desktop on macOS or Windows; you will be prompted to approve each use before your key is touched",
      "Choose Add passkey to register a WebAuthn passkey for approving purchases from this computer",
    ],
    keywords: [
      "security key",
      "hardware security key",
      "yubikey",
      "fido2",
      "webauthn",
      "passkey",
      "passkeys",
      "purchase approval",
    ],
    constraints: [
      "Hardware security key passthrough requires Ditto Desktop on macOS or Windows (not supported on Linux) and always requires explicit per-use approval",
      "Passkeys require a WebAuthn-capable browser or Ditto Desktop",
    ],
  },
  {
    tab: "approvals",
    category: "account",
    summary:
      "Review and revoke standing Always approve grants you created from chat approval cards. Each grant is scoped to one action type and one specific target (such as a recipient, channel, document, or calendar) and revoking it takes effect immediately.",
    exampleQueries: [
      "manage my always approve rules",
      "revoke a standing approval",
      "stop Ditto from auto-approving actions",
      "see what I always approved",
      "turn off always approve for Gmail",
    ],
    howTo: [
      "Open Settings → Privacy & security → Approvals",
      "Review each standing approval's action type, narrow target, and usage count",
      "Choose Revoke on any grant to require an approval card again immediately",
    ],
    keywords: [
      "always approve",
      "standing approvals",
      "standing approval",
      "auto approve",
      "approval cards",
      "revoke approval",
      "tool approvals",
    ],
    constraints: [
      "Standing approvals are never global — each grant only matches the exact action type and target you explicitly allowed after approving it once",
      "Destructive and outbound actions still require explicit approval first before offering Always approve",
    ],
  },
  {
    tab: "secrets",
    category: "account",
    summary:
      "Store API keys, tokens, and website logins that Ditto can use on your behalf, encrypted with a passphrase Ditto never stores.",
    exampleQueries: [
      "add an API key",
      "where do I put my Stripe key",
      "let Ditto log in to a site for me",
      "change my secrets passphrase",
      "who used my API key",
      "stop Ditto from using my key",
    ],
    howTo: [
      "Open Settings → Privacy & security → Secrets",
      "Set a passphrase the first time, and save the recovery code it shows you once",
      "Add a secret with its name and value, then choose where Ditto may use it",
      "Restrict it to certain destinations so it can never be sent anywhere else",
      "Check Recent activity to see every use, and every time Ditto refused one",
    ],
    keywords: [
      "secret",
      "secrets",
      "vault",
      "api key",
      "token",
      "credential",
      "password",
      "passphrase",
      "recovery code",
      "encryption",
      "login",
      "environment variable",
      "env",
    ],
  },
  {
    tab: "consoles",
    category: "account",
    summary:
      "Links to the Admin console (admin.heyditto.ai) for organizations, people, roles, shared Dittos and organization billing, and the Developer console (developer.heyditto.ai) for Ditto Router endpoints, app publishing, dedicated Dittos, agents, and organization and endpoint keys. Personal MCP keys are managed in Settings → Connectors → Use Ditto in other apps. These consoles replaced the app's Companies, App development and Model routing pages.",
    exampleQueries: [
      "create a company",
      "invite someone to my team",
      "create an inference endpoint",
      "publish an app",
      "where did Companies go",
    ],
    howTo: [
      "Open Settings → Developer → Admin consoles",
      "Choose Admin console for organizations and members, or Developer console for Router endpoints, apps, and organization and endpoint keys",
      "Create or revoke your personal MCP keys in Settings → Connectors → Use Ditto in other apps",
      "The console opens in a new tab, signed in with the same account",
    ],
    keywords: [
      "admin console",
      "developer console",
      "company",
      "team",
      "organization",
      "org",
      "members",
      "router",
      "ditto router",
      "endpoint",
      "inference",
      "publish",
      "api key",
    ],
  },
  {
    tab: "import",
    category: "memory",
    summary:
      "Import your memory from other assistants — Claude, ChatGPT, Gemini, Notion, Readwise, or pasted JSON.",
    exampleQueries: [
      "import my ChatGPT history",
      "bring my memories from Claude",
      "import from Notion",
    ],
    howTo: [
      "Open Settings → Data controls → Import",
      "Pick a source (Claude, ChatGPT, Gemini, Notion, Readwise) or drop a folder/zip",
      "Let Ditto parse it and preview what will be added",
      "Resolve any conflicts, then commit the import",
    ],
    keywords: ["passport", "chatgpt", "claude", "gemini", "notion", "readwise"],
  },
  {
    tab: "passport",
    category: "memory",
    summary:
      "Export your entire memory graph as a signed, portable ZIP you can verify or move to another account.",
    exampleQueries: [
      "export my memories",
      "back up my data",
      "download my memory graph",
    ],
    howTo: [
      "Open Settings → Data controls → Export & backup",
      "Click Export — Ditto packages your memories, subjects, and links",
      "Download the signed ZIP when it's ready",
      "Keep it as a backup, verify it, or import it into another account",
    ],
    keywords: ["backup", "export", "download", "portable"],
  },
  {
    tab: "teleport",
    category: "files",
    summary:
      "Manage Teleport capsules that move coding sessions and repositories between your machines and Ditto Cloud: inspect generations and verified mirrors, resume a capsule in Ditto Code, and confirm before offloading.",
    exampleQueries: [
      "show my teleport capsules",
      "teleport my project to the cloud",
      "resume my coding session in ditto code",
      "offload this repo to free disk space",
    ],
    howTo: [
      "Open Settings → Data controls → Teleport",
      "Run npx -y @heyditto/cli teleport in the project folder (Hero plan)",
      "Click Open in Ditto Code to resume a capsule in the cloud, or offload once mirrors show verified",
    ],
    keywords: [
      "teleport",
      "capsule",
      "offload",
      "cloud session",
      "backup my repo",
      "move my project",
    ],
  },
  {
    tab: "dev",
    availability: "internal",
    constraints: [
      "Environment switching is for development and testing, not a customer product capability.",
    ],
    category: "account",
    summary:
      "Developer-only: switch the API base for testing against different environments.",
    exampleQueries: ["change the API base", "point at staging"],
    howTo: ["Open Settings → Developer → Dev", "Select an API base"],
    requires: ["dev-mode"],
  },
  {
    tab: "about",
    category: "account",
    summary: "App version, build info, and credits.",
    exampleQueries: ["what version am I on", "about Ditto"],
    howTo: ["Open Settings → Help & feedback → About"],
  },
  {
    tab: "danger",
    category: "account",
    summary:
      "Danger zone — merge two of your Ditto accounts into one, merge two of your Spaces, or permanently delete your account.",
    exampleQueries: [
      "delete my account",
      "close my account",
      "merge accounts",
      "merge my two Ditto accounts",
      "combine my Gmail and work accounts",
      "merge spaces",
      "combine two Spaces into one",
    ],
    howTo: [
      "Open Settings → Account → Merge or delete account",
      "To merge accounts, choose Merge accounts, pick which account keeps everything, choose where each Space goes, then type the email of the account being merged away (the one that is deleted) to confirm; the other account approves too",
      "To merge Spaces, choose Merge Spaces, pick the Space to merge and the Space it goes into, then type its name to confirm",
      "To delete the account, choose Delete account",
    ],
    constraints: [
      "Both accounts approve an account merge, each with its own sign-in; the merged account is then deleted and can't be restored.",
      "Connected apps, API and MCP keys, vault secrets, team memberships and the plan don't move with an account merge.",
      "Deleting an account, or merging it away, doesn't cancel an App Store or Google Play subscription. Cancel it in the store too, or the store keeps charging for it.",
      "Team Spaces can't be merged. Encrypted Spaces merge and stay encrypted: a Space an encrypted Space merges into becomes encrypted too.",
    ],
  },
]

/**
 * Fully-authored capabilities with no Settings-tab backing: agent abilities,
 * integrations, and in-chat actions. These describe what Ditto can DO in a
 * conversation, phrased the way a user would ask about them.
 */
export const curatedCapabilities: AuthoredCapability[] = [
  // --- Agent abilities (things Ditto does in chat) ---
  {
    id: "agent.manage-billing",
    title: "Review billing in chat",
    summary:
      "Ditto can show current usage, compare account plans, and open credit purchase or auto-top-up controls in chat. You review current prices and authorize payments yourself.",
    category: "account",
    kind: "agent-tool",
    deepLink: "/settings/usage",
    exampleQueries: [
      "show my usage and remaining credits",
      "compare plans for my account",
      "help me buy credits",
      "help me set an auto-top-up budget",
    ],
    howTo: [
      "Ask Ditto to show billing for your current personal or org workspace",
      "Review the refreshed account usage, prices and billing permissions",
      "Choose a plan or credit amount and confirm its terms in the local billing controls",
    ],
    keywords: [
      "manage_billing",
      "billing",
      "credits",
      "plans",
      "auto-top-up",
      "usage",
    ],
    requires: ["authenticated"],
  },
  {
    id: "agent.image-generation",
    title: "Generate images",
    summary:
      "Ditto can create images from a text description, right inside the chat.",
    category: "chat",
    kind: "agent-tool",
    exampleQueries: [
      "draw me a picture of a fox",
      "generate an image",
      "make a logo for my app",
      "can you create images",
    ],
    howTo: ["Just ask Ditto to draw or generate an image in chat"],
    keywords: ["draw", "picture", "art", "dall-e", "illustration"],
  },
  {
    id: "agent.image-edit",
    title: "Edit images",
    summary:
      "Ditto can refine an existing image — change colors, add or remove elements, adjust composition — instead of regenerating it from scratch.",
    category: "chat",
    kind: "agent-tool",
    exampleQueries: [
      "add a blue border to that image",
      "remove the background",
      "make the sky more colorful",
      "edit this image",
    ],
    howTo: ["Ask Ditto to change an image it just made or one you uploaded"],
    keywords: ["edit", "modify", "refine", "image", "restyle"],
  },
  {
    id: "agent.web-search",
    title: "Search the web",
    summary:
      "Ditto can search the web for current information and cite what it finds.",
    category: "chat",
    kind: "agent-tool",
    exampleQueries: [
      "can you search the web",
      "look up the latest news on",
      "find current information about",
    ],
    howTo: [
      "Ask a question that needs up-to-date info; Ditto searches as needed",
    ],
    keywords: ["search", "internet", "browse", "current", "news"],
  },
  {
    id: "agent.code-jobs",
    title: "Run code tasks (Ditto Code)",
    summary:
      "Hand Ditto a coding task and it runs an autonomous agent job — refactor a folder, build an app, add tests, or audit a repo. Ask for a one-off and it runs once, for you to approve; ask for something repeatable or scheduled and Ditto puts the same coding agent inside a workflow instead, so it can re-run, run on a timer, or fan out across several agents at once.",
    category: "code",
    kind: "agent-tool",
    deepLink: "/settings/ditto-code",
    exampleQueries: [
      "refactor this folder",
      "build me a web app",
      "add tests to my repo",
      "can you write and run code",
      "run this code task every week",
    ],
    howTo: [
      "Ask in chat (e.g. 'refactor this folder') or open Tasks",
      "Describe the task; optionally pick a GitHub repo to work in",
      "Ditto returns an approval card with the plan and an estimated cost",
      "Click Approve to start it, then watch live progress in Tasks",
      "For work that should repeat, run on a schedule, or split across several agents, ask for it as a workflow — the coding agent becomes one step of it",
    ],
    keywords: [
      "coding",
      "agent",
      "refactor",
      "build app",
      "tests",
      "github",
      "one-off",
    ],
  },
  {
    id: "agent.workflows",
    title: "Run a team of agents in parallel",
    summary:
      "For bigger one-off jobs Ditto can dispatch several Ditto Code agents at once and merge their results — e.g. a security + performance + correctness audit, or building schema + backend + frontend together. This is a single parallel job on the Tasks surface: it runs once, now. The same parallel coding agents can instead be one step of a saved workflow when the work should be re-runnable or scheduled (see 'Build a workflow by describing it'); the agents are identical, only what orchestrates them differs.",
    category: "code",
    kind: "agent-tool",
    // Deliberately avoids the bare word "workflow" in its queries/keywords: that
    // vocabulary belongs to the saved Workflows surface (agent.recipes), and two
    // capabilities competing for the same phrasing makes capability search — and
    // therefore Ditto's routing — ambiguous.
    exampleQueries: [
      "run a parallel audit",
      "build an app with multiple workers",
      "research this from several angles",
      "use a team of agents on this",
    ],
    howTo: ["Start a parallel agent job from the Tasks surface"],
    keywords: [
      "parallel",
      "multi-agent",
      "agent team",
      "orchestrate",
      "fan out",
      "audit",
    ],
  },
  {
    id: "agent.automations",
    title: "Run a workflow on a schedule",
    summary:
      "A workflow can run only when you start it, once at a set time, or on a repeating schedule (hourly, daily, weekly, monthly, or custom) in your timezone. Say when in the same sentence as the job and Ditto fills the schedule in. Scheduled runs happen without you; anything that sends, posts or deletes waits for your approval unless you allowed it when you saved the workflow.",
    category: "code",
    kind: "agent-tool",
    deepLink: "/settings/workflows",
    exampleQueries: [
      "every morning summarize my memories",
      "check the news for me daily",
      "remind me weekly with a report",
      "schedule this to run at 8am",
      "run my weekly report on Mondays instead",
      "stop running that automatically",
    ],
    howTo: [
      "Ask in chat, for example 'every weekday at 8, send me a briefing on X': the card Ditto returns has the steps and the schedule on it",
      "Or set it under When it runs in the workflow editor: Only when I start it, Once at a time, or On a schedule",
      "Change the schedule later by asking in chat or with Edit on the Workflows page; Pause stops scheduled runs without deleting anything",
      "A schedule can fire at most every 10 minutes; times are in your device's timezone",
      "Full guide: https://heyditto.ai/docs/workflow-schedules-and-runs",
    ],
    keywords: [
      "schedule",
      "cron",
      "recurring",
      "daily",
      "weekly",
      "digest",
      "unattended",
      "pause",
    ],
  },
  {
    id: "agent.recipes",
    title: "Build a workflow by describing it",
    summary:
      "Describe a job in plain words, in chat or on the Workflows page, and Ditto drafts the workflow: steps that gather what is needed (from the web, your memories, or your connected apps), a step where Ditto thinks and writes, and a step that delivers the result. You read it as an outline of sentences, try it once, and save it. More involved flows can branch, loop, or run steps side by side.",
    category: "code",
    kind: "agent-tool",
    deepLink: "/settings/workflows",
    exampleQueries: [
      "build a workflow that researches then reports",
      "gather data, summarize it, then save it",
      "make me a workflow",
      "create a workflow from this chat",
      "design a multi-step workflow for me",
      "add a step to my morning digest",
      "change that workflow to post to Slack instead",
    ],
    howTo: [
      "In chat: ask for the workflow. Ditto builds it and shows it on a card with Save workflow, Edit and Don't save",
      "On the Workflows page: New workflow, describe it, Draft it. Ditto shows its plan while it drafts",
      "To change a draft, tap an underlined part of the outline or describe the change; for a saved workflow, ask in chat and the edit is applied with Undo",
      "If the job needs an app that is not connected, Ditto says so and offers Connect instead of drafting something else",
      "Branches, loops and hand-written steps live under More options and the graph editor",
      "Full guide: https://heyditto.ai/docs/creating-workflows",
    ],
    keywords: [
      "workflow",
      "workflows",
      "multi-step",
      "pipeline",
      "steps",
      "outline",
      "draft",
      "branch",
      "loop",
      "graph",
    ],
  },
  {
    id: "action.workflow-templates",
    title: "Start from a ready-made workflow",
    summary:
      "The New workflow screen lists ready-made workflows by category: Everyday, Work, Home & family, Money, Health & habits, Learning, Small business, Creators, Research & writing, and For developers. Picking one opens it as an outline you can change before saving.",
    category: "code",
    kind: "action",
    deepLink: "/settings/workflows",
    exampleQueries: [
      "workflow templates",
      "show me example workflows",
      "what workflows can I start from",
      "morning brief workflow",
      "weekly meal plan workflow",
    ],
    howTo: [
      "Open Workflows and press New workflow",
      "Browse a category or search under 'Or start from a ready-made one'",
      "Pick one: it opens as an outline with its schedule filled in",
      "Change anything you like, Try it, then Create workflow",
    ],
    keywords: ["template", "templates", "ready-made", "starter", "examples"],
  },
  {
    id: "action.workflow-from-chat",
    requires: ["feature:workflow_from_chat"],
    title: "Save a chat as a workflow",
    summary:
      "When Ditto has just done a task you will want again, you can turn that chat into a workflow. Ditto offers it under longer answers, and Save as workflow is also on the row above any reply. The draft opens for you to review, try and create.",
    category: "code",
    kind: "action",
    deepLink: "/settings/workflows",
    exampleQueries: [
      "save this as a workflow",
      "do this again every week",
      "turn this chat into a workflow",
      "make this repeatable",
    ],
    howTo: [
      "Do the task in chat once so Ditto knows what a good result looks like",
      "Press Save as workflow above or under the answer when it is offered (this is still rolling out), or just say 'save this as a workflow'",
      "Review the draft that opens, press Try it, then Create workflow",
      "After its first real run Ditto checks the result against what the chat produced and tells you if it fell short",
    ],
    keywords: ["save as workflow", "repeat", "again", "from chat"],
  },
  {
    id: "action.workflow-try",
    title: "Try a workflow before it runs for real",
    summary:
      "Try it runs a workflow once, right now, without posting or sending anything, and it is free. You see how the try went, what each step came back with, and a suggested fix when something fell short. Anything that would send or post is held back and listed.",
    category: "code",
    kind: "action",
    deepLink: "/settings/workflows",
    exampleQueries: [
      "test my workflow",
      "try a workflow without sending anything",
      "dry run a workflow",
      "does my workflow work",
    ],
    howTo: [
      "Open the workflow's draft or press Edit on a saved one",
      "Press Try it; fill in any value the try asks for. You get 5 tries a day",
      "Read the line that says how it went, and open Show what happened for each step",
      "Use the fix Ditto offers, change something yourself, or press Create workflow",
    ],
    keywords: ["try", "test", "dry run", "rehearsal", "preview"],
  },
  {
    id: "action.workflow-runs",
    title: "See a workflow's runs and results",
    summary:
      "Every run of a workflow is kept. A run's page shows how long it took, who or what started it, the result at the top, and each step with what it returned; the workflow's page lists its run history with the cost of each run. A run that fails says which step stopped and why.",
    category: "code",
    kind: "action",
    deepLink: "/settings/workflows",
    exampleQueries: [
      "did my workflow run",
      "show my workflow results",
      "why did my workflow fail",
      "how much did that workflow run cost",
      "run my workflow now",
    ],
    howTo: [
      "Press Run now on a workflow to start a run and watch its steps finish",
      "Open the workflow, then a row under Run history, to read an earlier run",
      "Show data on a step shows exactly what it returned",
      "If a run failed, ask Ditto in chat to fix the workflow: it is given the error from that run. A run that found nothing has a Fix it button",
      "Full guide: https://heyditto.ai/docs/workflow-schedules-and-runs",
    ],
    keywords: ["run history", "runs", "results", "failed", "run now", "cost"],
  },
  {
    id: "action.workflow-questions",
    title: "A workflow that asks you questions",
    summary:
      "A workflow can stop partway and ask you something before it carries on: a short answer, a few sentences, a choice from a list, yes or no, a date or a number. The questions come as one form. The run waits, marked Waiting for your answer, and continues from the next step as soon as you send your answers, which the later steps then use.",
    category: "code",
    kind: "action",
    deepLink: "/settings/workflows",
    exampleQueries: [
      "can a workflow ask me a question",
      "make the workflow ask me before it writes",
      "my workflow is waiting for my answer",
      "where do I answer a workflow's question",
      "ask me how my week went, then write my review",
    ],
    howTo: [
      "Say what it should ask when you describe the workflow, for example 'ask me what went well this week, then write my review', or start from a ready-made one such as Weekly review, with a few questions",
      "When a run reaches the question, answer in the form: on the run's card in the chat you started it from, on the run's page, or from the alert under the bell",
      "Questions marked with * need an answer before Send answer works; the others can be left blank",
      "Until you answer, the run stays paused. Alerts for this are under Notifications → Workflows waiting on you",
      "Full guide: https://heyditto.ai/docs/workflow-questions",
    ],
    keywords: [
      "question",
      "questions",
      "ask me",
      "form",
      "answer",
      "waiting for your answer",
      "interview",
    ],
  },
  {
    id: "action.workflow-run-in-chat",
    title: "Run a workflow from a chat",
    summary:
      "Start any saved workflow without leaving the conversation: type @ in the message box, pick it under Run a workflow, and send. Picking it is your go-ahead, so it starts straight away. Ditto's reply carries a card that follows the run: the step it is on, any question it asks, and the result when it finishes.",
    category: "code",
    kind: "action",
    deepLink: "/settings/workflows",
    exampleQueries: [
      "how do I run a workflow from a chat",
      "start my workflow here",
      "run my weekly review in this chat",
      "what does typing @ do",
      "mention a workflow in a message",
    ],
    howTo: [
      "Type @ in the message box; saved workflows are listed first, under Run a workflow. Keep typing to narrow the list",
      "Pick one and send the message. You can add a line of context in the same message",
      "The card in the reply shows the run as it goes and asks its questions right there; Open run goes to the full run page",
      "You can also just ask, 'run my morning brief': Ditto then shows the workflow with a Run now button instead of starting it for you",
      "Drafts are not listed, and the list has no workflows in Code mode or a temporary chat",
      "Full guide: https://heyditto.ai/docs/workflows-in-chat",
    ],
    keywords: [
      "@",
      "mention",
      "at sign",
      "run in chat",
      "start a workflow",
      "run card",
      "picker",
    ],
  },
  {
    id: "about.workflow-guides",
    title: "What a guide is",
    summary:
      "A guide is a workflow that runs as a conversation instead of as fixed steps. It holds one set of instructions, and when you start it Ditto follows them with you in a chat, asking as it goes. Use one for work that depends on your answers along the way, such as planning a trip or preparing for a meeting.",
    category: "about",
    kind: "concept",
    deepLink: "/settings/workflows",
    exampleQueries: [
      "what is a guide",
      "what's the difference between a guide and a workflow",
      "start a guide",
      "make this workflow a conversation",
      "why does my guide have no runs",
    ],
    howTo: [
      "Start a guide from its page with Start in a chat, or from any chat by typing @ and its name",
      "The chat shows a Guide started marker; from there Ditto follows the guide's instructions until the task is done",
      "A guide's page shows its instructions under What Ditto follows. It has no run history, because the conversation is the run",
      "To make one, set When it runs to In a chat, as a conversation in the workflow editor (offered for a workflow with a single step where Ditto thinks), or import a skill",
      "A guide does not run on a schedule. Anything that sends, posts or deletes still asks you first",
      "Full guide: https://heyditto.ai/docs/workflows-in-chat",
    ],
    keywords: [
      "guide",
      "guides",
      "conversation",
      "start in a chat",
      "instructions",
      "coach",
    ],
  },
  {
    id: "action.workflow-import-skill",
    title: "Import a skill as a workflow",
    summary:
      "Have a skill written for Claude or another AI agent (a SKILL.md file)? Ditto turns it into a workflow that does the same job. Where the job fits fixed steps it becomes an ordinary workflow, with what the skill asks as a form; where it is a conversation it becomes a guide you start in a chat. Ditto tells you which, and what was not brought over, before anything is saved.",
    category: "code",
    kind: "action",
    deepLink: "/settings/workflows",
    exampleQueries: [
      "can I import a Claude skill",
      "import a SKILL.md",
      "use my agent skill in Ditto",
      "turn a skill into a workflow",
      "bring my skills over from Claude",
    ],
    howTo: [
      "Open Workflows, press New workflow, and find Or import a skill below the ready-made workflows",
      "Press Import a skill, then paste the contents of the skill's SKILL.md or use Choose a file (text or Markdown, up to 64 KB), and press Import",
      "Read the result: it is either ready as a workflow, with a What changes list, or will run as a guide in chat",
      "Not brought over lists what the import leaves behind: files the skill refers to, and code it tells the agent to run",
      "Press Review it to open it in the editor, then try it and create it like any other draft. A skill that became a workflow can be kept as a guide instead",
      "Full guide: https://heyditto.ai/docs/importing-skills",
    ],
    keywords: [
      "skill",
      "skills",
      "SKILL.md",
      "import",
      "Claude skill",
      "agent skill",
    ],
  },
  {
    id: "about.workflows",
    title: "How workflows work",
    summary:
      "A workflow is a saved job Ditto can do again: a short list of steps, each either gathering something, having Ditto think and write, or delivering a result. Ditto writes the steps from your description, so you never have to. It can use the web, your memories, and the apps you have connected, and it runs when you start it or on a schedule.",
    category: "about",
    kind: "concept",
    deepLink: "/settings/workflows",
    exampleQueries: [
      "what is a workflow",
      "what can workflows do",
      "how do workflows work",
      "can you automate things for me",
      "what's the difference between a workflow and a chat",
    ],
    howTo: [
      "A chat does something once; a workflow does it again whenever you start it or on a schedule",
      "You describe the job; Ditto drafts the steps and shows them as plain sentences you can change",
      "Reading (the web, your memories, a connected app), saving a memory or file, and alerting you in Ditto run on their own; sending, posting, or changing something in a connected app waits for your approval unless you allowed it when saving",
      "Steps where Ditto thinks use the Auto model unless you pick one; a real run is paid from your credits and shows what it cost, and trying is free",
      "Results show up on the workflow's run page, and can also be emailed, posted, saved to Files, or sent as an alert in Ditto",
      "Full guide with pictures: https://heyditto.ai/docs/workflows",
    ],
    keywords: [
      "workflow",
      "workflows",
      "automation",
      "automate",
      "recurring",
      "what is",
    ],
  },
  {
    id: "about.workflow-approvals",
    title: "Why a workflow waits for approval",
    summary:
      "Ditto does not send, post, or change things in your connected apps on its own unless you said it may. When you save a workflow, Ditto lists what it would do without asking; allow it and scheduled runs finish by themselves, otherwise each run waits at that step until you approve.",
    category: "about",
    kind: "concept",
    deepLink: "/settings/workflows",
    exampleQueries: [
      "why is my workflow waiting",
      "why did my workflow pause",
      "approve a workflow step",
      "let my workflow send email without asking",
      "is it safe to let a workflow run on its own",
    ],
    howTo: [
      "When saving from chat, the card has a ticked box, 'Let it run these without asking each time', naming each thing; the editor lists the same under 'Runs on its own without asking'",
      "A run that is waiting shows on the Workflows page as 'Needs you'; open it and press Apply, Always allow or Reject. An unanswered approval expires after 7 days",
      "A try never sends or posts anything: held actions are listed instead",
      "Change what a step may do on its own later with Edit → More options → Ask first",
    ],
    keywords: ["approval", "approve", "paused", "waiting", "permission"],
  },
  {
    id: "about.code-mode",
    title: "How Code Mode works",
    summary:
      "Code Mode lets Ditto call your tools from a small sandboxed JavaScript program instead of one-at-a-time tool calls — it searches your tool catalog on demand, chains many calls in one pass, and keeps prompts small even with hundreds of connected tools. It also powers script steps in workflows.",
    category: "about",
    kind: "concept",
    exampleQueries: [
      "what is code mode",
      "how does ditto handle lots of tools",
      "why is ditto writing javascript",
    ],
    howTo: [
      "Ditto switches to Code Mode automatically once you connect a large tool catalog",
      "Browse the tool reference beside the script editors in Workflows",
      "Workflow script steps always run in the same sandbox — deterministic and free per run",
    ],
    keywords: ["code mode", "sandbox", "scripts", "tools", "scaling", "mcp"],
  },
  // --- Memory surfaces ---
  {
    id: "memory.automatic",
    title: "Automatic memory",
    summary:
      "Ditto remembers what matters from your conversations and recalls it later — no manual saving needed.",
    category: "memory",
    kind: "agent-tool",
    exampleQueries: [
      "do you remember me",
      "what do you know about me",
      "how does memory work",
    ],
    howTo: ["Just chat — Ditto extracts and recalls memories automatically"],
    keywords: ["remember", "recall", "context"],
  },
  {
    id: "memory.atlas",
    title: "Memory map (Atlas)",
    summary: "A visual knowledge graph of your memories and how they connect.",
    category: "memory",
    kind: "screen",
    deepLink: "/memories/map",
    exampleQueries: [
      "show me my memory map",
      "visualize my knowledge graph",
      "see how my memories connect",
    ],
    howTo: ["Open the Memories surface → Map"],
    keywords: ["graph", "visualization", "atlas", "map"],
  },
  {
    id: "memory.subjects",
    title: "Browse memory subjects",
    summary:
      "Browse, edit, and manage the subjects/topics Ditto has learned about you.",
    category: "memory",
    kind: "screen",
    deepLink: "/memories/subjects",
    exampleQueries: ["browse my memory subjects", "edit what Ditto knows"],
    howTo: ["Open the Memories surface → Subjects"],
    keywords: ["topics", "subjects"],
  },
  {
    id: "memory.insights",
    title: "Memory insights",
    summary:
      "AI-generated insights about your memories — themes, distinctive topics, and activity patterns.",
    category: "memory",
    kind: "screen",
    deepLink: "/memories/insights",
    exampleQueries: [
      "show me insights about my memories",
      "what are my themes",
    ],
    howTo: ["Open the Memories surface → Insights"],
    keywords: ["analytics", "themes", "patterns"],
  },
  // --- Google integrations (each tool, deep-linked to the Apps tab) ---
  {
    id: "integration.gmail",
    title: "Gmail",
    summary: "Once connected, Ditto can draft and send emails for you.",
    category: "integrations",
    kind: "integration",
    deepLink: "/settings/apps",
    exampleQueries: ["send an email", "can you email someone for me"],
    howTo: [
      "Open Settings → Connectors and toggle Gmail on",
      "Approve access in the Google sign-in popup",
      "In chat, ask Ditto to draft or send an email — it'll show you before sending",
    ],
    keywords: ["email", "mail", "google", "connect"],
    requires: ["gmail-connected"],
  },
  {
    id: "integration.calendar",
    title: "Google Calendar",
    summary:
      "Once connected, Ditto can list, create, update, and search your calendar events.",
    category: "integrations",
    kind: "integration",
    deepLink: "/settings/apps",
    exampleQueries: [
      "add an event to my calendar",
      "what's on my calendar",
      "schedule a meeting",
    ],
    howTo: [
      "Open Settings → Connectors and toggle Google Calendar on",
      "Approve access in the Google sign-in popup",
      "Ask Ditto things like 'what's on my calendar Friday?' or 'schedule a 3pm sync tomorrow'",
    ],
    keywords: ["events", "schedule", "google", "connect"],
    requires: ["calendar-connected"],
  },
  {
    id: "integration.docs",
    title: "Google Docs",
    summary:
      "Once connected, Ditto can create, read, update, and search your Google Docs.",
    category: "integrations",
    kind: "integration",
    deepLink: "/settings/apps",
    exampleQueries: ["create a Google Doc", "summarize my doc"],
    howTo: ["Connect Docs in Settings → Connectors"],
    keywords: ["documents", "google"],
    requires: ["docs-connected"],
  },
  {
    id: "integration.sheets",
    title: "Google Sheets",
    summary:
      "Once connected, Ditto can create, read, update, and search your spreadsheets.",
    category: "integrations",
    kind: "integration",
    deepLink: "/settings/apps",
    exampleQueries: ["make a spreadsheet", "update my sheet"],
    howTo: ["Connect Sheets in Settings → Connectors"],
    keywords: ["spreadsheets", "google"],
    requires: ["sheets-connected"],
  },
  {
    id: "integration.github",
    title: "GitHub",
    summary:
      "Connect GitHub so Ditto Code can read your repos and run coding tasks against them.",
    category: "integrations",
    kind: "integration",
    deepLink: "/settings/apps",
    exampleQueries: ["connect my GitHub", "let Ditto work on my repo"],
    howTo: [
      "Open Settings → Connectors and connect GitHub",
      "Authorize Ditto for the repos you want it to work on",
      "Start a Ditto Code task and pick the repo (or paste its github.com URL in chat)",
      "Review and approve the task card to let it run",
    ],
    keywords: ["repo", "repository", "git", "connect"],
    requires: ["github-connected"],
  },
  // --- In-chat actions ---
  {
    id: "action.attach-files",
    title: "Attach images, PDFs, and audio",
    summary:
      "Drop in images, PDFs, markdown, or audio files and ask Ditto about them.",
    category: "chat",
    kind: "action",
    exampleQueries: [
      "can I upload a PDF",
      "analyze this image",
      "summarize this document",
    ],
    howTo: ["Use the attachment button in the message box to add files"],
    keywords: ["upload", "image", "pdf", "document", "multimodal"],
  },
  {
    id: "action.voice-input",
    title: "Voice input",
    summary: "Speak instead of typing — Ditto transcribes your voice to text.",
    category: "voice",
    kind: "action",
    exampleQueries: [
      "can I talk to Ditto",
      "use my microphone",
      "voice to text",
    ],
    howTo: ["Tap the microphone in the message box and speak"],
    keywords: ["microphone", "mic", "dictate", "speech"],
  },
  {
    id: "action.read-aloud",
    title: "Read responses aloud",
    summary: "Have Ditto read its replies out loud in a voice you choose.",
    category: "voice",
    kind: "action",
    deepLink: "/settings/voice",
    exampleQueries: ["read this out loud", "text to speech"],
    howTo: [
      "Use the read-aloud control on a message; pick a voice in Settings → Voice & audio",
    ],
    keywords: ["tts", "speak", "audio"],
  },
  {
    id: "action.model-switch",
    title: "Switch models",
    summary:
      "Change which AI model answers — per chat or per role — from 100+ options.",
    category: "models",
    kind: "action",
    deepLink: "/settings/models",
    exampleQueries: [
      "switch the model",
      "use a different AI",
      "change to Claude",
    ],
    howTo: ["Use the model switcher in the chat, or Settings → Models"],
    keywords: ["model", "llm", "claude", "gpt", "gemini"],
  },
  {
    id: "action.auto-model",
    title: "Auto model",
    summary:
      "Let Ditto pick the model for each message instead of choosing one yourself. Ditto judges how demanding the message is and answers with the fastest model that can handle it. Three levels: Quick (fastest and cheapest, steps up only for hard questions), Balanced (a stronger model for everyday work), Thorough (the strongest model for hard questions; slowest and costs the most). You pay for the model that answered, and every reply shows which model Auto picked and why. Also available per step in workflows.",
    category: "models",
    kind: "action",
    exampleQueries: [
      "what is auto mode",
      "pick the best model for me",
      "which model answered this",
      "why did Ditto use a different model",
      "how do I turn off auto",
    ],
    howTo: [
      "Open the model switcher in the chat and pick Auto, or go straight to Quick, Balanced or Thorough",
      "Open 'How Auto works' under Auto in Settings, Models for the details",
      "See which model Auto picked beside each reply's cost; open the cost line for the reason, cost and time",
      "When Auto uses the strongest model, a notice says the reply will be slower and cost more; 'Don't show again' turns the notice off",
      "Pick a model from the list to stop using Auto",
      "In a workflow, open the graph editor, select a step, and pick Auto under Model",
    ],
    keywords: ["auto", "automatic", "routing", "quick", "balanced", "thorough"],
  },
  {
    // NOTE: keep the bare word "artifacts" out of this TITLE. The backend
    // injects capability titles into the system prompt, and a backend test
    // (TestBuildSystemPromptAndConversationMatchesArtifactsPromptToToolAvailability)
    // asserts "artifacts" only appears when the artifacts tool is enabled. The
    // word is fine in the summary/keywords (those aren't in the prompt index).
    id: "action.artifacts",
    title: "Library",
    summary:
      "Browse, edit, share, and download files Ditto generates or you upload — code, docs, images, and agent outputs (artifacts).",
    category: "files",
    kind: "screen",
    deepLink: "/files",
    exampleQueries: [
      "where are my files",
      "show my artifacts",
      "share a file",
      "edit the code Ditto wrote",
    ],
    howTo: ["Open Library from the sidebar to browse and manage files"],
    keywords: [
      "library",
      "documents",
      "files",
      "artifacts",
      "code",
      "download",
      "share",
    ],
  },
  {
    id: "action.remove-agent",
    title: "Delete or archive an agent",
    summary:
      "Remove an agent you made. Delete agent permanently removes the agent and its messages. Archive agent only takes it out of your list and keeps everything, so you can restore it later.",
    category: "chat",
    kind: "action",
    deepLink: "/chat/archive",
    exampleQueries: [
      "how do I delete you",
      "delete a custom agent",
      "remove an agent I created",
      "get rid of an agent",
      "archive an agent",
    ],
    howTo: [
      "Find the agent in the sidebar's agent list",
      "On a phone, touch and hold the agent. On a computer, select ••• next to its name or right-click it",
      "Choose Delete agent, then Delete forever to confirm",
      "To keep its messages, choose Archive agent instead. Restore it later from Settings → Archived",
      "If the menu has no Delete agent, update the app, or archive the agent and then choose ••• → Delete forever in Settings → Archived",
    ],
    keywords: ["agent", "bot", "delete", "remove", "archive", "custom agent"],
    constraints: [
      "Deleting an agent can't be undone. It also removes what Ditto remembers from that agent's messages.",
      "Ditto itself, the main agent, can't be deleted or archived.",
      "In a shared Space, only people who can edit the Space can delete its agents.",
    ],
  },
  {
    id: "action.threads",
    title: "Multiple conversations",
    summary:
      "Run separate chat threads, name them, switch between them, and archive ones you're done with.",
    category: "chat",
    kind: "action",
    exampleQueries: [
      "start a new chat",
      "switch conversations",
      "rename this thread",
    ],
    howTo: ["Use the sidebar to create, rename, switch, or archive threads"],
    keywords: ["conversation", "thread", "session", "sidebar"],
  },
  {
    id: "screen.chat-app-chats",
    title: "Your connected chat apps' chats",
    summary:
      "Read and reply to your Telegram, WhatsApp, Slack, Discord, Google Messages and GroupMe chats inside Ditto once the app is connected.",
    category: "chat",
    kind: "screen",
    exampleQueries: [
      "where are my Telegram chats",
      "open my WhatsApp chats",
      "show my Slack messages",
      "find my connected app chats",
      "where did my Telegram chats go",
    ],
    howTo: [
      "Open the sidebar and pick the app under Chat apps, just below Ditto and above your agents",
      "Or open the Apps menu (the grid button at the top of the sidebar) and pick the app",
      "An app appears there once it is connected and has synced chats; connect a new one in Settings → Connectors",
    ],
    keywords: [
      "telegram",
      "whatsapp",
      "slack",
      "discord",
      "google messages",
      "groupme",
      "chat apps",
      "connected chats",
      "messages",
      "sidebar",
    ],
  },
  {
    id: "discovery.quick-search",
    title: "Quick Search (⌘K)",
    summary:
      "Press ⌘K to jump to any thread, setting, memory, subject, or feature.",
    category: "discovery",
    kind: "action",
    exampleQueries: ["how do I search", "command palette", "find a setting"],
    howTo: ["Press ⌘K (Ctrl+K) anywhere and start typing"],
    keywords: ["cmd+k", "ctrl+k", "palette", "search"],
  },
  {
    id: "discovery.keyboard-shortcuts",
    title: "Keyboard shortcuts",
    summary:
      "See the full list of keyboard shortcuts for moving around Ditto fast.",
    category: "discovery",
    kind: "action",
    exampleQueries: [
      "what are the keyboard shortcuts",
      "show hotkeys",
      "shortcut to open settings",
    ],
    howTo: [
      "Press Shift+? anywhere to open the shortcuts reference",
      "Common ones: ⌘K Quick Search, ⌘, Settings, Shift+↑ expand the composer",
    ],
    keywords: ["hotkeys", "shortcut", "keys", "keybindings"],
  },
  {
    id: "discovery.whats-new",
    title: "What's new",
    summary:
      "Release notes and feature announcements available on demand in Settings.",
    category: "discovery",
    kind: "screen",
    exampleQueries: [
      "what's new in Ditto",
      "show release notes",
      "what changed recently",
    ],
    howTo: [
      "Open Settings → Help & feedback → About to read release notes for current and past versions",
    ],
    keywords: ["release notes", "changelog", "updates", "announcements"],
  },
  {
    id: "discovery.install-app",
    title: "Install Ditto as an app",
    summary:
      "Install Ditto on your phone or desktop as an app (PWA) with an offline shell and automatic updates on return; native iOS and Android apps are also available.",
    category: "discovery",
    kind: "action",
    exampleQueries: [
      "install Ditto",
      "add Ditto to my home screen",
      "is there a desktop app",
      "get the mobile app",
    ],
    howTo: [
      "On web, use your browser's Install/Add to Home Screen option",
      "Or download the native app from the App Store / Google Play",
      "The web app updates automatically when you return after being away, and prompts only if a cached build requires a reload",
    ],
    keywords: ["pwa", "download", "home screen", "ios", "android", "desktop"],
  },
  {
    id: "discovery.edge-swipe-nav",
    title: "Swipe to go back",
    summary:
      "On the iOS and Android apps, swipe in from the left edge to go back — the same native gesture you use elsewhere on your phone.",
    category: "discovery",
    kind: "action",
    exampleQueries: [
      "how do I go back",
      "swipe to go back",
      "is there a back gesture",
    ],
    howTo: [
      "Swipe in from the left edge of the screen to go back",
      "Use it to dismiss drawers and panels without reaching for a button",
    ],
    keywords: ["swipe", "gesture", "back", "navigation", "edge"],
    platforms: ["ios", "android"],
  },
  // --- Composer & in-chat actions (uncovered) ---
  {
    id: "action.expand-composer",
    title: "Expand the composer",
    summary:
      "Pop the message box into a full-screen editor for writing longer prompts.",
    category: "chat",
    kind: "action",
    exampleQueries: [
      "write a longer message",
      "full screen editor",
      "expand the text box",
    ],
    howTo: ["Press Shift+↑ in the message box, or tap the expand icon"],
    keywords: ["compose", "fullscreen", "editor", "long message"],
  },
  {
    id: "action.camera",
    title: "Take a photo",
    summary:
      "Snap a photo with your camera and send it straight into the chat for Ditto to look at.",
    category: "chat",
    kind: "action",
    exampleQueries: [
      "take a picture",
      "use my camera",
      "snap a photo to ask about",
    ],
    howTo: ["Tap the camera button in the message box and capture a photo"],
    keywords: ["camera", "photo", "capture", "webcam"],
  },
  {
    id: "action.live-mode",
    title: "Live voice mode",
    summary:
      "Have a real-time, two-way spoken conversation with Ditto — talk and listen, with a live transcript and optional camera.",
    category: "voice",
    kind: "action",
    exampleQueries: [
      "talk to Ditto live",
      "start a voice call",
      "real-time voice conversation",
    ],
    howTo: [
      "Tap the live/audio button in the message box to start a session",
      "To change its intelligence and latency profile, choose Fast or Smart in Settings → Voice & audio before the call",
      "Speak naturally; mute or toggle your camera anytime; end the call to stop",
    ],
    keywords: ["live", "call", "realtime", "voice mode", "conversation"],
  },
  {
    id: "action.fusion",
    title: "Fusion mode (blend models)",
    summary:
      "Ask several AI models at once and let Ditto blend their answers into one response.",
    category: "models",
    kind: "action",
    exampleQueries: [
      "use more than one model at once",
      "blend models",
      "what is fusion mode",
    ],
    howTo: [
      "Open the model picker in the composer and enable Fusion",
      "Pick the models to blend; the composer shows 'Fusion · N' when active",
    ],
    keywords: ["fusion", "blend", "ensemble", "multiple models"],
  },
  {
    id: "action.repo-mention",
    title: "Mention a connected source",
    summary:
      "Type @ in chat to select a connected app, MCP server, or GitHub repository and give Ditto strong context for the turn.",
    category: "chat",
    kind: "action",
    exampleQueries: [
      "use a connected app in this message",
      "mention an MCP server",
      "mention a github repo",
    ],
    howTo: [
      "Connect an app, MCP server, or GitHub account in Settings first",
      "Type @ in the message box and pick the source you want Ditto to prioritize",
    ],
    keywords: [
      "@",
      "mention",
      "app",
      "mcp",
      "server",
      "repo",
      "repository",
      "github",
    ],
  },
  {
    id: "action.message-actions",
    title: "Edit, retry, and copy messages",
    summary:
      "Edit your latest message and resend it, try a stopped or cut-off reply again, copy text, or send a message to another agent.",
    category: "chat",
    kind: "action",
    exampleQueries: [
      "edit my message",
      "retry a reply I stopped",
      "copy this answer",
      "redo the last reply",
    ],
    howTo: [
      "Hover or long-press a message to reveal its actions",
      "To get a new answer to your latest message, choose Edit message and send it again",
      "Under a latest reply you stopped or that was cut off, press Try again",
    ],
    keywords: ["edit", "regenerate", "retry", "copy", "forward", "resend"],
  },
  {
    id: "action.feedback",
    title: "Rate and report responses",
    summary:
      "Give a thumbs up/down on Ditto's replies, add a comment, or flag a response that was off — it helps tune quality.",
    category: "chat",
    kind: "action",
    exampleQueries: [
      "how do I give feedback",
      "report a bad answer",
      "thumbs down this response",
    ],
    howTo: [
      "Use the thumbs up/down on a message",
      "Optionally add a comment, or use Flag to report a problem with a reason",
    ],
    keywords: ["feedback", "thumbs", "like", "dislike", "report", "flag"],
  },
  {
    id: "action.bookmarks",
    title: "Bookmark messages",
    summary:
      "Save standout question-and-answer pairs to a bookmarks collection you can revisit anytime.",
    category: "chat",
    kind: "action",
    deepLink: "/files/bookmarks",
    exampleQueries: [
      "bookmark this answer",
      "save this message",
      "where are my bookmarks",
    ],
    howTo: [
      "Use the bookmark action on a message to save it",
      "Open Bookmarks in the Library to browse saved pairs from every chat",
    ],
    keywords: ["bookmark", "save", "favorite", "collection", "library"],
  },
  // --- Files & artifacts (uncovered) ---
  {
    id: "action.share-artifacts",
    title: "Share & publish files",
    summary:
      "Publish a file Ditto made as a private, friend-shared, or public link — under your own Ditto handle.",
    category: "files",
    kind: "action",
    deepLink: "/files",
    exampleQueries: [
      "share a file",
      "make this public",
      "publish what Ditto built",
      "get a link to my artifact",
    ],
    howTo: [
      "Open the file in the Files workspace",
      "Use Share to set visibility (private, friends, or public)",
      "Set a Ditto handle so public links carry your username",
    ],
    keywords: ["share", "publish", "public", "link", "handle", "visibility"],
  },
  // --- Memory surfaces (uncovered) ---
  {
    id: "memory.manage-nodes",
    title: "View & edit individual memories",
    summary:
      "Open any single memory to read it in full, edit it, or delete it — you stay in control of what Ditto keeps.",
    category: "memory",
    kind: "screen",
    exampleQueries: [
      "edit a memory",
      "delete something Ditto remembered",
      "view a specific memory",
    ],
    howTo: [
      "Open the Memories surface or a memory link",
      "Select a memory to view it, then edit or delete it",
    ],
    keywords: ["memory", "node", "edit", "delete", "forget", "remove"],
  },
  {
    id: "memory.personality",
    title: "Personality assessments",
    summary:
      "Generate MBTI, Big Five, and DISC personality profiles from what Ditto has learned about you, with visual results.",
    category: "memory",
    kind: "screen",
    exampleQueries: [
      "what's my personality type",
      "run a Big Five assessment",
      "MBTI from my memories",
    ],
    howTo: [
      "Open Personality Assessments from the Memories area",
      "Sync your data and view your MBTI, Big Five, and DISC results",
    ],
    keywords: ["personality", "mbti", "big five", "disc", "assessment"],
  },
  // --- Agents & tasks (uncovered) ---
  {
    id: "code.agent-tasks",
    title: "Tasks",
    summary:
      "Queue, watch, and review Ditto Code jobs — live progress, event logs, and approval cards all in one place.",
    category: "code",
    kind: "screen",
    deepLink: "/files/tasks",
    exampleQueries: [
      "show my tasks",
      "check on my coding job",
      "where do I see running tasks",
    ],
    howTo: [
      "Open Tasks",
      "Approve queued jobs, then watch step-by-step progress and logs",
    ],
    keywords: ["agent tasks", "jobs", "progress", "queue", "logs"],
  },
  {
    id: "code.teleport",
    title: "Teleport",
    summary:
      "Teleport moves a coding session and its repos between your machines and Ditto Cloud: push a capsule from the CLI, resume it in a Ditto Code cloud session, mirror it to your own buckets, and offload projects from a full disk once every mirror is verified.",
    category: "files",
    kind: "screen",
    deepLink: "/settings/teleport",
    exampleQueries: [
      "teleport my project to the cloud",
      "resume my coding session in ditto code",
      "offload this repo to free disk space",
      "show my teleport capsules",
    ],
    howTo: [
      "Run npx -y @heyditto/cli teleport in the project folder (Hero plan)",
      "Open Settings → Data controls → Teleport to see the capsule, its generations and mirrors",
      "Click Open in Ditto Code to resume the session in the cloud",
      "Run npx -y @heyditto/cli offload once every mirror shows verified",
    ],
    keywords: [
      "teleport",
      "capsule",
      "offload",
      "cloud session",
      "backup my repo",
      "move my project",
    ],
  },
  {
    id: "code.byok",
    title: "Bring your own provider key (BYOK)",
    summary:
      "Route each supported provider-backed operation through your own account. Your provider's rates, quotas, and charges apply; Ditto adds no markup or credit charge to that operation.",
    category: "models",
    kind: "action",
    deepLink: "/settings/models",
    exampleQueries: [
      "use my own API key",
      "bring my own key",
      "connect OpenRouter",
      "connect Engy",
      "connect Instant",
      "byok",
    ],
    howTo: [
      "Open Settings → Models → Your model provider keys and add or connect your provider key",
      "Enable the key, then choose a model or operation that the same provider supports",
      "Ditto gives the matching key priority for that operation; other operations in the same task evaluate their own routes",
      "If a direct-provider route cannot start, Ditto may use an available billed fallback; if no route is available, reconnect the key before retrying",
      "Ditto Live Mode does not support BYOK and always uses Ditto billing",
    ],
    keywords: [
      "byok",
      "api key",
      "openrouter",
      "engy",
      "instant",
      "own key",
      "provider",
      "precedence",
      "priority",
      "markup",
      "billing",
      "live mode",
    ],
  },
  // ===================================================================
  // How Ditto works — conceptual explainers (kind: "concept").
  // These answer "how does X work?" without exposing implementation. Keep
  // them accurate but high-level: no source files, table names, model names,
  // queue names, exact prices, or algorithms. The agent reads these to explain
  // Ditto to a curious user in its own words.
  // ===================================================================
  {
    id: "about.what-is-ditto",
    title: "What Ditto is",
    summary:
      "Ditto is an AI assistant with a long-term memory that's yours — it learns from your conversations, connects them into a personal knowledge graph, and works across chat, voice, code, and your connected apps.",
    category: "about",
    kind: "concept",
    exampleQueries: [
      "what is Ditto",
      "what makes Ditto different",
      "who are you",
    ],
    howTo: [
      "Ditto remembers what matters from your conversations so it gets more useful over time",
      "Your memory is portable: you can export it, import from other assistants, and share parts of it",
      "It connects to many AI models and to apps like Gmail, Calendar, and GitHub",
    ],
    keywords: ["about", "overview", "what is", "ditto", "assistant"],
  },
  {
    id: "about.memory",
    title: "How Ditto's memory works",
    summary:
      "Ditto automatically remembers the meaningful parts of your conversations — no manual saving — and brings them back when they're relevant.",
    category: "about",
    kind: "concept",
    exampleQueries: [
      "how does your memory work",
      "how do you remember things",
      "do you store everything I say",
    ],
    howTo: [
      "As you chat, Ditto captures each exchange and notes what's worth keeping",
      "Your most recent messages stay in immediate context; older ones are filed away",
      "When you ask something, Ditto pulls back the older memories that relate to it",
      "You stay in control — you can view, edit, or delete any memory, or turn memory off",
    ],
    keywords: ["memory", "remember", "recall", "context", "store"],
  },
  {
    id: "about.knowledge-graph",
    title: "How the knowledge graph works",
    summary:
      "Ditto organizes your memories into a knowledge graph — the people, topics, and ideas in your life, and how they connect.",
    category: "about",
    kind: "concept",
    exampleQueries: [
      "how does the knowledge graph work",
      "what are subjects",
      "how do you connect my memories",
    ],
    howTo: [
      "Ditto reads your memories and pulls out subjects — the key topics, people, and concepts",
      "It links subjects that appear together and that mean similar things",
      "Related subjects group into themes, so your memory becomes explorable, not just a list",
      "You can browse this as the Memory Map (Atlas) or the Subjects view",
    ],
    keywords: ["knowledge graph", "subjects", "topics", "connections", "atlas"],
  },
  {
    id: "about.recall",
    title: "How Ditto finds the right memories",
    summary:
      "When you ask something, Ditto ranks your memories by meaning, recency, and how related their topics are — then refines the top results so the most relevant ones surface.",
    category: "about",
    kind: "concept",
    exampleQueries: [
      "how do you find relevant memories",
      "how does recall work",
      "how do you know what to bring up",
    ],
    howTo: [
      "Ditto compares your question to your memories by meaning, not just keywords",
      "It also weighs how recent a memory is and how connected its topics are to your question",
      "A ranking model learns your personal patterns, so recall improves the more you use it",
      "A final pass re-checks the top candidates to catch the truly relevant ones",
    ],
    keywords: ["recall", "retrieval", "search", "relevant", "ranking"],
  },
  {
    id: "about.dreaming",
    title: "How Ditto processes memory in the background",
    summary:
      "Between conversations, Ditto quietly tidies your memory — building connections, merging duplicate topics, and setting aside trivial chatter so the graph stays clean.",
    category: "about",
    kind: "concept",
    exampleQueries: [
      "what is dreaming",
      "what happens to my memories in the background",
      "how do you clean up my memory",
    ],
    howTo: [
      "New memories are analyzed in the background, so you never wait on the request",
      "Ditto merges subjects that clearly mean the same thing and sets aside noise like 'ok thanks'",
      "Large jobs (like a big import) are broken into resumable chunks",
      "These changes are reversible — nothing is deleted without being recoverable",
    ],
    keywords: ["dreaming", "background", "merge", "prune", "noise", "cleanup"],
  },
  {
    id: "about.portability",
    title: "How memory portability works",
    summary:
      "Your memory belongs to you: import it from other assistants, and export the whole graph as a signed, portable bundle you can verify or move.",
    category: "about",
    kind: "concept",
    exampleQueries: [
      "is my memory portable",
      "can I take my data with me",
      "how does import and export work",
    ],
    howTo: [
      "Import brings in memories from ChatGPT, Claude, Gemini, Notion, Readwise, and more",
      "Imported items go through the same subject extraction as live conversations",
      "Export packages your memories, subjects, and links into one signed file",
      "You can keep it as a backup, verify it, or import it into another account",
    ],
    keywords: [
      "portable",
      "import",
      "export",
      "passport",
      "ownership",
      "backup",
    ],
  },
  {
    id: "about.models",
    title: "How Ditto uses AI models",
    summary:
      "Ditto doesn't run its own models — it routes each request to the best of 100+ models from labs like Anthropic, OpenAI, and Google, and you choose which to use.",
    category: "about",
    kind: "concept",
    exampleQueries: [
      "how do you choose a model",
      "what models do you use",
      "do you run your own AI",
    ],
    howTo: [
      "Ditto connects to many third-party models and picks per task: chat, coding, images, voice",
      "You can override the choice per role in Settings → Models, or per chat in the model picker",
      "Different models trade off speed, quality, and price — Ditto shows the options",
      "Each supported provider-backed operation checks its matching enabled key; your provider's rates, quotas, and charges apply when BYOK is used",
      "Ditto adds no markup or credit charge to a BYOK operation, while a Ditto-handled operation or available fallback uses Ditto billing",
      "An unusable key or unavailable route can stop an operation instead of falling back",
    ],
    keywords: ["models", "llm", "routing", "claude", "gpt", "gemini", "byok"],
  },
  {
    id: "about.pricing",
    title: "How credits and pricing work",
    summary:
      "Ditto-billed services use their listed price, including the standard 15% service markup. Supported BYOK operations use your provider account with no Ditto markup or credit charge.",
    category: "about",
    kind: "concept",
    deepLink: "/settings/usage",
    exampleQueries: [
      "how does pricing work",
      "what are credits",
      "how am I billed",
      "why did that cost credits",
      "is there a BYOK markup",
      "when does my provider key take priority",
    ],
    howTo: [
      "Each model has its own price; bigger or more powerful models cost more per request",
      "On a Ditto plan, usage draws from your balance — check it in Settings → Billing → Plans & usage",
      "Expensive actions like coding tasks show an estimate before they run",
      "Each provider-backed operation evaluates its matching enabled key separately",
      "When BYOK is used, your provider's rates, quotas, and charges apply; Ditto adds no markup or credit charge to that operation",
      "A Ditto-handled operation, including an available fallback after a direct-provider failure, uses your balance at its listed price, including the 15% service markup",
      "An unusable key or unavailable route can stop the operation; Ditto Live Mode always uses Ditto billing",
    ],
    keywords: [
      "tokens",
      "credits",
      "pricing",
      "billing",
      "cost",
      "usage",
      "byok",
      "markup",
      "provider key",
      "priority",
    ],
  },
  {
    id: "about.privacy",
    title: "How Ditto handles your data",
    summary:
      "Your conversations, the topics Ditto learns, and your usage are stored to power memory. Data is encrypted in transit, Ditto is not end-to-end encrypted, and you can delete memories or your whole account anytime.",
    category: "about",
    kind: "concept",
    exampleQueries: [
      "is my data private",
      "is Ditto end-to-end encrypted",
      "how do you handle my data",
      "can I delete my data",
      "do you train on my conversations",
    ],
    howTo: [
      "Ditto stores your memories and the subjects it extracts so it can recall them later",
      "Data is encrypted in transit between you, Ditto, and the model providers",
      "Ditto is not end-to-end encrypted: its servers process your content to run features, and AI model providers see what is sent to them",
      "You can encrypt a Space's memories in Ditto's database from Settings → Privacy & security → Encryption. The keys are stored separately, and Ditto's servers can still decrypt them to answer you",
      "You can delete any memory, or delete your entire account from Settings → Account → Merge or delete account",
      "You control what connected apps and friends can see of your memory",
    ],
    keywords: ["privacy", "data", "security", "encryption", "delete", "gdpr"],
  },
  {
    id: "about.code-agents",
    title: "How Ditto Code runs tasks",
    summary:
      "Ditto Code is an autonomous coding agent: it plans a task, you approve it, then it works in an isolated sandbox with your repo and hands back reviewable changes.",
    category: "about",
    kind: "concept",
    exampleQueries: [
      "how does Ditto Code work",
      "how do coding agents run",
      "is it safe to let Ditto change my code",
    ],
    howTo: [
      "You describe a task; Ditto proposes a plan with an estimated cost",
      "Nothing runs until you approve the plan",
      "The agent works in a sandboxed environment with the repo you chose",
      "Changes come back as branches/PRs and editable files you review before merging",
    ],
    keywords: [
      "ditto code",
      "agent",
      "sandbox",
      "autonomous",
      "coding",
      "jobs",
    ],
  },
  {
    id: "about.mcp",
    title: "How Ditto connects to other AI tools",
    summary:
      "Ditto exposes your memory through the Model Context Protocol (MCP), so other AI tools and agents can read and write it — with you controlling exactly what each one can access.",
    category: "about",
    kind: "concept",
    exampleQueries: [
      "how does the MCP server work",
      "how do other apps use my memory",
      "can other AI tools see my Ditto memory",
    ],
    howTo: [
      "Ditto acts as a shared memory layer other tools (Cursor, Codex, Claude) can plug into",
      "Apps connect with an API key you create and can revoke",
      "Each key is scoped — which Spaces it sees and which actions it can take",
      "Access is deny-by-default: an app only gets what you explicitly grant",
    ],
    keywords: [
      "mcp",
      "model context protocol",
      "integration",
      "agents",
      "memory hub",
    ],
  },
  {
    id: "about.sharing",
    title: "How sharing and multiple Spaces work",
    summary:
      "A Space organizes agents, their chats, files, and memories with its own access controls. Create separate Spaces for different projects or teams and share specific ones with friends or apps. Ditto is your assistant; a Space is where your agents work.",
    category: "about",
    kind: "concept",
    exampleQueries: [
      "how does sharing work",
      "can I have more than one Space",
      "can I have more than one memory graph",
      "how do friends see my memories",
    ],
    howTo: [
      "Your personal Space is private to you by default",
      "Create additional Spaces for different contexts or to share",
      "Grant a friend or app access to a specific Space — they don't see your others",
      "You can change or revoke that access at any time",
    ],
    keywords: [
      "sharing",
      "spaces",
      "dittos",
      "workspaces",
      "graphs",
      "friends",
      "multiple",
      "access",
      "private",
    ],
  },
  {
    id: "about.insights",
    title: "How memory insights are made",
    summary:
      "Ditto can look across your knowledge graph and write up the themes, distinctive topics, and patterns it sees — always linking back to the memories behind them.",
    category: "about",
    kind: "concept",
    exampleQueries: [
      "how do insights work",
      "how are my themes generated",
      "where do insights come from",
    ],
    howTo: [
      "Ditto gathers your top subjects and how your activity trends over time",
      "It writes a short narrative of what stands out — no raw numbers, just the story",
      "Every insight links back to the source memories so you can dig in",
      "Insights are generated on demand or on a schedule",
    ],
    keywords: ["insights", "themes", "patterns", "analytics", "reports"],
  },
  {
    id: "about.voice",
    title: "How voice works",
    summary:
      "Ditto can listen and speak: your voice is transcribed to text, handled like any other message, and replies can be read aloud in a voice you choose.",
    category: "about",
    kind: "concept",
    exampleQueries: [
      "how does voice work",
      "how does talking to Ditto work",
      "how is my voice processed",
    ],
    howTo: [
      "Speech is transcribed to text, then processed through the normal chat and memory flow",
      "Replies can be read aloud using a voice you pick in Settings → Voice & audio",
      "Live voice mode does this in real time, two-way",
    ],
    keywords: ["voice", "speech", "transcription", "tts", "audio"],
  },
]
