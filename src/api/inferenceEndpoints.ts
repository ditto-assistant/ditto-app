import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// --- Schemas ---

export const InferenceGranularitySchema = z.enum(["final", "tool", "full"])
export const InferenceSpendPeriodSchema = z.enum([
  "daily",
  "weekly",
  "monthly",
  "yearly",
  "never",
])

/** ditto = Ditto credits; byok = the caller's keys; both = keys first, Ditto fallback. */
export const InferenceBillingModeSchema = z.enum(["ditto", "byok", "both"])
export type InferenceBillingMode = z.infer<typeof InferenceBillingModeSchema>
/** Provider ranking: cheapest, fastest observed, or a blend (backend#2437). */
export const InferenceRoutingModeSchema = z.enum(["cheap", "fast", "balanced"])
export type InferenceRoutingMode = z.infer<typeof InferenceRoutingModeSchema>
/** Who may mint/use keys and edit an org-owned endpoint (backend#2442). */
export const InferenceAccessPolicySchema = z.object({
  mintKeys: z.string().default("members"),
  useKeys: z.string().default("members"),
  manage: z.string().default("managers"),
})
export type InferenceAccessPolicy = z.infer<typeof InferenceAccessPolicySchema>

/** Endpoint liveness (FUNNEL-CONTRACT §2). Older backends omit it. */
export const InferenceEndpointStatusSchema = z.enum(["active", "pending_plan"])
export type InferenceEndpointStatus = z.infer<
  typeof InferenceEndpointStatusSchema
>

/** Backend-controlled "please pay" copy attached to a non-active endpoint. */
export const InferenceEndpointActivationSchema = z.object({
  state: z.string().default("pending_plan"),
  reason: z.string().default("plan_required"),
  requiredTier: z.number().int().default(3),
  requiredTierName: z.string().default(""),
  priceHint: z.string().default(""),
  message: z.string().default(""),
  url: z.string().default(""),
})
export type InferenceEndpointActivation = z.infer<
  typeof InferenceEndpointActivationSchema
>

/** One rung of a model's failover ladder. */
export const InferenceFailoverStepSchema = z.object({
  /** The model to continue on. */
  model: z.string(),
  /** Pin the upstream ("gm", "openrouter", a registry slug). */
  provider: z.string().optional(),
  /** Pin one stored BYOK key. */
  keyId: z.string().optional(),
  /** Pin the leg: your own keys, or Ditto credits. */
  billing: z.enum(["byok", "ditto"]).optional(),
})
export type InferenceFailoverStep = z.infer<typeof InferenceFailoverStepSchema>

/**
 * When a session that failed over returns to its primary. Switching empties
 * the prompt cache, so the default is to stay put.
 *
 * - session: stay for the rest of the session
 * - cache-window: go back only while the abandoned cache is still inside its
 *   provider's TTL, the one moment when returning is free
 * - boundary: go back at the next cold point (a new session, or after a
 *   compaction) when both sides are cold anyway
 * - always: re-evaluate every turn (each switch is a cache miss)
 */
export const InferenceFailoverReturnSchema = z.enum([
  "session",
  "cache-window",
  "boundary",
  "always",
])
export type InferenceFailoverReturn = z.infer<
  typeof InferenceFailoverReturnSchema
>

/** The health monitor's standing verdict on one provider/model. */
export const InferenceProviderStatusSchema = z.object({
  provider: z.string(),
  model: z.string(),
  state: z.enum(["healthy", "degraded", "down"]),
  reason: z.string().default(""),
  since: z.string().default(""),
  windowCalls: z.number().int().default(0),
  windowErrors: z.number().int().default(0),
  windowTimeouts: z.number().int().default(0),
  p95TtftMs: z.number().int().default(0),
  baselineP95TtftMs: z.number().int().default(0),
})
export type InferenceProviderStatus = z.infer<
  typeof InferenceProviderStatusSchema
>

/** One active check of an upstream. */
export const InferenceProbeStatusSchema = z.object({
  provider: z.string(),
  model: z.string().default(""),
  ok: z.boolean(),
  httpStatus: z.number().int().default(0),
  latencyMs: z.number().int().default(0),
  error: z.string().default(""),
  probedAt: z.string().default(""),
})
export type InferenceProbeStatus = z.infer<typeof InferenceProbeStatusSchema>

/**
 * GET /inference/endpoints/{id}/status — the health of what the endpoint
 * routes to. Named "health" rather than "status" because status already
 * means the endpoint's own liveness (active | pending_plan).
 */
