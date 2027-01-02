import { snapshot } from "solid-js"
import type { Automation, AutomationWriteSpec } from "@/api/automations"
import type {
  InputParam,
  Recipe,
  RecipeWriteSpec,
  WorkflowOutputRouting,
  WorkflowOwner,
  WorkflowPlan,
} from "@/api/recipes"
import { isSchedulePaused } from "./runBudget"
import { keptStepLimits, type SimpleSeedStep } from "./simpleStepSpec"
import type { WorkflowBacking } from "./workflowSavePlan"

/**
 * What the WorkflowEditor is seeded with to edit a saved workflow. Shared by
 * the Workflows page and the in-chat workflow card, so both open the same
 * editor on the same workflow.
 */

export type EditorSchedule = {
  runMode: "manual" | "once" | "cron" | "event"
  cronExpr?: string
  runAt?: string
  timezone?: string
  maxRuns?: number
  expiresAt?: string
  // Prefilled from what the chat said ("Mondays at 9:00").
  suggestedNote?: string
}

export interface WorkflowEditSeed {
  name: string
  // Carries each step's identity and the settings the simple editor does not
  // expose, so a save preserves them instead of recreating the step.
  steps?: SimpleSeedStep[]
  // A simple-editor workflow's declared inputs, saved back as given.
  inputs?: InputParam[]
  // Its description, which the simple editor does not show: saved back as
  // loaded rather than cleared.
  description?: string
  // The plan its steps were assembled from, while it still has one.
  plan?: WorkflowPlan
  // A branchy workflow opens the editor straight into its inline graph
  // editor, seeded with this spec.
  advancedSpec?: RecipeWriteSpec
  // The workflow is a guide: it runs as a conversation in a chat.
  runsInChat?: boolean
  owner?: WorkflowOwner | null
  outputRouting?: WorkflowOutputRouting | null
  schedule: EditorSchedule
  existing: WorkflowBacking & {
    kgId?: string
    keepAutomation?: AutomationWriteSpec
    schedulePaused?: boolean
    openedFrom?: Recipe
  }
}

// A live recipe's full graph → a write spec the editor's inline graph editor
// seeds from (step keys = ids so edges round-trip through an edit unchanged).
export const recipeToWriteSpec = (r: Recipe): RecipeWriteSpec => ({
  name: r.name,
  description: r.description,
  steps: r.steps.map((s) => ({
    name: s.name,
    // Round-trip the persisted id so an edit REWRITES each step in place
    // rather than replacing it. A replaced step gets a new id, which
    // invalidates the frontier of any run suspended on it.
    id: s.id,
    key: s.id,
    kind: s.kind,
    goal: s.goal,
    script: s.script,
    model: s.model,
    allowedTools: s.allowedTools,
    autoApproveTools: s.autoApproveTools,
    inputMapping: s.inputMapping,
    outputKey: s.outputKey,
    // What the step answers with: a schema of its own, or suggested next
    // steps. Neither has a control in the editor, so both ride through.
    outputSchema: s.outputSchema,
    suggestNextSteps: s.suggestNextSteps,
    control: s.control,
    condition: s.condition,
    onError: s.onError,
    ...keptStepLimits(s),
  })),
  edges: r.edges.map((e) => ({
    from: e.fromStepId,
    to: e.toStepId,
    kind: e.kind,
    guard: e.guard,
    ordinal: e.ordinal,
    maxIterations: e.maxIterations,
  })),
  inputSchema: r.inputSchema,
  ...(r.owner?.agentId
    ? { ownerAgentId: r.owner.agentId, owner: r.owner }
    : {}),
  ...(r.outputRouting ? { outputRouting: r.outputRouting } : {}),
})

// The existing schedule row's full spec, so a simple-editor save preserves its
// budget/tools/limits (fields the editor doesn't surface).
export const automationToSpec = (a: Automation): AutomationWriteSpec => ({
  name: a.name,
  description: a.description,
  kgId: a.kgId,
  triggerType: a.triggerType,
  cronExpr: a.cronExpr,
  timezone: a.timezone,
  runAt: a.runAt,
  executionMode: a.executionMode,
  goal: a.goal,
  script: a.script,
  recipeId: a.recipeId,
  model: a.model,
  allowedTools: a.allowedTools,
  autoApproveTools: a.autoApproveTools,
  maxCostMillicents: a.maxCostMillicents,
  timeoutSeconds: a.timeoutSeconds,
  maxToolCalls: a.maxToolCalls,
  maxTurns: a.maxTurns,
  budgetMillicents: a.budgetMillicents,
  maxRuns: a.maxRuns,
  disableOnFailureCount: a.disableOnFailureCount,
  startAt: a.startAt,
  expiresAt: a.expiresAt,
  concurrencyPolicy: a.concurrencyPolicy,
})

