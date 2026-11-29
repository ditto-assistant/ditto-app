import type { TranslateFn } from "@/i18n"
import type { VersionNotes } from "./versions/schema"

const MAX_BLURB_LENGTH = 180
const MULTI_SEPARATOR = " · "
const SINGLE_SEPARATOR = ": "

const normalize = (text: string): string => text.replace(/\s+/g, " ").trim()

/** Clip cleanly on a word boundary when text exceeds `maxLength`. */
function clipText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text
  const limit = Math.max(1, maxLength - 1)
  const slice = text.slice(0, limit)
  const lastSpace = slice.lastIndexOf(" ")
  const cut =
    lastSpace >= Math.floor(limit * 0.5) ? slice.slice(0, lastSpace) : slice
  return `${cut.replace(/[\s,;:\-–—]+$/, "")}…`
}

/**
 * Pull the first complete sentence so single-feature blurbs stay punchy rather
 * than spilling multi-sentence release copy into a one-line drawer. Avoids
 * splitting on version numbers (`3.128.5`) or single-letter initials (`e.g.`).
 */
function firstSentence(text: string): string {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch !== "." && ch !== "!" && ch !== "?") continue
    const next = text[i + 1]
    if (next !== undefined && !/\s/.test(next)) continue
    if (ch === ".") {
      const prev = text[i - 1] ?? ""
      const beforePrev = text[i - 2] ?? ""
      // Skip decimals/versions and lowercase single-letter abbreviations (e.g., i.e.).
      if (/\d/.test(prev) && /\d/.test(text[i + 1] ?? "")) continue
      if (
        /[a-z]/.test(prev) &&
        (beforePrev === "" || /[\s.(]/.test(beforePrev))
      )
        continue
    }
    return text.slice(0, i + 1)
  }
  return text
}

/**
 * Build a concise, localized notification blurb from a version's What's New
 * release notes JSON.
 *
 * - Single-feature releases combine the feature title with the opening sentence
 *   of its description so the notification explains what actually changed.
 * - Multi-feature releases join the feature titles so every highlight is
 *   visible at a glance without crowding the drawer.
 */
export function formatReleaseNotesBlurb(
  notes: VersionNotes | null | undefined,
  translate: TranslateFn = (key) => key
): string | null {
  if (!notes?.sections?.length) return null

  const features = notes.sections.flatMap((section) => section.features ?? [])
  if (features.length === 1) {
    const title = normalize(translate(features[0].title))
    const description = normalize(translate(features[0].description))
    if (title && description) {
      const lead = firstSentence(description)
      return clipText(`${title}${SINGLE_SEPARATOR}${lead}`, MAX_BLURB_LENGTH)
    }
    if (title) return clipText(title, MAX_BLURB_LENGTH)
    if (description)
      return clipText(firstSentence(description), MAX_BLURB_LENGTH)
    return null
  }

  const rawTitles =
    features.length > 1
      ? features.map((feature) => normalize(translate(feature.title)))
      : notes.sections.map((section) => normalize(translate(section.title)))

  const titles = [...new Set(rawTitles.filter(Boolean))]
  if (titles.length === 0) return null

  let result = ""
  for (let i = 0; i < titles.length; i++) {
    const title = titles[i]
    if (!result) {
      result = clipText(title, MAX_BLURB_LENGTH)
      if (result.endsWith("…")) return result
      continue
    }
    const remainingAfter = titles.length - 1 - i
    const candidate = `${result}${MULTI_SEPARATOR}${title}`
    const reserve = remainingAfter > 0 ? 1 : 0
    if (candidate.length + reserve <= MAX_BLURB_LENGTH) {
      result = candidate
    } else {
      return clipText(`${result}…`, MAX_BLURB_LENGTH)
    }
  }
  return result
}
