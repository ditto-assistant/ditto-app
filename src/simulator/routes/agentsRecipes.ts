/**
 * Multi-step workflows (recipes): run now, run history, parked actions and the
 * synthesizer, plus the in-chat workflow card status. Recipe definitions stay
 * in mockRecipes.ts; runs live here. The legacy approvals-inbox handler in
 * mockFetchDittoAPI.ts serves `simulatorPendingRecipeActions()`.
 *
 * Imported by mockFetchDittoAPI.ts: keep this module free of imports from it.
 */
import type {
  ChatCardStatus,
  PendingRecipeAction,
  Recipe,
  RecipeProposedAction,
  RecipeRun,
  RecipeRunEvent,
  RecipeStepRun,
} from "@/api/recipes"
import { findSimulatorRecipe, saveSimulatorRecipe } from "../mockRecipes"
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import { failure, route, type SimulatorRoute } from "./router"

const USER = "/api/v2/users/:userId"
const nowISO = () => new Date().toISOString()
const text = (value: unknown) => (typeof value === "string" ? value : "")

/** Outbound mail parks for approval unless the step pre-authorized it. */
const GATED_TOOLS = new Set(["send_email"])

let runCounter = 0
let actionCounter = 0
let eventCounter = 0
const runs: RecipeRun[] = []
const chatCardStatuses = new Map<string, ChatCardStatus>()

const summary = ({
  stepRuns: _s,
  actions: _a,
  events: _e,
  ...run
}: RecipeRun) =>
  ({ ...run, stepRuns: [], actions: [], events: [] }) satisfies RecipeRun

function pushEvent(
  run: RecipeRun,
  type: string,
  payload: unknown,
  stepRunId: string | null = null
) {
  eventCounter += 1
  const row: RecipeRunEvent = {
    id: `sim-recipe-event-${eventCounter}`,
    stepRunId,
    type,
    payload,
    createdAt: nowISO(),
  }
  run.events = [...run.events, row]
}

function stepOutput(step: Recipe["steps"][number]) {
  if (step.kind === "script") return "Script finished and saved its result."
  return `${step.name}: ${step.goal || "done"} Summary saved for the next step.`
}

function runRecipe(recipe: Recipe, kgId: string): RecipeRun {
  runCounter += 1
  const at = nowISO()
  const run: RecipeRun = {
    id: `sim-recipe-run-${runCounter}`,
    recipeId: recipe.id,
    userId: SIMULATOR_USER_ID,
    kgId,
    status: "running",
    trigger: "manual",
    parentRunId: "",
    currentStep: 0,
    startedAt: at,
    finishedAt: null,
    inputTokens: 0,
    outputTokens: 0,
    costMillicents: 0,
    errorMessage: "",
    createdAt: at,
    stepRuns: [],
    actions: [],
    events: [],
  }
  pushEvent(run, "run_started", { trigger: "manual" })
  let parked = false
  recipe.steps.forEach((step, index) => {
    const stepRun: RecipeStepRun = {
      id: `${run.id}-step-${index + 1}`,
      recipeRunId: run.id,
      stepId: step.id,
      position: step.position,
      name: step.name,
      kind: step.kind,
      status: parked ? "pending" : "completed",
      inputTokens: parked ? 0 : 4_200,
      outputTokens: parked ? 0 : 640,
      costMillicents: parked ? 0 : 90,
      toolCalls: parked ? 0 : 2,
      iteration: 0,
      edgeTaken: "",
      errorMessage: "",
      startedAt: parked ? null : at,
      finishedAt: parked ? null : at,
      createdAt: at,
    }
    const gated = parked
      ? undefined
      : step.allowedTools.find(
          (tool) =>
            GATED_TOOLS.has(tool) && !step.autoApproveTools.includes(tool)
        )
    if (gated) {
      parked = true
      actionCounter += 1
      const action: RecipeProposedAction = {
        id: `sim-recipe-action-${actionCounter}`,
        stepRunId: stepRun.id,
        recipeRunId: run.id,
        userId: SIMULATOR_USER_ID,
        toolName: gated,
        toolCallId: `sim-recipe-call-${actionCounter}`,
        args: {
          to: "priya@northstarlabs.ai",
          subject: `${recipe.name}: update`,
          body: "Hi Priya, the workflow finished its review. Two items need your eyes this week.",
        },
        summary: "Email the review to priya@northstarlabs.ai",
        status: "pending",
        createdAt: at,
        resolvedAt: null,
      }
      run.actions = [...run.actions, action]
      Object.assign(stepRun, {
        status: "awaiting_approval",
        finishedAt: null,
        output: undefined,
      })
      run.currentStep = index
      pushEvent(run, "action_parked", { actionId: action.id }, stepRun.id)
    } else if (!parked) {
      stepRun.output = stepOutput(step)
      pushEvent(run, "step_completed", { output: stepRun.output }, stepRun.id)
    }
    run.stepRuns = [...run.stepRuns, stepRun]
  })
  run.inputTokens = run.stepRuns.reduce((sum, s) => sum + s.inputTokens, 0)
  run.outputTokens = run.stepRuns.reduce((sum, s) => sum + s.outputTokens, 0)
  run.costMillicents = run.stepRuns.reduce(
    (sum, s) => sum + s.costMillicents,
    0
  )
  if (parked) run.status = "awaiting_approval"
  else {
    run.status = "completed"
    run.finishedAt = at
    run.currentStep = Math.max(0, recipe.steps.length - 1)
    pushEvent(run, "run_completed", {})
  }
  runs.unshift(run)
  saveSimulatorRecipe({
    ...recipe,
    lastRunAt: at,
    lastRunStatus: run.status,
    pendingActionsCount: run.actions.filter((a) => a.status === "pending")
      .length,
  })
  return run
}

