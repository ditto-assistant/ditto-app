import { z } from "zod"
import { brandedConnectorForKey } from "@/lib/brandedConnectors"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"
import { getErrorStatus } from "@/types/errors"

// Schemas mirror pkg/services/automations/types.go (camelCase JSON tags).

export const RunBudgetSchema = z.object({
  maxRuns: z.number().default(0),
  expiresAt: z.string().nullable().optional(),
  runsCompleted: z.number().default(0),
  runsRemaining: z.number().nullable().optional(),
})
export type RunBudget = z.infer<typeof RunBudgetSchema>

export const AutomationSchema = z.object({
  id: z.string(),
  userId: z.string(),
  // Workspace binding (artifact convention): "" = the creator's main workspace,
  // "app_<appID>_<uid>" = a dedicated/company workspace. The backend omits the
  // field when empty, hence the default.
  kgId: z.string().optional().default(""),
  name: z.string(),
  description: z.string().default(""),
  enabled: z.boolean(),
  // 'active' for a live automation, 'draft' for autosaved work, or
  // 'completed_by_limit' once a bounded schedule reaches its run cap or end time.
  status: z.enum(["draft", "active", "completed_by_limit"]).default("active"),
  triggerType: z.enum(["cron", "once", "event"]),
  cronExpr: z.string().default(""),
  timezone: z.string().default(""),
  runAt: z.string().nullable().optional(),
  nextRunAt: z.string().nullable().optional(),
  lastRunAt: z.string().nullable().optional(),
  lastRunStatus: z.string().default(""),
  // Health (backend automations.attention). `attention` says why the workflow
  // needs its owner: the system paused it ("paused_failures", "paused_budget",
  // or "paused_funds" / "paused_spend_limit" until the account can pay again)
  // or it is still scheduled but every fire is refused ("insufficient_balance").
  // "paused_creator_inactive": a colleague's, whose creator isn't active.
  // A plain string, not an enum: an older client must not reject a reason a
  // newer backend adds.
  attention: z.string().default(""),
  attentionDetail: z.string().default(""),
  failingSince: z.string().nullable().optional(),
  executionMode: z.enum(["agentic", "script", "recipe"]),
  goal: z.string().default(""),
  script: z.string().default(""),
  model: z.string().default(""),
  recipeId: z.string().default(""),
  allowedTools: z
    .array(z.string())
    .nullable()
    .transform((v) => v ?? []),
  autoApproveTools: z
    .array(z.string())
    .nullable()
    .transform((v) => v ?? []),
  maxCostMillicents: z.number().default(0),
  // Per-run limits.
  timeoutSeconds: z.number().default(180),
  maxToolCalls: z.number().default(64),
  maxTurns: z.number().default(8),
  // Lifetime budget / run-cap / failure controls + tracking.
  budgetMillicents: z.number().default(0),
  spentMillicents: z.number().default(0),
  maxRuns: z.number().default(0),
  runCount: z.number().default(0),
  runsCompleted: z.number().optional(),
  runsReserved: z.number().optional(),
  runsRemaining: z.number().nullable().optional(),
  runBudget: RunBudgetSchema.nullable().optional(),
  completionReason: z.string().optional(),
  completedAt: z.string().nullable().optional(),
  finalRunId: z.string().optional(),
  finalRecipeRunId: z.string().optional(),
  consecutiveFailures: z.number().default(0),
  disableOnFailureCount: z.number().default(0),
  // Validity window + overlap policy.
  startAt: z.string().nullable().optional(),
  expiresAt: z.string().nullable().optional(),
  concurrencyPolicy: z.enum(["skip", "allow"]).default("skip"),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Automation = z.infer<typeof AutomationSchema>

export const AutomationListResponseSchema = z.object({
  automations: z
    .array(AutomationSchema)
    .nullable()
    .transform((v) => v ?? []),
})

export const AutomationRunSchema = z.object({
  id: z.string(),
  automationId: z.string(),
  userId: z.string(),
  status: z.enum([
    "pending",
    "running",
    "completed",
    "failed",
    "awaiting_approval",
    "cancelled",
  ]),
  trigger: z.enum(["scheduled", "manual", "event"]),
  startedAt: z.string().nullable().optional(),
  finishedAt: z.string().nullable().optional(),
  output: z.string().default(""),
  errorMessage: z.string().default(""),
  errorCode: z.string().default(""),
  inputTokens: z.number().default(0),
  outputTokens: z.number().default(0),
  costMillicents: z.number().default(0),
  pendingActionsCount: z.number().default(0),
  // For a recipe-backed automation this run is a PURE TRIGGER that finishes in
  // ~25ms having only dispatched the real work; recipeRunId points at the run
  // that actually did something. Without following it, a workflow that is still
  // executing (or parked for approval) reads as "completed" instantly.
  recipeRunId: z.string().default(""),
  createdAt: z.string(),
})
export type AutomationRun = z.infer<typeof AutomationRunSchema>

export const AutomationRunsResponseSchema = z.object({
  runs: z
    .array(AutomationRunSchema)
    .nullable()
    .transform((v) => v ?? []),
})

export const RunEventSchema = z.object({
  id: z.string(),
  runId: z.string(),
  eventType: z.string(),
  payload: z.unknown().optional(),
  createdAt: z.string(),
})
export type RunEvent = z.infer<typeof RunEventSchema>

export const ProposedActionSchema = z.object({
  id: z.string(),
  runId: z.string(),
  automationId: z.string(),
  userId: z.string(),
  toolName: z.string(),
  args: z.unknown().optional(),
  summary: z.string().default(""),
  // Mirrors automation_proposed_actions.status. 'applying' is an Apply in
  // flight; 'failed' is an approved (or auto-applied) call the tool refused.
  // Omitting them failed validation for a whole run that contained one.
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
export type ProposedAction = z.infer<typeof ProposedActionSchema>

export const AutomationRunDetailSchema = z.object({
  run: AutomationRunSchema,
  events: z
    .array(RunEventSchema)
    .nullable()
    .transform((v) => v ?? []),
  actions: z
    .array(ProposedActionSchema)
    .nullable()
    .transform((v) => v ?? []),
})
export type AutomationRunDetail = z.infer<typeof AutomationRunDetailSchema>

// JSONSchema is a loose shape for one tool's JSON Schema parameter object
// ({ type, description, properties, required, … }) — enough to render a Code
// Mode call signature without depending on every JSON Schema field.
export interface JSONSchema {
  type?: string | string[]
  description?: string
  properties?: Record<string, JSONSchema>
  required?: string[]
  items?: JSONSchema
  enum?: unknown[]
}
export const JSONSchemaSchema: z.ZodType<JSONSchema> = z.lazy(() =>
  z
    .object({
      type: z.union([z.string(), z.array(z.string())]).optional(),
      description: z.string().optional(),
      properties: z.record(z.string(), JSONSchemaSchema).optional(),
      required: z.array(z.string()).optional(),
      items: JSONSchemaSchema.optional(),
      enum: z.array(z.unknown()).optional(),
    })
    .passthrough()
)

// AutomationTool is one entry in the available-tools catalog for a user
// (built-ins + their connected settings / Google / MCP tools). description +
// parameters (JSON Schema) document the tool's Code Mode call signature.
export const AutomationToolSchema = z.object({
  name: z.string(),
  label: z.string(),
  group: z.string(),
  description: z.string().optional(),
  parameters: JSONSchemaSchema.optional(),
  returns: z.string().optional(),
  // True for destructive/outbound/config tools (tooltier Gated) that park for
  // approval when run unattended. Read/additive tools run without asking, so
  // the UI only offers "auto-run" pre-authorization for the ones that need it.
  requiresApproval: z.boolean().optional(),
  // The connected app's name, for app tools (Composio's, Slack, a branded
  // connector's).
  toolkit: z.string().optional(),
  // The branded connector (lib/brandedConnectors.ts) an "mcp" tool's server
  // belongs to: list it as that app, not under MCP servers.
  connector: z.string().optional(),
})
export type AutomationTool = z.infer<typeof AutomationToolSchema>

/**
 * The one entry an allowed-tools list holds to mean "no tools at all". An
 * empty list means every tool. A run that finds this entry gets no tools,
 * whatever else is listed (the backend's automations.ToolsNone).
 */
export const NO_TOOLS = "none"

/**
 * The auto-run tools a run is allowed to use. The backend refuses to save an
 * auto-run tool that is missing from a list of allowed ones.
 */
export const autoRunWithin = (autoRun: string[], allowed: string[]) =>
  allowed.length === 0
    ? autoRun
    : allowed.includes(NO_TOOLS)
      ? []
      : autoRun.filter((name) => allowed.includes(name))

/**
 * The section a tool is listed under: a branded connector's tools under its
 * own app, everything else under its group.
 */
export function automationToolSection(tool: AutomationTool): {
  key: string
  /** The app's own name, when the section is one app. */
  appName?: string
  /** The group the section ranks with. */
  rankAs: string
} {
  if (tool.group === "mcp" && tool.connector)
    return {
      key: `connector:${tool.connector}`,
      appName:
        brandedConnectorForKey(tool.connector)?.name ||
        tool.toolkit ||
        tool.connector,
      rankAs: "app",
    }
  const group = tool.group || "other"
  return { key: group, rankAs: group }
}

// AutomationLimits are the backend guardrails surfaced so the UI can show the
// constraints (min cron interval, per-user cap, per-run ceilings) up front
// instead of the user discovering them via a 400. Single source of truth is the
// backend (automations.SystemLimits); these defaults only apply pre-fetch.
export const AutomationLimitsSchema = z.object({
  minCronIntervalSeconds: z.number().default(600),
  maxAutomationsPerUser: z.number().default(10000),
  maxTimeoutSeconds: z.number().default(1800),
  maxToolCalls: z.number().default(200),
  maxTurns: z.number().default(30),
})
export type AutomationLimits = z.infer<typeof AutomationLimitsSchema>

export const AutomationToolsResponseSchema = z.object({
  tools: z
    .array(AutomationToolSchema)
    .nullable()
    .transform((v) => v ?? []),
  // The executor's fallback model. An agentic run with no model chosen runs on
  // Auto ("ditto/auto"), not on this; this is only what a run falls back to
  // when Auto cannot serve any of its models. The UI does not show it.
  defaultModel: z.string().default(""),
  limits: AutomationLimitsSchema.default(() =>
    AutomationLimitsSchema.parse({})
  ),
})

// WriteSpec is the create/update body (mirrors automations.WriteSpec).
export interface AutomationWriteSpec {
  name: string
  description?: string
  // Workspace binding, CREATE-ONLY ("" = the main workspace). The backend gates
  // a non-main kgId on write access and ignores the field on PATCH — an
  // automation can never be moved to another workspace after creation.
  kgId?: string
  // Nullable: the backend serializes the *bool as null when unset.
  enabled?: boolean | null
  // 'draft' autosaves partial work with relaxed validation; omit (or 'active')
  // to create/submit a live automation.
  status?: "draft" | "active"
  triggerType: "cron" | "once" | "event"
  cronExpr?: string
  timezone?: string
  runAt?: string | null
  executionMode: "agentic" | "script" | "recipe"
  goal?: string
  script?: string
  model?: string
  recipeId?: string
  allowedTools?: string[]
  autoApproveTools?: string[]
  maxCostMillicents?: number
  // Per-run limits (0 = system default).
  timeoutSeconds?: number
  maxToolCalls?: number
  maxTurns?: number
  // Lifetime budget / run-cap / failure controls (0 = unlimited / disabled).
  budgetMillicents?: number
  maxRuns?: number
  disableOnFailureCount?: number
  // Optional structured or plain-language run budget. Pass null or clear: true
  // on update to return the workflow to unlimited.
  runBudget?: {
    maxRuns?: number
    expiresAt?: string | null
    clear?: boolean
  } | null
  clearRunBudget?: boolean
  scheduleText?: string
  limitText?: string
  // Validity window + overlap policy.
  startAt?: string | null
  expiresAt?: string | null
  concurrencyPolicy?: "skip" | "allow"
  // Stable key stamped on Apply so a repeat create (e.g. clicking Apply twice, or
  // after a chat reload) is a server-side no-op returning the already-created
  // automation instead of a duplicate.
  idempotencyKey?: string
}

const userBase = (userId: string) =>
  `/api/v2/users/${encodeURIComponent(userId)}`
const base = (userId: string) => `${userBase(userId)}/automations`

// listAutomations lists one workspace's automations. Without `kg` it returns
// only the caller's Main-workspace rows. With a non-main `kg` it returns THAT
// workspace's automations across all creators (read-gated server-side).
export function listAutomations(
  userId: string,
  kg?: string
): Promise<Result<z.infer<typeof AutomationListResponseSchema>>> {
  const suffix = kg && kg !== "main" ? `?kg=${encodeURIComponent(kg)}` : ""
  return fetchDittoAPI(`${base(userId)}${suffix}`, AutomationListResponseSchema)
}

export function getAutomation(
  userId: string,
  id: string
): Promise<Result<Automation>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(id)}`,
    AutomationSchema
  )
}

export function createAutomation(
  userId: string,
  spec: AutomationWriteSpec
): Promise<Result<Automation>> {
  return fetchDittoAPI(base(userId), AutomationSchema, {
    method: "POST",
    body: spec,
  })
}

// Self-heal lookup: fetch the automation created under an idempotency key, or
// null when none exists yet (HTTP 404). Lets an approval card that would render
// a fresh Apply button on chat reload discover it was already applied.
export async function getAutomationByKey(
  userId: string,
  key: string
): Promise<Automation | null> {
  const res = await fetchDittoAPI(
    `${userBase(userId)}/automation-by-key/${encodeURIComponent(key)}`,
    AutomationSchema
  )
  if (res.err) {
    if (getErrorStatus(res.err) === 404) return null
    throw res.err
  }
  return res.ok
}

export function updateAutomation(
  userId: string,
  id: string,
  spec: AutomationWriteSpec
): Promise<Result<Automation>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(id)}`,
    AutomationSchema,
    {
      method: "PATCH",
      body: spec,
    }
  )
}

export function deleteAutomation(
  userId: string,
  id: string
): Promise<Result<{ deleted: boolean }>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(id)}`,
    z.object({ deleted: z.boolean() }),
    { method: "DELETE" }
  )
}

export function pauseAutomation(
  userId: string,
  id: string
): Promise<Result<Automation>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(id)}/pause`,
    AutomationSchema,
    {
      method: "POST",
    }
  )
}

