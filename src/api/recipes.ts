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

export const RecipeStepSchema = z.object({
  id: z.string(),
  recipeId: z.string(),
  position: z.number(),
  name: z.string(),
  kind: z.enum(["agentic", "script"]),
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
})
export type Recipe = z.infer<typeof RecipeSchema>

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

export const RecipeRunSchema = z.object({
  id: z.string(),
  recipeId: z.string(),
  userId: z.string(),
  kgId: z.string().default(""),
  status: z.enum([
    "pending",
    "running",
    "awaiting_approval",
    "completed",
    "failed",
    "cancelled",
  ]),
  trigger: z.enum(["manual", "scheduled", "chat"]),
  context: z.unknown().optional(),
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
  name: string
  kind: "agentic" | "script"
  goal?: string
  script?: string
  model?: string
  allowedTools?: string[]
  autoApproveTools?: string[]
  // JSON object mapping {localName: priorStepOutputKey}. Sent as raw JSON.
  inputMapping?: unknown
  outputKey?: string
  outputSchema?: unknown
  condition?: StepCondition | null
  onError?: "stop" | "continue"
  timeoutSeconds?: number
  maxToolCalls?: number
  maxTurns?: number
  budgetMillicents?: number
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
  context?: unknown
): Promise<Result<RecipeRun>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(id)}/run-now?kg=${encodeURIComponent(kgId)}`,
    RecipeRunSchema,
    { method: "POST", body: context ? { context } : {} }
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

export function applyRecipeAction(
  userId: string,
  actionId: string
): Promise<Result<RecipeProposedAction>> {
  return fetchDittoAPI(
    `${userBase(userId)}/recipe-actions/${encodeURIComponent(actionId)}/apply`,
    RecipeProposedActionSchema,
    { method: "POST" }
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
export const RecipeStepDraftSchema = z.object({
  name: z.string().default(""),
  kind: z.enum(["agentic", "script"]).default("agentic"),
  goal: z.string().default(""),
  script: z.string().default(""),
  outputKey: z.string().default(""),
  allowedTools: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  onError: z.enum(["stop", "continue"]).default("stop"),
  inputMapping: z.record(z.string(), z.string()).nullable().optional(),
  condition: StepConditionSchema.nullish().transform((v) => v ?? null),
})
export type RecipeStepDraft = z.infer<typeof RecipeStepDraftSchema>

export const RecipeSynthesisSchema = z.object({
  name: z.string().default(""),
  description: z.string().default(""),
  steps: z
    .array(RecipeStepDraftSchema)
    .nullable()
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
})
export type RecipeSynthesis = z.infer<typeof RecipeSynthesisSchema>

export function synthesizeRecipe(
  userId: string,
  description: string,
  model?: string
): Promise<Result<RecipeSynthesis>> {
  return fetchDittoAPI(`${base(userId)}/synthesize`, RecipeSynthesisSchema, {
    method: "POST",
    body: { description, model: model || undefined },
  })
}
