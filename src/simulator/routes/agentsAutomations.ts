/**
 * Scheduled workflows (automations), their runs and parked actions, plus the
 * Code Mode helpers the automation editor calls. The legacy list handler in
 * mockFetchDittoAPI.ts serves `simulatorAutomationList()`, so every write here
 * shows up in Settings -> Workflows on the next refetch.
 *
 * Imported by mockFetchDittoAPI.ts: keep this module free of imports from it.
 */
import type {
  Automation,
  AutomationRun,
  AutomationWriteSpec,
  CodeModeIssue,
  ProposedAction,
  RunEvent,
} from "@/api/automations"
import { simulatorTimestamp } from "../mockChatState"
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import { isWorkflowsDocsScenario } from "../simulatorScenario"
import { startSimulatorRecipeRun } from "./agentsRecipes"
import { failure, route, type SimulatorRoute } from "./router"

const USER = "/api/v2/users/:userId"
const DAY_MS = 24 * 60 * 60 * 1000
const nowISO = () => new Date().toISOString()
const text = (value: unknown) => (typeof value === "string" ? value : "")

const automationDefaults = {
  userId: SIMULATOR_USER_ID,
  kgId: "",
  description: "",
  enabled: true,
  status: "active",
  triggerType: "cron",
  cronExpr: "",
  timezone: "America/New_York",
  runAt: null,
  nextRunAt: null,
  lastRunAt: null,
  lastRunStatus: "",
  attention: "",
  attentionDetail: "",
  failingSince: null,
  executionMode: "agentic",
  goal: "",
  script: "",
  model: "",
  recipeId: "",
  allowedTools: [],
  autoApproveTools: [],
  maxCostMillicents: 0,
  timeoutSeconds: 180,
  maxToolCalls: 64,
  maxTurns: 8,
  budgetMillicents: 0,
  spentMillicents: 0,
  maxRuns: 0,
  runCount: 0,
  runsReserved: 0,
  completionReason: "",
  finalRunId: "",
  finalRecipeRunId: "",
  consecutiveFailures: 0,
  disableOnFailureCount: 0,
  startAt: null,
  expiresAt: null,
  concurrencyPolicy: "skip",
  createdAt: simulatorTimestamp,
  updatedAt: simulatorTimestamp,
} satisfies Omit<Automation, "id" | "name">

// The workflows-docs scenarios: a few scheduled workflows a person would have,
// for the docs screens of the Workflows page.
const docsAutomations = (): Automation[] =>
  [
    {
      name: "Morning brief",
      description:
        "Your calendar for the day, mail that needs a reply, and three priorities.",
      cronExpr: "30 7 * * 1-5",
      goal: "Write the morning brief",
      runCount: 12,
    },
    {
      name: "Weekly competitor watch",
      description:
        "Searches the web for what competitors shipped this week and writes a short briefing.",
      cronExpr: "0 9 * * 1",
      goal: "Write the competitor briefing",
      runCount: 6,
    },
    {
      name: "Friday wins",
      description:
        "Collects what you finished this week into an update you can send as it is.",
      cronExpr: "0 15 * * 5",
      goal: "Write the weekly update",
      runCount: 4,
    },
  ].map((row, index) => ({
    ...automationDefaults,
    ...row,
    // The newest of the runs runsFor() seeds for it, so the row says when it
    // last ran and how that went.
    lastRunAt: new Date(
      Date.parse(simulatorTimestamp) - DAY_MS + 41_000
    ).toISOString(),
    lastRunStatus: "completed",
    id: `sim-docs-workflow-${index + 1}`,
  }))

// Enough scheduled rows to exercise the nested Settings scroller and real
// TanStack reset behavior; the harnesses key on these names and ids.
let automations: Automation[] = isWorkflowsDocsScenario()
  ? docsAutomations()
  : Array.from({ length: 18 }, (_, index) => ({
      ...automationDefaults,
      id: `sim-workflow-${index + 1}`,
      name: `Simulator workflow ${String(index + 1).padStart(2, "0")}`,
      description: `Stable scheduled workflow row ${index + 1}`,
      cronExpr: `${index % 60} 9 * * *`,
      goal: `Summarize simulator project ${index + 1}`,
      runCount: index,
    }))

let automationCounter = 0
let runCounter = 0
let actionCounter = 0
let eventCounter = 0
const runsByAutomation = new Map<string, AutomationRun[]>()
const eventsByRun = new Map<string, RunEvent[]>()
const actionsByRun = new Map<string, ProposedAction[]>()

