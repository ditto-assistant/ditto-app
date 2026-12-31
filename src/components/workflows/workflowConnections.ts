import { NO_TOOLS } from "@/api/automations"
import type { TemplateRequirement } from "@/api/workflowTemplates"
import { scriptToolCalls, toolApp } from "@/components/recipes/stepDescription"

/**
 * Which apps a workflow needs that the person hasn't connected, read from
 * their tool catalog (`/automation-tools`: the tools a run could call right
 * now). A step that uses a tool from an app with nothing in the catalog would
 * stop every run there, so the editor says so before Create, with the same
 * connect flow the template gallery uses.
 *
 * The check is per app, not per tool: an app counts as connected when the
 * catalog has any tool of it. A tool the catalog happens not to list never
 * makes a connected app read as missing.
 */

// Native Google tools ("gmail_send", "calendar_create_event"): one account,
// a service each.
const GOOGLE_SERVICES: Record<string, string> = {
  gmail: "Gmail",
  calendar: "Google Calendar",
  docs: "Google Docs",
  sheets: "Google Sheets",
  drive: "Google Drive",
}

interface ToolAppRef {
  // Stable key for "is any tool of this app in the catalog".
  key: string
  requirement: TemplateRequirement
}

function appOf(tool: string): ToolAppRef | undefined {
  const app = toolApp(tool)
  if (app) {
    const connect =
      app.id === "github"
        ? { kind: "github" as const }
        : app.id === "slack"
          ? { kind: "slack" as const }
          : { kind: "composio" as const, toolkit: app.id }
    return {
      key: `app:${app.id}`,
      requirement: { app: app.name, tools: [], connect },
    }
  }
  const service = /^([a-z]+)_/.exec(tool)?.[1]
  if (service && GOOGLE_SERVICES[service] && !tool.includes("__"))
    return {
      key: `google:${service}`,
      requirement: {
        app: GOOGLE_SERVICES[service],
        tools: [],
        connect: { kind: "google", service },
      },
    }
  return undefined
}

/** Every tool a step may call: its lists, and what its code calls. */
export function stepToolNames(step: {
  allowedTools?: string[]
  autoApproveTools?: string[]
  script?: string
}): string[] {
  return [
    ...new Set([
      ...(step.allowedTools?.includes(NO_TOOLS)
        ? []
        : (step.allowedTools ?? [])),
      ...(step.autoApproveTools ?? []),
      ...(step.script ? scriptToolCalls(step.script) : []),
    ]),
  ]
}

/**
 * The apps these tools need that have no tool in the catalog, once each, in
 * the order they are first used.
 */
export function missingApps(
  tools: readonly string[],
  available: readonly string[]
): TemplateRequirement[] {
  const connected = new Set(
    available.flatMap((name) => {
      const ref = appOf(name)
      return ref ? [ref.key] : []
    })
  )
  const missing = new Map<string, TemplateRequirement>()
  for (const tool of tools) {
    const ref = appOf(tool)
    if (!ref || connected.has(ref.key)) continue
    const known = missing.get(ref.key)
    if (known) known.tools.push(tool)
    else missing.set(ref.key, { ...ref.requirement, tools: [tool] })
  }
  return [...missing.values()]
}

/** Whether any of these tools belongs to an app a person connects. */
export function usesConnectableApp(tools: readonly string[]): boolean {
  return tools.some((tool) => appOf(tool) !== undefined)
}
