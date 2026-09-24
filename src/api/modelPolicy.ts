import { z } from "zod"
import { DEFAULT_PREFERENCES } from "@/constants"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const MAIN_AGENT_ID = "main"
export const ROUTING_MODES = ["cheap", "balanced", "fast"] as const
export const RoutingModeSchema = z.enum(ROUTING_MODES)
export type RoutingMode = z.infer<typeof RoutingModeSchema>
export const ModelPolicySchema = z.object({
  mode: z.enum(["single", "fusion"]).default("single"),
  model: z.string(),
  fusionModels: z.array(z.string()).default([]),
  reasoningEffort: z
    .enum(["", "minimal", "low", "medium", "high", "xhigh"])
    .default("medium"),
  routingMode: RoutingModeSchema.default("balanced"),
  keyMode: z.enum(["all", "custom"]).default("all"),
  keyProviders: z.array(z.string()).default([]),
})
export type ModelPolicy = z.infer<typeof ModelPolicySchema>
export type KeyMode = ModelPolicy["keyMode"]
const REASONING_EFFORTS = [
  "",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
] as const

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
  inherited: z.boolean().default(false),
  source: z.string().default("main"),
})
export type ModelPolicyResponse = z.infer<typeof ModelPolicyResponseSchema>

export function normalizeModelPolicy(
  input: Partial<ModelPolicy> | null | undefined
): ModelPolicy {
  const merged = { ...DEFAULT_MODEL_POLICY, ...(input ?? {}) }
  const model = merged.model.trim() || DEFAULT_MODEL_POLICY.model
  const fusionModels = Array.from(
    new Set(merged.fusionModels.map((slug) => slug.trim()).filter(Boolean))
  )
    .filter((slug) => slug !== model)
    .slice(0, 5)
  const keyMode = merged.keyMode === "custom" ? "custom" : "all"
  return {
    ...merged,
    mode: merged.mode === "fusion" ? "fusion" : "single",
    model,
    fusionModels,
    reasoningEffort: REASONING_EFFORTS.includes(merged.reasoningEffort)
      ? merged.reasoningEffort
      : DEFAULT_MODEL_POLICY.reasoningEffort,
    routingMode: ROUTING_MODES.includes(merged.routingMode)
      ? merged.routingMode
      : "balanced",
    keyMode,
    keyProviders:
      keyMode === "custom"
        ? Array.from(
            new Set(merged.keyProviders.map((id) => id.trim()).filter(Boolean))
          )
        : [],
  }
}

export function areModelPoliciesEqual(a: ModelPolicy, b: ModelPolicy) {
  return JSON.stringify(a) === JSON.stringify(b)
}

const policyURL = (agentId: string) =>
  `/api/v5/chat-agents/${encodeURIComponent(agentId || MAIN_AGENT_ID)}/model-policy`

export const fetchModelPolicy = (agentId: string) =>
  fetchDittoAPIOrThrow(policyURL(agentId), ModelPolicyResponseSchema)

export const putModelPolicy = (agentId: string, policy: ModelPolicy) =>
  fetchDittoAPIOrThrow(policyURL(agentId), ModelPolicyResponseSchema, {
    method: "PUT",
    body: normalizeModelPolicy(policy),
  })

export const deleteModelPolicy = (agentId: string) =>
  fetchDittoAPIOrThrow(policyURL(agentId), ModelPolicyResponseSchema, {
    method: "DELETE",
  })

export const ModelProviderQuoteSchema = z.object({
  provider: z.string(),
  providerModel: z.string().default(""),
  inputPerMillion: z.number().nullable().optional(),
  outputPerMillion: z.number().nullable().optional(),
  unpriced: z.boolean().default(false),
  byok: z.boolean().default(false),
  platform: z.boolean().default(false),
  p50TtftMs: z.number().nullable().optional(),
  tokensPerSecond: z.number().nullable().optional(),
  errorRate: z.number().nullable().optional(),
})
export type ModelProviderQuote = z.infer<typeof ModelProviderQuoteSchema>
const ModelProviderQuotesResponseSchema = z.object({
  models: z.record(z.string(), z.array(ModelProviderQuoteSchema)).default({}),
})

export async function fetchModelProviderQuotes(slugs: readonly string[]) {
  const unique = Array.from(
    new Set(slugs.map((slug) => slug.trim()).filter(Boolean))
  )
  const responses = await Promise.all(
    Array.from({ length: Math.ceil(unique.length / 20) }, (_, index) => {
      const params = new URLSearchParams()
      for (const slug of unique.slice(index * 20, index * 20 + 20)) {
        params.append("model", slug)
      }
      return fetchDittoAPIOrThrow(
        `/api/v5/models/providers?${params.toString()}`,
        ModelProviderQuotesResponseSchema
      )
    })
  )
  return {
    models: Object.assign({}, ...responses.map((response) => response.models)),
  }
}

export function quoteTotalPerMillion(quote: ModelProviderQuote) {
  if (
    quote.unpriced ||
    typeof quote.inputPerMillion !== "number" ||
    typeof quote.outputPerMillion !== "number"
  ) {
    return null
  }
  return quote.inputPerMillion + quote.outputPerMillion
}

export function cheapestQuote(
  quotes: readonly ModelProviderQuote[] | undefined
) {
  return (quotes ?? []).reduce<ModelProviderQuote | undefined>(
    (best, quote) => {
      const total = quoteTotalPerMillion(quote)
      const bestTotal = best ? quoteTotalPerMillion(best) : null
      if (total === null) return best
      return bestTotal === null || total < bestTotal ? quote : best
    },
    undefined
  )
}