export function resumeAutomation(
  userId: string,
  id: string
): Promise<Result<Automation>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(id)}/resume`,
    AutomationSchema,
    {
      method: "POST",
    }
  )
}

export function runAutomationNow(
  userId: string,
  id: string
): Promise<Result<AutomationRun>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(id)}/run-now`,
    AutomationRunSchema,
    { method: "POST" }
  )
}

export function listAutomationRuns(
  userId: string,
  id: string
): Promise<Result<z.infer<typeof AutomationRunsResponseSchema>>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(id)}/runs`,
    AutomationRunsResponseSchema
  )
}

export function getAutomationRun(
  userId: string,
  runId: string
): Promise<Result<AutomationRunDetail>> {
  return fetchDittoAPI(
    `${userBase(userId)}/automation-runs/${encodeURIComponent(runId)}`,
    AutomationRunDetailSchema
  )
}

export function applyAutomationAction(
  userId: string,
  actionId: string,
  opts?: { passkeyProof?: string }
): Promise<Result<ProposedAction>> {
  return fetchDittoAPI(
    `${userBase(userId)}/automation-actions/${encodeURIComponent(actionId)}/apply`,
    ProposedActionSchema,
    {
      method: "POST",
      ...(opts?.passkeyProof
        ? { body: { passkeyProof: opts.passkeyProof } }
        : {}),
    }
  )
}

export function rejectAutomationAction(
  userId: string,
  actionId: string
): Promise<Result<ProposedAction>> {
  return fetchDittoAPI(
    `${userBase(userId)}/automation-actions/${encodeURIComponent(actionId)}/reject`,
    ProposedActionSchema,
    { method: "POST" }
  )
}

export function listAutomationTools(
  userId: string
): Promise<Result<AutomationToolsResponse>> {
  return fetchDittoAPI(
    `${userBase(userId)}/automation-tools`,
    AutomationToolsResponseSchema
  )
}
export type AutomationToolsResponse = z.infer<
  typeof AutomationToolsResponseSchema
>

// Code Mode script validation (POST .../code-mode/validate).
export const CodeModeIssueSchema = z.object({
  severity: z.enum(["error", "warning"]),
  message: z.string(),
  line: z.number().optional(),
  column: z.number().optional(),
})
export type CodeModeIssue = z.infer<typeof CodeModeIssueSchema>

export const CodeModeValidationSchema = z.object({
  valid: z.boolean(),
  issues: z
    .array(CodeModeIssueSchema)
    .nullable()
    .transform((v) => v ?? []),
})
export type CodeModeValidation = z.infer<typeof CodeModeValidationSchema>

export function validateCodeModeScript(
  userId: string,
  script: string
): Promise<Result<CodeModeValidation>> {
  return fetchDittoAPI(
    `${userBase(userId)}/code-mode/validate`,
    CodeModeValidationSchema,
    { method: "POST", body: { script } }
  )
}

// Code Mode synthesis (POST .../code-mode/synthesize): compile a plain-language
// description into a validated Code Mode script using the user's tool catalog.
export const CodeModeSynthesisSchema = z.object({
  script: z.string().default(""),
  issues: z
    .array(CodeModeIssueSchema)
    .nullable()
    .transform((v) => v ?? []),
  model: z.string().default(""),
  attempts: z.number().default(0),
  ok: z.boolean().default(false),
})
export type CodeModeSynthesis = z.infer<typeof CodeModeSynthesisSchema>

export function synthesizeCodeModeScript(
  userId: string,
  description: string,
  model?: string
): Promise<Result<CodeModeSynthesis>> {
  return fetchDittoAPI(
    `${userBase(userId)}/code-mode/synthesize`,
    CodeModeSynthesisSchema,
    { method: "POST", body: { description, model: model || undefined } }
  )
}

// Automation synthesis (POST .../automations/synthesize): compile a
// plain-language description into a full automation draft — trigger schedule,
// execution mode, and a goal or validated Code Mode script — for the form to
// seed itself with before create.
export const AutomationDraftSchema = z.object({
  name: z.string().default(""),
  description: z.string().default(""),
  triggerType: z.enum(["cron", "once", "event"]).default("cron"),
  cronExpr: z.string().default(""),
  timezone: z.string().default("UTC"),
  runAt: z.string().default(""),
  executionMode: z.enum(["agentic", "script"]).default("agentic"),
  goal: z.string().default(""),
  script: z.string().default(""),
  allowedTools: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
})
export type AutomationDraft = z.infer<typeof AutomationDraftSchema>

export const AutomationSynthesisSchema = z.object({
  draft: AutomationDraftSchema,
  issues: z
    .array(CodeModeIssueSchema)
    .nullable()
    .transform((v) => v ?? []),
  model: z.string().default(""),
  attempts: z.number().default(0),
  ok: z.boolean().default(false),
})
export type AutomationSynthesis = z.infer<typeof AutomationSynthesisSchema>

export function synthesizeAutomation(
  userId: string,
  description: string,
  model?: string
): Promise<Result<AutomationSynthesis>> {
  return fetchDittoAPI(
    `${userBase(userId)}/automations/synthesize`,
    AutomationSynthesisSchema,
    { method: "POST", body: { description, model: model || undefined } }
  )
}

// Code Mode inline completion (POST .../code-mode/complete): predict the code
// being typed at the editor's cursor for ghost-text tab completion. Best-effort
// and latency-sensitive — callers pass an AbortSignal and treat every error
// (including 429) as "no suggestion".
export const CodeModeCompletionSchema = z.object({
  completion: z.string().default(""),
  model: z.string().default(""),
})
export type CodeModeCompletion = z.infer<typeof CodeModeCompletionSchema>

export function completeCodeModeScript(
  userId: string,
  body: { prefix: string; suffix: string; context?: string },
  signal?: AbortSignal
): Promise<Result<CodeModeCompletion>> {
  return fetchDittoAPI(
    `${userBase(userId)}/code-mode/complete`,
    CodeModeCompletionSchema,
    { method: "POST", body, signal }
  )
}

// --- Workflow Event / Webhook Triggers (DITTO-714) ---

export const EventTriggerContractSchema = z.object({
  method: z.string(),
  url: z.string(),
  contentType: z.string(),
  algorithm: z.string(),
  signatureFormat: z.string(),
  signedPayload: z.string(),
  headers: z.record(z.string(), z.string()),
  events: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
})
export type EventTriggerContract = z.infer<typeof EventTriggerContractSchema>

export const AutomationEventTriggerSchema = z.object({
  id: z.string(),
  kind: z.enum(["webhook", "github"]),
  secretName: z.string(),
  repository: z.string().optional().default(""),
  authorId: z.number().optional().default(0),
  actions: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  path: z.string(),
  url: z.string(),
  createdAt: z.string().optional().default(""),
  contract: EventTriggerContractSchema,
  // Returned ONCE only on create when generateSecret: true. Never persisted or returned by list.
  signingSecret: z.string().optional(),
})
export type AutomationEventTrigger = z.infer<
  typeof AutomationEventTriggerSchema
>

export const AutomationEventTriggersResponseSchema = z.object({
  triggers: z
    .array(AutomationEventTriggerSchema)
    .nullable()
    .transform((v) => v ?? []),
})

export const EventTriggerDeliverySchema = z.object({
  deliveryDigest: z.string(),
  outcome: z.enum(["admitted", "skipped_overlap", "unknown"]).or(z.string()),
  runId: z.string().optional().default(""),
  runStatus: z.string().optional().default(""),
  recipeRunId: z.string().optional().default(""),
  errorCode: z.string().optional().default(""),
  receivedAt: z.string(),
})
export type EventTriggerDelivery = z.infer<typeof EventTriggerDeliverySchema>

export const EventTriggerDeliveriesResponseSchema = z.object({
  triggerId: z.string(),
  deliveries: z
    .array(EventTriggerDeliverySchema)
    .nullable()
    .transform((v) => v ?? []),
})

export const TestEventTriggerResponseSchema = z.object({
  accepted: z.boolean(),
  triggerId: z.string(),
  deliveryId: z.string(),
  outcome: z.string(),
  runId: z.string().optional().default(""),
})
export type TestEventTriggerResponse = z.infer<
  typeof TestEventTriggerResponseSchema
>

export interface CreateAutomationEventTriggerRequest {
  kind: "webhook" | "github"
  secretName?: string
  generateSecret?: boolean
  passphrase?: string
  repository?: string
  authorId?: number
  actions?: string[]
}

export function listAutomationEventTriggers(
  userId: string,
  automationId: string
): Promise<Result<z.infer<typeof AutomationEventTriggersResponseSchema>>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(automationId)}/event-triggers`,
    AutomationEventTriggersResponseSchema
  )
}

