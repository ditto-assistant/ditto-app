import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"
import { getErrorStatus } from "@/types/errors"
import type { ChatWorkflowEntry, WorkflowEntry } from "@/lib/workflowEvents"
import {
  type AutomationToolsResponse,
  AutomationToolsResponseSchema,
  type AutomationWriteSpec,
} from "@/api/automations"

/** Scheduled/settings recipe runs are intentionally Personal Main only. */
export const PERSONAL_MAIN_RECIPE_KG_ID = ""

// Schemas mirror pkg/services/recipes/types.go (camelCase JSON tags). Recipes
// are ordered multi-step flows; each step is agentic (an LLM goal) or script
// (Code Mode), with each step's output threaded into later steps.

// Per-step "Run only if" gate: the runner compares a prior step's output (by
// output key; dotted paths reach into JSON objects) before running the step.
// When not met, `otherwise` decides: skip just the step, stop the run
// gracefully, or end the run quietly as a pre-check skip ("skip_run": the
// backend records outcome empty / precheck_skipped and delivers nothing).
export const CONDITION_OPS = [
  "equals",
  "not_equals",
  "contains",
  "not_contains",
  "exists",
  "not_exists",
  "gt",
  "lt",
  "truthy",
  "falsy",
] as const
export type ConditionOp = (typeof CONDITION_OPS)[number]

// What an unmet condition does: skip the step, stop the run, or skip the
// whole run quietly (a pre-check gate that found nothing to do).
export const CONDITION_OTHERWISE = ["skip", "stop", "skip_run"] as const
export type ConditionOtherwise = (typeof CONDITION_OTHERWISE)[number]

// Presence/truthiness operators compare nothing — the value input is hidden.
export const VALUELESS_CONDITION_OPS: ReadonlySet<string> = new Set([
  "exists",
  "not_exists",
  "truthy",
  "falsy",
])

export const StepConditionSchema = z.object({
  key: z.string().default(""),
  op: z.enum(CONDITION_OPS).default("equals"),
  value: z.string().default(""),
  otherwise: z.enum(CONDITION_OTHERWISE).default("skip"),
})
export type StepCondition = z.infer<typeof StepConditionSchema>

// Node kinds. agentic/script run a step; router/fanout/subrecipe are control
// nodes (Phase A graph model). A linear recipe uses only agentic/script + no
// edges.
export const NODE_KINDS = [
  "agentic",
  "script",
  "router",
  "fanout",
  "subrecipe",
  // Stops the run and asks the person a question (control.questions).
  "ask",
  // One model call, no tools, answering in its outputSchema; its out-edges
  // branch on that answer like a router's (pkg/services/recipes/decision.go).
  "decision",
] as const
export type NodeKind = (typeof NODE_KINDS)[number]

// Kind-specific config on a control node (recipe_steps.control). Only the fields
// relevant to the node's kind are set.
export const NodeControlSchema = z.object({
  // ask: the line above the questions, the context key of an earlier step's
  // result shown beside them, and the questions (declared below the input
  // schema, so resolved lazily).
  prompt: z.string().optional(),
  showKey: z.string().optional(),
  questions: z.lazy(() => z.array(InputParamSchema)).optional(),
  // fanout
  sourceKey: z.string().optional(),
  subGoal: z.string().optional(),
  itemVar: z.string().optional(),
  maxItems: z.number().optional(),
  concurrency: z.number().optional(),
  // subrecipe
  recipeId: z.string().optional(),
  inputMap: z.record(z.string(), z.string()).optional(),
  outputMap: z.record(z.string(), z.string()).optional(),
})
export type NodeControl = z.infer<typeof NodeControlSchema>

// What a completed run produced: "ok", or "empty" when it found nothing. An
// unknown value reads as no information rather than rejecting the whole row.
export const RunOutcomeSchema = z
  .enum(["ok", "empty"])
  .nullish()
  .catch(undefined)
  .transform((v) => v ?? null)
export type RunOutcome = "ok" | "empty" | null

// The check the backend runs on a workflow's first completed run, when the
// workflow came from a chat: did it do what the chat did? Present on that run
// only. A malformed one reads as absent rather than rejecting the run.
export const FirstRunCheckSchema = z
  .object({
    verdict: z.enum(["passed", "partial", "failed"]),
    summary: z
      .string()
      .nullish()
      .transform((v) => v ?? ""),
  })
  .nullish()
  .catch(undefined)
  .transform((v) => v ?? null)
export type FirstRunCheck = NonNullable<z.infer<typeof FirstRunCheckSchema>>

/** A completed run that found nothing. */
export const foundNothing = (run: {
  status?: string | null
  outcome?: RunOutcome
}): boolean => run.status === "completed" && run.outcome === "empty"

// Why a completed run got its outcome, when the backend recorded it: a class,
// never text from the run. Two of them are about a decision step, and they
// mean different things: the decision had no usable answer (nothing that
// depended on it ran), or it answered and chose a path with nothing to do.
// Absent on older backends and on runs finished before it was recorded.
export const OUTCOME_DECISION_UNUSABLE = "decision_unusable"
export const OUTCOME_DECISION_NO_ACTION = "decision_no_action"
export const OutcomeReasonSchema = z.string().nullish().catch(undefined)

/**
 * What a completed run's decision step did, when that is why it has nothing
 * to show: "unusable" (no usable decision, so nothing that depended on it ran)
 * or "no_action" (it decided nothing needed doing). Null otherwise, and for a
 * run that has a result: the decision is then not why it looks as it does.
 */
export type DecisionOutcome = "unusable" | "no_action"
export function decisionOutcome(run: {
  status?: string | null
  outcome?: RunOutcome
  outcomeReason?: string | null
}): DecisionOutcome | null {
  if (run.status !== "completed" || run.outcome !== "empty") return null
  switch (run.outcomeReason) {
    case OUTCOME_DECISION_UNUSABLE:
      return "unusable"
    case OUTCOME_DECISION_NO_ACTION:
      return "no_action"
  }
  return null
}

