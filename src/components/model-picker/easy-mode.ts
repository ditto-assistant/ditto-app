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
 * Product lines to offer as chips: every line the loaded catalog actually has
 * a family for, ordered by the backend index when it is loaded (pinned lines
 * first, then the index's own recency order) and by release recency otherwise.
 *
 * The catalog — not the index — decides which chips exist. The index is built
 * from every catalog the platform can see, so trusting it alone offered chips
 * for lines with nothing to pick behind them ("Ornith", "L", one-off
 * re-uploads). Lines that share a chip name after the backend's grouping
 * (a maker's sub-brands) collapse into one chip here too.
 */
function computeLines(
  families: readonly ModelFamily[],
  index: ModelIndexResponse | undefined
): LineDescriptor[] {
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

  const position = new Map<string, number>()
  index?.lines.forEach((line, order) => {
    const descriptor = byLine.get(line.line)
    if (!descriptor) return
    if (!position.has(line.line)) position.set(line.line, order)
    descriptor.openWeights = descriptor.openWeights || line.openWeights
    descriptor.latestRelease = Math.max(
      descriptor.latestRelease,
      line.latestRelease ?? 0
    )
  })
  const orderOf = (line: string) =>
    position.get(line) ?? Number.MAX_SAFE_INTEGER

  return [...byLine.values()].sort((a, b) => {
    const aPin = pinRank(a.line)
    const bPin = pinRank(b.line)
    if (aPin !== bPin) return aPin - bPin
    if (aPin < PINNED_LINES.length) return orderOf(a.line) - orderOf(b.line)
    if (a.latestRelease !== b.latestRelease) {
      return b.latestRelease - a.latestRelease
    }
    const byIndex = orderOf(a.line) - orderOf(b.line)
    return byIndex !== 0 ? byIndex : a.line.localeCompare(b.line)
  })
}

/**
 * The quick picks shown above the list (CONTRACT R2.2): Ditto's default, then
 * one chip per product line ("GPT", "Claude", "Gemini", then open-weights
 * lines) that the catalog can actually offer. Line names and order come from
 * `/api/v5/models/index`; nothing is hardcoded beyond the app default and the
 * pinned order.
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