export function createAutomationEventTrigger(
  userId: string,
  automationId: string,
  body: CreateAutomationEventTriggerRequest
): Promise<Result<AutomationEventTrigger>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(automationId)}/event-triggers`,
    AutomationEventTriggerSchema,
    { method: "POST", body }
  )
}

export function deleteAutomationEventTrigger(
  userId: string,
  automationId: string,
  triggerId: string
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(automationId)}/event-triggers/${encodeURIComponent(triggerId)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

export function listAutomationEventDeliveries(
  userId: string,
  automationId: string,
  triggerId: string,
  limit = 20
): Promise<Result<z.infer<typeof EventTriggerDeliveriesResponseSchema>>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(automationId)}/event-triggers/${encodeURIComponent(triggerId)}/deliveries?limit=${limit}`,
    EventTriggerDeliveriesResponseSchema
  )
}

export function testAutomationEventTrigger(
  userId: string,
  automationId: string,
  triggerId: string,
  payload?: Record<string, unknown>
): Promise<Result<TestEventTriggerResponse>> {
  return fetchDittoAPI(
    `${base(userId)}/${encodeURIComponent(automationId)}/event-triggers/${encodeURIComponent(triggerId)}/test`,
    TestEventTriggerResponseSchema,
    {
      method: "POST",
      body: payload ? { payload } : {},
    }
  )
}
