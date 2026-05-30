import { Component } from "solid-js"
import ConnectShell, { ConnectBrand } from "@/screens/connect/ConnectShell"

const INSTALL_CLI = `/plugin marketplace add ditto-assistant/ditto-claude-plugins
npm i -g @heyditto/cli`

const INSTALL_PROMPT = `Install the Ditto plugin for Claude Code from the marketplace "ditto-assistant/ditto-claude-plugins".
Then run the Ditto CLI to authenticate: \`ditto init --agent\`.
Keep the work scoped to installing and configuring the Ditto plugin only.
After install, help me connect my Ditto API key so Claude Code can read and write my memory.
Ask before making any broader environment changes.`

const CLAUDE_BRAND: ConnectBrand = {
  trackEvent: "connect_claude",
  trackContext: "connect_claude",
  routePath: "/connect/claude",
  heroTitle: "Ditto for Claude Code",
  defaultKeyName: "Claude Code",
  revokeMessage: (keyName) =>
    `Are you sure you want to revoke "${keyName}"? Claude Code will lose access to your Ditto memories immediately.`,
  installCli: INSTALL_CLI,
  installPrompt: INSTALL_PROMPT,
  showMcpEndpoint: false,
  links: [
    {
      href: "https://github.com/ditto-assistant/ditto-claude-plugins",
      label: "Ditto Claude plugin repo",
      context: "plugin_repo",
    },
    {
      href: "https://docs.claude.com/en/docs/claude-code/plugins",
      label: "Claude Code plugin docs",
      context: "claude_plugin_docs",
    },
    {
      href: "https://www.npmjs.com/package/@heyditto/cli",
      label: "Ditto CLI on npm",
      context: "cli_npm",
    },
  ],
}

const ClaudeConnect: Component = () => <ConnectShell brand={CLAUDE_BRAND} />

export default ClaudeConnect
