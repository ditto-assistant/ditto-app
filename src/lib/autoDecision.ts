import { type QueryClient, useQueryClient } from "@tanstack/solid-query"

import type { TokenUsage } from "@/api/LLM"
import type { OpenRouterModel } from "@/api/openRouterModels"
import type { LLMModel } from "@/api/schemas/model"
import { msg, type TranslateFn } from "@/i18n"
import {
  normalizeModelDisplayName,
  stripProviderNamePrefix,
} from "@/lib/model-display-names"

/**
 * What Auto chose for a turn, as the backend announces it before the reply
 * starts (`model.routing`): the model, the reasoning effort, and the models the
 * user's level could have given it. The app shows the choice being made while
 * the reply is on its way.
 */
export interface AutoDecision {
  model: string
  effort?: string
  /** The models Auto chose between, fastest first. Always includes `model`. */
  candidates: string[]
  level: string
  tier: string
  reason: string
}

/**
 * The decision in a `model.routing` frame, or null for anything that is not a
 * complete Auto decision: a malformed frame, another mode, or an older
 * backend's notice without a model.
 */
export function parseAutoDecision(data: unknown): AutoDecision | null {
  if (!data || typeof data !== "object") return null
  const routing = data as Record<string, unknown>
  if (routing.mode !== "auto") return null
  const model = typeof routing.model === "string" ? routing.model.trim() : ""
  if (!model) return null
  const listed = Array.isArray(routing.candidates)
    ? [
        ...new Set(
          routing.candidates
            .filter(
              (candidate): candidate is string => typeof candidate === "string"
            )
            .map((candidate) => candidate.trim())
            .filter(Boolean)
        ),
      ]
    : []
  return {
    model,
    effort:
      typeof routing.effort === "string" && routing.effort
        ? routing.effort
        : undefined,
    candidates: listed.includes(model) ? listed : [...listed, model],
    level: typeof routing.level === "string" ? routing.level : "",
    tier: typeof routing.tier === "string" ? routing.tier : "",
    reason: typeof routing.reason === "string" ? routing.reason : "",
  }
}

/**
 * The decision a finished reply records in its usage provenance: the model
 * and effort Auto chose, as the notice announced them. Not the attempts': they
 * record what the route sent, which can differ (the native OpenAI route sends
 * no reasoning with tools), and reading them would change the label as the
 * reply finished. Replies saved before the routing kept the choice name the
 * answering model and no effort. Null for a reply whose model the user picked.
 */
export function savedAutoDecision(
  usage: TokenUsage | undefined
): AutoDecision | null {
  const execution = usage?.execution
  const routing = execution?.routing
  if (!usage || routing?.mode !== "auto") return null
  const model = routing.model || execution?.finalModel || usage.model
  if (!model) return null
  return {
    model,
    effort: routing.effort || undefined,
    candidates: [model],
    level: routing.level ?? "",
    tier: routing.tier ?? "",
    reason: routing.reason ?? "",
  }
}

/** Whether two decisions name the same choice, for keeping a header in place. */
export function sameAutoDecision(
  a: AutoDecision | undefined,
  b: AutoDecision | undefined
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.model === b.model && (a.effort ?? "") === (b.effort ?? "")
}

/** Words of a model id that are written in capitals. */
const CAPITAL_WORDS = new Set(["gpt", "oss"])

/** A model id without its vendor prefix: "openai/gpt-6-luna" → "gpt-6-luna". */
export function shortModelName(model: string): string {
  return model.slice(model.lastIndexOf("/") + 1)
}

/**
 * A readable name for a model id no cached catalog row names, in the
 * catalog's style: "openai/gpt-6.1-sol" → "GPT-6.1 Sol",
 * "anthropic/claude-sonnet-5" → "Claude Sonnet 5",
 * "claude-haiku-5-5" → "Claude Haiku 5.5",
 * "openai/gpt-oss-120b" → "GPT OSS 120B".
 */
export function readableModelName(model: string): string {
  const parts = shortModelName(model).split(/[-_]/).filter(Boolean)
  const words: string[] = []
  for (const [i, word] of parts.entries()) {
    // A dashed version is one number: "claude-haiku-5-5" → "Claude Haiku 5.5".
    // Only short parts join, so a date such as "20250929" stays apart, and a
    // day after a year and month ("2024-04-09") is a date, not a version.
    const prev = words.at(-1)
    const afterYear = /^\d{4}$/.test(parts[i - 2] ?? "")
    if (
      prev &&
      !afterYear &&
      /^\d{1,2}$/.test(word) &&
      /(^|\.)\d{1,2}$/.test(prev)
    ) {
      words[words.length - 1] = `${prev}.${word}`
    } else {
      words.push(word)
    }
  }
  if (words.length === 0) return model
  const head = words[0]!.toLowerCase()
  if (/^(gpt|o\d)$/.test(head) && words.length > 1 && /^\d/.test(words[1]!)) {
    words.splice(0, 2, `${head.toUpperCase()}-${words[1]}`)
  }
  return words
    .map((word) => {
      if (CAPITAL_WORDS.has(word) || /^\d+b$/.test(word)) {
        return word.toUpperCase()
      }
      return /^[a-z]/.test(word) ? word[0]!.toUpperCase() + word.slice(1) : word
    })
    .join(" ")
}

