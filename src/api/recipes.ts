import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"
import { getErrorStatus } from "@/types/errors"
import {
  type AutomationToolsResponse,
  AutomationToolsResponseSchema,
} from "@/api/automations"

/** Scheduled/settings recipe runs are intentionally Personal Main only. */
export const PERSONAL_MAIN_RECIPE_KG_ID = ""

// Schemas mirror pkg/services/recipes/types.go (camelCase JSON tags). Recipes
// are ordered multi-step flows; each step is agentic (an LLM goal) or script
// (Code Mode), with each step's output threaded into later steps.

// Per-step "Run only if" gate: the runner compares a prior step's output (by
// output key; dotted paths reach into JSON objects) before running the step.
// When not met, `otherwise` decides: skip just the step, or stop the run
// gracefully.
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
  otherwise: z.enum(["skip", "stop"]).default("skip"),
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
] as const
export type NodeKind = (typeof NODE_KINDS)[number]

// Kind-specific config on a control node (recipe_steps.control). Only the fields
// relevant to the node's kind are set.
export const NodeControlSchema = z.object({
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

export const InputParamSchema = z.object({
  name: z.string(),
  type: z.enum(INPUT_TYPES).default("string"),
  required: z.boolean().default(false),
  default: z.unknown().optional(),
  description: z.string().default(""),
})
export type InputParam = z.infer<typeof InputParamSchema>

export const RecipeSchema = z.object({
  id: z.string(),
  userId: z.string(),
  name: z.string(),
  description: z.string().default(""),
  enabled: z.boolean(),
  // 'active' for a live recipe, 'draft' for autosaved in-progress work.
  status: z.enum(["draft", "active"]).default("active"),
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
  pendingActionsCount: z
    .number()
    .nullish()
    .transform((v) => v ?? 0),
  // Authoring problems the backend found by reading the workflow — each one
  // fails at run time with certainty. Detail view only; absent on older backends.
  issues: z
    .array(
      z.object({
        // A plain string: an older client must not reject a kind a newer
        // backend adds. "script_gated_tool" is the one this client can fix.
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
    )
    .nullish()
    .transform((v) => v ?? []),
})
export type Recipe = z.infer<typeof RecipeSchema>
export type RecipeIssue = Recipe["issues"][number]

export const RecipeListResponseSchema = z.object({
  recipes: z
    .array(RecipeSchema)
    .nullable()
    .transform((v) => v ?? []),
})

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
    "completed",
    "failed",
    "skipped",
  ]),
  input: z.unknown().optional(),
  output: z.unknown().optional(),
  inputTokens: z.number().default(0),
  outputTokens: z.number().default(0),
  costMillicents: z.number().default(0),
  toolCalls: z.number().default(0),
  // iteration distinguishes loop-body passes (0 for a once-run node); edgeTaken
  // is the id of the edge the executor followed out of this node (path highlight).
  iteration: z.number().default(0),
  edgeTaken: z.string().default(""),
  errorMessage: z.string().default(""),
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
    "completed",
    "failed",
    "cancelled",
  ]),
  trigger: z.enum(["manual", "scheduled", "chat"]),
  context: z.unknown().optional(),
  frontier: z.unknown().optional(),
  parentRunId: z.string().default(""),
  currentStep: z.number().default(0),
  startedAt: z.string().nullable().optional(),
  finishedAt: z.string().nullable().optional(),
  inputTokens: z.number().default(0),
  outputTokens: z.number().default(0),
  costMillicents: z.number().default(0),
  errorMessage: z.string().default(""),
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
  // server turns it into the step's output schema.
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

export interface RecipeWriteSpec {
  name: string
  description?: string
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
  // Stable key stamped on Apply so a repeat create (e.g. clicking Apply twice, or
  // after a chat reload) is a server-side no-op returning the already-created
  // recipe instead of a duplicate.
  idempotencyKey?: string
}

const userBase = (userId: string) =>
  `/api/v2/users/${encodeURIComponent(userId)}`
const base = (userId: string) => `${userBase(userId)}/recipes`

export function listRecipes(
  userId: string
): Promise<Result<z.infer<typeof RecipeListResponseSchema>>> {
  return fetchDittoAPI(base(userId), RecipeListResponseSchema)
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
  status: z.enum(["applied", "dismissed"]),
  recipeId: z.string().optional(),
  automationId: z.string().optional(),
})
export type ChatCardStatus = z.infer<typeof ChatCardStatusSchema>

export function setChatCardStatus(
  userId: string,
  toolCallId: string,
  body: ChatCardStatus
): Promise<Result<ChatCardStatus>> {
  return fetchDittoAPI(
    `${userBase(userId)}/chat-cards/${encodeURIComponent(toolCallId)}/status`,
    ChatCardStatusSchema,
    { method: "POST", body }
  )
}

export function createRecipe(
  userId: string,
  spec: RecipeWriteSpec
): Promise<Result<Recipe>> {
  return fetchDittoAPI(base(userId), RecipeSchema, {
    method: "POST",
    body: spec,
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

export function runRecipeNow(
  userId: string,
  id: string,
  kgId: string,
  inputs?: unknown
): Promise<Result<RecipeRun>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(id)}/run-now?kg=${encodeURIComponent(kgId)}`,
    RecipeRunSchema,
    { method: "POST", body: inputs ? { inputs } : {} }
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
export function applyRecipeAction(
  userId: string,
  actionId: string,
  opts: { always?: boolean } = {}
): Promise<Result<RecipeProposedAction>> {
  return fetchDittoAPI(
    `${userBase(userId)}/recipe-actions/${encodeURIComponent(actionId)}/apply`,
    RecipeProposedActionSchema,
    {
      method: "POST",
      body: { always: opts.always ?? false },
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
  kind: z.enum(["agentic", "script", "router", "fanout"]).default("agentic"),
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
})
export type WorkflowBrief = z.infer<typeof WorkflowBriefSchema>

export function briefRecipe(
  userId: string,
  description: string,
  opts: { clarifications?: SynthesisClarification[] } = {}
): Promise<Result<WorkflowBrief>> {
  return fetchDittoAPI(`${base(userId)}/brief`, WorkflowBriefSchema, {
    method: "POST",
    body: {
      description,
      clarifications: opts.clarifications?.length
        ? opts.clarifications
        : undefined,
    },
  })
}

/**
 * The last pass: check a draft against the request it was built from. The
 * reply is the workflow to show, either the same draft or one Ditto repaired.
 */
export function checkRecipe(
  userId: string,
  description: string,
  draft: RecipeSynthesis,
  opts: { clarifications?: SynthesisClarification[] } = {}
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
  opts: {
    model?: string
    current?: unknown
    clarifications?: SynthesisClarification[]
    skipCheck?: boolean
  } = {}
): Promise<Result<RecipeSynthesis>> {
  return fetchDittoAPI(`${base(userId)}/synthesize`, RecipeSynthesisSchema, {
    method: "POST",
    body: {
      description,
      model: opts.model || undefined,
      current: opts.current,
      skipCheck: opts.skipCheck || undefined,
      clarifications: opts.clarifications?.length
        ? opts.clarifications
        : undefined,
    },
  })
}
