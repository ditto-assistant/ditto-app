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
  publish_artifact: msg("publishes a file with a public share link"),
  stage_site: msg("stages a multi-file site without publishing it"),
  publish_site: msg("publishes a site or artifact to a live Ditto domain"),
  attach_custom_domain: msg("attaches a custom domain to a site or artifact"),
  search_web: msg("searches the web"),
  search_x: msg("searches X"),
  read_links: msg("reads web pages"),
  read_link: msg("reads a web page"),
  notify_me: msg("sends you a notification"),
  send_email: msg("sends an email"),
  create_image: msg("creates an image"),
  run_code: msg("runs code"),
  execute_agent_job: msg("starts a Ditto Code task"),
  // A script's own model calls: one tool-free answer each.
  ai_decide: msg("answers a yes or no question about what was fetched"),
  ai_infer: msg("works something out from what was fetched"),
}

// The same actions as something a step can or can't do ("it can't read web
// pages", "needs your OK to read web pages").
const TOOL_ABILITIES: Record<string, string> = {
  search_memories: msg("search your memories"),
  search_memories_in_subjects: msg("search your memories"),
  fetch_memories: msg("read memories"),
  search_subjects: msg("look up topics"),
  save_memory: msg("save a memory"),
  save_artifact: msg("save a file"),
  publish_artifact: msg("publish a file with a public share link"),
  stage_site: msg("stage a multi-file site without publishing it"),
  publish_site: msg("publish a site or artifact to a live Ditto domain"),
  attach_custom_domain: msg("attach a custom domain to a site or artifact"),
  search_web: msg("search the web"),
  search_x: msg("search X"),
  read_links: msg("read web pages"),
  read_link: msg("read a web page"),
  notify_me: msg("send you a notification"),
  send_email: msg("send an email"),
  create_image: msg("create images"),
  run_code: msg("run code"),
  execute_agent_job: msg("start a Ditto Code task"),
  ai_decide: msg("answer a yes or no question about what was fetched"),
  ai_infer: msg("work something out from what was fetched"),
}

// Built-in tools whose effect reaches other people or can't be taken back.
const OUTWARD_TOOLS = new Set([
  "send_email",
  "publish_artifact",
  "publish_site",
  "attach_custom_domain",
])