export const InferenceEndpointHealthSchema = z.object({
  checkedAt: z.string().default(""),
  model: z.string().default(""),
  failoverReturn: z.string().default("session"),
  degraded: z.boolean().default(false),
  providers: z.array(InferenceProviderStatusSchema).default([]),
  probes: z.array(InferenceProbeStatusSchema).default([]),
})
export type InferenceEndpointHealth = z.infer<
  typeof InferenceEndpointHealthSchema
>

/** A status-webhook subscription. The secret is returned once, on create. */
export const InferenceWebhookSchema = z.object({
  id: z.string(),
  url: z.string(),
  events: z.array(z.string()).default([]),
  enabled: z.boolean().default(true),
  description: z.string().default(""),
  lastError: z.string().default(""),
  consecutiveFailures: z.number().int().default(0),
  lastDeliveredAt: z.string().optional(),
  lastFailedAt: z.string().optional(),
  createdAt: z.string().default(""),
  secret: z.string().optional(),
})
export type InferenceWebhook = z.infer<typeof InferenceWebhookSchema>

export const InferenceWebhookListSchema = z.object({
  webhooks: z.array(InferenceWebhookSchema).default([]),
})

/** Every event an endpoint can subscribe to. */
export const INFERENCE_WEBHOOK_EVENTS = [
  "endpoint.degraded",
  "endpoint.failover",
  "endpoint.recovered",
  "key.invalid",
  "probe.failed",
] as const

export const InferenceEndpointSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  model: z.string(),
  kgId: z.string().default(""),
  /** Account that owns the endpoint; members of a Ditto see each other's. */
  ownerUid: z.string().default(""),
  systemPrompt: z.string().default(""),
  streamGranularity: InferenceGranularitySchema.default("tool"),
  spendPeriod: InferenceSpendPeriodSchema.default("monthly"),
  spendLimitTokens: z.number().int().nullable().default(null),
  spentTokens: z.number().int().default(0),
  tools: z.array(z.string()).default([]),
  aliases: z.record(z.string(), z.string()).default({}),
  modelRoutes: z.record(z.string(), z.string()).default({}),
  modelMode: z.enum(["default", "passthrough"]).default("default"),
  billingMode: InferenceBillingModeSchema.default("ditto"),
  routingMode: InferenceRoutingModeSchema.default("cheap"),
  // Organization facet/ownership (backend#2419, #2442). "" = personal.
  companyId: z.string().nullable().default(""),
  createdByUid: z.string().default(""),
  accessPolicy: InferenceAccessPolicySchema.optional().nullable(),
  kindRoutes: z.record(z.string(), z.string()).default({}),
  /**
   * Cross-model failover ladder, keyed by the model the harness asks for.
   * A step may name a DIFFERENT model on purpose: resuming an abandoned
   * session on the same expensive model elsewhere starts from a cold prompt
   * cache and costs a fortune.
   */
  failoverPolicy: z
    .record(z.string(), z.array(InferenceFailoverStepSchema))
    .default({}),
  /** When a session that moved goes back to its primary model. */
  failoverReturn: InferenceFailoverReturnSchema.default("session"),
  contextCompaction: z
    .enum(["off", "light", "balanced", "aggressive"])
    .default("balanced"),
  providerOptions: z.record(z.string(), z.unknown()).default({}),
  memoryDepth: z.number().int(),
  maxToolRounds: z.number().int().default(8),
  recallEnabled: z.boolean(),
  recordEnabled: z.boolean(),
  recordTrace: z.boolean().default(false),
  recordAttachments: z.boolean().default(true),
  // Days a recorded trace is kept before the retention sweep deletes it; 0 =
  // permanent (company-owned and Legend endpoints only). See backend
  // inference/trace_retention.go.
  traceRetentionDays: z.number().int().default(0),
  toolCompression: z.boolean().default(false),
  precompactAtTokens: z.number().default(0),
  resultCompression: z.enum(["off", "conservative", "grouped"]).default("off"),
  status: InferenceEndpointStatusSchema.default("active"),
  activation: InferenceEndpointActivationSchema.optional().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
})

export function isInferenceEndpointActive(endpoint: {
  status?: InferenceEndpointStatus | null
}): boolean {
  return (endpoint.status ?? "active") === "active"
}

/**
 * Where API-key inference traffic goes when the endpoint list has not loaded
 * yet: the DNS-only router host, which bypasses Cloudflare's 125s proxy read
 * timeout. The server's `baseUrl` always wins once it arrives — production
 * advertises `https://router.heyditto.ai/v1`, a `pr-N` preview its own
 * `pr-N-api` host. `inference.heyditto.ai` stays served as a compatibility
 * alias; `api.heyditto.ai` is the app API and MCP, never the inference host.
 */
