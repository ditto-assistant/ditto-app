import type { AutomationTool } from "@/api/automations"
import type { TemplateRequirement } from "@/api/workflowTemplates"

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

// Native Google services, by tool-name prefix, for a Connect offer.
const GOOGLE_SERVICES: Record<string, string> = {
  calendar: "calendar",
  gmail: "gmail",
  drive: "drive",
  docs: "docs",
  sheets: "sheets",
}

// Composio toolkit slugs whose display name isn't the slug itself.
const TOOLKIT_NAMES: Record<string, string> = {
  gmail: "Gmail",
  googlecalendar: "Google Calendar",
  googledocs: "Google Docs",
  googlesheets: "Google Sheets",
  googledrive: "Google Drive",
}

/**
 * How to connect the app behind a tool the catalog no longer has, read from
 * the tool's name: native Google tools are `calendar_…`/`gmail_…`, Composio
 * tools `<toolkit>__…`, Slack's `slack_…`. Null when the name says nothing.
 */
export function connectForTool(name: string): TemplateRequirement | null {
  const i = name.indexOf("__")
  if (i > 0) {
    const toolkit = name.slice(0, i)
    return {
      app:
        TOOLKIT_NAMES[toolkit] ??
        toolkit.charAt(0).toUpperCase() + toolkit.slice(1),
      tools: [name],
      connect: { kind: "composio", toolkit },
    }
  }
  const prefix = name.split("_")[0]
  if (GOOGLE_SERVICES[prefix])
    return {
      app: GOOGLE_APPS[prefix],
      tools: [name],
      connect: { kind: "google", service: GOOGLE_SERVICES[prefix] },
    }
  if (prefix === "slack")
    return { app: "Slack", tools: [name], connect: { kind: "slack" } }
  return null
}

/**
 * The apps a workflow's steps name tools from that the catalog doesn't have —
 * the app was disconnected or its service switched off after the workflow was
 * saved — one Connect offer per app. The save path drops unknown tools, so
 * this only happens when a connection goes away later, and then the step
 * silently loses that source.
 */
export function disconnectedApps(
  steps: { allowedTools?: string[] }[],
  catalog: AutomationTool[]
): TemplateRequirement[] {
  const known = new Set(catalog.map((t) => t.name))
  // An app that is still connected is not offered again, even when the one
  // tool the step names is gone: a provider can retire a single action, and
  // "Connect Gmail" beside a connected Gmail would be wrong.
  const connected = new Set(connectedApps(catalog).map((a) => a.app))
  const out: TemplateRequirement[] = []
  for (const s of steps) {
    for (const name of s.allowedTools ?? []) {
      if (known.has(name)) continue
      const req = connectForTool(name)
      if (!req || connected.has(req.app)) continue
      const have = out.find((r) => r.app === req.app)
      if (!have) out.push(req)
      else if (!have.tools.includes(name)) have.tools.push(name)
    }
  }
  return out
}
