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
import {
  ensureSimulatorRecipeSeed,
  findSimulatorRecipe,
  saveSimulatorRecipe,
  simulatorAppliedStepOutput,
} from "../mockRecipes"
import {
  DOCS_REVIEW_RECIPE_ID,
  DOCS_REVIEW_RUN_AGO_MS,
  DOCS_REVIEW_RUN_ID,
  isWorkflowsDocsInteractiveScenario,
} from "../scenarios/workflowsDocs"
import {
  isWorkflowQuestionsScenario,
  WQ_PLAN_DRAFT,
  WQ_PLAN_RECIPE_ID,
  WQ_PLAN_RUN_ID,
  WQ_REVIEW_RECIPE_ID,
  wqReviewFromAnswers,
} from "../scenarios/workflowQuestions"
import {
  DECISION_RECIPE_ID,
  decisionRuns,
  isWorkflowDecisionScenario,
} from "../scenarios/workflowDecision"
import { setSimulatorCardFields } from "../mockChatState"
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import { getDittoScenarioSim } from "../scenarioSim"
import type { SimulatorNotification } from "../scenarios/notifications"
import { failure, route, type SimulatorRoute } from "./router"
import { simulatorFlagOn } from "../simulatorFlags"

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

/** Each simulated step "works" this long, so a run is watchable end to end. */
const STEP_MS = 3_500
/** The demo video account's steps are quicker, so a run fits its scene. */
const stepMs = () => (isWorkflowQuestionsScenario() ? 1_500 : STEP_MS)

// Per-run execution cursor: which recipe step runs next and when it started.
const cursors = new Map<string, { index: number; stepStartedMs: number }>()

const slug = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "result"

/**
 * "Weekly AI news" (workflow-from-chat scenario): the real failure end-to-end
 * testing found. Its first step finds nothing and says so in JSON text, its
 * second step is skipped by its condition, and the run completes with an
 * empty outcome: "Finished, but found nothing", never "Done".
 */
export const SIM_AI_NEWS_RECIPE_ID = "sim-recipe-ai-news"
const AI_NEWS_FIRST_OUTPUT = JSON.stringify({
  reasoning: "",
  results: [],
  note: "no AI news found this week",
  count: 0,
})

function stepOutput(
  recipe: Recipe,
  step: Recipe["steps"][number],
  run?: RecipeRun
) {
  if (recipe.id === SIM_AI_NEWS_RECIPE_ID) return AI_NEWS_FIRST_OUTPUT
  // A workflow applied as code answers with the outputs it was given.
  const applied = simulatorAppliedStepOutput(recipe.id, step.outputKey ?? "")
  if (applied.found) return applied.output
  // workflow-questions: the review is written from the answers given on the
  // run's question step, the plan is the day's draft.
  if (recipe.id === WQ_REVIEW_RECIPE_ID && step.kind === "agentic") {
    const asked = run?.stepRuns.find((s) => s.kind === "ask")?.output
    return wqReviewFromAnswers(
      asked && typeof asked === "object"
        ? (asked as Record<string, unknown>)
        : {}
    )
  }
  if (recipe.id === WQ_PLAN_RECIPE_ID && step.kind === "agentic")
    return WQ_PLAN_DRAFT
  if (
    (recipe.id === WQ_REVIEW_RECIPE_ID || recipe.id === WQ_PLAN_RECIPE_ID) &&
    step.kind === "script"
  )
    return step.script?.includes("save_artifact")
      ? "done"
      : { status: "ok", itemsProcessed: 9 }
  if (step.kind === "script") return { status: "ok", itemsProcessed: 12 }
  // A research step answers in JSON text, as real AI steps often do; the run
  // page lays it out instead of dumping it.
  if (step.allowedTools.includes("search_web"))
    return JSON.stringify({
      reasoning: "",
      results: [
        {
          name: "zod 3.24",
          detail: "Deprecates z.string().ip(); nothing we call.",
        },
        {
          name: "pgx 5.7",
          detail: "Fixes a pool leak on cancelled queries; worth taking.",
        },
      ],
    })
  if (step.allowedTools.includes("save_artifact"))
    return `Saved **${recipe.name}** to \`${savedPath(recipe)}\`.`
  return [
    `### ${step.name}`,
    "",
    step.goal || "Done.",
    "",
    "- **Launch checklist** is on track; design review moved to Thursday.",
    "- **Billing migration** needs a decision on the grace period.",
    "- **Hiring**: two onsite loops scheduled, one offer out.",
    "",
    "**Open questions**",
    "",
    "1. Who owns the grace-period call?",
    "2. Do we slip the beta by a week to fit the design review?",
  ].join("\n")
}

const savedPath = (recipe: Recipe) => {
  // The ready-made weekly review saves where its template says.
  if (recipe.id === WQ_PLAN_RECIPE_ID)
    return `plans/day-plan-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.md`
  if (recipe.id === WQ_REVIEW_RECIPE_ID)
    return `reviews/weekly-review-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.md`
  return `workflows/${slug(recipe.name)}-${new Date().toISOString().slice(0, 10)}.md`
}

/**
 * A step that calls save_artifact files a real simulator artifact, and records
 * the call and its result the way the backend does: the model turn that chose
 * it, then the next turn's input carrying the tool result.
 */