export const INFERENCE_BASE_URL_FALLBACK = "https://router.heyditto.ai/v1"

export const InferenceEndpointsResponseSchema = z.object({
  baseUrl: z.string(),
  endpoints: z.array(InferenceEndpointSchema),
  // -1 = unlimited
  limit: z.number().int().default(-1),
  used: z.number().int().default(0),
})

export const InferenceAPIKeySchema = z.object({
  id: z.string(),
  endpointId: z.string(),
  name: z.string().default(""),
  keyHint: z.string().default(""),
  key: z.string().optional(),
  spendPeriod: InferenceSpendPeriodSchema.default("never"),
  spendLimitTokens: z.number().int().nullable().default(null),
  spentTokens: z.number().int().default(0),
  createdAt: z.coerce.date(),
  expiresAt: z.coerce.date().nullable().default(null),
  lastUsedAt: z.coerce.date().nullable().default(null),
  revokedAt: z.coerce.date().nullable().default(null),
})

export const InferenceAPIKeysResponseSchema = z.object({
  keys: z.array(InferenceAPIKeySchema).default([]),
})

export const InferenceToolSchema = z.object({
  name: z.string().optional().default(""),
  title: z.string().optional().default(""),
  description: z.string().optional().default(""),
  kind: z.string().optional().default(""),
  group: z.string().optional().default(""),
})

export const InferenceToolsResponseSchema = z
  .object({ tools: z.array(InferenceToolSchema).default([]) })
  .transform((r) => ({
    tools: r.tools.filter((t) => t.name.trim().length > 0),
  }))

export const InferenceSessionSchema = z.object({
  id: z.string(),
  endpointId: z.string(),
  sessionKey: z.string(),
  systemPromptHash: z.string().default(""),
  artifactId: z.string().optional(),
  // The chat thread this session is mirrored into: the endpoint's main thread
  // for fingerprinted sessions, a dedicated nested thread for coding-agent
  // sessions (Claude Code, Codex, or an explicit X-Ditto-Session-Id).
  threadId: z.string().default(""),
  // Harness detected on the wire ("claude-code", "codex", …) or "".
  harness: z.string().default(""),
  // The endpoint key that most recently drove this session, when known.
  keyId: z.string().optional(),
  model: z.string().default(""),
  traceBytes: z.number().default(0),
  turnCount: z.number().int().default(0),
  firstSeenAt: z.coerce.date(),
  lastSeenAt: z.coerce.date(),
})

export const InferenceSessionsResponseSchema = z.object({
  sessions: z.array(InferenceSessionSchema).default([]),
})

export const InferenceTraceSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  model: z.string().default(""),
  provider: z.string().default(""),
  finishReason: z.string().default(""),
  bytes: z.number().default(0),
  promptTokens: z.number().default(0),
  completionTokens: z.number().default(0),
  dittoTokenCost: z.number().default(0),
  turnIndex: z.number().int().default(0),
  toolCalls: z.number().int().default(0),
  memoryInjected: z.number().int().default(0),
  createdAt: z.coerce.date(),
})

export const InferenceTracesResponseSchema = z.object({
  session: InferenceSessionSchema,
  traces: z.array(InferenceTraceSchema).default([]),
  systemPromptUrl: z.string().optional(),
})

