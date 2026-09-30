import { msg, type TranslateFn } from "@/i18n"

// Plain-language descriptions of workflow steps, for people who never read
// code. A script step is described by what it does (the tools it calls), not by
// its first line of JavaScript.

const TOOL_ACTIONS: Record<string, string> = {
  search_memories: msg("searches your memories"),
  search_memories_in_subjects: msg("searches your memories"),
  fetch_memories: msg("reads memories"),
  search_subjects: msg("looks up topics"),
  save_memory: msg("saves a memory"),
  save_artifact: msg("saves a file"),
  search_web: msg("searches the web"),
  search_x: msg("searches X"),
  read_links: msg("reads web pages"),
  read_link: msg("reads a web page"),
  notify_me: msg("sends you a notification"),
  send_email: msg("sends an email"),
  create_image: msg("creates an image"),
  run_code: msg("runs code"),
  execute_agent_job: msg("starts a Ditto Code task"),
}

// Built-in tools whose effect reaches other people or can't be taken back.
const OUTWARD_TOOLS = new Set(["send_email"])

// Connected apps by their tool prefix ("slack__send_message"), as people
// write them. Anything else is capitalized as-is.
const APP_NAMES: Record<string, string> = {
  slack: "Slack",
  gmail: "Gmail",
  github: "GitHub",
  gitlab: "GitLab",
  googlecalendar: "Google Calendar",
  google_calendar: "Google Calendar",
  googledrive: "Google Drive",
  google_drive: "Google Drive",
  googledocs: "Google Docs",
  googlesheets: "Google Sheets",
  notion: "Notion",
  linear: "Linear",
  jira: "Jira",
  confluence: "Confluence",
  discord: "Discord",
  telegram: "Telegram",
  microsoftteams: "Microsoft Teams",
  outlook: "Outlook",
  hubspot: "HubSpot",
  asana: "Asana",
  trello: "Trello",
  dropbox: "Dropbox",
  twitter: "X",
  x: "X",
}

const EMAIL_APPS = new Set(["gmail", "outlook"])

type AppVerb = "email" | "post" | "delete" | "add" | "update" | "read" | "use"

// What a connected-app action does, from the verb its name starts with.
function appVerb(app: string, action: string): AppVerb {
  if (/^(send|post|chat_post|reply|forward|publish|share)/.test(action))
    return EMAIL_APPS.has(app) || /mail/.test(action) ? "email" : "post"
  if (/^(delete|remove|trash|archive|cancel)/.test(action)) return "delete"
  if (/^(create|add|insert|new|upload|schedule)/.test(action)) return "add"
  if (/^(update|edit|modify|patch|set|move|rename)/.test(action))
    return "update"
  if (
    /^(list|get|fetch|read|search|find|query|retrieve|download|view)/.test(
      action
    )
  )
    return "read"
  return "use"
}

// A connected-app tool ("slack__send_message"): its app and what it does.
function connectedTool(
  name: string
): { appName: string; verb: AppVerb } | undefined {
  const parts = name.split("__")
  if (parts.length !== 2 || !parts[0] || !parts[1]) return undefined
  const app = parts[0].toLowerCase()
  const appName = APP_NAMES[app] ?? app.charAt(0).toUpperCase() + app.slice(1)
  // "slack__slack_send_message": the app name repeated in the action.
  const action = parts[1].toLowerCase()
  const bare = action.startsWith(`${app}_`)
    ? action.slice(app.length + 1)
    : action
  return { appName, verb: appVerb(app, bare) }
}

/** A tool as a short action phrase, e.g. "searches the web", "posts to Slack". */
export function toolAction(name: string, t: TranslateFn): string {
  const known = TOOL_ACTIONS[name]
  if (known) return t(known)
  const tool = connectedTool(name)
  if (tool) {
    const app = { app: tool.appName }
    switch (tool.verb) {
      case "email":
        return t(msg("sends an email from {{app}}"), app)
      case "post":
        return t(msg("posts to {{app}}"), app)
      case "delete":
        return t(msg("deletes in {{app}}"), app)
      case "add":
        return t(msg("adds to {{app}}"), app)
      case "update":
        return t(msg("updates {{app}}"), app)
      case "read":
        return t(msg("reads from {{app}}"), app)
      default:
        return t(msg("uses {{app}}"), app)
    }
  }
  return name.replace(/_/g, " ").trim().toLowerCase()
}

/**
 * Whether a tool sends, posts or deletes: something that reaches other people
 * or can't be taken back, and so happens again on every run of a workflow.
 */
export function toolActsOutward(name: string): boolean {
  if (OUTWARD_TOOLS.has(name)) return true
  const verb = connectedTool(name)?.verb
  return verb === "email" || verb === "post" || verb === "delete"
}

function sentence(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s
}

/** A tool as a standalone label, e.g. "Reads web pages". */
export function toolActionTitle(name: string, t: TranslateFn): string {
  return sentence(toolAction(name, t))
}

/** "Searches your memories and saves a file" for a script step. */
export function scriptDescription(script: string, t: TranslateFn): string {
  const names: string[] = []
  for (const m of script.matchAll(/\btools\.([a-zA-Z0-9_]+)\s*\(/g))
    if (!names.includes(m[1])) names.push(m[1])
  if (names.length === 0) return t(msg("Prepares results for the next step"))
  const actions = names.map((n) => toolAction(n, t))
  const shown =
    actions.length <= 2
      ? actions.join(t(msg(" and ")))
      : `${actions.slice(0, 2).join(", ")}${t(msg(" and more"))}`
  return sentence(shown)
}

// Templates append a standing instruction to every AI goal; it is for the
// model, not the reader.
const UNATTENDED = /\s*This runs unattended:[\s\S]*$/
// And the answer format a suggestNextSteps step is given (recipes/nextsteps.go).
const NEXT_STEPS = /\s*Finish with your answer as JSON:[\s\S]*$/

/** The goal an AI step pursues, without instructions meant only for the model. */
export function goalDescription(goal: string): string {
  return goal.replace(NEXT_STEPS, "").replace(UNATTENDED, "").trim()
}

interface DescribableStep {
  kind: string
  goal?: string | null
  script?: string | null
}

/**
 * One plain line for a goal or script step, or "" for control steps (their
 * callers already describe routing in words).
 */
export function stepDescription(s: DescribableStep, t: TranslateFn): string {
  if (s.kind === "agentic") return goalDescription(s.goal ?? "")
  if (s.kind === "script") return scriptDescription(s.script ?? "", t)
  return ""
}
