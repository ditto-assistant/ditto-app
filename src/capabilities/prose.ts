import type { CapabilityCategory, Platform } from "./schema"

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
  tab: string
  category: CapabilityCategory
  summary: string
  exampleQueries: string[]
  howTo?: string[]
  /** Extra synonyms beyond the nav item's own aliases. */
  keywords?: string[]
  requires?: string[]
  platforms?: Platform[]
}

export type AuthoredCapability = {
  id: string
  title: string
  summary: string
  category: CapabilityCategory
  kind: "agent-tool" | "integration" | "action" | "screen"
  deepLink?: string
  exampleQueries: string[]
  howTo?: string[]
  keywords?: string[]
  requires?: string[]
  platforms?: Platform[]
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
      "Personalize the app — theme (light/dark/system), fonts, text size, chat density, colors, and the Enter-to-send behavior.",
    exampleQueries: [
      "how do I turn on dark mode",
      "change the font size",
      "make the chat more compact",
      "switch to light theme",
    ],
    howTo: [
      "Open Settings → Personalize",
      "Pick a theme (Light, Dark, or System)",
      "Adjust fonts, text size, chat density, and accent color to taste",
      "Tip: you can also just ask Ditto 'switch to dark mode' in chat",
    ],
  },
  {
    tab: "friends",
    category: "account",
    summary:
      "Add friends and manage who you share memory and knowledge-graph access with.",
    exampleQueries: ["how do I add a friend", "share my memories with someone"],
    howTo: ["Open Settings → Friends", "Add people and manage sharing"],
  },
  {
    tab: "graphs",
    category: "memory",
    summary:
      "Create and manage multiple knowledge graphs, their access keys, and transfers between accounts.",
    exampleQueries: [
      "how do I make a second knowledge graph",
      "manage my graph keys",
    ],
    howTo: ["Open Settings → Graphs", "Create or manage knowledge graphs"],
  },
  {
    tab: "usage",
    category: "account",
    summary:
      "See your token balance, credits, and usage; top up or review your plan.",
    exampleQueries: [
      "how many tokens do I have left",
      "check my usage",
      "buy more credits",
    ],
    howTo: ["Open Settings → Usage", "Review balance and top up"],
  },
  {
    tab: "apps",
    category: "integrations",
    summary:
      "Connect Google Workspace apps — Gmail, Calendar, Docs, and Sheets — so Ditto can act on your behalf.",
    exampleQueries: [
      "connect my Gmail",
      "let Ditto use my Google Calendar",
      "enable Google Docs",
    ],
    howTo: [
      "Open Settings → Apps",
      "Find the Google app you want (Gmail, Calendar, Docs, or Sheets)",
      "Toggle it on and approve access in the Google sign-in popup",
      "Back in chat, just ask Ditto to use it — e.g. 'add lunch to my calendar tomorrow at noon'",
    ],
    keywords: [
      "google",
      "workspace",
      "gmail",
      "calendar",
      "docs",
      "sheets",
      "connect",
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
    howTo: ["Open Settings → Agents", "Pick an integration and follow setup"],
    keywords: ["claude code", "openclaw", "hermes", "mcp", "api key"],
  },
  {
    tab: "archived",
    category: "chat",
    summary: "View, restore, or permanently delete archived conversations.",
    exampleQueries: [
      "restore an archived chat",
      "where are my old conversations",
    ],
    howTo: ["Open Settings → Archived", "Restore or delete past conversations"],
  },
  {
    tab: "ditto-code",
    category: "code",
    summary:
      "Configure Ditto Code agent jobs — the model used for coding tasks and custom instructions.",
    exampleQueries: [
      "change the coding model",
      "set custom instructions for code tasks",
    ],
    howTo: ["Open Settings → Ditto Code", "Pick a model and add instructions"],
  },
  {
    tab: "models",
    category: "models",
    summary:
      "Choose which LLMs Ditto uses for chat, coding, and image generation across 100+ models and many vendors.",
    exampleQueries: [
      "switch to Claude",
      "use GPT for chat",
      "change my image model",
      "what models can I use",
    ],
    howTo: ["Open Settings → Models", "Pick models per role"],
    keywords: ["llm", "claude", "openai", "gpt", "gemini", "anthropic"],
  },
  {
    tab: "memory",
    category: "memory",
    summary:
      "Control how Ditto remembers you — memory settings and what it learns from your conversations.",
    exampleQueries: [
      "manage what Ditto remembers",
      "turn off memory",
      "memory settings",
    ],
    howTo: ["Open Settings → Memory", "Adjust memory controls"],
  },
  {
    tab: "voice",
    category: "voice",
    summary:
      "Pick Ditto's read-aloud voice from 30+ options, preview them, and tune speech settings.",
    exampleQueries: [
      "change Ditto's voice",
      "set up text to speech",
      "voice settings",
    ],
    howTo: ["Open Settings → Voice", "Preview voices and pick one"],
  },
  {
    tab: "mcp",
    category: "integrations",
    summary:
      "Connect Ditto to MCP clients like Codex, Cursor, and Claude, and add custom MCP servers with per-key tool permissions.",
    exampleQueries: [
      "add an MCP server",
      "manage MCP tools",
      "connect Cursor",
      "walk me through MCP connection",
      "how do I set up MCP",
    ],
    howTo: [
      "Open Settings → MCP",
      "Create an MCP API key (or pick an existing one)",
      "Choose which tools that key is allowed to use",
      "To add your own server, enter its name and URL/command under MCP Servers",
      "Copy the API key into your MCP client (Cursor, Codex, or Claude) to finish connecting",
    ],
    keywords: [
      "model context protocol",
      "cursor",
      "codex",
      "connection",
      "connect",
      "server",
      "client",
    ],
  },
  {
    tab: "developer",
    category: "integrations",
    summary: "Developer tools — API keys, app publishing, and admin controls.",
    exampleQueries: [
      "create an API key",
      "publish an app",
      "developer settings",
    ],
    howTo: ["Open Settings → Developer", "Manage keys and apps"],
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
      "Open Settings → Import",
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
      "Open Settings → Passport",
      "Click Export — Ditto packages your memories, subjects, and links",
      "Download the signed ZIP when it's ready",
      "Keep it as a backup, verify it, or import it into another account",
    ],
    keywords: ["backup", "export", "download", "portable"],
  },
  {
    tab: "dev",
    category: "account",
    summary:
      "Developer-only: switch the API base for testing against different environments.",
    exampleQueries: ["change the API base", "point at staging"],
    howTo: ["Open Settings → Dev", "Select an API base"],
    requires: ["dev-mode"],
  },
  {
    tab: "about",
    category: "account",
    summary: "App version, build info, and credits.",
    exampleQueries: ["what version am I on", "about Ditto"],
    howTo: ["Open Settings → About"],
  },
  {
    tab: "danger",
    category: "account",
    summary: "Danger zone — permanently delete your account.",
    exampleQueries: ["delete my account", "close my account"],
    howTo: ["Open Settings → Danger Zone", "Follow the deletion flow"],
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
      "Hand Ditto a coding task and it runs an autonomous agent job — refactor a folder, build an app, add tests, or audit a repo.",
    category: "code",
    kind: "agent-tool",
    deepLink: "/settings/ditto-code",
    exampleQueries: [
      "refactor this folder",
      "build me a web app",
      "add tests to my repo",
      "can you write and run code",
    ],
    howTo: [
      "Ask in chat (e.g. 'refactor this folder') or open the Agent Tasks panel",
      "Describe the task; optionally pick a GitHub repo to work in",
      "Ditto returns an approval card with the plan and an estimated cost",
      "Click Approve to start it, then watch live progress in Agent Tasks",
    ],
    keywords: ["coding", "agent", "refactor", "build app", "tests", "github"],
  },
  {
    id: "agent.workflows",
    title: "Run multi-agent workflows",
    summary:
      "For bigger jobs Ditto can orchestrate several agents in parallel — e.g. a security + performance + correctness audit, or building schema + backend + frontend at once.",
    category: "code",
    kind: "agent-tool",
    exampleQueries: [
      "run a parallel audit",
      "build an app with multiple workers",
      "research this from several angles",
    ],
    howTo: ["Start an agent workflow from the agent tasks surface"],
    keywords: ["parallel", "multi-agent", "orchestrate", "audit"],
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
      "Open Settings → Apps and toggle Gmail on",
      "Approve access in the Google sign-in popup",
      "In chat, ask Ditto to draft or send an email — it'll show you before sending",
    ],
    keywords: ["email", "google", "connect"],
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
      "Open Settings → Apps and toggle Google Calendar on",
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
    howTo: ["Connect Docs in Settings → Apps"],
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
    howTo: ["Connect Sheets in Settings → Apps"],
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
    deepLink: "/settings/agents",
    exampleQueries: ["connect my GitHub", "let Ditto work on my repo"],
    howTo: [
      "Open Settings → Agents and connect GitHub",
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
      "Use the read-aloud control on a message; pick a voice in Settings → Voice",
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
    // NOTE: keep the bare word "artifacts" out of this TITLE. The backend
    // injects capability titles into the system prompt, and a backend test
    // (TestBuildSystemPromptAndConversationMatchesArtifactsPromptToToolAvailability)
    // asserts "artifacts" only appears when the artifacts tool is enabled. The
    // word is fine in the summary/keywords (those aren't in the prompt index).
    id: "action.artifacts",
    title: "Files & documents",
    summary:
      "Browse, edit, share, and download files Ditto generates or you upload — code, docs, images, and agent outputs (artifacts).",
    category: "files",
    kind: "screen",
    exampleQueries: [
      "where are my files",
      "show my artifacts",
      "share a file",
      "edit the code Ditto wrote",
    ],
    howTo: ["Open the Files/Artifacts surface to browse and manage files"],
    keywords: ["files", "artifacts", "code", "download", "share"],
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
]