export const InferenceModelSeenSchema = z.object({
  requested: z.string(),
  resolvedModel: z.string().default(""),
  count: z.number().default(0),
  lastSeenAt: z.coerce.date().optional(),
  kinds: z.record(z.string(), z.number()).default({}),
})
export const InferenceSavingsLineSchema = z.object({
  strategy: z.string(),
  requests: z.number().default(0),
  tokensSaved: z.number().default(0),
  usdSaved: z.number().default(0),
})
// Derived read-time characterisation of how much longer coding sessions can run
// given the context Ditto reclaimed over the window (compaction, result/tool
// compression, memory ledger, precompaction). estimatedTurnsAdded =
// reclaimedContextTokens / tokensPerTurn, where tokensPerTurn is the endpoint's
// OWN observed average prompt size (observedTokensPerTurn) when it has recorded
// turns (usingObserved), else the estTokensPerTurn heuristic. percentLonger
// expresses the added turns as a share of the turns actually run over the window
// (estimatedTurnsAdded / observedTurns * 100) — "your sessions run ~15% longer".
export const SessionLongevitySchema = z.object({
  reclaimedContextTokens: z.number().default(0),
  estimatedTurnsAdded: z.number().default(0),
  tokensPerTurn: z.number().default(20000),
  estTokensPerTurn: z.number().default(20000),
  observedTokensPerTurn: z.number().default(0),
  usingObserved: z.boolean().default(false),
  observedTurns: z.number().default(0),
  observedSessions: z.number().default(0),
  tracedTurns: z.number().default(0),
  percentLonger: z.number().default(0),
})
export const InferenceSavingsSchema = z.object({
  windowDays: z.number().default(30),
  requests: z.number().default(0),
  tokensSaved: z.number().default(0),
  usdSaved: z.number().default(0),
  usdBilled: z.number().default(0),
  savedShare: z.number().default(0),
  byStrategy: z.array(InferenceSavingsLineSchema).default([]),
  sessionLongevity: SessionLongevitySchema.default({
    reclaimedContextTokens: 0,
    estimatedTurnsAdded: 0,
    tokensPerTurn: 20000,
    estTokensPerTurn: 20000,
    observedTokensPerTurn: 0,
    usingObserved: false,
    observedTurns: 0,
    observedSessions: 0,
    tracedTurns: 0,
    percentLonger: 0,
  }),
})
export type InferenceSavings = z.infer<typeof InferenceSavingsSchema>

export const InferenceModelsSeenResponseSchema = z.object({
  models: z.array(InferenceModelSeenSchema).default([]),
})
export type InferenceModelSeen = z.infer<typeof InferenceModelSeenSchema>

export const InferenceTraceContentSchema = z.object({
  trace: z.unknown(),
  systemPrompt: z.string().default(""),
  systemPromptAvailable: z.boolean().optional(),
})
export type InferenceTraceContent = z.infer<typeof InferenceTraceContentSchema>

export const InferenceTraceDownloadSchema = z.object({
  url: z.string(),
  expiresIn: z.number().default(900),
})

// --- Types ---

export type InferenceEndpoint = z.infer<typeof InferenceEndpointSchema>
export type InferenceEndpointsResponse = z.infer<
  typeof InferenceEndpointsResponseSchema
>
export type InferenceAPIKey = z.infer<typeof InferenceAPIKeySchema>
export type InferenceTool = z.infer<typeof InferenceToolSchema>
export type InferenceSession = z.infer<typeof InferenceSessionSchema>
export type InferenceTrace = z.infer<typeof InferenceTraceSchema>
export type InferenceGranularity = z.infer<typeof InferenceGranularitySchema>
export type InferenceSpendPeriod = z.infer<typeof InferenceSpendPeriodSchema>

export interface InferenceEndpointInput {
  slug?: string
  name?: string
  model?: string
  /**
   * @deprecated The backend rejects this with 400: the graph an endpoint
   * records into is changed by moving the endpoint's AGENT into a Ditto.
   */
  kgId?: string
  systemPrompt?: string
  streamGranularity?: InferenceGranularity
  spendPeriod?: InferenceSpendPeriod
  /** 0 clears the limit */
  spendLimitTokens?: number
  tools?: string[]
  /** alias name → provider model slug */
  aliases?: Record<string, string>
  /** requested model id (as sent by a harness) → provider model slug */
  modelRoutes?: Record<string, string>
  modelMode?: "default" | "passthrough"
  billingMode?: InferenceBillingMode
  routingMode?: InferenceRoutingMode
  companyId?: string | null
  /** request archetype (chat, tool_round, aside, structured_output, probe) → provider model slug */
  kindRoutes?: Record<string, string>
  failoverPolicy?: Record<string, InferenceFailoverStep[]>
  failoverReturn?: InferenceFailoverReturn
  /** how eagerly old tool results are digested once their turn is over */
  contextCompaction?: "off" | "light" | "balanced" | "aggressive"
  providerOptions?: Record<string, unknown>
  memoryDepth?: number
  maxToolRounds?: number
  recallEnabled?: boolean
  recordEnabled?: boolean
  recordTrace?: boolean
  recordAttachments?: boolean
  /** days a recorded trace is kept; 0 = permanent (company-owned/Legend only) */
  traceRetentionDays?: number
  /** replace the harness tool descriptions with stored condensed rewrites */
  toolCompression?: boolean
  /** start a background compaction snapshot once a session's prompt reaches this many tokens; 0 disables */
  precompactAtTokens?: number
  /** tool results compressed at ingestion: off | conservative | grouped */
  resultCompression?: "off" | "conservative" | "grouped"
}

export type InferenceKeyExpiry =
  | "1h"
  | "4h"
  | "8h"
  | "12h"
  | "1d"
  | "1w"
  | "1mo"
  | "3mo"
  | "6mo"
  | "1y"
  | "never"

