/**
 * The connected apps whose tools the simulator's tool catalog
 * (`/automation-tools`) lists. The workflow editor reads that catalog to tell
 * whether an app a step needs is connected.
 *
 * `window.__dittoSimulator.setDisconnectedApps(["slack"])` takes an app's
 * tools out of the catalog, so the "Connect Slack to use this" state can be
 * seen and tested.
 */
const TOOLS: Record<string, { name: string; label: string; gated: boolean }[]> =
  {
    github: [
      {
        name: "github__list_pull_requests",
        label: "List pull requests",
        gated: false,
      },
      {
        name: "github__get_pull_request",
        label: "Get a pull request",
        gated: false,
      },
    ],
    slack: [
      { name: "slack__send_message", label: "Send a message", gated: true },
    ],
  }

let disconnected = new Set<string>()

/** Play these apps as not connected (their tools leave the catalog). */
export function setSimulatorDisconnectedApps(apps: string[]): void {
  disconnected = new Set(apps.map((app) => app.toLowerCase()))
}

export function simulatorConnectedAppTools() {
  return Object.entries(TOOLS)
    .filter(([app]) => !disconnected.has(app))
    .flatMap(([app, tools]) =>
      tools.map((tool) => ({
        name: tool.name,
        label: tool.label,
        group: app,
        description: `${tool.label} (simulator).`,
        requiresApproval: tool.gated,
      }))
    )
}