// Connected apps by their tool prefix ("slack__send_message"), as people
// write them. Anything else is capitalized as-is.
const APP_NAMES: Record<string, string> = {
  t3_code: "T3 Code",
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
  // Creating a message, post, comment or reply puts words in front of other
  // people: it is a post, not an addition to the person's own things.
  if (/^(create|add|new)_(message|post|comment|reply|tweet|dm)\b/.test(action))
    return "post"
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

// A connected-app tool ("slack__send_message"): its app, what it does, and
// the action as named ("list_pull_requests").
function connectedTool(
  name: string
): { appName: string; verb: AppVerb; action: string } | undefined {
  const parts = name.split("__")
  if (parts.length !== 2 || !parts[0] || !parts[1]) return undefined
  const app = parts[0].toLowerCase()
  const appName = APP_NAMES[app] ?? sentence(app.replace(/[_-]+/g, " "))
  // "slack__slack_send_message": the app name repeated in the action.
  const action = parts[1].toLowerCase()
  const bare = action.startsWith(`${app}_`)
    ? action.slice(app.length + 1)
    : action
  return { appName, verb: appVerb(app, bare), action: bare }
}

/**
 * The connected app a tool belongs to ("slack__send_message" → Slack), for
 * the apps Ditto knows by name. A tool from anything else (a custom server, a
 * built-in) has no app here.
 */
export function toolApp(
  name: string
): { id: string; name: string } | undefined {
  const parts = name.split("__")
  if (parts.length !== 2 || !parts[0] || !parts[1]) return undefined
  const id = parts[0].toLowerCase()
  const known = APP_NAMES[id]
  return known ? { id, name: known } : undefined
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
 * A tool as something a step can do, e.g. "read web pages", "post to Slack":
 * for "it can't …" and "needs your OK to …".
 */
export function toolAbility(name: string, t: TranslateFn): string {
  const known = TOOL_ABILITIES[name]
  if (known) return t(known)
  const tool = connectedTool(name)
  if (tool) {
    const app = { app: tool.appName }
    switch (tool.verb) {
      case "email":
        return t(msg("send an email from {{app}}"), app)
      case "post":
        return t(msg("post to {{app}}"), app)
      case "delete":
        return t(msg("delete in {{app}}"), app)
      case "add":
        return t(msg("add to {{app}}"), app)
      case "update":
        return t(msg("update {{app}}"), app)
      case "read":
        return t(msg("read from {{app}}"), app)
      default:
        return t(msg("use {{app}}"), app)
    }
  }
  return t(msg("use {{tool}}"), {
    tool: name.replace(/_/g, " ").trim().toLowerCase(),
  })
}

// "list_pull_requests" → "pull requests": what a list/get/search action reads,
// when its name says so in a few plain words.
function readObject(action: string, verb: string): string | undefined {
  const rest = action.slice(verb.length).replace(/^_+/, "")
  const words = rest.split("_").filter(Boolean)
  if (!words.length || words.length > 3) return undefined
  if (words.some((w) => !/^[a-z]+$/.test(w))) return undefined
  return words.join(" ")
}

/**
 * A tool as a step summary names it: like toolAction, but a connected app's
 * read says what it reads when the name does ("lists pull requests on
 * GitHub" rather than "reads from GitHub").
 */
export function toolSummary(name: string, t: TranslateFn): string {
  const tool = connectedTool(name)
  if (tool && tool.verb === "read") {
    const verb = /^(list|get|fetch|search|find)/.exec(tool.action)?.[1]
    const things = verb ? readObject(tool.action, verb) : undefined
    if (verb && things) {
      const vars = { things, app: tool.appName }
      switch (verb) {
        case "list":
          return t(msg("lists {{things}} on {{app}}"), vars)
        case "search":
        case "find":
          return t(msg("searches {{things}} on {{app}}"), vars)
        default:
          return t(msg("gets {{things}} from {{app}}"), vars)
      }
    }
  }
  return toolAction(name, t)
}

/**
 * Several actions as one phrase: "reads web pages", "lists pull requests on
 * GitHub, then reads web pages", "a, b, then c".
 */
export function actionSequence(actions: string[], t: TranslateFn): string {
  const unique = [...new Set(actions)]
  if (unique.length <= 1) return unique[0] ?? ""
  return t(msg("{{first}}, then {{last}}"), {
    first: unique.slice(0, -1).join(", "),
    last: unique[unique.length - 1],
  })
}

/**
 * Alternatives as one phrase, for what a step can't do: "read web pages",
 * "read web pages or create images".
 */
export function abilityList(abilities: string[], t: TranslateFn): string {
  const unique = [...new Set(abilities)]
  if (unique.length <= 1) return unique[0] ?? ""
  return t(msg("{{first}} or {{last}}"), {
    first: unique.slice(0, -1).join(", "),
    last: unique[unique.length - 1],
  })
}

/**
 * The tools a Code Mode script calls, by the names the runner sees:
 * tools.x(…) → "x", tools.app.x(…) → "app__x", tools["x"](…), and
 * tools.call("x", …). Mirrors the backend's reading (scriptcalls.Sites): it
 * may miss a call written some other way, but never invents one.
 */
export function scriptToolCalls(script: string): string[] {
  const names: string[] = []
  const site =
    /\b(?:tools|mcp)(?:\.call\(\s*["']([\w.-]+)["']|((?:\.\w+|\[\s*["'][\w.-]+["']\s*\]){1,2})\s*\()/g
  for (const m of script.matchAll(site)) {
    const name = m[1]
      ? m[1]
      : [...(m[2] ?? "").matchAll(/\.(\w+)|\[\s*["']([\w.-]+)["']/g)]
          .map((part) => part[1] ?? part[2])
          .join("__")
    if (name && name !== "call" && !names.includes(name)) names.push(name)
  }
  return names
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
  const tool = connectedTool(name)
  if (tool?.verb === "use" && tool.action) {
    return t(msg("{{app}} · {{action}}"), {
      app: tool.appName,
      action: sentence(tool.action.replace(/[_-]+/g, " ")),
    })
  }
  return sentence(toolAction(name, t))
}

/**
 * "Lists pull requests on GitHub, then reads web pages" for a script step:
 * every app and action it calls, in the order it first calls them.
 */
export function scriptDescription(script: string, t: TranslateFn): string {
  const names = scriptToolCalls(script)
  if (names.length === 0) return t(msg("Prepares results for the next step"))
  return sentence(
    actionSequence(
      names.map((n) => toolSummary(n, t)),
      t
    )
  )
}

// Templates append a standing instruction to every AI goal; it is for the
// model, not the reader.
const UNATTENDED = /\s*This runs unattended:[\s\S]*$/
// The answer format a suggestNextSteps step runs with (recipes/nextsteps.go).
// The backend no longer sends it: a step comes back with its goal as written
// and `suggestNextSteps: true`. This is only for a goal that still carries it
// (a card or a cached workflow from before that), and it only ever changes
// what is shown; the goal itself is never rewritten here.
const NEXT_STEPS = /\s*Finish with your answer as JSON:[\s\S]*$/

/**
 * The goal an AI step pursues, as shown: without instructions meant only for
 * the model. For display only.
 */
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
 * callers already describe routing in words). A decision step is described by
 * the question it asks.
 */
export function stepDescription(s: DescribableStep, t: TranslateFn): string {
  if (s.kind === "agentic" || s.kind === "decision")
    return goalDescription(s.goal ?? "")
  if (s.kind === "script") return scriptDescription(s.script ?? "", t)
  return ""
}
