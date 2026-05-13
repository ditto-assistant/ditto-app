import { Component } from "solid-js"
import ConnectShell, { ConnectBrand } from "@/screens/connect/ConnectShell"

// Two-step CLI: add the custom tap, then install the skill from it.
// Verified against https://hermes-agent.nousresearch.com/docs/user-guide/features/skills
// and ditto-assistant/ditto-hermes README.
const INSTALL_CLI = `hermes skills tap add ditto-assistant/ditto-hermes
hermes skills install ditto-assistant/ditto-hermes/ditto`

const INSTALL_PROMPT = `Install the Ditto memory skill from the ditto-assistant/ditto-hermes tap.
Skill repo: https://github.com/ditto-assistant/ditto-hermes
Run:
  hermes skills tap add ditto-assistant/ditto-hermes
  hermes skills install ditto-assistant/ditto-hermes/ditto
After install, the skill's required_environment_variables prompt will ask for DITTO_API_KEY — paste the key from this page.
Required CLI binary: ditto (npm install -g @heyditto/cli if missing)
Verify with: ditto status --output json`

const HERMES_BRAND: ConnectBrand = {
  trackEvent: "connect_hermes",
  trackContext: "connect_hermes",
  routePath: "/connect/hermes",
  heroTitle: "Ditto for Hermes Agent",
  heroDescription: () => (
    <>
      Create an API key. Hermes prompts for it as{" "}
      <code class="rounded bg-muted px-1 py-0.5 text-xs">DITTO_API_KEY</code> at
      install time and injects it into every skill call.
    </>
  ),
  defaultKeyName: "Hermes",
  revokeMessage: (keyName) =>
    `Are you sure you want to revoke "${keyName}"? Hermes will lose access to your Ditto memories immediately.`,
  installCli: INSTALL_CLI,
  installPrompt: INSTALL_PROMPT,
  showMcpEndpoint: false,
  links: [
    {
      href: "https://github.com/ditto-assistant/ditto-hermes",
      label: "Ditto skill repo",
      context: "skill",
    },
    {
      href: "https://hermes-agent.nousresearch.com/docs",
      label: "Hermes Agent docs",
      context: "hermes_docs",
    },
    {
      href: "https://hermes-agent.nousresearch.com/docs/user-guide/features/skills",
      label: "Hermes skills system",
      context: "hermes_skills_docs",
    },
  ],
}

const HermesConnect: Component = () => <ConnectShell brand={HERMES_BRAND} />

export default HermesConnect
