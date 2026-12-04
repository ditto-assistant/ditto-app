/**
 * Workflows as code: what `apply_workflow` (the MCP tool behind
 * `heyditto workflows apply`) does to an account, for the simulator.
 *
 * The CLI talks to the backend, never to the app, so the app only sees the
 * result: a workflow that appears, or changes in place, on the Workflows page.
 * `window.__dittoSimulator.applyWorkflow(definition)` makes that write, as
 * the backend's ApplyWorkflow (pkg/api/v2/workflow_apply_config.go) does:
 *
 * - matched by slug: the first apply creates the workflow, a later one
 *   updates the same workflow, keeping its id, its step ids (by step key)
 *   and so its run history;
 * - a definition the save routes would refuse (workflowInvalidMessage)
 *   throws with that message and changes nothing;
 * - an unchanged definition writes nothing and reports "unchanged";
 * - the result lists what changed, in the backend's words ("name",
 *   "steps[gather].script", "schedule").
 *
 * A step may also carry `output`: what the simulator answers when that step
 * runs, so a demo's run shows the step outputs its scripts would return.
 */
import type { RecipeStepSpec } from "@/api/recipes"
import {
  findSimulatorRecipe,
  setSimulatorAppliedStepOutputs,
  workflowInvalidMessage,
  writeSimulatorRecipe,
} from "./mockRecipes"
import {
  setSimulatorRecipeSchedule,
  simulatorRecipeSchedule,
} from "./routes/agentsAutomations"
import { SIMULATOR_USER_ID } from "./simulatorConfig"

export interface SimulatorWorkflowStep {
  key: string
  name: string
  kind?: "agentic" | "script"
  goal?: string
  script?: string
  allowedTools?: string[]
  autoApproveTools?: string[]
  timeoutSeconds?: number
  maxToolCalls?: number
  maxTurns?: number
  budgetMillicents?: number
  /** What the simulator returns when this step runs. */
  output?: unknown
}

export interface SimulatorWorkflowDefinition {
  slug: string
  name: string
  description?: string
  schedule?: { cron: string; timezone?: string } | null
  steps: SimulatorWorkflowStep[]
}

export interface SimulatorWorkflowApplied {
  action: "create" | "update" | "unchanged"
  workflowId: string
  changes: string[]
}

const idsBySlug = new Map<string, string>()

// The workflow's schedule as it stands, read from its automation row rather
// than remembered from the last apply: Settings can edit or delete the row.
const scheduleKeyOf = (
  schedule: { cron: string; timezone?: string } | null | undefined
) => (schedule ? `${schedule.cron} ${schedule.timezone ?? "UTC"}` : "")

function currentScheduleKey(recipeId: string) {
  const row = simulatorRecipeSchedule(recipeId)
  return row
    ? scheduleKeyOf({ cron: row.cronExpr, timezone: row.timezone })
    : ""
}

const STEP_FIELDS = [
  ["name", "name"],
  ["kind", "kind"],
  ["goal", "goal"],
  ["script", "script"],
  ["allowed_tools", "allowedTools"],
  ["auto_approve_tools", "autoApproveTools"],
  ["timeout_seconds", "timeoutSeconds"],
  ["max_tool_calls", "maxToolCalls"],
  ["max_turns", "maxTurns"],
  ["budget_millicents", "budgetMillicents"],
] as const

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? (Array.isArray(b) ? [] : "")) ===
  JSON.stringify(b ?? (Array.isArray(a) ? [] : ""))

function stepSpec(step: SimulatorWorkflowStep): RecipeStepSpec {
  return {
    key: step.key,
    outputKey: step.key,
    name: step.name,
    kind: step.kind ?? "agentic",
    goal: step.goal ?? "",
    script: step.script ?? "",
    allowedTools: step.allowedTools ?? [],
    autoApproveTools: step.autoApproveTools ?? [],
    timeoutSeconds: step.timeoutSeconds ?? 0,
    maxToolCalls: step.maxToolCalls ?? 0,
    maxTurns: step.maxTurns ?? 0,
    budgetMillicents: step.budgetMillicents ?? 0,
    onError: "stop",
  }
}

/** apply_workflow, matched by slug. */
export function applySimulatorWorkflow(
  def: SimulatorWorkflowDefinition
): SimulatorWorkflowApplied {
  const id = idsBySlug.get(def.slug) ?? `sim-workflow-${def.slug}`
  const existing = findSimulatorRecipe(id)
  const specs = def.steps.map(stepSpec)
  const recipe = {
    name: def.name,
    description: def.description ?? "",
    status: "active" as const,
    steps: specs.map((spec) => ({
      ...spec,
      // An existing step keeps its id, so the runs that used it stay linked.
      id: existing?.steps.find((s) => s.outputKey === spec.key)?.id,
    })),
  }
  // Refused as the recipe save routes refuse it, before anything changes.
  const invalid = workflowInvalidMessage(recipe)
  if (invalid) throw new Error(invalid)
  const scheduleKey = scheduleKeyOf(def.schedule)
  const scheduleChanged = currentScheduleKey(id) !== scheduleKey
  const changes: string[] = []
  if (!existing) {
    changes.push("name")
    if (def.description) changes.push("description")
    for (const step of def.steps) changes.push(`steps[${step.key}]`)
    if (def.schedule) changes.push("schedule")
  } else {
    if (existing.name !== def.name) changes.push("name")
    if ((existing.description ?? "") !== (def.description ?? ""))
      changes.push("description")
    for (const spec of specs) {
      const saved = existing.steps.find((s) => s.outputKey === spec.key)
      if (!saved) {
        changes.push(`steps[${spec.key}]`)
        continue
      }
      for (const [label, field] of STEP_FIELDS)
        if (!same(saved[field], spec[field]))
          changes.push(`steps[${spec.key}].${label}`)
    }
    for (const saved of existing.steps)
      if (!specs.some((spec) => spec.key === saved.outputKey))
        changes.push(`steps[${saved.outputKey}]`)
    if (scheduleChanged) changes.push("schedule")
  }

  idsBySlug.set(def.slug, id)
  const stepOutputs = new Map<string, unknown>()
  for (const step of def.steps)
    if (step.output !== undefined) stepOutputs.set(step.key, step.output)
  setSimulatorAppliedStepOutputs(id, stepOutputs)

  if (existing && changes.length === 0)
    return { action: "unchanged", workflowId: id, changes }

  writeSimulatorRecipe(SIMULATOR_USER_ID, id, recipe)
  // The schedule row carries the workflow's name, so a rename updates it too.
  if (scheduleChanged || (def.schedule && changes.includes("name")))
    setSimulatorRecipeSchedule(
      id,
      def.name,
      def.schedule
        ? {
            cronExpr: def.schedule.cron,
            timezone: def.schedule.timezone ?? "UTC",
          }
        : null
    )
  return { action: existing ? "update" : "create", workflowId: id, changes }
}
