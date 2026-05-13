import { Component } from "solid-js"
import ConnectShell, { ConnectBrand } from "@/screens/connect/ConnectShell"

const INSTALL_PROMPT = `Install the skill "Ditto" (ditto/ditto) from ClawHub.
Skill page: https://clawhub.ai/ditto/ditto
Keep the work scoped to this skill only.
After install, inspect the skill metadata and help me finish setup.
Required binaries: ditto
Use only the metadata you can verify from ClawHub; do not invent missing requirements.
Ask before making any broader environment changes.`

const OPENCLAW_BRAND: ConnectBrand = {
  trackEvent: "connect_openclaw",
  trackContext: "connect_openclaw",
  routePath: "/connect/openclaw",
  heroTitle: "Ditto for OpenClaw",
  heroDescription: () => (
    <>
      Create an API key, paste it into OpenClaw as{" "}
      <code class="rounded bg-muted px-1 py-0.5 text-xs">DITTO_API_KEY</code>.
    </>
  ),
  defaultKeyName: "OpenClaw",
  revokeMessage: (keyName) =>
    `Are you sure you want to revoke "${keyName}"? OpenClaw will lose access to your Ditto memories immediately.`,
  installCli: "openclaw skills install ditto",
  installPrompt: INSTALL_PROMPT,
  showMcpEndpoint: false,
  links: [
    {
      href: "https://clawhub.ai/ditto/ditto",
      label: "Ditto skill on ClawHub",
      context: "skill",
    },
    {
      href: "https://docs.openclaw.ai/",
      label: "OpenClaw docs",
      context: "openclaw_docs",
    },
    {
      href: "https://documentation.openclaw.ai/clawhub",
      label: "ClawHub docs",
      context: "clawhub_docs",
    },
  ],
}

const OpenClawConnect: Component = () => <ConnectShell brand={OPENCLAW_BRAND} />

export default OpenClawConnect
