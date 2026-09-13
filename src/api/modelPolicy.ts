import { z } from "zod"
import { DEFAULT_PREFERENCES } from "@/constants"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Per-agent model policy (CONTRACT §1). Every chat agent — including the
 * user's Main agent, addressed as `"main"` — has one. The Main policy IS the
 * user's legacy preference columns (`preferredModels.mainModel`,
 * `reasoningEffort`, fusion selection); other agents may carry an explicit
 * override, otherwise they inherit Main at turn time.
 */

export const MAIN_AGENT_ID = "main"

export const ROUTING_MODES = ["cheap", "balanced", "fast"] as const
export const RoutingModeSchema = z.enum(ROUTING_MODES)
export type RoutingMode = z.infer<typeof RoutingModeSchema>

export const POLICY_REASONING_EFFORTS = [
  "",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
] as const
export const PolicyReasoningEffortSchema = z.enum(POLICY_REASONING_EFFORTS)
export type PolicyReasoningEffort = z.infer<typeof PolicyReasoningEffortSchema>

export const ModelPolicyModeSchema = z.enum(["single", "fusion"])
export type ModelPolicyMode = z.infer<typeof ModelPolicyModeSchema>

export const KeyModeSchema = z.enum(["all", "custom"])
export type KeyMode = z.infer<typeof KeyModeSchema>

/** Maximum panel size in fusion mode (mirrors `MAX_FUSION_MODELS`). */
export const MAX_FUSION_PANEL_MODELS = 5

export const ModelPolicySchema = z.object({
  mode: ModelPolicyModeSchema.default("single"),
  /** Selected model slug; in fusion mode it is the synthesizer/outer model. */
  model: z.string(),
  /** Fusion panel, 0..5 slugs (only meaningful when `mode === "fusion"`). */
  fusionModels: z.array(z.string()).default([]),
  reasoningEffort: PolicyReasoningEffortSchema.default("medium"),
  routingMode: RoutingModeSchema.default("balanced"),
  /** Which of the user's BYOK keys may be used. */
  keyMode: KeyModeSchema.default("all"),
  /** When `keyMode === "custom"`: key-storage provider ids; empty ⇒ Ditto credits only. */
  keyProviders: z.array(z.string()).default([]),
})

export type ModelPolicy = z.infer<typeof ModelPolicySchema>

export const DEFAULT_MODEL_POLICY: ModelPolicy = {
  mode: "single",
  model: DEFAULT_PREFERENCES.mainModel,
  fusionModels: [],
  reasoningEffort: DEFAULT_PREFERENCES.reasoningEffort,
  routingMode: "balanced",
  keyMode: "all",
  keyProviders: [],
}

export const ModelPolicyResponseSchema = z.object({
  agentId: z.string().default(MAIN_AGENT_ID),
  policy: ModelPolicySchema,
  /** True when the agent has no override and mirrors Main. */
  inherited: z.boolean().default(false),
  source: z.enum(["main", "agent"]).or(z.string()).default("main"),
})

export type ModelPolicyResponse = z.infer<typeof ModelPolicyResponseSchema>

/**
 * Fills in defaults and normalizes a (possibly partial) policy so it always
 * satisfies the backend's validation: deduped panel ≤ 5 that never contains
 * the synthesizer, and empty `keyProviders` when every key is allowed.
 */
export function normalizeModelPolicy(
  input: Partial<ModelPolicy> | null | undefined
): ModelPolicy {
  const merged: ModelPolicy = { ...DEFAULT_MODEL_POLICY, ...(input ?? {}) }
  const model = merged.model?.trim() || DEFAULT_MODEL_POLICY.model
  const panel: string[] = []
  for (const slug of merged.fusionModels ?? []) {
    if (typeof slug !== "string") continue
    const trimmed = slug.trim()
    if (!trimmed || trimmed === model || panel.includes(trimmed)) continue
    panel.push(trimmed)
    if (panel.length >= MAX_FUSION_PANEL_MODELS) break
  }
  const keyMode: KeyMode = merged.keyMode === "custom" ? "custom" : "all"
  const keyProviders =
    keyMode === "custom"
      ? Array.from(
          new Set(
            (merged.keyProviders ?? []).filter(
              (provider): provider is string =>
                typeof provider === "string" && provider.trim().length > 0
            )
          )
        )
      : []
  return {
    mode: merged.mode === "fusion" ? "fusion" : "single",
    model,
    fusionModels: panel,
    reasoningEffort: POLICY_REASONING_EFFORTS.includes(merged.reasoningEffort)
      ? merged.reasoningEffort
      : DEFAULT_MODEL_POLICY.reasoningEffort,
    routingMode: ROUTING_MODES.includes(merged.routingMode)
      ? merged.routingMode
      : "balanced",
    keyMode,
    keyProviders,
  }
}