/** Expiry choices offered in the key form; the short ones suit one coding session. */
export const INFERENCE_KEY_EXPIRIES: InferenceKeyExpiry[] = [
  "1h",
  "8h",
  "1d",
  "1w",
  "1mo",
  "3mo",
  "6mo",
  "1y",
  "never",
]

export interface InferenceAPIKeyInput {
  name?: string
  expiresIn?: InferenceKeyExpiry
  spendPeriod?: InferenceSpendPeriod
  spendLimitTokens?: number
}

/** Mirrors the backend rule: 2–64 lowercase letters, digits or dashes. */
export const INFERENCE_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/
export const INFERENCE_MAX_MEMORY_DEPTH = 25
export const INFERENCE_DEFAULT_MEMORY_DEPTH = 5
export const INFERENCE_UNLIMITED = -1
/** The backend's default model for new endpoints (GPT-6 Luna). */
export const INFERENCE_DEFAULT_MODEL = "openai/gpt-6-luna"
export const INFERENCE_MAX_ALIASES = 32

/** Derives a slug from a display name ("Fable · Work" → "fable-work"). */
export function slugifyEndpointName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
}

// --- API Functions ---

export function createInferenceEndpoint(
  input: InferenceEndpointInput
): Promise<Result<InferenceEndpoint>> {
  return fetchDittoAPI("/api/v5/inference/endpoints", InferenceEndpointSchema, {
    method: "POST",
    body: input,
  })
}

export function updateInferenceEndpoint(
  id: string,
  input: InferenceEndpointInput
): Promise<Result<InferenceEndpoint>> {
  return fetchDittoAPI(
    `/api/v5/inference/endpoints/${encodeURIComponent(id)}`,
    InferenceEndpointSchema,
    { method: "PATCH", body: input }
  )
}

export function deleteInferenceEndpoint(id: string): Promise<Result<unknown>> {
  return fetchDittoAPI(
    `/api/v5/inference/endpoints/${encodeURIComponent(id)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

export function createInferenceAPIKey(
  endpointId: string,
  input: InferenceAPIKeyInput
): Promise<Result<InferenceAPIKey>> {
  return fetchDittoAPI(
    `/api/v5/inference/endpoints/${encodeURIComponent(endpointId)}/keys`,
    InferenceAPIKeySchema,
    { method: "POST", body: input }
  )
}

export function revokeInferenceAPIKey(
  endpointId: string,
  keyId: string
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    `/api/v5/inference/endpoints/${encodeURIComponent(endpointId)}/keys/${encodeURIComponent(keyId)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

/** The health of everything this endpoint routes to, ladder rungs included. */
export function getInferenceEndpointHealth(
  endpointID: string
): Promise<Result<InferenceEndpointHealth>> {
  return fetchDittoAPI(
    `/api/v5/inference/endpoints/${encodeURIComponent(endpointID)}/status`,
    InferenceEndpointHealthSchema
  )
}

export function listInferenceWebhooks(
  endpointID: string
): Promise<Result<z.infer<typeof InferenceWebhookListSchema>>> {
  return fetchDittoAPI(
    `/api/v5/inference/endpoints/${encodeURIComponent(endpointID)}/webhooks`,
    InferenceWebhookListSchema
  )
}

/** Subscribes a URL. The signing secret is in this response and nowhere else. */
export function createInferenceWebhook(
  endpointID: string,
  body: { url: string; events?: string[]; description?: string }
): Promise<Result<InferenceWebhook>> {
  return fetchDittoAPI(
    `/api/v5/inference/endpoints/${encodeURIComponent(endpointID)}/webhooks`,
    InferenceWebhookSchema,
    { method: "POST", body }
  )
}

export function deleteInferenceWebhook(
  endpointID: string,
  webhookID: string
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    `/api/v5/inference/endpoints/${encodeURIComponent(
      endpointID
    )}/webhooks/${encodeURIComponent(webhookID)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

export function getInferenceTraceDownload(
  traceId: string
): Promise<Result<{ url: string; expiresIn: number }>> {
  return fetchDittoAPI(
    `/api/v5/inference/traces/${encodeURIComponent(traceId)}/download`,
    InferenceTraceDownloadSchema
  )
}

export function getInferenceTraceContent(
  traceId: string
): Promise<Result<InferenceTraceContent>> {
  return fetchDittoAPI(
    `/api/v5/inference/traces/${encodeURIComponent(traceId)}/content`,
    InferenceTraceContentSchema
  )
}