export const RecipeStepSchema = z.object({
  id: z.string(),
  recipeId: z.string(),
  position: z.number(),
  name: z.string(),
  kind: z.enum(NODE_KINDS),
  goal: z.string().default(""),
  script: z.string().default(""),
  model: z.string().default(""),
  allowedTools: z
    .array(z.string())
    .nullable()
    .transform((v) => v ?? []),
  autoApproveTools: z
    .array(z.string())
    .nullable()
    .transform((v) => v ?? []),
  inputMapping: z.unknown().optional(),
  outputKey: z.string().default(""),
  outputSchema: z.unknown().optional(),
  // True on an AI step that finishes with suggested next steps. Such a step
  // comes back as its author wrote it: the goal alone and no outputSchema.
  // Absent means off (or a backend that predates the field).
  suggestNextSteps: z.boolean().optional().catch(undefined),
  // control is kind-specific config for control nodes (fanout/subrecipe).
  control: NodeControlSchema.nullish().transform((v) => v ?? null),
  condition: StepConditionSchema.nullish().transform((v) => v ?? null),
  onError: z.enum(["stop", "continue"]).default("stop"),
  timeoutSeconds: z.number().default(180),
  maxToolCalls: z.number().default(64),
  maxTurns: z.number().default(8),
  budgetMillicents: z.number().default(0),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type RecipeStep = z.infer<typeof RecipeStepSchema>

// Typed control-flow edge between two nodes (empty edge set = linear chain).
export const EDGE_KINDS = ["seq", "branch", "loop_back", "parallel"] as const
export type EdgeKind = (typeof EDGE_KINDS)[number]

export const RecipeEdgeSchema = z.object({
  id: z.string().default(""),
  recipeId: z.string().default(""),
  fromStepId: z.string(),
  toStepId: z.string(),
  kind: z.enum(EDGE_KINDS).default("seq"),
  guard: StepConditionSchema.nullish().transform((v) => v ?? null),
  ordinal: z.number().default(0),
  maxIterations: z.number().default(0),
})
export type RecipeEdge = z.infer<typeof RecipeEdgeSchema>

// A declared recipe input parameter — the recipe's callable signature.
export const INPUT_TYPES = [
  "string",
  "number",
  "boolean",
  "object",
  "array",
] as const
export type InputType = (typeof INPUT_TYPES)[number]

// How a person answers an input: the app's form-field kinds (GenUIInput), so
// a workflow's questions and a card's questions are one vocabulary. Absent on
// an input saved before kinds existed, which keeps the plain field for `type`.
export const INPUT_KINDS = [
  "text",
  "textarea",
  "number",
  "select",
  "radio",
  "combobox",
  "multiselect",
  "boolean",
  "date",
] as const
export type InputKindName = (typeof INPUT_KINDS)[number]

export const InputOptionSchema = z.object({
  // What steps receive.
  value: z.string(),
  // What a person reads; the value when absent.
  label: z.string().optional(),
})
export type InputOption = z.infer<typeof InputOptionSchema>

export const InputParamSchema = z.object({
  // The stable machine key: steps read it as `inputs.<name>` and callers pass
  // values by it. It never changes once the input exists.
  name: z.string(),
  // What people see ("Repository" for repo_name). Display only; absent on
  // inputs saved before labels existed.
  label: z.string().optional(),
  type: z.enum(INPUT_TYPES).default("string"),
  required: z.boolean().default(false),
  default: z.unknown().optional(),
  description: z.string().default(""),
  // A kind this build does not know falls back to the plain field.
  kind: z.enum(INPUT_KINDS).optional().catch(undefined),
  // The choices of a select, radio, combobox or multiselect.
  options: z.array(InputOptionSchema).optional(),
  // An answer that is not one of `options` is accepted.
  allowOther: z.boolean().optional(),
  // Inclusive bounds of a number.
  min: z.number().optional(),
  max: z.number().optional(),
})
export type InputParam = z.infer<typeof InputParamSchema>

// A workflow as the sentences a person reads (automationexec.OutlineBlock): one
// block per thing it does. A repeat or a condition holds the blocks it applies
// to. A part with a `slot` is a choice the person made (where it reads from,
// the time span, how many, what to work out, where the result goes).
export const OUTLINE_KINDS = [
  "get",
  "think",
  "agent",
  "decide",
  "repeat",
  "when",
  "do",
] as const
export type OutlineKind = (typeof OUTLINE_KINDS)[number]
export type OutlinePart = { text: string; slot: string }
export type OutlineBlock = {
  id: string
  // A kind this build does not know is shown as a plain step.
  kind: OutlineKind
  parts: OutlinePart[]
  detail: string
  step: string
  // The step's place in the workflow, from 1 (0: no step of its own), and the
  // field of that step's output this block is about ("" for all of it).
  stepNo?: number
  field?: string
  children: OutlineBlock[]
}
export const OutlineBlockSchema: z.ZodType<OutlineBlock> = z.lazy(() =>
  z.object({
    id: z.string(),
    kind: z.enum(OUTLINE_KINDS).catch("do"),
    parts: z
      .array(z.object({ text: z.string(), slot: z.string().default("") }))
      .nullish()
      .transform((v) => v ?? []),
    detail: z.string().default(""),
    step: z.string().default(""),
    stepNo: z.number().int().nonnegative().optional().catch(undefined),
    field: z.string().optional().catch(undefined),
    children: z
      .array(OutlineBlockSchema)
      .nullish()
      .transform((v) => v ?? []),
  })
)
const outlineField = z
  .array(OutlineBlockSchema)
  .nullish()
  .transform((v) => v ?? [])

// The plan a workflow's steps were assembled from (the backend's compile
// brief). The app reads its outline and otherwise carries it as it came: it is
// sent back on save, and the backend keeps it only while it still assembles
// into the steps saved beside it.
export const WorkflowPlanSchema = z.looseObject({
  outline: outlineField,
  // What the workflow does, in one sentence: shown above the outline.
  task: z.string().optional().catch(undefined),
})
export type WorkflowPlan = z.infer<typeof WorkflowPlanSchema>

export const WORKFLOW_DEST_KINDS = ["owner_thread", "thread", "inbox"] as const
export type WorkflowDestKind = (typeof WORKFLOW_DEST_KINDS)[number]

export const WORKFLOW_WAKE_MODES = [
  "never",
  "always",
  "on_action_needed",
  "on_non_empty",
  "on_failure",
  "custom",
] as const
export type WorkflowWakeMode = (typeof WORKFLOW_WAKE_MODES)[number]

export const WORKFLOW_DELIVERY_ACTIONS = ["wake", "post", "silent"] as const
export type WorkflowDeliveryAction = (typeof WORKFLOW_DELIVERY_ACTIONS)[number]

export const WorkflowOwnerSchema = z.object({
  agentUserId: z.string().optional().default(""),
  agentId: z.string(),
})
export type WorkflowOwner = z.infer<typeof WorkflowOwnerSchema>

export const WorkflowOutputDestinationSchema = z.object({
  kind: z
    .enum(WORKFLOW_DEST_KINDS)
    .catch("owner_thread")
    .default("owner_thread"),
  sessionId: z.string().optional(),
})
export type WorkflowOutputDestination = z.infer<
  typeof WorkflowOutputDestinationSchema
>

export const WorkflowWakeOutcomesSchema = z.object({
  completedOk: z.enum(WORKFLOW_DELIVERY_ACTIONS).optional().catch(undefined),
  completedEmpty: z.enum(WORKFLOW_DELIVERY_ACTIONS).optional().catch(undefined),
  failed: z.enum(WORKFLOW_DELIVERY_ACTIONS).optional().catch(undefined),
  awaitingApproval: z
    .enum(WORKFLOW_DELIVERY_ACTIONS)
    .optional()
    .catch(undefined),
  awaitingInput: z.enum(WORKFLOW_DELIVERY_ACTIONS).optional().catch(undefined),
})
export type WorkflowWakeOutcomes = z.infer<typeof WorkflowWakeOutcomesSchema>

export const WorkflowWakePolicySchema = z.object({
  mode: z
    .enum(WORKFLOW_WAKE_MODES)
    .catch("on_action_needed")
    .default("on_action_needed"),
  outcomes: WorkflowWakeOutcomesSchema.nullish().catch(undefined),
  when: z.string().optional(),
  allowStepOverride: z.boolean().optional(),
})
export type WorkflowWakePolicy = z.infer<typeof WorkflowWakePolicySchema>

export const WORKFLOW_NOTIFY_ABOUT_MAX = 300

/**
 * When a run that starts on its own may interrupt with a push. Workflows saved
 * before the setting existed have none, which the backend reads as "every".
 */
export const WorkflowNotifyPolicySchema = z.object({
  when: z.enum(["every", "matters", "never"]).catch("every"),
  // What is worth an interruption, in the person's words.
  about: z.string().optional(),
})
export type WorkflowNotifyPolicy = z.infer<typeof WorkflowNotifyPolicySchema>

export const WorkflowOutputRoutingSchema = z.object({
  destination: WorkflowOutputDestinationSchema.default({
    kind: "owner_thread",
  }),
  wake: WorkflowWakePolicySchema.default({
    mode: "on_action_needed",
    allowStepOverride: true,
  }),
  notify: WorkflowNotifyPolicySchema.nullish(),
})
export type WorkflowOutputRouting = z.infer<typeof WorkflowOutputRoutingSchema>

export function defaultWorkflowOutputRouting(): WorkflowOutputRouting {
  return {
    destination: { kind: "owner_thread" },
    wake: { mode: "on_action_needed", allowStepOverride: true },
  }
}

export function writeSpecOwnerAgentId(
  spec?: Pick<RecipeWriteSpec, "ownerAgentId" | "owner"> | null
): string {
  return spec?.ownerAgentId?.trim() || spec?.owner?.agentId?.trim() || ""
}

export function writeSpecOwner(
  spec?: Pick<RecipeWriteSpec, "ownerAgentId" | "owner"> | null
): WorkflowOwner | undefined {
  const agentId = writeSpecOwnerAgentId(spec)
  if (!agentId) return undefined
  return {
    agentId,
    agentUserId:
      spec?.owner?.agentId?.trim() === agentId
        ? (spec.owner.agentUserId ?? "")
        : "",
  }
}

// A problem or risk the backend found by reading a workflow, named to a step.
export const RecipeIssueSchema = z.object({
  // A plain string: an older client must not reject a kind a newer backend
  // adds. "script_gated_tool" is the one this client can fix.
  kind: z.string(),
  step: z.number(),
  stepId: z.string().default(""),
  stepName: z.string().default(""),
  message: z.string().default(""),
  tools: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
})

export const RecipeSchema = z.object({
  id: z.string(),
  userId: z.string(),
  // Optional rather than defaulted to "" so callers can distinguish an explicit
  // Personal Main assignment ("") from an omitted field on older responses.
  kgId: z.string().optional(),
  name: z.string(),
  description: z.string().default(""),
  enabled: z.boolean(),
  // A guide: its one AI step is instructions Ditto follows with the person
  // in a chat. It is started from a chat and never creates a run.
  runsInChat: z.boolean().optional().catch(undefined),
  // 'active' for a live recipe, 'draft' for autosaved in-progress work.
  status: z.enum(["draft", "active"]).default("active"),
  // ISO-8601 RFC3339 timestamp when archived; omitted when active.
  archivedAt: z.string().nullish(),
  createdAt: z.string(),
  updatedAt: z.string(),
  // Steps are attached only on the detail view; the list endpoint omits the key
  // entirely (json:"steps,omitempty"), so accept absent/null and default to [].
  steps: z
    .array(RecipeStepSchema)
    .nullish()
    .transform((v) => v ?? []),
  // Edges are attached on the detail view; empty = an implicit linear chain.
  edges: z
    .array(RecipeEdgeSchema)
    .nullish()
    .transform((v) => v ?? []),
  // Declared input signature (typed params with defaults). Unlike steps and
  // edges, the list endpoint includes this so run affordances can collect input.
  inputSchema: z
    .array(InputParamSchema)
    .nullish()
    .transform((v) => v ?? []),
  // Denormalized state of the most recent run, so the workflows list can show
  // "waiting on you" without fetching every run. Kept current by DB triggers.
  // Absent on older backends, hence nullish.
  lastRunAt: z.string().nullish(),
  lastRunStatus: z.string().nullish(),
  // Whether the most recent completed run found anything ("empty" when it
  // finished with nothing to show). Absent on older backends and before a run.
  lastRunOutcome: RunOutcomeSchema,
  // Why it got that outcome (see OutcomeReasonSchema). Absent on older backends.
  lastRunOutcomeReason: OutcomeReasonSchema,
  pendingActionsCount: z
    .number()
    .nullish()
    .transform((v) => v ?? 0),
  // Authoring problems the backend found by reading the workflow — each one
  // fails at run time with certainty. Detail view only; absent on older backends.
  issues: z
    .array(RecipeIssueSchema)
    .nullish()
    .transform((v) => v ?? []),
  // Risks the backend found that do not stop the workflow from running, e.g.
  // "decision_event_auto_approve": a decision reads the event that started
  // the run and a path it can choose runs a send or change tool without
  // asking. Detail view and save responses only; absent on older backends.
  // Read one by one: a malformed entry is dropped, never the valid ones.
  warnings: z
    .array(RecipeIssueSchema.nullable().catch(null))
    .nullish()
    .catch(undefined)
    .transform((v) =>
      v == null ? v : v.filter((w): w is RecipeIssue => w != null)
    )
    .optional(),
  // The chat a workflow was saved from ("Save as workflow"). Absent on
  // workflows made any other way, and on older backends.
  sourceSessionId: z.string().nullish(),
  sourcePairIds: z.array(z.string()).nullish(),
  // The plan the steps were assembled from, when Ditto built the workflow
  // that way and no step has been changed by hand since.
  plan: WorkflowPlanSchema.nullish(),
  // Agent ownership & output routing (DITTO-3564). Absent on older backends.
  author: z
    .object({
      kind: z.string().optional(),
      agentUserId: z.string().optional(),
      agentId: z.string().optional(),
    })
    .nullish()
    .catch(undefined),
  owner: WorkflowOwnerSchema.nullish().catch(undefined),
  outputRouting: WorkflowOutputRoutingSchema.nullish().catch(undefined),
})
export type Recipe = z.infer<typeof RecipeSchema>
export type RecipeIssue = z.infer<typeof RecipeIssueSchema>

/** A warning that a decision can be steered by the event that started the run. */
export const WARNING_DECISION_EVENT_AUTO_APPROVE = "decision_event_auto_approve"

export const RecipeListResponseSchema = z.object({
  recipes: z
    .array(RecipeSchema)
    .nullable()
    .transform((v) => v ?? []),
})

/** The step did its work, but its answer couldn't be put in its output shape. */
export const FAILURE_OUTPUT_FORMAT = "output_format"

/**
 * No AI provider that doesn't store data could answer any part of a fan-out
 * step. Nothing in the workflow needs fixing.
 */
export const FAILURE_NO_PROVIDER = "no_zero_retention_provider"

/** Credits were temporarily held by another running task; waiting and retrying fixes it. */
export const FAILURE_WALLET_RESERVED = "wallet_funds_reserved"

/** The balance check refused the run: the account can't pay for it. */
export const FAILURE_INSUFFICIENT_BALANCE = "insufficient_balance"

/**
 * A decision step's answer was not a usable decision, so it took no branch.
 * The run still completes; running it again retries the decision.
 */
export const FAILURE_DECISION_INVALID = "decision_invalid"

/**
 * A connected app (Gmail, …) refused a call because its saved connection lacks
 * a permission the call needs. Reconnecting the app is the fix.
 */
export const FAILURE_APP_RECONNECT = "app_reconnect_required"

// Why a run or a step failed, when the backend knows the failure: a code
// ("output_format") and one plain sentence written for the workflow's owner
// ("Ditto finished the work but couldn't format the result. Run it again.").
// Both are absent for every other failure, and a malformed one reads as
// absent rather than rejecting the run.
const failureFields = {
  failureCode: z.string().optional().catch(undefined),
  failureReason: z.string().optional().catch(undefined),
}

export const RecipeStepRunSchema = z.object({
  id: z.string(),
  recipeRunId: z.string(),
  stepId: z.string().default(""),
  position: z.number(),
  name: z.string(),
  kind: z.string(),
  status: z.enum([
    "pending",
    "running",
    "awaiting_approval",
    "awaiting_input",
    "completed",
    "failed",
    "skipped",
  ]),
  input: z.unknown().optional(),
  output: z.unknown().optional(),
  // What a completed step came back with, in a few words each (a count, a yes
  // or no, the first words of an answer). `key` is the field of the output a
  // fact is about, "" for the output as a whole.
  facts: z
    .array(
      z.object({
        key: z
          .string()
          .nullish()
          .transform((v) => v ?? ""),
        text: z.string(),
      })
    )
    .optional(),
  inputTokens: z.number().default(0),
  outputTokens: z.number().default(0),
  costMillicents: z.number().default(0),
  toolCalls: z.number().default(0),
  // iteration distinguishes loop-body passes (0 for a once-run node); edgeTaken
  // is the id of the edge the executor followed out of this node (path highlight).
  iteration: z.number().default(0),
  edgeTaken: z.string().default(""),
  // The technical detail. What a person reads is failureReason.
  errorMessage: z.string().default(""),
  ...failureFields,
  startedAt: z.string().nullable().optional(),
  finishedAt: z.string().nullable().optional(),
  createdAt: z.string(),
})
export type RecipeStepRun = z.infer<typeof RecipeStepRunSchema>

export const RecipeProposedActionSchema = z.object({
  id: z.string(),
  stepRunId: z.string(),
  recipeRunId: z.string(),
  userId: z.string(),
  toolName: z.string(),
  // The provider tool_call this action was parked from. The approved result is
  // injected back as the answer to exactly that call when the run resumes.
  toolCallId: z.string().nullish(),
  args: z.unknown().optional(),
  summary: z.string().default(""),
  status: z.enum([
    "pending",
    "applying",
    "applied",
    "rejected",
    "expired",
    "failed",
  ]),
  result: z.unknown().optional(),
  createdAt: z.string(),
  resolvedAt: z.string().nullable().optional(),
})
export type RecipeProposedAction = z.infer<typeof RecipeProposedActionSchema>

// One entry in a run's timeline. stepRunId nests the event under the node that
// produced it (absent for run-level events).
export const RecipeRunEventSchema = z.object({
  id: z.string(),
  stepRunId: z.string().nullish(),
  type: z.string(),
  payload: z.unknown().optional(),
  createdAt: z.string(),
})
export type RecipeRunEvent = z.infer<typeof RecipeRunEventSchema>

/** What a finished run comes down to, and what changed since the last one. */
export const RunBriefSchema = z.object({
  headline: z.string(),
  next: z.string().optional().default(""),
  changes: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  needsYou: z.boolean().optional(),
})
export type RunBrief = z.infer<typeof RunBriefSchema>

export const RecipeRunSchema = z.object({
  id: z.string(),
  recipeId: z.string(),
  userId: z.string(),
  kgId: z.string().default(""),
  status: z.enum([
    "pending",
    "running",
    "awaiting_approval",
    "awaiting_child",
    // Stopped on an ask step, waiting for the person's answer.
    "awaiting_input",
    "completed",
    "failed",
    "cancelled",
  ]),
  trigger: z.enum(["manual", "scheduled", "chat", "event", "repeat"]),
  context: z.unknown().optional(),
  frontier: z.unknown().optional(),
  parentRunId: z.string().default(""),
  currentStep: z.number().default(0),
  startedAt: z.string().nullable().optional(),
  finishedAt: z.string().nullable().optional(),
  inputTokens: z.number().default(0),
  outputTokens: z.number().default(0),
  costMillicents: z.number().default(0),
  // The technical detail. What a person reads is failureReason.
  errorMessage: z.string().default(""),
  ...failureFields,
  // Set when a run completes: "empty" means it finished but produced nothing
  // (its last step was skipped, failed under continue, or returned nothing).
  outcome: RunOutcomeSchema,
  // Why (see OutcomeReasonSchema); absent on older backends.
  outcomeReason: OutcomeReasonSchema,
  // How many steps of a completed run failed while it carried on ("Continue
  // to next step"). Absent when none did, and on older backends.
  failedSteps: z.number().optional().catch(undefined),
  // On a chat workflow's first completed run only (see FirstRunCheckSchema).
  firstRunCheck: FirstRunCheckSchema,
  // Whether a run that started on its own was worth interrupting the person.
  // Absent on runs from before the backend decided that.
  needsYou: z.boolean().nullish(),
  // Only on the run-detail response, for runs that started on their own.
  brief: RunBriefSchema.nullish().catch(undefined),
  // Delivery provenance stamped by the unified delivery pipeline (DITTO-3564).
  deliveredDestinationKind: z.string().nullish(),
  deliveredSessionId: z.string().nullish(),
  deliveredPairId: z.string().nullish(),
  deliveredMessageId: z.string().nullish(),
  wokeAgent: z.boolean().optional(),
  createdAt: z.string(),
  // Attached only on the run-detail response; the runs list omits both keys.
  stepRuns: z
    .array(RecipeStepRunSchema)
    .nullish()
    .transform((v) => v ?? []),
  actions: z
    .array(RecipeProposedActionSchema)
    .nullish()
    .transform((v) => v ?? []),
  // Per-node timeline (tool calls, parked actions, model turns). Older backends
  // omit it entirely — a run with no events simply renders no timeline.
  events: z
    .array(RecipeRunEventSchema)
    .nullish()
    .transform((v) => v ?? []),
})
export type RecipeRun = z.infer<typeof RecipeRunSchema>

export const RecipeRunsResponseSchema = z.object({
  runs: z
    .array(RecipeRunSchema)
    .nullable()
    .transform((v) => v ?? []),
})

// WriteSpec is the create/update body (mirrors recipes.WriteSpec + StepSpec).
export interface RecipeStepSpec {
  // id identifies an EXISTING step this spec rewrites. Round-tripping the id
  // returned by getRecipe preserves the step's identity across an edit, so any
  // run suspended on it still resolves and its history stays linked. Omit it to
  // create a new step.
  id?: string
  name: string
  kind: NodeKind
  // key correlates edges to steps before persisted ids exist (edge from/to
  // reference these). Optional for legacy linear recipes.
  key?: string
  goal?: string
  script?: string
  model?: string
  allowedTools?: string[]
  autoApproveTools?: string[]
  // JSON object mapping {localName: priorStepOutputKey}. Sent as raw JSON.
  inputMapping?: unknown
  outputKey?: string
  outputSchema?: unknown
  // suggestNextSteps asks an AI step to finish with suggested next steps; the
  // server turns it into the step's output schema and goal instruction. It has
  // three states: true is on, false is off, and left out keeps what the stored
  // step has (when the step is sent with its id; a new step has none).
  suggestNextSteps?: boolean
  // control is kind-specific config for control nodes (fanout/subrecipe).
  control?: NodeControl | null
  condition?: StepCondition | null
  onError?: "stop" | "continue"
  timeoutSeconds?: number
  maxToolCalls?: number
  maxTurns?: number
  budgetMillicents?: number
}

// One typed edge in the write body. from/to reference step keys.
export interface RecipeEdgeSpec {
  from: string
  to: string
  kind?: EdgeKind
  guard?: StepCondition | null
  ordinal?: number
  maxIterations?: number
}

// The chat turns a workflow was drafted from. Written on create only; the
// backend ignores it on update.
export interface RecipeSource {
  sessionId: string
  pairIds: string[]
}

export interface RecipeWriteSpec {
  name: string
  description?: string
  // Saves the workflow as a guide: one AI step, run as a conversation.
  runsInChat?: boolean
  // Nullable: the backend serializes the *bool as null when unset.
  enabled?: boolean | null
  // 'draft' autosaves partial work with relaxed validation; omit (or 'active')
  // to create/submit a live recipe.
  status?: "draft" | "active"
  steps: RecipeStepSpec[]
  // Typed edges between steps; omit/empty for an implicit linear chain.
  edges?: RecipeEdgeSpec[]
  // Declared input signature (typed params with defaults).
  inputSchema?: InputParam[]
  // The plan the steps were assembled from, sent back as it came. The backend
  // stores it only when it still assembles into exactly these steps.
  plan?: WorkflowPlan
  // Agent ownership & output routing (DITTO-3564).
  // Backend WriteSpec decodes flat `ownerAgentId`; `owner` is kept optional for
  // legacy payloads and read-side helpers.
  ownerAgentId?: string | null
  owner?: WorkflowOwner | null
  outputRouting?: WorkflowOutputRouting | null
  // Stable key stamped on Apply so a repeat create (e.g. clicking Apply twice, or
  // after a chat reload) is a server-side no-op returning the already-created
  // recipe instead of a duplicate.
  idempotencyKey?: string
  // The chat this workflow was saved from (create only).
  source?: RecipeSource | null
  // Read by the backend for its `workflow_created` event and never stored:
  // where the person started (see WorkflowEntry), and whether the editor is
  // giving the workflow a schedule (that is a separate request, so the
  // backend can't know otherwise).
  entry?: WorkflowEntry
  scheduled?: boolean
  // Update only: finishes a draft. Refused with `workflow_already_created` when
  // the workflow is live already (a draft write always is).
  onlyIfDraft?: boolean
  // Update only: the `updatedAt` this edit was made from. Refused when the
  // workflow changed after it.
  ifUnchangedSince?: string
}

const userBase = (userId: string) =>
  `/api/v2/users/${encodeURIComponent(userId)}`
const base = (userId: string) => `${userBase(userId)}/recipes`

export function listRecipes(
  userId: string,
  kg?: string,
  opts: { includeArchived?: boolean } = {}
): Promise<Result<z.infer<typeof RecipeListResponseSchema>>> {
  const qs = new URLSearchParams()
  if (kg && kg !== "main") qs.set("kg", kg)
  if (opts.includeArchived) qs.set("include_archived", "true")
  const query = qs.toString()
  const suffix = query ? `?${query}` : ""
  return fetchDittoAPI(`${base(userId)}${suffix}`, RecipeListResponseSchema)
}

export function getRecipe(userId: string, id: string): Promise<Result<Recipe>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(id)}`,
    RecipeSchema
  )
}

// Self-heal lookup: fetch the recipe created under an idempotency key, or null
// when none exists yet (HTTP 404). Lets an approval card that would render a
// fresh Apply button on chat reload discover it was already applied.
export async function getRecipeByKey(
  userId: string,
  key: string
): Promise<Recipe | null> {
  const res = await fetchDittoAPI(
    `${userBase(userId)}/recipe-by-key/${encodeURIComponent(key)}`,
    RecipeSchema
  )
  if (res.err) {
    if (getErrorStatus(res.err) === 404) return null
    throw res.err
  }
  return res.ok
}

// Apply / Dismiss on an in-chat workflow card is recorded server-side and
// written into the stored card itself, so a reload, the same card on another
// surface, and the assistant's next turn all see the decision.
export const ChatCardStatusSchema = z.object({
  status: z.enum(["pending", "applying", "applied", "failed", "dismissed"]),
  recipeId: z.string().optional(),
  automationId: z.string().optional(),
})
export type ChatCardStatus = z.infer<typeof ChatCardStatusSchema>

export const ChatCardStatusReadSchema = ChatCardStatusSchema.extend({
  // Applied authoring cards keep run receipts outside the immutable pair.
  lastRunId: z.string().nullish().catch(undefined),
  overlappingRunIds: z.string().nullish().catch(undefined),
  status: z.enum([
    "pending",
    "applying",
    "applied",
    "started",
    "failed",
    "unknown",
    "dismissed",
    "superseded",
  ]),
  outcome: z
    .string()
    .nullish()
    .transform((v) => v ?? undefined),
  postId: z
    .string()
    .nullish()
    .transform((v) => v ?? undefined),
  postUrl: z
    .string()
    .nullish()
    .transform((v) => v ?? undefined),
  profileUrl: z
    .string()
    .nullish()
    .transform((v) => v ?? undefined),
  scheduledPostId: z
    .string()
    .nullish()
    .transform((v) => v ?? undefined),
  error: z
    .string()
    .nullish()
    .transform((v) => v ?? undefined),
  errorCode: z
    .string()
    .nullish()
    .transform((v) => v ?? undefined),
  idempotencyKey: z
    .string()
    .nullish()
    .transform((v) => v ?? undefined),
  conflictCardId: z
    .string()
    .nullish()
    .transform((v) => v ?? undefined),
  claimToken: z
    .string()
    .nullish()
    .transform((v) => v ?? undefined),
})
export type ChatCardStatusRead = z.infer<typeof ChatCardStatusReadSchema>

/** Exact edits and versions approved by the person; the server commits both
 * definitions and their decision together. Omit approval only to resume an
 * already-claimed Apply using its durable server copy. */
export type WorkflowAuthoringApproval = {
  workflow: RecipeWriteSpec
  schedule: AutomationWriteSpec | null
  scheduleAction: "" | "set" | "clear"
  recipeId: string
  recipeUpdatedAt?: string
  automationId: string
  automationUpdatedAt?: string
}

export type WorkflowAuthoringDecisionRequest = {
  choice: "apply" | "dismiss"
  approval?: WorkflowAuthoringApproval
}

export const WorkflowAuthoringDecisionSchema = ChatCardStatusReadSchema.extend({
  accepted: z.boolean(),
}).refine(
  (decision) => decision.status !== "applied" || !!decision.recipeId?.trim(),
  {
    message: "An applied workflow decision must identify its workflow",
  }
)
export type WorkflowAuthoringDecision = z.infer<
  typeof WorkflowAuthoringDecisionSchema
>

export function decideWorkflowAuthoring(
  userId: string,
  operationId: string,
  body: WorkflowAuthoringDecisionRequest
): Promise<Result<WorkflowAuthoringDecision>> {
  return fetchDittoAPI(
    `${userBase(userId)}/workflow-authoring/${encodeURIComponent(operationId)}/decision`,
    WorkflowAuthoringDecisionSchema,
    { method: "POST", body }
  )
}

export function setChatCardStatus(
  userId: string,
  toolCallId: string,
  body: ChatCardStatus & {
    appendOnly?: boolean
    kind?: string
    outcome?: string
    postId?: string
    postUrl?: string
    profileUrl?: string
    targetPostId?: string
    scheduledPostId?: string
    scheduledFor?: string
    error?: string
    errorCode?: string
    proposalId?: string
    idempotencyKey?: string
    action?: string
    toolName?: string
    releaseApplying?: boolean
    claimToken?: string
  }
): Promise<Result<ChatCardStatusRead>> {
  return fetchDittoAPI(
    `${userBase(userId)}/chat-cards/${encodeURIComponent(toolCallId)}/status`,
    ChatCardStatusReadSchema,
    { method: "POST", body }
  )
}

/** Read a decision without changing the historical tool result. */
export function getChatCardStatus(
  userId: string,
  toolCallId: string
): Promise<Result<ChatCardStatusRead>> {
  return fetchDittoAPI(
    `${userBase(userId)}/chat-cards/${encodeURIComponent(toolCallId)}/status`,
    ChatCardStatusReadSchema
  )
}

export function createRecipe(
  userId: string,
  spec: RecipeWriteSpec,
  opts: {
    // Ask for a notification that this draft is kept, with a link to it. The
    // backend sends one only for a draft made from a chat.
    notifyDraft?: boolean
    // Scope a non-chat workflow create to the active space (omitted for main).
    kgId?: string
  } = {}
): Promise<Result<Recipe>> {
  const suffix =
    opts.kgId && opts.kgId !== "main"
      ? `?kg=${encodeURIComponent(opts.kgId)}`
      : ""
  return fetchDittoAPI(`${base(userId)}${suffix}`, RecipeSchema, {
    method: "POST",
    body: opts.notifyDraft ? { ...spec, notifyDraft: true } : spec,
  })
}

export function updateRecipe(
  userId: string,
  id: string,
  spec: RecipeWriteSpec
): Promise<Result<Recipe>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(id)}`,
    RecipeSchema,
    {
      method: "PATCH",
      body: spec,
    }
  )
}