function saveArtifactFor(
  run: RecipeRun,
  recipe: Recipe,
  stepRun: RecipeStepRun
) {
  const path = savedPath(recipe)
  const id = `sim-workflow-artifact-${run.id}`
  const content = `# ${recipe.name}\n\n${run.stepRuns
    .map((s) => (typeof s.output === "string" ? s.output : ""))
    .filter(Boolean)
    .join("\n\n")}\n`
  const at = nowISO()
  // Loaded lazily: mockFetchDittoAPI imports this module.
  void import("../mockFetchDittoAPI").then(({ updateSimulatorArtifacts }) =>
    updateSimulatorArtifacts((artifacts) => [
      {
        id,
        userId: SIMULATOR_USER_ID,
        agentId: "main",
        path,
        title: recipe.name,
        artifactType: "markdown",
        fileType: "markdown",
        contentType: "text/markdown; charset=utf-8",
        content,
        downloadURL: "",
        fileURL: "",
        previewURL: "",
        storageKey: "",
        fileID: "",
        originalFilename: path,
        sourcePairID: "",
        messageRole: "assistant",
        contentIndex: 0,
        metadata: { source: "workflow", recipeRunId: run.id },
        revision: 1,
        editable: true,
        sizeBytes: new TextEncoder().encode(content).length,
        totalLines: content.split("\n").length,
        createdAt: at,
        updatedAt: at,
      },
      ...artifacts.filter((a) => a.id !== id),
    ])
  )
  pushEvent(
    run,
    "agent_turn",
    {
      turn: 0,
      text: "",
      toolCalls: [
        {
          name: "save_artifact",
          arguments: JSON.stringify({ path, content: "…" }),
        },
      ],
      inputTokens: 1_900,
      outputTokens: 220,
      finishReason: "tool_calls",
    },
    stepRun.id
  )
  pushEvent(
    run,
    "tool_call",
    { tool: "save_artifact", tier: "write" },
    stepRun.id
  )
  pushEvent(
    run,
    "agent_turn",
    {
      turn: 1,
      input: [
        {
          role: "tool",
          name: "save_artifact",
          content: JSON.stringify({ id, path, revision: 1, status: "saved" }),
        },
      ],
      text: stepRun.output,
      inputTokens: 2_300,
      outputTokens: 60,
      finishReason: "stop",
    },
    stepRun.id
  )
}

