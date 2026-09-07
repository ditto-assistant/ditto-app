import type { LLMModel } from "@/api/services"
import { DEFAULT_PREFERENCES } from "@/constants"
import { msg } from "@/i18n"

export type EasyModeChipID =
  | "ditto-default"
  | "latest-gpt"
  | "latest-claude"
  | "latest-gemini"

export interface EasyModeChip {
  id: EasyModeChipID
  /** i18n message id (translate with `t()`). */
  label: string
  model: LLMModel
}

function newest(models: readonly LLMModel[]): LLMModel | undefined {
  let best: LLMModel | undefined
  for (const model of models) {
    if (model.isDisabled) continue
    if (!best) {
      best = model
      continue
    }
    const bestStamp = best.releaseTimestamp ?? 0
    const stamp = model.releaseTimestamp ?? 0
    if (stamp > bestStamp) best = model
    else if (
      stamp === bestStamp &&
      model.intelligenceLevel > best.intelligenceLevel
    )
      best = model
  }
  return best
}

function isVendor(model: LLMModel, vendor: string): boolean {
  const provider = model.provider.toLowerCase()
  if (provider === vendor) return true
  const slug = (model.openrouterName || model.name).toLowerCase()
  return slug.startsWith(`${vendor}/`)
}

/**
 * The "easy mode" shortcuts shown above the list (CONTRACT §5): Ditto's
 * default plus the newest GPT / Claude / Gemini in the loaded catalog. Purely
 * derived from catalog data — no hardcoded model ids beyond the app default.
 */
export function computeEasyModeChips(
  models: readonly LLMModel[]
): EasyModeChip[] {
  const chips: EasyModeChip[] = []
  const seen = new Set<string>()
  const push = (id: EasyModeChipID, label: string, model?: LLMModel) => {
    if (!model || seen.has(model.name)) return
    seen.add(model.name)
    chips.push({ id, label, model })
  }

  const dittoDefault =
    models.find((model) => model.name === DEFAULT_PREFERENCES.mainModel) ??
    models.find(
      (model) => model.openrouterName === DEFAULT_PREFERENCES.mainModel
    )
  push("ditto-default", msg("Ditto default"), dittoDefault)

  push(
    "latest-gpt",
    msg("Latest GPT"),
    newest(
      models.filter(
        (model) =>
          isVendor(model, "openai") &&
          /\bgpt\b|^gpt/i.test(model.displayName.replaceAll("-", " ")) &&
          model.name !== dittoDefault?.name
      )
    )
  )
  push(
    "latest-claude",
    msg("Latest Claude"),
    newest(
      models.filter(
        (model) =>
          isVendor(model, "anthropic") && /claude/i.test(model.displayName)
      )
    )
  )
  push(
    "latest-gemini",
    msg("Latest Gemini"),
    newest(
      models.filter(
        (model) =>
          isVendor(model, "google") && /gemini/i.test(model.displayName)
      )
    )
  )
  return chips
}