// <input type=datetime-local> local wall-clock from an ISO string.
export const toLocalInput = (iso?: string | null): string => {
  if (!iso) return ""
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export const automationSchedule = (a: Automation): EditorSchedule =>
  a.triggerType === "event"
    ? {
        runMode: "event",
        ...(a.maxRuns > 0 ? { maxRuns: a.maxRuns } : {}),
        ...(a.expiresAt ? { expiresAt: toLocalInput(a.expiresAt) } : {}),
      }
    : a.triggerType === "cron"
      ? {
          runMode: "cron",
          cronExpr: a.cronExpr,
          timezone: a.timezone,
          ...(a.maxRuns > 0 ? { maxRuns: a.maxRuns } : {}),
          ...(a.expiresAt ? { expiresAt: toLocalInput(a.expiresAt) } : {}),
        }
      : { runMode: "once", runAt: toLocalInput(a.runAt), timezone: a.timezone }

/**
 * A saved workflow's steps as the simple editor takes them, or undefined when
 * its flow branches (edges or control steps) and needs the graph editor. A
 * question (an ask step) is one of the simple editor's steps. The one place
 * that decides this, so the Workflows page and the in-chat card open the same
 * workflow in the same editor.
 */
export function simpleSeedSteps(recipe: Recipe): SimpleSeedStep[] | undefined {
  const linear =
    (recipe.edges?.length ?? 0) === 0 &&
    recipe.steps.every(
      (s) => s.kind === "agentic" || s.kind === "script" || s.kind === "ask"
    )
  if (!linear) return undefined
  return recipe.steps.map((s) => ({
    type:
      s.kind === "script" || s.kind === "ask" ? s.kind : ("agentic" as const),
    control: s.kind === "ask" ? s.control : undefined,
    goal: s.goal,
    script: s.script,
    backendId: s.id,
    name: s.name,
    autoApproveTools: s.autoApproveTools,
    allowedTools: s.allowedTools,
    model: s.model,
    outputKey: s.outputKey,
    inputMapping: s.inputMapping,
    outputSchema: s.outputSchema,
    suggestNextSteps: s.suggestNextSteps,
    onError: s.onError,
    condition: s.condition,
    limits: keptStepLimits(s),
  }))
}

/**
 * The editor seed for a saved multi-step workflow and the schedule that
 * triggers it, if it has one. A flow that branches (edges or control steps)
 * seeds the graph editor; a straight list of steps seeds the simple one, and
 * a step that only runs when a condition holds is still part of that list.
 */
export function workflowEditSeed(
  rawRecipe: Recipe,
  rawAutomation?: Automation
): WorkflowEditSeed {
  const recipe = snapshot(rawRecipe)
  const automation = rawAutomation ? snapshot(rawAutomation) : undefined
  const authorKind = recipe.author?.kind?.trim()
  const authorAgentId = recipe.author?.agentId?.trim()
  const effectiveOwner: WorkflowOwner | undefined =
    recipe.owner ??
    ((!authorKind || authorKind === "agent") && authorAgentId
      ? {
          agentId: authorAgentId,
          agentUserId: recipe.author?.agentUserId ?? "",
        }
      : undefined)
  const base = {
    name: automation?.name || recipe.name,
    runsInChat: recipe.runsInChat === true,
    owner: effectiveOwner,
    outputRouting: recipe.outputRouting ?? undefined,
    plan: recipe.plan ?? undefined,
    schedule: automation
      ? automationSchedule(automation)
      : ({ runMode: "manual" } as EditorSchedule),
    existing: {
      recipeId: recipe.id,
      automationId: automation?.id,
      kgId: recipe.kgId,
      keepAutomation: automation && automationToSpec(automation),
      schedulePaused: automation && isSchedulePaused(automation),
      openedFrom: recipe,
    },
  }
  const steps = simpleSeedSteps(recipe)
  if (!steps) return { ...base, advancedSpec: recipeToWriteSpec(recipe) }
  return {
    ...base,
    steps,
    description: recipe.description,
    inputs: recipe.inputSchema,
  }
}
