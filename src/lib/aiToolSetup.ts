import type { Component } from "solid-js"
import type { LeavingTool, SetupTool } from "@/api/crossTool"
import { SiClaude, SiCodex, SiCursor, SiOpenai } from "@/lib/brand-icons"
import { msg } from "@/i18n"
import { getCurrentMCPURL } from "@/lib/mcpUrls"

/**
 * How each AI tool in the cross-tool setup connects to Ditto (DITTO-2748).
 * Only tools with a verified OAuth path are here; the steps match Settings →
 * Use Ditto in other apps (MCPKeysTabContent), cut to the OAuth route.
 * Strings are msg() descriptors: callers translate them with t().
 */
export type ToolSetup = {
  id: SetupTool
  name: string
  icon: Component<{ class?: string }>
  /** Where it runs, e.g. "Web and desktop". */
  where: ReturnType<typeof msg>
  steps: ReturnType<typeof msg>[]
  /** A terminal command, for CLI tools. */
  command?: () => string
  /** Where setup starts (opened in a new tab). */
  openURL?: string
  openLabel?: ReturnType<typeof msg>
  /** A requirement worth knowing before trying. */
  note?: ReturnType<typeof msg>
  /** Where "Continue in …" goes once it works. */
  continueURL?: string
  docsURL: string
}

export const TOOL_SETUPS: Record<SetupTool, ToolSetup> = {
  claude: {
    id: "claude",
    name: "Claude",
    icon: SiClaude,
    where: msg("Web and desktop"),
    steps: [
      msg("Open Claude, then Customize and Connectors."),
      msg(
        "Choose Add custom connector, name it Ditto and paste the URL below."
      ),
      msg("Choose Connect, then approve Ditto on the screen that opens."),
    ],
    openURL: "https://claude.ai/customize/connectors",
    openLabel: msg("Open Claude connectors"),
    note: msg("Claude's Free plan allows one custom connector."),
    continueURL: "https://claude.ai/new",
    docsURL:
      "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp",
  },
  chatgpt: {
    id: "chatgpt",
    name: "ChatGPT",
    icon: SiOpenai,
    where: msg("Web"),
    steps: [
      msg(
        "Open ChatGPT Plugins on the web, select +, then Add custom MCP server."
      ),
      msg(
        "Name it Ditto, paste the URL below as the Server URL and choose OAuth."
      ),
      msg("Create it as a plugin, install it and approve Ditto when asked."),
    ],
    openURL: "https://chatgpt.com/plugins",
    openLabel: msg("Open ChatGPT Plugins"),
    note: msg(
      "This depends on your ChatGPT plan, and some plans only let ChatGPT read your memory."
    ),
    continueURL: "https://chatgpt.com/",
    docsURL:
      "https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt",
  },
  cursor: {
    id: "cursor",
    name: "Cursor",
    icon: SiCursor,
    where: msg("Desktop"),
    steps: [
      msg("Open Cursor Settings, then MCP."),
      msg("Add a remote server named ditto with the URL below."),
      msg("Choose Sign in and approve Ditto."),
    ],
    docsURL: "https://cursor.com/docs/mcp",
  },
  "claude-code": {
    id: "claude-code",
    name: "Claude Code",
    icon: SiClaude,
    where: msg("Terminal"),
    steps: [
      msg("Run the command below where you use Claude Code."),
      msg(
        "In Claude Code, run /mcp, choose ditto and approve Ditto in your browser."
      ),
    ],
    command: () =>
      `claude mcp add --transport http ditto ${getCurrentMCPURL()}`,
    docsURL: "https://code.claude.com/docs/en/mcp",
  },
  codex: {
    id: "codex",
    name: "Codex",
    icon: SiCodex,
    where: msg("Terminal"),
    steps: [
      msg("Run the command below in a terminal."),
      msg("Codex opens a browser window: approve Ditto there."),
    ],
    command: () => `codex mcp add ditto --url ${getCurrentMCPURL()}`,
    docsURL: "https://developers.openai.com/codex/mcp",
  },
}

/** Names for tools someone may be leaving; not all of them connect to Ditto. */
export const LEAVING_TOOL_NAMES: Record<LeavingTool, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
  cursor: "Cursor",
  "claude-code": "Claude Code",
  codex: "Codex",
  copilot: "Copilot",
  other: "Another AI",
}

/** The question to ask a connected tool. It names Ditto, so the tool looks there. */
export const TEST_PROMPT = msg(
  "Use Ditto to find my project brief. What is the next step for my project?"
)
