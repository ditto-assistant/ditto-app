import type { AppActionDescriptor } from "@/lib/appActions"

export const APP_ACTION_REGISTRY = [
  {
    id: "import.chatgpt",
    title: "Import ChatGPT history",
    description:
      "Upload your ChatGPT export so Ditto can index context you have already built up.",
    aliases: ["chatgpt", "chatgpt export", "import chatgpt", "memory passport"],
    action: {
      id: "import.chatgpt",
      kind: "open_settings_tab",
      tab: "import",
      title: "Import ChatGPT history",
      description:
        "Upload your ChatGPT export so Ditto can index context you have already built up.",
      cta: "Open import",
      source: "onboarding",
    },
  },
  {
    id: "mcp.create_key",
    title: "Create MCP key",
    description:
      "Use Ditto memory from Cursor, Claude Desktop, Codex, OpenCode, and other MCP clients.",
    aliases: ["mcp", "cursor", "claude desktop", "codex", "opencode"],
    action: {
      id: "mcp.create_key",
      kind: "navigate",
      path: "/mcp/newkey",
      title: "Create MCP key",
      description:
        "Use Ditto memory from Cursor, Claude Desktop, Codex, OpenCode, and other MCP clients.",
      cta: "Create MCP key",
      source: "onboarding",
    },
  },
  {
    id: "connect.claude_code",
    title: "Connect Claude Code",
    description:
      "Let Claude Code create its own Ditto memory account, then claim those memories as yours.",
    aliases: ["claude code", "claude", "claude plugin"],
    action: {
      id: "connect.claude_code",
      kind: "navigate",
      path: "/connect/claude",
      title: "Connect Claude Code",
      description:
        "Let Claude Code create its own Ditto memory account, then claim those memories as yours.",
      cta: "Set up Claude Code",
      source: "onboarding",
    },
  },
  {
    id: "connect.openclaw",
    title: "Connect OpenClaw",
    description:
      "Install the Ditto skill for OpenClaw and claim the account it creates.",
    aliases: ["openclaw", "clawhub"],
    action: {
      id: "connect.openclaw",
      kind: "navigate",
      path: "/connect/openclaw",
      title: "Connect OpenClaw",
      description:
        "Install the Ditto skill for OpenClaw and claim the account it creates.",
      cta: "Set up OpenClaw",
      source: "onboarding",
    },
  },
  {
    id: "connect.hermes",
    title: "Connect Hermes",
    description:
      "Install the Ditto memory skill for Hermes Agent and claim the account it creates.",
    aliases: ["hermes", "hermes agent"],
    action: {
      id: "connect.hermes",
      kind: "navigate",
      path: "/connect/hermes",
      title: "Connect Hermes",
      description:
        "Install the Ditto memory skill for Hermes Agent and claim the account it creates.",
      cta: "Set up Hermes",
      source: "onboarding",
    },
  },
] as const satisfies readonly AppActionDescriptor[]

export const ONBOARDING_SETUP_ACTIONS = APP_ACTION_REGISTRY.map(
  (descriptor) => descriptor.action
)