/** Served by the legacy GET /automations handler in mockFetchDittoAPI.ts. */
/** Deleting a workflow deletes the schedules that run it, as the server does. */
export function removeSimulatorRecipeAutomations(recipeId: string): void {
  for (const row of automations) {
    if (row.recipeId !== recipeId) continue
    for (const run of runsByAutomation.get(row.id) ?? []) {
      eventsByRun.delete(run.id)
      actionsByRun.delete(run.id)
    }
    runsByAutomation.delete(row.id)
  }
  automations = automations.filter((row) => row.recipeId !== recipeId)
}

export const simulatorAutomationList = (): Automation[] =>
  automations.map((automation) => ({ ...automation }))

const findAutomation = (id: string) =>
  automations.find((automation) => automation.id === id)

/**
 * The schedule a multi-step workflow has now, from its automation row, or
 * null when it has none (never set, or deleted in Settings).
 */
export function simulatorRecipeSchedule(
  recipeId: string
): { cronExpr: string; timezone: string } | null {
  const row = automations.find((automation) => automation.recipeId === recipeId)
  return row ? { cronExpr: row.cronExpr, timezone: row.timezone } : null
}

/**
 * Sets (or with `cronExpr` null, removes) the schedule of a multi-step
 * workflow, in place: the row keeps its id and run count. Used by
 * workflowApply.ts, as the backend's applyRecipeSchedule.
 */
export function setSimulatorRecipeSchedule(
  recipeId: string,
  name: string,
  schedule: { cronExpr: string; timezone: string } | null
): Automation | undefined {
  const current = automations.find((row) => row.recipeId === recipeId)
  if (!schedule) {
    if (current) automations = automations.filter((row) => row !== current)
    return undefined
  }
  if (current) return patchAutomation(current.id, { name, ...schedule })
  automationCounter += 1
  const at = nowISO()
  const automation: Automation = {
    ...automationDefaults,
    id: `sim-automation-${automationCounter}`,
    name,
    triggerType: "cron",
    executionMode: "recipe",
    recipeId,
    ...schedule,
    createdAt: at,
    updatedAt: at,
  }
  automations = [automation, ...automations]
  return { ...automation }
}

function patchAutomation(id: string, patch: Partial<Automation>) {
  const current = findAutomation(id)
  if (!current) return undefined
  const next = { ...current, ...patch, updatedAt: nowISO() }
  automations = automations.map((row) => (row.id === id ? next : row))
  return { ...next }
}

function specFields(spec: Partial<AutomationWriteSpec>): Partial<Automation> {
  const out: Partial<Automation> = {}
  const keys = [
    "name",
    "description",
    "status",
    "triggerType",
    "cronExpr",
    "timezone",
    "runAt",
    "executionMode",
    "goal",
    "script",
    "model",
    "recipeId",
    "allowedTools",
    "autoApproveTools",
    "maxCostMillicents",
    "timeoutSeconds",
    "maxToolCalls",
    "maxTurns",
    "budgetMillicents",
    "maxRuns",
    "disableOnFailureCount",
    "startAt",
    "expiresAt",
    "concurrencyPolicy",
  ] as const
  for (const key of keys) {
    if (spec[key] !== undefined) Object.assign(out, { [key]: spec[key] })
  }
  if (typeof spec.enabled === "boolean") out.enabled = spec.enabled
  if (out.triggerType === "once") out.nextRunAt = out.runAt ?? null
  return out
}

function event(runId: string, eventType: string, payload: unknown, at: string) {
  eventCounter += 1
  const row: RunEvent = {
    id: `sim-run-event-${eventCounter}`,
    runId,
    eventType,
    payload,
    createdAt: at,
  }
  eventsByRun.set(runId, [...(eventsByRun.get(runId) ?? []), row])
}

const outputFor = (automation: Automation) =>
  automation.executionMode === "script"
    ? "Script finished: saved the digest to automations/latest.md."
    : `${automation.goal || automation.name}: done. Three updates since the last run, saved to Files.`

/** Seed a few past scheduled runs so a workflow's history is never empty. */
function runsFor(automation: Automation): AutomationRun[] {
  const existing = runsByAutomation.get(automation.id)
  if (existing) return existing
  const base = Date.parse(simulatorTimestamp)
  const seeded = Array.from(
    { length: Math.min(automation.runCount, 3) },
    (_, index): AutomationRun => {
      const startedAt = new Date(base - (index + 1) * DAY_MS).toISOString()
      const finishedAt = new Date(
        base - (index + 1) * DAY_MS + 41_000
      ).toISOString()
      const id = `${automation.id}-run-${index + 1}`
      event(id, "run_started", { trigger: "scheduled" }, startedAt)
      event(id, "run_completed", { output: outputFor(automation) }, finishedAt)
      return {
        id,
        automationId: automation.id,
        userId: SIMULATOR_USER_ID,
        status: "completed",
        trigger: "scheduled",
        startedAt,
        finishedAt,
        output: outputFor(automation),
        errorMessage: "",
        errorCode: "",
        inputTokens: 6_400,
        outputTokens: 900,
        costMillicents: 140,
        pendingActionsCount: 0,
        recipeRunId: "",
        createdAt: startedAt,
      }
    }
  )
  runsByAutomation.set(automation.id, seeded)
  return seeded
}