/**
 * The name the model picker shows for a model id ("GPT-6 Luna"), read from
 * whatever catalog pages are already cached; a readable name made from the id
 * when none has the model. A cache read, never a fetch: a streaming reply must not wait on, or
 * suspend for, the catalog.
 */
export function cachedModelDisplayName(
  queryClient: QueryClient,
  model: string
): string {
  const matches = (item: LLMModel | undefined) =>
    item?.name === model || item?.openrouterName === model
  // The composer's own model (for Auto, its fast rung) is loaded on its own.
  for (const [, row] of queryClient.getQueriesData<LLMModel>({
    queryKey: ["llmModel"],
  })) {
    if (row && matches(row)) {
      return normalizeModelDisplayName(row) || readableModelName(model)
    }
  }
  for (const [, data] of queryClient.getQueriesData<{
    pages?: { items?: LLMModel[] }[]
  }>({ queryKey: ["modelsV5"] })) {
    for (const page of data?.pages ?? []) {
      const row = page.items?.find(matches)
      if (row) return normalizeModelDisplayName(row) || readableModelName(model)
    }
  }
  // OpenRouter's catalog pages hold `models`, named "Vendor: Model"; the
  // picker drops only the vendor prefixes it knows.
  for (const [, data] of queryClient.getQueriesData<{
    pages?: { models?: OpenRouterModel[] }[]
  }>({ queryKey: ["openRouterModels"] })) {
    for (const page of data?.pages ?? []) {
      const row = page.models?.find(
        (item) => item.id === model || item.canonicalSlug === model
      )
      const name = row && stripProviderNamePrefix(row.name)
      if (name) return name
    }
  }
  return readableModelName(model)
}

/**
 * Reads display names for model ids from the query cache, or, outside a query
 * client (an isolated render), names them from the id alone.
 */
export function modelNameReader(
  queryClient: QueryClient | undefined
): (model: string) => string {
  return (model) =>
    queryClient
      ? cachedModelDisplayName(queryClient, model)
      : readableModelName(model)
}

/**
 * How much reasoning a turn was given, in words. Undefined for an effort this
 * app does not know (a newer backend), which is then simply not shown.
 */
export function autoEffortLabel(
  effort: string | undefined,
  t: TranslateFn
): string | undefined {
  switch (effort) {
    case "none":
      return t(msg("No reasoning"))
    case "minimal":
    case "low":
      return t(msg("Low reasoning"))
    case "medium":
      return t(msg("Medium reasoning"))
    case "high":
      return t(msg("High reasoning"))
    case "xhigh":
    case "max":
      return t(msg("Extra high reasoning"))
  }
  return undefined
}

/**
 * The effort on its own, for a "Reasoning" row that already names it:
 * "Low", not "Low reasoning". Undefined for an effort this app does not know.
 */
export function autoEffortName(
  effort: string | undefined,
  t: TranslateFn
): string | undefined {
  switch (effort) {
    case "none":
      return t(msg("None"))
    case "minimal":
    case "low":
      return t(msg("Low"))
    case "medium":
      return t(msg("Medium"))
    case "high":
      return t(msg("High"))
    case "xhigh":
    case "max":
      return t(msg("Extra high"))
  }
  return undefined
}

/** How many steps above Quick the Auto level slider has. */
export const AUTO_LEVELS = 2

/** Where the user's Auto level sits: 0 quick, 1 balanced, 2 thorough. */
export function autoLevelStep(level: string | undefined): number | undefined {
  switch (level) {
    case "quick":
      return 0
    case "balanced":
      return 1
    case "thorough":
      return 2
  }
  return undefined
}

/** How many steps above the fastest rung the model slider has. */
export const AUTO_TIER_LEVELS = 3

/**
 * Where Auto's rung sits on the model slider, 0 (fast) to AUTO_TIER_LEVELS
 * (strongest); undefined for a rung this app does not know.
 */
export function autoTierLevel(tier: string | undefined): number | undefined {
  switch (tier) {
    case "fast":
      return 0
    case "capable":
      return 1
    case "strong":
      return 2
    case "strongest":
      return 3
  }
  return undefined
}

/**
 * The name of the model rung Auto chose: how capable a model the message
 * called for. Undefined for a rung this app does not know.
 */
export function autoTierName(
  tier: string | undefined,
  t: TranslateFn
): string | undefined {
  switch (tier) {
    case "fast":
      return t(msg("Fast"))
    case "capable":
      return t(msg("Capable"))
    case "strong":
      return t(msg("Strong"))
    case "strongest":
      return t(msg("Strongest"))
  }
  return undefined
}

/** How many steps the reasoning meter has. */
export const AUTO_EFFORT_LEVELS = 4

/**
 * Where an effort sits on the reasoning meter, 0 (none) to
 * AUTO_EFFORT_LEVELS; undefined for an effort the meter does not know, which
 * then draws no meter rather than a wrong one.
 */
export function autoEffortLevel(
  effort: string | undefined
): number | undefined {
  switch (effort) {
    case "none":
      return 0
    case "minimal":
    case "low":
      return 1
    case "medium":
      return 2
    case "high":
      return 3
    case "xhigh":
    case "max":
      return 4
  }
  return undefined
}

/** The query client, or undefined when rendered outside a provider. */
export function useOptionalQueryClient(): QueryClient | undefined {
  try {
    return useQueryClient()
  } catch {
    return undefined
  }
}
