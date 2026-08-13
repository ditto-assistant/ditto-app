import { Component } from "solid-js"
import { msg } from "@/i18n"
import ConnectShell, { ConnectBrand } from "@/screens/connect/ConnectShell"

// Two-step CLI: add the custom tap, then install the skill from it.
// Verified against https://hermes-agent.nousresearch.com/docs/user-guide/features/skills
// and ditto-assistant/ditto-hermes README.
const INSTALL_CLI = `hermes skills tap add ditto-assistant/ditto-hermes
hermes skills install ditto-assistant/ditto-hermes/ditto`

const INSTALL_PROMPT = `Install the Ditto memory skill from the ditto-assistant/ditto-hermes tap:
  hermes skills tap add ditto-assistant/ditto-hermes
  hermes skills install ditto-assistant/ditto-hermes/ditto
Then create your own Ditto account (no API key needed):
  npx -y @heyditto/cli init --agent --agent-caller "hermes" --json
Send me the claimURL from the JSON response so I can claim the account.
Never share the API key — only the claim link.
Verify with: npx -y @heyditto/cli status`

const HERMES_BRAND: ConnectBrand = {
  trackEvent: "connect_hermes",
  heroTitle: msg("Ditto for Hermes Agent"),
  heroTagline: msg(
    "Hermes signs itself up — no API key to create or paste. You just claim the account."
  ),
  agentName: "Hermes",
  installCli: INSTALL_CLI,
  installPrompt: INSTALL_PROMPT,
  links: [
    {
      href: "https://github.com/ditto-assistant/ditto-hermes",
      label: msg("Ditto skill repo"),
      context: "skill",
    },
    {
      href: "https://hermes-agent.nousresearch.com/docs",
      label: msg("Hermes Agent docs"),
      context: "hermes_docs",
    },
    {
      href: "https://heyditto.ai/docs/hermes-agent",
      label: msg("Setup guide"),
      context: "setup_guide",
    },
  ],
}

const HermesConnect: Component = () => <ConnectShell brand={HERMES_BRAND} />

export default HermesConnect