function findRun(runId: string) {
  for (const automation of automations) {
    const run = runsFor(automation).find((candidate) => candidate.id === runId)
    if (run) return run
  }
  return undefined
}

function findAction(actionId: string) {
  for (const actions of actionsByRun.values()) {
    const action = actions.find((candidate) => candidate.id === actionId)
    if (action) return action
  }
  return undefined
}

/** Outbound mail is approval-gated unless the workflow pre-authorized it. */
const GATED_TOOLS = new Set(["send_email"])

function runNow(automation: Automation): AutomationRun {
  runCounter += 1
  const at = nowISO()
  const id = `sim-automation-run-${runCounter}`
  const gated = automation.allowedTools.find(
    (tool) =>
      GATED_TOOLS.has(tool) && !automation.autoApproveTools.includes(tool)
  )
  event(id, "run_started", { trigger: "manual" }, at)
  let run: AutomationRun = {
    id,
    automationId: automation.id,
    userId: SIMULATOR_USER_ID,
    status: "completed",
    trigger: "manual",
    startedAt: at,
    finishedAt: at,
    output: outputFor(automation),
    errorMessage: "",
    errorCode: "",
    inputTokens: 5_800,
    outputTokens: 760,
    costMillicents: 120,
    pendingActionsCount: 0,
    recipeRunId: "",
    createdAt: at,
  }
  // A multi-step workflow's schedule dispatches a run of the workflow; the
  // app follows recipeRunId to it.
  const recipeRun =
    automation.executionMode === "recipe" && automation.recipeId
      ? startSimulatorRecipeRun(automation.recipeId, automation.kgId)
      : undefined
  if (recipeRun) run = { ...run, output: "", recipeRunId: recipeRun.id }
  if (gated) {
    actionCounter += 1
    const action: ProposedAction = {
      id: `sim-automation-action-${actionCounter}`,
      runId: id,
      automationId: automation.id,
      userId: SIMULATOR_USER_ID,
      toolName: gated,
      args: {
        to: "priya@northstar.example",
        subject: `${automation.name}: this week`,
        body: "Hi Priya, here is this week's summary. Three updates, no blockers.",
      },
      summary: "Email this run's summary to priya@northstar.example",
      status: "pending",
      createdAt: at,
      resolvedAt: null,
    }
    actionsByRun.set(id, [action])
    event(id, "action_proposed", { actionId: action.id, tool: gated }, at)
    run = {
      ...run,
      status: "awaiting_approval",
      finishedAt: null,
      output: "",
      pendingActionsCount: 1,
    }
  } else {
    event(id, "run_completed", { output: run.output }, at)
  }
  runsByAutomation.set(automation.id, [run, ...runsFor(automation)])
  patchAutomation(automation.id, {
    runCount: automation.runCount + 1,
    lastRunAt: at,
    lastRunStatus: run.status,
  })
  return run
}

function resolveAction(actionId: string, decision: "applied" | "rejected") {
  const action = findAction(actionId)
  if (!action) return failure(404, "This action is no longer waiting.")
  if (action.status !== "pending")
    return failure(409, "This action was already decided.")
  const at = nowISO()
  Object.assign(action, {
    status: decision,
    resolvedAt: at,
    result:
      decision === "applied"
        ? { sent: true, messageId: `sim-mail-${action.id}` }
        : undefined,
  })
  event(action.runId, `action_${decision}`, { actionId }, at)
  const run = findRun(action.runId)
  const automation = run && findAutomation(run.automationId)
  if (run && automation) {
    const pending = (actionsByRun.get(run.id) ?? []).filter(
      (candidate) => candidate.status === "pending"
    ).length
    Object.assign(run, {
      pendingActionsCount: pending,
      ...(pending === 0
        ? {
            status: "completed",
            finishedAt: at,
            output:
              decision === "applied"
                ? `${outputFor(automation)} The summary email was sent.`
                : `${outputFor(automation)} The summary email was skipped.`,
          }
        : {}),
    })
    if (pending === 0) {
      event(run.id, "run_completed", { output: run.output }, at)
      patchAutomation(automation.id, { lastRunStatus: "completed" })
    }
  }
  return { ...action }
}

