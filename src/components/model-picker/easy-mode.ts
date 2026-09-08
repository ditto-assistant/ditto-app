import type { ModelIndexResponse } from "@/api/modelIndex"
import type { LLMModel } from "@/api/services"
import { DEFAULT_PREFERENCES } from "@/constants"
import { msg } from "@/i18n"
import type { ModelFamily } from "@/lib/model-families"

interface EasyModeModelChip {
  kind: "model"
  id: "ditto-default"
  /** i18n message id (translate with `t()`). */
  label: string
  model: LLMModel
}

interface EasyModeLineChip {
  kind: "line"
  id: `line:${string}`
  /** Product line name, shown verbatim ("GPT", "Claude", "DeepSeek"). */
  label: string
  line: string
  vendor: string
  openWeights: boolean
}

export type EasyModeChip = EasyModeModelChip | EasyModeLineChip

/** Lines pinned to the front of the chip row (CONTRACT R2.2). */
const PINNED_LINES = ["GPT", "Claude", "Gemini"]

function pinRank(line: string) {
  const rank = PINNED_LINES.indexOf(line)
  return rank === -1 ? PINNED_LINES.length : rank
}

/**
 * Product line a family belongs to. Indexed families carry `line`; families
 * grouped by the legacy heuristics (no backend index) are matched by name so
 * the GPT / Claude / Gemini chips keep working against an older backend.
 */
export function lineOfFamily(family: ModelFamily): string | undefined {
  if (family.line) return family.line
  const name = family.name.toLowerCase()
  const provider = family.provider
  if (
    (provider === "openai" || provider === "openrouter") &&
    /(^|\s)(chat)?gpt(\s|-|\d|$)/.test(name)
  ) {
    return "GPT"
  }
  if (provider === "anthropic" && /claude/.test(name)) return "Claude"
  if (
    (provider === "google" || provider === "google-ai") &&
    /gemini/.test(name)
  ) {
    return "Gemini"
  }
  return undefined
}

interface LineDescriptor {
  line: string
  vendor: string
  openWeights: boolean
  latestRelease: number
}

/**
 * Product lines to offer as chips: the backend index order when loaded, else
 * derived from the loaded families (pinned lines first, then newest release).
 */
function computeLines(
  families: readonly ModelFamily[],
  index: ModelIndexResponse | undefined
): LineDescriptor[] {
  if (index && index.lines.length > 0) {
    // Pinned lines keep the backend order; the (long) open-weights tail is
    // sorted by recency so the freshest lines sit nearest the pinned ones.
    return index.lines
      .map((line, position) => ({
        line: line.line,
        vendor: line.vendor,
        openWeights: line.openWeights,
        latestRelease: line.latestRelease ?? 0,
        position,
      }))
      .sort((a, b) => {
        const aPin = pinRank(a.line)
        const bPin = pinRank(b.line)
        if (aPin !== bPin) return aPin - bPin
        if (aPin < PINNED_LINES.length) return a.position - b.position
        return b.latestRelease - a.latestRelease || a.position - b.position
      })
      .map(({ position: _position, ...line }) => line)
  }
  const byLine = new Map<string, LineDescriptor>()
  for (const family of families) {
    const line = lineOfFamily(family)
    if (!line) continue
    const openWeights = family.flavors.some(
      (flavor) => flavor.index?.openWeights
    )
    const existing = byLine.get(line)
    if (existing) {
      existing.latestRelease = Math.max(
        existing.latestRelease,
        family.latestRelease
      )
      existing.openWeights = existing.openWeights || openWeights
    } else {
      byLine.set(line, {
        line,
        vendor: family.provider,
        openWeights,
        latestRelease: family.latestRelease,
      })
    }
  }
  return [...byLine.values()].sort(
    (a, b) =>
      pinRank(a.line) - pinRank(b.line) || b.latestRelease - a.latestRelease
  )
}

/**
 * The quick picks shown above the list (CONTRACT R2.2): Ditto's default, then
 * one chip per product line ("GPT", "Claude", "Gemini", then open-weights
 * lines). Lines come from `/api/v5/models/index`; nothing is hardcoded beyond
 * the app default and the pinned order.
 */
export function computeEasyModeChips(
  models: readonly LLMModel[],
  families: readonly ModelFamily[],
  index: ModelIndexResponse | undefined
): EasyModeChip[] {
  const chips: EasyModeChip[] = []

  const dittoDefault =
    models.find((model) => model.name === DEFAULT_PREFERENCES.mainModel) ??
    models.find(
      (model) => model.openrouterName === DEFAULT_PREFERENCES.mainModel
    )
  if (dittoDefault) {
    chips.push({
      kind: "model",
      id: "ditto-default",
      label: msg("Ditto default"),
      model: dittoDefault,
    })
  }

  for (const line of computeLines(families, index)) {
    chips.push({
      kind: "line",
      id: `line:${line.line}`,
      label: line.line,
      line: line.line,
      vendor: line.vendor,
      openWeights: line.openWeights,
    })
  }
  return chips
}
