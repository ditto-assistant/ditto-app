import type { LLMModel } from "@/api/schemas/model"
import { msg, type TranslateFn } from "@/i18n"
import type { Model } from "@/types/llm"

/**
 * Auto: instead of picking a model, the user lets Ditto choose one for each
 * message. The backend judges how demanding the message is and answers with the
 * fastest model that can handle it (`pkg/services/automodel`).
 *
 * The one control is the level: how readily a message is given to a stronger,
 * slower, more expensive model. A level is stored as the user's model
 * preference under one of the ids below, which is why Auto needs no preference
 * of its own. These ids and their meaning must match the backend's.
 */
export type AutoLevel = "quick" | "balanced" | "thorough"

export const AUTO_LEVELS: readonly AutoLevel[] = [
  "quick",
  "balanced",
  "thorough",
]

export const DEFAULT_AUTO_LEVEL: AutoLevel = "balanced"

const AUTO_MODEL_IDS: Record<AutoLevel, string> = {
  quick: "ditto/auto",
  balanced: "ditto/auto-balanced",
  thorough: "ditto/auto-thorough",
}

export const autoModelId = (level: AutoLevel): Model =>
  AUTO_MODEL_IDS[level] as Model

/** The level a model preference stands for, or undefined for a picked model. */
export function autoLevelOf(model: string | undefined): AutoLevel | undefined {
  const id = model?.trim().toLowerCase()
  return AUTO_LEVELS.find((level) => AUTO_MODEL_IDS[level] === id)
}

export const isAutoModel = (model: string | undefined): boolean =>
  autoLevelOf(model) !== undefined

/**
 * The Auto level a workflow or automation step runs at, or undefined when a
 * model is picked for it. A step with no model chosen runs on Auto at the
 * default level (the backend's `automationexec.Execute`), so it reads as Auto
 * here too.
 */
export function stepAutoLevelOf(
  model: string | undefined
): AutoLevel | undefined {
  return model?.trim() ? autoLevelOf(model) : DEFAULT_AUTO_LEVEL
}

/**
 * The model Auto starts every message on. Attachment support and the like are
 * read from it, since a message only moves to models that can do at least as
 * much. It is the backend ladder's first rung, not the Auto preference itself.
 */
export const AUTO_BASE_MODEL: Model = "anthropic/claude-haiku-5.5"

/**
 * Model details for an Auto preference: the base model's capabilities under
 * Auto's own identity. Reasoning levels are cleared because Auto chooses how
 * long to think per message; offering the control would promise a setting the
 * backend does not use.
 *
 * What the base model says about itself alone is not passed on: Auto can answer
 * with models that keep prompts, cost more and came out at another time. The
 * backend's own answer for Auto also reports no zero retention.
 * `catalogProvider` stays, because the composer reads which key to repair from it.
 */
export function autoModelDetails(
  model: string,
  base: LLMModel,
  displayName: string
): LLMModel {
  return {
    ...base,
    name: model as Model,
    openrouterName: undefined,
    displayName,
    catalogLabel: undefined,
    maxReasoningLevel: 0,
    reasoningEfforts: [],
    zeroDataRetentionSupported: false,
    tee: undefined,
    hasCatalogPricing: false,
    releaseTimestamp: undefined,
  }
}

export const AUTO_LEVEL_NAMES = {
  quick: msg("Quick"),
  balanced: msg("Balanced"),
  thorough: msg("Thorough"),
} as const

/**
 * "Auto · Quick" for an Auto id, or undefined for a picked model. Pass the
 * translator wherever the surface is localized.
 */
export function autoModelLabel(
  model: string | undefined,
  t: TranslateFn = (key, params) =>
    key.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
      params && name in params ? String(params[name]) : match
    )
): string | undefined {
  const level = autoLevelOf(model)
  return level
    ? t(msg("Auto · {{level}}"), { level: t(AUTO_LEVEL_NAMES[level]) })
    : undefined
}

/**
 * One line for a workflow run's `model_routing` timeline event: the model Auto
 * gave the step, and why. Returns "" when the payload names no model, so the
 * caller falls back to showing the raw event.
 */
export function modelRoutingSummary(payload: unknown, t: TranslateFn): string {
  if (!payload || typeof payload !== "object") return ""
  const { model, reason } = payload as { model?: unknown; reason?: unknown }
  if (typeof model !== "string" || !model) return ""
  switch (reason) {
    case "simple":
      return t(
        msg("Auto chose {{model}}: a simple step, so the fastest model."),
        { model }
      )
    case "hard":
      return t(msg("Auto chose {{model}}: a hard step, so a stronger model."), {
        model,
      })
    case "unavailable":
      return t(
        msg("Auto chose {{model}}: its usual model was not available."),
        { model }
      )
    default:
      return t(msg("Auto chose {{model}}."), { model })
  }
}
