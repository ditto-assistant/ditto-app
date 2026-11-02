import { Component } from "solid-js"
import { msg } from "@/i18n"
import ConnectShell, { ConnectBrand } from "@/screens/connect/ConnectShell"

const INSTALL_CLI = `/plugin marketplace add ditto-assistant/ditto-claude-plugins
npm i -g @heyditto/cli`

const INSTALL_PROMPT = `Install the Ditto plugin for Claude Code from the marketplace "ditto-assistant/ditto-claude-plugins".
Then create your own Ditto account (no API key needed):
  npx -y @heyditto/cli init --agent --agent-caller "claude-code" --json
Send me the claimURL from the JSON response so I can claim the account.
Never share the API key — only the claim link.
Verify with: npx -y @heyditto/cli status`

const CLAUDE_BRAND: ConnectBrand = {
  trackEvent: "connect_claude",
  heroTitle: msg("Ditto for Claude Code"),
  heroTagline: msg(
    "Claude Code signs itself up — no API key to create or paste. You just claim the account."
  ),
  agentName: "Claude Code",
  installCli: INSTALL_CLI,
  installPrompt: INSTALL_PROMPT,
  links: [
    {
      href: "https://github.com/ditto-assistant/ditto-claude-plugins",
      label: msg("Ditto Claude plugin repo"),
      context: "plugin_repo",
    },
    {
      href: "https://docs.claude.com/en/docs/claude-code/plugins",
      label: msg("Claude Code plugin docs"),
      context: "claude_plugin_docs",
    },
    {
      href: "https://www.npmjs.com/package/@heyditto/cli",
      label: msg("Ditto CLI on npm"),
      context: "cli_npm",
    },
  ],
}

const ClaudeConnect: Component = () => <ConnectShell brand={CLAUDE_BRAND} />

export default ClaudeConnect