export function areModelPoliciesEqual(a: ModelPolicy, b: ModelPolicy): boolean {
  return (
    a.mode === b.mode &&
    a.model === b.model &&
    a.reasoningEffort === b.reasoningEffort &&
    a.routingMode === b.routingMode &&
    a.keyMode === b.keyMode &&
    a.fusionModels.length === b.fusionModels.length &&
    a.fusionModels.every((slug, index) => slug === b.fusionModels[index]) &&
    a.keyProviders.length === b.keyProviders.length &&
    a.keyProviders.every((id, index) => id === b.keyProviders[index])
  )
}

function modelPolicyURL(agentId: string) {
  return `/api/v5/chat-agents/${encodeURIComponent(agentId || MAIN_AGENT_ID)}/model-policy`
}

export async function fetchModelPolicy(
  agentId: string
): Promise<ModelPolicyResponse> {
  return await fetchDittoAPIOrThrow(
    modelPolicyURL(agentId),
    ModelPolicyResponseSchema
  )
}

export async function putModelPolicy(
  agentId: string,
  policy: ModelPolicy
): Promise<ModelPolicyResponse> {
  return await fetchDittoAPIOrThrow(
    modelPolicyURL(agentId),
    ModelPolicyResponseSchema,
    { method: "PUT", body: normalizeModelPolicy(policy) }
  )
}

/** Clears an agent override so it inherits Main again. 400 for `"main"`. */
export async function deleteModelPolicy(
  agentId: string
): Promise<ModelPolicyResponse> {
  return await fetchDittoAPIOrThrow(
    modelPolicyURL(agentId),
    ModelPolicyResponseSchema,
    { method: "DELETE" }
  )
}

// ---------------------------------------------------------------------------
// Provider quotes (CONTRACT §3): price & speed per provider for a model slug.
// ---------------------------------------------------------------------------

export const MAX_PROVIDER_QUOTE_SLUGS_PER_REQUEST = 20

export const ModelProviderQuoteSchema = z.object({
  provider: z.string(),
  providerModel: z.string().default(""),
  inputPerMillion: z.number().nullable().optional(),
  outputPerMillion: z.number().nullable().optional(),
  unpriced: z.boolean().default(false),
  /** Caller has an enabled key for this provider. */
  byok: z.boolean().default(false),
  /** Ditto has a platform key for this provider. */
  platform: z.boolean().default(false),
  p50TtftMs: z.number().nullable().optional(),
  tokensPerSecond: z.number().nullable().optional(),
  errorRate: z.number().nullable().optional(),
})

export type ModelProviderQuote = z.infer<typeof ModelProviderQuoteSchema>

export const ModelProviderQuotesResponseSchema = z.object({
  models: z.record(z.string(), z.array(ModelProviderQuoteSchema)).default({}),
})

export type ModelProviderQuotesResponse = z.infer<
  typeof ModelProviderQuotesResponseSchema
>

/**
 * Fetches quotes for up to 20 slugs per request; longer lists are chunked and
 * merged so callers can pass the whole visible list.
 */
export async function fetchModelProviderQuotes(
  slugs: readonly string[]
): Promise<ModelProviderQuotesResponse> {
  const unique = Array.from(
    new Set(slugs.map((slug) => slug.trim()).filter(Boolean))
  )
  if (unique.length === 0) return { models: {} }
  const chunks: string[][] = []
  for (
    let index = 0;
    index < unique.length;
    index += MAX_PROVIDER_QUOTE_SLUGS_PER_REQUEST
  ) {
    chunks.push(
      unique.slice(index, index + MAX_PROVIDER_QUOTE_SLUGS_PER_REQUEST)
    )
  }
  const responses = await Promise.all(
    chunks.map((chunk) => {
      const params = new URLSearchParams()
      for (const slug of chunk) params.append("model", slug)
      return fetchDittoAPIOrThrow(
        `/api/v5/models/providers?${params.toString()}`,
        ModelProviderQuotesResponseSchema
      )
    })
  )
  const models: Record<string, ModelProviderQuote[]> = {}
  for (const response of responses) {
    Object.assign(models, response.models)
  }
  return { models }
}

/** Total list price per million tokens (input + output) of a quote, if priced. */
export function quoteTotalPerMillion(quote: ModelProviderQuote): number | null {
  if (quote.unpriced) return null
  if (
    typeof quote.inputPerMillion !== "number" ||
    typeof quote.outputPerMillion !== "number"
  ) {
    return null
  }
  return quote.inputPerMillion + quote.outputPerMillion
}

/** The cheapest priced quote, or `undefined` when nothing is priced. */
export function cheapestQuote(
  quotes: readonly ModelProviderQuote[] | undefined
): ModelProviderQuote | undefined {
  let best: ModelProviderQuote | undefined
  let bestTotal = Number.POSITIVE_INFINITY
  for (const quote of quotes ?? []) {
    const total = quoteTotalPerMillion(quote)
    if (total === null) continue
    if (total < bestTotal) {
      best = quote
      bestTotal = total
    }
  }
  return best
}