// --- Code Mode -------------------------------------------------------------

const KNOWN_TOOLS = new Set([
  "search_memories",
  "search_subjects",
  "fetch_memories",
  "save_memory",
  "save_artifact",
  "search_web",
  "read_links",
  "notify_me",
  "execute_agent_job",
  "calendar_list_events",
  "sheets_read",
  "send_email",
  ...Array.from(
    { length: 80 },
    (_, index) => `simulator_tool_${String(index + 1).padStart(2, "0")}`
  ),
])

export function validateCodeModeScript(script: string): CodeModeIssue[] {
  if (!script.trim())
    return [{ severity: "error", message: "The script is empty." }]
  const issues: CodeModeIssue[] = []
  // Optional tools a script checks for first aren't mistakes.
  const guarded = new Set(
    [...script.matchAll(/\btypeof\s+tools\.([A-Za-z_]\w*)/g)].map((m) => m[1])
  )
  script.split("\n").forEach((line, index) => {
    for (const match of line.matchAll(/\btools\.([A-Za-z_][\w]*)/g)) {
      // tools.call(name, …) is Code Mode's call-by-name, not a tool.
      if (
        match[1] === "call" ||
        KNOWN_TOOLS.has(match[1]) ||
        guarded.has(match[1])
      )
        continue
      issues.push({
        severity: "error",
        message: `Unknown tool "${match[1]}". Pick one from the tool reference.`,
        line: index + 1,
        column: (match.index ?? 0) + 1,
      })
    }
  })
  let depth = 0
  for (const char of script) {
    if (char === "(" || char === "{" || char === "[") depth += 1
    if (char === ")" || char === "}" || char === "]") depth -= 1
  }
  if (depth !== 0)
    issues.push({
      severity: "error",
      message: "Brackets are unbalanced. Check the last block you edited.",
    })
  if (!/\breturn\b/.test(script))
    issues.push({
      severity: "warning",
      message: "The script never returns a value, so runs will show no output.",
    })
  return issues
}

const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "digest"

function titleFrom(description: string) {
  const words = description.trim().split(/\s+/).slice(0, 5).join(" ")
  const title = words.replace(/[.!?:;,]+$/, "")
  return title ? title.charAt(0).toUpperCase() + title.slice(1) : "New workflow"
}

function scriptFor(description: string) {
  const title = titleFrom(description)
  return [
    `const found = tools.search_memories({ queries: [${JSON.stringify(description.trim().slice(0, 60) || "this week")}] })`,
    `const body = "# ${title.replace(/"/g, "'")}\\n\\n" + JSON.stringify(found, null, 2)`,
    `tools.save_artifact({ path: "automations/${slugify(title)}.md", content: body })`,
    `return "Saved ${title.replace(/"/g, "'")}"`,
  ].join("\n")
}

function cronFor(description: string) {
  const lower = description.toLowerCase()
  if (/weekday|every morning|each morning/.test(lower)) return "0 9 * * 1-5"
  if (/week|monday/.test(lower)) return "0 9 * * 1"
  if (/hour/.test(lower)) return "0 * * * *"
  return "0 9 * * *"
}

// `__dittoSimulator.failNextScheduleSave(n)`: the next n schedule creates
// fail, to see "The workflow was created, but its schedule wasn't saved."
let scheduleSaveFailures = 0
export function failNextSimulatorScheduleSaves(count: number) {
  scheduleSaveFailures = Math.max(0, count)
}
const scheduleKeys = new Map<string, string>()