export function deleteRecipe(
  userId: string,
  id: string
): Promise<Result<{ deleted: boolean }>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(id)}`,
    z.object({ deleted: z.boolean() }),
    { method: "DELETE" }
  )
}

/** A workflow that runs another one as a step. */
export type RecipeCaller = { id: string; name: string }

/** The workflows that stop working once this one is deleted. */
export function getRecipeCallers(
  userId: string,
  id: string
): Promise<Result<{ callers: RecipeCaller[] }>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(id)}/callers`,
    z.object({
      callers: z.array(z.object({ id: z.string(), name: z.string() })),
    })
  )
}

export function setRecipeArchived(
  userId: string,
  id: string,
  archived = true
): Promise<Result<Recipe>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(id)}/archive`,
    RecipeSchema,
    { method: "POST", body: { archived } }
  )
}

export const WorkflowOwnerViewSchema = z.object({
  agentId: z.string(),
  agentUserId: z.string().optional().default(""),
  name: z.string().default("Main Agent"),
  avatar: z.string().optional().default(""),
  mainThreadId: z.string().default("main"),
})
export type WorkflowOwnerView = z.infer<typeof WorkflowOwnerViewSchema>

export const WorkflowDestViewSchema = z.object({
  kind: z.string().default("owner_thread"),
  sessionId: z.string().optional().default(""),
  label: z.string().default(""),
  href: z.string().default(""),
})
export type WorkflowDestView = z.infer<typeof WorkflowDestViewSchema>

export const WorkflowLastRunViewSchema = z.object({
  runId: z.string(),
  trigger: z.string().default("manual"),
  status: z.string(),
  outcome: RunOutcomeSchema,
  outcomeReason: OutcomeReasonSchema,
  startedAt: z.string().nullish(),
  finishedAt: z.string().nullish(),
  createdAt: z.string(),
  wokeAgent: z.boolean().optional().default(false),
  deliveredDestinationKind: z.string().optional().default(""),
  deliveredSessionId: z.string().optional().default(""),
  deliveredPairId: z.string().optional().default(""),
  deliveredMessageId: z.string().optional().default(""),
  deliveredHref: z.string().default(""),
  runHref: z.string().default(""),
})
export type WorkflowLastRunView = z.infer<typeof WorkflowLastRunViewSchema>

export const WorkflowPendingApprovalViewSchema = z.object({
  id: z.string(),
  source: z.string().default("recipe_action"),
  recipeRunId: z.string(),
  stepName: z.string().optional().default(""),
  toolName: z.string(),
  summary: z.string().default(""),
  createdAt: z.string(),
  chatHref: z.string().default(""),
})
export type WorkflowPendingApprovalView = z.infer<
  typeof WorkflowPendingApprovalViewSchema
>

export const WorkflowHealthViewSchema = z.object({
  failingSince: z.string().nullish(),
  consecutiveFailures: z.number().optional().default(0),
  attention: z.string().optional().default(""),
  attentionDetail: z.string().optional().default(""),
})
export type WorkflowHealthView = z.infer<typeof WorkflowHealthViewSchema>

export const WorkflowRecentFailureViewSchema = z.object({
  runId: z.string(),
  trigger: z.string().default("manual"),
  errorMessage: z.string().optional().default(""),
  failureCode: z.string().optional().default(""),
  startedAt: z.string().nullish(),
  finishedAt: z.string().nullish(),
  createdAt: z.string(),
  deliveredHref: z.string().default(""),
  runHref: z.string().default(""),
})
export type WorkflowRecentFailureView = z.infer<
  typeof WorkflowRecentFailureViewSchema
>

export const WorkflowStatusSchema = z.object({
  recipeId: z.string(),
  name: z.string(),
  description: z.string().optional().default(""),
  kgId: z.string().optional().default(""),
  status: z.string().default("active"),
  enabled: z.boolean().default(true),
  owner: WorkflowOwnerViewSchema,
  routing: z.object({
    destination: WorkflowDestViewSchema,
    wake: WorkflowWakePolicySchema,
  }),
  lastRun: WorkflowLastRunViewSchema.nullish(),
  nextRunAt: z.string().nullish(),
  scheduleState: z.string().default("manual"),
  pendingApprovals: z
    .array(WorkflowPendingApprovalViewSchema)
    .nullish()
    .transform((v) => v ?? []),
  health: WorkflowHealthViewSchema.default({
    consecutiveFailures: 0,
    attention: "",
    attentionDetail: "",
  }),
  recentFailures: z
    .array(WorkflowRecentFailureViewSchema)
    .nullish()
    .transform((v) => v ?? []),
})
export type WorkflowStatus = z.infer<typeof WorkflowStatusSchema>

export const WorkflowRunFeedItemSchema = z.object({
  id: z.string(),
  recipeId: z.string(),
  recipeName: z.string().default(""),
  kgId: z.string().optional().default(""),
  trigger: z.string().default("manual"),
  status: z.string(),
  outcome: RunOutcomeSchema,
  outcomeReason: OutcomeReasonSchema,
  ownerAgentId: z.string().optional().default(""),
  ownerAgentUserId: z.string().optional().default(""),
  startedAt: z.string().nullish(),
  finishedAt: z.string().nullish(),
  createdAt: z.string(),
  errorMessage: z.string().optional().default(""),
  wokeAgent: z.boolean().optional().default(false),
  deliveredDestinationKind: z.string().optional().default(""),
  deliveredSessionId: z.string().optional().default(""),
  deliveredPairId: z.string().optional().default(""),
  deliveredMessageId: z.string().optional().default(""),
  deliveredHref: z.string().default(""),
  runHref: z.string().default(""),
})
export type WorkflowRunFeedItem = z.infer<typeof WorkflowRunFeedItemSchema>

export const WorkflowRunsResponseSchema = z.object({
  runs: z
    .array(WorkflowRunFeedItemSchema)
    .nullish()
    .transform((v) => v ?? []),
})
export type WorkflowRunsResponse = z.infer<typeof WorkflowRunsResponseSchema>

export function workflowStatusUrl(recipeId: string): string {
  return `/api/v5/workflows/${encodeURIComponent(recipeId)}/status`
}

export interface WorkflowRunsQueryParams {
  ownerAgent?: string
  status?: string
  kgId?: string
  limit?: number
}

export function workflowRunsUrl(params: WorkflowRunsQueryParams = {}): string {
  const qs = new URLSearchParams()
  if (params.ownerAgent) qs.set("owner_agent", params.ownerAgent)
  if (params.status) qs.set("status", params.status)
  if (params.kgId) qs.set("kg", params.kgId)
  if (params.limit && params.limit > 0) qs.set("limit", String(params.limit))
  const suffix = qs.toString()
  return `/api/v5/workflow-runs${suffix ? `?${suffix}` : ""}`
}

export function getWorkflowStatus(
  recipeId: string
): Promise<Result<WorkflowStatus>> {
  return fetchDittoAPI(workflowStatusUrl(recipeId), WorkflowStatusSchema)
}

export function listWorkflowRuns(
  params: WorkflowRunsQueryParams = {}
): Promise<Result<WorkflowRunsResponse>> {
  return fetchDittoAPI(workflowRunsUrl(params), WorkflowRunsResponseSchema)
}

export function runRecipeNow(
  userId: string,
  id: string,
  kgId: string,
  inputs?: unknown,
  // The in-chat card pressing Run now. A run card (`toolCallId`) starts one
  // run, written into the stored card and handed back if pressed again. A
  // saved workflow card (`savedCardToolCallId`) runs as often as the person
  // likes; the run it started last is written into it. Either way the card
  // opens that run after a reload.
  card: { toolCallId?: string; savedCardToolCallId?: string } = {}
): Promise<Result<RecipeRun>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(id)}/run-now?kg=${encodeURIComponent(kgId)}`,
    RecipeRunSchema,
    {
      method: "POST",
      body: {
        ...(inputs ? { inputs } : {}),
        ...(card.toolCallId ? { toolCallId: card.toolCallId } : {}),
        ...(card.savedCardToolCallId
          ? { savedCardToolCallId: card.savedCardToolCallId }
          : {}),
      },
    }
  )
}