/** A script step whose code throws fails the run with that message. */
function scriptFailure(step: Recipe["steps"][number]) {
  const thrown = (step.script ?? "").match(/throw new Error\((["'`])(.*?)\1\)/)
  return thrown ? `script error: Error: ${thrown[2]}` : ""
}

/**
 * "Pricing comparison" (workflow-from-chat scenario): the failure a real
 * preview run hit. Its first step does the research, then its answer can't be
 * put in the output the step declares, so the run fails with the
 * `output_format` code. Nothing in the workflow is wrong: its first run
 * fails this way and running it again completes.
 */
export const SIM_PRICING_RECIPE_ID = "sim-recipe-pricing"

/**
 * How a scripted run fails. `output_format` is the failure the backend
 * explains (failureCode and failureReason on the run and the step, with the
 * technical text in errorMessage); `error` is any other failure, which
 * carries errorMessage alone.
 */
export type SimulatorRunFailure = "output_format" | "error"
const FAILURES: Record<
  SimulatorRunFailure,
  { error: string; code?: string; reason?: string }
> = {
  output_format: {
    error:
      "output_format: the step's answer did not match its declared output: the answer was not JSON",
    code: "output_format",
    // pkg/services/recipes/types.go failureOutputFormatReason.
    reason:
      "Ditto finished the work but couldn't format the result. Run it again.",
  },
  error: { error: "search_web: the request timed out after 30s" },
}

let nextRunFailure: SimulatorRunFailure | null = null
const scriptedFailures = new Map<string, SimulatorRunFailure>()
/**
 * Make the next run started fail at its first AI step (its first step when it
 * has none). Scripted through `__dittoSimulator.failNextRun`.
 */
export function failNextSimulatorRun(kind: SimulatorRunFailure | null) {
  nextRunFailure = kind
}

/** The step a scripted failure stops at. */
const failsAt = (steps: Recipe["steps"], index: number) => {
  const firstAI = steps.findIndex((s) => s.kind === "agentic")
  return index === (firstAI >= 0 ? firstAI : 0)
}

/**
 * Fails the run at a step, as the runner records it: the step keeps its own
 * error, and the run's says which step, counting from zero ("step 0 (Name)
 * failed: …", pkg/services/recipes/runner.go). A failure the backend knows
 * also carries its code and plain reason on both.
 */
function failStep(
  run: RecipeRun,
  step: Recipe["steps"][number],
  stepRun: RecipeStepRun,
  finishedAt: string,
  failure: { error: string; code?: string; reason?: string }
) {
  const known = failure.code
    ? { failureCode: failure.code, failureReason: failure.reason }
    : {}
  Object.assign(stepRun, {
    status: "failed",
    errorMessage: failure.error,
    finishedAt,
    ...known,
  })
  Object.assign(run, {
    status: "failed",
    errorMessage: `step ${step.position} (${step.name}) failed: ${failure.error}`,
    finishedAt,
    ...known,
  })
  pushEvent(run, "run_failed", { error: run.errorMessage })
}

function totals(run: RecipeRun) {
  run.inputTokens = run.stepRuns.reduce((sum, s) => sum + s.inputTokens, 0)
  run.outputTokens = run.stepRuns.reduce((sum, s) => sum + s.outputTokens, 0)
  run.costMillicents = run.stepRuns.reduce(
    (sum, s) => sum + s.costMillicents,
    0
  )
}

/** "empty" when the step that should have produced the result didn't. */
function runOutcome(run: RecipeRun): RecipeRun["outcome"] {
  const last = run.stepRuns.at(-1)
  if (!last || last.status === "skipped") return "empty"
  const out = last.output
  const blank =
    out == null ||
    (typeof out === "string" && !out.trim()) ||
    (Array.isArray(out) && out.length === 0)
  return blank ? "empty" : "ok"
}

/**
 * The first-run check (backend §11.3): on a workflow saved from a chat, its
 * first completed run is checked against what the chat did, and only that
 * run carries the verdict. Off with the `workflow_from_chat` flag. The
 * verdict is scripted through `__dittoSimulator.setFirstRunCheck`.
 */
type FirstRunCheck = NonNullable<RecipeRun["firstRunCheck"]>
const DEFAULT_FIRST_RUN_CHECK: FirstRunCheck = {
  verdict: "passed",
  summary: "It covered what your chat covered.",
}
let firstRunCheck: FirstRunCheck | null = DEFAULT_FIRST_RUN_CHECK
export function setSimulatorFirstRunCheck(check: FirstRunCheck | null) {
  firstRunCheck = check
}
function firstRunCheckFor(
  run: RecipeRun,
  recipe: Recipe
): RecipeRun["firstRunCheck"] {
  if (!recipe.sourceSessionId || !simulatorFlagOn("workflow_from_chat"))
    return null
  const earlier = runs.some(
    (other) =>
      other.id !== run.id &&
      other.recipeId === run.recipeId &&
      other.status === "completed"
  )
  return earlier ? null : firstRunCheck
}

function syncRecipe(run: RecipeRun) {
  const recipe = findSimulatorRecipe(run.recipeId)
  if (!recipe) return
  saveSimulatorRecipe({
    ...recipe,
    lastRunAt: run.startedAt ?? recipe.lastRunAt,
    lastRunStatus: run.status,
    lastRunOutcome:
      run.status === "completed" ? run.outcome : recipe.lastRunOutcome,
    pendingActionsCount: run.actions.filter((a) => a.status === "pending")
      .length,
  })
}

function completeStep(
  run: RecipeRun,
  recipe: Recipe,
  step: Recipe["steps"][number],
  stepRun: RecipeStepRun,
  finishedAt: string
) {
  Object.assign(stepRun, {
    status: "completed",
    output: stepOutput(recipe, step, run),
    inputTokens: 4_200,
    outputTokens: 640,
    costMillicents: 90,
    toolCalls: Math.max(1, step.allowedTools.length),
    finishedAt,
  })
  for (const tool of step.allowedTools.filter((t) => t !== "save_artifact"))
    pushEvent(run, "tool_call", { tool, tier: "read" }, stepRun.id)
  if (
    step.allowedTools.includes("save_artifact") ||
    (isWorkflowQuestionsScenario() &&
      step.kind === "script" &&
      step.script?.includes("save_artifact"))
  )
    saveArtifactFor(run, recipe, stepRun)
  pushEvent(run, "step_completed", {}, stepRun.id)
}

type StepCondition = NonNullable<Recipe["steps"][number]["condition"]>

/**
 * The value a condition's key names: "answers.keep" is the `keep` field of
 * the output of the step whose outputKey is `answers` (parsed when that
 * output is JSON text).
 */
function conditionInput(
  run: RecipeRun,
  steps: Recipe["steps"],
  key: string
): unknown {
  const [outputKey, ...path] = key.split(".")
  const step = steps.find((candidate) => candidate.outputKey === outputKey)
  let value: unknown = run.stepRuns.find((s) => s.stepId === step?.id)?.output
  if (typeof value === "string" && path.length) {
    try {
      value = JSON.parse(value)
    } catch {
      return undefined
    }
  }
  for (const part of path)
    value =
      value && typeof value === "object"
        ? (value as Record<string, unknown>)[part]
        : undefined
  return value
}

/** A number, or NaN when the operand is missing, blank or not numeric. */
const operand = (text: string) =>
  text.trim() === "" ? Number.NaN : Number(text)

/** Whether a step's condition holds, with the backend's operators. */
export function conditionHolds(
  condition: StepCondition,
  value: unknown
): boolean {
  const text =
    value === undefined || value === null
      ? ""
      : typeof value === "string"
        ? value
        : JSON.stringify(value)
  switch (condition.op) {
    case "equals":
      return text === condition.value
    case "not_equals":
      return text !== condition.value
    case "contains":
      return text.includes(condition.value)
    case "not_contains":
      return !text.includes(condition.value)
    case "exists":
      return value !== undefined && value !== null
    case "not_exists":
      return value === undefined || value === null
    // A missing or non-numeric side never compares (NaN is never < or >).
    case "gt":
      return operand(text) > operand(condition.value)
    case "lt":
      return operand(text) < operand(condition.value)
    case "truthy":
      return !!value && text !== "false" && text !== "0"
    case "falsy":
      return !value || text === "false" || text === "0"
  }
}

/**
 * Moves a run forward to wall-clock time: each step runs for STEP_MS, parks
 * when it reaches a gated tool it isn't pre-authorized for, fails when its
 * script throws, and the run completes after the last step. Called on every
 * read, so polling the run shows running → completed like the real backend.
 */
function advance(run: RecipeRun) {
  const cursor = cursors.get(run.id)
  const recipe = findSimulatorRecipe(run.recipeId)
  if (!cursor || !recipe) return
  const steps = [...recipe.steps].sort((a, b) => a.position - b.position)
  const now = Date.now()
  while (run.status === "running") {
    const step = steps[cursor.index]
    if (!step) {
      run.status = "completed"
      run.outcome = runOutcome(run)
      run.firstRunCheck = firstRunCheckFor(run, recipe)
      run.finishedAt = new Date(cursor.stepStartedMs).toISOString()
      run.currentStep = Math.max(0, steps.length - 1)
      pushEvent(run, "run_completed", {})
      break
    }
    let stepRun = run.stepRuns.find((s) => s.stepId === step.id)
    if (!stepRun) {
      stepRun = {
        id: `${run.id}-step-${cursor.index + 1}`,
        recipeRunId: run.id,
        stepId: step.id,
        position: step.position,
        name: step.name,
        kind: step.kind,
        status: "running",
        inputTokens: 0,
        outputTokens: 0,
        costMillicents: 0,
        toolCalls: 0,
        iteration: 0,
        edgeTaken: "",
        errorMessage: "",
        startedAt: new Date(cursor.stepStartedMs).toISOString(),
        finishedAt: null,
        createdAt: new Date(cursor.stepStartedMs).toISOString(),
      }
      run.stepRuns = [...run.stepRuns, stepRun]
      run.currentStep = cursor.index
    }
    // A step whose condition does not hold is skipped at once, or with
    // `otherwise: "stop"` ends the run there. (Weekly AI news has its own
    // skip below, after its search step has "worked".)
    const condition = step.condition
    if (
      condition &&
      recipe.id !== SIM_AI_NEWS_RECIPE_ID &&
      !conditionHolds(condition, conditionInput(run, steps, condition.key))
    ) {
      Object.assign(stepRun, {
        status: "skipped",
        errorMessage: "Skipped: its condition was not met.",
        finishedAt: new Date(cursor.stepStartedMs).toISOString(),
      })
      cursor.index =
        condition.otherwise === "stop" || condition.otherwise === "skip_run"
          ? steps.length
          : cursor.index + 1
      continue
    }
    // A question step runs nothing: it shows its form and the run waits
    // until it is answered (POST recipe-runs/:runId/answer).
    if (step.kind === "ask") {
      if (stepRun.status === "awaiting_input") break
      const showKey = step.control?.showKey
      const shown = showKey
        ? run.stepRuns.find(
            (s) => steps.find((st) => st.id === s.stepId)?.outputKey === showKey
          )?.output
        : undefined
      Object.assign(stepRun, {
        status: "awaiting_input",
        input: {
          prompt: step.control?.prompt ?? "",
          questions: step.control?.questions ?? [],
          ...(shown === undefined ? {} : { show: shown }),
        },
      })
      run.status = "awaiting_input"
      break
    }
    const doneAt = cursor.stepStartedMs + stepMs()
    if (now < doneAt) break
    const finishedAt = new Date(doneAt).toISOString()
    const gated = step.allowedTools.find(
      (tool) => GATED_TOOLS.has(tool) && !step.autoApproveTools.includes(tool)
    )
    if (gated && !run.actions.some((a) => a.stepRunId === stepRun.id)) {
      actionCounter += 1
      const action: RecipeProposedAction = {
        id: `sim-recipe-action-${actionCounter}`,
        stepRunId: stepRun.id,
        recipeRunId: run.id,
        userId: SIMULATOR_USER_ID,
        toolName: gated,
        toolCallId: `sim-recipe-call-${actionCounter}`,
        args: {
          to: "priya@northstar.example",
          subject: `${recipe.name}: update`,
          body: "Hi Priya, the workflow finished its review. Two items need your eyes this week.",
        },
        summary: "Email the review to priya@northstar.example",
        status: "pending",
        createdAt: finishedAt,
        resolvedAt: null,
      }
      run.actions = [...run.actions, action]
      Object.assign(stepRun, {
        status: "awaiting_approval",
        inputTokens: 3_100,
        outputTokens: 410,
        costMillicents: 60,
      })
      run.status = "awaiting_approval"
      pushEvent(
        run,
        "action_parked",
        { tool: gated, action_id: action.id },
        stepRun.id
      )
      break
    }
    // Weekly AI news: nothing found, so the write-up is skipped.
    if (recipe.id === SIM_AI_NEWS_RECIPE_ID && cursor.index > 0) {
      Object.assign(stepRun, {
        status: "skipped",
        errorMessage: "Skipped: there was nothing to write about.",
        finishedAt,
      })
      cursor.index += 1
      cursor.stepStartedMs = doneAt
      continue
    }
    const scripted = scriptedFailures.get(run.id)
    if (scripted && failsAt(steps, cursor.index)) {
      failStep(run, step, stepRun, finishedAt, FAILURES[scripted])
      break
    }
    const thrown = step.kind === "script" ? scriptFailure(step) : ""
    if (thrown) {
      failStep(run, step, stepRun, finishedAt, { error: thrown })
      break
    }
    completeStep(run, recipe, step, stepRun, finishedAt)
    cursor.index += 1
    cursor.stepStartedMs = doneAt
  }
  totals(run)
  syncRecipe(run)
}

function runRecipe(
  recipe: Recipe,
  kgId: string,
  // A run that is already under way when the account is first seen: its id,
  // how it was started and how long ago.
  seeded?: { id: string; trigger: RecipeRun["trigger"]; agoMs: number },
  startedBy: RecipeRun["trigger"] = "manual"
): RecipeRun {
  if (!seeded) runCounter += 1
  const at = seeded
    ? new Date(Date.now() - seeded.agoMs).toISOString()
    : nowISO()
  const trigger = seeded?.trigger ?? startedBy
  const run: RecipeRun = {
    id: seeded?.id ?? `sim-recipe-run-${runCounter}`,
    recipeId: recipe.id,
    userId: SIMULATOR_USER_ID,
    kgId,
    status: "running",
    trigger,
    parentRunId: "",
    currentStep: 0,
    startedAt: at,
    finishedAt: null,
    inputTokens: 0,
    outputTokens: 0,
    costMillicents: 0,
    errorMessage: "",
    outcome: null,
    firstRunCheck: null,
    createdAt: at,
    stepRuns: [],
    actions: [],
    events: [],
  }
  pushEvent(run, "run_started", { trigger })
  // The pricing comparison's first run can't format its answer; any run can
  // be scripted to fail.
  const firstPricingRun =
    recipe.id === SIM_PRICING_RECIPE_ID &&
    !runs.some((other) => other.recipeId === recipe.id)
  const scripted = nextRunFailure ?? (firstPricingRun ? "output_format" : null)
  nextRunFailure = null
  if (scripted) scriptedFailures.set(run.id, scripted)
  cursors.set(run.id, { index: 0, stepStartedMs: Date.parse(at) })
  runs.unshift(run)
  advance(run)
  return run
}

/**
 * Starts a run of a multi-step workflow, as its schedule's "Run now" does
 * (an automation in recipe mode dispatches one).
 */
export function startSimulatorRecipeRun(recipeId: string, kgId = "") {
  const recipe = findSimulatorRecipe(recipeId)
  return recipe && recipe.steps.length ? runRecipe(recipe, kgId) : undefined
}

/**
 * workflows-docs-interactive: the weekly review's run, started from a chat a
 * minute ago, so by now it has looked back at the week and is stopped on its
 * questions. Made the first time runs are read, when the recipe exists.
 */
function seedDocsRun() {
  if (!isWorkflowsDocsInteractiveScenario()) return
  if (runs.some((run) => run.id === DOCS_REVIEW_RUN_ID)) return
  ensureSimulatorRecipeSeed(SIMULATOR_USER_ID)
  const recipe = findSimulatorRecipe(DOCS_REVIEW_RECIPE_ID)
  if (!recipe) return
  runRecipe(recipe, "", {
    id: DOCS_REVIEW_RUN_ID,
    trigger: "chat",
    agoMs: DOCS_REVIEW_RUN_AGO_MS,
  })
}

/**
 * workflow-decision: the decision workflow's two finished runs, one with no
 * usable decision and one that decided nothing needed doing.
 */
function seedDecisionRuns() {
  if (!isWorkflowDecisionScenario()) return
  ensureSimulatorRecipeSeed(SIMULATOR_USER_ID)
  if (!findSimulatorRecipe(DECISION_RECIPE_ID)) return
  // Newest first, as runRecipe keeps the list (it unshifts each new run).
  for (const run of decisionRuns().reverse()) {
    if (runs.some((r) => r.id === run.id)) continue
    runs.unshift(run)
  }
}

/**
 * workflow-questions: this morning's scheduled run of "Plan my day, then
 * check with me", which has drafted the plan and is stopped on its question.
 */
function seedPlanRun() {
  if (!isWorkflowQuestionsScenario()) return
  if (runs.some((run) => run.id === WQ_PLAN_RUN_ID)) return
  ensureSimulatorRecipeSeed(SIMULATOR_USER_ID)
  const recipe = findSimulatorRecipe(WQ_PLAN_RECIPE_ID)
  if (!recipe) return
  runRecipe(recipe, "", {
    id: WQ_PLAN_RUN_ID,
    trigger: "scheduled",
    // Its 8:00 schedule this morning, or 20 minutes ago before then.
    agoMs: Math.max(20 * 60_000, Date.now() - new Date().setHours(8, 0, 0, 0)),
  })
}

/**
 * A workflow picked under @ in the composer: the pick is the go-ahead, so the
 * turn starts it (backend chatv2-workflow-run.go startPickedWorkflow) with a
 * "chat" trigger. Undefined when it is not a saved, active workflow, or
 * when it is a guide, which runs as the conversation itself
 * (streams/guideInChat.ts).
 */
export function startSimulatorChatRun(recipeId: string) {
  ensureSimulatorRecipeSeed(SIMULATOR_USER_ID)
  const recipe = findSimulatorRecipe(recipeId)
  if (
    !recipe ||
    recipe.runsInChat ||
    recipe.status !== "active" ||
    !recipe.steps.length
  )
    return undefined
  const run = runRecipe(recipe, "", undefined, "chat")
  return { run, recipe }
}

/** Resume a parked run once nothing is left waiting on the user. */
function continueRun(run: RecipeRun) {
  if (run.actions.some((action) => action.status === "pending")) return
  const cursor = cursors.get(run.id)
  const recipe = findSimulatorRecipe(run.recipeId)
  const parked = run.stepRuns.find((s) => s.status === "awaiting_approval")
  const step = recipe?.steps.find((s) => s.id === parked?.stepId)
  const at = nowISO()
  if (parked && step && recipe) completeStep(run, recipe, step, parked, at)
  run.status = "running"
  if (cursor) {
    cursor.index += 1
    cursor.stepStartedMs = Date.parse(at)
  }
  advance(run)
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

// "every morning" runs at 8:00, or at the time the request names ("every
// weekday morning at 9:30am"); "" when the request names no schedule.
function morningCron(description: string): string {
  const said =
    /\bevery (weekday )?morning(?:\s+at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?/i.exec(
      description
    )
  if (!said) return ""
  const [, weekday, hourSaid, minuteSaid, half] = said
  let hour = hourSaid === undefined ? 8 : Number(hourSaid)
  const minute = minuteSaid === undefined ? 0 : Number(minuteSaid)
  if (half?.toLowerCase() === "pm" && hour < 12) hour += 12
  if (half?.toLowerCase() === "am" && hour === 12) hour = 0
  // A time that is not one ("at 99") is left for the person to set.
  if (hour > 23 || minute > 59) return ""
  return `${minute} ${hour} * * ${weekday ? "1-5" : "*"}`
}

// The outline the backend reads off a workflow's steps: one block per step, a
// fan-out as a repeat holding its per-item work, a step's condition as an
// "only if" around it.
type SimBlock = {
  id: string
  kind: string
  parts: { text: string; slot?: string }[]
  detail?: string
  step?: string
  stepNo?: number
  field?: string
  children?: SimBlock[]
}
function outlineOfSteps(steps: Record<string, unknown>[]): SimBlock[] {
  return steps.map((s, i) => {
    const id = text(s.key) || `step${i + 1}`
    const name = text(s.name) || "Step"
    const tools = Array.isArray(s.allowedTools) ? s.allowedTools : []
    let block: SimBlock = {
      id,
      kind: "do",
      step: id,
      stepNo: i + 1,
      parts: [{ text: name }],
    }
    if (s.kind === "agentic") {
      block = {
        id,
        kind: tools.length === 1 && tools[0] === "none" ? "think" : "agent",
        step: id,
        stepNo: i + 1,
        parts: [{ text: name, slot: "instruction" }],
        detail: text(s.goal),
      }
    } else if (s.kind === "fanout") {
      const control = (s.control ?? {}) as Record<string, unknown>
      block = {
        id,
        kind: "repeat",
        step: id,
        stepNo: i + 1,
        parts: [
          { text: "For each item, up to " },
          { text: String(control.maxItems ?? 12), slot: "count" },
        ],
        children: [
          {
            id: `${id}.each`,
            kind: "agent",
            step: id,
            stepNo: i + 1,
            parts: [{ text: name, slot: "instruction" }],
            detail: text(control.subGoal),
          },
        ],
      }
    }
    const condition = s.condition as Record<string, unknown> | null | undefined
    if (!condition) return block
    return {
      id: `${id}.when`,
      kind: "when",
      parts: [
        { text: "Only if " },
        {
          text: `${text(condition.key)} ${text(condition.op)}`,
          slot: "condition",
        },
      ],
      children: [block],
    }
  })
}

// The outline of the workflow the simulated plan becomes, known before its
// steps are written.
const plannedOutline: SimBlock[] = [
  {
    id: "get1",
    kind: "get",
    step: "gather",
    stepNo: 1,
    field: "updates",
    parts: [
      { text: "Get " },
      { text: "updates", slot: "what" },
      { text: " from " },
      { text: "your memories", slot: "source" },
    ],
  },
  {
    id: "reason",
    kind: "think",
    step: "reason",
    stepNo: 2,
    parts: [{ text: "Write the summary", slot: "instruction" }],
    detail:
      "Summarize the updates in a few short points, most important first.",
  },
]

// A workflow assembled from a plan, as the backend returns it: the steps, the
// plan they came from, and the plan's outline.
function assembledFrom(
  plan: Record<string, unknown>,
  outline: SimBlock[],
  model: string
) {
  const reason =
    text(plan.reason) ||
    outline.find((b) => b.step === "reason")?.detail ||
    "Summarize the updates."
  return {
    name: text(plan.name),
    description: text(plan.task),
    edges: [],
    inputSchema: [],
    issues: [],
    model,
    attempts: 0,
    ok: true,
    unmet: [],
    question: "",
    assembled: true,
    outline,
    brief: { ...plan, reason, outline },
    steps: [
      {
        name: "Gather updates",
        key: "gather",
        kind: "agentic",
        goal: `Collect the notes, messages and files relevant to: ${text(plan.task)}`,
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
        key: "reason",
        kind: "agentic",
        goal: reason,
        script: "",
        outputKey: "result",
        control: null,
        allowedTools: ["none"],
        autoApproveTools: [],
        onError: "stop",
        inputMapping: null,
        condition: null,
      },
    ],
  }
}

const planOutline = (plan: Record<string, unknown>): SimBlock[] =>
  Array.isArray(plan.outline) ? (plan.outline as SimBlock[]) : plannedOutline

// Importing a skill (backend automationexec.ImportSkill). The simulator has
// no model to plan fixed steps with, so every skill imports as a guide, which
// is what the backend does too when planning does not give a workflow. The
// name, the description and what was not brought over are read off the text
// as the backend reads them (ParseSkill, skillNotCarried).
const SKILL_FILE_REF =
  /\]\((?:\.\/)?([A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,5})(?:[#?][^)\s]*)?\)|\b((?:scripts|references|reference|assets|templates|examples)\/[A-Za-z0-9_./-]+)/g
const SKILL_CODE =
  /^```(?:bash|sh|shell|zsh|python|py|js|javascript|ts|typescript)\b/m

function skillTitle(raw: string) {
  let name = raw
    .trim()
    .replace(/^["'#]+|["'#]+$/g, "")
    .trim()
  if (name && !name.includes(" ")) name = name.replace(/[-_]/g, " ")
  name = name.split(/\s+/).filter(Boolean).join(" ")
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : ""
}

function parseSkill(raw: string) {
  const source = raw.replace(/\r\n/g, "\n")
  const front = /^---\n([\s\S]*?)\n---\n?/.exec(source)
  const fields: Record<string, string> = {}
  for (const line of (front?.[1] ?? "").split("\n")) {
    const at = line.indexOf(":")
    if (at <= 0 || /^\s/.test(line)) continue
    fields[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim()
  }
  const instructions = (front ? source.slice(front[0].length) : source).trim()
  const heading = /^#\s+(.+)$/m.exec(instructions)?.[1] ?? ""
  return {
    name: skillTitle(fields.name || heading) || "Imported skill",
    description: (fields.description ?? "").split(/\s+/).join(" "),
    instructions,
  }
}

function skillNotCarried(instructions: string): string[] {
  const out: string[] = []
  const files: string[] = []
  const withoutLinks = instructions.replace(
    /[A-Za-z][A-Za-z0-9+.-]*:\/\/\S+/g,
    " "
  )
  for (const match of withoutLinks.matchAll(SKILL_FILE_REF)) {
    // Without the full stop of a sentence that ends on the file's name.
    const file = ((match[1] ?? "") + (match[2] ?? "")).replace(/\.+$/, "")
    if (file && !files.includes(file)) files.push(file)
  }
  if (files.length > 0) {
    const more = files.length > 5 ? ` and ${files.length - 5} more` : ""
    out.push(
      `Files the skill refers to were not imported: ${files.slice(0, 5).join(", ")}${more}.`
    )
  }
  if (SKILL_CODE.test(instructions))
    out.push(
      "The skill includes code for the agent to run. A workflow does not run it; it works from what the skill describes."
    )
  return out
}

export const agentRecipeRoutes: SimulatorRoute[] = [
  route("POST", `${USER}/recipes/import-skill`, ({ body }) => {
    const skill = parseSkill(text(body.text))
    if (!skill.instructions)
      return failure(400, "the skill has no instructions")
    return {
      as: "guide",
      skill: { name: skill.name, description: skill.description },
      draft: null,
      guide: skill,
      why: "It is a conversation, or needs something a workflow's fixed steps cannot do, so it runs as a guide in chat.",
      notCarried: skillNotCarried(skill.instructions),
      gains: null,
    }
  }),
  // Words typed into a plan: used as typed, no model.
  route("POST", `${USER}/recipes/replan`, ({ body }) => {
    const plan = (body.plan ?? null) as Record<string, unknown> | null
    const reason = text(body.reason).trim()
    const alertWhen = text(body.alertWhen).trim()
    if (!plan || (!reason && !alertWhen))
      return failure(400, "Nothing to change.")
    // The reasoning block: the plan's own, or a custom outline's think block.
    const blocks = planOutline(plan)
    const target =
      blocks.find((b) => b.step === "reason") ??
      blocks.find((b) => b.kind === "think")
    const outline = blocks.map((b) =>
      b === target
        ? {
            ...b,
            detail: reason || b.detail,
            // A watch's condition is the chip on this block.
            parts: b.parts.map((p) =>
              alertWhen && p.slot === "condition"
                ? { ...p, text: alertWhen }
                : p
            ),
          }
        : b
    )
    return assembledFrom(
      {
        ...plan,
        ...(reason ? { reason } : {}),
        ...(alertWhen ? { alertWhen } : {}),
      },
      outline,
      ""
    )
  }),
  // The plan for a described workflow, before its steps are written.
  route("POST", `${USER}/recipes/brief`, ({ body }) => {
    const description = text(body.description).trim()
    if (!description) return failure(400, "Describe the workflow first.")
    const plan = {
      outcome: "build",
      name: titleFrom(description),
      task: description,
      gatherName: "Gather updates",
      reasonName: "Write the summary",
      deliverName: "",
      delivery: "",
      window: "",
      cron: morningCron(description),
      unmet: [] as Record<string, string>[],
      question: "",
      outline: plannedOutline,
    }
    const answered = Array.isArray(body.clarifications)
      ? body.clarifications.length
      : 0
    if (/\b(the usual|stay on top)\b/i.test(description) && answered === 0) {
      return {
        ...plan,
        outline: [],
        outcome: "ask",
        question:
          "What should I keep track of for you: tasks, emails, or something else?",
      }
    }
    if (/\b(e-?mail|inbox)\b/i.test(description)) {
      return {
        ...plan,
        outline: [],
        outcome: "decline",
        unmet: [
          {
            need: "read your email",
            kind: "connect_app",
            app: "Gmail",
            appSlug: "gmail",
            appProvider: "composio",
            instead: "",
          },
        ],
      }
    }
    if (/\btext me\b/i.test(description)) {
      plan.unmet = [
        {
          need: "send a text message",
          kind: "not_possible",
          app: "",
          appSlug: "",
          appProvider: "",
          instead: "sends you an in-app alert",
        },
      ]
    }
    return plan
  }),
  // A workflow's steps as an outline. No model is involved.
  route("POST", `${USER}/recipes/outline`, ({ body }) => ({
    outline: outlineOfSteps(
      Array.isArray(body.steps) ? (body.steps as Record<string, unknown>[]) : []
    ),
  })),
  // The check pass: the draft comes back as the workflow to show.
  route("POST", `${USER}/recipes/check`, ({ body }) => {
    const draft =
      typeof body.draft === "object" &&
      body.draft !== null &&
      !Array.isArray(body.draft)
        ? (body.draft as Record<string, unknown>)
        : undefined
    if (!draft) return failure(400, "Nothing to check.")
    // The check does not repair anything here, so a draft that was not
    // finished (`ok: false`) comes back unfinished.
    return {
      ...draft,
      // What this pass charged, not what writing the draft did.
      chargedCredits: 0,
      review: { limits: [], missing: [], overclaims: [] },
      repaired: false,
    }
  }),
  route("POST", `${USER}/recipes/synthesize`, ({ body }) => {
    const description = text(body.description).trim()
    if (!description) return failure(400, "Describe the workflow first.")
    const blank = {
      name: titleFrom(description),
      description,
      steps: [],
      edges: [],
      inputSchema: [],
      issues: [],
      model: text(body.model) || "gpt-5.4-mini",
      attempts: 1,
      ok: false,
      unmet: [],
      question: "",
    }
    const answered = Array.isArray(body.clarifications)
      ? body.clarifications.length
      : 0
    // Too open to plan: ask once, then build from the answer.
    if (/\b(the usual|stay on top)\b/i.test(description) && answered === 0) {
      return {
        ...blank,
        question:
          "What should I keep track of for you: tasks, emails, or something else?",
      }
    }
    // Needs an app the simulated account has not connected. Checked before a
    // described change on purpose: a change that needs the app is declined
    // too, and the workflow in the editor is left as it is.
    if (/\b(e-?mail|inbox)\b/i.test(description)) {
      return {
        ...blank,
        unmet: [
          {
            need: "read your email",
            kind: "connect_app",
            app: "Gmail",
            instead: "",
          },
        ],
      }
    }
    // A change to a workflow that has a plan is made to the plan: the chip it
    // was made on now says what was asked for, and the plan is kept.
    const plan = (body.plan ?? null) as Record<string, unknown> | null
    if (plan && body.current) {
      // Only in the sentence the change was made on: two blocks can have a
      // chip that says the same.
      const about = text(body.about)
      const match = /\(the part "([^"]+)"\)$/.exec(about)
      const chip = match?.[1]
      const sentence = match ? about.slice(0, match.index).trim() : ""
      const editParts = (b: SimBlock): SimBlock => ({
        ...b,
        parts:
          chip &&
          b.parts
            .map((p) => p.text)
            .join("")
            .trim() === sentence
            ? b.parts.map((p) =>
                p.slot && p.text === chip ? { ...p, text: description } : p
              )
            : b.parts,
        // A sentence inside a repeat or a condition can be changed too.
        children: b.children?.map(editParts),
      })
      const outline = planOutline(plan).map(editParts)
      return assembledFrom(plan, outline, text(body.model))
    }
    // A described change comes back as the same workflow plus what was asked.
    const current = body.current as
      | {
          name?: string
          steps?: Record<string, unknown>[]
          edges?: unknown[]
          inputSchema?: unknown[]
        }
      | undefined
    if (current && Array.isArray(current.steps) && current.steps.length > 0) {
      return {
        ...blank,
        name: text(current.name) || blank.name,
        ok: true,
        // The whole workflow comes back, not only its steps.
        edges: Array.isArray(current.edges) ? current.edges : [],
        inputSchema: Array.isArray(current.inputSchema)
          ? current.inputSchema
          : [],
        steps: [
          ...current.steps.map((s) => ({
            script: "",
            goal: "",
            control: null,
            condition: null,
            inputMapping: null,
            allowedTools: [],
            autoApproveTools: [],
            onError: "stop",
            ...s,
          })),
          {
            name: "Apply the change",
            key: `change${current.steps.length + 1}`,
            kind: "agentic",
            goal: description,
            script: "",
            outputKey: `change${current.steps.length + 1}`,
            control: null,
            allowedTools: ["search_memories"],
            autoApproveTools: [],
            onError: "stop",
            inputMapping: null,
            condition: null,
          },
        ],
      }
    }
    const textMe = /\btext me\b/i.test(description)
    return {
      unmet: textMe
        ? [
            {
              need: "send a text message",
              kind: "not_possible",
              app: "",
              instead: "sends you an in-app alert",
            },
          ]
        : [],
      question: "",
      outline: plannedOutline,
      // Assembled from a plan, which is saved with the workflow.
      assembled: true,
      brief: {
        outcome: "build",
        pattern: "gather_reason_deliver",
        task: description,
        outline: plannedOutline,
      },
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
      chargedCredits: 153_400_000,
      ok: true,
    }
  }),

  route("POST", `${USER}/recipes/:id/archive`, ({ params, body }) => {
    const recipe = findSimulatorRecipe(params.id)
    if (!recipe || recipe.userId !== params.userId)
      return failure(404, "This workflow no longer exists.")
    const archived = body.archived !== false
    const now = nowISO()
    const { archivedAt: _prevArchivedAt, ...rest } = recipe
    return saveSimulatorRecipe({
      ...rest,
      ...(archived ? { archivedAt: recipe.archivedAt ?? now } : {}),
      enabled: archived ? false : recipe.enabled,
      updatedAt: now,
    })
  }),

  route("POST", `${USER}/recipes/:id/run-now`, ({ params, query, body }) => {
    const recipe = findSimulatorRecipe(params.id)
    if (!recipe) return failure(404, "This workflow no longer exists.")
    if (recipe.steps.length === 0)
      return failure(400, "Add a step before running this workflow.")
    const run = runRecipe(recipe, query.get("kg") ?? "")
    if (body.inputs && typeof body.inputs === "object")
      run.context = { inputs: body.inputs }
    return run
  }),

  route("GET", `${USER}/recipes/:id/runs`, ({ params }) => {
    seedDocsRun()
    seedPlanRun()
    seedDecisionRuns()
    return {
      runs: runs
        .filter((run) => run.recipeId === params.id)
        .map((run) => {
          advance(run)
          return summary(run)
        }),
    }
  }),

  // The answer to the question a run is stopped on: stored as that step's
  // output, and the run carries on from the next step.
  route("POST", `${USER}/recipe-runs/:runId/answer`, ({ params, body }) => {
    const run = runs.find((candidate) => candidate.id === params.runId)
    // The runner parks at one ask at a time. As in AnswerRunStep, a
    // legacy answer without an ID is safe only on the first question.
    const waiting = run?.stepRuns.find(
      (s) =>
        s.kind === "ask" && s.status === "awaiting_input" && s.output == null
    )
    if (!run || !waiting || run.status !== "awaiting_input")
      return failure(400, "This workflow run is not waiting for an answer.")
    const stale =
      body.stepRunId === undefined
        ? run.stepRuns.some((s) => s.kind === "ask" && s.id !== waiting.id)
        : body.stepRunId !== waiting.id
    if (stale)
      return failure(409, "This question is no longer waiting for an answer.")
    // Answers are given by question name; a list answers nothing.
    if (Array.isArray(body.answers))
      return failure(400, "Answers must be given by question name.")
    const at = nowISO()
    Object.assign(waiting, {
      status: "completed",
      output:
        body.answers && typeof body.answers === "object" ? body.answers : {},
      finishedAt: at,
    })
    const sim = getDittoScenarioSim()
    const state = sim?.sim.getRun(sim.runId)?.state
    if (state) {
      for (const row of state.list<SimulatorNotification>("notifications")) {
        if (row.resourceId === run.id && row.stepRunId === waiting.id)
          state.update("notifications", row.id, { actionable: false })
      }
    }
    run.status = "running"
    const cursor = cursors.get(run.id)
    if (cursor) {
      cursor.index += 1
      cursor.stepStartedMs = Date.parse(at)
    }
    advance(run)
    return { ...run }
  }),

  route("GET", `${USER}/recipe-runs/:runId`, ({ params }) => {
    seedDocsRun()
    seedPlanRun()
    seedDecisionRuns()
    const run = runs.find((candidate) => candidate.id === params.runId)
    if (!run) return failure(404, "This run no longer exists.")
    advance(run)
    return { ...run }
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
  route(
    "GET",
    `${USER}/chat-cards/:toolCallId/status`,
    ({ params }) =>
      chatCardStatuses.get(params.toolCallId) ?? { status: "pending" }
  ),

  // An authoring decision must be exercised against the paired backend. A
  // simulator must never accidentally fall through to a real API, or pretend
  // independent in-memory saves prove the transactional fence.
  route("POST", `${USER}/workflow-authoring/:operationId/decision`, () =>
    failure(501, "Use a paired backend preview to save this workflow.")
  ),

  route("POST", `${USER}/chat-cards/:toolCallId/status`, ({ params, body }) => {
    if (params.toolCallId.startsWith("workflow-authoring:"))
      return failure(409, "Use the workflow authoring decision endpoint.")
    const status = body.status === "dismissed" ? "dismissed" : "applied"
    const record: ChatCardStatus = {
      status,
      ...(text(body.recipeId) ? { recipeId: text(body.recipeId) } : {}),
      ...(text(body.automationId)
        ? { automationId: text(body.automationId) }
        : {}),
    }
    chatCardStatuses.set(params.toolCallId, record)
    // Written into the stored card like the backend, so history read later
    // (another surface, a remount after a cache reset) shows the decision.
    if (status === "dismissed")
      setSimulatorCardFields(params.toolCallId, { status: "dismissed" })
    return record
  }),
]