export const agentAutomationRoutes: SimulatorRoute[] = [
  route("POST", `${USER}/automations/synthesize`, ({ body }) => {
    const description = text(body.description).trim()
    if (!description) return failure(400, "Describe the workflow first.")
    const wantsScript = /script|code/i.test(description)
    return {
      draft: {
        name: titleFrom(description),
        description,
        triggerType: "cron",
        cronExpr: cronFor(description),
        timezone: "America/New_York",
        runAt: "",
        executionMode: wantsScript ? "script" : "agentic",
        goal: wantsScript ? "" : description,
        script: wantsScript ? scriptFor(description) : "",
        allowedTools: ["search_memories", "save_memory"],
      },
      issues: [],
      model: "gpt-5.4-mini",
      attempts: 1,
      ok: true,
    }
  }),

  route("POST", `${USER}/automations`, ({ body }) => {
    const spec = body as Partial<AutomationWriteSpec>
    if (!text(spec.name).trim())
      return failure(400, "Give the workflow a name.")
    // A scripted outage: the workflow was created, its schedule was not.
    if (scheduleSaveFailures > 0) {
      scheduleSaveFailures -= 1
      return failure(503, "The schedule could not be saved right now.")
    }
    // The same schedule asked for twice is one schedule.
    const key = text(spec.idempotencyKey)
    const made = key
      ? automations.find((row) => row.id === scheduleKeys.get(key))
      : undefined
    if (made) return { ...made }
    automationCounter += 1
    if (key) scheduleKeys.set(key, `sim-automation-${automationCounter}`)
    const at = nowISO()
    const automation: Automation = {
      ...automationDefaults,
      id: `sim-automation-${automationCounter}`,
      name: text(spec.name).trim(),
      kgId: text(spec.kgId),
      ...specFields(spec),
      createdAt: at,
      updatedAt: at,
    }
    automations = [automation, ...automations]
    return { ...automation }
  }),

  route(
    "GET",
    `${USER}/automations/:id`,
    ({ params }) =>
      findAutomation(params.id) ??
      failure(404, "This workflow no longer exists.")
  ),

  route("PATCH", `${USER}/automations/:id`, ({ params, body }) => {
    const updated = patchAutomation(
      params.id,
      specFields(body as Partial<AutomationWriteSpec>)
    )
    return updated ?? failure(404, "This workflow no longer exists.")
  }),

  route("DELETE", `${USER}/automations/:id`, ({ params }) => {
    if (!findAutomation(params.id))
      return failure(404, "This workflow no longer exists.")
    automations = automations.filter((row) => row.id !== params.id)
    runsByAutomation.delete(params.id)
    return { deleted: true }
  }),

  route(
    "POST",
    `${USER}/automations/:id/pause`,
    ({ params }) =>
      patchAutomation(params.id, { enabled: false, nextRunAt: null }) ??
      failure(404, "This workflow no longer exists.")
  ),

  route(
    "POST",
    `${USER}/automations/:id/resume`,
    ({ params }) =>
      patchAutomation(params.id, {
        enabled: true,
        attention: "",
        attentionDetail: "",
        consecutiveFailures: 0,
      }) ?? failure(404, "This workflow no longer exists.")
  ),

  route("POST", `${USER}/automations/:id/run-now`, ({ params }) => {
    const automation = findAutomation(params.id)
    return automation
      ? runNow(automation)
      : failure(404, "This workflow no longer exists.")
  }),

  route("GET", `${USER}/automations/:id/runs`, ({ params }) => {
    const automation = findAutomation(params.id)
    return automation
      ? { runs: runsFor(automation).map((run) => ({ ...run })) }
      : failure(404, "This workflow no longer exists.")
  }),

  route("GET", `${USER}/automation-runs/:runId`, ({ params }) => {
    const run = findRun(params.runId)
    if (!run) return failure(404, "This run no longer exists.")
    return {
      run: { ...run },
      events: eventsByRun.get(run.id) ?? [],
      actions: actionsByRun.get(run.id) ?? [],
    }
  }),

  route("POST", `${USER}/automation-actions/:actionId/apply`, ({ params }) =>
    resolveAction(params.actionId, "applied")
  ),

  route("POST", `${USER}/automation-actions/:actionId/reject`, ({ params }) =>
    resolveAction(params.actionId, "rejected")
  ),

  route("POST", `${USER}/code-mode/validate`, ({ body }) => {
    const issues = validateCodeModeScript(text(body.script))
    return {
      valid: !issues.some((issue) => issue.severity === "error"),
      issues,
    }
  }),

  route("POST", `${USER}/code-mode/synthesize`, ({ body }) => {
    const description = text(body.description).trim()
    if (!description) return failure(400, "Describe what the script does.")
    const script = scriptFor(description)
    return {
      script,
      issues: validateCodeModeScript(script),
      model: text(body.model) || "gpt-5.4-mini",
      attempts: 1,
      ok: true,
    }
  }),

  // Ghost-text completion: suggest a tool call where one obviously fits.
  route("POST", `${USER}/code-mode/complete`, ({ body }) => {
    const line = text(body.prefix).split("\n").at(-1) ?? ""
    let completion = ""
    if (/\btools\.$/.test(line))
      completion = 'search_memories({ queries: ["this week"] })'
    else if (/=\s*$/.test(line))
      completion = `${line.endsWith(" ") ? "" : " "}tools.search_memories({ queries: ["this week"] })`
    else if (/^\s*return\s*$/.test(line)) completion = ' "Done"'
    return { completion, model: "gpt-5.4-mini" }
  }),
]
