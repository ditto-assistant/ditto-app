import type { AutomationTool } from "@/api/automations"

/**
 * Which connected apps a workflow step can read, stated from what the step is
 * actually allowed to call.
 *
 * A step's allowedTools is the whole story: an empty list means "every tool in
 * the catalog", so the step can reach any connected app; a non-empty list is a
 * restriction, and an app whose tools are not on it is out of reach no matter
 * what is connected. That list was invisible in the simple editor, so a digest
 * whose saved steps named only built-in tools looked as if it would read the
 * owner's Calendar and Gmail — it could not, and produced nothing until they
 * typed the information in by hand.
 */

// Native Google Workspace tools are grouped "google"; the app is the service
// named by the tool's prefix.
const GOOGLE_APPS: Record<string, string> = {
  calendar: "Google Calendar",
  gmail: "Gmail",
  drive: "Google Drive",
  docs: "Google Docs",
  sheets: "Google Sheets",
}

/**
 * The connected app a tool reads from, or null for a built-in/settings tool
 * (memories, web search, notifications…) that needs no connection.
 */
export function toolApp(tool: AutomationTool): string | null {
  switch (tool.group) {
    case "google": {
      const prefix = tool.name.split("_")[0]
      return GOOGLE_APPS[prefix] ?? "Google Workspace"
    }
    case "slack":
      return "Slack"
    case "composio": {
      if (tool.toolkit) return tool.toolkit
      const i = tool.name.indexOf("__")
      return i > 0 ? tool.name.slice(0, i) : tool.name
    }
    case "mcp":
      return "MCP servers"
    default:
      return null
  }
}

export interface ConnectedApp {
  app: string
  // Every catalog tool that belongs to the app, in catalog order.
  tools: string[]
}

/** The owner's connected apps, in first-seen catalog order. */
export function connectedApps(catalog: AutomationTool[]): ConnectedApp[] {
  const byApp = new Map<string, string[]>()
  for (const t of catalog) {
    const app = toolApp(t)
    if (!app) continue
    const list = byApp.get(app)
    if (list) list.push(t.name)
    else byApp.set(app, [t.name])
  }
  return [...byApp].map(([app, tools]) => ({ app, tools }))
}

export interface StepSources {
  /** False when allowedTools is empty: the step may use any tool. */
  restricted: boolean
  /** Connected apps this step can read. */
  apps: string[]
  /** Connected apps it cannot read because its tool list leaves them out. */
  blocked: ConnectedApp[]
}

export function stepSources(
  allowedTools: string[] | undefined,
  catalog: AutomationTool[]
): StepSources {
  const apps = connectedApps(catalog)
  const allowed = allowedTools ?? []
  if (allowed.length === 0) {
    return { restricted: false, apps: apps.map((a) => a.app), blocked: [] }
  }
  const set = new Set(allowed)
  const reachable = apps.filter((a) => a.tools.some((n) => set.has(n)))
  return {
    restricted: true,
    apps: reachable.map((a) => a.app),
    blocked: apps.filter((a) => !reachable.includes(a)),
  }
}

/**
 * allowedTools with one app's tools added. Only meaningful for a restricted
 * step — an unrestricted one already reaches every app.
 */
export function allowApp(allowedTools: string[], app: ConnectedApp): string[] {
  const out = [...allowedTools]
  for (const n of app.tools) if (!out.includes(n)) out.push(n)
  return out
}

/**
 * allowedTools with one app's tools removed, or null when that would empty the
 * list: an empty list means EVERY tool, the opposite of removing one app.
 */
export function disallowApp(
  allowedTools: string[],
  app: ConnectedApp
): string[] | null {
  const drop = new Set(app.tools)
  const out = allowedTools.filter((n) => !drop.has(n))
  return out.length > 0 ? out : null
}

/** Apps any of the workflow's steps can read, in connected-app order. */
export function workflowApps(
  steps: { allowedTools?: string[] }[],
  catalog: AutomationTool[]
): string[] {
  const seen = new Set<string>()
  for (const s of steps) {
    for (const a of stepSources(s.allowedTools, catalog).apps) seen.add(a)
  }
  return connectedApps(catalog)
    .map((a) => a.app)
    .filter((a) => seen.has(a))
}
