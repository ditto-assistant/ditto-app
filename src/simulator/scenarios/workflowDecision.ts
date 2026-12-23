/**
 * `?scenario=workflow-decision`: a workflow with a decision step, as the
 * backend saves one (pkg/services/recipes/decision.go), and two finished runs
 * of it that show the two ways a decision leaves a run with nothing to show:
 *
 * - "Triage feedback reports" fetches the newest report, asks a model whether
 *   it is worth acting on and which kind it is, then files an issue, closes
 *   it as spam, or notes it. It runs from an event (a webhook), and the
 *   issue step files without asking, so the backend warns that the event can
 *   steer the decision (decision_event_auto_approve).
 * - The older run's decision had no usable answer: the step run failed with
 *   decision_invalid, nothing below it ran, and the run completed with
 *   outcomeReason decision_unusable.
 * - The newer run's decision answered "not worth acting on", whose path has
 *   nothing on it: outcomeReason decision_no_action.
 */
import {
  OUTCOME_DECISION_NO_ACTION,
  OUTCOME_DECISION_UNUSABLE,
  type RecipeRun,
  RecipeRunSchema,
  type RecipeWriteSpec,
  WARNING_DECISION_EVENT_AUTO_APPROVE,
} from "@/api/recipes"
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import { simulatorScenario } from "../simulatorScenario"

export const WORKFLOW_DECISION_SCENARIO = "workflow-decision"

export const isWorkflowDecisionScenario = () =>
  simulatorScenario() === WORKFLOW_DECISION_SCENARIO

export const DECISION_RECIPE_ID = "sim-recipe-triage-decision"
export const DECISION_UNUSABLE_RUN_ID = "sim-recipe-run-triage-unusable"
export const DECISION_NO_ACTION_RUN_ID = "sim-recipe-run-triage-no-action"

const stepId = (n: number) => `${DECISION_RECIPE_ID}-step-${n}`

export const decisionRecipe: RecipeWriteSpec = {
  name: "Triage feedback reports",
  description:
    "Reads each new feedback report, decides whether it is worth acting on, and files it, closes it as spam, or notes it.",
  status: "active",
  steps: [
    {
      name: "Fetch the newest report",
      key: "fetch",
      kind: "script",
      script:
        'const r = await tools.search_memories({ queries: ["feedback report"] })\nreturn { report: (r.memories ?? [])[0] ?? null }',
      allowedTools: ["search_memories"],
      outputKey: "report",
    },
    {
      name: "Is it worth acting on?",
      key: "decide",
      kind: "decision",
      goal: "Is this feedback report worth acting on? Say whether, why, and which kind of report it is.",
      outputKey: "triage",
      outputSchema: {
        type: "object",
        properties: {
          worth_acting: { type: "boolean" },
          reason: { type: "string" },
          category: {
            type: "string",
            enum: ["spam", "abuse", "actionable", "other"],
          },
        },
        required: ["worth_acting", "reason", "category"],
      },
    },
    {
      name: "Close it as spam",
      key: "spam",
      kind: "script",
      script: 'return "closed"',
      outputKey: "closed",
    },
    {
      name: "File an issue",
      key: "file",
      kind: "script",
      script:
        'await tools.execute_agent_job({ prompt: "File an issue for: " + context.triage.reason })\nreturn "filed"',
      allowedTools: ["execute_agent_job"],
      autoApproveTools: ["execute_agent_job"],
      outputKey: "filed",
    },
  ],
  edges: [
    { from: "fetch", to: "decide", kind: "seq" },
    {
      from: "decide",
      to: "spam",
      kind: "branch",
      guard: {
        key: "triage.category",
        op: "equals",
        value: "spam",
        otherwise: "skip",
      },
    },
    {
      from: "decide",
      to: "file",
      kind: "branch",
      guard: {
        key: "triage.worth_acting",
        op: "truthy",
        value: "",
        otherwise: "skip",
      },
    },
  ],
}

/** The warning the backend attaches to this workflow (it runs from an event). */
export const decisionRecipeWarnings = [
  {
    kind: WARNING_DECISION_EVENT_AUTO_APPROVE,
    step: 2,
    stepId: stepId(2),
    stepName: "Is it worth acting on?",
    message:
      "“Is it worth acting on?” decides from the event that started the run, and a path it can choose runs “File an issue” (starts a Ditto Code task) without asking.",
    tools: ["execute_agent_job"],
  },
]

const HOUR = 60 * 60_000

function finishedRun(
  id: string,
  agoMs: number,
  outcomeReason: string,
  decision: { status: "completed" | "failed"; output: unknown }
): RecipeRun {
  const end = Date.now() - agoMs
  const at = (offsetMs: number) => new Date(end - offsetMs).toISOString()
  const failed = decision.status === "failed"
  return RecipeRunSchema.parse({
    id,
    recipeId: DECISION_RECIPE_ID,
    userId: SIMULATOR_USER_ID,
    status: "completed",
    trigger: "event",
    outcome: "empty",
    outcomeReason,
    startedAt: at(40_000),
    finishedAt: at(0),
    createdAt: at(40_000),
    inputTokens: 2400,
    outputTokens: 80,
    costMillicents: 120,
    currentStep: 3,
    stepRuns: [
      {
        id: `${id}-1`,
        recipeRunId: id,
        stepId: stepId(1),
        position: 0,
        name: "Fetch the newest report",
        kind: "script",
        status: "completed",
        output: { report: { title: "The export button does nothing" } },
        createdAt: at(40_000),
        startedAt: at(40_000),
        finishedAt: at(30_000),
      },
      {
        id: `${id}-2`,
        recipeRunId: id,
        stepId: stepId(2),
        position: 1,
        name: "Is it worth acting on?",
        kind: "decision",
        status: decision.status,
        output: decision.output,
        errorMessage: failed
          ? "decision_invalid: the answer did not match the decision's output schema; no branch was taken"
          : "",
        failureCode: failed ? "decision_invalid" : undefined,
        failureReason: failed
          ? "Ditto couldn't get a clear decision from this step, so nothing that depends on it ran. Run it again to retry the decision."
          : undefined,
        createdAt: at(30_000),
        startedAt: at(30_000),
        finishedAt: at(2_000),
      },
      ...[3, 4].map((n) => ({
        id: `${id}-${n}`,
        recipeRunId: id,
        stepId: stepId(n),
        position: n - 1,
        name: n === 3 ? "Close it as spam" : "File an issue",
        kind: "script",
        status: "skipped",
        createdAt: at(1_000),
      })),
    ],
  })
}

/** The two finished runs of the decision workflow, newest first. */
export function decisionRuns(): RecipeRun[] {
  return [
    finishedRun(
      DECISION_NO_ACTION_RUN_ID,
      2 * HOUR,
      OUTCOME_DECISION_NO_ACTION,
      {
        status: "completed",
        output: {
          worth_acting: false,
          reason: "A duplicate of a report already filed.",
          category: "other",
        },
      }
    ),
    finishedRun(
      DECISION_UNUSABLE_RUN_ID,
      26 * HOUR,
      OUTCOME_DECISION_UNUSABLE,
      {
        status: "failed",
        output: {
          error:
            "no decision: the answer did not match the decision's output schema",
          failed: true,
        },
      }
    ),
  ]
}