export function listRecipeRuns(
  userId: string,
  id: string
): Promise<Result<z.infer<typeof RecipeRunsResponseSchema>>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(id)}/runs`,
    RecipeRunsResponseSchema
  )
}

export function getRecipeRun(
  userId: string,
  runId: string
): Promise<Result<RecipeRun>> {
  return fetchDittoAPI(
    `${userBase(userId)}/recipe-runs/${encodeURIComponent(runId)}`,
    RecipeRunSchema
  )
}

// An inbox row is a parked action plus the recipe it belongs to. The run id
// alone routes to the wrong detail view — the workflows surface reads it as an
// automation run unless ?r= accompanies it — so without recipeId a row can only
// gesture at which workflow is blocked instead of opening it.
export const PendingRecipeActionSchema = RecipeProposedActionSchema.extend({
  recipeId: z.string().default(""),
})
export type PendingRecipeAction = z.infer<typeof PendingRecipeActionSchema>

export const PendingRecipeActionsResponseSchema = z.object({
  actions: z
    .array(PendingRecipeActionSchema)
    .nullish()
    .transform((v) => v ?? []),
})

// listPendingRecipeActions is the workflows approvals inbox: every parked action
// across ALL of the user's runs in one workspace. Without it a parked action was
// reachable only by already knowing its run id, which is why hundreds of them
// accumulated unresolved.
export function listPendingRecipeActions(
  userId: string,
  kgId: string
): Promise<Result<z.infer<typeof PendingRecipeActionsResponseSchema>>> {
  return fetchDittoAPI(
    `${userBase(userId)}/recipe-actions?kg=${encodeURIComponent(kgId)}`,
    PendingRecipeActionsResponseSchema
  )
}

// `always` also pre-authorizes this tool on the step that parked it, so the
// workflow stops asking: future runs go straight through, and the other calls to
// the same tool this step is already waiting on are approved with it.
// What an ask step shows while its run waits (backend recipes.AskForm): the
// step run's `input`. `show` is an earlier step's result, shown as data.
export const AskFormSchema = z.object({
  prompt: z.string().default(""),
  show: z.unknown().optional(),
  questions: z.array(InputParamSchema).default([]),
})
export type AskForm = z.infer<typeof AskFormSchema>

/** The question a run is stopped on, with the step run it belongs to. */
export function pendingQuestion(
  run: Pick<RecipeRun, "status" | "stepRuns"> | undefined
): { stepRun: RecipeStepRun; form: AskForm } | undefined {
  // A cancelled run can still have an unfinished step. A stored answer
  // likewise precedes the worker claiming the resume.
  if (run?.status !== "awaiting_input") return
  for (const stepRun of run.stepRuns ?? []) {
    if (
      stepRun.kind !== "ask" ||
      stepRun.status !== "awaiting_input" ||
      stepRun.output != null
    )
      continue
    const form = AskFormSchema.safeParse(stepRun.input)
    if (form.success && form.data.questions.length > 0)
      return { stepRun, form: form.data }
  }
  return undefined
}

// Answer the question a run is stopped on; the run then continues.
export function answerRecipeRun(
  userId: string,
  runId: string,
  stepRunId: string,
  answers: Record<string, unknown>
): Promise<Result<RecipeRun>> {
  return fetchDittoAPI(
    `${userBase(userId)}/recipe-runs/${encodeURIComponent(runId)}/answer`,
    RecipeRunSchema,
    { method: "POST", body: { stepRunId, answers } }
  )
}

export function applyRecipeAction(
  userId: string,
  actionId: string,
  opts: { always?: boolean; passkeyProof?: string } = {}
): Promise<Result<RecipeProposedAction>> {
  return fetchDittoAPI(
    `${userBase(userId)}/recipe-actions/${encodeURIComponent(actionId)}/apply`,
    RecipeProposedActionSchema,
    {
      method: "POST",
      body: {
        always: opts.always ?? false,
        ...(opts.passkeyProof ? { passkeyProof: opts.passkeyProof } : {}),
      },
    }
  )
}

// Let a step run the named approval-gated tools unattended (appends to its
// autoApproveTools). Narrow on purpose: round-tripping the whole workflow
// through a client-side spec just to add one tool name risks dropping a field.
export function preauthorizeRecipeStep(
  userId: string,
  recipeId: string,
  stepId: string,
  tools: string[]
): Promise<Result<Recipe>> {
  return fetchDittoAPI(
    `${userBase(userId)}/recipes/${encodeURIComponent(recipeId)}/steps/${encodeURIComponent(stepId)}/preauthorize`,
    RecipeSchema,
    { method: "POST", body: { tools } }
  )
}

export function rejectRecipeAction(
  userId: string,
  actionId: string
): Promise<Result<RecipeProposedAction>> {
  return fetchDittoAPI(
    `${userBase(userId)}/recipe-actions/${encodeURIComponent(actionId)}/reject`,
    RecipeProposedActionSchema,
    { method: "POST" }
  )
}

// Recipes reuse the automation tool catalog (same per-user tools + Code Mode
// validation/synthesis endpoints), so the step editor imports those directly.
export function listRecipeTools(
  userId: string
): Promise<Result<AutomationToolsResponse>> {
  return fetchDittoAPI(
    `${userBase(userId)}/automation-tools`,
    AutomationToolsResponseSchema
  )
}

// Agentic recipe synthesis (POST .../recipes/synthesize): compile a plain-
// language description into a full ordered recipe draft (steps synthesized +
// script steps validated). Mirrors automationexec.RecipeSynthesis.
// One synthesized edge; from/to reference step draft keys (mirrors
// automationexec.RecipeEdgeDraft).
export const RecipeEdgeDraftSchema = z.object({
  from: z.string().default(""),
  to: z.string().default(""),
  kind: z.enum(EDGE_KINDS).default("seq"),
  guard: StepConditionSchema.nullish().transform((v) => v ?? null),
  maxIterations: z.number().default(0),
})
export type RecipeEdgeDraft = z.infer<typeof RecipeEdgeDraftSchema>

export const RecipeStepDraftSchema = z.object({
  name: z.string().default(""),
  // key correlates a draft step to synthesized edges before persisted ids exist.
  key: z.string().default(""),
  // Synthesis can emit control nodes too (router/fanout); subrecipe is excluded.
  // A plan that asks assembles an "ask" step (its form is in `control`).
  kind: z
    .enum(["agentic", "script", "router", "fanout", "ask", "decision"])
    .default("agentic"),
  goal: z.string().default(""),
  script: z.string().default(""),
  outputKey: z.string().default(""),
  // Kind-specific config (fanout: sourceKey/subGoal/maxItems/concurrency).
  control: NodeControlSchema.nullish().transform((v) => v ?? null),
  allowedTools: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  // Gated tools the synthesizer proposes pre-authorizing. Zod strips unknown
  // keys, so without this the field is silently dropped on the way in and every
  // synthesized workflow parks on its first gated call. The user still has to
  // consent before it is saved.
  autoApproveTools: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  onError: z.enum(["stop", "continue"]).default("stop"),
  inputMapping: z.record(z.string(), z.string()).nullable().optional(),
  condition: StepConditionSchema.nullish().transform((v) => v ?? null),
  // The fields an AI step promises in its answer; carried to save unchanged.
  outputSchema: z.unknown().optional(),
  // Finish this AI step with suggested next steps (saved as its output schema).
  suggestNextSteps: z.boolean().optional(),
})
export type RecipeStepDraft = z.infer<typeof RecipeStepDraftSchema>

// connect_app: connecting an app would make it possible (`app` names it in
// plain words). not_possible: no workflow can do it.
export const UnmetNeedSchema = z.object({
  need: z.string(),
  kind: z.enum(["connect_app", "not_possible"]).catch("not_possible"),
  app: z.string().default(""),
  // How to connect the app, when it is one from Ditto's catalog. Filled in by
  // the server; empty means there is nothing to connect with one click.
  appSlug: z.string().default(""),
  appProvider: z.string().default(""),
  instead: z.string().default(""),
})
export type UnmetNeed = z.infer<typeof UnmetNeedSchema>

export const RecipeSynthesisSchema = z.object({
  name: z.string().default(""),
  description: z.string().default(""),
  steps: z
    .array(RecipeStepDraftSchema)
    .nullable()
    .transform((v) => v ?? []),
  // Typed edges + declared inputs; empty = a linear recipe.
  edges: z
    .array(RecipeEdgeDraftSchema)
    .nullish()
    .transform((v) => v ?? []),
  inputSchema: z
    .array(InputParamSchema)
    .nullish()
    .transform((v) => v ?? []),
  issues: z
    .array(
      z.object({
        severity: z.enum(["error", "warning"]),
        message: z.string(),
        line: z.number().optional(),
        column: z.number().optional(),
      })
    )
    .nullable()
    .transform((v) => v ?? []),
  model: z.string().default(""),
  attempts: z.number().default(0),
  ok: z.boolean().default(false),
  // What the request asks for that the workflow cannot do. With no steps,
  // nothing was drafted and the person has to act first; with steps, each
  // entry says what the workflow does instead.
  unmet: z
    .array(UnmetNeedSchema)
    .nullish()
    .transform((v) => v ?? []),
  // The one thing Ditto needs answered before it can draft a request too open
  // to plan. Only set when there are no steps.
  question: z.string().default(""),
  // True when the steps were assembled from a pattern. Sent back with the
  // draft to the check so a repair keeps the same shape.
  assembled: z.boolean().default(false),
  // What the check of the finished draft found, and whether Ditto fixed it.
  review: z
    .object({
      limits: z
        .array(z.string())
        .nullish()
        .transform((v) => v ?? []),
      missing: z
        .array(z.string())
        .nullish()
        .transform((v) => v ?? []),
      overclaims: z
        .array(z.string())
        .nullish()
        .transform((v) => v ?? []),
    })
    .nullish()
    .transform((v) => v ?? null),
  repaired: z.boolean().default(false),
  // Credits this request took from the balance. 0 when nothing was charged, or
  // from a backend that doesn't say.
  chargedCredits: z.number().default(0),
  // The workflow as an outline. Set whenever there are steps.
  outline: outlineField,
  // The plan the steps were assembled from, when they were (`assembled`).
  brief: WorkflowPlanSchema.nullish(),
})
export type RecipeSynthesis = z.infer<typeof RecipeSynthesisSchema>

// The plan for a described workflow, before its steps are written (POST
// .../recipes/brief): build, decline (what is missing) or ask (one question).
// It arrives in a couple of seconds; synthesize then writes the steps.
export const WorkflowBriefSchema = z.object({
  outcome: z.enum(["build", "decline", "ask"]),
  name: z.string().default(""),
  // What the workflow does, in one plain sentence.
  task: z.string().default(""),
  // The step names the person will read, in order; empty ones are skipped.
  gatherName: z.string().default(""),
  reasonName: z.string().default(""),
  deliverName: z.string().default(""),
  // How the result reaches the person, and the time span it covers.
  delivery: z.string().default(""),
  window: z.string().default(""),
  // When it should run, as a 5-field cron, or "" when the request named none.
  cron: z.string().default(""),
  unmet: z
    .array(UnmetNeedSchema)
    .nullish()
    .transform((v) => v ?? []),
  question: z.string().default(""),
  // The outline of the workflow this plan becomes, when Ditto already knows
  // it; empty when the steps still have to be written to find out.
  outline: outlineField,
})
export type WorkflowBrief = z.infer<typeof WorkflowBriefSchema>

// What importing an agent skill gives back (backend automationexec.SkillImport):
// a workflow draft when the skill's job fits fixed steps, and always the skill
// as a guide. `gains` are counted by the backend from the draft, not claimed.
export const SkillImportSchema = z.object({
  as: z.enum(["workflow", "guide"]),
  skill: z.object({
    name: z.string().default(""),
    description: z.string().default(""),
  }),
  draft: RecipeSynthesisSchema.nullish(),
  guide: z.object({
    name: z.string().default(""),
    description: z.string().default(""),
    instructions: z.string().default(""),
  }),
  why: z.string().default(""),
  notCarried: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  gains: z
    .object({
      steps: z.number().default(0),
      fixedSteps: z.number().default(0),
      modelCalls: z.number().default(0),
      perItem: z.boolean().default(false),
      questions: z.number().default(0),
      skillWords: z.number().default(0),
      canSchedule: z.boolean().default(false),
    })
    .nullish(),
})
export type SkillImport = z.infer<typeof SkillImportSchema>

/** The most of a skill file the backend accepts. */
export const MAX_SKILL_BYTES = 64 * 1024

// Turn an agent skill (the text of a SKILL.md) into a workflow draft. Nothing
// is saved: the result opens in the editor like a described workflow.
export function importSkill(
  userId: string,
  text: string,
  opts: { signal?: AbortSignal } = {}
): Promise<Result<SkillImport>> {
  return fetchDittoAPI(`${base(userId)}/import-skill`, SkillImportSchema, {
    method: "POST",
    body: { text },
    signal: opts.signal,
  })
}

export function briefRecipe(
  userId: string,
  description: string,
  opts: {
    clarifications?: SynthesisClarification[]
    signal?: AbortSignal
  } = {}
): Promise<Result<WorkflowBrief>> {
  return fetchDittoAPI(`${base(userId)}/brief`, WorkflowBriefSchema, {
    method: "POST",
    body: {
      description,
      clarifications: opts.clarifications?.length
        ? opts.clarifications
        : undefined,
    },
    signal: opts.signal,
  })
}

const RecipeOutlineSchema = z.object({ outline: outlineField })

/**
 * The outline of a workflow the editor holds: a saved one, or one whose steps
 * were changed by hand. It calls no model, so the same steps always read the
 * same.
 */
export function outlineRecipe(
  userId: string,
  workflow: { steps: unknown[]; edges?: unknown[] },
  opts: { signal?: AbortSignal } = {}
): Promise<Result<OutlineBlock[]>> {
  return fetchDittoAPI(`${base(userId)}/outline`, RecipeOutlineSchema, {
    method: "POST",
    body: { steps: workflow.steps, edges: workflow.edges ?? [] },
    signal: opts.signal,
  }).then((r) => (r.err ? { err: r.err } : { ok: r.ok.outline }))
}

/**
 * The last pass: check a draft against the request it was built from. The
 * reply is the workflow to show, either the same draft or one Ditto repaired.
 */
export function checkRecipe(
  userId: string,
  description: string,
  draft: RecipeSynthesis,
  opts: {
    clarifications?: SynthesisClarification[]
    signal?: AbortSignal
  } = {}
): Promise<Result<RecipeSynthesis>> {
  return fetchDittoAPI(`${base(userId)}/check`, RecipeSynthesisSchema, {
    method: "POST",
    body: {
      description,
      draft,
      clarifications: opts.clarifications?.length
        ? opts.clarifications
        : undefined,
    },
    signal: opts.signal,
  })
}

/** A question Ditto asked instead of drafting, and the person's answer. */
export interface SynthesisClarification {
  question: string
  answer: string
}

export function synthesizeRecipe(
  userId: string,
  description: string,
  // current: the workflow being edited; `description` is then a change to it.
  // clarifications: earlier questions with their answers.
  // skipCheck: return the draft as built; the caller runs checkRecipe next,
  // so each pass can be shown as it happens.
  // signal: drafting takes a while; the caller may give up on it.
  opts: {
    model?: string
    current?: unknown
    // plan: the plan `current` was assembled from. The change is then made to
    // the plan and the steps assembled again, so the workflow keeps its plan.
    // about: the sentence of the outline the change was made on.
    plan?: WorkflowPlan
    about?: string
    clarifications?: SynthesisClarification[]
    skipCheck?: boolean
    signal?: AbortSignal
  } = {}
): Promise<Result<RecipeSynthesis>> {
  return fetchDittoAPI(`${base(userId)}/synthesize`, RecipeSynthesisSchema, {
    method: "POST",
    body: {
      description,
      model: opts.model || undefined,
      current: opts.current,
      plan: opts.current ? opts.plan : undefined,
      about: opts.about || undefined,
      skipCheck: opts.skipCheck || undefined,
      clarifications: opts.clarifications?.length
        ? opts.clarifications
        : undefined,
    },
    signal: opts.signal,
  })
}

/**
 * Words to put into a workflow's plan as they are: what Ditto works out
 * (`reason`), or when a watch tells the person (`alertWhen`).
 */
export type PlanWords = { reason?: string; alertWhen?: string }

/**
 * Put typed words into a workflow's plan and get back the workflow assembled
 * from it. No model is involved, so it says exactly what was typed. Fails when
 * the plan no longer fits (the caller then asks for the change in words).
 */
export function replanRecipe(
  userId: string,
  plan: WorkflowPlan,
  words: PlanWords,
  opts: { signal?: AbortSignal } = {}
): Promise<Result<RecipeSynthesis>> {
  return fetchDittoAPI(`${base(userId)}/replan`, RecipeSynthesisSchema, {
    method: "POST",
    body: { plan, ...words },
    signal: opts.signal,
  })
}

/** A repeating schedule a chat implied: cron in `timezone` ("" = the viewer's). */
export const SuggestedScheduleSchema = z.object({
  runMode: z.literal("recurring"),
  cron: z.string().min(1),
  timezone: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  // How the chat put it, for people: "Mondays at 9:00".
  note: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
})
export type SuggestedSchedule = z.infer<typeof SuggestedScheduleSchema>

// "Save as workflow" on a chat turn (POST .../recipes/synthesize-from-thread):
// the same draft as synthesizeRecipe, compiled from what was actually done in
// the chat instead of from a description.
export const RecipeThreadSynthesisSchema = RecipeSynthesisSchema.extend({
  // The turns the draft was compiled from; passed through to create.
  source: z.object({
    sessionId: z.string(),
    pairIds: z
      .array(z.string())
      .nullish()
      .transform((v) => v ?? []),
  }),
  // Tools the draft calls that the chat never did: where the compiler went
  // beyond what the person saw happen.
  toolsNotInTrace: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  // When the chat said how often ("every Monday at 9"), the schedule it
  // implies, for the editor to prefill. Absent when the chat didn't say; the
  // editor never guesses one from the draft's name.
  suggestedSchedule: SuggestedScheduleSchema.nullish()
    .catch(undefined)
    .transform((v) => v ?? undefined),
})
export type RecipeThreadSynthesis = z.infer<typeof RecipeThreadSynthesisSchema>

export interface SynthesizeFromThreadRequest {
  sessionId: string
  // The exact turns to compile; omit to let the backend choose the span ending
  // at anchorPairId (or at the latest turn).
  pairIds?: string[]
  anchorPairId?: string
  // Extra instruction, e.g. "and email me the result".
  request?: string
  model?: string
  // Compile the whole chat rather than a span of turns ("Make a workflow from
  // this chat"). Works for chats without tool activity, imported ones
  // included: the backend then drafts from what was asked and answered.
  wholeChat?: boolean
  // Where the person started, for the backend's draft events. Analytics only.
  entry?: ChatWorkflowEntry
}

export function synthesizeRecipeFromThread(
  userId: string,
  req: SynthesizeFromThreadRequest,
  // Drafting takes a while; the caller may give up on it (Cancel, a timeout).
  signal?: AbortSignal
): Promise<Result<RecipeThreadSynthesis>> {
  return fetchDittoAPI(
    `${base(userId)}/synthesize-from-thread`,
    RecipeThreadSynthesisSchema,
    {
      method: "POST",
      body: {
        sessionId: req.sessionId,
        pairIds: req.pairIds?.length ? req.pairIds : undefined,
        anchorPairId: req.anchorPairId || undefined,
        request: req.request?.trim() || undefined,
        model: req.model || undefined,
        wholeChat: req.wholeChat || undefined,
        entry: req.entry || undefined,
      },
      signal,
    }
  )
}