/** Finish the remaining steps once a run has nothing left waiting on the user. */
function continueRun(run: RecipeRun) {
  if (run.actions.some((action) => action.status === "pending")) return
  const at = nowISO()
  const recipe = findSimulatorRecipe(run.recipeId)
  run.stepRuns = run.stepRuns.map((stepRun) => {
    if (stepRun.status === "completed") return stepRun
    const step = recipe?.steps.find(
      (candidate) => candidate.id === stepRun.stepId
    )
    return {
      ...stepRun,
      status: "completed",
      output: step ? stepOutput(step) : "Done.",
      startedAt: stepRun.startedAt ?? at,
      finishedAt: at,
    }
  })
  run.status = "completed"
  run.finishedAt = at
  pushEvent(run, "run_completed", {})
  if (recipe)
    saveSimulatorRecipe({
      ...recipe,
      lastRunStatus: "completed",
      pendingActionsCount: 0,
    })
}

function decide(
  actionId: string,
  decision: "applied" | "rejected",
  always = false
) {
  const run = runs.find((candidate) =>
    candidate.actions.some((action) => action.id === actionId)
  )
  const action = run?.actions.find((candidate) => candidate.id === actionId)
  if (!run || !action) return failure(404, "This action is no longer waiting.")
  if (action.status !== "pending")
    return failure(409, "This action was already decided.")
  const at = nowISO()
  const settle = (target: RecipeProposedAction) =>
    Object.assign(target, {
      status: decision,
      resolvedAt: at,
      result:
        decision === "applied"
          ? { sent: true, messageId: `sim-mail-${target.id}` }
          : undefined,
    })
  settle(action)
  pushEvent(run, `action_${decision}`, { actionId }, action.stepRunId)
  if (decision === "applied" && always) {
    const stepId = run.stepRuns.find((s) => s.id === action.stepRunId)?.stepId
    const recipe = findSimulatorRecipe(run.recipeId)
    if (stepId && recipe) preauthorize(recipe, stepId, [action.toolName])
    for (const other of run.actions)
      if (
        other.status === "pending" &&
        other.stepRunId === action.stepRunId &&
        other.toolName === action.toolName
      )
        settle(other)
  }
  continueRun(run)
  return { ...action }
}

function preauthorize(recipe: Recipe, stepId: string, tools: string[]) {
  const step = recipe.steps.find((candidate) => candidate.id === stepId)
  if (!step) return undefined
  return saveSimulatorRecipe({
    ...recipe,
    updatedAt: nowISO(),
    steps: recipe.steps.map((candidate) =>
      candidate.id === stepId
        ? {
            ...candidate,
            autoApproveTools: [
              ...new Set([...candidate.autoApproveTools, ...tools]),
            ],
          }
        : candidate
    ),
  })
}

