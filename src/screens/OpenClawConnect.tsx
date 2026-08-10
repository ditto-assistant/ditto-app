import { Component } from "solid-js"
import { msg } from "@/i18n"
import ConnectShell, { ConnectBrand } from "@/screens/connect/ConnectShell"

const INSTALL_PROMPT = `Install the skill "Ditto" (ditto/ditto) from ClawHub:
  openclaw skills install ditto
Skill page: https://clawhub.ai/ditto/ditto
Then create your own Ditto account (no API key needed):
  npx -y @heyditto/cli init --agent --agent-caller "openclaw" --json
Send me the claimURL from the JSON response so I can claim the account.
Never share the API key — only the claim link.
Verify with: npx -y @heyditto/cli status`

const OPENCLAW_BRAND: ConnectBrand = {
  trackEvent: "connect_openclaw",
  heroTitle: msg("Ditto for OpenClaw"),
  heroTagline: msg(
    "OpenClaw signs itself up — no API key to create or paste. You just claim the account."
  ),
  agentName: "OpenClaw",
  installCli: "openclaw skills install ditto",
  installPrompt: INSTALL_PROMPT,
  links: [
    {
      href: "https://clawhub.ai/ditto/ditto",
      label: msg("Ditto skill on ClawHub"),
      context: "skill",
    },
    {
      href: "https://docs.openclaw.ai/",
      label: msg("OpenClaw docs"),
      context: "openclaw_docs",
    },
    {
      href: "https://heyditto.ai/docs/openclaw",
      label: msg("Setup guide"),
      context: "setup_guide",
    },
  ],
}

const OpenClawConnect: Component = () => <ConnectShell brand={OPENCLAW_BRAND} />

export default OpenClawConnect