/** Served by the legacy GET /recipe-actions handler (the approvals inbox). */
export const simulatorPendingRecipeActions = (): PendingRecipeAction[] =>
  runs.flatMap((run) =>
    run.actions
      .filter((action) => action.status === "pending")
      .map((action) => ({ ...action, recipeId: run.recipeId }))
  )

function titleFrom(description: string) {
  const title = description
    .trim()
    .split(/\s+/)
    .slice(0, 5)
    .join(" ")
    .replace(/[.!?:;,]+$/, "")
  return title ? title.charAt(0).toUpperCase() + title.slice(1) : "New workflow"
}

export const agentRecipeRoutes: SimulatorRoute[] = [
  route("POST", `${USER}/recipes/synthesize`, ({ body }) => {
    const description = text(body.description).trim()
    if (!description) return failure(400, "Describe the workflow first.")
    return {
      name: titleFrom(description),
      description,
      steps: [
        {
          name: "Gather updates",
          key: "gather",
          kind: "agentic",
          goal: `Collect the notes, messages and files relevant to: ${description}`,
          script: "",
          outputKey: "updates",
          control: null,
          allowedTools: ["search_memories"],
          autoApproveTools: [],
          onError: "stop",
          inputMapping: null,
          condition: null,
        },
        {
          name: "Write the summary",
          key: "summarize",
          kind: "agentic",
          goal: "Turn the gathered updates into a short summary with decisions and open questions.",
          script: "",
          outputKey: "summary",
          control: null,
          allowedTools: ["save_memory"],
          autoApproveTools: [],
          onError: "stop",
          inputMapping: { updates: "updates" },
          condition: null,
        },
      ],
      edges: [],
      inputSchema: [],
      issues: [],
      model: text(body.model) || "gpt-5.4-mini",
      attempts: 1,
      ok: true,
    }
  }),

  route("POST", `${USER}/recipes/:id/run-now`, ({ params, query }) => {
    const recipe = findSimulatorRecipe(params.id)
    if (!recipe) return failure(404, "This workflow no longer exists.")
    if (recipe.steps.length === 0)
      return failure(400, "Add a step before running this workflow.")
    return runRecipe(recipe, query.get("kg") ?? "")
  }),

  route("GET", `${USER}/recipes/:id/runs`, ({ params }) => ({
    runs: runs.filter((run) => run.recipeId === params.id).map(summary),
  })),

  route("GET", `${USER}/recipe-runs/:runId`, ({ params }) => {
    const run = runs.find((candidate) => candidate.id === params.runId)
    return run ? { ...run } : failure(404, "This run no longer exists.")
  }),

  route(
    "POST",
    `${USER}/recipes/:recipeId/steps/:stepId/preauthorize`,
    ({ params, body }) => {
      const recipe = findSimulatorRecipe(params.recipeId)
      if (!recipe) return failure(404, "This workflow no longer exists.")
      const tools = Array.isArray(body.tools)
        ? body.tools.filter((tool): tool is string => typeof tool === "string")
        : []
      return (
        preauthorize(recipe, params.stepId, tools) ??
        failure(404, "This step no longer exists.")
      )
    }
  ),

  route("POST", `${USER}/recipe-actions/:actionId/apply`, ({ params, body }) =>
    decide(params.actionId, "applied", body.always === true)
  ),

  route("POST", `${USER}/recipe-actions/:actionId/reject`, ({ params }) =>
    decide(params.actionId, "rejected")
  ),

  // Apply / Dismiss on an in-chat workflow card, recorded so a reload keeps it.
  route("POST", `${USER}/chat-cards/:toolCallId/status`, ({ params, body }) => {
    const status = body.status === "dismissed" ? "dismissed" : "applied"
    const record: ChatCardStatus = {
      status,
      ...(text(body.recipeId) ? { recipeId: text(body.recipeId) } : {}),
      ...(text(body.automationId)
        ? { automationId: text(body.automationId) }
        : {}),
    }
    chatCardStatuses.set(params.toolCallId, record)
    return record
  }),
]
